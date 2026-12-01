/**
 * Contracts for the Queue and Review inbox tabs. Plain Zod values only: this module is imported by
 * both the daemon and the app. Both lists are per host: a plugin can't call RPCs on its copy on
 * another host (step 0, finding 8).
 */
import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { AgentStatusSchema } from "./live";

// ---------------------------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------------------------

export const TaskStateSchema = z.enum(["queued", "starting", "running", "finished", "failed", "stopped"]);
export type TaskState = z.output<typeof TaskStateSchema>;

export const TASK_STATE_LABEL: Record<TaskState, string> = {
  queued: "Queued",
  starting: "Starting",
  running: "Running",
  finished: "Finished",
  failed: "Failed",
  stopped: "Stopped",
};

export const QueueTaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  prompt: z.string(),
  projectId: z.string().nullable(),
  projectName: z.string(),
  /** The project's main checkout. The task's worktree branches off it. */
  projectPath: z.string(),
  /** Branch or ref to branch off. Null: the checkout's current branch. */
  baseRef: z.string().nullable(),
  /** Saved agent profile id, or `provider:<id>` for a provider's defaults. */
  profileKey: z.string(),
  profileLabel: z.string(),
  state: TaskStateSchema,
  createdAt: z.number(),
  /** Bumped on Retry, so the creation idempotency key is new for each attempt. */
  attempt: z.number().int().default(1),
  startedAt: z.number().nullable().default(null),
  finishedAt: z.number().nullable().default(null),
  startedBy: z.enum(["queue", "user"]).nullable().default(null),
  /** Start now was used while every slot was taken. */
  overLimit: z.boolean().default(false),
  agentId: z.string().nullable().default(null),
  workspaceId: z.string().nullable().default(null),
  /** Last time the agent's worktree changed (unattended rule). */
  lastChangeAt: z.number().nullable().default(null),
  /** One line on what happened, e.g. "Stopped after 60 min with no file changes". */
  outcome: z.string().nullable().default(null),
  /** Plan this task belongs to (queued from a spec folder). Null for a single task. */
  planId: z.string().nullable().default(null),
  /** The step's short label in its plan, e.g. "03" from `03-billing.md`. */
  step: z.string().nullable().default(null),
  /** Spec file, relative to the project, e.g. `specs/03-billing.md`. */
  specPath: z.string().nullable().default(null),
  /** Task ids that must finish cleanly before this one starts. It branches off the last one. */
  dependsOn: z.array(z.string()).default([]),
  /** The task's worktree branch, read when it finishes. Dependents branch off it. */
  branch: z.string().nullable().default(null),
  /** "Mark done" was used: dependents treat it as finished cleanly, whatever its checks said. */
  skipped: z.boolean().default(false),
  /** Its worktree had uncommitted changes when a dependent was due to start. */
  uncommitted: z.boolean().default(false),
});
export type QueueTask = z.output<typeof QueueTaskSchema>;

export const PlanSchema = z.object({
  id: z.string(),
  name: z.string(),
  projectName: z.string(),
  /** Folder the specs were read from, relative to the project. */
  folder: z.string(),
  createdAt: z.number(),
});
export type Plan = z.output<typeof PlanSchema>;

/**
 * Where a plan step stands. Waiting: a spec it depends on hasn't finished. Ready: it starts when a
 * slot frees. Review: finished, its changes are in the Review inbox. Held: it failed, was stopped,
 * or ended with failed checks, a question or uncommitted changes, so it needs you. Blocked: queued
 * behind a held step; it starts once that step is fixed or marked done.
 */
export const StepStatusSchema = z.enum(["waiting", "ready", "running", "review", "done", "held", "blocked"]);
export type StepStatus = z.output<typeof StepStatusSchema>;

export const STEP_STATUS_LABEL: Record<StepStatus, string> = {
  waiting: "Waiting",
  ready: "Ready",
  running: "Running",
  review: "Review",
  done: "Done",
  held: "Needs you",
  blocked: "Blocked",
};

/** One line per status for the plan card's "What do these mean?". */
export const STEP_STATUS_HELP: Record<StepStatus, string> = {
  held: "Failed, was stopped, or finished with failed checks, a question or uncommitted changes. Retry it, fix it in its chat, or Mark done.",
  blocked: "Waits on a step that needs you. Starts by itself once that step is fixed or marked done.",
  running: "Its agent is working in its own worktree.",
  ready: "Everything it waits for is done. Starts as soon as a slot is free.",
  waiting: "A step it builds on hasn't finished yet.",
  review: "Finished cleanly. Its changes are in the Review inbox.",
  done: "Finished cleanly, or marked done.",
};

export const PlanStepSchema = z.object({
  task: QueueTaskSchema,
  status: StepStatusSchema,
  /** One line: "Waits for 02, 03", "Failed checks: npm test", "Held: 02 failed". */
  note: z.string().nullable(),
  /** Queued steps that wait on this one, directly or not, while it is held. */
  blocks: z.number().int().nonnegative(),
});
export type PlanStep = z.output<typeof PlanStepSchema>;

export const PlanViewSchema = z.object({
  plan: PlanSchema,
  /** In file order. */
  steps: z.array(PlanStepSchema),
});
export type PlanView = z.output<typeof PlanViewSchema>;

export const SlotHolderSchema = z.object({
  agentId: z.string(),
  title: z.string(),
  status: AgentStatusSchema,
  /** Set when a queue task started this agent. */
  taskId: z.string().nullable(),
});
export type SlotHolder = z.output<typeof SlotHolderSchema>;

export const ChoiceSchema = z.object({ key: z.string(), label: z.string(), detail: z.string().nullable() });
export type Choice = z.output<typeof ChoiceSchema>;

export const QueueSnapshotSchema = z.object({
  generatedAt: z.number(),
  hostLabel: z.string(),
  /** False until Mission Control has the Paseo SDK (after a daemon restart: until an agent event or a screen open). */
  dispatcherReady: z.boolean(),
  slotLimit: z.number(),
  unattendedStopMinutes: z.number(),
  holders: z.array(SlotHolderSchema),
  /** Single tasks (not in a plan): queued first (in order), then starting and running, then the last 24 h of finished, failed and stopped. */
  tasks: z.array(QueueTaskSchema),
  /** Plans with a step still to run, or that finished in the last 24 h. Oldest first. */
  plans: z.array(PlanViewSchema).default([]),
  /** One sentence on what starts next, or why nothing can, e.g. "3 steps are blocked by 01 Auth model". */
  nextUp: z.object({ text: z.string(), tone: z.enum(["idle", "go", "wait", "blocked"]) }).default({ text: "", tone: "idle" }),
  /** Queued tasks that may start now, in the order they will. Ids. */
  readyOrder: z.array(z.string()).default([]),
  /** For the Add task form. Projects are git projects Paseo knows on this host. */
  projects: z.array(ChoiceSchema),
  profiles: z.array(ChoiceSchema),
  /** Why projects or profiles could not be read, if they couldn't. */
  catalogError: z.string().nullable(),
});
export type QueueSnapshot = z.output<typeof QueueSnapshotSchema>;

/** Streams the queue. The first event arrives at once; later ones on change. */
export const queueWatch = defineSubscription({
  name: "queue.watch",
  input: z.object({}),
  event: QueueSnapshotSchema,
});

const ActionResult = z.object({ ok: z.boolean(), message: z.string() });

export const addTask = defineRpc({
  name: "queue.task.add",
  input: z.object({
    prompt: z.string().trim().min(1).max(20_000),
    title: z.string().trim().max(120).optional(),
    projectKey: z.string().min(1),
    profileKey: z.string().min(1),
    baseRef: z.string().trim().max(200).optional(),
  }),
  output: ActionResult,
});

/** Removes a queued task, or clears a finished, failed or stopped one from the list. */
export const removeTask = defineRpc({
  name: "queue.task.remove",
  input: z.object({ taskId: z.string() }),
  output: ActionResult,
});

export const moveTaskUp = defineRpc({
  name: "queue.task.up",
  input: z.object({ taskId: z.string() }),
  output: ActionResult,
});

/** Starts a queued task now, even when every slot is taken (the result says so). */
export const startTaskNow = defineRpc({
  name: "queue.task.start",
  input: z.object({ taskId: z.string() }),
  output: ActionResult,
});

/** Puts a failed or stopped task back at the end of the queue. */
export const retryTask = defineRpc({
  name: "queue.task.retry",
  input: z.object({ taskId: z.string() }),
  output: ActionResult,
});

/** Marks a held step done so the steps that wait on it can start (they branch off its branch). */
export const skipTask = defineRpc({
  name: "queue.task.skip",
  input: z.object({ taskId: z.string() }),
  output: ActionResult,
});

// ---------------------------------------------------------------------------------------------
// Plans: a folder of spec files queued as tasks with dependencies
// ---------------------------------------------------------------------------------------------

export const PlanFormInput = z.object({
  projectKey: z.string().min(1),
  /** Relative to the project, e.g. "specs". */
  folder: z.string().trim().min(1).max(300),
  profileKey: z.string().min(1),
  baseRef: z.string().trim().max(200).optional(),
});

export const SpecPreviewSchema = z.object({
  file: z.string(),
  step: z.string(),
  title: z.string(),
  /** Steps it waits for, by label. */
  after: z.array(z.string()),
  /** False: the file isn't committed at the base branch, so its text goes into the prompt. */
  committed: z.boolean(),
});
export type SpecPreview = z.output<typeof SpecPreviewSchema>;

export const PlanPreviewSchema = z.object({
  ok: z.boolean(),
  /** Why it can't be queued, or null. */
  message: z.string().nullable(),
  folder: z.string(),
  specs: z.array(SpecPreviewSchema),
  /** Lines worth reading before queueing, e.g. "05 waits for 03 and 04 but branches off 04 only." */
  warnings: z.array(z.string()),
});
export type PlanPreview = z.output<typeof PlanPreviewSchema>;

/** Reads the spec folder (read only) and returns what would be queued. Queues nothing. */
export const previewPlan = defineRpc({
  name: "queue.plan.preview",
  input: PlanFormInput,
  output: PlanPreviewSchema,
});

/** Reads the folder again and queues one task per spec, with dependencies. */
export const addPlan = defineRpc({
  name: "queue.plan.add",
  input: PlanFormInput,
  output: ActionResult,
});

/** Removes the plan's queued steps. Running and finished steps stay. */
export const removePlan = defineRpc({
  name: "queue.plan.remove",
  input: z.object({ planId: z.string() }),
  output: ActionResult,
});

// ---------------------------------------------------------------------------------------------
// Review inbox
// ---------------------------------------------------------------------------------------------

export const ChangedFileSchema = z.object({
  path: z.string(),
  /** Null for binary files. */
  added: z.number().nullable(),
  removed: z.number().nullable(),
  untracked: z.boolean(),
  /** Removed from the branch. Older state files have no flag. */
  deleted: z.boolean().default(false),
});
export type ChangedFile = z.output<typeof ChangedFileSchema>;

/** A note you left on one line of the diff while reviewing. It goes to the agent with Request changes. */
export const ReviewCommentSchema = z.object({
  id: z.string(),
  path: z.string(),
  /** Line number in the new file, or in the old file for a removed line. Null for a note on the whole file. */
  line: z.number().int().nullable(),
  side: z.enum(["new", "old"]),
  /** The line's text, so the note still makes sense after the file changes. */
  quote: z.string().default(""),
  text: z.string(),
  at: z.number(),
  /** The review round it was written in. Earlier rounds' comments show as "from your last review". */
  round: z.number().int().default(1),
  /** You marked it addressed. Unresolved comments from earlier rounds go back with Request changes. */
  resolved: z.boolean().default(false),
});
export type ReviewComment = z.output<typeof ReviewCommentSchema>;

/** Why an item is not ready to open a PR yet. Computed on each snapshot from the checks the agent ran. */
export const BlockerSchema = z.object({
  kind: z.enum(["check_failed", "no_checks"]),
  text: z.string(),
});
export type Blocker = z.output<typeof BlockerSchema>;

export const InboxItemSchema = z.object({
  /** The agent id: one item per agent. */
  id: z.string(),
  agentId: z.string(),
  title: z.string(),
  provider: z.string(),
  workspaceName: z.string(),
  /** The Paseo project the workspace belongs to, for grouping. Null in older state and outside a project. */
  projectName: z.string().nullable().default(null),
  branch: z.string().nullable(),
  /** What the PR targets, e.g. "main". */
  baseBranch: z.string().nullable(),
  cwd: z.string(),
  finishedAt: z.number(),
  taskId: z.string().nullable(),
  /** The agent's final message for its last turn, trimmed. */
  summary: z.string().nullable(),
  /** Failed checks the agent ran in its last turn, e.g. "npm test: adds numbers". From its latest turn summary card. */
  failedChecks: z.array(z.string()),
  /** Every check the agent ran in its last turn, passed or not, from its latest turn summary card. */
  checks: z.array(z.object({ command: z.string(), passed: z.boolean(), line: z.string().nullable() })).default([]),
  files: z.array(ChangedFileSchema),
  linesAdded: z.number(),
  linesRemoved: z.number(),
  uncommitted: z.boolean(),
  commitsAhead: z.number(),
  diffExcerpt: z.string(),
  diffTruncated: z.boolean(),
  /** Files you marked viewed, with the file's size when you did: a file that changed since shows unviewed again. */
  viewed: z.array(z.object({ path: z.string(), sig: z.string() })).default([]),
  comments: z.array(ReviewCommentSchema).default([]),
  /** 1 for a first review; 2 and up after Request changes sent it back and it finished again. */
  round: z.number().int().default(1),
  /** Snapshot tree of the worktree when you last sent it back, for "since your review". */
  reviewedTree: z.string().nullable().default(null),
  /** Files that changed since your last review (round 2 and up). */
  sinceReview: z.array(z.string()).default([]),
  /** Ready to open a PR: every check the agent ran passed. Computed on each snapshot. */
  ready: z.boolean().default(true),
  blockers: z.array(BlockerSchema).default([]),
  state: z.enum(["open", "pr_opened", "sent_back"]),
  prUrl: z.string().nullable(),
  resolvedAt: z.number().nullable(),
  resolution: z.string().nullable(),
});
export type InboxItem = z.output<typeof InboxItemSchema>;

/**
 * A PR opened from the Review inbox, followed through `gh pr view` until it is merged or closed,
 * then kept for a day.
 */
export const TrackedPrSchema = z.object({
  url: z.string(),
  number: z.number().int().nullable(),
  agentId: z.string(),
  title: z.string(),
  projectName: z.string().nullable().default(null),
  cwd: z.string(),
  openedAt: z.number(),
  state: z.enum(["open", "merged", "closed", "unknown"]).default("unknown"),
  /** Combined CI: running, passed, failed, or none reported. */
  checks: z.enum(["pending", "passing", "failing", "none"]).default("none"),
  failedChecks: z.array(z.string()).default([]),
  review: z.enum(["approved", "changes_requested", "review_required", "none"]).default("none"),
  checkedAt: z.number().nullable().default(null),
  /** Why the last read failed (gh missing, not signed in), else null. */
  error: z.string().nullable().default(null),
  endedAt: z.number().nullable().default(null),
});
export type TrackedPr = z.output<typeof TrackedPrSchema>;

export const InboxSnapshotSchema = z.object({
  generatedAt: z.number(),
  hostLabel: z.string(),
  /** Open items oldest first, then items resolved in the last 24 h. */
  items: z.array(InboxItemSchema),
  /** PRs opened from here, newest first. */
  prs: z.array(TrackedPrSchema).default([]),
});
export type InboxSnapshot = z.output<typeof InboxSnapshotSchema>;

export const inboxWatch = defineSubscription({
  name: "inbox.watch",
  input: z.object({}),
  event: InboxSnapshotSchema,
});

/**
 * Commits what is uncommitted, pushes the branch and runs `gh pr create`. Only from a click.
 * `title` is the commit message and the PR title.
 */
export const commitAndOpenPr = defineRpc({
  name: "inbox.pr.open",
  input: z.object({ itemId: z.string(), title: z.string().trim().min(1).max(200) }),
  output: z.object({ ok: z.boolean(), message: z.string(), prUrl: z.string().nullable() }),
});

/** Sends the note to the agent as its next prompt and removes the item. */
export const sendBack = defineRpc({
  name: "inbox.send_back",
  input: z.object({ itemId: z.string(), note: z.string().trim().min(1).max(4000) }),
  output: ActionResult,
});

/**
 * One file's diff against the base, read-only, from a click in the Review tab. Only paths in the
 * item's own file list are accepted. New untracked files come back as all-added lines.
 */
export const inboxFileDiff = defineRpc({
  name: "inbox.file.diff",
  /** since: compare with the worktree as it was at your last review instead of the base. */
  input: z.object({ itemId: z.string(), path: z.string().min(1).max(1000), since: z.boolean().default(false) }),
  output: z.object({ ok: z.boolean(), message: z.string(), diff: z.string(), truncated: z.boolean() }),
});

/** Marks one file viewed (or not) while reviewing. Stored with the item, so it survives a reload. */
export const inboxMarkViewed = defineRpc({
  name: "inbox.review.viewed",
  input: z.object({ itemId: z.string(), path: z.string().min(1).max(1000), viewed: z.boolean() }),
  output: ActionResult,
});

/** Adds a note on one diff line, or removes one (text empty and commentId set). */
export const inboxComment = defineRpc({
  name: "inbox.review.comment",
  input: z.object({
    itemId: z.string(),
    commentId: z.string().nullable().default(null),
    path: z.string().min(1).max(1000),
    line: z.number().int().nullable(),
    side: z.enum(["new", "old"]),
    quote: z.string().max(500).default(""),
    text: z.string().trim().max(4000),
  }),
  output: ActionResult,
});

/** Marks a comment from an earlier round addressed (or open again). */
export const inboxResolveComment = defineRpc({
  name: "inbox.review.resolve",
  input: z.object({ itemId: z.string(), commentId: z.string(), resolved: z.boolean() }),
  output: ActionResult,
});

/** Sends a note to the agent behind a tracked PR (for a CI failure). Its text is yours; nothing is sent on its own. */
export const prSendToAgent = defineRpc({
  name: "inbox.pr.send",
  input: z.object({ url: z.string(), note: z.string().trim().min(1).max(4000) }),
  output: ActionResult,
});

/** Stops following a PR (it leaves the list). */
export const prForget = defineRpc({
  name: "inbox.pr.forget",
  input: z.object({ url: z.string() }),
  output: ActionResult,
});

/** Counts for the tab labels: open review items and queued tasks. */
export const workCountWatch = defineSubscription({
  name: "work.count.watch",
  input: z.object({}),
  event: z.object({ queued: z.number().int().nonnegative(), review: z.number().int().nonnegative() }),
});
