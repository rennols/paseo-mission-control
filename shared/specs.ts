/**
 * Contracts for the Specs tab: every git project's spec folder (`docs/specs`, else `specs`) on this
 * host, read by the server and pushed to the app. Plain Zod values only: this module is imported by
 * both the daemon and the app.
 *
 * A spec's status lives in its front matter: `status: draft`, `ready`, `implementing`, `review`,
 * `done` or `superseded`. No status means ready. While a queued task works on a draft or ready spec,
 * the plugin shows it as implementing (or review) with the task's stage, without writing the file.
 */
import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

/** Written to the file, in lifecycle order. */
export const SPEC_STATUSES = ["draft", "ready", "implementing", "review", "done", "superseded"] as const;
export const SpecFileStatusSchema = z.enum(SPEC_STATUSES);
export type SpecFileStatus = z.output<typeof SpecFileStatusSchema>;

/** What the explorer shows: the file status, moved on by a queued task that works on the spec. */
export const SpecStatusSchema = SpecFileStatusSchema;
export type SpecStatus = SpecFileStatus;

export const SPEC_STATUS_LABEL: Record<SpecStatus, string> = {
  draft: "Draft",
  ready: "Ready",
  implementing: "Implementing",
  review: "Review",
  done: "Done",
  superseded: "Superseded",
};

/** Finished one way or another: listed last and folded. */
export function isClosed(status: SpecStatus): boolean {
  return status === "done" || status === "superseded";
}

/** Where the spec's queued task stands. */
export const SpecStageSchema = z.enum(["queued", "blocked", "running", "needs", "review", "pr", "merged", "finished"]);
export type SpecStage = z.output<typeof SpecStageSchema>;

export const SPEC_STAGE_LABEL: Record<SpecStage, string> = {
  queued: "Queued",
  blocked: "Blocked",
  running: "Working",
  needs: "Needs you",
  review: "In review",
  pr: "Pull request",
  merged: "Merged",
  finished: "Finished",
};

/**
 * An open question, from a list item under "Open questions". Sub-items say what the agent (or you)
 * suggest: `Recommended: answer — why` and `Option: other answer`.
 */
export const SpecQuestionSchema = z.object({
  /** Stable within the file: the question's text, normalised. */
  id: z.string(),
  text: z.string(),
  /** Answers to pick from. The recommended one is first. */
  options: z.array(z.string()),
  /** Index into `options`, or null when nothing is recommended. */
  recommended: z.number().int().nullable(),
  reason: z.string().nullable(),
});
export type SpecQuestion = z.output<typeof SpecQuestionSchema>;

/** Where a hint or a review comment points: the goal, a story or an acceptance line (0-based). */
export const SpecTargetSchema = z.union([
  z.literal("goal"),
  z.string().regex(/^story:\d+$/),
  z.string().regex(/^accept:\d+$/),
]);
export type SpecTarget = z.output<typeof SpecTargetSchema>;

export const SpecHintSchema = z.object({
  target: SpecTargetSchema.nullable(),
  kind: z.enum(["vague", "uncovered", "form", "overlap", "questions", "empty"]),
  text: z.string(),
});
export type SpecHint = z.output<typeof SpecHintSchema>;

export const SpecEntrySchema = z.object({
  /** `<projectId>:<path>`. */
  key: z.string(),
  projectId: z.string(),
  /** Relative to the project, with forward slashes, e.g. `docs/specs/07-billing.md`. */
  path: z.string(),
  file: z.string(),
  /** "07" from `07-billing.md`, "1102" from `SPEC-1102-feature-flags.md`. */
  num: z.string(),
  /** Short id to show: "07", or "SPEC-1102" for prefixed names. */
  id: z.string(),
  /** Module of a SPEC-AANN name: "11". Null for plain numbers. */
  scope: z.string().nullable(),
  /** Key of the spec named in `superseded_by:`, when it resolves. */
  supersededBy: z.string().nullable(),
  title: z.string(),
  fileStatus: SpecFileStatusSchema,
  status: SpecStatusSchema,
  stage: SpecStageSchema.nullable(),
  /** Since when the stage holds, ms. */
  stageSince: z.number().nullable(),
  agentId: z.string().nullable(),
  goal: z.string().nullable(),
  stories: z.array(z.string()),
  acceptance: z.array(z.string()),
  /** Keys of the specs this one waits for (`after:`, else the one before it). */
  waitsFor: z.array(z.string()),
  /** Keys of the specs that wait for this one. */
  unblocks: z.array(z.string()),
  /** PRs: from `prs:` in the front matter, and the one opened from the Review inbox. */
  prs: z.array(z.object({ label: z.string(), url: z.string().nullable(), merged: z.boolean() })),
  /** Things to fix in the file, e.g. "after: 11 matches no spec". */
  problems: z.array(z.string()),
  editedAt: z.number(),
  /** Text under each story's `###` heading (first paragraph), lined up with `stories`. Null when none. */
  storyBodies: z.array(z.string().nullable()).default([]),
  /** The list under an "Open questions" heading. */
  questions: z.array(SpecQuestionSchema).default([]),
  /** The list under a "Decisions" heading, as written. */
  decisions: z.array(z.string()).default([]),
  /** Things worth a second look while reviewing. They only point things out; nothing is changed. */
  hints: z.array(SpecHintSchema).default([]),
  /**
   * Counts for the list. `specs.watch` sends every spec without its text (goal, stories,
   * acceptance, questions, decisions and hints are empty there) so 1,000 specs stay small;
   * `specs.detail` returns one spec in full.
   */
  storyCount: z.number().int().default(0),
  questionCount: z.number().int().default(0),
  hintCount: z.number().int().default(0),
  /** True in `specs.watch`: the text fields above are left out. */
  slim: z.boolean().default(false),
});
export type SpecEntry = z.output<typeof SpecEntrySchema>;

export const SpecProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** The folder read, relative to the project. Null: the project has no spec folder. */
  folder: z.string().nullable(),
  specs: z.array(SpecEntrySchema),
  error: z.string().nullable(),
});
export type SpecProject = z.output<typeof SpecProjectSchema>;

export const SpecsSnapshotSchema = z.object({
  generatedAt: z.number(),
  hostLabel: z.string(),
  /** False until the plugin has the Paseo SDK and read the projects. */
  ready: z.boolean(),
  projects: z.array(SpecProjectSchema),
  error: z.string().nullable(),
});
export type SpecsSnapshot = z.output<typeof SpecsSnapshotSchema>;

/** Streams every project's specs. The first event arrives at once; later ones when a file changes. */
export const specsWatch = defineSubscription({
  name: "specs.watch",
  input: z.object({}),
  event: SpecsSnapshotSchema,
});

const Result = z.object({ ok: z.boolean(), message: z.string() });

/** One spec in full: goal, stories, acceptance, open questions, decisions and hints. */
export const specDetail = defineRpc({
  name: "specs.detail",
  input: z.object({ key: z.string() }),
  output: z.object({ ok: z.boolean(), message: z.string(), spec: SpecEntrySchema.nullable() }),
});

/** The spec's whole text, for editing. `editedAt` goes back with the save to catch other edits. */
export const specRead = defineRpc({
  name: "specs.file.read",
  input: z.object({ projectId: z.string(), path: z.string() }),
  output: z.object({ ok: z.boolean(), message: z.string(), text: z.string(), editedAt: z.number() }),
});

/** Sets `status:` in the front matter. Writes the file; never commits. */
export const specSetStatus = defineRpc({
  name: "specs.status.set",
  input: z.object({ projectId: z.string(), path: z.string(), status: SpecFileStatusSchema }),
  output: Result,
});

/** Saves the edited text, unless the file changed on disk since `editedAt`. Never commits. */
export const specSave = defineRpc({
  name: "specs.file.save",
  input: z.object({ projectId: z.string(), path: z.string(), text: z.string().max(200_000), editedAt: z.number() }),
  output: Result,
});

// ---------------------------------------------------------------------------------------------
// Open questions: answered in one go, written to the spec's Decisions list
// ---------------------------------------------------------------------------------------------

export const QuestionAnswerSchema = z.object({
  questionId: z.string(),
  answer: z.string().trim().min(1).max(2000),
  note: z.string().trim().max(2000).default(""),
});
export type QuestionAnswer = z.output<typeof QuestionAnswerSchema>;

/**
 * Takes the answered questions out of "Open questions" and adds each, with its answer and note, to
 * "Decisions" (made when missing). Refused when the file changed since `editedAt`. Never commits.
 */
export const specResolveQuestions = defineRpc({
  name: "specs.questions.resolve",
  input: z.object({ projectId: z.string(), path: z.string(), editedAt: z.number(), answers: z.array(QuestionAnswerSchema).min(1).max(50) }),
  output: Result,
});

// ---------------------------------------------------------------------------------------------
// Manual review: what you read, what you ticked, what you noted. Kept in the plugin's state file.
// ---------------------------------------------------------------------------------------------

export const REVIEW_SECTIONS = ["goal", "stories", "acceptance", "questions", "order"] as const;
export const ReviewSectionSchema = z.enum(REVIEW_SECTIONS);
export type ReviewSection = z.output<typeof ReviewSectionSchema>;

/** The checklist you tick while reading. The plugin never ticks one. */
export const REVIEW_CHECKS = [
  { id: "goal", label: "The goal is clear and small enough" },
  { id: "serve", label: "Every story serves the goal" },
  { id: "overlap", label: "Stories don't overlap other specs" },
  { id: "covered", label: "Each story has an acceptance line" },
  { id: "testable", label: "Every acceptance line can be tested" },
  { id: "questions", label: "No open questions left" },
  { id: "order", label: "Waits for the right specs" },
] as const;
export type ReviewCheckId = (typeof REVIEW_CHECKS)[number]["id"];
export const ReviewCheckIdSchema = z.enum(REVIEW_CHECKS.map((check) => check.id) as [ReviewCheckId, ...ReviewCheckId[]]);
/** Ticked, or marked as failing (a cross) with a short why. */
export const ReviewMarkSchema = z.enum(["yes", "no"]);

export const ReviewCommentSchema = z.object({
  id: z.string(),
  target: SpecTargetSchema,
  /** The line it was left on, as it read then. */
  quote: z.string(),
  kind: z.enum(["change", "question", "note"]),
  text: z.string().trim().min(1).max(2000),
  at: z.number(),
  /** When it went to the spec agent. Null until sent. */
  sentAt: z.number().nullable(),
});
export type ReviewComment = z.output<typeof ReviewCommentSchema>;

export const SpecReviewSchema = z.object({
  /** The file's `editedAt` the sections were read at. A newer file un-reads them. */
  editedAt: z.number(),
  read: z.array(ReviewSectionSchema).default([]),
  checks: z.record(z.string(), ReviewMarkSchema).default({}),
  /** Why a check is crossed, by check id. */
  why: z.record(z.string(), z.string()).default({}),
  comments: z.array(ReviewCommentSchema).default([]),
});
export type SpecReview = z.output<typeof SpecReviewSchema>;

/** One change to a spec's review. */
export const ReviewPatchSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("read"), section: ReviewSectionSchema, on: z.boolean(), editedAt: z.number() }),
  z.object({ op: z.literal("check"), check: ReviewCheckIdSchema, mark: ReviewMarkSchema.nullable(), why: z.string().max(300).default("") }),
  z.object({ op: z.literal("comment"), target: SpecTargetSchema, quote: z.string().max(2000), kind: ReviewCommentSchema.shape.kind, text: z.string().trim().min(1).max(2000) }),
  z.object({ op: z.literal("uncomment"), commentId: z.string() }),
  z.object({ op: z.literal("reset") }),
]);
export type ReviewPatch = z.output<typeof ReviewPatchSchema>;

/** Every spec's review, by spec key. Pushed on each change. */
export const specReviewsWatch = defineSubscription({
  name: "specs.reviews.watch",
  input: z.object({}),
  event: z.object({ reviews: z.record(z.string(), SpecReviewSchema) }),
});

export const specReviewUpdate = defineRpc({
  name: "specs.review.update",
  input: z.object({ key: z.string(), patch: ReviewPatchSchema }),
  output: Result,
});

// ---------------------------------------------------------------------------------------------
// The spec agent: one chat per spec, in the project's folder. It may only propose a new text for
// the spec file; nothing is written until you accept it.
// ---------------------------------------------------------------------------------------------

/** Who you talk to: the spec's own agent, or the agent a queued task started to build it. */
export const ChatWhoSchema = z.enum(["spec", "build"]);
export type ChatWho = z.output<typeof ChatWhoSchema>;

export const ChatMessageSchema = z.object({
  id: z.string(),
  role: z.enum(["user", "agent"]),
  text: z.string(),
  at: z.number(),
});
export type ChatMessage = z.output<typeof ChatMessageSchema>;

export const DiffLineSchema = z.object({ kind: z.enum(["same", "add", "del"]), text: z.string() });
export type DiffLine = z.output<typeof DiffLineSchema>;

export const ProposalSchema = z.object({
  /** Hash of the proposed text, so Discard can name it. */
  id: z.string(),
  /** The agent's message, without the spec block. */
  note: z.string(),
  /** Against the file as it is now. */
  diff: z.array(DiffLineSchema),
  added: z.number().int(),
  removed: z.number().int(),
  /** The file's `editedAt` the diff was taken against: Accept is refused if it changed. */
  editedAt: z.number(),
});
export type Proposal = z.output<typeof ProposalSchema>;

export const SpecChatSchema = z.object({
  key: z.string(),
  who: ChatWhoSchema,
  /** Null: no agent yet. Sending the first message starts one. */
  agentId: z.string().nullable(),
  /** Whether a build agent exists, so the chat can offer to switch. */
  hasBuild: z.boolean(),
  hasSpecAgent: z.boolean(),
  status: z.enum(["none", "idle", "working", "waiting", "error"]),
  /** Permission prompts waiting. They are answered in Needs you, never here. */
  pending: z.number().int(),
  messages: z.array(ChatMessageSchema),
  /** The spec agent's latest proposed text, when it differs from the file and wasn't discarded. */
  proposal: ProposalSchema.nullable(),
  error: z.string().nullable(),
});
export type SpecChat = z.output<typeof SpecChatSchema>;

export const specChatWatch = defineSubscription({
  name: "specs.chat.watch",
  input: z.object({ key: z.string(), who: ChatWhoSchema }),
  event: SpecChatSchema,
});

/** Sends your message. Starts the spec agent when there is none. Only ever called from a click. */
export const specChatSend = defineRpc({
  name: "specs.chat.send",
  input: z.object({ key: z.string(), who: ChatWhoSchema, text: z.string().trim().min(1).max(20_000) }),
  output: Result,
});

/** Refactor and review requests: a fixed prompt about the spec, sent to the spec agent. */
export const SPEC_ASKS = {
  split: "Split into smaller stories",
  testable: "Make acceptance testable",
  gaps: "Find gaps and conflicts",
  recommend: "Recommend answers to open questions",
} as const;
export type SpecAsk = keyof typeof SPEC_ASKS;
export const SpecAskSchema = z.enum(Object.keys(SPEC_ASKS) as [SpecAsk, ...SpecAsk[]]);

export const specAsk = defineRpc({
  name: "specs.agent.ask",
  input: z.object({ key: z.string(), ask: SpecAskSchema }),
  output: Result,
});

/** Sends your unsent review comments to the spec agent as one message. */
export const specSendComments = defineRpc({
  name: "specs.review.send",
  input: z.object({ key: z.string() }),
  output: Result,
});

/** Writes the proposal over the file, unless the file changed since the diff. Never commits. */
export const specProposalAccept = defineRpc({
  name: "specs.proposal.accept",
  input: z.object({ key: z.string(), proposalId: z.string(), editedAt: z.number() }),
  output: Result,
});

export const specProposalDiscard = defineRpc({
  name: "specs.proposal.discard",
  input: z.object({ key: z.string(), proposalId: z.string() }),
  output: Result,
});
