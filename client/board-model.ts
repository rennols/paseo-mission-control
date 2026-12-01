/**
 * Live board model: sorts agents, queued tasks, Review inbox items and PRs into the board's
 * columns (Queued, Working, Needs you, Review, Pull request, Done today), and draws each Working
 * card's activity strip. Pure functions over the three snapshots the server already pushes
 * (live.watch, queue.watch, inbox.watch); unit tested.
 */
import type { AgentRow, LiveSnapshot, NeedsItem } from "../shared/live";
import type { InboxItem, InboxSnapshot, QueueSnapshot, QueueTask, TrackedPr } from "../shared/queue";
import { checkState, headline } from "./review-model";

export type ColumnKey = "queued" | "working" | "needs" | "review" | "pr" | "done";

export const COLUMNS: { key: ColumnKey; label: string; short: string }[] = [
  { key: "queued", label: "Queued", short: "Queued" },
  { key: "working", label: "Working", short: "Working" },
  { key: "needs", label: "Needs you", short: "Needs you" },
  { key: "review", label: "Review", short: "Review" },
  { key: "pr", label: "Pull request", short: "PR" },
  { key: "done", label: "Done today", short: "Done" },
];

/** One minute of the activity strip. Height is 0 to 1. */
export interface Bar {
  kind: "none" | "call" | "edit" | "wait" | "error";
  height: number;
}

interface Base {
  key: string;
  title: string;
  project: string | null;
}

export interface QueuedCard extends Base {
  kind: "queued";
  taskId: string;
  /** Step labels this task waits on, e.g. ["02"]. Empty when it can start. */
  after: string[];
  /** 1 for the task that starts next, 2 for the one after, null when it waits on others. */
  place: number | null;
}

export interface WorkingCard extends Base {
  kind: "working";
  agentId: string;
  serverId: string;
  since: number;
  bars: Bar[];
  laneDescription: string;
  /** Another host's label for agents read from there (read only). */
  away: string | null;
  /** Paseo subagents working under this one. */
  workers: number;
}

export interface NeedCard extends Base {
  kind: "need";
  item: NeedsItem;
  agentId: string | null;
  serverId: string;
  /** Held plan step: its queue task. */
  taskId: string | null;
  /** Stuck: the strip with its repeated errors. */
  bars: Bar[] | null;
}

export interface ReviewCard extends Base {
  kind: "review";
  item: InboxItem;
  check: "pass" | "fail" | "none";
  checkLine: string;
  /** One block per file, [added, removed], largest first. Small files beyond 12 are merged. */
  files: Array<[number, number]>;
  fileCount: number;
  added: number;
  removed: number;
}

export interface PrCard extends Base {
  kind: "pr";
  pr: TrackedPr;
}

export interface DoneRow {
  key: string;
  title: string;
  kind: "merged" | "closed" | "finished" | "error";
  at: number;
  agentId: string | null;
  serverId: string | null;
}

export type BoardCard = QueuedCard | WorkingCard | NeedCard | ReviewCard | PrCard;

export interface Board {
  queued: QueuedCard[];
  working: WorkingCard[];
  needs: NeedCard[];
  review: ReviewCard[];
  pr: PrCard[];
  done: DoneRow[];
  /** Every project on the board, by name, for the filter. */
  projects: string[];
}

const MINUTE = 60_000;
const STRIP = 30;
const DAY = 24 * 60 * MINUTE;
const MAX_FILE_BLOCKS = 12;

/**
 * A card's title: the agent's own title when it reads like a title (short, one line), else the
 * workspace name, as the Review inbox does for titles that are a raw first prompt.
 */
export function cardTitle(item: Pick<AgentRow, "title" | "workspaceName" | "projectName">): string {
  const title = item.title.trim();
  if (title && title.length <= 60 && !title.includes("\n")) return title;
  return headline(item).title;
}

const agentTitle = cardTitle;

function stepLabel(task: Pick<QueueTask, "step" | "title">): string {
  return task.step ?? task.title;
}

/**
 * The activity strip: the last 30 minutes, one bar per minute, oldest first. Bar height is the
 * minute's tool calls against the busiest minute; minutes with an edit are "edit". Minutes spent
 * waiting on you are "wait", and a minute where the watchdog saw the same error again is "error".
 * For agents on other hosts (no live feed here) a working minute draws a mid bar.
 */
export function activityBars(row: Pick<AgentRow, "minutes" | "lane" | "marks">, now: number): Bar[] {
  const start = now - STRIP * MINUTE;
  const minutes = row.minutes.length === STRIP ? row.minutes : null;
  const busiest = minutes ? Math.max(1, ...minutes.map(([calls]) => calls)) : 1;
  const bars: Bar[] = [];
  for (let index = 0; index < STRIP; index += 1) {
    const from = start + index * MINUTE;
    const to = from + MINUTE;
    const overlaps = (kind: string) => row.lane.some((seg) => seg.kind === kind && seg.from < to && seg.to > from);
    const repeated = row.marks.some((mark) => mark.kind === "repeat" && mark.at >= from && mark.at < to);
    let bar: Bar = { kind: "none", height: 0 };
    if (minutes) {
      const [calls, edits] = minutes[index]!;
      if (calls > 0) bar = { kind: edits > 0 ? "edit" : "call", height: Math.max(0.18, calls / busiest) };
    } else if (overlaps("working")) {
      bar = { kind: "call", height: 0.45 };
    }
    if (bar.kind === "none" && overlaps("waiting")) bar = { kind: "wait", height: 1 };
    if (repeated) bar = { kind: "error", height: Math.max(0.8, bar.height) };
    bars.push(bar);
  }
  return bars;
}

/** Review card's file map: one block per file, largest first, the long tail merged into one. */
export function fileBlocks(files: InboxItem["files"]): Array<[number, number]> {
  const blocks = files
    .map((file): [number, number] => [file.added ?? 1, file.removed ?? 0])
    .map(([added, removed]): [number, number] => (added + removed === 0 ? [1, 0] : [added, removed]))
    .sort((a, b) => b[0] + b[1] - (a[0] + a[1]));
  if (blocks.length <= MAX_FILE_BLOCKS) return blocks;
  const head = blocks.slice(0, MAX_FILE_BLOCKS - 1);
  const tail = blocks.slice(MAX_FILE_BLOCKS - 1).reduce<[number, number]>((sum, [a, r]) => [sum[0] + a, sum[1] + r], [0, 0]);
  return [...head, tail];
}

function checkLine(item: InboxItem): { check: "pass" | "fail" | "none"; line: string } {
  const state = checkState(item);
  const total = item.checks.length;
  if (state === "fail") {
    const failed = Math.max(item.failedChecks.length, item.checks.filter((check) => !check.passed).length);
    return { check: "fail", line: total > 0 ? `${failed} of ${total} checks fail` : `${failed} check${failed === 1 ? "" : "s"} fail` };
  }
  if (state === "pass") return { check: "pass", line: total === 1 ? "Its check passes" : `All ${total} checks pass` };
  return { check: "none", line: "No checks run" };
}

/** The plain-words line at the top of a Needs you card. */
export function needLine(item: NeedsItem): string {
  switch (item.kind) {
    case "permission":
      return item.requests.length > 1 ? `Wants ${item.requests.length} approvals` : "Wants your approval";
    case "question":
      return "Asks you";
    case "stuck":
      return "Stuck";
    case "overtime":
      return "Running long";
    case "collision":
      return "Edits overlap";
    case "held":
      return "Held up";
  }
}

export function buildBoard(live: LiveSnapshot | null, queue: QueueSnapshot | null, inbox: InboxSnapshot | null): Board {
  const now = live?.generatedAt ?? Date.now();
  const self = live?.self.serverId ?? "";
  const agents = live?.agents ?? [];
  const byId = new Map(agents.map((row) => [row.id, row]));
  const projects = new Set<string>();
  const note = (name: string | null) => {
    if (name) projects.add(name);
    return name;
  };
  const taken = new Set<string>();

  // Needs you: every open card. The agent shows here only, not in Working or Review.
  const needs: NeedCard[] = [];
  for (const item of live?.needs ?? []) {
    if (item.resolvedAt !== null) continue;
    const hasAgent = !item.agentId.startsWith("task:");
    const row = hasAgent ? byId.get(item.agentId) : undefined;
    const taskId = item.kind === "held" && item.key?.startsWith("held:") ? item.key.slice("held:".length) : null;
    const task = taskId ? findTask(queue, taskId) : null;
    needs.push({
      kind: "need",
      key: `need:${item.id}`,
      item,
      title: row ? agentTitle(row) : task?.title ?? item.agentTitle,
      project: note(row?.projectName ?? task?.projectName ?? null),
      agentId: hasAgent ? item.agentId : null,
      serverId: self,
      taskId,
      bars: item.kind === "stuck" && row ? activityBars(row, now) : null,
    });
    if (hasAgent) taken.add(item.agentId);
  }

  // Pull requests opened from the Review inbox, until merged or closed.
  const pr: PrCard[] = [];
  const done: DoneRow[] = [];
  for (const item of inbox?.prs ?? []) {
    const row = byId.get(item.agentId);
    const title = row ? agentTitle(row) : item.title;
    if (item.state === "open" || item.state === "unknown") {
      pr.push({ kind: "pr", key: `pr:${item.url}`, pr: item, title, project: note(item.projectName) });
    } else if (now - (item.endedAt ?? item.openedAt) < DAY) {
      done.push({ key: `pr:${item.url}`, title, kind: item.state === "merged" ? "merged" : "closed", at: item.endedAt ?? item.openedAt, agentId: item.agentId, serverId: self });
    }
    taken.add(item.agentId);
  }

  // Review: open inbox items (finished with changes, waiting for your review).
  const review: ReviewCard[] = [];
  for (const item of inbox?.items ?? []) {
    if (item.state !== "open" || item.resolvedAt !== null || taken.has(item.agentId)) continue;
    const { check, line } = checkLine(item);
    review.push({
      kind: "review",
      key: `review:${item.id}`,
      item,
      title: cardTitle(item),
      project: note(item.projectName),
      check,
      checkLine: line,
      files: fileBlocks(item.files),
      fileCount: item.files.length,
      added: item.linesAdded,
      removed: item.linesRemoved,
    });
    taken.add(item.agentId);
  }

  // Working: top-level agents that are running (or flagged but no longer carded). Paseo
  // subagents count on their parent's card.
  const working: WorkingCard[] = [];
  const workersOf = new Map<string, number>();
  for (const row of agents) {
    if (row.parentAgentId && row.status === "working") workersOf.set(row.parentAgentId, (workersOf.get(row.parentAgentId) ?? 0) + 1);
  }
  for (const row of agents) {
    if (row.parentAgentId || taken.has(row.id)) continue;
    if (row.status === "working" || row.status === "waiting" || row.status === "stuck") {
      working.push({
        kind: "working",
        key: `agent:${row.serverId}:${row.id}`,
        agentId: row.id,
        serverId: row.serverId,
        title: agentTitle(row),
        project: note(row.projectName),
        since: row.since,
        bars: activityBars(row, now),
        laneDescription: row.laneDescription,
        away: row.watched ? null : row.hostLabel,
        workers: workersOf.get(row.id) ?? 0,
      });
    } else if ((row.status === "idle" || row.status === "error") && now - row.since < DAY) {
      done.push({ key: `agent:${row.serverId}:${row.id}`, title: agentTitle(row), kind: row.status === "error" ? "error" : "finished", at: row.since, agentId: row.id, serverId: row.serverId });
    }
  }
  working.sort((a, b) => a.since - b.since);

  // Queued: single tasks and plan steps that haven't started, in the order they will.
  const queued: QueuedCard[] = [];
  if (queue) {
    const order = new Map(queue.readyOrder.map((id, index) => [id, index + 1]));
    const steps = new Map<string, QueueTask>();
    for (const plan of queue.plans) for (const step of plan.steps) steps.set(step.task.id, step.task);
    const pending: QueueTask[] = [
      ...queue.tasks.filter((task) => task.state === "queued"),
      ...queue.plans.flatMap((plan) => plan.steps.filter((step) => step.task.state === "queued" && step.status !== "held").map((step) => step.task)),
    ];
    for (const task of pending) {
      const place = order.get(task.id) ?? null;
      const after = place === null ? task.dependsOn.map((id) => steps.get(id)).filter((dep): dep is QueueTask => !!dep && dep.state !== "finished").map(stepLabel) : [];
      queued.push({ kind: "queued", key: `task:${task.id}`, taskId: task.id, title: task.step ? `${task.step} ${task.title}` : task.title, project: note(task.projectName), after, place });
    }
    queued.sort((a, b) => (a.place ?? Number.MAX_SAFE_INTEGER) - (b.place ?? Number.MAX_SAFE_INTEGER));
  }

  done.sort((a, b) => b.at - a.at);
  return { queued, working, needs, review, pr, done, projects: [...projects].sort((a, b) => a.localeCompare(b)) };
}

function findTask(queue: QueueSnapshot | null, id: string): QueueTask | null {
  if (!queue) return null;
  return queue.tasks.find((task) => task.id === id) ?? queue.plans.flatMap((plan) => plan.steps.map((step) => step.task)).find((task) => task.id === id) ?? null;
}

/** Keeps only cards of one project (null: all). Done rows have no project and always show. */
export function filterBoard(board: Board, project: string | null): Board {
  if (project === null) return board;
  const keep = <T extends { project: string | null }>(cards: T[]) => cards.filter((card) => card.project === project);
  return { ...board, queued: keep(board.queued), working: keep(board.working), needs: keep(board.needs), review: keep(board.review), pr: keep(board.pr) };
}

/** A stable colour slot per project name, so a project keeps its colour across renders. */
export function projectSlot(name: string, slots: number): number {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % slots;
}

export function count(board: Board, key: ColumnKey): number {
  return key === "done" ? board.done.length : board[key].length;
}
