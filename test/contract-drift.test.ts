import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createLinked } from "../server/specs/linked";
import { contractApprovedOn, contractShape, parseFollowLog, shapeChanges } from "../server/specs/linked-model";
import type { SpecEntry } from "../shared/specs";

const CONTRACT = `---
spec: SPEC-001
status: approved
approved: 2026-11-26
---

# Contract: SPEC-001 Labels

## Data model

### \`labels\` (new, \`schema.Label\`) (FR-01)

| Column | Type |
|---|---|
| id | uuid |

## API

### POST /api/labels (new)

- **Purpose:** create a label (FR-01)
- **Errors:** 400 INVALID_INPUT

### GET /api/labels/{id}

- **Purpose:** read one

## Error codes

| Code | Status | When |
|---|---|---|
| \`INVALID_INPUT\`, \`{"name": "empty"}\` | 400 | Name empty |

## Test plan

| AC | Test |
|---|---|
| AC-01 | TestCreate |
`;

describe("contract shape", () => {
  it("reads the calls, tables and error codes a contract promises", () => {
    expect(contractShape(CONTRACT, "c.md")).toEqual(["GET /api/labels/{}", "POST /api/labels", 'error `INVALID_INPUT`, `{"name": "empty"}` 400', "table labels"]);
    expect(contractApprovedOn(CONTRACT)).toBe("2026-11-26");
  });

  it("ignores rewording, notes, ids and test plan edits", () => {
    const reworded = CONTRACT.replace("create a label (FR-01)", "create a label; SPEC-002 reads it (FR-01, FR-02)")
      .replace("(new, `schema.Label`) (FR-01)", "(new, `schema.Label`) (FR-03)")
      .replace("SPEC-001", "SPEC-1001")
      .replace("| AC-01 | TestCreate |", "| AC-01 | TestCreate, TestCreateTwice |");
    expect(shapeChanges(contractShape(CONTRACT, "c.md"), contractShape(reworded, "c.md"))).toEqual([]);
  });

  it("names a call, table or error code that was added or removed", () => {
    const changed = CONTRACT.replace("### GET /api/labels/{id}", "### DELETE /api/labels/{id}")
      .replace("### `labels`", "### `label_sets`")
      .replace('| `INVALID_INPUT`, `{"name": "empty"}` | 400 | Name empty |', '| `INVALID_INPUT`, `{"name": "empty"}` | 400 | Name empty |\n| `UNAVAILABLE` (`ErrBusy`) | 503 | Busy |');
    expect(shapeChanges(contractShape(CONTRACT, "c.md"), contractShape(changed, "c.md"))).toEqual(["DELETE /api/labels/{} added", "error 503 UNAVAILABLE added", "table label_sets added", "GET /api/labels/{} removed", "table labels removed"]);
  });

  it("reads git log --follow output with each commit's path", () => {
    const text = "\x01abc1234\t2026-12-10\tdocs: x\n\ndocs/b.md\n\x01def5678\t2026-11-26\tfeat: y\n\ndocs/a.md\n";
    expect(parseFollowLog(text)).toEqual([
      { sha: "abc1234", date: "2026-12-10", subject: "docs: x", file: "docs/b.md" },
      { sha: "def5678", date: "2026-11-26", subject: "feat: y", file: "docs/a.md" },
    ]);
  });
});

describe("changed after approval", () => {
  it("counts only changes to what the contract promises, across renames", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "mc-drift-"));
    mkdirSync(path.join(root, "docs/contracts"), { recursive: true });
    const run = (args: string[], date?: string) =>
      execFileSync("git", args, { cwd: root, env: { ...process.env, ...(date ? { GIT_AUTHOR_DATE: `${date}T12:00:00Z`, GIT_COMMITTER_DATE: `${date}T12:00:00Z` } : {}) } });
    run(["init", "-q"]);
    run(["config", "user.name", "Ren"]);
    run(["config", "user.email", "ren@example.invalid"]);
    const old = path.join(root, "docs/contracts/SPEC-001-labels.md");
    const now = path.join(root, "docs/contracts/SPEC-1001-labels.md");
    writeFileSync(old, CONTRACT);
    run(["add", "-A"]);
    run(["commit", "-qm", "feat: labels"], "2026-11-26");
    renameSync(old, now);
    writeFileSync(now, CONTRACT.replaceAll("SPEC-001", "SPEC-1001"));
    run(["add", "-A"]);
    run(["commit", "-qm", "fix: renumber specs"], "2026-11-27");
    writeFileSync(now, CONTRACT.replaceAll("SPEC-001", "SPEC-1001").replace("| AC-01 | TestCreate |", "| AC-01 | TestCreate, TestCreateTwice |"));
    run(["commit", "-qam", "docs(specs): bring stale validation text up to date"], "2026-12-10");

    const spec = { key: "k", id: "SPEC-1001", path: "docs/specs/SPEC-1001-labels.md", file: "SPEC-1001-labels.md", title: "Labels", text: "", meta: { specId: "SPEC-1001", contract: "docs/contracts/SPEC-1001-labels.md", approvedBy: "owner, 2026-11-25", design: [] }, stories: [], storyIds: [], storyBodies: [], requirements: [], acceptance: [], acceptIds: [], surfaces: [] } as unknown as SpecEntry;
    const specs = { find: () => ({ spec, projectPath: root, projectName: "p" }) } as never;
    const quiet = { info() {}, warn() {}, error() {}, debug() {} } as never;
    const linked = createLinked({ specs, log: quiet });
    const api = { workspaces: { list: async () => ({ entries: [] }) } } as never;

    const first = await linked.linked(api, "k");
    if (!first.ok) throw new Error(first.message);
    expect(first.linked?.contract).toMatchObject({ approvedOn: "2026-11-26", edits: 2, compared: true, changes: [] });

    writeFileSync(now, CONTRACT.replaceAll("SPEC-001", "SPEC-1001").replace("## Error codes", "### DELETE /api/labels/{id}\n\n- **Purpose:** remove one\n\n## Error codes"));
    const second = await linked.linked(api, "k");
    expect(second.linked?.contract).toMatchObject({ compared: true, uncommitted: true, changes: ["DELETE /api/labels/{} added"] });
  });
});
