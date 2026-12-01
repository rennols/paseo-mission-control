/**
 * Queue tab, board model: groups this host's queue snapshot by project for the project rail, the
 * All projects view and the Needs you strip. Pure functions of the snapshot, unit tested.
 */
import type { PlanView, QueueSnapshot, QueueTask, StepStatus } from "../shared/queue";

/** A single task's status, in the same shapes as plan steps. */
export function taskStatus(task: QueueTask, readyOrder: readonly string[]): StepStatus {
  switch (task.state) {
    case "queued":
      return readyOrder.includes(task.id) ? "ready" : "waiting";
    case "starting":
    case "running":
      return "running";
    case "finished":
      return "done";
    case "failed":
    case "stopped":
      return "held";
  }
}

export interface BoardItem {
  task: QueueTask;
  status: StepStatus;
  /** "Waits for 02", "Failed checks: npm test", or the task's outcome. */
  note: string | null;
  /** Queued steps held up behind it. */
  blocks: number;
  plan: PlanView | null;
}

export interface BoardProject {
  key: string;
  name: string;
  plans: PlanView[];
  tasks: BoardItem[];
  counts: Record<StepStatus, number>;
}

export interface Board {
  projects: BoardProject[];
  /** Everything that needs a click: held steps (their own fault, not blocked behind one) and failed or stopped tasks. */
  needsYou: BoardItem[];
  /** Every step and task by task id. */
  items: Map<string, BoardItem>;
  /** Task id → ids of steps that wait on it directly. */
  dependents: Map<string, string[]>;
}

function emptyCounts(): Record<StepStatus, number> {
  return { waiting: 0, ready: 0, running: 0, review: 0, done: 0, held: 0, blocked: 0 };
}

export function projectKey(task: QueueTask): string {
  return task.projectId ?? `name:${task.projectName}`;
}

/** Steps whose held status is their own (they failed), not inherited from a step they wait on. */
export function isOwnHold(item: BoardItem): boolean {
  return item.status === "held" && item.task.state !== "queued";
}

export function buildBoard(snapshot: QueueSnapshot): Board {
  const projects = new Map<string, BoardProject>();
  const items = new Map<string, BoardItem>();
  const dependents = new Map<string, string[]>();
  const projectFor = (task: QueueTask): BoardProject => {
    const key = projectKey(task);
    let project = projects.get(key);
    if (!project) {
      project = { key, name: task.projectName, plans: [], tasks: [], counts: emptyCounts() };
      projects.set(key, project);
    }
    return project;
  };

  for (const view of snapshot.plans) {
    const first = view.steps[0];
    if (!first) continue;
    const project = projectFor(first.task);
    project.plans.push(view);
    for (const step of view.steps) {
      const item: BoardItem = { task: step.task, status: step.status, note: step.note, blocks: step.blocks, plan: view };
      items.set(step.task.id, item);
      project.counts[step.status] += 1;
      for (const parent of step.task.dependsOn) dependents.set(parent, [...(dependents.get(parent) ?? []), step.task.id]);
    }
  }
  for (const task of snapshot.tasks) {
    const project = projectFor(task);
    const status = taskStatus(task, snapshot.readyOrder);
    const item: BoardItem = { task, status, note: task.outcome, blocks: 0, plan: null };
    project.tasks.push(item);
    project.counts[status] += 1;
    items.set(task.id, item);
  }

  const needsYou = [...items.values()].filter(isOwnHold).sort((a, b) => b.blocks - a.blocks || (a.task.finishedAt ?? 0) - (b.task.finishedAt ?? 0));
  return { projects: [...projects.values()], needsYou, items, dependents };
}

/** The step to show next to a plan's name: the first that needs you, else running, ready, waiting. */
export function planFocus(view: PlanView): PlanView["steps"][number] | null {
  for (const status of ["held", "running", "ready", "blocked", "waiting"] as const) {
    const step = view.steps.find((candidate) => candidate.status === status && (status !== "held" || candidate.task.state !== "queued"));
    if (step) return step;
  }
  return null;
}

/** Steps finished (done or in review) out of all steps. */
export function planProgress(view: PlanView): { done: number; total: number } {
  return { done: view.steps.filter((step) => step.status === "done" || step.status === "review").length, total: view.steps.length };
}

export type BoardFilter = "all" | "held" | "running" | "ready";

/** Whether a plan or task list has anything for a filter chip. */
export function matchesFilter(statuses: readonly StepStatus[], filter: BoardFilter): boolean {
  if (filter === "all") return true;
  return statuses.includes(filter);
}

/** A step's or task's short name: "03 Session UI" or the task title. */
export function itemLabel(task: QueueTask): string {
  return task.step ? `${task.step} ${task.title}` : task.title;
}
