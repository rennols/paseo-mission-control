/**
 * Pure plan rules: reading a folder of spec files into ordered steps with dependencies, and where
 * each queued step stands. No Paseo, git, files or timers here, so every rule is unit tested
 * (test/queue-plan.test.ts). Reading the folder is ./spec-folder.ts.
 *
 * A step starts only when every step it depends on finished cleanly: it finished, is not working
 * again, left no uncommitted changes, and its last turn had no failed checks and no question. Or
 * the user used "Mark done" on it. A step that failed, was stopped or did not finish cleanly is
 * held, and so is everything that waits on it. Steps that don't depend on it keep running.
 */
import type { PlanStep, QueueTask, StepStatus } from "../../shared/queue";

/** Turn summaries are written after the turn's git snapshot; wait this long for one. */
export const OUTCOME_GRACE_MS = 2 * 60_000;
/** At most this many specs in one plan. */
export const MAX_SPECS = 50;

// ---------------------------------------------------------------------------------------------
// Spec files
// ---------------------------------------------------------------------------------------------

export interface SpecFile {
  /** File name inside the folder, e.g. `03-billing.md`. */
  file: string;
  /** The first part of the file: front matter and the first heading are read from it. */
  head: string;
}

export interface PlannedSpec {
  file: string;
  step: string;
  title: string;
  /** Indexes into the planned list of the specs it waits for, in the order written. */
  after: number[];
}

export interface SpecPlan {
  specs: PlannedSpec[];
  /** Problems that stop the plan from being queued. */
  errors: string[];
  warnings: string[];
}

interface FrontMatter {
  title: string | null;
  /** Null: not given (waits for the spec before it). Empty: `after: none`. */
  after: string[] | null;
}

/** Reads `title:` and `after:` from a leading `---` block. Other keys are ignored. */
export function readFrontMatter(head: string): FrontMatter {
  const result: FrontMatter = { title: null, after: null };
  const match = /^﻿?---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/.exec(head);
  if (!match) return result;
  for (const line of (match[1] ?? "").split(/\r?\n/)) {
    const pair = /^\s*([A-Za-z_-]+)\s*:\s*(.*?)\s*$/.exec(line);
    if (!pair) continue;
    const key = (pair[1] ?? "").toLowerCase();
    const raw = (pair[2] ?? "").replace(/^\[(.*)\]$/, "$1");
    if (key === "title") result.title = unquote(raw) || null;
    if (key === "after" || key === "depends_on" || key === "depends-on") {
      const refs = raw
        .split(",")
        .map((ref) => unquote(ref.trim()))
        .filter(Boolean);
      result.after = refs.length === 1 && /^(none|-|\[\])$/i.test(refs[0] as string) ? [] : refs;
      if (raw.trim() === "" || raw.trim() === "[]") result.after = [];
    }
  }
  // The spec template keeps dependencies in its "Open questions and dependencies" table, not in
  // after:. Without after:, the SPEC-NNNN refs in that table's question column are the order.
  if (result.after === null) {
    const own = /^\s*id\s*:\s*["']?(SPEC-?\d+)/im.exec(match[1] ?? "")?.[1]?.toUpperCase().replace(/^SPEC-?/, "") ?? null;
    const refs = tableDependencies(head.slice(match[0].length));
    if (refs !== null) result.after = refs.filter((ref) => ref.replace(/^SPEC-/, "") !== own);
  }
  return result;
}

/** SPEC-NNNN refs in the first column after ID of the "Open questions and dependencies" table; null without one. */
export function tableDependencies(body: string): string[] | null {
  const lines = body.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/);
  const start = lines.findIndex((line) => /^#{2,6}\s+open\s+questions?\s+and\s+dependenc/i.test(line.trim()));
  if (start < 0) return null;
  const refs: string[] = [];
  let header: string[] | null = null;
  for (let i = start + 1; i < lines.length; i++) {
    const line = (lines[i] ?? "").trim();
    if (/^#{1,6}\s/.test(line)) break;
    if (!line.startsWith("|")) {
      if (header) break;
      continue;
    }
    const cells = line.replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
    if (!header) {
      header = cells.map((cell) => cell.toLowerCase());
      continue;
    }
    if (/^:?-{2,}/.test(cells[0] ?? "")) continue;
    const at = header.findIndex((cell) => /question|dependency/.test(cell));
    for (const ref of (cells[at >= 0 ? at : 1] ?? "").toUpperCase().match(/\bSPEC-?\d+\b/g) ?? []) {
      const norm = ref.replace(/^SPEC-?/, "SPEC-");
      if (!refs.includes(norm)) refs.push(norm);
    }
  }
  return header ? refs : null;
}

function unquote(text: string): string {
  return text.replace(/^(["'])(.*)\1$/, "$2").trim();
}

function stem(file: string): string {
  return file.replace(/\.[^.]+$/, "");
}

/** A leading number, alone or after a word prefix: "03-x" → "03", "SPEC-1102-x" → "1102". */
const NUMBERED = /^(?:[A-Za-z]+[-_ ]?)?(\d+)(?=$|[-_. ])/;

/**
 * "03-billing.md" → "03", "SPEC-1102-feature-flags.md" → "1102". A file without a number uses its
 * name without the extension.
 */
export function stepLabel(file: string): string {
  return NUMBERED.exec(stem(file))?.[1] ?? stem(file);
}

/**
 * The scope (module) of a SPEC-AANN file: "SPEC-1102-x.md" → "11". Null for other names, such as
 * "03-x.md". Without `after:`, a spec waits for the one before it in the same scope.
 */
export function specScope(file: string): string | null {
  return /^[A-Za-z]+[-_ ]?(\d{2})\d{2}(?=$|[-_. ])/.exec(stem(file))?.[1] ?? null;
}

/** Index of the spec before `index` in the same scope, or -1. */
export function previousInScope(files: readonly { file: string }[], index: number): number {
  const scope = specScope(files[index]?.file ?? "");
  for (let i = index - 1; i >= 0; i--) if (specScope(files[i]?.file ?? "") === scope) return i;
  return -1;
}

/** The number a reference names: "03", "3", "SPEC-1105", "SPEC-1105-audit-logging" or a file name. */
export function refNumber(ref: string): string | null {
  return NUMBERED.exec(stem(ref.trim()))?.[1] ?? null;
}

/** The front matter title, else the first Markdown heading, else the file name. */
export function specTitle(file: string, head: string): string {
  const front = readFrontMatter(head).title;
  if (front) return front.slice(0, 120);
  const body = head.replace(/^﻿?---\r?\n[\s\S]*?\r?\n---\s*(?:\r?\n|$)/, "");
  const heading = /^#{1,3}\s+(.+?)\s*#*\s*$/m.exec(body)?.[1];
  if (heading) return heading.slice(0, 120);
  return stem(file).replace(/^(?:[A-Za-z]+[-_ ]?)?\d+[-_. ]*/, "").replace(/[-_]+/g, " ").trim() || stem(file);
}

/** By number when both files have one (`2-x.md` before `10-x.md`, `SPEC_1101` before `SPEC-1102`), else natural order. */
export function sortSpecFiles<T extends { file: string }>(files: readonly T[]): T[] {
  const num = (file: string) => NUMBERED.exec(stem(file))?.[1];
  return [...files].sort((a, b) => {
    const x = num(a.file);
    const y = num(b.file);
    if (x !== undefined && y !== undefined && Number(x) !== Number(y)) return Number(x) - Number(y);
    return a.file.localeCompare(b.file, "en", { numeric: true, sensitivity: "base" });
  });
}

/**
 * Orders the spec files and resolves `after:`. A reference matches a step label ("03" or "3"), a
 * file name, or a file name without its extension. Without `after:` a spec waits for the one before
 * it, so a plain folder runs in order.
 */
export function planSpecs(input: readonly SpecFile[]): SpecPlan {
  const files = sortSpecFiles(input);
  const errors: string[] = [];
  const warnings: string[] = [];
  if (files.length === 0) return { specs: [], errors: ["No .md files in that folder."], warnings };
  if (files.length > MAX_SPECS) errors.push(`${files.length} spec files; a plan holds at most ${MAX_SPECS}.`);

  const labels = files.map((file) => stepLabel(file.file));
  const seen = new Map<string, string>();
  labels.forEach((label, index) => {
    const other = seen.get(label);
    if (other) errors.push(`${other} and ${files[index]?.file} both have step ${label}. Rename one.`);
    else seen.set(label, files[index]?.file ?? "");
  });

  function resolve(ref: string): number {
    const lower = ref.toLowerCase();
    let index = files.findIndex((file, i) => labels[i]?.toLowerCase() === lower || file.file.toLowerCase() === lower || stem(file.file).toLowerCase() === lower);
    const number = refNumber(ref);
    if (index < 0 && number !== null) index = labels.findIndex((label) => /^\d+$/.test(label) && Number(label) === Number(number));
    return index;
  }

  const specs: PlannedSpec[] = files.map((file, index) => {
    const front = readFrontMatter(file.head);
    const after: number[] = [];
    if (front.after === null) {
      const previous = previousInScope(files, index);
      if (previous >= 0) after.push(previous);
    } else {
      for (const ref of front.after) {
        const target = resolve(ref);
        if (target < 0) errors.push(`${file.file}: "after: ${ref}" matches no spec in the folder.`);
        else if (target === index) errors.push(`${file.file} waits for itself.`);
        else if (!after.includes(target)) after.push(target);
      }
    }
    return { file: file.file, step: labels[index] ?? stem(file.file), title: specTitle(file.file, file.head), after };
  });

  const cycle = findCycle(specs);
  if (cycle) errors.push(`These specs wait for each other: ${cycle.map((index) => specs[index]?.step).join(" → ")}.`);

  for (const spec of specs) {
    if (spec.after.length > 1) {
      const last = specs[spec.after[spec.after.length - 1] as number];
      const others = spec.after.slice(0, -1).map((index) => specs[index]?.step);
      warnings.push(`${spec.step} waits for ${spec.after.map((index) => specs[index]?.step).join(", ")} but starts from ${last?.step}'s branch only. Merge ${others.join(", ")} into it first, or list the one it builds on last.`);
    }
  }
  return { specs, errors, warnings };
}

/** One cycle as spec indexes (first repeated at the end), or null. */
function findCycle(specs: readonly PlannedSpec[]): number[] | null {
  const state = new Map<number, "open" | "done">();
  const path: number[] = [];
  function visit(index: number): number[] | null {
    if (state.get(index) === "done") return null;
    if (state.get(index) === "open") return [...path.slice(path.indexOf(index)), index];
    state.set(index, "open");
    path.push(index);
    for (const next of specs[index]?.after ?? []) {
      const found = visit(next);
      if (found) return found;
    }
    path.pop();
    state.set(index, "done");
    return null;
  }
  for (let index = 0; index < specs.length; index++) {
    const found = visit(index);
    if (found) return found;
  }
  return null;
}

/** The prompt a spec's agent gets. The spec text goes in only when the file isn't committed. */
export function specPrompt(input: {
  specPath: string;
  step: string;
  index: number;
  total: number;
  planName: string;
  buildsOn: { step: string; specPath: string }[];
  inlineText: string | null;
}): string {
  const lines = [`Implement the spec in \`${input.specPath}\`. It is step ${input.step} (${input.index + 1} of ${input.total}) of the plan "${input.planName}".`];
  if (input.buildsOn.length > 0) {
    lines.push("", `This branch already has the work for ${input.buildsOn.map((dep) => `\`${dep.specPath}\``).join(", ")}. Build on it.`);
  }
  lines.push("", "Implement only this spec. When you are done, run the project's checks, then commit your work on this branch. Do not push or open a pull request.");
  if (input.inlineText !== null) lines.push("", `The spec file is not committed on this branch, so here is its text:`, "", input.inlineText);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------
// Where a step stands
// ---------------------------------------------------------------------------------------------

/** What a finished task's last turn said, from its turn summary. "pending": no summary yet. */
export type TurnOutcome = { failedChecks: string[]; question: string | null } | "pending";

export interface PlanContext {
  now: number;
  /** The task's latest turn summary since it started, or "pending" while none is stored. */
  outcome(task: QueueTask): TurnOutcome;
  /** Its agent is working again (a follow-up in its chat). */
  busy(agentId: string): boolean;
  /** Its changes are an open item in the Review inbox. */
  inReview(agentId: string): boolean;
}

export interface StepState {
  status: StepStatus;
  note: string | null;
  /** True when the task itself is the reason (not a step it waits on). */
  own: boolean;
  /** Blocked: the held steps at the root of it. */
  rootIds?: string[];
}

function label(task: QueueTask): string {
  return task.step ?? task.title;
}

/**
 * Why a finished, failed or stopped task does not count as finished cleanly, or null when it does.
 * "wait" while its result is still being read or its agent is working again.
 */
export function problemOf(task: QueueTask, context: PlanContext): string | null | "wait" {
  if (task.skipped && task.state !== "queued" && task.state !== "starting" && task.state !== "running") return null;
  if (task.state === "failed") return task.outcome ?? "Failed";
  if (task.state === "stopped") return task.outcome ?? "Stopped";
  if (task.state !== "finished") return "wait";
  if (task.agentId && context.busy(task.agentId)) return "wait";
  if (task.uncommitted) return "Left uncommitted changes. Commit them in its chat, or Mark done.";
  const outcome = context.outcome(task);
  if (outcome === "pending") return context.now - (task.finishedAt ?? context.now) < OUTCOME_GRACE_MS ? "wait" : null;
  if (outcome.failedChecks.length > 0) return `Failed checks: ${outcome.failedChecks.slice(0, 2).join("; ")}`;
  if (outcome.question) return `Ended with a question: ${outcome.question.slice(0, 140)}`;
  return null;
}

/** Status of every task in the list, by id. Tasks outside a plan get one too. */
export function stepStates(tasks: readonly QueueTask[], context: PlanContext): Map<string, StepState> {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const states = new Map<string, StepState>();
  const visiting = new Set<string>();

  function of(task: QueueTask): StepState {
    const known = states.get(task.id);
    if (known) return known;
    if (visiting.has(task.id)) return { status: "held", note: "Waits for itself", own: true };
    visiting.add(task.id);
    const state = compute(task);
    visiting.delete(task.id);
    states.set(task.id, state);
    return state;
  }

  function compute(task: QueueTask): StepState {
    if (task.state === "starting" || task.state === "running") return { status: "running", note: null, own: false };
    if (task.state !== "queued") {
      const problem = problemOf(task, context);
      if (problem === "wait") {
        const working = task.agentId !== null && context.busy(task.agentId);
        return { status: "running", note: working ? "Working again in its chat" : "Reading its result", own: false };
      }
      if (problem !== null) return { status: "held", note: problem, own: true };
      if (task.skipped) return { status: "done", note: "Marked done", own: false };
      return { status: task.agentId && context.inReview(task.agentId) ? "review" : "done", note: null, own: false };
    }
    const waiting: string[] = [];
    const roots: string[] = [];
    for (const id of task.dependsOn) {
      const parent = byId.get(id);
      if (!parent) continue; // Cleared from the list: nothing to wait for.
      const parentState = of(parent);
      if (parentState.status === "held" || parentState.status === "blocked") {
        for (const root of parentState.status === "held" ? [parent.id] : (parentState.rootIds ?? [parent.id])) if (!roots.includes(root)) roots.push(root);
        continue;
      }
      if (parentState.status !== "done" && parentState.status !== "review") waiting.push(label(parent));
    }
    if (roots.length > 0) {
      const names = roots.map((id) => (byId.get(id) ? label(byId.get(id) as QueueTask) : id));
      return { status: "blocked", note: `Blocked by ${names.join(" and ")}, which ${names.length === 1 ? "needs" : "need"} you`, own: false, rootIds: roots };
    }
    if (waiting.length > 0) return { status: "waiting", note: `Waits for ${waiting.join(", ")}`, own: false };
    return { status: "ready", note: null, own: false };
  }

  for (const task of tasks) of(task);
  return states;
}

/** Queued tasks that wait on this one, directly or through other queued tasks. */
export function dependents(tasks: readonly QueueTask[], taskId: string): QueueTask[] {
  const found = new Set<string>();
  const queue = [taskId];
  while (queue.length > 0) {
    const current = queue.shift() as string;
    for (const task of tasks) {
      if (task.state === "queued" && task.dependsOn.includes(current) && !found.has(task.id)) {
        found.add(task.id);
        queue.push(task.id);
      }
    }
  }
  return tasks.filter((task) => found.has(task.id));
}

/** The plan's steps for the Queue tab, in file order, with what each held step blocks. */
export function planSteps(planTasks: readonly QueueTask[], allTasks: readonly QueueTask[], states: Map<string, StepState>): PlanStep[] {
  return planTasks.map((task) => {
    const state = states.get(task.id) ?? { status: "waiting" as const, note: null, own: false };
    return {
      task,
      status: state.status,
      note: state.note,
      blocks: state.status === "held" && state.own ? dependents(allTasks, task.id).length : 0,
    };
  });
}

/** The ref a task branches off: the branch of the last step it waits for, else its own base. */
export function baseRefFor(task: QueueTask, tasks: readonly QueueTask[]): string | null {
  for (let index = task.dependsOn.length - 1; index >= 0; index--) {
    const parent = tasks.find((candidate) => candidate.id === task.dependsOn[index]);
    if (parent?.branch) return parent.branch;
  }
  return task.baseRef;
}

/** True when a task is still needed as a dependency of a task that hasn't run yet. */
export function isNeeded(task: QueueTask, tasks: readonly QueueTask[]): boolean {
  return tasks.some((candidate) => candidate.state === "queued" && candidate.dependsOn.includes(task.id));
}

export interface NextUp {
  text: string;
  tone: "idle" | "go" | "wait" | "blocked";
  /** Queued tasks that may start now, in the order they will. */
  readyOrder: string[];
}

function named(task: QueueTask): string {
  return task.step ? `${task.step} ${task.title}` : task.title;
}

/**
 * One sentence for the top of the Queue tab: what starts next, or why nothing can. Reads only the
 * step states and slot counts, so it never disagrees with what the dispatcher does.
 */
export function describeNext(
  tasks: readonly QueueTask[],
  states: Map<string, StepState>,
  slots: { busy: number; limit: number; dispatcherReady: boolean },
): NextUp {
  const queued = tasks.filter((task) => task.state === "queued");
  const running = tasks.filter((task) => task.state === "starting" || task.state === "running").length;
  const ready = queued.filter((task) => (states.get(task.id)?.status ?? "ready") === "ready");
  const readyOrder = ready.map((task) => task.id);
  const free = Math.max(0, slots.limit - slots.busy);
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

  if (queued.length === 0) {
    return { text: running > 0 ? `${plural(running, "queue run")} working. Nothing else is queued.` : "Nothing queued. Add a task or queue a plan.", tone: "idle", readyOrder };
  }
  if (!slots.dispatcherReady) return { text: "Starting up: queued work starts once Mission Control has connected to Paseo.", tone: "wait", readyOrder };
  const first = ready[0];
  if (first) {
    const rest = ready.length > 1 ? ` ${plural(ready.length - 1, "more")} ready after it.` : "";
    if (free > 0) return { text: `${named(first)} is starting now.${rest}`, tone: "go", readyOrder };
    return { text: `${named(first)} starts next, when one of the ${slots.limit} busy slots frees up.${rest}`, tone: "wait", readyOrder };
  }
  // Nothing may start: explain the first reason in queue order.
  const blocked = queued.filter((task) => states.get(task.id)?.status === "blocked");
  const roots = [...new Set(blocked.flatMap((task) => states.get(task.id)?.rootIds ?? []))];
  const waiting = queued.find((task) => states.get(task.id)?.status === "waiting");
  if (waiting) {
    const note = states.get(waiting.id)?.note?.replace(/^Waits for /, "") ?? "the step before it";
    const also = blocked.length > 0 ? ` ${plural(blocked.length, "step")} blocked.` : "";
    return { text: `${named(waiting)} starts when ${note} finishes.${also}`, tone: "wait", readyOrder };
  }
  const root = tasks.find((task) => task.id === roots[0]);
  const names = root ? named(root) : "a step that needs you";
  const more = roots.length > 1 ? ` and ${plural(roots.length - 1, "other step")}` : "";
  return { text: `Nothing can start: ${plural(blocked.length, "queued step")} ${blocked.length === 1 ? "is" : "are"} blocked by ${names}${more}. Retry it, fix it in its chat, or Mark done.`, tone: "blocked", readyOrder };
}
