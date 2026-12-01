import { mkdtemp, readFile, writeFile, mkdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildProjectSpecs, folderScopes, newSpecFile, nextNumber, parseSpec, scopedPrefix, slugify, storyTitle, withStatus, type SpecInput } from "../server/specs/model";
import { createSpecs } from "../server/specs/specs";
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
    expect(spec.fileStatus).toBe("ready");
    expect(spec.after).toEqual(["06"]);
    expect(spec.prs).toEqual(["51", "https://github.com/o/r/pull/52"]);
    expect(spec.goal).toBe("Customers get an invoice for every paid order, with tax per region.");
    expect(spec.stories).toEqual(["Invoice model", "Tax rates per region", "Invoice line items"]);
    expect(spec.acceptance).toEqual(["Totals match to the cent", "PDF under 1 s"]);
    expect(spec.problems).toEqual([]);
  });

  it("treats no status as ready, maps synonyms and flags unknown words", () => {
    expect(parseSpec("a.md", "# A\n").fileStatus).toBe("ready");
    expect(parseSpec("a.md", "---\nstatus: wip\n---\n").fileStatus).toBe("draft");
    expect(parseSpec("a.md", "---\nstatus: shipped\n---\n").fileStatus).toBe("done");
    const odd = parseSpec("a.md", "---\nstatus: someday\n---\n");
    expect(odd.fileStatus).toBe("ready");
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

  it("moves a draft or ready spec on with its task, and keeps what the file says otherwise", () => {
    const specs = buildProjectSpecs("p", [input("01-a.md", "---\nstatus: draft\n---\n"), input("02-b.md", "---\nstatus: done\n---\n"), input("03-c.md", "# C")], (relative) =>
      relative.endsWith("01-a.md")
        ? { stage: "pr", since: 5, agentId: "ag", prUrl: "https://github.com/o/r/pull/9" }
        : relative.endsWith("03-c.md")
          ? { stage: "merged", since: 5, agentId: "ag2", prUrl: null }
          : { stage: "running", since: 1, agentId: "x", prUrl: null },
    );
    expect(specs[0]?.status).toBe("review");
    expect(specs[0]?.stage).toBe("pr");
    expect(specs[0]?.prs).toEqual([{ label: "#9", url: "https://github.com/o/r/pull/9", merged: false }]);
    expect(specs[1]?.status).toBe("done");
    expect(specs[2]?.status).toBe("done");
  });
});

describe("SPEC-AANN names and lifecycle statuses", () => {
  it("reads all six statuses and their common spellings", () => {
    const status = (word: string) => parseSpec("a.md", `---\nstatus: ${word}\n---\n`).fileStatus;
    expect(["draft", "ready", "implementing", "review", "done", "superseded"].map(status)).toEqual(["draft", "ready", "implementing", "review", "done", "superseded"]);
    expect([status("in-progress"), status("in review"), status("superseeded"), status("Implemented")]).toEqual(["implementing", "review", "superseded", "done"]);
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

  it("names new specs after the folder's pattern", () => {
    const files = ["SPEC-1101-a.md", "SPEC-1102-b.md", "SPEC-1201-c.md", "README.md"];
    expect(scopedPrefix(files)).toBe("SPEC");
    expect(folderScopes(files)).toEqual(["11", "12"]);
    expect(newSpecFile(files, "Gift cards", "11")).toEqual({ ok: true, file: "SPEC-1103-gift-cards.md" });
    expect(newSpecFile(files, "Search", "13")).toEqual({ ok: true, file: "SPEC-1301-search.md" });
    expect(newSpecFile(files, "Search", null).ok).toBe(false);
    expect(newSpecFile(["01-a.md"], "Next", null)).toEqual({ ok: true, file: "02-next.md" });
  });
});

describe("edits", () => {
  it("sets the status line and keeps everything else", () => {
    expect(withStatus("---\ntitle: X\nstatus: ready\nafter: 01\n---\nBody\n", "done")).toBe("---\ntitle: X\nstatus: done\nafter: 01\n---\nBody\n");
    expect(withStatus("---\ntitle: X\nafter: 01\n---\nBody\n", "draft")).toBe("---\ntitle: X\nstatus: draft\nafter: 01\n---\nBody\n");
    expect(withStatus("# Plain\n", "ready")).toBe("---\nstatus: ready\n---\n# Plain\n");
    expect(withStatus("---\r\ntitle: X\r\n---\r\nB", "done")).toBe("---\r\ntitle: X\r\nstatus: done\r\n---\r\nB");
  });

  it("numbers and names new specs", () => {
    expect(nextNumber(["01-a.md", "09-b.md", "notes.md"])).toBe("10");
    expect(nextNumber([])).toBe("01");
    expect(nextNumber(["007-x.md"])).toBe("008");
    expect(slugify("Partial refunds! (v2)")).toBe("partial-refunds-v2");
    expect(slugify("???")).toBe("spec");
  });
});

describe("specs service files", () => {
  let dir = "";
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("reads docs/specs, writes status and new specs inside it only", async () => {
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

    const created = await service.create({} as never, "p1", "Partial refunds");
    expect(created.path).toBe("docs/specs/02-partial-refunds.md");
    expect(await readFile(path.join(dir, created.path as string), "utf8")).toContain("status: draft");

    const read = await service.read("p1", "docs/specs/01-a.md");
    expect((await service.save("p1", "docs/specs/01-a.md", "# changed\n", read.editedAt - 5)).ok).toBe(false);
    expect((await service.save("p1", "docs/specs/01-a.md", "# changed\n", read.editedAt)).ok).toBe(true);
    off();
    service.stop();
  });
});
