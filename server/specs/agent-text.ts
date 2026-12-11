/**
 * What Mission Control says to a spec agent, and how it reads the agent's timeline back into chat
 * messages. Pure text rules, unit tested in test/spec-workflow.test.ts.
 */
import { targetLabel, type ChatMessage, type ReviewComment, type SpecAsk, type SpecEntry } from "../../shared/specs";

/** Between the spec context and your first message, so the chat shows only your words. */
export const PREAMBLE_END = "\n\n---\n\n";

/**
 * What the first message says before your words: only which spec file this is. The project's own
 * CLAUDE.md, skills and plugins say how to work on it, so Mission Control adds no rules.
 */
export function specContext(spec: Pick<SpecEntry, "id" | "title" | "path"> & { meta?: { specId: string | null } }, absolutePath: string): string {
  return `${spec.meta?.specId ?? spec.id} "${spec.title}": ${absolutePath}`;
}

/** The first message: which spec, then what you typed. */
export function firstMessage(preamble: string, text: string): string {
  return `${preamble}${PREAMBLE_END}${text}`;
}

const CONTRACT_ASK =
  "The contract named by `contract:` in the front matter changed. Read it and the spec, list where they differ (calls, fields, limits, errors), then update the spec's requirements, data and acceptance to match the contract. Don't edit the contract. Keep existing ids.";

const ASK_LIST: Record<SpecAsk, string> = {
  split: "Split the user stories into smaller ones, each small enough for one agent turn. Keep the goal. Give every new story its own acceptance line.",
  testable: "Rewrite the acceptance criteria so each line can be checked by a test or a command: name the number, the limit or the visible result. Don't change the stories.",
  gaps: "Read the spec for gaps and conflicts: stories that don't serve the goal, stories with no acceptance line, acceptance lines no story needs, contradictions, and anything another spec in this folder already covers. List what you found, then fix them in the spec, and add anything you can't decide to Open questions.",
  recommend: "For each item under Open questions, add a sub-item \"Recommended: <answer> — <why>\" with your best answer, and \"Option: <answer>\" for the other answers worth considering. Don't answer them in the text.",
  contract: CONTRACT_ASK,
};

const ASK_TEMPLATE: Record<SpecAsk, string> = {
  split: "Split user stories that are too big for one agent turn into smaller US rows with new ids, and update the Serves lines of the FRs and the Covers of the AC rows to match. Keep existing ids.",
  testable: "Rewrite the AC rows so each criterion can be checked by a test or a command (name the number, the limit or the visible result), fill every \"How it is proven\" cell, and add an AC row for any FR no row covers. Keep existing ids.",
  gaps: "Read the spec for gaps: stories no FR serves, FRs no AC covers, FRs that don't say who may do it or what happens on failure, UI blocks missing loading, empty, error or no-permission states, contradictions, and anything another spec in this folder already covers. List what you found, then fix them in the spec. Add what you can't decide as open rows of Open questions and dependencies.",
  recommend: "For each open row of Open questions and dependencies, write your best answer in its Resolution cell as \"Recommended: <answer> — <why>. Option: <other answer>.\" Leave Status open: the owner resolves rows.",
  contract: CONTRACT_ASK,
};

/** What each quick ask says, for the template or for a free-form spec. */
export function askPrompt(ask: SpecAsk, template: boolean): string {
  return (template ? ASK_TEMPLATE : ASK_LIST)[ask];
}

/** Kept for callers that don't know the spec's shape. */
export const ASK_PROMPTS = ASK_LIST;

const KIND_LABEL: Record<ReviewComment["kind"], string> = { change: "Change request", question: "Question", note: "Note" };

/** Your review comments as one message. */
export function commentsMessage(comments: readonly ReviewComment[], spec?: Parameters<typeof targetLabel>[1]): string {
  const lines = comments.map((comment) => `- ${KIND_LABEL[comment.kind]} on ${targetLabel(comment.target, spec)} ("${comment.quote.slice(0, 200)}"): ${comment.text}`);
  return [
    "I reviewed the spec. My comments:",
    ...lines,
    "",
    `Answer the questions in a line each. Make the change requests in the spec. ${spec?.template ? "Add anything we still need to decide as an open row of Open questions and dependencies." : "Add anything we still need to decide to Open questions."}`,
  ].join("\n");
}

interface Entry {
  item: unknown;
  timestamp?: string;
  turnId?: string | null;
}

/** What one tool call did, for the folded tool line: a verb and the thing it touched. */
export function toolAction(item: Record<string, unknown>): { verb: "read" | "edit" | "run" | "search" | "fetch" | "other"; what: string } {
  const detail = (item.detail ?? {}) as Record<string, unknown>;
  const base = (value: unknown) => (typeof value === "string" ? value.split(/[\\/]/).pop() ?? value : "");
  switch (detail.type) {
    case "read":
      return { verb: "read", what: base(detail.filePath) };
    case "edit":
    case "write":
      return { verb: "edit", what: base(detail.filePath) };
    case "shell":
      return { verb: "run", what: typeof detail.command === "string" ? detail.command.split("\n")[0]!.slice(0, 80) : "" };
    case "search":
      return { verb: "search", what: typeof detail.query === "string" ? detail.query.slice(0, 60) : "" };
    case "fetch":
      return { verb: "fetch", what: typeof detail.url === "string" ? detail.url.slice(0, 80) : "" };
    default:
      return { verb: "other", what: typeof item.name === "string" ? item.name : "" };
  }
}

const VERB_TEXT: Record<ReturnType<typeof toolAction>["verb"], [string, string]> = {
  read: ["Read 1 file", "Read {n} files"],
  edit: ["Edited 1 file", "Edited {n} files"],
  run: ["Ran 1 command", "Ran {n} commands"],
  search: ["Searched once", "Searched {n} times"],
  fetch: ["Fetched 1 page", "Fetched {n} pages"],
  other: ["Used 1 tool", "Used {n} tools"],
};

/** "Read 3 files · Edited 1 file", in the order the kinds first appeared. */
export function toolSummary(actions: readonly ReturnType<typeof toolAction>[]): { text: string; items: string[] } {
  const counts = new Map<ReturnType<typeof toolAction>["verb"], number>();
  for (const action of actions) counts.set(action.verb, (counts.get(action.verb) ?? 0) + 1);
  const text = [...counts].map(([verb, n]) => (n === 1 ? VERB_TEXT[verb][0] : VERB_TEXT[verb][1].replace("{n}", String(n)))).join(" · ");
  const items = [...new Set(actions.map((action) => action.what).filter(Boolean))].slice(0, 12);
  return { text, items };
}

/**
 * User and agent messages from timeline entries, oldest first. Agent text chunks are joined. The
 * tool calls between two messages fold into one "tool" line.
 */
export function foldTimeline(entries: readonly Entry[], now: number): ChatMessage[] {
  const out: ChatMessage[] = [];
  let open: ChatMessage | null = null;
  let tools: { at: number; actions: ReturnType<typeof toolAction>[] } | null = null;
  const toolIds = new Map<string, number>();
  let n = 0;
  const flushTools = () => {
    if (tools && tools.actions.length > 0) {
      const { text, items } = toolSummary(tools.actions);
      out.push({ id: `t${n++}-${tools.at}`, role: "tool", text, at: tools.at, items });
    }
    tools = null;
    toolIds.clear();
  };
  for (const entry of entries) {
    const item = entry.item as { type?: string; text?: unknown; messageId?: unknown };
    const parsed = entry.timestamp ? Date.parse(entry.timestamp) : Number.NaN;
    const at = Number.isFinite(parsed) ? parsed : now;
    if (item.type === "user_message" && typeof item.text === "string") {
      flushTools();
      open = null;
      const text = item.text.includes(PREAMBLE_END) ? item.text.slice(item.text.indexOf(PREAMBLE_END) + PREAMBLE_END.length) : item.text;
      out.push({ id: `u${n++}-${at}`, role: "user", text, at, items: [] });
    } else if (item.type === "assistant_message" && typeof item.text === "string") {
      if (!item.text.trim()) continue;
      flushTools();
      const id = typeof item.messageId === "string" ? item.messageId : null;
      if (open && (id === null || open.id === id)) open.text += item.text;
      else {
        open = { id: id ?? `a${n++}-${at}`, role: "agent", text: item.text, at, items: [] };
        out.push(open);
      }
    } else if (item.type === "tool_call") {
      open = null;
      tools ??= { at, actions: [] };
      // Each call appears once per status change; keep its last state.
      const call = item as unknown as Record<string, unknown>;
      const id = typeof call.callId === "string" ? call.callId : null;
      const action = toolAction(call);
      const slot = id ? toolIds.get(id) : undefined;
      if (slot !== undefined) tools.actions[slot] = action;
      else {
        if (id) toolIds.set(id, tools.actions.length);
        tools.actions.push(action);
      }
    } else if (item.type === "reasoning") {
      open = null;
    }
  }
  flushTools();
  return out.filter((message) => message.text.trim() !== "").map((message) => ({ ...message, text: message.text.trim() }));
}
