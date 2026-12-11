import { mkdtemp, readFile, writeFile, mkdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { approveSpec, buildProjectSpecs, isServesLine, parseSpec, resolveQuestions, storyTitle, withStatus, type SpecInput } from "../server/specs/model";
import { readFrontMatter } from "../server/queue/plan";
import { createSpecs } from "../server/specs/specs";
import type { SpecsSnapshot } from "../shared/specs";
import type { QueueSnapshot } from "../shared/queue";

const BILLING = `---
title: Billing and invoices
status: ready
after: 06
prs: [51, https://github.com/o/r/pull/52]
---

# Billing and invoices

## Goal

Customers get an **invoice** for every paid order, with [tax](x) per region.

## User stories

### Story 1: Invoice model
As a shop owner…

### US-2 — Tax rates per region

### Invoice line items

## Acceptance

- Totals match to the cent
- [ ] PDF under 1 s
  - nested is ignored
`;

const input = (file: string, text: string): SpecInput => ({ file, path: `docs/specs/${file}`, text, editedAt: 1 });

describe("parseSpec", () => {
  it("reads front matter, goal, stories and acceptance", () => {
    const spec = parseSpec("07-billing.md", BILLING);
    expect(spec.num).toBe("07");
    expect(spec.title).toBe("Billing and invoices");
    expect(spec.fileStatus).toBe("approved");
    expect(spec.after).toEqual(["06"]);
    expect(spec.prs).toEqual(["51", "https://github.com/o/r/pull/52"]);
    expect(spec.goal).toBe("Customers get an invoice for every paid order, with tax per region.");
    expect(spec.stories).toEqual(["Invoice model", "Tax rates per region", "Invoice line items"]);
    expect(spec.acceptance).toEqual(["Totals match to the cent", "PDF under 1 s"]);
    expect(spec.problems).toEqual([]);
  });

  it("treats no status as draft, maps synonyms and flags unknown words", () => {
    expect(parseSpec("a.md", "# A\n").fileStatus).toBe("draft");
    expect(parseSpec("a.md", "---\nstatus: wip\n---\n").fileStatus).toBe("draft");
    expect(parseSpec("a.md", "---\nstatus: shipped\n---\n").fileStatus).toBe("done");
    const odd = parseSpec("a.md", "---\nstatus: someday\n---\n");
    expect(odd.fileStatus).toBe("draft");
    expect(odd.problems[0]).toContain("someday");
  });

  it("reads stories from a list when there are no story headings, and none without the section", () => {
    expect(parseSpec("a.md", "# A\n\n## User stories\n\n- One\n- [x] Two\n").stories).toEqual(["One", "Two"]);
    expect(parseSpec("a.md", "# A\n\nJust do it.\n").stories).toEqual([]);
    expect(parseSpec("a.md", "# A\n\nJust do it.\n").goal).toBe("Just do it.");
  });

  it("ignores headings inside code fences", () => {
    expect(parseSpec("a.md", "# A\n\n## Stories\n\n```\n### not a story\n```\n### Real\n").stories).toEqual(["Real"]);
  });

  it("strips story prefixes", () => {
    expect(storyTitle("Story 3: Resend")).toBe("Resend");
    expect(storyTitle("US-12 – Export")).toBe("Export");
    expect(storyTitle("Storyboard view")).toBe("Storyboard view");
  });
});

describe("buildProjectSpecs", () => {
  it("links specs like the queue does and reports broken refs, cycles and duplicate numbers", () => {
    const specs = buildProjectSpecs(
      "p",
      [
        input("01-a.md", "# A\n"),
        input("02-b.md", "# B\n"),
        input("03-c.md", "---\nafter: none\n---\n# C\n"),
        input("04-d.md", "---\nafter: 11\n---\n# D\n"),
        input("04-e.md", "# E\n"),
        input("06-f.md", "---\nafter: 07\n---\n"),
        input("07-g.md", "---\nafter: 06\n---\n"),
      ],
      () => null,
    );
    const by = (num: string) => specs.find((spec) => spec.file.startsWith(num)) as (typeof specs)[number];
    expect(by("02").waitsFor).toEqual(["p:docs/specs/01-a.md"]);
    expect(by("01").unblocks).toEqual(["p:docs/specs/02-b.md"]);
    expect(by("03").waitsFor).toEqual([]);
    expect(by("04-d").problems.join(" ")).toContain("after: 11 matches no spec");
    expect(by("04-e").problems.join(" ")).toContain("also used by 04-d.md");
    expect(by("06").problems.join(" ")).toContain("Waits for itself");
  });

  it("moves a spec not yet built on with its task, and keeps what the file says otherwise", () => {
    const specs = buildProjectSpecs("p", [input("01-a.md", "---\nstatus: draft\n---\n"), input("02-b.md", "---\nstatus: done\n---\n"), input("03-c.md", "# C")], (relative) =>
      relative.endsWith("01-a.md")
        ? { stage: "pr", since: 5, agentId: "ag", prUrl: "https://github.com/o/r/pull/9" }
        : relative.endsWith("03-c.md")
          ? { stage: "merged", since: 5, agentId: "ag2", prUrl: null }
          : { stage: "running", since: 1, agentId: "x", prUrl: null },
    );
    // The spec's own "review" is the owner reading it; a PR is a stage of implementing.
    expect(specs[0]?.status).toBe("implementing");
    expect(specs[0]?.stage).toBe("pr");
    expect(specs[0]?.prs).toEqual([{ label: "#9", url: "https://github.com/o/r/pull/9", merged: false }]);
    expect(specs[1]?.status).toBe("done");
    expect(specs[2]?.status).toBe("done");
  });
});

describe("SPEC-AANN names and lifecycle statuses", () => {
  it("reads all six statuses and their common spellings", () => {
    const status = (word: string) => parseSpec("a.md", `---\nstatus: ${word}\n---\n`).fileStatus;
    expect(["draft", "review", "approved", "implementing", "done", "cancelled"].map(status)).toEqual(["draft", "review", "approved", "implementing", "done", "cancelled"]);
    expect([status("in-progress"), status("in review"), status("superseded"), status("Implemented"), status("ready"), status("canceled")]).toEqual(["implementing", "review", "cancelled", "done", "approved", "cancelled"]);
    expect(parseSpec("a.md", "---\nstatus: implementing\n---\n").problems).toEqual([]);
  });

  it("numbers, names and scopes SPEC-AANN files, and links them by any form of reference", () => {
    const specs = buildProjectSpecs(
      "p",
      [
        input("SPEC-1101-tenancy.md", "# Tenancy\n"),
        input("SPEC-1102-feature-flags.md", "---\nstatus: implementing\n---\n# Feature Flags\n"),
        input("SPEC-1201-project-management.md", "---\nafter: SPEC-1102-feature-flags\n---\n"),
        input("SPEC-1202-boards.md", "---\nafter: SPEC-1101, 1102\nstatus: superseded\nsuperseded_by: SPEC-1203\n---\n"),
        input("SPEC-1203-boards-v2.md", ""),
      ],
      () => null,
    );
    const by = (num: string) => specs.find((spec) => spec.num === num) as (typeof specs)[number];
    expect(by("1102").id).toBe("SPEC-1102");
    expect(by("1102").scope).toBe("11");
    expect(by("1102").title).toBe("Feature Flags");
    expect(by("1201").title).toBe("project management");
    // Without after: a spec waits for the one before it in the same module only.
    expect(by("1102").waitsFor).toEqual(["p:docs/specs/SPEC-1101-tenancy.md"]);
    expect(by("1201").waitsFor).toEqual(["p:docs/specs/SPEC-1102-feature-flags.md"]);
    expect(by("1202").waitsFor).toEqual(["p:docs/specs/SPEC-1101-tenancy.md", "p:docs/specs/SPEC-1102-feature-flags.md"]);
    expect(by("1203").waitsFor).toEqual(["p:docs/specs/SPEC-1202-boards.md"]);
    expect(by("1202").supersededBy).toBe("p:docs/specs/SPEC-1203-boards-v2.md");
    expect(specs.flatMap((spec) => spec.problems)).toEqual([]);
  });
});

describe("edits", () => {
  it("sets the status line and keeps everything else", () => {
    expect(withStatus("---\ntitle: X\nstatus: ready\nafter: 01\n---\nBody\n", "done")).toBe("---\ntitle: X\nstatus: done\nafter: 01\n---\nBody\n");
    expect(withStatus("---\ntitle: X\nafter: 01\n---\nBody\n", "draft")).toBe("---\ntitle: X\nstatus: draft\nafter: 01\n---\nBody\n");
    expect(withStatus("# Plain\n", "review")).toBe("---\nstatus: review\n---\n# Plain\n");
    expect(withStatus("---\r\ntitle: X\r\n---\r\nB", "done")).toBe("---\r\ntitle: X\r\nstatus: done\r\n---\r\nB");
  });
});

describe("specs service files", () => {
  let dir = "";
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("reads docs/specs, writes status and edits inside it only", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "mc-specs-"));
    await mkdir(path.join(dir, "docs/specs"), { recursive: true });
    await writeFile(path.join(dir, "docs/specs/01-a.md"), "---\ntitle: A\n---\n# A\n");
    await writeFile(path.join(dir, "docs/specs/README.md"), "# readme\n");
    const project = { id: "p1", name: "shop", path: dir };
    const catalog = { read: async () => ({ projects: [project], profiles: [], error: null }), cached: () => ({ projects: [project], profiles: [], error: null }), project: () => project, launchConfig: async () => ({ provider: "x" }) };
    const queueSnapshot = () => ({ plans: [], tasks: [] }) as unknown as QueueSnapshot;
    const store = { state: { inbox: [], trackedPrs: [] } } as never;
    const noop = () => undefined;
    const log = { info: noop, warn: noop, error: noop, debug: noop } as never;
    const service = createSpecs({ catalog: catalog as never, queueSnapshot, store, hostLabel: () => "here", log });
    const seen: unknown[] = [];
    const off = service.addWatcher((snapshot) => seen.push(snapshot));
    await service.rescan({} as never);
    const last = seen[seen.length - 1] as { projects: { folder: string; specs: { path: string; fileStatus: string }[] }[] };
    expect(last.projects[0]?.folder).toBe("docs/specs");
    expect(last.projects[0]?.specs.map((spec) => spec.path)).toEqual(["docs/specs/01-a.md"]);

    expect((await service.setStatus("p1", "docs/specs/01-a.md", "draft")).ok).toBe(true);
    expect(await readFile(path.join(dir, "docs/specs/01-a.md"), "utf8")).toBe("---\ntitle: A\nstatus: draft\n---\n# A\n");
    expect((await service.setStatus("p1", "docs/specs/../../x.md", "draft")).ok).toBe(false);
    expect((await service.setStatus("p1", "src/01-a.md", "draft")).ok).toBe(false);

    const read = await service.read("p1", "docs/specs/01-a.md");
    expect((await service.save("p1", "docs/specs/01-a.md", "# changed\n", read.editedAt - 5)).ok).toBe(false);
    expect((await service.save("p1", "docs/specs/01-a.md", "# changed\n", read.editedAt)).ok).toBe(true);
    off();
    service.stop();
  });

  it("reads a worktree you pick, and marks specs that read differently elsewhere", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "mc-main-"));
    const tree = await mkdtemp(path.join(os.tmpdir(), "mc-tree-"));
    for (const at of [root, tree]) await mkdir(path.join(at, "docs/specs"), { recursive: true });
    await writeFile(path.join(root, "docs/specs/01-a.md"), "# A\n\nold rule\n");
    await writeFile(path.join(tree, "docs/specs/01-a.md"), "# A\n\nnew rule\n");
    await writeFile(path.join(root, "docs/specs/02-b.md"), "# B\n");
    await writeFile(path.join(tree, "docs/specs/02-b.md"), "# B\n");
    const project = { id: "p1", name: "shop", path: root };
    const catalog = { read: async () => ({ projects: [project], profiles: [], error: null }), cached: () => ({ projects: [project], profiles: [], error: null }), project: () => project, launchConfig: async () => ({ provider: "x" }) };
    const queueSnapshot = () => ({ plans: [], tasks: [] }) as unknown as QueueSnapshot;
    const store = { state: { inbox: [], trackedPrs: [], specCheckouts: {} }, changed: () => undefined } as never;
    const noop = () => undefined;
    const log = { info: noop, warn: noop, error: noop, debug: noop } as never;
    const paseo = {
      workspaces: {
        list: async () => ({
          entries: [
            { projectId: "p1", projectRootPath: root, workspaceDirectory: root, workspaceKind: "checkout", name: "main", branch: "develop" },
            { projectId: "p1", projectRootPath: root, workspaceDirectory: tree, workspaceKind: "worktree", name: "pw", title: "password reset", branch: "feat/pw", status: "running" },
          ],
        }),
      },
    } as never;
    const service = createSpecs({ catalog: catalog as never, queueSnapshot, store, hostLabel: () => "here", log });
    const seen: SpecsSnapshot[] = [];
    const off = service.addWatcher((snapshot) => seen.push(snapshot));
    await service.rescan(paseo);
    let last = seen[seen.length - 1] as SpecsSnapshot;
    expect(last.projects[0]?.checkout).toEqual({ path: null, name: "Main checkout", branch: "develop" });
    expect(last.projects[0]?.checkouts.map((entry) => [entry.name, entry.branch, entry.changed])).toEqual([
      ["Main checkout", "develop", []],
      ["password reset", "feat/pw", ["docs/specs/01-a.md"]],
    ]);
    expect(last.projects[0]?.specs.map((spec) => [spec.file, spec.elsewhere.map((entry) => entry.name)])).toEqual([
      ["01-a.md", ["password reset"]],
      ["02-b.md", []],
    ]);
    const compared = await service.compare("p1:docs/specs/01-a.md", tree);
    expect(compared.ok).toBe(true);
    expect(compared.diff.filter((line) => line.kind !== "same").map((line) => `${line.kind} ${line.text}`)).toEqual(["del old rule", "add new rule"]);

    expect((await service.setCheckout(paseo, "p1", "/not/a/worktree")).ok).toBe(false);
    expect((await service.setCheckout(paseo, "p1", tree)).ok).toBe(true);
    last = seen[seen.length - 1] as SpecsSnapshot;
    expect(last.projects[0]?.checkout.name).toBe("password reset");
    expect(last.projects[0]?.specs[0]?.elsewhere.map((entry) => entry.name)).toEqual(["Main checkout"]);
    expect(service.find("p1:docs/specs/01-a.md")?.projectPath).toBe(tree);
    expect((await service.setCheckout(paseo, "p1", null)).ok).toBe(true);
    expect(service.find("p1:docs/specs/01-a.md")?.projectPath).toBe(root);
    off();
    service.stop();
  });
});

const TEMPLATE = `---
id: SPEC-1205
title: Card labels
status: review
approved_by: null       # set only on the owner's word: "owner, YYYY-MM-DD"
brief: docs/briefs/labels.md
design: []
design_approved: null
contract: null
design_system: DESIGN.md
prd: null
---

# SPEC-1205: Card labels

## Problem and outcome

<!-- Who has the problem, and what is true when this ships. -->

Board members can't tell cards apart at a glance.

When this ships, every card shows its labels.

## Scope and non-goals

- In: labels on cards
- Out: label analytics

## User stories

<!-- One row per story. -->

| ID | As a | I want | So that |
| --- | --- | --- | --- |
| US-01 | board member | to add a label to a card | I can sort work by kind |
| US-02 | board admin | to rename a label | names stay current |
| US-03 | viewer | to filter by label | I see only my work |
|  |  |  |  |

## Functional requirements and business rules

### FR-01: Add a label

Serves: US-01.

Members and admins may add up to 10 labels per card. An 11th is refused with a message.

### FR-02: Rename a label

Serves: US-02.

Only admins rename.

## Logical data and integration contracts

| Data or integration | States, invariants and promises | Owner |
| --- | --- | --- |
| Label | name unique per board | Boards |

## UI Design

### UI-01: Label picker

No mockup yet. /flow:design draws it.

### UI-02: Card chip

Chips show the label colour and name.

## Acceptance criteria and validation

| ID | Criterion | Covers | How it is proven |
| --- | --- | --- | --- |
| AC-01 | Adding an 11th label shows "Cards take 10 labels" | FR-01 | e2e test labels.spec.ts |
| AC-02 | Rename shows the new name on every card | FR-02 |  |

## Risks and rollback

- Feature flag labels.v1; turn off to roll back.

## Open questions and dependencies

| ID | Question or dependency | Status | Resolution |
| --- | --- | --- | --- |
| O1 | Colour per label or per board? | open | Recommended: per label — matches the mockups. Option: per board. |
| O2 | Needs SPEC-1102 feature flags | open |  |
| O3 | Max label length? | resolved | 24 characters (2026-11-30) |
`;

describe("Ren's spec template", () => {
  it("reads the Serves line in bold, italic, bullet and sentence forms", () => {
    for (const line of ["Serves: US-01.", "**Serves:** US-01, US-02", "- **Serves**: US-01", "_Serves_ US-01", "Members add labels. Serves: US-01."]) expect(isServesLine(line)).toBe(true);
    for (const line of ["Members serve the board.", "Observes US-01 indirectly"]) expect(isServesLine(line)).toBe(false);
    const bold = parseSpec("SPEC-1205-labels.md", TEMPLATE.replace("Serves: US-01.", "**Serves:** US-01.").replace("Serves: US-02.", "- *Serves:* US-02"));
    expect(bold.requirements.map((fr) => fr.serves)).toEqual([["US-01"], ["US-02"]]);
  });

  it("reads front matter links, the US table, FR and UI blocks, the AC table and the open rows", () => {
    const spec = parseSpec("SPEC-1205-labels.md", TEMPLATE);
    expect(spec.template).toBe(true);
    expect(spec.fileStatus).toBe("review");
    expect(spec.problems).toEqual([]);
    expect(spec.meta).toMatchObject({ specId: "SPEC-1205", approvedBy: null, brief: "docs/briefs/labels.md", design: [], designApproved: null, contract: null, prd: null, designSystem: "DESIGN.md" });
    expect(spec.title).toBe("Card labels");
    expect(spec.goal).toBe("Board members can't tell cards apart at a glance.\n\nWhen this ships, every card shows its labels.");
    expect(spec.storyIds).toEqual(["US-01", "US-02", "US-03"]);
    expect(spec.stories[0]).toBe("As a board member, I want to add a label to a card, so that I can sort work by kind");
    expect(spec.requirements.map((fr) => [fr.id, fr.title, fr.serves])).toEqual([
      ["FR-01", "Add a label", ["US-01"]],
      ["FR-02", "Rename a label", ["US-02"]],
    ]);
    expect(spec.requirements[0]?.text).toContain("An 11th is refused");
    expect(spec.surfaces.map((ui) => [ui.id, ui.mockup])).toEqual([
      ["UI-01", false],
      ["UI-02", true],
    ]);
    expect(spec.acceptIds).toEqual(["AC-01", "AC-02"]);
    expect(spec.acceptCovers).toEqual([["FR-01"], ["FR-02"]]);
    expect(spec.acceptProof).toEqual(["e2e test labels.spec.ts", null]);
    expect(spec.questions.map((q) => [q.id, q.dependency, q.options, q.recommended, q.reason])).toEqual([
      ["O1", false, ["per label", "per board"], 0, "matches the mockups"],
      ["O2", true, [], null, null],
    ]);
    expect(spec.decisions).toEqual(["O3: Max label length? → 24 characters (2026-11-30)"]);
    expect(spec.extras.map((extra) => extra.title)).toEqual(["Scope and non-goals", "Logical data and integration contracts", "Risks and rollback"]);
  });

  it("hints from the ids: unserved stories, uncovered FRs, missing proof and open rows", () => {
    const [spec] = buildProjectSpecs("p", [input("SPEC-1205-labels.md", TEMPLATE)], () => null);
    const texts = spec?.hints.map((hint) => `${hint.target}|${hint.kind}|${hint.text}`) ?? [];
    expect(texts).toContain("story:2|unserved|US-03 isn't served by any FR or covered by an AC.");
    expect(texts).toContain("accept:1|proof|AC-02 doesn't say how it is proven.");
    expect(texts).toContain("ui:0|empty|UI-01 has no mockup yet.");
    expect(texts).toContain("null|questions|2 open questions are still open. The owner approves only when every row is resolved.");
    expect(texts.some((text) => text.includes("No AC covers"))).toBe(false);
  });

  it("takes the order from SPEC refs in the open questions table, not after:", () => {
    expect(readFrontMatter(TEMPLATE).after).toEqual(["SPEC-1102"]);
    expect(readFrontMatter(TEMPLATE.replace("id: SPEC-1205", "id: SPEC-1205\nafter: none")).after).toEqual([]);
    expect(readFrontMatter("---\nid: SPEC-1\n---\n# X\n").after).toBeNull();
    const specs = buildProjectSpecs("p", [input("SPEC-1102-flags.md", "# Flags\n"), input("SPEC-1205-labels.md", TEMPLATE)], () => null);
    expect(specs[1]?.waitsFor).toEqual(["p:docs/specs/SPEC-1102-flags.md"]);
  });

  it("resolves a row in place: Status resolved, answer in Resolution", () => {
    const next = resolveQuestions(TEMPLATE, [{ questionId: "O1", answer: "per label", note: "a | b" }], "2026-12-01") as string;
    expect(next).toContain("| O1 | Colour per label or per board? | resolved | per label. a \\| b (2026-12-01) |");
    expect(next).toContain("| O2 | Needs SPEC-1102 feature flags | open |  |");
    expect(next).not.toContain("## Decisions");
    expect(parseSpec("x.md", next).questions.map((q) => q.id)).toEqual(["O2"]);
    expect(resolveQuestions(TEMPLATE, [{ questionId: "O3", answer: "x", note: "" }], "2026-12-01")).toBeNull();
  });

  it("approves only with no open rows, and going back clears approved_by", () => {
    expect(approveSpec(TEMPLATE, "2026-12-01")).toMatchObject({ ok: false });
    const resolved = resolveQuestions(TEMPLATE, [
      { questionId: "O1", answer: "per label", note: "" },
      { questionId: "O2", answer: "SPEC-1102 ships first", note: "" },
    ], "2026-12-01") as string;
    const result = approveSpec(resolved, "2026-12-01");
    expect(result.ok).toBe(true);
    const approved = (result as { text: string }).text;
    expect(approved).toContain("status: approved\n");
    expect(approved).toContain("approved_by: owner, 2026-12-01       # set only on the owner's word");
    expect(parseSpec("x.md", approved).meta.approvedBy).toBe("owner, 2026-12-01");
    const back = withStatus(approved, "review");
    expect(back).toContain("approved_by: null");
    expect(withStatus(approved, "implementing")).toContain("approved_by: owner, 2026-12-01");
    expect(parseSpec("x.md", TEMPLATE.replace("status: review", "status: approved")).problems.join(" ")).toContain("approved_by is empty");
  });
});
