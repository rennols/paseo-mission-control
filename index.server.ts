import path from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { DEFAULT_CHAT_SETTINGS, chatSettings, chatSettingsWatch, type ChatSettings } from "./shared/chat";
import { DEFAULT_LAYOUT_SETTINGS, layoutSettings, layoutSettingsWatch, type LayoutSettings } from "./shared/layout";
import { dismissNeed, extendTime, liveWatch, needsCountWatch, respondPermission, rowBadgesWatch, sendHint } from "./shared/live";
import { overnightReportWatch } from "./shared/report";
import {
  specAsk,
  specDetail,
  specChatSend,
  specChatWatch,
  specProposalAccept,
  specProposalDiscard,
  specCheckoutSet,
  specCompare,
  specRead,
  specApprove,
  specResolveQuestions,
  specReviewUpdate,
  specReviewsWatch,
  specSave,
  specSendComments,
  specSetStatus,
  specsWatch,
  specLinked,
  specDesignFile,
  specGapDecide,
} from "./shared/specs";
import {
  addPlan,
  addTask,
  commitAndOpenPr,
  inboxComment,
  inboxFileDiff,
  inboxMarkViewed,
  inboxResolveComment,
  prForget,
  prSendToAgent,
  inboxWatch,
  moveTaskUp,
  previewPlan,
  queueWatch,
  removePlan,
  removeTask,
  retryTask,
  sendBack,
  skipTask,
  startTaskNow,
  workCountWatch,
} from "./shared/queue";
import {
  DEFAULT_QUEUE_SETTINGS,
  DEFAULT_WATCHDOG_SETTINGS,
  queueSettings,
  watchdogSettings,
  type QueueSettings,
  type WatchdogSettings,
} from "./shared/settings";
import { createInbox } from "./server/inbox/inbox";
import { takeSnapshot } from "./server/chat/snapshot";
import { createSummaryService } from "./server/chat/summary";
import { createFeed } from "./server/live/feed";
import { createHostsService } from "./server/live/hosts";
import { createActivityTracker } from "./server/office/activity";
import { LOCAL, createRegistry } from "./server/live/registry";
import { log } from "./server/log";
import { createNeedsActions } from "./server/needs/actions";
import { createNeedsStore } from "./server/needs/needs";
import { createPaseoAdapter } from "./server/paseo/adapter";
import { createCatalog } from "./server/queue/catalog";
import { buildReport } from "./server/report/model";
import { createTaskQueue } from "./server/queue/queue";
import { createWorkFeed } from "./server/queue/work-feed";
import { resolveStateDirectory } from "./server/paths";
import { createRadar } from "./server/radar/radar";
import { createSpecChat } from "./server/specs/agent";
import { createLinked } from "./server/specs/linked";
import { createReviews } from "./server/specs/review";
import { createSpecs } from "./server/specs/specs";
import { openStateStore } from "./server/state/store";
import { createWatchdog } from "./server/watchdog/watchdog";

export default function contribute(server: PluginServerContext) {
  const paseo = createPaseoAdapter(server, log);
  const store = openStateStore(resolveStateDirectory(), log);
  const needs = createNeedsStore(store);
  const registry = createRegistry({
    hasOpen: (agentId, kind) => needs.openFor(agentId, kind).length > 0,
  });
  const hosts = createHostsService(registry, log, () => feed.changed());
  const activity = createActivityTracker(registry, log, () => feed.changed());
  const feed = createFeed(registry, needs, hosts, log, () => settings.timeLimitMinutes, (row) =>
    row.watched ? { ...row, ...activity.get(row.id) } : row,
  );

  // Settings: kept in memory, updated on save. Defaults until the first read finishes.
  let settings: WatchdogSettings = DEFAULT_WATCHDOG_SETTINGS;
  const settingsHandle = paseo.registerSettings(watchdogSettings);
  void settingsHandle
    .read()
    .then((state) => {
      if (state.status === "ready") settings = state.values;
      else log.warn("settings", "Watchdog settings are invalid; using defaults", state.error);
    })
    .catch((error: unknown) => log.error("settings", "Could not read watchdog settings", error));
  const stopSettings = settingsHandle.subscribe((next) => {
    if (next.status === "ready") {
      settings = next.values;
      log.info("settings", "Watchdog settings changed", settings);
      radar.modeChanged(settings.collisionRadar);
    }
  });

  // Queue settings: same pattern as the watchdog's.
  let queueLimits: QueueSettings = DEFAULT_QUEUE_SETTINGS;
  const queueSettingsHandle = paseo.registerSettings(queueSettings);
  void queueSettingsHandle
    .read()
    .then((state) => {
      if (state.status === "ready") queueLimits = state.values;
      else log.warn("settings", "Queue settings are invalid; using defaults", state.error);
    })
    .catch((error: unknown) => log.error("settings", "Could not read queue settings", error));
  const stopQueueSettings = queueSettingsHandle.subscribe((next) => {
    if (next.status === "ready") {
      queueLimits = next.values;
      log.info("settings", "Queue settings changed", queueLimits);
      work.changed();
      registry.refresh();
    }
  });
  // Chat settings: summary card and quick replies. Pushed to every client that registers pills.
  let chat: ChatSettings = DEFAULT_CHAT_SETTINGS;
  const chatListeners = new Set<(next: ChatSettings) => void>();
  const chatHandle = paseo.registerSettings(chatSettings);
  void chatHandle
    .read()
    .then((state) => {
      if (state.status === "ready") {
        chat = state.values;
        for (const listener of chatListeners) listener(chat);
      } else log.warn("settings", "Chat settings are invalid; using defaults", state.error);
    })
    .catch((error: unknown) => log.error("settings", "Could not read chat settings", error));
  const stopChatSettings = chatHandle.subscribe((next) => {
    if (next.status !== "ready") return;
    chat = next.values;
    log.info("settings", "Chat settings changed", { summaryCard: chat.summaryCard, quickReplies: chat.quickReplies, replies: chat.replies.length, savedPrompts: chat.savedPrompts, prompts: chat.prompts.length });
    for (const listener of chatListeners) listener(chat);
  });
  // Layout: "Specs only" hides the other tabs and settings pages. UI only; nothing here stops.
  let layout: LayoutSettings = DEFAULT_LAYOUT_SETTINGS;
  const layoutListeners = new Set<(next: LayoutSettings) => void>();
  const layoutHandle = paseo.registerSettings(layoutSettings);
  void layoutHandle
    .read()
    .then((state) => {
      if (state.status === "ready") {
        layout = state.values;
        for (const listener of layoutListeners) listener(layout);
      } else log.warn("settings", "Layout settings are invalid; using defaults", state.error);
    })
    .catch((error: unknown) => log.error("settings", "Could not read layout settings", error));
  const stopLayoutSettings = layoutHandle.subscribe((next) => {
    if (next.status !== "ready") return;
    layout = next.values;
    log.info("settings", "Layout settings changed", layout);
    for (const listener of layoutListeners) listener(layout);
  });
  const radar = createRadar(paseo, registry, needs, store, () => settings.collisionRadar, log);
  const summaries = createSummaryService(
    paseo,
    store,
    () => chat,
    resolveStateDirectory(),
    log,
    (summary, root) => {
      work.changed();
      if (!layout.specsOnly) radar.noteTurn(summary, root);
      // A plan step's status reads its last turn's checks and question.
      queue.refresh();
    },
    () => !layout.specsOnly && settings.collisionRadar !== "off",
  );

  const watchdog = createWatchdog(paseo, registry, needs, store, () => settings, log);
  const actions = createNeedsActions(
    needs,
    store,
    (agentId) => watchdog.resetCounters(agentId),
    (agentId) => registry.get(LOCAL, agentId)?.title ?? "The agent",
    log,
    (key) => radar.dismissed(key),
  );

  const catalog = createCatalog();
  const queue = createTaskQueue(paseo, registry, store, catalog, () => queueLimits, log, needs);
  const snapshotDirectory = path.join(resolveStateDirectory(), "snapshots");
  const inbox = createInbox(
    paseo,
    registry,
    store,
    { taskForAgent: (agentId) => queue.taskForAgent(agentId), snapshot: (cwd) => takeSnapshot(cwd, snapshotDirectory) },
    log,
  );
  queue.setReviewLookup((agentId) => store.state.inbox.some((item) => item.agentId === agentId && item.state === "open"));
  const report = () =>
    buildReport({
      now: Date.now(),
      hostLabel: hosts.self().label,
      start: queueLimits.overnightStart,
      end: queueLimits.overnightEnd,
      tasks: store.state.queue,
      inbox: store.state.inbox,
      needs: needs.list().filter((item) => item.resolvedAt === null),
      summaries: store.state.summaries,
    });
  const work = createWorkFeed(queue, inbox, () => hosts.self().label, log, report);
  const offRegistryWork = registry.onChange(() => work.changed());
  const offNeedsWork = needs.onChange(() => work.changed());
  // Specs tab: reads each project's docs/specs; stages follow the queue and the Review inbox.
  const specs = createSpecs({ catalog, queueSnapshot: () => queue.snapshot(hosts.self().label), store, hostLabel: () => hosts.self().label, log });
  const offQueueSpecs = queue.onChange(() => specs.workChanged());
  const offRegistrySpecs = registry.onChange(() => specs.workChanged());
  // Specs tab chat and review: one agent per spec, your review kept in the state file.
  const reviews = createReviews(store, log);
  const linked = createLinked({ specs, log });
  const specChat = createSpecChat({ specs, reviews, catalog, registry, store, log, onAccepted: (key, before, after, note) => linked.recordAccepted(key, before, after, note), changelog: { read: (root) => linked.readChangelog(root), restore: (root, text) => linked.restoreChangelog(root, text) } });
  const offRegistryChat = registry.onChange(() => specChat.agentsChanged());

  // The SDK arrives with the first hook, RPC or subscription (Paseo 0.17.4 doesn't give it to the
  // entry function). Everything that needs it starts then.
  // "Specs only" pauses everything but Specs and the chat add-ons: the watchdog (hooks and timer),
  // the Review inbox and collision radar hooks, the queue dispatcher and Office's live follow.
  // Hooks stay registered and return at once; turning the setting off resumes all of it.
  let enginePaused: boolean | null = null;
  const applyLayout = () => {
    const pause = layout.specsOnly;
    if (pause === enginePaused) return;
    enginePaused = pause;
    for (const feature of ["watchdog", "inbox", "radar"]) paseo.setPaused(feature, pause);
    queue.setPaused(pause);
    const api = paseo.paseo();
    if (pause) {
      watchdog.pause();
      activity.stop();
    } else if (api) {
      watchdog.start(api);
      activity.start(api);
    }
    log.info("layout", pause ? "Specs only: watchdog, queue dispatcher, review inbox, radar and Office paused" : "All features running");
  };
  applyLayout();
  layoutListeners.add(applyLayout);

  paseo.onPaseo("startup", (api) => {
    hosts.start(api);
    queue.start(api);
    if (!layout.specsOnly) {
      watchdog.start(api);
      activity.start(api);
    }
    log.info("startup", "Mission Control running", { stateDirectory: resolveStateDirectory(), specsOnly: layout.specsOnly });
  });

  paseo.handle(liveWatch, (_input, { paseo: api, push, signal }) => {
    paseo.capture(api);
    hosts.includeRemote();
    const remove = feed.addLive(push);
    signal.addEventListener("abort", remove, { once: true });
  });
  paseo.handle(needsCountWatch, (_input, { paseo: api, push, signal }) => {
    paseo.capture(api);
    const remove = feed.addCount(push);
    signal.addEventListener("abort", remove, { once: true });
  });
  paseo.handle(rowBadgesWatch, (_input, { paseo: api, push, signal }) => {
    paseo.capture(api);
    const remove = feed.addRowBadges(push);
    signal.addEventListener("abort", remove, { once: true });
  });
  paseo.handle(chatSettingsWatch, (_input, { paseo: api, push, signal }) => {
    paseo.capture(api);
    const send = (next: ChatSettings) => push({
        quickReplies: next.quickReplies,
        replies: next.replies,
        savedPrompts: next.savedPrompts,
        prompts: next.prompts,
        testCards: next.testCards,
        editCards: next.editCards,
        checkPatterns: next.checkPatterns,
      });
    send(chat);
    chatListeners.add(send);
    signal.addEventListener("abort", () => chatListeners.delete(send), { once: true });
  });
  paseo.handle(layoutSettingsWatch, (_input, { paseo: api, push, signal }) => {
    paseo.capture(api);
    const send = (next: LayoutSettings) => push({ specsOnly: next.specsOnly });
    send(layout);
    layoutListeners.add(send);
    signal.addEventListener("abort", () => layoutListeners.delete(send), { once: true });
  });
  paseo.handle(respondPermission, async (input, { paseo: api }) => {
    paseo.capture(api);
    return actions.respondPermission(api, input);
  });
  paseo.handle(sendHint, async (input, { paseo: api }) => {
    paseo.capture(api);
    return actions.sendHint(api, input);
  });
  paseo.handle(dismissNeed, async (input, { paseo: api }) => {
    paseo.capture(api);
    return actions.dismiss(input);
  });
  paseo.handle(extendTime, async (input, { paseo: api }) => {
    paseo.capture(api);
    return actions.extendTime(input);
  });

  paseo.handle(queueWatch, (_input, { paseo: api, push, signal }) => {
    paseo.capture(api);
    void queue.refreshCatalog(api).catch((error: unknown) => log.warn("queue", "Could not read projects and profiles", error instanceof Error ? error.message : String(error)));
    const remove = work.addQueue(push);
    signal.addEventListener("abort", remove, { once: true });
  });
  paseo.handle(inboxWatch, (_input, { paseo: api, push, signal }) => {
    paseo.capture(api);
    void inbox.recheck().catch((error: unknown) => log.error("inbox", "Re-check failed", error));
    const remove = work.addInbox(push);
    signal.addEventListener("abort", remove, { once: true });
  });
  paseo.handle(workCountWatch, (_input, { paseo: api, push, signal }) => {
    paseo.capture(api);
    const remove = work.addCounts(push);
    signal.addEventListener("abort", remove, { once: true });
  });
  paseo.handle(overnightReportWatch, (_input, { paseo: api, push, signal }) => {
    paseo.capture(api);
    const remove = work.addReport(push);
    signal.addEventListener("abort", remove, { once: true });
  });
  paseo.handle(addTask, async (input, { paseo: api }) => {
    paseo.capture(api);
    return queue.add(api, input);
  });
  paseo.handle(removeTask, async (input, { paseo: api }) => {
    paseo.capture(api);
    return queue.remove(input.taskId);
  });
  paseo.handle(moveTaskUp, async (input, { paseo: api }) => {
    paseo.capture(api);
    return queue.moveUp(input.taskId);
  });
  paseo.handle(startTaskNow, async (input, { paseo: api }) => {
    paseo.capture(api);
    return queue.startNow(api, input.taskId);
  });
  paseo.handle(retryTask, async (input, { paseo: api }) => {
    paseo.capture(api);
    return queue.retry(input.taskId);
  });
  paseo.handle(skipTask, async (input, { paseo: api }) => {
    paseo.capture(api);
    return queue.skip(input.taskId);
  });
  paseo.handle(previewPlan, async (input, { paseo: api }) => {
    paseo.capture(api);
    return queue.previewPlan(api, input);
  });
  paseo.handle(addPlan, async (input, { paseo: api }) => {
    paseo.capture(api);
    return queue.addPlan(api, input);
  });
  paseo.handle(removePlan, async (input, { paseo: api }) => {
    paseo.capture(api);
    return queue.removePlan(input.planId);
  });
  paseo.handle(commitAndOpenPr, async (input, { paseo: api }) => {
    paseo.capture(api);
    return inbox.openPr(input);
  });
  paseo.handle(sendBack, async (input, { paseo: api }) => {
    paseo.capture(api);
    return inbox.sendBack(api, input);
  });
  paseo.handle(specsWatch, (_input, { paseo: api, push, signal }) => {
    paseo.capture(api);
    const remove = specs.addWatcher(push);
    void specs.rescan(api).catch((error: unknown) => log.error("specs", "Rescan failed", error));
    signal.addEventListener("abort", remove, { once: true });
  });
  paseo.handle(specRead, async (input, { paseo: api }) => {
    paseo.capture(api);
    return specs.read(input.projectId, input.path);
  });
  paseo.handle(specSetStatus, async (input, { paseo: api }) => {
    paseo.capture(api);
    return specs.setStatus(input.projectId, input.path, input.status);
  });
  paseo.handle(specSave, async (input, { paseo: api }) => {
    paseo.capture(api);
    return specs.save(input.projectId, input.path, input.text, input.editedAt);
  });
  paseo.handle(specDetail, async (input, { paseo: api }) => {
    paseo.capture(api);
    const found = specs.find(input.key);
    return found ? { ok: true, message: "", spec: found.spec } : { ok: false, message: "That spec is not on this host any more.", spec: null };
  });
  paseo.handle(specLinked, async (input, { paseo: api }) => {
    paseo.capture(api);
    return linked.linked(api, input.key);
  });
  paseo.handle(specDesignFile, async (input) => linked.designFile(input.key, input.path));
  paseo.handle(specCheckoutSet, async (input, { paseo: api }) => {
    paseo.capture(api);
    return specs.setCheckout(api, input.projectId, input.path);
  });
  paseo.handle(specCompare, async (input) => specs.compare(input.key, input.path));
  paseo.handle(specGapDecide, async (input) => linked.decide(input.key, input.at, input.heading, input.decision, input.editedAt));
  paseo.handle(specApprove, async (input, { paseo: api }) => {
    paseo.capture(api);
    return specs.approve(input.projectId, input.path, input.editedAt);
  });
  paseo.handle(specResolveQuestions, async (input, { paseo: api }) => {
    paseo.capture(api);
    return specs.resolve(input.projectId, input.path, input.editedAt, input.answers);
  });
  paseo.handle(specReviewsWatch, (_input, { paseo: api, push, signal }) => {
    paseo.capture(api);
    const remove = reviews.addWatcher((all) => push({ reviews: all }));
    signal.addEventListener("abort", remove, { once: true });
  });
  paseo.handle(specReviewUpdate, async (input, { paseo: api }) => {
    paseo.capture(api);
    return reviews.update(input.key, input.patch);
  });
  paseo.handle(specChatWatch, (input, { paseo: api, push, signal }) => {
    paseo.capture(api);
    const remove = specChat.watch(api, input.key, input.who, push);
    signal.addEventListener("abort", remove, { once: true });
  });
  paseo.handle(specChatSend, async (input, { paseo: api }) => {
    paseo.capture(api);
    return specChat.send(api, input.key, input.who, input.text);
  });
  paseo.handle(specAsk, async (input, { paseo: api }) => {
    paseo.capture(api);
    return specChat.ask(api, input.key, input.ask);
  });
  paseo.handle(specSendComments, async (input, { paseo: api }) => {
    paseo.capture(api);
    return specChat.sendComments(api, input.key);
  });
  paseo.handle(specProposalAccept, async (input, { paseo: api }) => {
    paseo.capture(api);
    return specChat.accept(input.key, input.proposalId, input.editedAt);
  });
  paseo.handle(specProposalDiscard, async (input, { paseo: api }) => {
    paseo.capture(api);
    return specChat.discard(input.key, input.proposalId);
  });
  paseo.handle(inboxFileDiff, async (input) => inbox.fileDiff(input));
  paseo.handle(inboxMarkViewed, async (input) => inbox.markViewed(input));
  paseo.handle(inboxComment, async (input) => inbox.comment(input));
  paseo.handle(inboxResolveComment, async (input) => inbox.resolveComment(input));
  paseo.handle(prSendToAgent, async (input, { paseo: api }) => {
    paseo.capture(api);
    return inbox.sendToPrAgent(api, input);
  });
  paseo.handle(prForget, async (input) => inbox.forgetPr(input.url));

  return async () => {
    queue.stop();
    specChat.stop();
    offRegistryChat();
    specs.stop();
    offQueueSpecs();
    offRegistrySpecs();
    inbox.stop();
    work.stop();
    offRegistryWork();
    offNeedsWork();
    stopQueueSettings();
    watchdog.stop();
    summaries.stop();
    radar.stop();
    stopSettings();
    stopChatSettings();
    chatListeners.clear();
    stopLayoutSettings();
    layoutListeners.clear();
    activity.stop();
    feed.stop();
    await hosts.stop();
    await store.flush();
  };
}
