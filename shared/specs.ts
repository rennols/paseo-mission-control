/**
 * Contracts for the Specs tab: every git project's spec folder (`docs/specs`, else `specs`) on this
 * host, read by the server and pushed to the app. Plain Zod values only: this module is imported by
 * both the daemon and the app.
 *
 * A spec's status lives in its front matter, in the order of the spec template: `draft`, `review`
 * (the spec is being reviewed), `approved` (by the owner; `approved_by:` says who and when),
 * `implementing`, `done` or `cancelled`. No status means draft. While a queued task works on a spec,
 * the plugin shows it as implementing (or review) with the task's stage, without writing the file.
 */
import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

/** Written to the file, in lifecycle order. */
export const SPEC_STATUSES = ["draft", "review", "approved", "implementing", "done", "cancelled"] as const;
export const SpecFileStatusSchema = z.enum(SPEC_STATUSES);
export type SpecFileStatus = z.output<typeof SpecFileStatusSchema>;

/** What the explorer shows: the file status, moved on by a queued task that works on the spec. */
export const SpecStatusSchema = SpecFileStatusSchema;
export type SpecStatus = SpecFileStatus;

export const SPEC_STATUS_LABEL: Record<SpecStatus, string> = {
  draft: "Draft",
  review: "In review",
  approved: "Approved",
  implementing: "Implementing",
  done: "Done",
  cancelled: "Cancelled",
};

/** Finished one way or another: listed last and folded. */
export function isClosed(status: SpecStatus): boolean {
  return status === "done" || status === "cancelled";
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
  /** A row of the template's "Open questions and dependencies" table that names another spec. */
  dependency: z.boolean().default(false),
});
export type SpecQuestion = z.output<typeof SpecQuestionSchema>;

/** Where a hint or a review comment points: the goal, a story or an acceptance line (0-based). */
export const SpecTargetSchema = z.union([
  z.literal("goal"),
  z.string().regex(/^story:\d+$/),
  z.string().regex(/^accept:\d+$/),
  z.string().regex(/^fr:\d+$/),
  z.string().regex(/^ui:\d+$/),
]);
export type SpecTarget = z.output<typeof SpecTargetSchema>;

type LabelSource = Partial<Pick<SpecEntry, "storyIds" | "acceptIds" | "requirements" | "surfaces" | "template">>;

/** "US-02", "AC-01", "FR-03", "UI-01" when the spec has ids; "Story 2" and so on when it doesn't. */
export function targetLabel(target: string, spec?: LabelSource | null): string {
  if (target === "goal") return spec?.template ? "Problem and outcome" : "Goal";
  const match = /^(story|accept|fr|ui):(\d+)$/.exec(target);
  if (!match) return target;
  const index = Number(match[2]);
  const kind = match[1];
  if (kind === "story") return spec?.storyIds?.[index] ?? `Story ${index + 1}`;
  if (kind === "accept") return spec?.acceptIds?.[index] ?? `Acceptance ${index + 1}`;
  if (kind === "fr") return spec?.requirements?.[index]?.id ?? `FR ${index + 1}`;
  return spec?.surfaces?.[index]?.id ?? `UI ${index + 1}`;
}

export const SpecHintSchema = z.object({
  target: SpecTargetSchema.nullable(),
  kind: z.enum(["vague", "uncovered", "form", "overlap", "questions", "empty", "proof", "unserved"]),
  text: z.string(),
});
export type SpecHint = z.output<typeof SpecHintSchema>;

export const CheckoutRefSchema = z.object({
  /** Absolute worktree directory; null is the project's main checkout. */
  path: z.string().nullable(),
  name: z.string(),
  branch: z.string().nullable(),
});
export type CheckoutRef = z.output<typeof CheckoutRefSchema>;

export const SpecEntrySchema = z.object({
  /** `<projectId>:<path>`. */
  key: z.string(),
  /** Other checkouts of the project (main or worktrees) where this spec's file reads differently. */
  elsewhere: z.array(CheckoutRefSchema).default([]),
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
  // The spec template (docs/specs with US, FR, UI, AC and O ids). Empty for free-form specs.
  /** "US-01" per story, lined up with `stories`; empty strings for list or heading stories. */
  storyIds: z.array(z.string()).default([]),
  /** "AC-01" per acceptance line, the ids in its Covers cell and its "How it is proven" cell. */
  acceptIds: z.array(z.string()).default([]),
  acceptCovers: z.array(z.array(z.string())).default([]),
  acceptProof: z.array(z.string().nullable()).default([]),
  /** `### FR-01: name` blocks with their `Serves:` line. */
  requirements: z.array(z.object({ id: z.string(), title: z.string(), serves: z.array(z.string()), text: z.string().nullable() })).default([]),
  /** `### UI-01: name` blocks under UI Design. `mockup` is false while the block says "No mockup yet". */
  /** UI-NN blocks. `files`: image or HTML paths the block names (links, code spans, bare paths), as written. */
  surfaces: z.array(z.object({ id: z.string(), title: z.string(), text: z.string().nullable(), mockup: z.boolean(), files: z.array(z.string()).default([]) })).default([]),
  /** Other sections worth reading as written: scope, data and integration, risks. Comments removed. */
  extras: z.array(z.object({ title: z.string(), lines: z.array(z.string()) })).default([]),
  /** Template front matter. Null when the file doesn't say. */
  meta: z
    .object({
      specId: z.string().nullable(),
      approvedBy: z.string().nullable(),
      brief: z.string().nullable(),
      design: z.array(z.string()),
      designApproved: z.string().nullable(),
      contract: z.string().nullable(),
      prd: z.string().nullable(),
      designSystem: z.string().nullable(),
    })
    .default({ specId: null, approvedBy: null, brief: null, design: [], designApproved: null, contract: null, prd: null, designSystem: null }),
  /** Uses the template's tables (stories, acceptance, open questions). */
  template: z.boolean().default(false),
});
export type SpecEntry = z.output<typeof SpecEntrySchema>;

export const SpecProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** The folder read, relative to the project. Null: the project has no spec folder. */
  folder: z.string().nullable(),
  specs: z.array(SpecEntrySchema),
  error: z.string().nullable(),
  /** The checkout the specs are read from. */
  checkout: CheckoutRefSchema.default({ path: null, name: "Main checkout", branch: null }),
  /** Every checkout you can read: the main one first, then worktree workspaces. `changed`: spec files that differ from the main checkout. */
  checkouts: z
    .array(CheckoutRefSchema.extend({ status: z.enum(["running", "attention", "failed", "done"]).nullable(), changed: z.array(z.string()) }))
    .default([]),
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

/**
 * The owner's approval: writes `status: approved` and `approved_by: owner, <date>`. Refused while an
 * open question or dependency is open, or when the file changed since `editedAt`. Never commits.
 */
export const specApprove = defineRpc({
  name: "specs.approve",
  input: z.object({ projectId: z.string(), path: z.string(), editedAt: z.number() }),
  output: z.object({ ok: z.boolean(), message: z.string() }),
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

/** Sections you mark as read, in the template's order. A spec shows only the ones it has. */
export const REVIEW_SECTIONS = ["goal", "scope", "stories", "requirements", "data", "ui", "acceptance", "risks", "questions", "order"] as const;
export const ReviewSectionSchema = z.enum(REVIEW_SECTIONS);
export type ReviewSection = z.output<typeof ReviewSectionSchema>;

/** The checklist you tick while reading. The plugin never ticks one. */
export const REVIEW_CHECKS = [
  { id: "goal", label: "Problem and outcome say who has it and the end state" },
  { id: "scope", label: "Scope and non-goals are specific" },
  { id: "serve", label: "Every story is served by an FR and none overlaps another spec" },
  { id: "failure", label: "Each FR says who may do it and what happens on failure" },
  { id: "ui", label: "Each UI block has its loading, empty, error and no-permission states" },
  { id: "testable", label: "Every FR has an AC that says how it is proven" },
  { id: "risks", label: "Risks and rollback are covered" },
  { id: "questions", label: "Every open question and dependency is resolved" },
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
  /** "tool": the agent's tool work between two messages, folded into one line. */
  role: z.enum(["user", "agent", "tool"]),
  text: z.string(),
  at: z.number(),
  /** For a tool line: what it touched (file names, commands), at most 12. */
  items: z.array(z.string()).default([]),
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
  /**
   * "edit": the agent changed the file itself (your repo's skills do that); Accept keeps it and Undo
   * puts the copy from before your message back. "text": the agent replied with a new text in a
   * ```spec block; Accept writes it.
   */
  kind: z.enum(["edit", "text"]).default("text"),
  /** Spec ids whose lines changed, for chips. */
  ids: z.array(z.string()).default([]),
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
  contract: "Update the spec to match its contract",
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

/** Read a project's specs from another checkout (null: the main one). Only checkouts Paseo lists. */
export const specCheckoutSet = defineRpc({
  name: "specs.checkout.set",
  input: z.object({ projectId: z.string(), path: z.string().nullable() }),
  output: Result,
});

/** This spec as it reads in another checkout, as a diff from the one shown. */
export const specCompare = defineRpc({
  name: "specs.compare",
  input: z.object({ key: z.string(), path: z.string().nullable() }),
  output: Result.extend({ diff: z.array(DiffLineSchema), added: z.number(), removed: z.number() }),
});

export const specProposalDiscard = defineRpc({
  name: "specs.proposal.discard",
  input: z.object({ key: z.string(), proposalId: z.string() }),
  output: Result,
});

// ---------------------------------------------------------------------------------------------
// What a spec links to: its contract, its design frames, and the project's known gaps and
// changelog (docs/KNOWN-GAPS.md and docs/CHANGELOG.md, one of each per project, in the owner's
// formats). Read when a spec page opens; only a gap's Decision line is ever written from here.
// ---------------------------------------------------------------------------------------------

/** The three decisions a known gap can carry, as the owner's format writes them. */
export const GAP_DECISIONS = ["later", "owner", "accepted"] as const;
export const GapDecisionSchema = z.enum(GAP_DECISIONS);
export type GapDecision = z.output<typeof GapDecisionSchema>;
export const GAP_DECISION_LABEL: Record<GapDecision, string> = { later: "Fix later", owner: "Owner to decide", accepted: "Accepted" };

/** `### SPEC-AANN AC-03: title` with Spec says, Code does, Found by and Decision lines. */
export const SpecGapSchema = z.object({
  /** Line of the `###` heading in KNOWN-GAPS.md, 0-based. With `heading`, names the gap for a write. */
  at: z.number().int(),
  heading: z.string(),
  /** The spec ids the heading names ("SPEC-1205"), upper case. */
  specs: z.array(z.string()),
  /** "AC-03", "FR-02" when the heading names one. */
  ref: z.string().nullable(),
  title: z.string(),
  says: z.string().nullable(),
  does: z.string().nullable(),
  /** From the `file:line` in backticks on the Code does line. */
  file: z.string().nullable(),
  line: z.number().int().nullable(),
  foundBy: z.string().nullable(),
  /** Null when the Decision line is missing or says something else. */
  decision: GapDecisionSchema.nullable(),
  /** The Decision line as written. */
  decisionText: z.string().nullable(),
});
export type SpecGap = z.output<typeof SpecGapSchema>;

/** `## YYYY-MM-DD — SPEC-AANN[, …]: summary` with Affected, Before → after, Why and Decided by. */
export const SpecChangeSchema = z.object({
  date: z.string(),
  specs: z.array(z.string()),
  summary: z.string(),
  /** The Affected line split on commas and semicolons. */
  affected: z.array(z.string()),
  before: z.string().nullable(),
  after: z.string().nullable(),
  why: z.string().nullable(),
  decidedBy: z.string().nullable(),
});
export type SpecChange = z.output<typeof SpecChangeSchema>;

export const ContractOpSchema = z.object({
  method: z.string(),
  path: z.string(),
  summary: z.string().nullable(),
  /** 1-based line in the contract file. */
  line: z.number().int(),
  /** Spec ids (US, FR, AC) that name this call, or that the contract names next to it. */
  uses: z.array(z.string()),
  /** "(new)" or "(changed)" on the call's heading. */
  change: z.enum(["new", "changed"]).nullable().default(null),
  /** The Auth, Request, Response and Errors bullets under the call's heading, when it has them. */
  detail: z
    .object({
      auth: z.string().nullable(),
      request: z.string().nullable(),
      response: z.string().nullable(),
      /** Status codes named in Errors, each with its error code in plain words ("invalid input"). */
      errors: z.array(z.object({ status: z.number().int(), label: z.string() })),
    })
    .nullable()
    .default(null),
});
export type ContractOp = z.output<typeof ContractOpSchema>;

export const SpecContractSchema = z.object({
  /** Relative to the project, as the front matter says. */
  path: z.string(),
  exists: z.boolean(),
  ops: z.array(ContractOpSchema),
  /** Headings of a Markdown contract, or schema names of an OpenAPI one, with 1-based lines. */
  sections: z.array(
    z.object({
      title: z.string(),
      line: z.number().int(),
      /** Heading depth (1 = #). OpenAPI schema names are 2. */
      depth: z.number().int().default(2),
      /** "new" or "changed" from the heading's parentheses, such as "(new, schema.X)". */
      tag: z.enum(["new", "changed"]).nullable().default(null),
    }),
  ),
  /** The contract's own `approved:` date, else the date in the spec's approved_by. */
  approvedOn: z.string().nullable(),
  /** Commits that touched the contract after the approval day (newest first, at most 10). */
  commits: z.array(z.object({ sha: z.string(), date: z.string(), subject: z.string() })),
  /** How many commits touched it after the approval day. */
  edits: z.number().int().default(0),
  /** What it promises that changed since approval: "POST /x added", "table `y` removed", … */
  changes: z.array(z.string()).default([]),
  /** The approved version was found and compared; false falls back to "any edit counts". */
  compared: z.boolean().default(false),
  /** The contract has changes not committed yet. */
  uncommitted: z.boolean(),
  error: z.string().nullable(),
});
export type SpecContract = z.output<typeof SpecContractSchema>;

export const DesignFrameSchema = z.object({
  path: z.string(),
  name: z.string(),
  kind: z.enum(["image", "html", "other"]),
  /** The UI-NN block the file name or the block's text points at. */
  ui: z.string().nullable(),
  exists: z.boolean(),
});
export type DesignFrame = z.output<typeof DesignFrameSchema>;

export const SpecLinkedSchema = z.object({
  /** A Paseo workspace on the project's own folder, to open files in. Null when there is none. */
  workspaceId: z.string().nullable(),
  contract: SpecContractSchema.nullable(),
  design: z.array(DesignFrameSchema),
  gapsFile: z.string(),
  gapsExists: z.boolean(),
  /** KNOWN-GAPS.md's mtime: a decision write is refused when it changed. */
  gapsEditedAt: z.number(),
  gaps: z.array(SpecGapSchema),
  changelogFile: z.string(),
  changelogExists: z.boolean(),
  /** Newest first. */
  changelog: z.array(SpecChangeSchema),
  /** `git config user.name` in the project: what Decided by says for your decisions. */
  gitUser: z.string().nullable(),
});
export type SpecLinked = z.output<typeof SpecLinkedSchema>;

export const specLinked = defineRpc({
  name: "specs.linked",
  input: z.object({ key: z.string() }),
  output: z.object({ ok: z.boolean(), message: z.string(), linked: SpecLinkedSchema.nullable() }),
});

/** One design file to show: an image as a data URL, or an HTML mockup's text. Up to 4 MB. */
export const specDesignFile = defineRpc({
  name: "specs.design.file",
  input: z.object({ key: z.string(), path: z.string() }),
  output: z.object({ ok: z.boolean(), message: z.string(), dataUrl: z.string().nullable(), html: z.string().nullable() }),
});

/** Rewrites one gap's Decision line in docs/KNOWN-GAPS.md. Refused when the file changed. Never commits. */
export const specGapDecide = defineRpc({
  name: "specs.gap.decide",
  input: z.object({ key: z.string(), at: z.number().int(), heading: z.string(), decision: GapDecisionSchema, editedAt: z.number() }),
  output: Result,
});
