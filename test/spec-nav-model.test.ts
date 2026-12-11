import { describe, expect, it } from "vitest";
import { byLastUsed, byProject, counts, rowShape, firstSpec, hereFirst, modules, needsYou, search, working } from "../client/spec-nav-model";
import type { SpecEntry, SpecProject } from "../shared/specs";

function spec(file: string, extra: Partial<SpecEntry> = {}): SpecEntry {
  const num = /(\d+)/.exec(file)?.[1] ?? "0";
  return {
    key: `p:${file}`, projectId: "p", path: `docs/specs/${file}`, file, num, id: `SPEC-${num}`, scope: num.length === 4 ? num.slice(0, 2) : null,
    supersededBy: null, title: file, fileStatus: "approved", status: "approved", stage: null, stageSince: null, agentId: null, goal: null,
    stories: [], acceptance: [], waitsFor: [], unblocks: [], prs: [], problems: [], editedAt: 1, storyBodies: [], questions: [],
    decisions: [], hints: [], storyCount: 0, questionCount: 0, hintCount: 0, slim: true, ...extra,
  };
}

const project = (specs: SpecEntry[]): SpecProject => ({ id: "p", name: "blueprint", folder: "docs/specs", specs, error: null });

describe("spec navigator", () => {
  const specs = [
    spec("SPEC-1101-a.md", { status: "done" }),
    spec("SPEC-1102-b.md", { status: "done" }),
    spec("SPEC-1201-c.md", { status: "implementing", stage: "running", stageSince: 5 }),
    spec("SPEC-1202-d.md", { stage: "needs", stageSince: 9 }),
    spec("SPEC-1203-e.md", { status: "review", stage: "pr", stageSince: 1 }),
    spec("SPEC-1204-labels.md", { status: "draft" }),
    spec("SPEC-1205-f.md", { status: "review" }),
  ];
  const projects = [project(specs)];

  it("lists what needs you and what is being built", () => {
    expect(needsYou(projects).map((item) => item.spec.num)).toEqual(["1202", "1205"]);
    expect(working(projects).map((item) => item.spec.num)).toEqual(["1201", "1203"]);
    expect(firstSpec(projects)).toBe("p:SPEC-1202-d.md");
  });

  it("adds drafts with open questions, groups by project and gives each row one shape", () => {
    const asking = [project([...specs, spec("SPEC-1206-q.md", { status: "draft", questionCount: 2 })]), { ...project([spec("SPEC-0101-z.md", { key: "q:z", projectId: "q", status: "review" })]), id: "q", name: "neuro" }];
    const items = needsYou(asking);
    expect(items.map((item) => item.spec.num)).toEqual(["1202", "1205", "0101", "1206"]);
    expect(byProject(items).map((group) => [group.project.name, group.items.length])).toEqual([["blueprint", 3], ["neuro", 1]]);
    expect(items.map((item) => rowShape(item.spec))).toEqual(["held", "approve", "approve", "questions"]);
  });

  it("opens in the project you last worked in, else where you are needed", () => {
    const tripwire: SpecProject = { id: "t", name: "tripwire", folder: "docs/specs", error: null, specs: [spec("SPEC-1001-x.md", { key: "t:SPEC-1001-x.md", projectId: "t", status: "done" }), spec("SPEC-2001-y.md", { key: "t:SPEC-2001-y.md", projectId: "t", status: "draft" })] };
    const both = [project(specs), tripwire];
    expect(firstSpec(both, "t")).toBe("t:SPEC-2001-y.md");
    expect(firstSpec(both, "gone")).toBe("p:SPEC-1202-d.md");
    expect(firstSpec(both, null)).toBe("p:SPEC-1202-d.md");
    const used = [
      { name: "old", lastPromptAt: "2026-12-10T08:00:00Z", statusEnteredAt: null, createdAt: null },
      { name: "new", lastPromptAt: null, statusEnteredAt: "2026-12-10T09:00:00Z", createdAt: null },
      { name: "none", lastPromptAt: null, statusEnteredAt: null, createdAt: null },
    ];
    expect([...used].sort(byLastUsed).map((entry) => entry.name)).toEqual(["new", "old", "none"]);
  });

  it("groups modules and folds finished ones", () => {
    const groups = modules(specs);
    expect(groups.map((group) => [group.scope, group.specs.length, group.finished, group.attention])).toEqual([
      ["11", 2, true, false],
      ["12", 5, false, true],
    ]);
    expect(counts(specs)).toMatchObject({ done: 2, draft: 1, approved: 1, implementing: 1, review: 2 });
  });

  it("searches every word across id, title and project", () => {
    expect(search(projects, "1204 lab").map((item) => item.spec.num)).toEqual(["1204"]);
    expect(search(projects, "blueprint", 2)).toHaveLength(2);
    expect(search(projects, "  ")).toEqual([]);
  });
});

describe("hereFirst", () => {
  const list = [{ id: "a" }, { id: "b" }, { id: "c" }];
  it("lists the project you are in first and keeps the rest in order", () => {
    expect(hereFirst(list, "c").map((p) => p.id)).toEqual(["c", "a", "b"]);
  });
  it("leaves the list alone when you are in none of them, or already in the first", () => {
    expect(hereFirst(list, null)).toBe(list);
    expect(hereFirst(list, "z")).toBe(list);
    expect(hereFirst(list, "a")).toBe(list);
  });
});
