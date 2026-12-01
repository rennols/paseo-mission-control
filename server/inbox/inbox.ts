/**
 * The Review inbox for this host: agents that finished with changes still in their worktree,
 * oldest first.
 *
 * Hooks used (Paseo 0.17.4, `server.addHook`):
 * - agent.turn.after (completed): after the handler returns, reads the worktree with git and the
 *   turn's final message, then adds or refreshes the item. A turn that ends with a question is left
 *   to Needs you. Workers (agents with a parent) are skipped: they share their parent's worktree.
 * - agent.turn.before: the agent is working again, so its open item leaves the inbox.
 * - agent.archive.after: its item leaves the inbox.
 *
 * Actions run only from a click: Commit and open PR (./publish.ts) and Send back (the note becomes
 * the agent's next prompt). Open items are re-checked when the tab opens, and drop out once their
 * worktree has nothing left to review (for example after a manual merge).
 */
import type { PaseoApi } from "@getpaseo/client";
import type { ActionResult } from "../../shared/live";
import type { InboxItem, InboxSnapshot } from "../../shared/queue";
import { fileSig, readiness } from "../../shared/review";
import { LOCAL, type Registry } from "../live/registry";
import type { PluginLogger } from "../log";
import type { PaseoAdapter } from "../paseo/adapter";
import type { StateStore } from "../state/store";
import { trailingQuestion } from "../watchdog/turn";
import { commitPushAndOpenPr } from "./publish";
import { prNumber, readPr, type PrStatus } from "./pr-track";
import { changedBetween, hasChanges, readDiffBetween, readFileDiff, readReview, type ReviewState } from "./review-git";

const FEATURE = "inbox";
const KEEP_RESOLVED_MS = 24 * 60 * 60_000;
const SUMMARY_CHARS = 1_500;
/** How often open PRs are re-read with `gh pr view` while any is open. */
const PR_POLL_MS = 3 * 60_000;

export interface InboxDeps {
  /** The queue task an agent ran, for its base branch. */
  taskForAgent(agentId: string): { id: string; baseRef: string | null } | undefined;
  /** A snapshot tree of the worktree (see ../chat/snapshot.ts): what "since your review" compares with. */
  snapshot(cwd: string): Promise<{ root: string; tree: string } | null>;
  /** Reads a PR's state with gh. Replaced in tests. */
  readPr?: (url: string, cwd: string) => Promise<PrStatus>;
}

export interface Inbox {
  snapshot(hostLabel: string): InboxSnapshot;
  openCount(): number;
  /** Re-reads open items' worktrees; drops those with nothing left to review. */
  recheck(): Promise<void>;
  openPr(input: { itemId: string; title: string }): Promise<{ ok: boolean; message: string; prUrl: string | null }>;
  sendBack(paseo: PaseoApi, input: { itemId: string; note: string }): Promise<ActionResult>;
  fileDiff(input: { itemId: string; path: string; since?: boolean }): Promise<{ ok: boolean; message: string; diff: string; truncated: boolean }>;
  resolveComment(input: { itemId: string; commentId: string; resolved: boolean }): ActionResult;
  /** Re-reads open tracked PRs with gh. */
  refreshPrs(): Promise<void>;
  sendToPrAgent(paseo: PaseoApi, input: { url: string; note: string }): Promise<ActionResult>;
  forgetPr(url: string): ActionResult;
  markViewed(input: { itemId: string; path: string; viewed: boolean }): ActionResult;
  comment(input: { itemId: string; commentId: string | null; path: string; line: number | null; side: "new" | "old"; quote: string; text: string }): ActionResult;
  onChange(listener: () => void): () => void;
  stop(): void;
}

/** The text of the turn's last assistant message run (after its last tool call). */
export function finalMessage(items: readonly unknown[]): string | null {
  const parts: string[] = [];
  for (const raw of items) {
    const item = raw as { type?: string; text?: unknown };
    if (item.type === "tool_call") parts.length = 0;
    else if (item.type === "assistant_message" && typeof item.text === "string") parts.push(item.text);
  }
  const text = parts.join("").trim();
  if (!text) return null;
  return text.length > SUMMARY_CHARS ? `${text.slice(0, SUMMARY_CHARS - 1).trimEnd()}…` : text;
}

/** The PR list's title: the workspace name when it says more than the folder, else the agent title. */
function headlineOf(item: Pick<InboxItem, "title" | "workspaceName" | "projectName">): string {
  const ws = item.workspaceName.trim();
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  return ws && ws !== "Workspace" && !(item.projectName && same(ws, item.projectName)) ? ws : item.title;
}

export function createInbox(
  adapter: PaseoAdapter,
  registry: Registry,
  store: StateStore,
  deps: InboxDeps,
  log: PluginLogger,
  now: () => number = Date.now,
): Inbox {
  const listeners = new Set<() => void>();
  const busy = new Set<string>();
  const items = () => store.state.inbox;

  function changed(): void {
    store.changed();
    for (const listener of listeners) listener();
  }

  function find(itemId: string): InboxItem | undefined {
    return items().find((item) => item.id === itemId);
  }

  function drop(agentId: string, reason: string): void {
    const before = items().length;
    store.state.inbox = items().filter((item) => !(item.agentId === agentId && item.state === "open"));
    if (items().length !== before) {
      log.info(FEATURE, `Removed from the inbox: ${reason}`, { agentId });
      changed();
    }
  }

  function apply(item: InboxItem, review: ReviewState): void {
    item.branch = review.branch;
    item.baseBranch = review.baseBranch;
    item.files = review.files;
    item.linesAdded = review.linesAdded;
    item.linesRemoved = review.linesRemoved;
    item.uncommitted = review.uncommitted;
    item.commitsAhead = review.commitsAhead;
    item.diffExcerpt = review.diffExcerpt;
    item.diffTruncated = review.diffTruncated;
  }

  async function collect(paseo: PaseoApi, agentId: string, cwd: string, turnId: string | null): Promise<void> {
    const task = deps.taskForAgent(agentId);
    const review = await readReview(cwd, task?.baseRef ?? null);
    if (!review || !hasChanges(review)) {
      drop(agentId, review ? "no changes left" : "not a git worktree");
      return;
    }
    let summary: string | null = null;
    try {
      const page = await paseo.agents.ref(agentId).timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true });
      const turn = page.entries.filter((entry) => !turnId || entry.turnId === turnId).map((entry) => entry.item as unknown);
      summary = finalMessage(turn);
    } catch (error) {
      log.warn(FEATURE, "Could not read the agent's final message", error instanceof Error ? error.message : String(error));
    }
    if (trailingQuestion(summary)) {
      // It ended by asking something: that is a Needs you question, not finished work.
      drop(agentId, "ended with a question");
      return;
    }
    const entry = registry.get(LOCAL, agentId);
    const existing = items().find((item) => item.agentId === agentId && item.state === "open");
    // Sent back (or approved and then sent a CI failure): this is the next round of the same review.
    const previous = existing ? undefined : items().find((item) => item.agentId === agentId && item.state !== "open" && item.reviewedTree);
    const item: InboxItem = existing ?? {
      id: agentId,
      agentId,
      title: entry?.title ?? "Agent",
      provider: entry?.provider ?? "agent",
      workspaceName: entry?.workspaceName ?? entry?.projectName ?? (cwd.split(/[\\/]/).filter(Boolean).pop() || "Workspace"),
      projectName: entry?.projectName ?? null,
      branch: null,
      baseBranch: null,
      cwd,
      finishedAt: now(),
      taskId: task?.id ?? null,
      summary: null,
      failedChecks: [],
      checks: [],
      files: [],
      linesAdded: 0,
      linesRemoved: 0,
      uncommitted: false,
      commitsAhead: 0,
      diffExcerpt: "",
      diffTruncated: false,
      viewed: [],
      comments: [],
      round: 1,
      reviewedTree: null,
      sinceReview: [],
      ready: true,
      blockers: [],
      state: "open",
      prUrl: null,
      resolvedAt: null,
      resolution: null,
    };
    if (existing) {
      existing.finishedAt = now();
      if (entry?.title) existing.title = entry.title;
      if (entry?.projectName) existing.projectName = entry.projectName;
    } else {
      // An older resolved item for the same agent is replaced by the new one.
      store.state.inbox = items().filter((candidate) => candidate.id !== agentId);
      items().push(item);
    }
    item.summary = summary;
    apply(item, review);
    if (previous?.reviewedTree) {
      item.round = previous.round + 1;
      item.reviewedTree = previous.reviewedTree;
      item.comments = previous.comments;
      const now = await deps.snapshot(cwd).catch(() => null);
      item.sinceReview = now ? await changedBetween(now.root, previous.reviewedTree, now.tree).catch(() => []) : [];
      const changedSince = new Set(item.sinceReview);
      item.viewed = previous.viewed.filter((entry) => !changedSince.has(entry.path));
    }
    log.info(FEATURE, `Ready for review: ${item.title}`, { agentId, files: item.files.length, commitsAhead: item.commitsAhead, uncommitted: item.uncommitted });
    changed();
  }

  const removers = [
    adapter.addHook("agent.turn.after", FEATURE, async ({ agent, turnId, outcome }) => {
      if (agent.background || agent.parentAgentId || outcome.kind !== "completed" || !agent.cwd) return;
      adapter.defer(FEATURE, "review read", (paseo) => collect(paseo, agent.id, agent.cwd, turnId ?? null));
    }),
    adapter.addHook("agent.turn.before", FEATURE, async ({ agent }) => {
      if (!busy.has(agent.id)) drop(agent.id, "working again");
    }),
    adapter.addHook("agent.archive.after", FEATURE, async ({ agent }) => {
      drop(agent.id, "agent archived");
    }),
  ];

  /** Failed checks from the agent's latest turn summary (written by the summary card, server/chat). */
  function latestChecks(agentId: string): InboxItem["checks"] {
    const latest = [...(store.state.summaries ?? [])].reverse().find((summary) => summary.agentId === agentId);
    return (latest?.checks ?? []).map((check) => ({ command: check.command, passed: check.passed, line: check.line }));
  }

  function prune(): void {
    const at = now();
    const kept = items().filter((item) => item.resolvedAt === null || at - item.resolvedAt < KEEP_RESOLVED_MS);
    if (kept.length !== items().length) {
      store.state.inbox = kept;
      store.changed();
    }
    const keptPrs = prs().filter((pr) => pr.endedAt === null || at - pr.endedAt < KEEP_RESOLVED_MS);
    if (keptPrs.length !== prs().length) {
      store.state.trackedPrs = keptPrs;
      store.changed();
    }
  }

  /** Waiting on a permission or a question: that is Needs you, not finished work. */
  function waiting(item: InboxItem): boolean {
    return registry.get(LOCAL, item.agentId)?.status === "waiting";
  }

  let seq = 0;
  const prs = () => store.state.trackedPrs;
  const readPrStatus = deps.readPr ?? readPr;
  let refreshing: Promise<void> | null = null;

  /** Remembers the worktree as you saw it, for the next round's "since your review". */
  async function markReviewed(item: InboxItem): Promise<void> {
    const shot = await deps.snapshot(item.cwd).catch(() => null);
    if (shot) item.reviewedTree = shot.tree;
  }

  function track(item: InboxItem, url: string): void {
    const existing = prs().find((pr) => pr.url === url);
    if (existing) {
      existing.endedAt = null;
      existing.title = headlineOf(item);
      return;
    }
    prs().push({
      url,
      number: prNumber(url),
      agentId: item.agentId,
      title: headlineOf(item),
      projectName: item.projectName,
      cwd: item.cwd,
      openedAt: now(),
      state: "open",
      checks: "none",
      failedChecks: [],
      review: "none",
      checkedAt: null,
      error: null,
      endedAt: null,
    });
  }

  async function refreshPrs(): Promise<void> {
    const open = prs().filter((pr) => pr.endedAt === null);
    if (open.length === 0) return;
    let any = false;
    for (const pr of open) {
      try {
        const status = await readPrStatus(pr.url, pr.cwd);
        const before = JSON.stringify([pr.state, pr.checks, pr.failedChecks, pr.review, pr.number, pr.error]);
        Object.assign(pr, status, { checkedAt: now(), error: null });
        if (status.number === null) pr.number = prNumber(pr.url);
        if (status.state === "merged" || status.state === "closed") pr.endedAt = now();
        if (JSON.stringify([pr.state, pr.checks, pr.failedChecks, pr.review, pr.number, pr.error]) !== before || pr.endedAt !== null) any = true;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (pr.error !== message) any = true;
        pr.error = message;
        pr.checkedAt = now();
        log.warn(FEATURE, "Could not read a PR with gh", { url: pr.url, error: message });
      }
    }
    if (any) changed();
  }

  function refreshPrsOnce(): Promise<void> {
    refreshing ??= refreshPrs().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  const poll = setInterval(() => {
    if (prs().some((pr) => pr.endedAt === null)) void refreshPrsOnce().catch((error: unknown) => log.error(FEATURE, "PR refresh failed", error));
  }, PR_POLL_MS);
  poll.unref?.();

  return {
    snapshot(hostLabel) {
      prune();
      const open = items()
        .filter((item) => item.state === "open" && !waiting(item))
        .sort((a, b) => a.finishedAt - b.finishedAt)
        .map((item) => {
          const checks = latestChecks(item.agentId);
          const failedChecks = checks.filter((check) => !check.passed).map((check) => (check.line ? `${check.command}: ${check.line}` : check.command));
          // The project can be learned after the item was saved (older state, or the agent list loaded late).
          const projectName = item.projectName ?? registry.get(LOCAL, item.agentId)?.projectName ?? null;
          return { ...item, projectName, checks, failedChecks, ...readiness(checks) };
        });
      const resolved = items().filter((item) => item.state !== "open").sort((a, b) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0));
      const tracked = [...prs()].sort((a, b) => b.openedAt - a.openedAt);
      return { generatedAt: now(), hostLabel, items: [...open, ...resolved], prs: tracked };
    },

    /** The tab count: items ready to open a PR. Not ready ones are listed, but don't count. */
    openCount: () => items().filter((item) => item.state === "open" && !waiting(item) && readiness(latestChecks(item.agentId)).ready).length,

    async recheck() {
      void refreshPrsOnce().catch((error: unknown) => log.error(FEATURE, "PR refresh failed", error));
      for (const item of items().filter((candidate) => candidate.state === "open")) {
        if (busy.has(item.id)) continue;
        const task = deps.taskForAgent(item.agentId);
        const review = await readReview(item.cwd, task?.baseRef ?? item.baseBranch);
        if (!review || !hasChanges(review)) drop(item.agentId, "nothing left to review");
        else {
          apply(item, review);
          changed();
        }
      }
    },

    async openPr({ itemId, title }) {
      const item = find(itemId);
      if (!item || item.state !== "open") return { ok: false, message: "That item is no longer in the inbox.", prUrl: null };
      if (busy.has(itemId)) return { ok: false, message: "Already working on it.", prUrl: null };
      busy.add(itemId);
      try {
        const body = [item.summary ?? `Changes by ${item.title}.`, "", `_Opened from Mission Control (Paseo) after review._`].join("\n");
        log.info(FEATURE, `Commit and open PR: ${item.title}`, { agentId: item.agentId, cwd: item.cwd, base: item.baseBranch });
        const result = await commitPushAndOpenPr({ cwd: item.cwd, title, body, baseBranch: item.baseBranch });
        if (result.ok) {
          await markReviewed(item);
          if (result.prUrl) track(item, result.prUrl);
          item.state = "pr_opened";
          item.prUrl = result.prUrl;
          item.resolvedAt = now();
          item.resolution = result.prUrl ? `PR opened: ${result.prUrl}` : result.message;
          log.info(FEATURE, `PR opened for ${item.title}`, { prUrl: result.prUrl });
          changed();
          void refreshPrsOnce().catch(() => undefined);
        } else {
          log.warn(FEATURE, `Commit and open PR failed at ${result.step}`, result.message);
          // The worktree may have changed (a commit went through); show the new state.
          const review = await readReview(item.cwd, item.baseBranch);
          if (review) {
            apply(item, review);
            changed();
          }
        }
        return { ok: result.ok, message: result.message, prUrl: result.prUrl };
      } finally {
        busy.delete(itemId);
      }
    },

    async sendBack(paseo, { itemId, note }) {
      const item = find(itemId);
      if (!item || item.state !== "open") return { ok: false, message: "That item is no longer in the inbox." };
      busy.add(itemId);
      try {
        await markReviewed(item);
        await paseo.agents.ref(item.agentId).send(note);
        item.state = "sent_back";
        item.resolvedAt = now();
        item.resolution = `Sent back: ${note.length > 120 ? `${note.slice(0, 119)}…` : note}`;
        log.info(FEATURE, `Sent back: ${item.title}`, { agentId: item.agentId });
        changed();
        return { ok: true, message: `Sent to ${item.title}.` };
      } catch (error) {
        return { ok: false, message: `Could not send: ${error instanceof Error ? error.message : String(error)}` };
      } finally {
        busy.delete(itemId);
      }
    },

    async fileDiff({ itemId, path, since = false }) {
      const item = find(itemId);
      const file = item?.files.find((candidate) => candidate.path === path);
      if (!item || !file) return { ok: false, message: "That file is no longer in the review.", diff: "", truncated: false };
      try {
        if (since) {
          if (!item.reviewedTree) return { ok: false, message: "There is no earlier review to compare with.", diff: "", truncated: false };
          const shot = await deps.snapshot(item.cwd);
          if (!shot) return { ok: false, message: "Could not read the worktree.", diff: "", truncated: false };
          const result = await readDiffBetween(shot.root, item.reviewedTree, shot.tree, path);
          return { ok: true, message: "", ...result };
        }
        const result = await readFileDiff(item.cwd, item.baseBranch, file);
        return { ok: true, message: "", ...result };
      } catch (error) {
        return { ok: false, message: `Could not read the diff: ${error instanceof Error ? error.message : String(error)}`, diff: "", truncated: false };
      }
    },

    resolveComment({ itemId, commentId, resolved }) {
      const item = find(itemId);
      const comment = item?.comments.find((entry) => entry.id === commentId);
      if (!item || item.state !== "open" || !comment) return { ok: false, message: "That comment is gone." };
      comment.resolved = resolved;
      changed();
      return { ok: true, message: resolved ? "Marked addressed." : "Open again." };
    },

    refreshPrs: refreshPrsOnce,

    async sendToPrAgent(paseo, { url, note }) {
      const pr = prs().find((candidate) => candidate.url === url);
      if (!pr) return { ok: false, message: "That PR is no longer followed." };
      try {
        await paseo.agents.ref(pr.agentId).send(note);
        log.info(FEATURE, `Sent a PR note to the agent`, { url, agentId: pr.agentId });
        return { ok: true, message: `Sent to the agent behind #${pr.number ?? "PR"}.` };
      } catch (error) {
        return { ok: false, message: `Could not send: ${error instanceof Error ? error.message : String(error)}` };
      }
    },

    forgetPr(url) {
      const before = prs().length;
      store.state.trackedPrs = prs().filter((pr) => pr.url !== url);
      if (prs().length !== before) changed();
      return { ok: true, message: "No longer followed." };
    },

    markViewed({ itemId, path, viewed }) {
      const item = find(itemId);
      const file = item?.files.find((candidate) => candidate.path === path);
      if (!item || item.state !== "open" || !file) return { ok: false, message: "That file is no longer in the review." };
      item.viewed = item.viewed.filter((entry) => entry.path !== path);
      if (viewed) item.viewed.push({ path, sig: fileSig(file) });
      changed();
      return { ok: true, message: viewed ? "Viewed." : "Not viewed." };
    },

    comment({ itemId, commentId, path, line, side, quote, text }) {
      const item = find(itemId);
      if (!item || item.state !== "open") return { ok: false, message: "That item is no longer in the inbox." };
      if (commentId && !text) {
        item.comments = item.comments.filter((entry) => entry.id !== commentId);
        changed();
        return { ok: true, message: "Comment removed." };
      }
      if (!text) return { ok: false, message: "Write something first." };
      if (!item.files.some((file) => file.path === path)) return { ok: false, message: "That file is no longer in the review." };
      const existing = commentId ? item.comments.find((entry) => entry.id === commentId) : undefined;
      if (existing) existing.text = text;
      else item.comments.push({ id: `c${now().toString(36)}${(seq++).toString(36)}`, path, line, side, quote, text, at: now(), round: item.round, resolved: false });
      changed();
      return { ok: true, message: "Comment saved." };
    },

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    stop() {
      clearInterval(poll);
      for (const remove of removers) remove();
    },
  };
}
