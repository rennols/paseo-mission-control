/**
 * The chat in the Specs tab. Each spec can have its own agent (the spec agent), started in the
 * project's folder the first time you send it a message. A spec a queued task is building also has
 * that task's agent (the build agent); you can chat with either.
 *
 * Touches processes and files on your machine:
 * - Starts one Paseo agent per spec, only when you click Send, Refactor or Send comments. It runs in
 *   the project's own folder (not a worktree) with the first agent profile on this host. Its rules
 *   tell it not to change files and to propose a new spec text instead; Paseo's permission prompts
 *   still apply, and they are answered in Needs you, never here.
 * - Reads the spec file to diff a proposal against it, and writes the file only when you click
 *   Accept (through SpecsService.save, which refuses when the file changed). Never commits.
 * Agent text is read with `timeline.refetch` and followed with `timeline.subscribe`.
 */
import { createHash } from "node:crypto";
import path from "node:path";
import type { PaseoApi } from "@getpaseo/client";
import type { ChatMessage, ChatWho, Proposal, SpecAsk, SpecChat } from "../../shared/specs";
import type { PluginLogger } from "../log";
import { LOCAL, type Registry } from "../live/registry";
import type { CatalogService, LaunchConfig } from "../queue/catalog";
import type { StateStore } from "../state/store";
import { askPrompt, commentsMessage, firstMessage, foldTimeline, specPreamble } from "./agent-text";
import { withoutChangeBlock } from "./linked-model";
import { extractProposal, lineDiff, trimDiff } from "./model";
import type { ReviewService } from "./review";
import type { SpecsService } from "./specs";

const FEATURE = "spec-chat";
const REFETCH_DELAY_MS = 400;
const MAX_MESSAGES = 60;

type Result = { ok: boolean; message: string };

export interface SpecChatService {
  watch(api: PaseoApi, key: string, who: ChatWho, push: (chat: SpecChat) => void): () => void;
  send(api: PaseoApi, key: string, who: ChatWho, text: string): Promise<Result>;
  ask(api: PaseoApi, key: string, ask: SpecAsk): Promise<Result>;
  sendComments(api: PaseoApi, key: string): Promise<Result>;
  accept(key: string, proposalId: string, editedAt: number): Promise<Result>;
  discard(key: string, proposalId: string): Result;
  /** Agents changed (status, permissions): re-push open chats. */
  agentsChanged(): void;
  stop(): void;
}

interface Channel {
  key: string;
  who: ChatWho;
  api: PaseoApi;
  push: (chat: SpecChat) => void;
  agentId: string | null;
  messages: ChatMessage[];
  proposal: (Proposal & { text: string; raw: string }) | null;
  error: string | null;
  release: (() => void) | null;
  timer: ReturnType<typeof setTimeout> | null;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function proposalId(text: string): string {
  return createHash("sha1").update(text).digest("hex").slice(0, 12);
}

export function createSpecChat(deps: {
  specs: SpecsService;
  reviews: ReviewService;
  catalog: CatalogService;
  registry: Registry;
  store: StateStore;
  log: PluginLogger;
  now?: () => number;
  /** After an accepted proposal is written: the file before, after, and the agent's message. */
  onAccepted?: (key: string, before: string, after: string, note: string) => Promise<void>;
}): SpecChatService {
  const { specs, reviews, catalog, registry, store, log } = deps;
  const now = deps.now ?? Date.now;
  const channels = new Set<Channel>();
  /** Spec agents being started, so two quick clicks start one. */
  const starting = new Map<string, Promise<string>>();
  let agentsTimer: ReturnType<typeof setTimeout> | null = null;

  function agentFor(key: string, who: ChatWho): string | null {
    if (who === "spec") return store.state.specAgents[key] ?? null;
    return specs.find(key)?.spec.agentId ?? null;
  }

  function view(channel: Channel): SpecChat {
    const entry = channel.agentId ? registry.get(LOCAL, channel.agentId) : undefined;
    let status: SpecChat["status"] = channel.agentId ? "idle" : "none";
    if (entry) status = entry.status === "working" ? "working" : entry.status === "waiting" ? "waiting" : entry.status === "error" || entry.status === "stuck" ? "error" : "idle";
    const { text: _text, raw: _raw, ...proposal } = channel.proposal ?? { text: "", raw: "" };
    return {
      key: channel.key,
      who: channel.who,
      agentId: channel.agentId,
      hasBuild: !!specs.find(channel.key)?.spec.agentId,
      hasSpecAgent: !!store.state.specAgents[channel.key],
      status,
      pending: entry?.pendingPermissions ?? 0,
      messages: channel.messages.slice(-MAX_MESSAGES),
      proposal: channel.proposal ? (proposal as Proposal) : null,
      error: channel.error,
    };
  }

  function emit(channel: Channel) {
    try {
      channel.push(view(channel));
    } catch (error) {
      log.warn(FEATURE, "Could not push the chat", message(error));
    }
  }

  async function refetch(channel: Channel): Promise<void> {
    if (!channel.agentId) return;
    try {
      const page = await channel.api.agents.ref(channel.agentId).timeline.refetch({ direction: "tail", limit: 400 });
      channel.messages = foldTimeline(page.entries as never, now());
      channel.error = null;
    } catch (error) {
      channel.error = `Could not read the chat: ${message(error)}`;
    }
    if (channel.who === "spec") await readProposal(channel);
    emit(channel);
  }

  async function readProposal(channel: Channel): Promise<void> {
    const last = [...channel.messages].reverse().find((entry) => entry.role === "agent" && extractProposal(entry.text));
    const found = last ? extractProposal(last.text) : null;
    const spec = specs.find(channel.key)?.spec;
    if (!found || !spec) {
      channel.proposal = null;
      return;
    }
    const id = proposalId(found.text);
    if (store.state.discardedProposals[channel.key] === id) {
      channel.proposal = null;
      return;
    }
    const current = await specs.read(spec.projectId, spec.path);
    if (!current.ok) {
      channel.proposal = null;
      return;
    }
    const full = lineDiff(current.text, found.text);
    const added = full.filter((line) => line.kind === "add").length;
    const removed = full.filter((line) => line.kind === "del").length;
    channel.proposal = added + removed === 0 ? null : { id, note: withoutChangeBlock(found.note), diff: trimDiff(full), added, removed, editedAt: current.editedAt, text: found.text, raw: found.note };
  }

  function schedule(channel: Channel) {
    if (channel.timer) return;
    channel.timer = setTimeout(() => {
      channel.timer = null;
      void refetch(channel);
    }, REFETCH_DELAY_MS);
  }

  function follow(channel: Channel) {
    channel.release?.();
    channel.release = null;
    if (!channel.agentId) return;
    try {
      const subscription = channel.api.agents.ref(channel.agentId).timeline.subscribe(() => schedule(channel));
      channel.release = () => {
        void Promise.resolve(subscription.release()).catch(() => undefined);
      };
    } catch (error) {
      channel.error = `Could not follow the chat: ${message(error)}`;
    }
    void refetch(channel);
  }

  function attach(key: string, agentId: string) {
    for (const channel of channels) {
      if (channel.key === key && channel.who === "spec" && channel.agentId !== agentId) {
        channel.agentId = agentId;
        follow(channel);
      }
    }
  }

  async function startSpecAgent(api: PaseoApi, key: string, text: string): Promise<string> {
    const found = specs.find(key);
    if (!found) throw new Error("That spec is not on this host any more.");
    const catalogNow = await catalog.read(api);
    const profile = catalogNow.profiles[0];
    if (!profile) throw new Error("No agent profile or ready provider on this host.");
    const config: LaunchConfig = await catalog.launchConfig(api, profile.key);
    const absolute = path.join(found.projectPath, found.spec.path);
    const preamble = specPreamble(found.spec, found.projectName, absolute);
    const handle = await api.agents.create({
      cwd: found.projectPath,
      config: config as never,
      title: `Spec ${found.spec.id} ${found.spec.title}`.slice(0, 80),
      prompt: firstMessage(preamble, text),
      metadata: { "mission-control.spec": key },
    });
    store.state.specAgents[key] = handle.id;
    store.changed();
    log.info(FEATURE, "Started a spec agent", { key, agentId: handle.id, provider: config.provider });
    return handle.id;
  }

  async function send(api: PaseoApi, key: string, who: ChatWho, text: string): Promise<Result> {
    try {
      const agentId = agentFor(key, who);
      if (agentId) {
        // Waits behind a running turn instead of interrupting it (Paseo 0.18.2).
        await api.agents.ref(agentId).send(text, { activeTurnBehavior: "queue" });
        for (const channel of channels) if (channel.key === key && channel.agentId === agentId) schedule(channel);
        return { ok: true, message: "Sent." };
      }
      if (who === "build") return { ok: false, message: "No build agent for this spec." };
      const pending = starting.get(key);
      if (pending) {
        const id = await pending;
        await api.agents.ref(id).send(text, { activeTurnBehavior: "queue" });
        return { ok: true, message: "Sent." };
      }
      const start = startSpecAgent(api, key, text);
      starting.set(key, start);
      try {
        const id = await start;
        attach(key, id);
      } finally {
        starting.delete(key);
      }
      return { ok: true, message: "Started the spec agent." };
    } catch (error) {
      log.error(FEATURE, "Could not send to the agent", error);
      return { ok: false, message: `Could not send: ${message(error)}` };
    }
  }

  return {
    watch(api, key, who, push) {
      const channel: Channel = { key, who, api, push, agentId: agentFor(key, who), messages: [], proposal: null, error: null, release: null, timer: null };
      channels.add(channel);
      emit(channel);
      follow(channel);
      return () => {
        channels.delete(channel);
        channel.release?.();
        if (channel.timer) clearTimeout(channel.timer);
      };
    },
    send,
    ask: (api, key, ask) => send(api, key, "spec", askPrompt(ask, specs.find(key)?.spec.template ?? false)),
    async sendComments(api, key) {
      const comments = reviews.unsent(key);
      if (comments.length === 0) return { ok: false, message: "No unsent comments." };
      const result = await send(api, key, "spec", commentsMessage(comments, specs.find(key)?.spec));
      if (result.ok) {
        reviews.markSent(key, comments.map((comment) => comment.id), now());
        return { ok: true, message: comments.length === 1 ? "Sent 1 comment to the spec agent." : `Sent ${comments.length} comments to the spec agent.` };
      }
      return result;
    },
    async accept(key, id, editedAt) {
      const channel = [...channels].find((entry) => entry.key === key && entry.who === "spec" && entry.proposal?.id === id);
      const found = specs.find(key);
      if (!channel?.proposal || !found) return { ok: false, message: "That proposal is gone. Open the chat again." };
      const { text: proposed, raw } = channel.proposal;
      const before = await specs.read(found.spec.projectId, found.spec.path);
      const result = await specs.save(found.spec.projectId, found.spec.path, proposed, editedAt);
      if (result.ok) {
        if (deps.onAccepted) await deps.onAccepted(key, before.ok ? before.text : "", proposed, raw);
        store.state.discardedProposals[key] = id;
        store.changed();
        for (const entry of channels) if (entry.key === key) {
          entry.proposal = null;
          emit(entry);
        }
        return { ok: true, message: deps.onAccepted ? "Wrote the agent's version to the spec and added a changelog entry. Not committed." : "Wrote the agent's version to the spec. Not committed." };
      }
      return result;
    },
    discard(key, id) {
      store.state.discardedProposals[key] = id;
      store.changed();
      for (const channel of channels) if (channel.key === key && channel.proposal?.id === id) {
        channel.proposal = null;
        emit(channel);
      }
      return { ok: true, message: "Discarded. The spec is unchanged." };
    },
    agentsChanged() {
      if (agentsTimer || channels.size === 0) return;
      agentsTimer = setTimeout(() => {
        agentsTimer = null;
        repushAll();
      }, 500);
    },
    stop() {
      if (agentsTimer) clearTimeout(agentsTimer);
      for (const channel of channels) {
        channel.release?.();
        if (channel.timer) clearTimeout(channel.timer);
      }
      channels.clear();
    },
  };

  function repushAll() {
      for (const channel of channels) {
        const agentId = agentFor(channel.key, channel.who);
        if (agentId !== channel.agentId) {
          channel.agentId = agentId;
          follow(channel);
        } else emit(channel);
      }
  }
}
