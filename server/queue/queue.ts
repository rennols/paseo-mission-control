/**
 * The task queue and its dispatcher, for this host.
 *
 * The dispatcher runs when the agent list changes (a slot may have freed), every 30 s, and when a
 * task is added. It starts the first queued task while a slot is free: one call to
 * `workspaces.create` makes a worktree workspace off the project and its first agent with the
 * task's prompt. A task never starts twice:
 * - its state is written to the state file as "starting" before the call is made;
 * - the call carries an idempotency key (task id and attempt), which Paseo uses to return the same
 *   workspace for a repeated request (checked on 0.17.4);
 * - after a restart, a task left in "starting" is matched to its agent by the agent's
 *   `mission-control.task` metadata, and is never sent again.
 *
 * Unattended rule: a queue-started agent that holds a slot and changes no files for the configured
 * time (default 60 min) is stopped to free its slot. The 0.17.4 plugin SDK has no stop or cancel,
 * so "stop" is `agents.ref(id).reload()`, which interrupts the running turn and keeps the agent and
 * its chat (checked on a 0.17.4 daemon: running → idle in about 250 ms). The task is marked
 * Stopped, and its agent no longer counts against the slot limit even if it is still waiting.
 *
 * Touches processes on your machine: `git status` and `git diff` (read-only, through
 * ../watchdog/git.ts) in running tasks' worktrees once a minute. Creating workspaces makes git
 * worktrees through Paseo.
 *
 * After a daemon restart the server has no SDK until the first hook, RPC or subscription, so queued
 * work waits until an agent does something or someone opens Mission Control (step 0, finding 5).
 *
 * Plans (./plan.ts): a folder of spec files queued as tasks with dependencies. A step starts only
 * when the steps it waits for finished cleanly, and branches off the last one's branch, so its
 * Review inbox item and PR stack on that branch. Before it starts, the parent's worktree is checked
 * with read-only `git status` and `git rev-parse`; uncommitted changes there hold the step. A step
 * that did not finish cleanly gets a Held card in Needs you while other steps wait on it.
 */
import { randomUUID } from "node:crypto";
import type { PaseoApi } from "@getpaseo/client";
import type { ActionResult } from "../../shared/live";
import type { PlanPreview, PlanView, QueueSnapshot, QueueTask } from "../../shared/queue";
import type { QueueSettings } from "../../shared/settings";
import { LOCAL, type Registry } from "../live/registry";
import type { PluginLogger } from "../log";
import type { PaseoAdapter } from "../paseo/adapter";
import type { StateStore } from "../state/store";
import { runGit } from "../inbox/review-git";
import type { NeedsStore } from "../needs/needs";
import { readWorktree } from "../watchdog/git";
import type { CatalogService } from "./catalog";
import { baseRefFor, describeNext, isNeeded, planSpecs, planSteps, specPrompt, stepStates, type PlanContext, type StepState } from "./plan";
import { readSpecFolder, readSpecText } from "./spec-folder";
import {
  freeSlots,
  idempotencyKey,
  minutesBetween,
  moveUp,
  nextTask,
  orderForDisplay,
  pruneHistory,
  shouldStopUnattended,
  slotHolders,
  SLOT_STATUSES,
  titleFromPrompt,
  KEEP_HISTORY_MS,
} from "./model";

const FEATURE = "queue";
const TICK_MS = 30_000;
const CHANGE_CHECK_MS = 60_000;
const REGISTRY_DEBOUNCE_MS = 1_000;
/** Workspace and agent metadata key carrying the task id. Other hosts can read it through the SDK. */
export const TASK_METADATA_KEY = "mission-control.task";
/** Needs you key for a held plan step. */
export const HELD_KEY_PREFIX = "held:";

export interface PlanInput {
  projectKey: string;
  folder: string;
  profileKey: string;
  baseRef?: string;
}

/** The checked-out branch of a worktree, or null (detached, or not a checkout). Read only. */
async function branchOf(cwd: string): Promise<string | null> {
  const name = (await runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "")).trim();
  return name && name !== "HEAD" ? name : null;
}

/** True when the worktree has uncommitted or untracked files. Null when git can't tell. Read only. */
async function isDirty(cwd: string): Promise<boolean | null> {
  try {
    return (await runGit(cwd, ["status", "--porcelain=v1", "--untracked-files=normal"])).trim().length > 0;
  } catch {
    return null;
  }
}

export interface AddTaskInput {
  prompt: string;
  title?: string;
  projectKey: string;
  profileKey: string;
  baseRef?: string;
}

export interface TaskQueue {
  start(paseo: PaseoApi): void;
  snapshot(hostLabel: string): QueueSnapshot;
  queuedCount(): number;
  task(taskId: string): QueueTask | undefined;
  taskForAgent(agentId: string): QueueTask | undefined;
  add(paseo: PaseoApi, input: AddTaskInput): Promise<ActionResult>;
  remove(taskId: string): ActionResult;
  moveUp(taskId: string): ActionResult;
  startNow(paseo: PaseoApi, taskId: string): Promise<ActionResult>;
  retry(taskId: string): ActionResult;
  /** "Mark done" on a held plan step: the steps that wait on it may start. */
  skip(taskId: string): ActionResult;
  previewPlan(paseo: PaseoApi, input: PlanInput): Promise<PlanPreview>;
  addPlan(paseo: PaseoApi, input: PlanInput): Promise<ActionResult>;
  removePlan(planId: string): ActionResult;
  /** Whether an agent's changes are an open Review inbox item (the inbox is created after the queue). */
  setReviewLookup(inReview: (agentId: string) => boolean): void;
  /** A turn summary was saved or something else a step's status reads changed. */
  refresh(): void;
  /** Re-reads projects and profiles for the form. */
  refreshCatalog(paseo: PaseoApi): Promise<void>;
  onChange(listener: () => void): () => void;
  /**
   * Pauses the dispatcher ("Specs only"): no task starts and the unattended stop rule does not run.
   * Hooks keep the state of tasks already running up to date. Resuming dispatches at once.
   */
  setPaused(paused: boolean): void;
  stop(): void;
}

export function createTaskQueue(
  adapter: PaseoAdapter,
  registry: Registry,
  store: StateStore,
  catalog: CatalogService,
  settings: () => QueueSettings,
  log: PluginLogger,
  needs: NeedsStore,
  now: () => number = Date.now,
): TaskQueue {
  const listeners = new Set<() => void>();
  const fingerprints = new Map<string, string>();
  let api: PaseoApi | null = null;
  let tickTimer: NodeJS.Timeout | null = null;
  let changeTimer: NodeJS.Timeout | null = null;
  let debounce: NodeJS.Timeout | null = null;
  let dispatching = false;
  let again = false;
  let stopped = false;
  let paused = false;
  let inReview: (agentId: string) => boolean = () => false;

  const tasks = () => store.state.queue;

  function changed(): void {
    store.changed();
    syncHolds();
    for (const listener of listeners) listener();
  }

  function planContext(): PlanContext {
    return {
      now: now(),
      outcome(task) {
        if (!task.agentId) return "pending";
        const since = task.startedAt ?? 0;
        const latest = [...store.state.summaries].reverse().find((summary) => summary.agentId === task.agentId && summary.endedAt >= since);
        if (!latest) return "pending";
        return {
          failedChecks: latest.checks.filter((check) => !check.passed).map((check) => check.command),
          question: latest.question,
        };
      },
      busy(agentId) {
        const entry = registry.get(LOCAL, agentId);
        return entry !== undefined && SLOT_STATUSES.has(entry.status);
      },
      inReview: (agentId) => inReview(agentId),
    };
  }

  function states(): Map<string, StepState> {
    return stepStates(tasks(), planContext());
  }

  /**
   * One Held card per plan step that did not finish cleanly while queued steps wait on it. The card
   * closes when the step is retried, marked done, fixed in its chat, or nothing waits on it any more.
   */
  function syncHolds(): void {
    const current = states();
    const wanted = new Map<string, { task: QueueTask; note: string; count: number }>();
    for (const task of tasks()) {
      if (!task.planId) continue;
      const state = current.get(task.id);
      if (state?.status !== "held" || !state.own) continue;
      const steps = planSteps([task], tasks(), current)[0];
      if (!steps || steps.blocks === 0) continue;
      wanted.set(`${HELD_KEY_PREFIX}${task.id}`, { task, note: state.note ?? "Did not finish cleanly", count: steps.blocks });
    }
    for (const [key, { task, note, count }] of wanted) {
      const plan = store.state.plans.find((candidate) => candidate.id === task.planId);
      const title = `${task.step ? `${task.step} ` : ""}${task.title}: ${note}`;
      const detail = `Holds ${count} step${count === 1 ? "" : "s"} of ${plan ? `"${plan.name}"` : "its plan"}. Retry it, fix it in its chat, or Mark done to let them start.`;
      needs.raiseKeyed(key, task.agentId ?? `task:${task.id}`, task.title, [], title, detail, "held");
    }
    for (const item of needs.list()) {
      if (item.kind !== "held" || item.resolvedAt !== null || !item.key || wanted.has(item.key)) continue;
      const taskId = item.key.slice(HELD_KEY_PREFIX.length);
      const task = tasks().find((candidate) => candidate.id === taskId);
      // Working again in its chat, or its new result is still being read: keep the card until it's known.
      if (task && task.state === "finished" && !task.skipped && current.get(task.id)?.status === "running") continue;
      const resolution = !task
        ? "Removed from the queue"
        : task.skipped
          ? "Marked done; the steps after it can start"
          : current.get(task.id)?.status === "held"
            ? "Nothing waits on it any more"
            : "Finished cleanly; the steps after it can start";
      needs.resolve(item.id, resolution);
    }
  }

  function agents() {
    return registry.entries(LOCAL).map((entry) => ({ id: entry.id, title: entry.title, status: entry.status, background: entry.background }));
  }

  function holders() {
    return slotHolders(agents(), tasks());
  }

  function finish(task: QueueTask, state: "finished" | "failed" | "stopped", outcome: string): void {
    task.state = state;
    task.finishedAt = now();
    task.outcome = outcome;
    if (task.agentId) task.branch = registry.get(LOCAL, task.agentId)?.branch ?? task.branch;
    fingerprints.delete(task.id);
    log.info(FEATURE, `Task ${state}: ${task.title}`, { taskId: task.id, agentId: task.agentId, outcome });
    changed();
  }

  async function findAgentFor(paseo: PaseoApi, task: QueueTask): Promise<{ agentId: string; workspaceId: string | null } | null> {
    const result = await paseo.agents.list();
    for (const entry of result.entries) {
      const metadata = entry.agent.metadata as Record<string, unknown> | undefined;
      if (metadata?.[TASK_METADATA_KEY] === task.id) return { agentId: entry.agent.id, workspaceId: entry.agent.workspaceId ?? null };
    }
    return null;
  }

  async function launch(paseo: PaseoApi, task: QueueTask, startedBy: "queue" | "user", overLimit: boolean): Promise<void> {
    task.state = "starting";
    task.startedAt = now();
    task.startedBy = startedBy;
    task.overLimit = overLimit;
    task.outcome = null;
    // A plan step branches off the step it builds on, so its review and PR stack on that branch.
    if (task.dependsOn.length > 0) task.baseRef = baseRefFor(task, tasks()) ?? task.baseRef;
    changed();
    // On disk before the create call, so a restart mid-call never sends it again.
    await store.flush();
    log.info(FEATURE, `Starting task: ${task.title}`, { taskId: task.id, startedBy, overLimit, key: idempotencyKey(task) });
    try {
      const config = await catalog.launchConfig(paseo, task.profileKey);
      const metadata = { [TASK_METADATA_KEY]: task.id };
      const workspace = await paseo.workspaces.create({
        source: {
          kind: "worktree",
          cwd: task.projectPath,
          ...(task.projectId ? { projectId: task.projectId } : {}),
          action: "branch-off",
          ...(task.baseRef ? { refName: task.baseRef } : {}),
        },
        idempotencyKey: idempotencyKey(task),
        title: task.title,
        metadata,
        agent: { cwd: task.projectPath, config, title: task.title, prompt: task.prompt, metadata },
      });
      task.workspaceId = workspace.id;
      const found = await findAgentFor(paseo, task).catch(() => null);
      task.agentId = found?.agentId ?? null;
      task.state = "running";
      task.lastChangeAt = now();
      log.info(FEATURE, `Started task: ${task.title}`, { taskId: task.id, workspaceId: workspace.id, agentId: task.agentId, provider: config.provider });
      changed();
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      finish(task, "failed", `Could not start: ${text}`);
    }
  }

  /** Starts queued tasks while slots are free. Never runs twice at once. */
  async function dispatch(): Promise<void> {
    if (!api || stopped || paused) return;
    if (dispatching) {
      again = true;
      return;
    }
    dispatching = true;
    try {
      // A step's result may have been read (or its grace period ended) since the last change.
      syncHolds();
      do {
        again = false;
        const refused = new Set<string>();
        for (;;) {
          const free = freeSlots(settings().slotLimit, holders());
          const current = states();
          const task = nextTask(tasks(), (candidate) => !refused.has(candidate.id) && (current.get(candidate.id)?.status ?? "ready") === "ready");
          if (free <= 0 || !task) break;
          if (!(await parentsReady(task))) {
            refused.add(task.id);
            continue;
          }
          await launch(api, task, "queue", false);
        }
      } while (again);
    } catch (error) {
      log.error(FEATURE, "Dispatcher failed; retrying on the next tick", error);
    } finally {
      dispatching = false;
    }
  }

  /**
   * Last check before a plan step starts: the steps it builds on have their work committed. Reads
   * each parent's branch and `git status` (read only). Uncommitted changes hold the step.
   */
  async function parentsReady(task: QueueTask): Promise<boolean> {
    let ready = true;
    for (const id of task.dependsOn) {
      const parent = tasks().find((candidate) => candidate.id === id);
      if (!parent || parent.state !== "finished" || !parent.agentId) continue;
      const cwd = registry.get(LOCAL, parent.agentId)?.cwd;
      if (!cwd) continue;
      const branch = await branchOf(cwd);
      if (branch && branch !== parent.branch) parent.branch = branch;
      if (parent.skipped) continue;
      const dirty = await isDirty(cwd);
      if (dirty && !parent.uncommitted) {
        parent.uncommitted = true;
        log.info(FEATURE, `Holding steps after ${parent.title}: uncommitted changes`, { taskId: parent.id, cwd });
        changed();
      }
      if (dirty) ready = false;
    }
    if (ready && task.dependsOn.length > 0 && !baseRefFor(task, tasks())) {
      log.warn(FEATURE, `No branch found for the step ${task.title} builds on; starting from the plan's base`, { taskId: task.id });
    }
    return ready;
  }

  function scheduleDispatch(): void {
    if (debounce) return;
    debounce = setTimeout(() => {
      debounce = null;
      void dispatch();
    }, REGISTRY_DEBOUNCE_MS);
    debounce.unref?.();
  }

  /** Once a minute: note worktree changes of running tasks, apply the unattended rule. */
  async function checkRunning(): Promise<void> {
    if (!api || paused) return;
    const at = now();
    const busy = new Set(holders().map((holder) => holder.agentId));
    const stopMinutes = settings().unattendedStopMinutes;
    for (const task of tasks()) {
      if (task.state !== "running" || !task.agentId) continue;
      const entry = registry.get(LOCAL, task.agentId);
      // The turn can end before `workspaces.create` returns (a short task), when the hook found
      // the task still starting. The registry's finished mark catches that case.
      if (entry && entry.lifecycle === "idle" && task.startedAt !== null && entry.marks.some((mark) => mark.kind === "finished" && mark.at >= (task.startedAt as number))) {
        finish(task, "finished", `Finished after ${minutesBetween(task.startedAt, at) ?? 0} min`);
        continue;
      }
      if (entry?.cwd) {
        const worktree = await readWorktree(entry.cwd);
        if (worktree) {
          const previous = fingerprints.get(task.id);
          if (previous !== undefined && previous !== worktree.fingerprint) {
            task.lastChangeAt = at;
            store.changed();
          }
          fingerprints.set(task.id, worktree.fingerprint);
        }
      }
      if (!shouldStopUnattended(task, busy.has(task.agentId), at, stopMinutes)) continue;
      const minutes = minutesBetween(task.lastChangeAt ?? task.startedAt, at) ?? stopMinutes;
      try {
        await api.agents.ref(task.agentId).reload();
        finish(task, "stopped", `Stopped by the watchdog after ${minutes} min with no file changes`);
      } catch (error) {
        // Still frees the slot: a stopped task's agent no longer counts against the limit.
        finish(task, "stopped", `Stop failed (${error instanceof Error ? error.message : String(error)}); slot freed after ${minutes} min with no file changes`);
      }
    }
    // Steps held for uncommitted changes: let them go once the work is committed.
    for (const task of tasks()) {
      if (task.state !== "finished" || !task.uncommitted || !task.agentId) continue;
      const cwd = registry.get(LOCAL, task.agentId)?.cwd;
      if (!cwd) continue;
      if ((await isDirty(cwd)) === false) {
        task.uncommitted = false;
        task.branch = (await branchOf(cwd)) ?? task.branch;
        log.info(FEATURE, `Work committed: ${task.title}`, { taskId: task.id });
        changed();
        void dispatch();
      }
    }
    if (pruneHistory(tasks(), at)) changed();
    prunePlans(at);
  }

  function prunePlans(at: number): void {
    const kept = store.state.plans.filter((plan) =>
      tasks().some((task) => task.planId === plan.id) || at - plan.createdAt < KEEP_HISTORY_MS,
    );
    if (kept.length !== store.state.plans.length) {
      store.state.plans = kept;
      changed();
    }
  }

  /** After a restart: tasks left "starting" are matched to their agent, never sent again. */
  async function recover(paseo: PaseoApi): Promise<void> {
    for (const task of tasks()) {
      if (task.state === "starting") {
        const found = await findAgentFor(paseo, task).catch(() => null);
        if (found) {
          task.agentId = found.agentId;
          task.workspaceId = found.workspaceId;
          task.state = "running";
          task.lastChangeAt = now();
          log.info(FEATURE, `Recovered task after restart: ${task.title}`, { taskId: task.id, agentId: found.agentId });
          changed();
        } else {
          finish(task, "failed", "Interrupted while starting (Mission Control restarted). No agent was found; Retry to run it.");
        }
      } else if (task.state === "running" && !task.agentId) {
        const found = await findAgentFor(paseo, task).catch(() => null);
        if (found) {
          task.agentId = found.agentId;
          changed();
        }
      }
    }
  }

  /**
   * The live task an agent belongs to, by id or by its metadata. The metadata match covers the
   * moment between Paseo creating the agent and `workspaces.create` returning.
   */
  function runningTaskOf(agent: { id: string; metadata?: Record<string, unknown> }): QueueTask | undefined {
    const byId = tasks().find((candidate) => candidate.agentId === agent.id && (candidate.state === "running" || candidate.state === "starting"));
    if (byId) return byId;
    const taskId = agent.metadata?.[TASK_METADATA_KEY];
    if (typeof taskId !== "string") return undefined;
    const task = tasks().find((candidate) => candidate.id === taskId && (candidate.state === "running" || candidate.state === "starting"));
    if (task && !task.agentId) {
      task.agentId = agent.id;
      changed();
    }
    return task;
  }

  // Hooks: a task's run ends with its agent's turn; an archived agent ends it too.
  const removers = [
    adapter.addHook("agent.create.after", FEATURE, async ({ agent }) => {
      runningTaskOf(agent);
    }),
    adapter.addHook("agent.turn.after", FEATURE, async ({ agent, outcome }) => {
      const task = runningTaskOf(agent);
      if (!task || task.state !== "running") return;
      const minutes = minutesBetween(task.startedAt, now());
      if (outcome.kind === "completed") finish(task, "finished", `Finished after ${minutes ?? 0} min`);
      else if (outcome.kind === "failed") finish(task, "failed", `Failed after ${minutes ?? 0} min: ${outcome.error.message.split("\n")[0]?.slice(0, 160) ?? "error"}`);
      else finish(task, "stopped", `Canceled after ${minutes ?? 0} min`);
    }),
    adapter.addHook("agent.archive.after", FEATURE, async ({ agent }) => {
      const task = tasks().find((candidate) => candidate.agentId === agent.id && (candidate.state === "running" || candidate.state === "starting"));
      if (task) finish(task, "stopped", "Agent archived before it finished");
    }),
  ];
  const offRegistry = registry.onChange(scheduleDispatch);

  function find(taskId: string): QueueTask | undefined {
    return tasks().find((task) => task.id === taskId);
  }

  function planViews(): PlanView[] {
    const current = states();
    return store.state.plans
      .map((plan) => {
        // File order, also after a Retry moved a step to the end of the queue.
        const steps = tasks()
          .filter((task) => task.planId === plan.id)
          .sort((a, b) => (a.step ?? "").localeCompare(b.step ?? "", "en", { numeric: true }));
        return { plan, steps: planSteps(steps, tasks(), current) };
      })
      .filter((view) => view.steps.length > 0);
  }

  /** Short labels of queued tasks that wait on this one directly. */
  function waitingOn(taskId: string): string[] {
    return tasks()
      .filter((task) => task.state === "queued" && task.dependsOn.includes(taskId))
      .map((task) => task.step ?? task.title);
  }

  async function readPlan(paseo: PaseoApi, input: PlanInput) {
    await catalog.read(paseo);
    let project = catalog.project(input.projectKey);
    if (!project) {
      await catalog.read(paseo, true);
      project = catalog.project(input.projectKey);
    }
    if (!project) return { ok: false as const, message: "That project is no longer on this host." };
    const baseRef = input.baseRef?.trim() || null;
    const folder = await readSpecFolder(project.path, input.folder, baseRef);
    if (!folder.ok) return { ok: false as const, message: folder.message };
    const plan = planSpecs(folder.files.map((file) => ({ file: file.file, head: file.head })));
    const byName = new Map(folder.files.map((file) => [file.file, file]));
    return { ok: true as const, project, baseRef, folder, plan, byName };
  }

  return {
    start(paseo) {
      if (api) return;
      api = paseo;
      void recover(paseo)
        .catch((error: unknown) => log.error(FEATURE, "Recovery after restart failed", error))
        .finally(() => {
          void dispatch();
          void catalog.read(paseo).then(() => changed()).catch(() => undefined);
        });
      tickTimer = setInterval(() => void dispatch(), TICK_MS);
      tickTimer.unref?.();
      changeTimer = setInterval(() => void checkRunning().catch((error: unknown) => log.error(FEATURE, "Running-task check failed", error)), CHANGE_CHECK_MS);
      changeTimer.unref?.();
      log.info(FEATURE, "Dispatcher running", { queued: tasks().filter((task) => task.state === "queued").length, slotLimit: settings().slotLimit });
    },

    snapshot(hostLabel) {
      const at = now();
      const cached = catalog.cached();
      const current = settings();
      return {
        generatedAt: at,
        hostLabel,
        dispatcherReady: api !== null && !paused,
        slotLimit: current.slotLimit,
        unattendedStopMinutes: current.unattendedStopMinutes,
        holders: holders(),
        tasks: orderForDisplay(
          tasks().filter((task) => !task.planId),
          at,
        ),
        plans: planViews(),
        ...(() => {
          const next = describeNext(tasks(), states(), { busy: holders().length, limit: current.slotLimit, dispatcherReady: api !== null && !paused });
          return { nextUp: { text: next.text, tone: next.tone }, readyOrder: next.readyOrder };
        })(),
        projects: cached.projects.map((project) => ({ key: project.id, label: project.name, detail: project.path })),
        profiles: cached.profiles,
        catalogError: cached.error,
      };
    },

    queuedCount: () => tasks().filter((task) => task.state === "queued").length,
    task: find,
    taskForAgent: (agentId) => tasks().find((task) => task.agentId === agentId),

    async add(paseo, input) {
      await catalog.read(paseo);
      let project = catalog.project(input.projectKey);
      if (!project) {
        await catalog.read(paseo, true);
        project = catalog.project(input.projectKey);
      }
      if (!project) return { ok: false, message: "That project is no longer on this host." };
      const profile = catalog.cached().profiles.find((choice) => choice.key === input.profileKey);
      if (!profile) return { ok: false, message: "That agent profile is no longer on this host." };
      const task: QueueTask = {
        id: randomUUID(),
        title: input.title?.trim() || titleFromPrompt(input.prompt),
        prompt: input.prompt.trim(),
        projectId: project.id,
        projectName: project.name,
        projectPath: project.path,
        baseRef: input.baseRef?.trim() || null,
        profileKey: profile.key,
        profileLabel: profile.label,
        state: "queued",
        createdAt: now(),
        attempt: 1,
        startedAt: null,
        finishedAt: null,
        startedBy: null,
        overLimit: false,
        agentId: null,
        workspaceId: null,
        lastChangeAt: null,
        outcome: null,
        planId: null,
        step: null,
        specPath: null,
        dependsOn: [],
        branch: null,
        skipped: false,
        uncommitted: false,
      };
      tasks().push(task);
      log.info(FEATURE, `Queued: ${task.title}`, { taskId: task.id, project: project.name, profile: profile.label });
      changed();
      const current = states();
      const position = tasks().filter((candidate) => candidate.state === "queued" && current.get(candidate.id)?.status === "ready").length;
      const startsNow = api !== null && position === 1 && freeSlots(settings().slotLimit, holders()) > 0;
      void dispatch();
      return { ok: true, message: startsNow ? "Queued. Starting now." : position === 1 ? "Queued. It starts next, when a slot frees up." : `Queued, ${position} in line.` };
    },

    remove(taskId) {
      const task = find(taskId);
      if (!task) return { ok: false, message: "That task no longer exists." };
      if (task.state === "starting" || task.state === "running") {
        return { ok: false, message: "It is running. Archive or stop its agent in Paseo instead." };
      }
      if (task.state !== "queued" && isNeeded(task, tasks())) {
        return { ok: false, message: `${waitingOn(task.id).join(", ")} still wait${waitingOn(task.id).length === 1 ? "s" : ""} on it. Mark it done or remove those first.` };
      }
      // Steps that waited on a removed queued step wait on what it waited on.
      for (const other of tasks()) {
        if (!other.dependsOn.includes(taskId)) continue;
        other.dependsOn = [...new Set(other.dependsOn.flatMap((id) => (id === taskId ? task.dependsOn : [id])))];
      }
      store.state.queue = tasks().filter((candidate) => candidate.id !== taskId);
      changed();
      return { ok: true, message: task.state === "queued" ? "Removed from the queue." : "Cleared." };
    },

    moveUp(taskId) {
      const moved = moveUp(tasks(), taskId);
      if (moved) changed();
      return moved ? { ok: true, message: "Moved up." } : { ok: false, message: "It is already first." };
    },

    async startNow(paseo, taskId) {
      const task = find(taskId);
      if (!task || task.state !== "queued") return { ok: false, message: "Only a queued task can be started." };
      const state = states().get(task.id);
      if (state && state.status !== "ready") return { ok: false, message: `${state.note ?? "It waits for another step"}. It starts when that step finishes cleanly.` };
      if (!(await parentsReady(task))) return { ok: false, message: "A step it builds on has uncommitted changes. Commit them in its chat, or Mark it done." };
      const limit = settings().slotLimit;
      const used = holders().length;
      const overLimit = used >= limit;
      await launch(paseo, task, "user", overLimit);
      if ((task as QueueTask).state === "failed") return { ok: false, message: task.outcome ?? "Could not start." };
      return { ok: true, message: overLimit ? `Started over the slot limit (${used + 1} of ${limit}).` : "Started." };
    },

    retry(taskId) {
      const task = find(taskId);
      const heldStep = task?.planId && task.state === "finished" && !task.skipped && states().get(task.id)?.status === "held";
      if (!task || (task.state !== "failed" && task.state !== "stopped" && !heldStep)) return { ok: false, message: "Only a failed, stopped or held task can be retried." };
      // Back to the end of the queue as a fresh attempt; the old agent and worktree stay as they are.
      const newId = randomUUID();
      store.state.queue = tasks().filter((candidate) => candidate.id !== taskId);
      // Steps that waited on the old run wait on the new one.
      for (const other of tasks()) other.dependsOn = other.dependsOn.map((id) => (id === taskId ? newId : id));
      tasks().push({
        ...task,
        state: "queued",
        branch: null,
        skipped: false,
        uncommitted: false,
        attempt: task.attempt + 1,
        startedAt: null,
        finishedAt: null,
        startedBy: null,
        overLimit: false,
        agentId: null,
        workspaceId: null,
        lastChangeAt: null,
        outcome: null,
        id: newId,
      });
      changed();
      void dispatch();
      return { ok: true, message: "Queued again at the end." };
    },

    skip(taskId) {
      const task = find(taskId);
      if (!task || task.state === "queued" || task.state === "starting" || task.state === "running") {
        return { ok: false, message: "Only a step that has stopped running can be marked done." };
      }
      task.skipped = true;
      task.uncommitted = false;
      if (task.agentId) task.branch = registry.get(LOCAL, task.agentId)?.branch ?? task.branch;
      log.info(FEATURE, `Marked done: ${task.title}`, { taskId: task.id, branch: task.branch });
      changed();
      void dispatch();
      const next = waitingOn(task.id);
      return { ok: true, message: next.length > 0 ? `Marked done. ${next.join(", ")} can start.` : "Marked done." };
    },

    async previewPlan(paseo, input) {
      const read = await readPlan(paseo, input);
      if (!read.ok) return { ok: false, message: read.message, folder: input.folder, specs: [], warnings: [] };
      const { plan, byName, folder } = read;
      const uncommitted = plan.specs.filter((spec) => !byName.get(spec.file)?.committed).length;
      const warnings = [...plan.warnings];
      if (uncommitted > 0) {
        warnings.push(
          `${uncommitted} spec${uncommitted === 1 ? " is" : "s are"} not committed on ${read.baseRef ?? "the current branch"}, so ${uncommitted === 1 ? "its" : "their"} text goes into the prompt. Commit them to keep the prompt short.`,
        );
      }
      return {
        ok: plan.errors.length === 0,
        message: plan.errors.length > 0 ? plan.errors.join(" ") : null,
        folder: folder.folder,
        specs: plan.specs.map((spec) => ({
          file: spec.file,
          step: spec.step,
          title: spec.title,
          after: spec.after.map((index) => plan.specs[index]?.step ?? "?"),
          committed: byName.get(spec.file)?.committed ?? false,
        })),
        warnings,
      };
    },

    async addPlan(paseo, input) {
      const read = await readPlan(paseo, input);
      if (!read.ok) return { ok: false, message: read.message };
      const { plan, byName, folder, project, baseRef } = read;
      if (plan.errors.length > 0) return { ok: false, message: plan.errors.join(" ") };
      const profile = catalog.cached().profiles.find((choice) => choice.key === input.profileKey);
      if (!profile) return { ok: false, message: "That agent profile is no longer on this host." };
      const planId = randomUUID();
      const name = folder.folder === "." ? project.name : folder.folder;
      const ids = plan.specs.map(() => randomUUID());
      const created: QueueTask[] = [];
      for (const [index, spec] of plan.specs.entries()) {
        const file = byName.get(spec.file);
        if (!file) continue;
        const prompt = specPrompt({
          specPath: file.relativePath,
          step: spec.step,
          index,
          total: plan.specs.length,
          planName: name,
          buildsOn: spec.after.map((parent) => ({ step: plan.specs[parent]?.step ?? "", specPath: byName.get(plan.specs[parent]?.file ?? "")?.relativePath ?? "" })),
          inlineText: file.committed ? null : await readSpecText(file.absolutePath),
        });
        created.push({
          id: ids[index] as string,
          title: spec.title,
          prompt,
          projectId: project.id,
          projectName: project.name,
          projectPath: project.path,
          baseRef,
          profileKey: profile.key,
          profileLabel: profile.label,
          state: "queued",
          createdAt: now(),
          attempt: 1,
          startedAt: null,
          finishedAt: null,
          startedBy: null,
          overLimit: false,
          agentId: null,
          workspaceId: null,
          lastChangeAt: null,
          outcome: null,
          planId,
          step: spec.step,
          specPath: file.relativePath,
          dependsOn: spec.after.map((parent) => ids[parent] as string),
          branch: null,
          skipped: false,
          uncommitted: false,
        });
      }
      store.state.plans.push({ id: planId, name, projectName: project.name, folder: folder.folder, createdAt: now() });
      tasks().push(...created);
      log.info(FEATURE, `Queued plan "${name}": ${created.length} steps`, { planId, project: project.name, profile: profile.label, baseRef });
      changed();
      void dispatch();
      const ready = created.filter((task) => task.dependsOn.length === 0).length;
      return { ok: true, message: `Queued ${created.length} specs from ${folder.folder}. ${ready} can start now; the rest wait for the specs before them.` };
    },

    removePlan(planId) {
      const plan = store.state.plans.find((candidate) => candidate.id === planId);
      if (!plan) return { ok: false, message: "That plan no longer exists." };
      const queued = tasks().filter((task) => task.planId === planId && task.state === "queued");
      store.state.queue = tasks().filter((task) => !(task.planId === planId && task.state === "queued"));
      for (const other of tasks()) other.dependsOn = other.dependsOn.filter((id) => !queued.some((task) => task.id === id));
      if (!tasks().some((task) => task.planId === planId)) store.state.plans = store.state.plans.filter((candidate) => candidate.id !== planId);
      log.info(FEATURE, `Removed plan "${plan.name}"`, { planId, removed: queued.length });
      changed();
      return { ok: true, message: `Removed ${queued.length} queued step${queued.length === 1 ? "" : "s"}. Running and finished ones stay.` };
    },

    setReviewLookup(lookup) {
      inReview = lookup;
    },

    refresh() {
      changed();
      scheduleDispatch();
    },

    async refreshCatalog(paseo) {
      await catalog.read(paseo, true);
      changed();
    },

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    setPaused(value) {
      if (paused === value) return;
      paused = value;
      log.info(FEATURE, value ? "Dispatcher paused (Specs only)" : "Dispatcher resumed");
      if (!value) void dispatch();
      changed();
    },

    stop() {
      stopped = true;
      if (tickTimer) clearInterval(tickTimer);
      if (changeTimer) clearInterval(changeTimer);
      if (debounce) clearTimeout(debounce);
      offRegistry();
      for (const remove of removers) remove();
    },
  };
}
