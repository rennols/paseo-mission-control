/**
 * What Mission Control says to a spec agent, and how it reads the agent's timeline back into chat
 * messages. Pure text rules, unit tested in test/spec-workflow.test.ts.
 */
import type { ChatMessage, ReviewComment, SpecAsk, SpecEntry } from "../../shared/specs";

/** Between the rules and your first message, so the chat shows only your words. */
export const PREAMBLE_END = "\n\n---\n\n";

export function specPreamble(spec: Pick<SpecEntry, "id" | "title" | "path">, projectName: string, absolutePath: string): string {
  return [
    `You are the spec agent for ${spec.id} "${spec.title}" in ${projectName}. The file is ${absolutePath}.`,
    "You help the user shape this spec. Read the file before you answer.",
    "Rules:",
    "- Don't create, edit or delete any file, and don't run commands that change anything. Reading is fine.",
    "- When the user asks for a change to the spec, reply with one or two lines on what you changed, then the whole new file in one fenced block that starts with ```spec and ends with ```. Mission Control shows it as a diff and the user accepts or rejects it.",
    "- Write user stories as \"As a …, I want …, so that …\". Give each story an acceptance line that can be checked.",
    "- Keep open questions as list items under \"## Open questions\", each with sub-items \"Recommended: <answer> — <why>\" and \"Option: <other answer>\".",
    "- Keep the front matter as it is unless asked.",
  ].join("\n");
}

/** The first message: the rules, then what you typed. */
export function firstMessage(preamble: string, text: string): string {
  return `${preamble}${PREAMBLE_END}${text}`;
}

export const ASK_PROMPTS: Record<SpecAsk, string> = {
  split: "Split the user stories into smaller ones, each small enough for one agent turn. Keep the goal. Give every new story its own acceptance line. Reply with the whole new file in a ```spec block.",
  testable: "Rewrite the acceptance criteria so each line can be checked by a test or a command: name the number, the limit or the visible result. Don't change the stories. Reply with the whole new file in a ```spec block.",
  gaps: "Read the spec for gaps and conflicts: stories that don't serve the goal, stories with no acceptance line, acceptance lines no story needs, contradictions, and anything another spec in this folder already covers. List what you found, then reply with the whole new file in a ```spec block with the fixes, and add anything you can't decide to Open questions.",
  recommend: "For each item under Open questions, add a sub-item \"Recommended: <answer> — <why>\" with your best answer, and \"Option: <answer>\" for the other answers worth considering. Don't answer them in the text. Reply with the whole new file in a ```spec block.",
};

const KIND_LABEL: Record<ReviewComment["kind"], string> = { change: "Change request", question: "Question", note: "Note" };

export function targetLabel(target: string): string {
  if (target === "goal") return "Goal";
  const story = /^story:(\d+)$/.exec(target);
  if (story) return `Story ${Number(story[1]) + 1}`;
  const accept = /^accept:(\d+)$/.exec(target);
  if (accept) return `Acceptance ${Number(accept[1]) + 1}`;
  return target;
}

/** Your review comments as one message. */
export function commentsMessage(comments: readonly ReviewComment[]): string {
  const lines = comments.map((comment) => `- ${KIND_LABEL[comment.kind]} on ${targetLabel(comment.target)} ("${comment.quote.slice(0, 200)}"): ${comment.text}`);
  return [
    "I reviewed the spec. My comments:",
    ...lines,
    "",
    "Answer the questions in a line each. For the change requests, reply with the whole new file in a ```spec block. Add anything we still need to decide to Open questions.",
  ].join("\n");
}

interface Entry {
  item: unknown;
  timestamp?: string;
  turnId?: string | null;
}

/** User and agent messages from timeline entries, oldest first. Agent text chunks are joined. */
export function foldTimeline(entries: readonly Entry[], now: number): ChatMessage[] {
  const out: ChatMessage[] = [];
  let open: ChatMessage | null = null;
  let n = 0;
  for (const entry of entries) {
    const item = entry.item as { type?: string; text?: unknown; messageId?: unknown };
    const parsed = entry.timestamp ? Date.parse(entry.timestamp) : Number.NaN;
    const at = Number.isFinite(parsed) ? parsed : now;
    if (item.type === "user_message" && typeof item.text === "string") {
      open = null;
      const text = item.text.includes(PREAMBLE_END) ? item.text.slice(item.text.indexOf(PREAMBLE_END) + PREAMBLE_END.length) : item.text;
      out.push({ id: `u${n++}-${at}`, role: "user", text, at });
    } else if (item.type === "assistant_message" && typeof item.text === "string") {
      const id = typeof item.messageId === "string" ? item.messageId : null;
      if (open && (id === null || open.id === id)) open.text += item.text;
      else {
        open = { id: id ?? `a${n++}-${at}`, role: "agent", text: item.text, at };
        out.push(open);
      }
    } else if (item.type === "tool_call" || item.type === "reasoning") {
      open = null;
    }
  }
  return out.filter((message) => message.text.trim() !== "").map((message) => ({ ...message, text: message.text.trim() }));
}
