/**
 * What the Specs navigator lists, worked out from the slim specs snapshot. Pure functions, unit
 * tested in test/spec-nav-model.test.ts. Scales to 1,000 specs: only an open project's modules and
 * an open module's specs are drawn.
 */
import { isClosed, type SpecEntry, type SpecProject, type SpecStatus } from "../shared/specs";

export interface NavItem {
  spec: SpecEntry;
  project: SpecProject;
}

const WORKING_STAGES = new Set(["running", "review", "pr", "queued"]);

/**
 * Waiting on you: the task building it is held (failed checks, a question, or stuck), then specs
 * in review that no task is building, which only you can read and approve, then drafts with open
 * questions only you can answer.
 */
export function needsYou(projects: readonly SpecProject[]): NavItem[] {
  const held: NavItem[] = [];
  const reading: NavItem[] = [];
  const asking: NavItem[] = [];
  for (const project of projects) {
    for (const spec of project.specs) {
      if (spec.stage === "needs") held.push({ spec, project });
      else if (!spec.stage && spec.status === "review") reading.push({ spec, project });
      else if (!spec.stage && spec.status === "draft" && spec.questionCount > 0) asking.push({ spec, project });
    }
  }
  held.sort((a, b) => (a.spec.stageSince ?? 0) - (b.spec.stageSince ?? 0));
  reading.sort((a, b) => b.spec.editedAt - a.spec.editedAt);
  asking.sort((a, b) => b.spec.editedAt - a.spec.editedAt);
  return [...held, ...reading, ...asking];
}

/** Items grouped by project, in the order each project first appears. */
export function byProject(items: readonly NavItem[]): { project: SpecProject; items: NavItem[] }[] {
  const out = new Map<string, { project: SpecProject; items: NavItem[] }>();
  for (const item of items) {
    const group = out.get(item.project.id) ?? { project: item.project, items: [] };
    group.items.push(item);
    out.set(item.project.id, group);
  }
  return [...out.values()];
}

/** Why a spec is on a list, as one shape: held, questions, approve, building, or its status. */
export function rowShape(spec: SpecEntry): "warn" | "held" | "questions" | "approve" | "stage" | "status" {
  if (spec.problems.length > 0) return "warn";
  if (spec.stage === "needs") return "held";
  if (spec.stage) return "stage";
  if (spec.questionCount > 0 && !isClosed(spec.status)) return "questions";
  if (spec.status === "review") return "approve";
  return "status";
}

/** Being built: queued, running, in review or in a PR. Running first, then by how long. */
export function working(projects: readonly SpecProject[]): NavItem[] {
  const rank = (spec: SpecEntry) => (spec.stage === "running" ? 0 : spec.stage === "review" || spec.stage === "pr" ? 1 : 2);
  const out: NavItem[] = [];
  for (const project of projects) for (const spec of project.specs) if (spec.stage && WORKING_STAGES.has(spec.stage)) out.push({ spec, project });
  return out.sort((a, b) => rank(a.spec) - rank(b.spec) || (a.spec.stageSince ?? 0) - (b.spec.stageSince ?? 0));
}

export type StatusCounts = Record<SpecStatus, number>;

export function counts(specs: readonly SpecEntry[]): StatusCounts {
  const out: StatusCounts = { draft: 0, review: 0, approved: 0, implementing: 0, done: 0, cancelled: 0 };
  for (const spec of specs) out[spec.status] += 1;
  return out;
}

export interface Module {
  /** "12" for SPEC-12NN files; null for specs without a module. */
  scope: string | null;
  specs: SpecEntry[];
  closed: number;
  finished: boolean;
  /** Something in it waits on you or has a problem. */
  attention: boolean;
}

export function modules(specs: readonly SpecEntry[]): Module[] {
  const groups = new Map<string | null, SpecEntry[]>();
  for (const spec of specs) {
    const list = groups.get(spec.scope) ?? [];
    list.push(spec);
    groups.set(spec.scope, list);
  }
  return [...groups.entries()].map(([scope, list]) => {
    const closed = list.filter((spec) => isClosed(spec.status)).length;
    return {
      scope,
      specs: list,
      closed,
      finished: scope !== null && closed === list.length,
      attention: list.some((spec) => spec.stage === "needs" || spec.problems.length > 0),
    };
  });
}

/** Up to `limit` specs whose id, title or file matches every word of the query. */
export function search(projects: readonly SpecProject[], query: string, limit = 50): NavItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const out: NavItem[] = [];
  for (const project of projects) {
    for (const spec of project.specs) {
      const hay = `${spec.id} ${spec.num} ${spec.title} ${spec.file} ${project.name}`.toLowerCase();
      if (words.every((word) => hay.includes(word))) out.push({ spec, project });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/** The spec to show first on a desk: one waiting on you, else one being built, else the first open one. */
export function firstSpec(projects: readonly SpecProject[], preferProject: string | null = null): string | null {
  // The project you were last working in comes first, when it has specs.
  const preferred = preferProject ? projects.filter((project) => project.id === preferProject && project.specs.length > 0) : [];
  if (preferred.length > 0 && preferred !== projects) {
    const found = firstSpec(preferred);
    if (found) return found;
  }
  const needs = needsYou(projects)[0];
  if (needs) return needs.spec.key;
  const busy = working(projects)[0];
  if (busy) return busy.spec.key;
  for (const project of projects) for (const spec of project.specs) if (!isClosed(spec.status)) return spec.key;
  return projects.find((project) => project.specs.length > 0)?.specs[0]?.key ?? null;
}

type Recency = { lastPromptAt: string | null; statusEnteredAt: string | null; createdAt: string | null };

/** When a workspace was last used: its latest prompt, else its latest status change, else its creation. */
export function lastUsedAt(workspace: Recency): number {
  return Date.parse(workspace.lastPromptAt ?? workspace.statusEnteredAt ?? workspace.createdAt ?? "") || 0;
}

/** Most recently used first. */
export function byLastUsed(a: Recency, b: Recency): number {
  return lastUsedAt(b) - lastUsedAt(a);
}

/** The project you are in first, the rest in their order. */
export function hereFirst<T extends { id: string }>(projects: T[], here: string | null): T[] {
  const index = here ? projects.findIndex((project) => project.id === here) : -1;
  if (index <= 0) return projects;
  return [projects[index] as T, ...projects.slice(0, index), ...projects.slice(index + 1)];
}
