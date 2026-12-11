/**
 * Pure helpers for the spec chat: what Fix and Answer put in the box, how agent text splits into
 * blocks and inline runs (bold, code, spec ids), and which lines of a diff to show in the chat.
 * Unit tested in test/chat-model.test.ts.
 */
import type { DiffLine } from "../shared/specs";
import type { SettleItem } from "./spec-linked-model";

/** The text Fix or Answer puts in the box. It is never sent for you. */
export function settleDraft(specId: string, item: SettleItem): string {
  const where = item.ref ? `${specId} ${item.ref}` : specId;
  if (item.kind === "decide") {
    if (!item.ref) return `${specId} open questions: `;
    return `${where} (${item.label}): I decide `;
  }
  return `${where}: ${item.label}. Fix it in the spec.`;
}

/** Spec ids the chat draws as chips: US-01, FR-02, UI-03, AC-04, O-2, Q1. */
export const ID_PATTERN = /\b(?:US|FR|UI|AC)-\d{1,3}\b|\bO-?\d{1,2}\b/g;

export type Run = { kind: "text" | "bold" | "code" | "id"; text: string };

/** Splits one line into plain text, **bold**, `code` and spec ids. */
export function inlineRuns(line: string): Run[] {
  const out: Run[] = [];
  const pattern = /\*\*([^*]+)\*\*|`([^`]+)`/g;
  let at = 0;
  const pushText = (text: string) => {
    let last = 0;
    for (const match of text.matchAll(ID_PATTERN)) {
      if (match.index! > last) out.push({ kind: "text", text: text.slice(last, match.index) });
      out.push({ kind: "id", text: match[0] });
      last = match.index! + match[0].length;
    }
    if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  };
  for (const match of line.matchAll(pattern)) {
    if (match.index! > at) pushText(line.slice(at, match.index));
    if (match[1] !== undefined) out.push({ kind: "bold", text: match[1] });
    else {
      const code = match[2] ?? "";
      ID_PATTERN.lastIndex = 0;
      out.push({ kind: new RegExp(`^(?:${ID_PATTERN.source})$`).test(code) ? "id" : "code", text: code });
    }
    at = match.index! + match[0].length;
  }
  if (at < line.length) pushText(line.slice(at));
  return out;
}

export type Block =
  | { kind: "para"; text: string }
  | { kind: "bullet"; text: string; depth: number }
  | { kind: "heading"; text: string }
  | { kind: "code"; text: string; lang: string };

/** Agent Markdown as blocks. A ```spec block (an older agent's whole new file) becomes one line. */
export function chatBlocks(text: string): Block[] {
  const out: Block[] = [];
  const lines = text.split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    const fence = /^(`{3,}|~{3,})\s*(\S*)/.exec(line);
    if (fence) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? "").startsWith(fence[1]!)) body.push(lines[i++] ?? "");
      i += 1;
      const lang = fence[2] ?? "";
      if (lang === "spec") out.push({ kind: "para", text: "_The whole new spec, shown as the change below._" });
      else out.push({ kind: "code", text: body.join("\n"), lang });
      continue;
    }
    if (line.trim() === "") {
      i += 1;
      continue;
    }
    const heading = /^#{1,6}\s+(.+)$/.exec(line);
    const bullet = /^(\s*)(?:[-*+]|\d+[.)])\s+(.+)$/.exec(line);
    if (heading) out.push({ kind: "heading", text: heading[1]! });
    else if (bullet) out.push({ kind: "bullet", text: bullet[2]!, depth: Math.min(3, Math.floor(bullet[1]!.length / 2)) });
    else {
      let para = line.trim();
      while (i + 1 < lines.length && (lines[i + 1] ?? "").trim() !== "" && !/^\s*(?:[-*+]|\d+[.)])\s|^#{1,6}\s|^(`{3,}|~{3,})/.test(lines[i + 1] ?? "")) para += ` ${(lines[++i] ?? "").trim()}`;
      out.push({ kind: "para", text: para });
    }
    i += 1;
  }
  return out;
}

/** The changed lines of a diff, at most `max`, so a small change reads right in the chat. */
export function changedLines(diff: readonly DiffLine[], max = 8): { lines: DiffLine[]; more: number } {
  const changed = diff.filter((line) => line.kind !== "same" && line.text.trim() !== "");
  return { lines: changed.slice(0, max), more: Math.max(0, changed.length - max) };
}

/** What goes out when you press Send: your words, with the part you attached named first. */
export function withContext(text: string, specId: string, ref: string | null): string {
  if (!ref || text.includes(ref)) return text;
  return `${specId} ${ref}: ${text}`;
}

/** The page section that holds a spec id: US-01 is a story, AC-04 an acceptance row. */
export function sectionForId(id: string): "stories" | "requirements" | "acceptance" | "ui" | "questions" {
  const prefix = id.toUpperCase().replace(/-?\d+$/, "");
  if (prefix === "US") return "stories";
  if (prefix === "FR") return "requirements";
  if (prefix === "UI") return "ui";
  if (prefix === "AC") return "acceptance";
  return "questions";
}

/** A diff line as words: a table row's cells joined with " · ", Markdown marks dropped. */
export function readableLine(text: string): string {
  const line = text.trim();
  if (/^\|.*\|$/.test(line)) return line.slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.trim()).filter(Boolean).join(" · ");
  return line.replace(/^#{1,6}\s+/, "").replace(/\*\*([^*]+)\*\*/g, "$1");
}
