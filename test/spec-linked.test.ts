import { describe, expect, it } from "vitest";
import { changedIds } from "../server/specs/linked";
import {
  addChange,
  designFor,
  designSources,
  inlineMockup,
  forSpec,
  formatChange,
  linkOps,
  parseChangelog,
  parseContract,
  parseGaps,
  readAgentChange,
  routeKey,
  setGapDecision,
  withoutChangeBlock,
} from "../server/specs/linked-model";

const GAPS = `# Known gaps

Things the code does differently from its spec.

### SPEC-1205 AC-03: Chips at 360 px

- **Spec says:** long names truncate, full name on hover (Acceptance criteria, AC-03)
- **Code does:** names wrap to a second line (\`client/card.tsx:88\`)
- **Found by:** reviewer, 2026-12-09
- **Decision:** owner to decide

### SPEC-1207 FR-01: Shared labels

- **Spec says:** labels are shared across boards
- **Code does:** per board (\`server/labels.ts:12\`)
- **Found by:** implementer, 2026-12-08
- **Decision:** accepted by owner 2026-12-09

### SPEC-1205 FR-01: 11th label message

- **Spec says:** an 11th label is refused with a message
- **Code does:** refused, no message
`;

const LOG = `# Changelog

## 2026-12-02 — SPEC-1205, SPEC-1207: Label name up to 60 characters

- **Affected:** SPEC-1205 FR-02, SPEC-1207 FR-01; contract Label.name
- **Before → after:** names up to 40 characters → up to 60
- **Why:** Real board names ran past 40.
- **Decided by:** Ren

## 2026-11-30 — SPEC-0902: CSV export

- **Affected:** SPEC-0902 US-01
- **Before → after:** none → CSV
- **Why:** Asked for.
- **Decided by:** Ren
`;

describe("known gaps", () => {
  it("reads the owner's format", () => {
    const gaps = parseGaps(GAPS);
    expect(gaps).toHaveLength(3);
    expect(gaps[0]).toMatchObject({ specs: ["SPEC-1205"], ref: "AC-03", title: "Chips at 360 px", file: "client/card.tsx", line: 88, does: "names wrap to a second line", foundBy: "reviewer, 2026-12-09", decision: "owner" });
    expect(gaps[1]?.decision).toBe("accepted");
    expect(gaps[2]).toMatchObject({ decision: null, file: null, does: "refused, no message" });
    expect(forSpec(gaps, ["SPEC-1205"]).map((gap) => gap.ref)).toEqual(["AC-03", "FR-01"]);
  });

  it("rewrites only the Decision line, or adds one", () => {
    const gaps = parseGaps(GAPS);
    const first = gaps[0]!;
    const next = setGapDecision(GAPS, first.at, first.heading, "accepted", "2026-12-10")!;
    expect(parseGaps(next)[0]?.decisionText).toBe("accepted by owner 2026-12-10");
    expect(next.split("\n").length).toBe(GAPS.split("\n").length);
    const last = gaps[2]!;
    const added = setGapDecision(GAPS, last.at, last.heading, "later", "2026-12-10")!;
    expect(parseGaps(added)[2]?.decision).toBe("later");
    expect(setGapDecision(GAPS, first.at, "SPEC-1205 AC-03: Renamed", "later", "2026-12-10")).toBeNull();
  });
});

describe("changelog", () => {
  it("reads entries and their specs", () => {
    const entries = parseChangelog(LOG);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ date: "2026-12-02", specs: ["SPEC-1205", "SPEC-1207"], summary: "Label name up to 60 characters", before: "names up to 40 characters", after: "up to 60", decidedBy: "Ren" });
    expect(entries[0]?.affected).toEqual(["SPEC-1205 FR-02", "SPEC-1207 FR-01", "contract Label.name"]);
    expect(forSpec(entries, ["SPEC-0902"])).toHaveLength(1);
  });

  it("adds a new entry above the newest one", () => {
    const block = formatChange({ date: "2026-12-10", specs: ["SPEC-1205"], summary: "Chips testable", affected: ["SPEC-1205 AC-03"], before: "look nice", after: "truncate", why: "Not testable.", decidedBy: "spec agent, accepted by Ren" });
    const next = parseChangelog(addChange(LOG, block));
    expect(next.map((entry) => entry.date)).toEqual(["2026-12-10", "2026-12-02", "2026-11-30"]);
    expect(next[0]?.decidedBy).toBe("spec agent, accepted by Ren");
    expect(addChange("", block).startsWith("# Changelog\n\n## 2026-12-10")).toBe(true);
  });

  it("reads the spec agent's changelog block and hides it from the note", () => {
    const note = "Made AC-03 testable.\n\n```changelog\nChips testable at 360 px\n- **Affected:** SPEC-1205 AC-03\n- **Before → after:** look nice → truncate with hover\n- **Why:** Not testable as written.\n```";
    expect(readAgentChange(note)).toEqual({ summary: "Chips testable at 360 px", affected: ["SPEC-1205 AC-03"], before: "look nice", after: "truncate with hover", why: "Not testable as written." });
    expect(withoutChangeBlock(note)).toBe("Made AC-03 testable.");
    expect(readAgentChange("no block")).toBeNull();
  });

  it("names the ids a change touched", () => {
    expect(changedIds("| AC-01 | a |\n| AC-02 | b |", "| AC-01 | a |\n| AC-02 | c |\n| AC-03 | d |", "SPEC-1205")).toEqual(["SPEC-1205 AC-02", "SPEC-1205 AC-03"]);
  });
});

describe("contracts", () => {
  const yaml = `openapi: 3.0.0
paths:
  /labels:
    post:
      summary: Create a label
      x-spec: US-01
  /labels/{id}:
    patch:
      summary: Rename a label
    delete:
      summary: Delete a label
components:
  schemas:
    Label:
      type: object
`;
  it("reads OpenAPI YAML calls and schemas", () => {
    const parsed = parseContract(yaml, "labels.openapi.yaml");
    expect(parsed.ops.map((op) => `${op.method} ${op.path}`)).toEqual(["POST /labels", "PATCH /labels/{id}", "DELETE /labels/{id}"]);
    expect(parsed.ops[0]).toMatchObject({ summary: "Create a label", uses: ["US-01"], line: 4 });
    expect(parsed.sections).toEqual([{ title: "Label", line: 14, depth: 2, tag: null }]);
  });

  it("reads a call from its heading block, not from the first place it is mentioned", () => {
    const text = [
      "# Contract: SPEC-1001 Sign-in",
      "## Migrations",
      "Then confirm `GET /api/auth/setup` answers.",
      "## API",
      "### GET /api/auth/setup",
      "",
      "- **Purpose:** tell UI-01 whether setup is complete, before and after",
      "  setup (FR-01, SPEC-2001 FR-04).",
      "- **Errors:** 500.",
      "",
      "### GET /api/session (changed)",
      "",
      "- **Purpose:** UI-06 is shown only to the administrator (FR-08; AC-11).",
      "## Error codes",
      "| `UNAVAILABLE` | 503 | every route and `POST /api/auth/sign-out` |",
    ].join("\n");
    const parsed = parseContract(text, "c.md");
    expect(parsed.ops).toEqual([
      { method: "GET", path: "/api/auth/setup", summary: "tell UI-01 whether setup is complete, before and after setup", line: 5, uses: ["FR-01", "UI-01"], change: null, detail: { auth: null, request: null, response: null, errors: [{ status: 500, label: "" }] } },
      { method: "GET", path: "/api/session", summary: "UI-06 is shown only to the administrator", line: 11, uses: ["FR-08", "AC-11", "UI-06"], change: "changed", detail: null },
    ]);
    expect(parsed.sections.map((section) => section.title)).toEqual(["Contract: SPEC-1001 Sign-in", "Migrations", "API", "Error codes"]);
  });

  it("reads a call's auth, request, response and error codes, and tidies section names", () => {
    const text = [
      "## Data model",
      "### `users` (existing `schema.User`, changed)",
      "### `setup_token` (new, `schema.SetupToken`) (FR-01)",
      "### `installation` (existing, DDL unchanged)",
      "## API",
      "### POST /api/auth/setup",
      "- **Purpose:** complete initial setup (FR-01).",
      "- **Auth:** public; same-origin check.",
      "- **Request:** `{\"setup_token\": string}`, all",
      "  required.",
      "- **Response:** 204.",
      "- **Errors:** 400 `INVALID_INPUT` — missing field. 409 `CONFLICT`",
      "  `{\"reason\": \"setup_complete\"}`. 429 `RATE_LIMITED` with `Retry-After`. 500.",
    ].join("\n");
    const parsed = parseContract(text, "c.md");
    expect(parsed.ops[0]?.detail).toEqual({
      auth: "public; same-origin check.",
      request: '{"setup_token": string}, all required.',
      response: "204.",
      errors: [
        { status: 400, label: "invalid input" },
        { status: 409, label: "conflict" },
        { status: 429, label: "rate limited" },
        { status: 500, label: "" },
      ],
    });
    expect(parsed.sections.map(({ title, depth, tag }) => [title, depth, tag])).toEqual([
      ["Data model", 2, null],
      ["users", 3, "changed"],
      ["setup_token", 3, "new"],
      ["installation", 3, null],
      ["API", 2, null],
    ]);
  });

  it("reads Markdown contracts and links calls to the spec", () => {
    const parsed = parseContract("# Labels API\n\n## Create\n\n`POST /labels` makes a label.\n\n## Rename\n\nPATCH /labels/:id\n", "labels.md");
    expect(parsed.ops.map((op) => `${op.method} ${op.path}`)).toEqual(["POST /labels", "PATCH /labels/:id"]);
    const linked = linkOps(parsed.ops, {
      stories: ["add a label"],
      storyIds: ["US-01"],
      storyBodies: [null],
      requirements: [{ id: "FR-02", title: "Rename", serves: ["US-02"], text: "Calls PATCH /labels/{id}." }],
      acceptance: ["POST /labels refuses an 11th label"],
      acceptIds: ["AC-01"],
    });
    expect(linked[0]?.uses).toEqual(["AC-01"]);
    expect(linked[1]?.uses).toEqual(["FR-02"]);
    expect(routeKey("/cards?label=x")).toBe("/cards");
  });
});

describe("design", () => {
  it("matches files to UI blocks", () => {
    const surfaces = [{ id: "UI-01", title: "Chips", text: null }, { id: "UI-02", title: "Manage", text: "See docs/design/manage.png" }];
    expect(designFor("docs/design/1205-ui-01.png", surfaces)).toBe("UI-01");
    expect(designFor("docs/design/manage.png", surfaces)).toBe("UI-02");
    expect(designFor("docs/design/other.png", surfaces)).toBeNull();
  });

  it("finds mockup paths written in a UI block, and leaves URLs out", () => {
    const text = [
      "Setup form. Mockup: [setup](../design/ui-01-setup.html \"setup\").",
      "Phone: ![phone](./shots/ui-01-phone.png) and `docs/design/flow.svg`.",
      "Also docs/design/raw.jpeg, not https://example.com/a.png or notes.md.",
    ].join("\n");
    expect(designRefs(text)).toEqual(["../design/ui-01-setup.html", "./shots/ui-01-phone.png", "docs/design/flow.svg", "docs/design/raw.jpeg"]);
  });

  it("keeps one card when a UI block names a file the front matter lists", () => {
    const sources = designSources({
      path: "docs/specs/SPEC-3001.md",
      meta: { design: ["docs/design/mockups/ui-05-setup.html"] } as SpecEntry["meta"],
      surfaces: [
        { id: "UI-01", title: "SDK onboarding", text: null, mockup: true, files: ["ui-05-setup.html"] },
        { id: "UI-02", title: "Admin", text: null, mockup: true, files: ["ui-08-admin.html"] },
      ],
    });
    expect(sources.map((source) => [source.ui, source.tries])).toEqual([
      ["UI-01", ["docs/design/mockups/ui-05-setup.html"]],
      ["UI-02", ["docs/specs/ui-08-admin.html", "ui-08-admin.html", "docs/design/mockups/ui-08-admin.html"]],
    ]);
  });

  it("puts a mockup's linked CSS, scripts, images and fonts inline, and leaves URLs alone", async () => {
    const files: Record<string, string> = {
      "docs/design/mockups/mock.css": '@import "base.css"; body { background: url(img/bg.png); }',
      "docs/design/mockups/base.css": "h1 { font-family: X; } @font-face { src: url('/fonts/x.woff2'); }",
      "docs/design/mockups/app.js": "window.ok = 1; '</script>'",
    };
    const asked: string[] = [];
    const load = async (relative: string, as: "text" | "data") => {
      asked.push(`${as}:${relative}`);
      if (as === "data") return relative.includes("..") ? null : `data:x/${relative.split(".").pop()};base64,AA`;
      return files[relative] ?? null;
    };
    const html = [
      '<link rel="stylesheet" href="mock.css">',
      '<link rel="stylesheet" href="https://fonts.example.com/a.css">',
      '<script src="./app.js"></script>',
      '<img alt="logo" src="../shared/logo.svg">',
      '<div style="background:url(\'img/hero.jpg\')"></div>',
    ].join("\n");
    const out = await inlineMockup(html, "docs/design/mockups/ui-05.html", load);
    expect(out).toContain("h1 { font-family: X; }");
    expect(out).toContain('url("data:x/woff2;base64,AA")');
    expect(out).toContain('body { background: url("data:x/png;base64,AA"); }');
    expect(out).toContain('href="https://fonts.example.com/a.css"');
    expect(out).toContain("window.ok = 1; '<\\/script>'");
    expect(out).toContain('src="data:x/svg;base64,AA"');
    expect(out).toContain("url(&quot;data:x/jpg;base64,AA&quot;)");
    expect(asked).toContain("data:fonts/x.woff2");
    expect(asked).toContain("data:docs/design/shared/logo.svg");
    expect(asked.some((entry) => entry.includes("fonts.example.com"))).toBe(false);
  });

  it("lists where to look for each design file, front matter first", () => {
    const sources = designSources({
      path: "docs/specs/SPEC-2001.md",
      meta: { design: ["docs/design/ui-02.png"] } as SpecEntry["meta"],
      surfaces: [{ id: "UI-01", title: "Setup", text: null, mockup: true, files: ["../design/ui-01.html", "docs/design/ui-02.png", "/design/root.svg", "../../../../etc/passwd.png"] }],
    });
    expect(sources.map((source) => [source.ui, source.tries])).toEqual([
      ["UI-01", ["docs/design/ui-02.png"]],
      ["UI-01", ["docs/design/ui-01.html"]],
      ["UI-01", ["design/root.svg"]],
    ]);
  });
});

import { callGroup, callGroups, callStories, contractOutline, nextStep, partTabs, pathParts, requestParts, ruleCounts, settleGroups, settleItems, traceRows } from "../client/spec-linked-model";
import type { SpecEntry, SpecLinked } from "../shared/specs";
import { designRefs } from "../server/specs/model";

describe("the part tabs and the to-settle ribbon", () => {
  const spec = {
    stories: ["As a member, I want to add a label, so that I sort work", "As an admin, I want to rename a label, so that names stay current", "As a viewer, I want to filter, so that I see my work"],
    storyIds: ["US-01", "US-02", "US-03"],
    storyBodies: [null, null, null],
    requirements: [{ id: "FR-01", title: "Add", serves: ["US-01"], text: null }, { id: "FR-02", title: "Rename", serves: ["US-02"], text: null }],
    acceptance: ["11th label refused", "rename shows everywhere", "contrast 4.5:1"],
    acceptIds: ["AC-01", "AC-02", "AC-03"],
    acceptCovers: [["FR-01"], ["US-02"], []],
    acceptProof: ["unit test", null, null],
    surfaces: [{ id: "UI-01", title: "Chips (US-01)", text: null, mockup: true }, { id: "UI-02", title: "Filter", text: "Serves US-03", mockup: false }],
    questions: [],
    meta: { specId: "SPEC-1205", approvedBy: "owner, 2026-12-02", brief: null, design: [], designApproved: null, contract: "docs/labels.md", prd: null, designSystem: null },
  } as unknown as SpecEntry;
  const linked: SpecLinked = {
    workspaceId: null,
    contract: { path: "docs/labels.md", exists: true, ops: [{ method: "POST", path: "/labels", summary: null, line: 3, uses: ["AC-01"], change: null, detail: null }, { method: "DELETE", path: "/labels/:id", summary: null, line: 9, uses: [], change: null, detail: null }], sections: [], approvedOn: "2026-12-02", commits: [], uncommitted: true, error: null },
    design: [],
    gapsFile: "docs/KNOWN-GAPS.md",
    gapsExists: true,
    gapsEditedAt: 1,
    gaps: [{ at: 4, heading: "SPEC-1205 AC-02: Rename", specs: ["SPEC-1205"], ref: "AC-02", title: "Rename", says: null, does: null, file: null, line: null, foundBy: null, decision: "owner", decisionText: "owner to decide" }],
    changelogFile: "docs/CHANGELOG.md",
    changelogExists: true,
    changelog: [],
    gitUser: "Ren",
  };

  it("joins stories to acceptance, calls, UI and gaps", () => {
    const rows = traceRows(spec, linked);
    expect(rows.map((row) => row.accept)).toEqual([[0], [1], []]);
    expect(rows[0]?.ops.map((op) => op.path)).toEqual(["/labels"]);
    expect(rows[0]?.ui).toEqual([{ id: "UI-01", drawn: true }]);
    expect(rows[2]?.ui).toEqual([{ id: "UI-02", drawn: false }]);
    expect(rows[1]?.gaps.map((gap) => gap.ref)).toEqual(["AC-02"]);
  });

  it("lists what is left to settle once, each with where to fix it", () => {
    const items = settleItems({ ...spec, status: "implementing" } as SpecEntry, linked);
    expect(items.map((item) => [item.kind, item.ref, item.label])).toEqual([
      ["decide", "AC-02", "gap to decide"],
      ["warn", null, "Contract changed after approval"],
      ["warn", "US-03", "has no acceptance"],
      ["warn", "AC-03", "serves no story"],
      ["warn", "UI-02", "not drawn"],
    ]);
    expect(items[0]?.to).toEqual({ part: "gaps" });
    expect(settleItems({ ...spec, status: "done" } as SpecEntry, linked)).toEqual([]);
  });

  it("puts a count and at most one mark on each part tab", () => {
    const tabs = partTabs({ ...spec, status: "implementing" } as SpecEntry, linked);
    expect(tabs.map((tab) => [tab.key, tab.count, tab.mark])).toEqual([
      ["doc", "", null],
      ["stories", "3", "warn"],
      ["acceptance", "3", "warn"],
      ["contract", "2", "warn"],
      ["design", "1/2", "warn"],
      ["gaps", "1", "decide"],
      ["changelog", "", null],
    ]);
    expect(tabs.map((tab) => tab.issues)).toEqual([0, 1, 1, 1, 1, 1, 0]);
  });

  it("folds settle items that say the same thing into one line", () => {
    const groups = settleGroups([
      { kind: "warn", ref: "US-01", label: "has no acceptance", to: { part: "stories" } },
      { kind: "warn", ref: null, label: "Contract file missing", to: { part: "contract" } },
      { kind: "warn", ref: "US-02", label: "has no acceptance", to: { part: "stories" } },
      { kind: "warn", ref: "AC-01", label: "serves no story", to: { part: "acceptance" } },
    ]);
    expect(groups.map((group) => [group.label, group.refs])).toEqual([
      ["Has no acceptance", ["US-01", "US-02"]],
      ["Contract file missing", []],
      ["Serves no story", ["AC-01"]],
    ]);
  });

  it("names the owner's next step", () => {
    const at = (status: string, extra: Partial<SpecEntry> = {}, links: SpecLinked | null = linked, proposal = false) => nextStep({ ...spec, status, ...extra } as SpecEntry, links, proposal)?.label ?? null;
    expect(at("implementing", {}, linked, true)).toBe("See proposed changes");
    expect(at("draft", { questions: [{ id: "O-01" }, { id: "O-02" }] } as never)).toBe("Answer 2 questions");
    expect(at("implementing")).toBe("Decide 1 gap");
    expect(at("draft", {}, null)).toBe("Review spec");
    expect(at("review", {}, null)).toBe("Approve");
    expect(at("approved", {}, null)).toBeNull();
    expect(at("done")).toBeNull();
  });
});

import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createLinked } from "../server/specs/linked";

describe("the changelog entry on accept", () => {
  it("writes the agent's entry with the git user as the decider", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "mc-linked-"));
    mkdirSync(path.join(root, "docs"));
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["config", "user.name", "Ren"], { cwd: root });
    writeFileSync(path.join(root, "docs/CHANGELOG.md"), LOG);
    const spec = { id: "SPEC-1205", meta: { specId: "SPEC-1205" } } as unknown as SpecEntry;
    const specs = { find: () => ({ spec, projectPath: root, projectName: "p" }) } as never;
    const quiet = { info() {}, warn() {}, error() {}, debug() {} } as never;
    const linked = createLinked({ specs, log: quiet });
    const note = "Made AC-03 testable.\n\n```changelog\nChips testable at 360 px\n- **Affected:** SPEC-1205 AC-03\n- **Before → after:** look nice → truncate with hover\n- **Why:** Not testable as written.\n```";
    await linked.recordAccepted("k", "| AC-03 | look nice |", "| AC-03 | truncate |", note);
    const entries = parseChangelog(readFileSync(path.join(root, "docs/CHANGELOG.md"), "utf8"));
    expect(entries[0]).toMatchObject({ specs: ["SPEC-1205"], summary: "Chips testable at 360 px", decidedBy: "spec agent, accepted by Ren", before: "look nice" });
    expect(entries).toHaveLength(3);
    // Without the agent's block: the ids it touched and its first line.
    await linked.recordAccepted("k", "| AC-01 | a |", "| AC-01 | b |", "Tightened AC-01.");
    const again = parseChangelog(readFileSync(path.join(root, "docs/CHANGELOG.md"), "utf8"));
    expect(again[0]).toMatchObject({ summary: "Tightened AC-01.", affected: ["SPEC-1205 AC-01"], decidedBy: "spec agent, accepted by Ren" });
  });
});

describe("contract tab", () => {
  const op = (method: string, path: string, line: number, uses: string[] = []) => ({ method, path, summary: null, line, uses, change: null, detail: null });
  it("groups calls by their first two path segments only when that helps", () => {
    expect(callGroup("/api/auth/setup")).toBe("/api/auth");
    expect(callGroup("/api/session")).toBe("/api/session");
    expect(callGroup("/labels")).toBe("");
    const few = [op("GET", "/api/a/x", 1), op("GET", "/api/b/y", 2)];
    expect(callGroups(few).map((entry) => entry.group)).toEqual([""]);
    const many = [op("GET", "/api/a/1", 1), op("GET", "/api/a/2", 2), op("GET", "/api/b/1", 3), op("GET", "/api/a/3", 4), op("GET", "/api/b/2", 5), op("GET", "/api/c", 6)];
    expect(callGroups(many).map((entry) => [entry.group, entry.ops.length])).toEqual([["/api/a", 3], ["/api/b", 2], ["/api/c", 1]]);
  });

  it("counts calls per rule and finds the stories a call serves through its rules", () => {
    const spec = { requirements: [{ id: "FR-01", title: "", serves: ["US-01", "US-06"], text: null }, { id: "FR-06", title: "", serves: ["US-05"], text: null }, { id: "FR-08", title: "", serves: ["US-07", "US-06"], text: null }] };
    const ops = [op("GET", "/a", 1, ["FR-01", "UI-01"]), op("POST", "/b", 2, ["FR-01", "FR-08"])];
    expect(ruleCounts(spec, ops)).toEqual([{ id: "FR-01", calls: 2 }, { id: "FR-06", calls: 0 }, { id: "FR-08", calls: 1 }]);
    expect(callStories(spec, ["FR-01", "FR-08", "AC-10"])).toEqual(["US-01", "US-06", "US-07"]);
  });

  it("builds the outline: no file title, tables and tagged entries under their section, call counts", () => {
    const sections = [
      { title: "Contract: SPEC-1001", line: 1, depth: 1, tag: null },
      { title: "Data model", line: 3, depth: 2, tag: null },
      { title: "users", line: 4, depth: 3, tag: "changed" as const },
      { title: "installation", line: 6, depth: 3, tag: null },
      { title: "Not persisted", line: 8, depth: 3, tag: null },
      { title: "API", line: 10, depth: 2, tag: null },
      { title: "Removed", line: 30, depth: 3, tag: null },
      { title: "Error codes", line: 40, depth: 2, tag: null },
    ];
    const rows = contractOutline(sections, [op("GET", "/a", 12), op("POST", "/b", 20), op("POST", "/c", 41)]);
    expect(rows.map((row) => [row.title, row.sub, row.calls])).toEqual([
      ["Data model", false, 0],
      ["users", true, 0],
      ["installation", true, 0],
      ["API", false, 2],
      ["Error codes", false, 1],
    ]);
  });

  it("marks path parameters and splits a request's shape from its words", () => {
    expect(pathParts("/users/:userId/keys/{id}")).toEqual([{ text: "/users/", param: false }, { text: ":userId", param: true }, { text: "/keys/", param: false }, { text: "{id}", param: true }]);
    expect(requestParts('{"a": string, "b": {"c": int}}, all required.')).toEqual({ shape: '{"a": string, "b": {"c": int}}', rest: "All required." });
    expect(requestParts("none.")).toEqual({ shape: null, rest: "none." });
  });
});
