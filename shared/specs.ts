/**
 * Contracts for the Specs tab: every git project's spec folder (`docs/specs`, else `specs`) on this
 * host, read by the server and pushed to the app. Plain Zod values only: this module is imported by
 * both the daemon and the app.
 *
 * A spec's status lives in its front matter: `status: draft`, `ready` or `done`. No status means
 * ready. While a queued task works on the spec, the plugin shows where that task stands (its live
 * stage) without writing it to the file.
 */
import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

/** Written to the file. */
export const SpecFileStatusSchema = z.enum(["draft", "ready", "done"]);
export type SpecFileStatus = z.output<typeof SpecFileStatusSchema>;

/** What the explorer shows: the file status, or "active" while a queued task works on it. */
export const SpecStatusSchema = z.enum(["draft", "ready", "active", "done"]);
export type SpecStatus = z.output<typeof SpecStatusSchema>;

export const SPEC_STATUS_LABEL: Record<SpecStatus, string> = {
  draft: "Draft",
  ready: "Ready",
  active: "In progress",
  done: "Done",
};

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

export const SpecEntrySchema = z.object({
  /** `<projectId>:<path>`. */
  key: z.string(),
  projectId: z.string(),
  /** Relative to the project, with forward slashes, e.g. `docs/specs/07-billing.md`. */
  path: z.string(),
  file: z.string(),
  /** "07" from `07-billing.md`. */
  num: z.string(),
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

/** Creates `<folder>/<next number>-<slug>.md` from a template, as a draft. Never commits. */
export const specCreate = defineRpc({
  name: "specs.file.create",
  input: z.object({ projectId: z.string(), title: z.string().trim().min(1).max(120) }),
  output: z.object({ ok: z.boolean(), message: z.string(), path: z.string().nullable() }),
});
