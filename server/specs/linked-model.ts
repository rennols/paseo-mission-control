/**
 * Pure rules for what a spec links to: the project's known gaps (docs/KNOWN-GAPS.md) and changelog
 * (docs/CHANGELOG.md) in the owner's formats, the calls a contract file defines, and which design
 * file draws which UI block. Unit tested in test/spec-linked.test.ts.
 *
 * Known gap:
 *   ### SPEC-1205 AC-03: Chips at 360 px
 *   - **Spec says:** long names truncate (Acceptance criteria, AC-03)
 *   - **Code does:** names wrap (`client/card.tsx:88`)
 *   - **Found by:** reviewer, 2026-12-09
 *   - **Decision:** fix later | owner to decide | accepted by owner 2026-12-09
 *
 * Changelog entry:
 *   ## 2026-12-02 — SPEC-1205, SPEC-1207: Label name up to 60 characters
 *   - **Affected:** SPEC-1205 FR-02, SPEC-1207 FR-01; contract Label.name
 *   - **Before → after:** up to 40 characters → up to 60
 *   - **Why:** Real board names ran past 40.
 *   - **Decided by:** Ren
 */
import type { ContractOp, DesignFrame, GapDecision, SpecChange, SpecEntry, SpecGap } from "../../shared/specs";

const SPEC_ID = /\bSPEC-[A-Z0-9]+(?:-[A-Z0-9]+)?\b/gi;
const ITEM_ID = /\b(?:US|FR|AC|UI|NFR)-\d+\b/i;
const BULLET = /^\s*[-*+]\s+(?:\*\*|__)(.+?)(?:\*\*|__)\s*:?\s*(.*)$/;
const FENCE = /^\s*(`{3,}|~{3,})/;

function clean(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Lines outside fenced code blocks, with their index. */
function visibleLines(text: string): { line: string; at: number }[] {
  const out: { line: string; at: number }[] = [];
  let fence: string | null = null;
  text.split(/\r?\n/).forEach((line, at) => {
    const open = FENCE.exec(line);
    if (open) {
      const mark = (open[1] ?? "").slice(0, 3);
      if (fence === null) fence = mark;
      else if (fence === mark) fence = null;
      return;
    }
    if (fence === null) out.push({ line, at });
  });
  return out;
}

/** "Spec says:" → "spec says". */
function label(raw: string): string {
  return raw.replace(/[:*_]+$/g, "").trim().toLowerCase();
}

function specIds(text: string): string[] {
  return [...new Set((text.match(SPEC_ID) ?? []).map((id) => id.toUpperCase()))];
}

export function readDecision(text: string | null): GapDecision | null {
  const value = (text ?? "").toLowerCase().replace(/[`*_]/g, "").trim();
  if (value.startsWith("fix later")) return "later";
  if (value.startsWith("owner to decide")) return "owner";
  if (value.startsWith("accepted")) return "accepted";
  return null;
}

/** Every `###` gap in KNOWN-GAPS.md, in file order. */
export function parseGaps(text: string): SpecGap[] {
  const gaps: SpecGap[] = [];
  let open: SpecGap | null = null;
  for (const { line, at } of visibleLines(text)) {
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      open = null;
      if ((heading[1] ?? "").length !== 3) continue;
      const raw = clean(heading[2] ?? "");
      const colon = raw.indexOf(":");
      const head = colon >= 0 ? raw.slice(0, colon) : raw;
      const specs = specIds(head);
      if (specs.length === 0) continue;
      const ref = ITEM_ID.exec(head)?.[0]?.toUpperCase() ?? null;
      open = { at, heading: raw, specs, ref, title: colon >= 0 ? clean(raw.slice(colon + 1)) : clean(head.replace(SPEC_ID, "").replace(ITEM_ID, "")), says: null, does: null, file: null, line: null, foundBy: null, decision: null, decisionText: null };
      gaps.push(open);
      continue;
    }
    if (!open) continue;
    const bullet = BULLET.exec(line);
    if (!bullet) continue;
    const key = label(bullet[1] ?? "");
    const value = clean(bullet[2] ?? "");
    if (key === "spec says") open.says = value || null;
    else if (key === "code does") {
      const where = /`([^`]+?):(\d+)(?:[-–]\d+)?`/.exec(value);
      if (where) {
        open.file = where[1] ?? null;
        open.line = Number(where[2]);
      } else {
        const bare = /`([^`\s]+\.[A-Za-z0-9]+)`/.exec(value);
        if (bare) open.file = bare[1] ?? null;
      }
      open.does = clean(value.replace(/\(?\s*`[^`]+`\s*\)?\s*$/, "")) || value || null;
    } else if (key === "found by") open.foundBy = value || null;
    else if (key === "decision") {
      open.decisionText = value || null;
      open.decision = readDecision(value);
    }
  }
  return gaps;
}

export function decisionText(decision: GapDecision, date: string): string {
  if (decision === "later") return "fix later";
  if (decision === "owner") return "owner to decide";
  return `accepted by owner ${date}`;
}

/**
 * Sets the Decision line of the gap whose heading is at `at` and still reads `heading`. Adds the
 * line after the gap's last bullet when it has none. Null when the gap moved or is gone.
 */
export function setGapDecision(text: string, at: number, heading: string, decision: GapDecision, date: string): string | null {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const found = /^###\s+(.+?)\s*#*\s*$/.exec(lines[at] ?? "");
  if (!found || clean(found[1] ?? "") !== clean(heading)) return null;
  const value = decisionText(decision, date);
  let last = at;
  for (let i = at + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^#{1,3}\s/.test(line)) break;
    const bullet = BULLET.exec(line);
    if (!bullet) continue;
    last = i;
    if (label(bullet[1] ?? "") === "decision") {
      const prefix = /^(\s*[-*+]\s+(?:\*\*|__).+?(?:\*\*|__)\s*:?\s*)/.exec(line)?.[1] ?? "- **Decision:** ";
      lines[i] = `${prefix}${value}`;
      return lines.join(eol);
    }
  }
  lines.splice(last + 1, 0, `- **Decision:** ${value}`);
  return lines.join(eol);
}

/** Every `##` entry in CHANGELOG.md, in file order. */
export function parseChangelog(text: string): SpecChange[] {
  const out: SpecChange[] = [];
  let open: SpecChange | null = null;
  for (const { line } of visibleLines(text)) {
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      open = null;
      if ((heading[1] ?? "").length !== 2) continue;
      const raw = clean(heading[2] ?? "");
      const match = /^(\d{4}-\d{2}-\d{2})\s*(?:[—–-]+|:)?\s*(.*)$/.exec(raw);
      if (!match) continue;
      const rest = match[2] ?? "";
      const colon = rest.indexOf(":");
      const head = colon >= 0 ? rest.slice(0, colon) : "";
      const specs = specIds(head);
      open = { date: match[1] ?? "", specs, summary: clean(specs.length > 0 ? rest.slice(colon + 1) : rest), affected: [], before: null, after: null, why: null, decidedBy: null };
      out.push(open);
      continue;
    }
    if (!open) continue;
    const bullet = BULLET.exec(line);
    if (!bullet) continue;
    const key = label(bullet[1] ?? "");
    const value = clean(bullet[2] ?? "");
    if (key === "affected") open.affected = value.split(/\s*[,;]\s*/).filter(Boolean);
    else if (key.startsWith("before")) {
      const split = /\s+(?:→|->|=>)\s+/.exec(value);
      if (split) {
        open.before = value.slice(0, split.index).trim() || null;
        open.after = value.slice(split.index + split[0].length).trim() || null;
      } else open.after = value || null;
    } else if (key === "why") open.why = value || null;
    else if (key === "decided by") open.decidedBy = value || null;
  }
  return out;
}

/** Entries about a spec: its id is named in the heading. */
export function forSpec<T extends { specs: string[] }>(items: readonly T[], ids: readonly string[]): T[] {
  const wanted = new Set(ids.map((id) => id.toUpperCase()));
  return items.filter((item) => item.specs.some((id) => wanted.has(id)));
}

/** The spec ids a spec answers to: `id:` in the front matter, and the file's own id. */
export function specNames(spec: Pick<SpecEntry, "id" | "meta">): string[] {
  return [...new Set([spec.meta.specId, spec.id].filter((id): id is string => Boolean(id)).map((id) => id.toUpperCase()))];
}

export interface ChangeInput {
  date: string;
  specs: string[];
  summary: string;
  affected: string[];
  before: string;
  after: string;
  why: string;
  decidedBy: string;
}

function oneLine(text: string): string {
  return clean(text).replace(/^#+\s*/, "");
}

export function formatChange(entry: ChangeInput): string {
  return [
    `## ${entry.date} — ${entry.specs.join(", ")}: ${oneLine(entry.summary)}`,
    "",
    `- **Affected:** ${entry.affected.length > 0 ? entry.affected.map(oneLine).join(", ") : "see the spec"}`,
    `- **Before → after:** ${oneLine(entry.before) || "—"} → ${oneLine(entry.after) || "—"}`,
    `- **Why:** ${oneLine(entry.why)}`,
    `- **Decided by:** ${oneLine(entry.decidedBy)}`,
  ].join("\n");
}

/** Puts the entry above the newest one, so the file reads newest first. Starts the file when empty. */
export function addChange(text: string, block: string): string {
  if (text.trim() === "") return `# Changelog\n\n${block}\n`;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const first = visibleLines(text).find(({ line }) => /^##\s+\d{4}-\d{2}-\d{2}/.test(line));
  const body = block.split("\n");
  if (!first) {
    while (lines.length > 0 && (lines[lines.length - 1] ?? "").trim() === "") lines.pop();
    return [...lines, "", ...body, ""].join(eol);
  }
  lines.splice(first.at, 0, ...body, "");
  return lines.join(eol);
}

/**
 * The spec agent's own entry: a ```changelog block in its message, in the owner's format without
 * the date and Decided by (Mission Control adds those). Null when the agent didn't write one.
 */
export function readAgentChange(note: string): { summary: string; affected: string[]; before: string; after: string; why: string } | null {
  const fence = /(^|\n)(`{3,}|~{3,})changelog[^\n]*\n([\s\S]*?)\n\2[ \t]*(?=\n|$)/.exec(note);
  if (!fence) return null;
  const parsed = parseChangelog(`## 2000-01-01 — SPEC-X: ${summaryLine(fence[3] ?? "")}\n${fence[3] ?? ""}`)[0];
  if (!parsed || !parsed.summary) return null;
  return { summary: parsed.summary, affected: parsed.affected, before: parsed.before ?? "", after: parsed.after ?? "", why: parsed.why ?? "" };
}

function summaryLine(block: string): string {
  for (const line of block.split("\n")) {
    const match = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?summary(?:\*\*|__)?\s*:?\s*(?:\*\*|__)?\s*(.+)$/i.exec(line);
    if (match) return clean(match[1] ?? "");
  }
  const first = block.split("\n").map((line) => line.trim()).find((line) => line && !BULLET.test(line));
  return clean((first ?? "").replace(/^#+\s*/, ""));
}

/** The note without its ```changelog block, for the proposal's text. */
export function withoutChangeBlock(note: string): string {
  return note.replace(/(^|\n)(`{3,}|~{3,})changelog[^\n]*\n[\s\S]*?\n\2[ \t]*(?=\n|$)/, "").replace(/\n{3,}/g, "\n\n").trim();
}

// ---------------------------------------------------------------------------------------------
// Contracts
// ---------------------------------------------------------------------------------------------

const METHODS = ["get", "post", "put", "patch", "delete", "head", "options"];
const INLINE_OP = /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/[^\s`|)"'<>]*)/g;

type Section = { title: string; line: number; depth: number; tag: "new" | "changed" | null };
export interface ParsedContract {
  ops: ContractOp[];
  sections: Section[];
}

/** This spec's US, FR, AC and UI ids in `text`; ids another spec owns ("SPEC-2001 FR-04") are left out. */
function idsIn(text: string): string[] {
  const own = text.replace(/\bSPEC-\d+(?:\s+(?:US|FR|AC|UI)-\d+)?(?:\s*,\s*(?:US|FR|AC|UI)-\d+)*/gi, " ");
  return [...new Set((own.match(/\b(?:US|FR|AC|UI)-\d+\b/gi) ?? []).map((id) => id.toUpperCase()))];
}

function openApiFromObject(doc: unknown): ParsedContract | null {
  if (!doc || typeof doc !== "object") return null;
  const paths = (doc as { paths?: unknown }).paths;
  if (!paths || typeof paths !== "object") return null;
  const ops: ContractOp[] = [];
  for (const [route, item] of Object.entries(paths as Record<string, unknown>)) {
    if (!item || typeof item !== "object") continue;
    for (const [method, op] of Object.entries(item as Record<string, unknown>)) {
      if (!METHODS.includes(method.toLowerCase())) continue;
      const fields = (op ?? {}) as { summary?: unknown; operationId?: unknown };
      const summary = typeof fields.summary === "string" ? fields.summary : typeof fields.operationId === "string" ? fields.operationId : null;
      ops.push({ method: method.toUpperCase(), path: route, summary, line: 1, uses: idsIn(JSON.stringify(op ?? {})), change: null, detail: null });
    }
  }
  const schemas = (doc as { components?: { schemas?: unknown } }).components?.schemas;
  const sections = schemas && typeof schemas === "object" ? Object.keys(schemas).map((title) => ({ title, line: 1, depth: 2, tag: null })) : [];
  return { ops, sections };
}

function indentOf(line: string): number {
  return /^ */.exec(line)?.[0].length ?? 0;
}

function yamlKey(line: string): string | null {
  const match = /^\s*(?:"([^"]+)"|'([^']+)'|([^\s:#][^:#]*?))\s*:(?:\s|$)/.exec(line);
  return match ? (match[1] ?? match[2] ?? match[3] ?? "").trim() : null;
}

/** OpenAPI in YAML, read by indentation: `paths:` → `/route:` → `get:` → `summary:`. */
function openApiYaml(text: string): ParsedContract | null {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^paths\s*:\s*$/.test(line));
  if (start < 0) return null;
  const ops: ContractOp[] = [];
  let routeIndent = -1;
  let route: string | null = null;
  let current: ContractOp | null = null;
  let opIndent = -1;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (line.trim() === "" || line.trim().startsWith("#")) continue;
    const indent = indentOf(line);
    if (indent === 0) break;
    const key = yamlKey(line);
    if (routeIndent < 0 && key?.startsWith("/")) routeIndent = indent;
    if (indent === routeIndent && key?.startsWith("/")) {
      route = key;
      current = null;
      continue;
    }
    if (route && indent > routeIndent && key && METHODS.includes(key.toLowerCase()) && (current === null || indent <= opIndent)) {
      opIndent = indent;
      current = { method: key.toUpperCase(), path: route, summary: null, line: i + 1, uses: [], change: null, detail: null };
      ops.push(current);
      continue;
    }
    if (current && indent > opIndent) {
      const summary = /^\s*summary\s*:\s*(.+)$/.exec(line);
      if (summary && current.summary === null) current.summary = (summary[1] ?? "").replace(/^["']|["']$/g, "").trim();
      for (const id of idsIn(line)) if (!current.uses.includes(id)) current.uses.push(id);
    }
  }
  const sections: Section[] = [];
  const components = lines.findIndex((line) => /^components\s*:\s*$/.test(line));
  if (components >= 0) {
    const schemas = lines.findIndex((line, index) => index > components && /^\s+schemas\s*:\s*$/.test(line));
    if (schemas >= 0) {
      const base = indentOf(lines[schemas] ?? "");
      let nameIndent = -1;
      for (let i = schemas + 1; i < lines.length; i++) {
        const line = lines[i] ?? "";
        if (line.trim() === "" || line.trim().startsWith("#")) continue;
        const indent = indentOf(line);
        if (indent <= base) break;
        if (nameIndent < 0) nameIndent = indent;
        const key = yamlKey(line);
        if (indent === nameIndent && key) sections.push({ title: key, line: i + 1, depth: 2, tag: null });
      }
    }
  }
  return { ops, sections };
}

const BLOCK_START = /^\s*([-*|>#]|```|\d+\.)/;

/** The text of the `- **Name:**` bullet in `block`, joined over its wrapped lines; null when absent. */
function field(block: readonly string[], name: string): string | null {
  const head = new RegExp(`^\\s*[-*]?\\s*\\*\\*${name}:?\\*\\*:?`, "i");
  const at = block.findIndex((line) => head.test(line));
  if (at < 0) return null;
  const parts = [(block[at] ?? "").replace(head, "")];
  for (const line of block.slice(at + 1)) {
    if (line.trim() === "" || BLOCK_START.test(line)) break;
    parts.push(line);
  }
  const text = clean(parts.join(" ").replace(/`/g, ""));
  return text === "" ? null : text;
}

/** "tell UI-01 whether setup is done (FR-01)." → "tell UI-01 whether setup is done". */
function trimIds(text: string): string {
  return text.replace(/\s*\((?:[^()]*\b(?:US|FR|AC|UI)-\d+[^()]*)\)\s*\.?$/i, "").replace(/\.$/, "").trim();
}

/** The Purpose bullet, or else the first paragraph under the heading. */
function opSummary(block: readonly string[]): string | null {
  const purpose = field(block, "Purpose");
  if (purpose) return trimIds(purpose) || null;
  const start = block.findIndex((line) => line.trim() !== "" && !BLOCK_START.test(line));
  if (start < 0) return null;
  const parts = [block[start] ?? ""];
  for (const line of block.slice(start + 1)) {
    if (line.trim() === "" || BLOCK_START.test(line)) break;
    parts.push(line);
  }
  return trimIds(clean(parts.join(" ").replace(/`/g, ""))) || null;
}

/** "INVALID_INPUT" → "invalid input". */
function errorWords(code: string): string {
  return code.toLowerCase().replace(/_/g, " ");
}

/** "400 `INVALID_INPUT` — missing field; 409 `CONFLICT` …" → [{400, invalid input}, {409, conflict}]. */
export function errorCodes(text: string | null): { status: number; label: string }[] {
  if (!text) return [];
  const out: { status: number; label: string }[] = [];
  for (const match of text.matchAll(/\b([1-5]\d\d)\b(?:\s+([A-Z][A-Z_]{2,}))?/g)) {
    const status = Number(match[1]);
    if (out.some((entry) => entry.status === status)) continue;
    out.push({ status, label: match[2] ? errorWords(match[2]) : "" });
  }
  return out;
}

function opDetail(block: readonly string[]): ContractOp["detail"] {
  const auth = field(block, "Auth");
  const request = field(block, "Request");
  const response = field(block, "Response");
  const errors = errorCodes(field(block, "Errors"));
  return auth || request || response || errors.length > 0 ? { auth, request, response, errors } : null;
}

/** "`users` (existing `schema.User`, changed) (FR-08)" → { title: "users", tag: "changed" }. */
export function sectionTitle(raw: string): { title: string; tag: "new" | "changed" | null } {
  let title = clean(raw.replace(/`/g, ""));
  let tag: "new" | "changed" | null = null;
  for (;;) {
    const paren = /\s*\(([^()]*)\)\s*$/.exec(title);
    if (!paren || paren.index === 0) break;
    const words = (paren[1] ?? "").toLowerCase();
    if (!tag && /(^|[\s,])new([\s,]|$)/.test(words)) tag = "new";
    else if (!tag && /(^|[\s,])changed([\s,]|$)/.test(words)) tag = "changed";
    title = title.slice(0, paren.index).trim();
  }
  return { title, tag };
}

/**
 * Markdown or any text. A heading that names `METHOD /path` defines that call: its summary is the
 * Purpose line (or first sentence) under it and its ids are the ones in its block. Without such
 * headings, every `METHOD /path` mention is a call, named after the section it sits in.
 */
function textContract(text: string): ParsedContract {
  const sections: Section[] = [];
  const lines = text.split(/\r?\n/);
  const heads: { at: number; depth: number; title: string; raw: string }[] = [];
  let fence = false;
  lines.forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) return;
    const head = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (head) heads.push({ at: index, depth: (head[1] ?? "").length, title: clean((head[2] ?? "").replace(/`/g, "")), raw: head[2] ?? "" });
  });
  const defined: ContractOp[] = [];
  heads.forEach((head, n) => {
    const calls = [...head.title.matchAll(INLINE_OP)];
    if (calls.length === 0) return;
    const end = heads.slice(n + 1).find((next) => next.depth <= head.depth)?.at ?? lines.length;
    const block = lines.slice(head.at + 1, end);
    const uses = idsIn(`${head.title}\n${block.join("\n")}`).sort(sortIds);
    const change = /\((new|changed)\)/i.exec(head.title)?.[1]?.toLowerCase() as "new" | "changed" | undefined;
    for (const match of calls) {
      const method = (match[1] ?? "").toUpperCase();
      const route = (match[2] ?? "").replace(/[.,;:]+$/, "");
      if (defined.some((op) => op.method === method && op.path === route)) continue;
      defined.push({ method, path: route, summary: opSummary(block), line: head.at + 1, uses, change: change ?? null, detail: opDetail(block) });
    }
  });
  for (const head of heads) if (!/\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\//.test(head.title)) sections.push({ ...sectionTitle(head.raw), line: head.at + 1, depth: head.depth });
  if (defined.length > 0) return { ops: defined, sections };

  const ops: ContractOp[] = [];
  let heading: string | null = null;
  lines.forEach((line, index) => {
    const head = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (head) heading = clean((head[2] ?? "").replace(/`/g, ""));
    for (const match of line.matchAll(INLINE_OP)) {
      const method = (match[1] ?? "").toUpperCase();
      const route = (match[2] ?? "").replace(/[.,;:]+$/, "");
      if (ops.some((op) => op.method === method && op.path === route)) continue;
      const summary = head ? null : heading;
      ops.push({ method, path: route, summary: summary && !summary.includes(route) ? summary : null, line: index + 1, uses: idsIn(line), change: null, detail: null });
    }
  });
  return { ops, sections };
}

export function parseContract(text: string, file: string): ParsedContract {
  const ext = file.toLowerCase().split(".").pop() ?? "";
  if (ext === "json") {
    try {
      const parsed = openApiFromObject(JSON.parse(text));
      if (parsed) return parsed;
    } catch {
      // Not JSON after all: read it as text.
    }
  }
  if (ext === "yaml" || ext === "yml") {
    const parsed = openApiYaml(text);
    if (parsed) return parsed;
  }
  return textContract(text);
}

/** "/labels/{id}" and "/labels/:id" read the same. */
export function routeKey(route: string): string {
  return route.replace(/\{[^}]+\}|:[A-Za-z_][A-Za-z0-9_]*/g, ":").replace(/\?.*$/, "").replace(/\/+$/, "").toLowerCase();
}

/** Adds to each call the spec's US, FR and AC ids whose text names it. */
export function linkOps(ops: readonly ContractOp[], spec: Pick<SpecEntry, "stories" | "storyIds" | "storyBodies" | "requirements" | "acceptance" | "acceptIds">): ContractOp[] {
  const texts: { id: string; text: string }[] = [];
  spec.storyIds.forEach((id, index) => id && texts.push({ id, text: `${spec.stories[index] ?? ""} ${spec.storyBodies[index] ?? ""}` }));
  for (const fr of spec.requirements) texts.push({ id: fr.id, text: `${fr.title} ${fr.text ?? ""}` });
  spec.acceptIds.forEach((id, index) => id && texts.push({ id, text: spec.acceptance[index] ?? "" }));
  const mentions = texts.map(({ id, text }) => ({ id, routes: [...text.matchAll(INLINE_OP)].map((match) => `${(match[1] ?? "").toUpperCase()} ${routeKey((match[2] ?? "").replace(/[.,;:]+$/, ""))}`), bare: [...text.matchAll(/(?:^|[\s`(])(\/[A-Za-z0-9_\-/{}:.?=]+)/g)].map((match) => routeKey((match[1] ?? "").replace(/[.,;:]+$/, ""))) }));
  return ops.map((op) => {
    const key = routeKey(op.path);
    const uses = new Set(op.uses);
    for (const mention of mentions) {
      if (mention.routes.includes(`${op.method} ${key}`) || (key.length > 1 && mention.routes.length === 0 && mention.bare.includes(key))) uses.add(mention.id);
    }
    return { ...op, uses: [...uses].sort(sortIds) };
  });
}

const ID_ORDER = ["US", "FR", "AC", "UI"];
export function sortIds(a: string, b: string): number {
  const [ka = "", na = "0"] = a.split("-");
  const [kb = "", nb = "0"] = b.split("-");
  const order = ID_ORDER.indexOf(ka) - ID_ORDER.indexOf(kb);
  return order !== 0 ? order : Number(na) - Number(nb);
}

// ---------------------------------------------------------------------------------------------
// Design
// ---------------------------------------------------------------------------------------------

const IMAGE = ["png", "jpg", "jpeg", "gif", "webp", "svg"];

export function designKind(file: string): DesignFrame["kind"] {
  const ext = file.toLowerCase().split(".").pop() ?? "";
  if (IMAGE.includes(ext)) return "image";
  if (ext === "html" || ext === "htm") return "html";
  return "other";
}

/** "a/./b/../c" → "a/c"; null when it climbs above where it starts. Forward slashes only. */
export function normPath(value: string): string | null {
  const parts: string[] = [];
  for (const part of value.replace(/\\/g, "/").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join("/") || null;
}

/** Loads one asset a mockup links to, by project-relative path: CSS or JS as text, the rest as a data URL. */
export type AssetLoader = (relative: string, as: "text" | "data") => Promise<string | null>;

const REMOTE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;

/** A mockup's reference resolved against the file it sits in. Null for URLs, anchors and data. */
export function assetPath(ref: string, fromFile: string): string | null {
  const clean = ref.trim().replace(/^['"]|['"]$/g, "").split(/[?#]/)[0] ?? "";
  if (!clean || REMOTE.test(ref.trim())) return null;
  let decoded = clean;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    // Keep it as written.
  }
  if (decoded.startsWith("/")) return normPath(decoded);
  const dir = fromFile.includes("/") ? fromFile.slice(0, fromFile.lastIndexOf("/")) : "";
  return normPath(dir ? `${dir}/${decoded}` : decoded);
}

async function replaceAsync(text: string, pattern: RegExp, swap: (match: RegExpExecArray) => Promise<string>): Promise<string> {
  const parts: string[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    parts.push(text.slice(last, match.index), await swap(match as RegExpExecArray));
    last = (match.index ?? 0) + match[0].length;
  }
  parts.push(text.slice(last));
  return parts.join("");
}

/** url(...) and @import in a stylesheet: files in the project become data URLs or inline CSS. */
async function inlineCss(css: string, fromFile: string, load: AssetLoader, depth: number): Promise<string> {
  let out = css;
  if (depth < 3) {
    out = await replaceAsync(out, /@import\s+(?:url\(\s*)?(['"]?)([^'")\s;]+)\1\s*\)?([^;]*);/gi, async (match) => {
      const relative = assetPath(match[2] ?? "", fromFile);
      const text = relative ? await load(relative, "text") : null;
      if (text === null || !relative) return match[0];
      const inner = await inlineCss(text, relative, load, depth + 1);
      const media = (match[3] ?? "").trim();
      return media ? `@media ${media} {\n${inner}\n}` : inner;
    });
  }
  return replaceAsync(out, /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, async (match) => {
    const relative = assetPath(match[2] ?? "", fromFile);
    const data = relative ? await load(relative, "data") : null;
    return data ? `url("${data}")` : match[0];
  });
}

const attr = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
const attrValue = (tag: string, name: string) => {
  const found = attr(tag, name);
  return found ? (found[1] ?? found[2] ?? found[3] ?? "") : null;
};

/**
 * An HTML mockup made whole for the sandbox, which reaches no files and no network: linked
 * stylesheets and scripts from the project are put inline, and images, fonts and media (in
 * attributes, inline styles and CSS) become data URLs. URLs to the web stay as they are and
 * won't load. Only reads, through `load`, which keeps every path inside the project.
 */
export async function inlineMockup(html: string, fromFile: string, load: AssetLoader): Promise<string> {
  let out = html;
  out = await replaceAsync(out, /<link\b[^>]*>/gi, async (match) => {
    const tag = match[0];
    if (!/stylesheet/i.test(attrValue(tag, "rel") ?? "")) return tag;
    const relative = assetPath(attrValue(tag, "href") ?? "", fromFile);
    const css = relative ? await load(relative, "text") : null;
    if (css === null || !relative) return tag;
    const media = attrValue(tag, "media");
    return `<style${media ? ` media="${media}"` : ""}>\n${(await inlineCss(css, relative, load, 0)).replace(/<\/style/gi, "<\\/style")}\n</style>`;
  });
  out = await replaceAsync(out, /<script\b([^>]*)>\s*<\/script>/gi, async (match) => {
    const tag = match[0];
    const src = attrValue(tag, "src");
    const relative = src ? assetPath(src, fromFile) : null;
    const js = relative ? await load(relative, "text") : null;
    if (js === null) return tag;
    const attrs = (match[1] ?? "").replace(/\s(?:src|integrity|crossorigin)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
    return `<script${attrs}>\n${js.replace(/<\/script/gi, "<\\/script")}\n</script>`;
  });
  out = await replaceAsync(out, /<style\b([^>]*)>([\s\S]*?)<\/style>/gi, async (match) => `<style${match[1] ?? ""}>${await inlineCss(match[2] ?? "", fromFile, load, 0)}</style>`);
  out = await replaceAsync(out, /<(img|source|video|audio|image|use|input)\b[^>]*>/gi, async (match) => {
    let tag = match[0];
    for (const name of ["src", "poster", "href", "xlink:href"]) {
      const value = attrValue(tag, name);
      const relative = value ? assetPath(value, fromFile) : null;
      const data = relative ? await load(relative, "data") : null;
      if (data && value !== null) tag = tag.replace(attr(tag, name)?.[0] ?? "", ` ${name}="${data}"`);
    }
    return tag;
  });
  out = await replaceAsync(out, /\sstyle\s*=\s*"([^"]*)"/gi, async (match) => ` style="${(await inlineCss(match[1] ?? "", fromFile, load, 3)).replace(/"/g, "&quot;")}"`);
  return out;
}

/**
 * Where to look for each design file: the front matter's `design:` list (project-relative), then
 * every image or HTML path a UI block names. A block's path is tried next to the spec file first
 * (how Markdown links resolve), then from the project root. `ui` is the block that named it.
 * Paths that climb out of the folder they start in are kept as written; the server's resolver
 * refuses anything that ends up outside the project.
 */
export function designSources(spec: Pick<SpecEntry, "path" | "meta" | "surfaces">): { ref: string; ui: string | null; tries: string[] }[] {
  const out: { ref: string; ui: string | null; tries: string[] }[] = [];
  const dir = spec.path.includes("/") ? spec.path.slice(0, spec.path.lastIndexOf("/")) : "";
  const norm = normPath;
  const push = (ref: string, ui: string | null, tries: (string | null)[]) => {
    const clean = [...new Set(tries.filter((entry): entry is string => Boolean(entry)))];
    if (clean.length === 0 || out.some((entry) => entry.tries.some((tried) => clean.includes(tried)))) return;
    out.push({ ref, ui, tries: clean });
  };
  for (const relative of spec.meta.design) push(relative, designFor(relative, spec.surfaces), [norm(relative)]);
  const base = (value: string) => (value.split("/").pop() ?? value).toLowerCase();
  // Folders the front matter's files live in: a bare name in a UI block is looked for there too.
  const folders = [...new Set(spec.meta.design.map((relative) => normPath(relative)?.split("/").slice(0, -1).join("/") ?? "").filter(Boolean))];
  for (const surface of spec.surfaces) {
    for (const ref of surface.files ?? []) {
      // The same file the front matter already lists, named by its file name: one card, not two.
      const same = out.find((entry) => base(entry.tries[0] ?? "") === base(ref));
      if (same) {
        const known = spec.surfaces.some((entry) => entry.id.toUpperCase() === (same.ui ?? "").toUpperCase());
        if (!known) same.ui = surface.id;
        continue;
      }
      const rooted = ref.startsWith("/");
      push(ref, surface.id, rooted ? [norm(ref)] : [norm(`${dir}/${ref}`), norm(ref), ...folders.map((folder) => norm(`${folder}/${ref}`))]);
    }
  }
  return out.slice(0, 24);
}

/** Which UI block a design file draws: `ui-01` in its name, else the block that names the file. */
export function designFor(file: string, surfaces: readonly { id: string; text: string | null; title: string }[]): string | null {
  const base = file.split("/").pop() ?? file;
  const inName = /(?:^|[^a-z0-9])ui[-_]?(\d{1,3})(?![0-9])/i.exec(base);
  if (inName) {
    const id = `UI-${(inName[1] ?? "").padStart(2, "0")}`;
    const known = surfaces.find((surface) => surface.id.toUpperCase() === id);
    if (known) return known.id;
  }
  const named = surfaces.find((surface) => `${surface.title} ${surface.text ?? ""}`.includes(base));
  return named?.id ?? (inName ? `UI-${(inName[1] ?? "").padStart(2, "0")}` : null);
}

/** The date in approved_by ("owner, 2026-12-02"). */
export function approvedOn(approvedBy: string | null): string | null {
  return /\b(\d{4}-\d{2}-\d{2})\b/.exec(approvedBy ?? "")?.[1] ?? null;
}

/** The date in a contract's own front matter (`approved: 2026-11-26`), when it has one. */
export function contractApprovedOn(text: string): string | null {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
  return /^approved:\s*["']?(\d{4}-\d{2}-\d{2})/m.exec(front)?.[1] ?? null;
}

/**
 * What a contract promises, as labels: its calls (method and route), its tables (the backticked
 * name of each heading under "Data model") and its error codes (each row of the "Error codes"
 * table: code and status). Wording, notes, test plans, wiring and ids are left out, so an edit that
 * only rewords or cross-references does not count as a change.
 */
export function contractShape(text: string, file: string): string[] {
  const out = new Set<string>();
  for (const op of parseContract(text, file).ops) out.add(`${op.method.toUpperCase()} ${routeKey(op.path).replace(/:/g, "{}")}`);
  let section = "";
  let fence = false;
  for (const raw of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(raw)) fence = !fence;
    if (fence) continue;
    const h2 = /^##\s+(.+?)\s*$/.exec(raw);
    if (h2) {
      section = (h2[1] ?? "").toLowerCase();
      continue;
    }
    if (section.startsWith("data model")) {
      const table = /^###\s+`([^`]+)`/.exec(raw);
      if (table) out.add(`table ${table[1]}`);
    } else if (section.startsWith("error codes")) {
      const row = /^\|\s*(.+?)\s*\|\s*(\d{3})\s*\|/.exec(raw);
      if (row) out.add(`error ${(row[1] ?? "").replace(/\s+/g, " ")} ${row[2]}`);
    }
  }
  return [...out].sort();
}

/** "POST /x added", "table `y` removed", … between two shapes. Empty: same promises. */
export function shapeChanges(before: readonly string[], after: readonly string[]): string[] {
  const was = new Set(before);
  const now = new Set(after);
  const label = (item: string) => {
    if (item.startsWith("table ")) return `table ${item.slice(6)}`;
    if (!item.startsWith("error ")) return item;
    // "error `UNAVAILABLE` (`ErrX`), `{"database": "unavailable"}` 503" → "error 503 UNAVAILABLE {"database": "unavailable"}"
    const body = item.slice(6);
    const status = /(\d{3})$/.exec(body)?.[1] ?? "";
    const rest = body.slice(0, body.length - status.length).replace(/\([^)]*\)/g, "").replace(/`/g, "").replace(/\s*,\s*/g, " ").replace(/\s+/g, " ").trim();
    return `error ${status} ${rest}`.trim();
  };
  return [...after.filter((item) => !was.has(item)).map((item) => `${label(item)} added`), ...before.filter((item) => !now.has(item)).map((item) => `${label(item)} removed`)];
}

/** `git log --follow --name-only --format=%x01%h%x09%cs%x09%s`: each commit with the file's path then. */
export function parseFollowLog(text: string): { sha: string; date: string; subject: string; file: string }[] {
  return text
    .split("\x01")
    .filter((chunk) => chunk.trim())
    .map((chunk) => {
      const [head = "", ...rest] = chunk.split("\n");
      const [sha = "", date = "", ...subject] = head.split("\t");
      return { sha, date, subject: subject.join("\t"), file: rest.map((line) => line.trim()).find(Boolean) ?? "" };
    })
    .filter((commit) => commit.sha && commit.file);
}
