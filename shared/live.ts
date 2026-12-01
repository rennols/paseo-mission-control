/**
 * Contracts for the Live tab, the Needs you list and the sidebar footer entry. Plain Zod values
 * only: this module is imported by both the daemon and the app.
 */
import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

/** PRD statuses. Ready for review and Paused arrive with the review inbox and Pause (P1, open). */
export const AgentStatusSchema = z.enum(["working", "waiting", "stuck", "idle", "error", "closed"]);
export type AgentStatus = z.output<typeof AgentStatusSchema>;

export const STATUS_LABEL: Record<AgentStatus, string> = {
  working: "Working",
  waiting: "Waiting on you",
  stuck: "Stuck",
  idle: "Idle",
  error: "Error",
  closed: "Closed",
};

/** One stretch of the 30-minute activity lane. Times are epoch milliseconds. */
export const LaneSegmentSchema = z.object({
  kind: z.enum(["working", "idle", "waiting", "stuck"]),
  from: z.number(),
  to: z.number(),
});
export type LaneSegment = z.output<typeof LaneSegmentSchema>;

export const LaneMarkSchema = z.object({
  kind: z.enum(["repeat", "finished"]),
  at: z.number(),
});
export type LaneMark = z.output<typeof LaneMarkSchema>;

/** What an agent is doing right now, from its live timeline (Office tab). */
export const NowKindSchema = z.enum(["read", "edit", "run", "search", "fetch", "think", "delegate", "write", "other"]);
export type NowKind = z.output<typeof NowKindSchema>;

/**
 * An in-agent subagent: one the provider runs inside the agent (Claude's Task tool), seen as a
 * `sub_agent` tool call in the parent's timeline. Paseo subagents are full agents (rows with a
 * parentAgentId) and don't appear here.
 */
export const HelperSchema = z.object({
  id: z.string(),
  /** The subagent type the provider reports, e.g. "Explore". */
  type: z.string(),
  /** What the parent asked it to do. */
  ask: z.string().nullable(),
  status: z.enum(["working", "done", "failed", "stopped"]),
  /** Its latest action, e.g. "Read dispatch.ts". */
  lastAction: z.string().nullable(),
  startedAt: z.number(),
  endedAt: z.number().nullable(),
});
export type Helper = z.output<typeof HelperSchema>;

export const AgentRowSchema = z.object({
  id: z.string(),
  serverId: z.string(),
  hostLabel: z.string(),
  title: z.string(),
  provider: z.string(),
  workspaceKey: z.string(),
  workspaceName: z.string(),
  /** The git project the workspace belongs to, when Paseo knows it. */
  projectName: z.string().nullable().default(null),
  branch: z.string().nullable(),
  parentAgentId: z.string().nullable(),
  status: AgentStatusSchema,
  /** When the current run started (working), else when the agent was created. */
  since: z.number(),
  linesAdded: z.number().nullable(),
  linesRemoved: z.number().nullable(),
  latestActivity: z.string().nullable(),
  lane: z.array(LaneSegmentSchema),
  marks: z.array(LaneMarkSchema),
  /** The lane in words, for screen readers. */
  laneDescription: z.string(),
  /** Live "now" line while working, from the timeline feed. This host only; null elsewhere. */
  now: z.string().nullable(),
  nowKind: NowKindSchema.nullable(),
  /** In-agent subagents, newest first. This host only. */
  helpers: z.array(HelperSchema),
  /**
   * Last 30 minutes, one [tool calls, of which edits] pair per minute, oldest first, from the
   * live timeline (Live board's activity strip). This host only; empty elsewhere.
   */
  minutes: z.array(z.tuple([z.number(), z.number()])).default([]),
  /** False for agents read from another host: hooks, the watchdog and Needs you don't cover them. */
  watched: z.boolean(),
});
export type AgentRow = z.output<typeof AgentRowSchema>;

/**
 * Collision: two agents on this host edit the same lines of a file in different worktrees (radar).
 * Held: a plan step did not finish cleanly and other steps wait on it (queue plans).
 */
export const NeedsKindSchema = z.enum(["stuck", "permission", "question", "overtime", "collision", "held"]);
export type NeedsKind = z.output<typeof NeedsKindSchema>;

export const NeedsOptionSchema = z.object({ label: z.string(), description: z.string().optional() });

export const NeedsItemSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  agentTitle: z.string(),
  kind: NeedsKindSchema,
  /** Permission: the request title. Stuck: the reason. Question: the question text. */
  title: z.string(),
  detail: z.string().nullable(),
  /** Permission requests grouped on this card (orchestrators raise several in a row). */
  requests: z.array(z.object({ requestId: z.string(), title: z.string(), detail: z.string().nullable() })),
  /** Tool questions: the options the agent offered. */
  options: z.array(NeedsOptionSchema),
  questionSource: z.enum(["tool", "text"]).nullable(),
  openedAt: z.number(),
  resolvedAt: z.number().nullable(),
  /** One line saying what happened, shown when the card collapses. */
  resolution: z.string().nullable(),
  /** Collision: the other agent(s) in the overlap. Their workspace rows get the badge too. */
  relatedAgentIds: z.array(z.string()).default([]),
  /** Collision: one card per agent pair, keyed `collision:<agent>|<agent>`. Held: `held:<task id>`. Null for other kinds. */
  key: z.string().nullable().default(null),
});
export type NeedsItem = z.output<typeof NeedsItemSchema>;

export const HostSummarySchema = z.object({
  serverId: z.string(),
  label: z.string(),
  self: z.boolean(),
  status: z.string(),
  error: z.string().nullable(),
});
export type LiveHost = z.output<typeof HostSummarySchema>;

export const LiveSnapshotSchema = z.object({
  generatedAt: z.number(),
  self: z.object({ serverId: z.string(), label: z.string() }),
  hosts: z.array(HostSummarySchema),
  agents: z.array(AgentRowSchema),
  /** Open items first (most urgent first), then items resolved in the last 10 minutes. */
  needs: z.array(NeedsItemSchema),
});
export type LiveSnapshot = z.output<typeof LiveSnapshotSchema>;

/** Streams the whole Live snapshot. The first event arrives at once; later ones on change. */
export const liveWatch = defineSubscription({
  name: "live.watch",
  input: z.object({}),
  event: LiveSnapshotSchema,
});

/** Streams the open Needs you count for the sidebar footer entry. */
export const needsCountWatch = defineSubscription({
  name: "needs.count.watch",
  input: z.object({}),
  event: z.object({ open: z.number().int().nonnegative() }),
});

const ActionResult = z.object({ ok: z.boolean(), message: z.string() });
export type ActionResult = z.output<typeof ActionResult>;

/** Allow once or Deny one pending permission request. Always a user click. */
export const respondPermission = defineRpc({
  name: "needs.permission.respond",
  input: z.object({ itemId: z.string(), requestId: z.string(), decision: z.enum(["allow", "deny"]) }),
  output: ActionResult,
});

/** Send a hint: the text becomes the agent's next prompt. */
export const sendHint = defineRpc({
  name: "needs.hint.send",
  input: z.object({ itemId: z.string(), text: z.string().trim().min(1).max(4000) }),
  output: ActionResult,
});

/**
 * Dismiss a card the user thinks is wrong. Counted for the false-flag metric. A dismissed collision
 * stays quiet until the overlap reaches a file it didn't list.
 */
export const dismissNeed = defineRpc({
  name: "needs.dismiss",
  input: z.object({ itemId: z.string() }),
  output: ActionResult,
});

/** Over time: allow 30 more minutes. */
export const extendTime = defineRpc({
  name: "needs.overtime.extend",
  input: z.object({ itemId: z.string() }),
  output: ActionResult,
});

/** One badge on a sidebar workspace (branch) row: an open Needs you kind for agents in it. */
export const RowBadgeSchema = z.object({
  kind: NeedsKindSchema,
  /** Short text on the badge: "stuck", "approve", "question", "over 45m", "overlap"; "2 stuck" for two agents. */
  label: z.string(),
  /** Read by screen readers, e.g. "Mission Control: 1 agent waiting for approval". */
  description: z.string(),
});
export type RowBadge = z.output<typeof RowBadgeSchema>;

/**
 * Streams badges for sidebar workspace rows on this host, keyed by Paseo workspace id. Workspaces
 * with nothing open are left out, so their rows get no badge.
 */
export const rowBadgesWatch = defineSubscription({
  name: "needs.row-badges.watch",
  input: z.object({}),
  event: z.object({ workspaces: z.record(z.string(), z.array(RowBadgeSchema)) }),
});
