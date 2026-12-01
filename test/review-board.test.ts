import { describe, expect, it } from "vitest";
import type { ChangedFile, InboxItem } from "../shared/queue";
import { branchDiagramSvg, branchGlyphSvg, checkSvg, type ReviewPalette } from "../client/review-art";
import { FLAT_FILES, OLD_MS, barWidth, checkState, fileRows, groupByProject, headline, isOld, matchesReviewFilter, prSteps, shortAge } from "../client/review-model";

function item(partial: Partial<InboxItem>): InboxItem {
  return {
    id: "a",
    agentId: "a",
    title: "Agent",
    provider: "claude",
    workspaceName: "Workspace",
    projectName: null,
    branch: "feat/x",
    baseBranch: "develop",
    cwd: "/w",
    finishedAt: 0,
    taskId: null,
    summary: null,
    failedChecks: [],
    checks: [],
    files: [],
    linesAdded: 0,
    linesRemoved: 0,
    uncommitted: false,
    commitsAhead: 0,
    diffExcerpt: "",
    diffTruncated: false,
    state: "open",
    prUrl: null,
    resolvedAt: null,
    resolution: null,
    ...partial,
  };
}

const file = (path: string, added = 1, removed = 0): ChangedFile => ({ path, added, removed, untracked: false, deleted: false });

const PALETTE: ReviewPalette = { pass: "#0a0", fail: "#a00", none: "#888", dirty: "#c80", fg: "#111", muted: "#777", line: "#ddd", bg: "#fff", onFill: "#fff" };

describe("review model", () => {
  it("picks the check shape from the latest checks", () => {
    expect(checkState(item({}))).toBe("none");
    expect(checkState(item({ checks: [{ command: "npm test", passed: true, line: null }] }))).toBe("pass");
    expect(checkState(item({ checks: [{ command: "npm test", passed: true, line: null }, { command: "tsc", passed: false, line: "x" }] }))).toBe("fail");
    expect(checkState(item({ failedChecks: ["npm test"] }))).toBe("fail");
    expect(matchesReviewFilter(item({}), "none")).toBe(true);
    expect(matchesReviewFilter(item({}), "pass")).toBe(false);
  });

  it("leads with the workspace name and keeps the prompt as the ask", () => {
    expect(headline(item({ title: "i plan to move infra to s3", workspaceName: "Move infra to S3", projectName: "app" }))).toEqual({ title: "Move infra to S3", asked: "i plan to move infra to s3" });
    expect(headline(item({ title: "Fix it", workspaceName: "app", projectName: "app" }))).toEqual({ title: "Fix it", asked: null });
    expect(headline(item({ title: "Fix login", workspaceName: "fix login", projectName: "app" }))).toEqual({ title: "fix login", asked: null });
  });

  it("groups by project, oldest first", () => {
    const groups = groupByProject([
      item({ id: "1", projectName: "web", finishedAt: 30 }),
      item({ id: "2", projectName: "api", finishedAt: 10 }),
      item({ id: "3", projectName: "web", finishedAt: 5 }),
      item({ id: "4", projectName: null, finishedAt: 50 }),
    ]);
    expect(groups.map((group) => [group.name, group.items.map((entry) => entry.id)])).toEqual([
      ["web", ["3", "1"]],
      ["api", ["2"]],
      ["Other", ["4"]],
    ]);
  });

  it("keeps short file lists flat and folds long ones by top folder", () => {
    expect(fileRows([file("a.ts"), file("src/b.ts")]).map((row) => row.kind)).toEqual(["file", "file"]);
    const many = [file(".github/workflows/t.yml", 31, 18), file(".github/scripts/b.sh", 59, 8), ...Array.from({ length: FLAT_FILES }, (_, index) => file(`infra/m${index}.tf`, 10, 5)), file("README.md", 3), file("docs/one.md")];
    const rows = fileRows(many);
    expect(rows.map((row) => (row.kind === "folder" ? `${row.dir}${row.files.length}` : row.file.path))).toEqual([".github/2", `infra/${FLAT_FILES}`, "README.md", "docs/one.md"]);
    const github = rows[0];
    expect(github.kind === "folder" && [github.added, github.removed, github.files[0].dir, github.files[0].name]).toEqual([90, 26, "workflows/", "t.yml"]);
    const deep = fileRows([...Array.from({ length: 6 }, (_, index) => file(`src/pages/p${index}.tsx`)), ...Array.from({ length: 4 }, (_, index) => file(`src/hooks/h${index}.ts`)), file("src/index.ts")]);
    expect(deep.map((row) => (row.kind === "folder" ? `${row.dir}${row.files.length}` : row.file.path))).toEqual(["src/pages/6", "src/hooks/4", "src/index.ts"]);
  });

  it("ages, bars and PR steps", () => {
    expect(isOld(item({ finishedAt: 0 }), OLD_MS)).toBe(true);
    expect(isOld(item({ finishedAt: 1 }), OLD_MS)).toBe(false);
    expect([shortAge(4 * 60_000), shortAge(3 * 3_600_000), shortAge(4 * 86_400_000)]).toEqual(["4m", "3h", "4d"]);
    expect(barWidth(0, 0, 100)).toBe(0);
    expect(barWidth(1, 0, 100)).toBeGreaterThanOrEqual(8);
    expect(barWidth(100_000, 0, 100)).toBe(100);
    expect(barWidth(10, 0, 100)).toBeLessThan(barWidth(1000, 0, 100));
    expect(prSteps(item({ uncommitted: false, commitsAhead: 4 }))).toEqual({ commit: false, pushLabel: "4 commits", base: "develop" });
    expect(prSteps(item({ uncommitted: true, commitsAhead: 0, baseBranch: null }))).toEqual({ commit: true, pushLabel: "1 commit", base: "the default branch" });
  });
});

describe("review art", () => {
  it("draws a different shape per check state", () => {
    const pass = checkSvg(PALETTE, "pass", 20);
    const fail = checkSvg(PALETTE, "fail", 20);
    const none = checkSvg(PALETTE, "none", 20);
    expect(new Set([pass, fail, none]).size).toBe(3);
    expect(none).toContain("stroke-dasharray");
    for (const svg of [pass, fail, none]) expect(svg.startsWith("<svg")).toBe(true);
  });

  it("draws commits as dots and uncommitted work as a dashed dot", () => {
    const glyph = branchGlyphSvg(PALETTE, 5, true);
    expect(glyph.svg.match(/<circle/g)?.length).toBe(4);
    expect(glyph.svg).toContain("stroke-dasharray");
    const diagram = branchDiagramSvg(PALETTE, { base: "develop", branch: "infra-single-variable-inputs", ahead: 11, dirty: false }, 600);
    expect(diagram.svg).toContain("develop");
    expect(diagram.svg).toContain("+3");
    expect(diagram.svg).toContain("infra-single-variable-inputs");
    expect(diagram.width).toBeLessThanOrEqual(600);
    expect(branchDiagramSvg(PALETTE, { base: "<main>", branch: "a&b", ahead: 0, dirty: true }, 400).svg).toContain("&lt;main&gt;");
  });
});
