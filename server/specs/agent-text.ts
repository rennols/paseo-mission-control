/**
 * What Mission Control says to a spec agent, and how it reads the agent's timeline back into chat
 * messages. Pure text rules, unit tested in test/spec-workflow.test.ts.
 */
import { targetLabel, type ChatMessage, type ReviewComment, type SpecAsk, type SpecEntry } from "../../shared/specs";

/** Between the rules and your first message, so the chat shows only your words. */
export const PREAMBLE_END = "\n\n---\n\n";

type PreambleSpec = Pick<SpecEntry, "id" | "title" | "path"> & Partial<Pick<SpecEntry, "template">>;

/** Ren's template (front matter, US/FR/UI/AC ids, Open questions and dependencies table). */
const TEMPLATE_RULES = [
  "- The spec follows the project's template. Keep its sections, its tables and every existing id (US-NN, FR-NN, UI-NN, AC-NN, ON). New rows take the next free id.",
  "- User stories are rows of the US table: | ID | As a | I want | So that |. Every FR says which stories it serves on a \"Serves: US-01.\" line, who may do it and what happens on failure.",
  "- Every FR has at least one AC row whose Covers names it, and every AC row says how it is proven.",
  "- Open questions and dependencies are rows of their table with Status open. Put your recommendation in the Resolution cell as \"Recommended: <answer> — <why>. Option: <other answer>.\" and leave Status open: only the owner resolves a row.",
  "- Never change status, approved_by, design_approved or any other front matter. Only the owner approves a spec.",
  "- Keep the HTML comments; they are the template's guidance.",
];

const LIST_RULES = [
  "- Write user stories as \"As a …, I want …, so that …\". Give each story an acceptance line that can be checked.",
  "- Keep open questions as list items under \"## Open questions\", each with sub-items \"Recommended: <answer> — <why>\" and \"Option: <other answer>\".",
  "- Keep the front matter as it is unless asked.",
];

export function specPreamble(spec: PreambleSpec, projectName: string, absolutePath: string): string {
  return [
    `You are the spec agent for ${spec.id} "${spec.title}" in ${projectName}. The file is ${absolutePath}.`,
    "You help the user shape this spec. Read the file before you answer.",
    "Rules:",
    "- Don't create, edit or delete any file, and don't run commands that change anything. Reading is fine.",
    "- When the user asks for a change to the spec, reply with one or two lines on what you changed, then the whole new file in one fenced block that starts with ```spec and ends with ```. Mission Control shows it as a diff and the user accepts or rejects it.",
    `- Put a changelog block before the spec block: a fenced block that starts with \`\`\`changelog, whose first line is a one-line summary, then "- **Affected:** <ids, spec-qualified: ${spec.id} FR-02, ${spec.id} AC-04; contract sections>", "- **Before → after:** <previous behavior> → <new behavior>" and "- **Why:** <one or two sentences>". Mission Control adds the date and who decided to docs/CHANGELOG.md when the user accepts.`,
    ...(spec.template ? TEMPLATE_RULES : LIST_RULES),
  ].join("\n");
}

/** The first message: the rules, then what you typed. */
export function firstMessage(preamble: string, text: string): string {
  return `${preamble}${PREAMBLE_END}${text}`;
}

const CONTRACT_ASK =
  "The contract named by `contract:` in the front matter changed. Read it and the spec, list where they differ (calls, fields, limits, errors), then update the spec's requirements, data and acceptance to match the contract. Don't edit the contract. Keep existing ids. Reply with the whole new file in a ```spec block.";

const ASK_LIST: Record<SpecAsk, string> = {
  split: "Split the user stories into smaller ones, each small enough for one agent turn. Keep the goal. Give every new story its own acceptance line. Reply with the whole new file in a ```spec block.",
  testable: "Rewrite the acceptance criteria so each line can be checked by a test or a command: name the number, the limit or the visible result. Don't change the stories. Reply with the whole new file in a ```spec block.",
  gaps: "Read the spec for gaps and conflicts: stories that don't serve the goal, stories with no acceptance line, acceptance lines no story needs, contradictions, and anything another spec in this folder already covers. List what you found, then reply with the whole new file in a ```spec block with the fixes, and add anything you can't decide to Open questions.",
  recommend: "For each item under Open questions, add a sub-item \"Recommended: <answer> — <why>\" with your best answer, and \"Option: <answer>\" for the other answers worth considering. Don't answer them in the text. Reply with the whole new file in a ```spec block.",
  contract: CONTRACT_ASK,
};

const ASK_TEMPLATE: Record<SpecAsk, string> = {
  split: "Split user stories that are too big for one agent turn into smaller US rows with new ids, and update the Serves lines of the FRs and the Covers of the AC rows to match. Keep existing ids. Reply with the whole new file in a ```spec block.",
  testable: "Rewrite the AC rows so each criterion can be checked by a test or a command (name the number, the limit or the visible result), fill every \"How it is proven\" cell, and add an AC row for any FR no row covers. Keep existing ids. Reply with the whole new file in a ```spec block.",
  gaps: "Read the spec for gaps: stories no FR serves, FRs no AC covers, FRs that don't say who may do it or what happens on failure, UI blocks missing loading, empty, error or no-permission states, contradictions, and anything another spec in this folder already covers. List what you found, then reply with the whole new file in a ```spec block with the fixes. Add what you can't decide as open rows of Open questions and dependencies.",
  recommend: "For each open row of Open questions and dependencies, write your best answer in its Resolution cell as \"Recommended: <answer> — <why>. Option: <other answer>.\" Leave Status open: the owner resolves rows. Reply with the whole new file in a ```spec block.",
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
    `Answer the questions in a line each. For the change requests, reply with the whole new file in a \`\`\`spec block. ${spec?.template ? "Add anything we still need to decide as an open row of Open questions and dependencies." : "Add anything we still need to decide to Open questions."}`,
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
