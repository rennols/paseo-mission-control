import { describe, expect, it } from "vitest";
import { fixNote, nextUnviewed, parseDiff, rowAnchor } from "../client/review-model";
import type { ReviewComment } from "../shared/queue";
import { changesPrompt, ciFailureNote, fileSig, readiness, viewedPaths } from "../shared/review";
import { parsePrView, prNumber } from "../server/inbox/pr-track";

const file = (path: string, added = 1, removed = 0) => ({ path, added, removed, untracked: false, deleted: false });

describe("ready gate", () => {
  it("is ready when every check the agent ran passed", () => {
    expect(readiness([{ command: "npm test", passed: true, line: null }])).toEqual({ ready: true, blockers: [] });
  });
  it("is not ready when a check failed, with the failure as the reason", () => {
    const gate = readiness([
      { command: "npm test", passed: false, line: "dates in local time" },
      { command: "tsc", passed: true, line: null },
    ]);
    expect(gate.ready).toBe(false);
    expect(gate.blockers).toEqual([{ kind: "check_failed", text: "npm test · dates in local time" }]);
  });
  it("is not ready when no checks ran", () => {
    expect(readiness([])).toEqual({ ready: false, blockers: [{ kind: "no_checks", text: "No checks run" }] });
  });
});

describe("viewed marks", () => {
  it("count only while the file is unchanged", () => {
    const a = file("a.ts", 3, 1);
    const b = file("b.ts", 2, 0);
    const item = { files: [a, { ...b, added: 5 }], viewed: [{ path: "a.ts", sig: fileSig(a) }, { path: "b.ts", sig: fileSig(b) }] };
    expect([...viewedPaths(item)]).toEqual(["a.ts"]);
  });
  it("next unviewed file wraps around and is null when all are viewed", () => {
    const paths = ["a", "b", "c"];
    expect(nextUnviewed(paths, new Set(["b"]), "a")).toBe("c");
    expect(nextUnviewed(paths, new Set(["c"]), "b")).toBe("a");
    expect(nextUnviewed(paths, new Set(paths), "a")).toBeNull();
    expect(nextUnviewed(paths, new Set(), null)).toBe("a");
  });
});

describe("diff parsing", () => {
  it("numbers old and new lines across hunks", () => {
    const rows = parseDiff(["@@ -12,3 +12,3 @@ jobs.plan", " env:", "-  old: 1", "+  new: 2", " end", "@@ -40,1 +40,2 @@", " apply:", "+  added", "\\ No newline at end of file", ""].join("\n"));
    expect(rows.map((row) => [row.kind, row.old, row.new])).toEqual([
      ["hunk", null, null],
      ["ctx", 12, 12],
      ["del", 13, null],
      ["add", null, 13],
      ["ctx", 14, 14],
      ["hunk", null, null],
      ["ctx", 40, 40],
      ["add", null, 41],
      ["note", null, null],
    ]);
    expect(rows[0].text).toBe("@@ jobs.plan");
    expect(rows[8].text).toBe("No newline at end of file");
  });
  it("counts a new file from line 1 and drops the trailing empty line", () => {
    const rows = parseDiff("+one\n+two\n+");
    expect(rows.map((row) => [row.kind, row.new, row.text])).toEqual([
      ["add", 1, "one"],
      ["add", 2, "two"],
    ]);
  });
  it("anchors comments to new lines, or old lines for removals", () => {
    expect(rowAnchor({ kind: "add", old: null, new: 7, text: "" })).toEqual({ line: 7, side: "new" });
    expect(rowAnchor({ kind: "ctx", old: 3, new: 4, text: "" })).toEqual({ line: 4, side: "new" });
    expect(rowAnchor({ kind: "del", old: 9, new: null, text: "" })).toEqual({ line: 9, side: "old" });
    expect(rowAnchor({ kind: "hunk", old: null, new: null, text: "" })).toBeNull();
  });
});

describe("request changes prompt", () => {
  const comment = (path: string, line: number | null, text: string, side: "new" | "old" = "new", quote = ""): ReviewComment => ({ id: `${path}${line}`, path, line, side, quote, text, at: 0, round: 1, resolved: false });
  it("lists comments in file order with file:line and the quoted line, then the note", () => {
    const prompt = changesPrompt(
      [comment("b.ts", 4, "Rename this."), comment("a.ts", 20, "Use the existing var.", "new", "  TF_VAR_bucket: x"), comment("a.ts", 3, "Keep this.", "old")],
      "Then run the tests.",
      [file("a.ts"), file("b.ts")],
    );
    expect(prompt).toBe(
      [
        "I reviewed your changes. Please address these comments:",
        "1. a.ts:3 (removed line)\n   Keep this.",
        "2. a.ts:20\n   > TF_VAR_bucket: x\n   Use the existing var.",
        "3. b.ts:4\n   Rename this.",
        "\nThen run the tests.",
      ].join("\n"),
    );
  });
  it("adds earlier rounds' comments you have not marked addressed", () => {
    const old = { ...comment("a.ts", 2, "Old ask."), round: 1 };
    const done = { ...comment("a.ts", 5, "Done ask."), round: 1, resolved: true };
    const fresh = { ...comment("b.ts", 1, "New ask."), round: 2 };
    expect(changesPrompt([old, done, fresh], "", [file("a.ts"), file("b.ts")], 2)).toBe(
      ["I reviewed your changes. Please address these comments:", "1. b.ts:1\n   New ask.", "\nStill open from my last review:", "1. a.ts:2\n   Old ask."].join("\n"),
    );
  });
  it("is just the note when there are no comments", () => {
    expect(changesPrompt([], "  Fix the dates.  ")).toBe("Fix the dates.");
  });
});

describe("one-click fixes", () => {
  it("prefills the failures, or a request to test", () => {
    expect(fixNote({ blockers: [{ kind: "check_failed", text: "npm test · dates" }] })).toContain("- npm test · dates");
    expect(fixNote({ blockers: [{ kind: "no_checks", text: "No checks run" }] })).toMatch(/^You didn't run any checks/);
  });
});

describe("PR tracking", () => {
  it("reads state, review and combined checks from gh pr view", () => {
    const view = (rollup: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ number: 212, state: "OPEN", reviewDecision: "", statusCheckRollup: rollup, ...extra });
    expect(parsePrView(view([]))).toEqual({ number: 212, state: "open", checks: "none", failedChecks: [], review: "none" });
    expect(parsePrView(view([{ __typename: "CheckRun", name: "test", status: "IN_PROGRESS", conclusion: "" }])).checks).toBe("pending");
    expect(parsePrView(view([{ __typename: "CheckRun", name: "test", status: "COMPLETED", conclusion: "SUCCESS" }, { __typename: "StatusContext", context: "ci/lint", state: "SUCCESS" }])).checks).toBe("passing");
    const failing = parsePrView(view([{ __typename: "CheckRun", name: "test", status: "COMPLETED", conclusion: "FAILURE" }, { __typename: "StatusContext", context: "ci/lint", state: "PENDING" }], { reviewDecision: "CHANGES_REQUESTED" }));
    expect(failing).toMatchObject({ checks: "failing", failedChecks: ["test"], review: "changes_requested" });
    expect(parsePrView(view([], { state: "MERGED", reviewDecision: "APPROVED" }))).toMatchObject({ state: "merged", review: "approved" });
  });
  it("finds the number in a PR link and prefills a CI failure note", () => {
    expect(prNumber("https://github.com/a/b/pull/57")).toBe(57);
    expect(prNumber("https://example.com")).toBeNull();
    expect(ciFailureNote({ url: "https://github.com/a/b/pull/57", failedChecks: ["test", "lint"] })).toContain("- test\n- lint");
  });
});
