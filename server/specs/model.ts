/**
 * Pure rules for the Specs tab: reading a spec file's front matter and sections, linking specs by
 * `after:`, working out each spec's status and problems, and the text edits the tab makes (set the
 * status). No files, git or Paseo here, so every rule is unit tested (test/specs.test.ts).
 *
 * Dependencies follow the Queue's plan rules (./queue/plan.ts): without `after:` a spec waits for the
 * one before it in file order; `after: none` waits for nothing.
 */
import type { DiffLine, QuestionAnswer, SpecEntry, SpecFileStatus, SpecHint, SpecQuestion, SpecStage, SpecStatus } from "../../shared/specs";
import { previousInScope, readFrontMatter, refNumber, sortSpecFiles, specScope, specTitle, stepLabel } from "../queue/plan";

const FRONT = /^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

export interface ParsedSpec {
  num: string;
  title: string;
  fileStatus: SpecFileStatus;
  /** Raw `after:` refs; null when not given. */
  after: string[] | null;
  /** `prs:` from the front matter, as written (numbers or URLs). */
  prs: string[];
  /** `superseded_by:` as written. */
  supersededBy: string | null;
  goal: string | null;
  stories: string[];
  acceptance: string[];
  /** First paragraph under each story heading, lined up with `stories`. */
  storyBodies: (string | null)[];
  questions: SpecQuestion[];
  decisions: string[];
  storyIds: string[];
  acceptIds: string[];
  acceptCovers: string[][];
  acceptProof: (string | null)[];
  requirements: SpecEntry["requirements"];
  surfaces: SpecEntry["surfaces"];
  extras: SpecEntry["extras"];
  meta: SpecEntry["meta"];
  template: boolean;
  /** Front matter values the file has that we don't understand, e.g. "status: wip". */
  problems: string[];
}

function unquote(text: string): string {
  return text.replace(/^(["'])(.*)\1$/, "$2").trim();
}

function frontValue(text: string, key: string): string | null {
  const block = FRONT.exec(text)?.[1];
  if (block === undefined) return null;
  for (const line of block.split(/\r?\n/)) {
    const pair = /^\s*([A-Za-z_-]+)\s*:\s*(.*?)\s*$/.exec(line);
    if (pair && (pair[1] ?? "").toLowerCase() === key) return pair[2] ?? "";
  }
  return null;
}

function list(raw: string): string[] {
  return raw
    .replace(/^\[(.*)\]$/, "$1")
    .split(",")
    .map((item) => unquote(item.trim()))
    .filter(Boolean);
}

const STATUS_WORDS: Record<string, SpecFileStatus> = {
  draft: "draft",
  wip: "draft",
  idea: "draft",
  proposed: "draft",
  review: "review",
  "in review": "review",
  "in-review": "review",
  in_review: "review",
  reviewing: "review",
  approved: "approved",
  accepted: "approved",
  ready: "approved",
  todo: "approved",
  "to do": "approved",
  implementing: "implementing",
  "in progress": "implementing",
  "in-progress": "implementing",
  in_progress: "implementing",
  doing: "implementing",
  active: "implementing",
  done: "done",
  complete: "done",
  completed: "done",
  implemented: "done",
  shipped: "done",
  merged: "done",
  cancelled: "cancelled",
  canceled: "cancelled",
  dropped: "cancelled",
  superseded: "cancelled",
  superseeded: "cancelled",
  superceded: "cancelled",
  replaced: "cancelled",
  obsolete: "cancelled",
  deprecated: "cancelled",
};

interface Section {
  heading: string;
  level: number;
  lines: string[];
}

function sections(body: string): Section[] {
  const out: Section[] = [{ heading: "", level: 0, lines: [] }];
  let fence = false;
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const heading = fence ? null : /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) out.push({ heading: (heading[2] ?? "").trim(), level: (heading[1] ?? "").length, lines: [] });
    else out[out.length - 1]?.lines.push(line);
  }
  return out;
}

function firstParagraph(lines: readonly string[]): string | null {
  const para: string[] = [];
  for (const line of lines) {
    if (line.trim() === "") {
      if (para.length > 0) break;
      continue;
    }
    if (/^\s*([-*+]|\d+\.)\s|^\s*[>|]|^\s*(```|~~~)/.test(line)) {
      if (para.length > 0) break;
      continue;
    }
    para.push(line.trim());
  }
  const text = para.join(" ").trim();
  return text ? clean(text).slice(0, 600) : null;
}

/** Drops Markdown emphasis, code ticks and link targets for a one-line read. */
function clean(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function listItems(lines: readonly string[]): string[] {
  const items: string[] = [];
  for (const line of lines) {
    const item = /^(\s{0,3})(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(line);
    if (item && (item[1] ?? "").length < 2) items.push(clean(item[2] ?? ""));
  }
  return items.filter(Boolean);
}

const STORY_HEADING = /^(user\s+)?stor(y|ies)\b|^stories$/i;
const GOAL_HEADING = /^(goal|goals|summary|overview|why|problem|context|background)\b/i;
const ACCEPT_HEADING = /^(acceptance|done when|definition of done)/i;

/** "Story 2: Tax rates" → "Tax rates"; "US-3 — Resend" → "Resend". */
export function storyTitle(heading: string): string {
  return clean(heading.replace(/^(user\s+)?(story|us)[\s-]*\d*\s*[:.)—–-]\s*/i, "")) || clean(heading);
}

/**
 * Stories: the `###` headings under a "User stories" section, else its top-level list items. A spec
 * with no such section has no stories: one agent does all of it.
 */
function readStories(all: readonly Section[]): { titles: string[]; bodies: (string | null)[] } {
  const index = all.findIndex((section) => section.level > 0 && section.level <= 3 && STORY_HEADING.test(section.heading));
  if (index < 0) return { titles: [], bodies: [] };
  const parent = all[index] as Section;
  const subs: { title: string; body: string | null }[] = [];
  for (let i = index + 1; i < all.length; i++) {
    const section = all[i] as Section;
    if (section.level <= parent.level) break;
    if (section.level === parent.level + 1) subs.push({ title: storyTitle(section.heading), body: firstParagraph(section.lines) });
  }
  if (subs.length > 0) {
    const kept = subs.slice(0, 30);
    return { titles: kept.map((sub) => sub.title), bodies: kept.map((sub) => sub.body) };
  }
  const titles = listItems(parent.lines).slice(0, 30);
  return { titles, bodies: titles.map(() => null) };
}

const QUESTIONS_HEADING = /^open\s+questions?\b|^questions\b|^unresolved\b/i;
const DECISIONS_HEADING = /^decisions?\b|^decision\s+log\b|^resolved\s+questions?\b/i;
const TOP_ITEM = /^ {0,1}(?:[-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.+)$/;
const SUB_ITEM = /^\s{2,}(?:[-*+]|\d+[.)])\s+(.+)$/;
const RECOMMENDED = /^(?:recommended|recommendation|recommend|suggested|suggestion|proposed)\s*(?:answer)?\s*[:：]\s*(.+)$/i;
const OPTION = /^(?:option|alternative|alt|or)\s*\d*\s*[:：]\s*(.+)$/i;

/** "Yes, per workspace — keeps one list" → answer and why. */
function splitReason(text: string): { answer: string; reason: string | null } {
  const at = /\s[—–]\s|\s-\s|\s+because\s+|\s*\(([^)]+)\)\s*$/i.exec(text);
  if (!at) return { answer: clean(text), reason: null };
  if (at[1]) return { answer: clean(text.slice(0, at.index)), reason: clean(at[1]) };
  return { answer: clean(text.slice(0, at.index)), reason: clean(text.slice(at.index + at[0].length)) || null };
}

export function questionId(text: string): string {
  return clean(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "q";
}

/** Open questions: top-level items (not ticked) with `Recommended:` and `Option:` sub-items. */
export function readQuestions(lines: readonly string[]): SpecQuestion[] {
  const out: SpecQuestion[] = [];
  let current: { text: string; options: string[]; recommended: number | null; reason: string | null } | null = null;
  const flush = () => {
    if (!current) return;
    const id = questionId(current.text);
    let unique = id;
    for (let n = 2; out.some((q) => q.id === unique); n++) unique = `${id}-${n}`;
    out.push({ id: unique, ...current, dependency: /\bSPEC-?\d+/i.test(current.text) });
    current = null;
  };
  for (const line of lines) {
    const top = TOP_ITEM.exec(line);
    if (top) {
      flush();
      if ((top[1] ?? " ").trim() !== "") continue; // ticked: answered already
      current = { text: clean(top[2] ?? ""), options: [], recommended: null, reason: null };
      continue;
    }
    const sub = SUB_ITEM.exec(line);
    if (!sub || !current) continue;
    const item = (sub[1] ?? "").trim();
    const rec = RECOMMENDED.exec(item);
    if (rec) {
      const { answer, reason } = splitReason(rec[1] ?? "");
      if (!answer) continue;
      current.options = [answer, ...current.options.filter((option) => option !== answer)];
      current.recommended = 0;
      current.reason = reason;
      continue;
    }
    const opt = OPTION.exec(item);
    if (opt) {
      const { answer } = splitReason(opt[1] ?? "");
      if (answer && !current.options.includes(answer)) current.options.push(answer);
    }
  }
  flush();
  return out.filter((q) => q.text).slice(0, 50);
}

// ---------------------------------------------------------------------------------------------
// The spec template: tables and id'd blocks (US-NN, FR-NN, UI-NN, AC-NN, ON)
// ---------------------------------------------------------------------------------------------

const ID = /^[A-Z]{1,4}-?\d+[a-z]?$/;

/** The first Markdown table in the lines: header cells and body rows (cells trimmed, raw text). */
export function readTable(lines: readonly string[]): { header: string[]; rows: string[][]; at: number[] } | null {
  const cells = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((cell) => cell.trim());
  for (let i = 0; i + 1 < lines.length; i++) {
    const head = lines[i] ?? "";
    const rule = lines[i + 1] ?? "";
    if (!/^\s*\|/.test(head) || !/^\s*\|?\s*:?-{2,}/.test(rule)) continue;
    const header = cells(head).map((cell) => clean(cell).toLowerCase());
    const rows: string[][] = [];
    const at: number[] = [];
    for (let j = i + 2; j < lines.length && /^\s*\|/.test(lines[j] ?? ""); j++) {
      rows.push(cells(lines[j] as string));
      at.push(j);
    }
    return { header, rows, at };
  }
  return null;
}

function column(header: readonly string[], pattern: RegExp): number {
  return header.findIndex((cell) => pattern.test(cell));
}

function ids(text: string, prefix: string): string[] {
  return [...new Set((text.toUpperCase().match(new RegExp(`\\b${prefix}-?\\d+\\b`, "g")) ?? []).map((id) => id.replace(/^([A-Z]+)(\d)/, "$1-$2")))];
}

/**
 * The FR's "Serves: US-01." line, however it is dressed: `**Serves:** US-01`, `- Serves US-01`,
 * `_Serves_: US-01, US-02`, or a sentence that ends "… Serves: US-01.".
 */
export function isServesLine(line: string): boolean {
  const plain = line.replace(/[*_`]/g, "").trim().replace(/^[-+>]\s*/, "");
  return /^serves\b/i.test(plain) || /\bserves\s*[:：]\s*US-?\d/i.test(plain);
}

const DESIGN_EXT = "png|jpe?g|gif|webp|svg|html?";

/**
 * Image and HTML paths a UI block names: link and image targets, code spans and bare paths.
 * URLs are left out (the plugin reads no network). At most 8, in the order written.
 */
export function designRefs(text: string): string[] {
  const out: string[] = [];
  const add = (raw: string) => {
    const ref = raw.trim().replace(/^<|>$/g, "").split(/[?#]/)[0] ?? "";
    if (!ref || /^[a-z][a-z0-9+.-]*:/i.test(ref) || !new RegExp(`\\.(?:${DESIGN_EXT})$`, "i").test(ref)) return;
    if (!out.includes(ref)) out.push(ref);
  };
  for (const match of text.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) add(match[1] ?? "");
  for (const match of text.matchAll(/`([^`\n]+)`/g)) add(match[1] ?? "");
  for (const match of text.matchAll(new RegExp(`(?:^|[\\s("'])((?:\\.{1,2}/|/)?[\\w@.-]+(?:/[\\w@.-]+)*\\.(?:${DESIGN_EXT}))(?=$|[\\s)"',.;:])`, "gim"))) add(match[1] ?? "");
  return out.slice(0, 8);
}

/** "### FR-01: Rule name" → id and name. */
function idHeading(heading: string, prefix: string): { id: string; title: string } | null {
  const match = new RegExp(`^(${prefix}-?\\d+)\\s*[:.—–-]?\\s*(.*)$`, "i").exec(clean(heading));
  return match ? { id: (match[1] ?? "").toUpperCase(), title: (match[2] ?? "").trim() } : null;
}

function subsections(all: readonly Section[], parent: number): Section[] {
  const out: Section[] = [];
  const level = all[parent]?.level ?? 0;
  for (let i = parent + 1; i < all.length; i++) {
    const section = all[i] as Section;
    if (section.level <= level) break;
    if (section.level === level + 1) out.push(section);
  }
  return out;
}

/** Paragraph text of a section, comments already removed: up to `max` characters. */
function paragraphs(lines: readonly string[], max = 1200): string | null {
  const out: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(clean(para.join(" ")));
    para = [];
  };
  for (const line of lines) {
    if (line.trim() === "") flush();
    else if (/^\s*\|/.test(line) || /^\s*(```|~~~)/.test(line)) flush();
    else para.push(line.trim().replace(/^[-*+]\s+/, "• "));
  }
  flush();
  const text = out.filter(Boolean).join("\n\n").trim();
  return text ? text.slice(0, max) : null;
}

interface TemplateParts {
  stories: { ids: string[]; texts: string[] } | null;
  accept: { ids: string[]; texts: string[]; covers: string[][]; proof: (string | null)[] } | null;
  questions: { open: SpecQuestion[]; resolved: string[] } | null;
  requirements: SpecEntry["requirements"];
  surfaces: SpecEntry["surfaces"];
  extras: SpecEntry["extras"];
}

const STORY_TABLE = /^as an?$/;
const FR_HEADING = /^functional\s+requirements|^requirements|^business\s+rules/i;
const UI_HEADING = /^ui\b|^user\s+interface|^screens?\b/i;
const EXTRA_HEADING = /^scope|non-goals|^logical\s+data|integration|^data\b|^risks?\b|rollback/i;

/** "Recommended: A — why. Option: B. Option: C." in a Resolution cell. */
export function readRecommendation(cell: string): { options: string[]; recommended: number | null; reason: string | null } {
  const parts = cell.split(/\b(recommended|recommendation|option|alternative)\s*[:：]\s*/i);
  const options: string[] = [];
  let recommended: number | null = null;
  let reason: string | null = null;
  for (let i = 1; i < parts.length; i += 2) {
    const label = (parts[i] ?? "").toLowerCase();
    const value = (parts[i + 1] ?? "").trim().replace(/[.;]\s*$/, "");
    const split = splitReason(value);
    if (!split.answer) continue;
    if (label.startsWith("recommend") && recommended === null) {
      options.unshift(split.answer);
      recommended = 0;
      reason = split.reason;
    } else if (!options.includes(split.answer)) options.push(split.answer);
  }
  return { options, recommended, reason };
}

function readTemplate(all: readonly Section[]): TemplateParts {
  const parts: TemplateParts = { stories: null, accept: null, questions: null, requirements: [], surfaces: [], extras: [] };
  const storySection = all.find((section) => section.level > 0 && STORY_HEADING.test(section.heading));
  const storyTable = storySection ? readTable(storySection.lines) : null;
  if (storyTable && storyTable.header.some((cell) => STORY_TABLE.test(cell))) {
    const id = column(storyTable.header, /^id$/);
    const who = column(storyTable.header, STORY_TABLE);
    const want = column(storyTable.header, /^i want/);
    const why = column(storyTable.header, /^so that/);
    const out = { ids: [] as string[], texts: [] as string[] };
    for (const row of storyTable.rows) {
      const [a, b, c] = [row[who] ?? "", row[want] ?? "", row[why] ?? ""].map(clean);
      if (!a && !b && !c) continue;
      out.ids.push(clean(row[id] ?? "") || `US-${String(out.ids.length + 1).padStart(2, "0")}`);
      out.texts.push(`As a ${a}, I want ${b}${c ? `, so that ${c}` : ""}`.replace(/\s+/g, " "));
    }
    parts.stories = out;
  }
  const acceptSection = all.find((section) => section.level > 0 && ACCEPT_HEADING.test(section.heading));
  const acceptTable = acceptSection ? readTable(acceptSection.lines) : null;
  if (acceptTable && acceptTable.header.some((cell) => /criterion|criteria/.test(cell))) {
    const id = column(acceptTable.header, /^id$/);
    const text = column(acceptTable.header, /criterion|criteria/);
    const covers = column(acceptTable.header, /^covers?/);
    const proof = column(acceptTable.header, /proven|proof|how/);
    const out = { ids: [] as string[], texts: [] as string[], covers: [] as string[][], proof: [] as (string | null)[] };
    for (const row of acceptTable.rows) {
      const criterion = clean(row[text] ?? "");
      if (!criterion) continue;
      out.ids.push(clean(row[id] ?? "") || `AC-${String(out.ids.length + 1).padStart(2, "0")}`);
      out.texts.push(criterion);
      out.covers.push(covers >= 0 ? [...ids(row[covers] ?? "", "FR"), ...ids(row[covers] ?? "", "US")] : []);
      out.proof.push(proof >= 0 ? clean(row[proof] ?? "") || null : null);
    }
    parts.accept = out;
  }
  const questionSection = all.find((section) => section.level > 0 && QUESTIONS_HEADING.test(section.heading));
  const questionTable = questionSection ? readTable(questionSection.lines) : null;
  if (questionTable && column(questionTable.header, /^status$/) >= 0) {
    const id = column(questionTable.header, /^id$/);
    const text = column(questionTable.header, /question|dependency/);
    const status = column(questionTable.header, /^status$/);
    const resolution = column(questionTable.header, /resolution|answer/);
    const out = { open: [] as SpecQuestion[], resolved: [] as string[] };
    for (const row of questionTable.rows) {
      const question = clean(row[text] ?? "");
      if (!question) continue;
      const rowId = clean(row[id] ?? "") || questionId(question);
      const answer = clean(row[resolution] ?? "");
      if (/^resolved$/i.test(clean(row[status] ?? ""))) out.resolved.push(`${rowId}: ${question} → ${answer || "resolved"}`);
      else out.open.push({ id: rowId, text: question, ...readRecommendation(row[resolution] ?? ""), dependency: /\bSPEC-?\d+/i.test(question) });
    }
    parts.questions = out;
  }
  const frIndex = all.findIndex((section) => section.level > 0 && FR_HEADING.test(section.heading));
  if (frIndex >= 0) {
    for (const sub of subsections(all, frIndex)) {
      const head = idHeading(sub.heading, "FR");
      if (!head) continue;
      const servesLine = sub.lines.find(isServesLine) ?? "";
      parts.requirements.push({ id: head.id, title: head.title, serves: ids(servesLine, "US"), text: paragraphs(sub.lines.filter((line) => line !== servesLine), 900) });
    }
  }
  const uiIndex = all.findIndex((section) => section.level > 0 && UI_HEADING.test(section.heading));
  if (uiIndex >= 0) {
    for (const sub of subsections(all, uiIndex)) {
      const head = idHeading(sub.heading, "UI");
      if (!head) continue;
      const text = paragraphs(sub.lines, 900);
      parts.surfaces.push({ id: head.id, title: head.title, text, mockup: !/no mockup yet/i.test(sub.lines.join(" ")), files: designRefs(sub.lines.join("\n")) });
    }
  }
  for (const section of all) {
    if (section.level !== 2 || !EXTRA_HEADING.test(section.heading)) continue;
    const lines = section.lines.map((line) => line.replace(/\s+$/, ""));
    while (lines.length && lines[0]?.trim() === "") lines.shift();
    while (lines.length && lines[lines.length - 1]?.trim() === "") lines.pop();
    if (lines.length) parts.extras.push({ title: section.heading, lines: lines.slice(0, 60) });
  }
  return parts;
}

function frontText(text: string, key: string): string | null {
  const raw = frontValue(text, key);
  if (raw === null) return null;
  const value = unquote(raw.replace(/\s+#.*$/, "").trim());
  return value && !/^(null|~|none)$/i.test(value) ? value : null;
}

export function parseSpec(file: string, text: string): ParsedSpec {
  const problems: string[] = [];
  const front = readFrontMatter(text);
  const rawStatus = frontValue(text, "status");
  let fileStatus: SpecFileStatus = "draft";
  const statusWord = rawStatus === null ? "" : unquote(rawStatus.replace(/\s+#.*$/, "").trim());
  if (statusWord !== "") {
    const known = STATUS_WORDS[statusWord.toLowerCase()];
    if (known) fileStatus = known;
    else problems.push(`status: ${statusWord} is not one of draft, review, approved, implementing, done, cancelled. Read as draft.`);
  }
  const approvedBy = frontText(text, "approved_by");
  if (fileStatus === "approved" && !approvedBy && frontValue(text, "approved_by") !== null) problems.push("status: approved but approved_by is empty. Only the owner approves a spec.");
  const rawPrs = frontValue(text, "prs") ?? frontValue(text, "pr");
  const rawSuperseded = frontValue(text, "superseded_by") ?? frontValue(text, "superseded-by") ?? frontValue(text, "replaced_by");
  // HTML comments are the template's instructions, not the spec.
  const body = text.replace(FRONT, "").replace(/<!--[\s\S]*?-->/g, "");
  const all = sections(body);
  const template = readTemplate(all);
  const goalSection = all.find((section) => section.level > 0 && GOAL_HEADING.test(section.heading));
  const titleIndex = all.findIndex((section) => section.level === 1);
  const goal = goalSection ? paragraphs(goalSection.lines) : firstParagraph(all[titleIndex >= 0 ? titleIndex : 0]?.lines ?? []);
  const acceptSection = all.find((section) => section.level > 0 && ACCEPT_HEADING.test(section.heading));
  const questionsSection = all.find((section) => section.level > 0 && QUESTIONS_HEADING.test(section.heading));
  const decisionsSection = all.find((section) => section.level > 0 && DECISIONS_HEADING.test(section.heading));
  const stories = readStories(all);
  return {
    num: stepLabel(file),
    title: specTitle(file, text),
    fileStatus,
    after: front.after,
    prs: rawPrs ? list(rawPrs) : [],
    supersededBy: rawSuperseded ? unquote(rawSuperseded) || null : null,
    goal,
    stories: template.stories ? template.stories.texts.slice(0, 60) : stories.titles,
    storyBodies: template.stories ? template.stories.texts.slice(0, 60).map(() => null) : stories.bodies,
    storyIds: template.stories ? template.stories.ids.slice(0, 60) : [],
    acceptance: template.accept ? template.accept.texts.slice(0, 80) : acceptSection ? listItems(acceptSection.lines).slice(0, 30) : [],
    acceptIds: template.accept?.ids.slice(0, 80) ?? [],
    acceptCovers: template.accept?.covers.slice(0, 80) ?? [],
    acceptProof: template.accept?.proof.slice(0, 80) ?? [],
    questions: template.questions ? template.questions.open : questionsSection ? readQuestions(questionsSection.lines) : [],
    decisions: [...(template.questions?.resolved ?? []), ...(decisionsSection ? listItems(decisionsSection.lines) : [])].slice(0, 100),
    requirements: template.requirements.slice(0, 80),
    surfaces: template.surfaces.slice(0, 40),
    extras: template.extras,
    meta: {
      specId: frontText(text, "id"),
      approvedBy,
      brief: frontText(text, "brief"),
      design: list(frontValue(text, "design") ?? "").filter((item) => !/^(null|~)$/i.test(item)),
      designApproved: frontText(text, "design_approved"),
      contract: frontText(text, "contract"),
      prd: frontText(text, "prd"),
      designSystem: frontText(text, "design_system"),
    },
    template: !!(template.stories || template.accept || template.questions),
    problems,
  };
}

// ---------------------------------------------------------------------------------------------
// A project's specs, linked
// ---------------------------------------------------------------------------------------------

export interface SpecInput {
  file: string;
  /** Relative to the project. */
  path: string;
  text: string;
  editedAt: number;
}

/** What the queue knows about a spec: the stage of the task that works on it. */
export interface SpecWork {
  stage: SpecStage;
  since: number | null;
  agentId: string | null;
  prUrl: string | null;
}

/** "SPEC-1102-x.md" → "SPEC-1102"; "07-x.md" → "07". */
export function specId(file: string, num: string): string {
  const prefix = /^([A-Za-z]+)[-_ ]?\d/.exec(file)?.[1];
  return prefix ? `${prefix.toUpperCase()}-${num}` : num;
}

export function specKey(projectId: string, path: string): string {
  return `${projectId}:${path}`;
}

function prLabel(raw: string): string {
  const number = /(?:pull\/|#)?(\d+)\/?$/.exec(raw)?.[1];
  return number ? `#${number}` : raw;
}

function prUrl(raw: string): string | null {
  return /^https:\/\//.test(raw) ? raw : null;
}

/**
 * Links a project's specs. `work` gives the queued task's stage by spec path, when there is one.
 * A spec marked done stays done; one with a task that hasn't merged shows as in progress.
 */
export function buildProjectSpecs(projectId: string, inputs: readonly SpecInput[], work: (path: string) => SpecWork | null): SpecEntry[] {
  const files = sortSpecFiles(inputs);
  const parsed = files.map((input) => parseSpec(input.file, input.text));
  const keys = files.map((input) => specKey(projectId, input.path));
  const labels = parsed.map((spec) => spec.num);
  const problems = parsed.map((spec) => [...spec.problems]);

  const firstOfLabel = new Map<string, number>();
  labels.forEach((label, index) => {
    const other = firstOfLabel.get(label);
    if (other === undefined) firstOfLabel.set(label, index);
    else {
      problems[index]?.push(`Number ${label} is also used by ${files[other]?.file}. Rename one.`);
      problems[other]?.push(`Number ${label} is also used by ${files[index]?.file}. Rename one.`);
    }
  });

  function resolve(ref: string): number {
    const lower = ref.toLowerCase();
    const stem = (file: string) => file.replace(/\.[^.]+$/, "").toLowerCase();
    let index = files.findIndex((file, i) => labels[i]?.toLowerCase() === lower || file.file.toLowerCase() === lower || stem(file.file) === lower);
    const number = refNumber(ref);
    if (index < 0 && number !== null) index = labels.findIndex((label) => /^\d+$/.test(label) && Number(label) === Number(number));
    return index;
  }

  const waits: number[][] = parsed.map((spec, index) => {
    const out: number[] = [];
    if (spec.after === null) {
      const previous = previousInScope(files, index);
      if (previous >= 0) out.push(previous);
      return out;
    }
    for (const ref of spec.after) {
      const target = resolve(ref);
      if (target < 0) problems[index]?.push(`after: ${ref} matches no spec in this folder.`);
      else if (target === index) problems[index]?.push("after: names this spec itself.");
      else if (!out.includes(target)) out.push(target);
    }
    return out;
  });

  // Cycles: walk from each spec; a spec that reaches itself is in one.
  for (let start = 0; start < files.length; start++) {
    const seen = new Set<number>();
    const stack = [...(waits[start] ?? [])];
    while (stack.length > 0) {
      const next = stack.pop() as number;
      if (next === start) {
        problems[start]?.push("Waits for itself through other specs. Fix one after: line.");
        break;
      }
      if (seen.has(next)) continue;
      seen.add(next);
      stack.push(...(waits[next] ?? []));
    }
  }

  const ids = parsed.map((spec, index) => specId(files[index]?.file ?? "", spec.num));
  const storiesByText = storyIndex(parsed);
  return files.map((input, index): SpecEntry => {
    const spec = parsed[index] as ParsedSpec;
    const task = work(input.path);
    const prs = spec.prs.map((raw) => ({ label: prLabel(raw), url: prUrl(raw), merged: spec.fileStatus === "done" }));
    if (task?.prUrl && !prs.some((pr) => pr.url === task.prUrl || pr.label === prLabel(task.prUrl as string))) {
      prs.push({ label: prLabel(task.prUrl), url: task.prUrl, merged: task.stage === "merged" });
    }
    // A queued task moves a spec that is not yet being built on: implementing while it runs (its
    // stage shows review or PR), done once merged. A status written in the file otherwise wins.
    // "review" is the spec's own review by the owner, never the code review.
    let status: SpecStatus = spec.fileStatus;
    if (task && (status === "draft" || status === "review" || status === "approved")) {
      status = task.stage === "merged" ? "done" : "implementing";
    }
    const hints = specHints(spec, index, ids, storiesByText);
    let supersededBy: string | null = null;
    if (spec.supersededBy) {
      const target = resolve(spec.supersededBy);
      if (target >= 0 && target !== index) supersededBy = keys[target] as string;
      else problems[index]?.push(`superseded_by: ${spec.supersededBy} matches no spec in this folder.`);
    }
    return {
      key: keys[index] as string,
      elsewhere: [],
      projectId,
      path: input.path,
      file: input.file,
      num: spec.num,
      id: specId(input.file, spec.num),
      scope: specScope(input.file),
      supersededBy,
      title: spec.title,
      fileStatus: spec.fileStatus,
      status,
      stage: task?.stage ?? null,
      stageSince: task?.since ?? null,
      agentId: task?.agentId ?? null,
      goal: spec.goal,
      stories: spec.stories,
      acceptance: spec.acceptance,
      waitsFor: (waits[index] ?? []).map((target) => keys[target] as string),
      unblocks: waits.flatMap((targets, other) => (targets.includes(index) ? [keys[other] as string] : [])),
      prs,
      problems: problems[index] ?? [],
      editedAt: input.editedAt,
      storyBodies: spec.storyBodies,
      questions: spec.questions,
      decisions: spec.decisions,
      storyIds: spec.storyIds,
      acceptIds: spec.acceptIds,
      acceptCovers: spec.acceptCovers,
      acceptProof: spec.acceptProof,
      requirements: spec.requirements,
      surfaces: spec.surfaces,
      extras: spec.extras,
      meta: spec.meta,
      template: spec.template,
      hints,
      storyCount: spec.stories.length,
      questionCount: spec.questions.length,
      hintCount: hints.length,
      slim: false,
    };
  });
}

/** The list's copy of a spec: no text, only counts. */
export function slimSpec(spec: SpecEntry): SpecEntry {
  return {
    ...spec,
    goal: null,
    stories: [],
    storyBodies: [],
    acceptance: [],
    questions: [],
    decisions: [],
    storyIds: [],
    acceptIds: [],
    acceptCovers: [],
    acceptProof: [],
    requirements: [],
    surfaces: [],
    extras: [],
    hints: [],
    storyCount: spec.stories.length,
    questionCount: spec.questions.length,
    hintCount: spec.hints.length,
    slim: true,
  };
}

// ---------------------------------------------------------------------------------------------
// Review hints: only point things out. Each is a cheap text rule, so it can be wrong; the review
// checklist stays yours to tick.
// ---------------------------------------------------------------------------------------------

const VAGUE = /\b(nice|nicely|good|better|fast|quick|quickly|easy|easily|intuitive|user[- ]friendly|clean|simple|properly|appropriate|appropriately|seamless|seamlessly|robust|efficient|efficiently|modern|beautiful|smooth|smoothly|as expected|reasonable|reasonably|works well)\b/i;
const STORY_FORM = /\bas an?\s+.+?\bi\s+(want|need|can)\b/i;
const STOP = new Set(["about", "after", "again", "also", "being", "board", "boards", "could", "every", "from", "have", "into", "lead", "member", "more", "need", "other", "should", "some", "story", "team", "than", "that", "their", "them", "then", "there", "these", "they", "this", "those", "under", "user", "users", "using", "want", "when", "where", "which", "while", "will", "with", "would", "able"]);

function words(text: string): Set<string> {
  const out = new Set<string>();
  for (const word of text.toLowerCase().match(/[a-z][a-z-]{3,}/g) ?? []) {
    if (STOP.has(word)) continue;
    // A rough stem: "cards" and "card", "labelled" and "labels", "filtering" and "filter" meet.
    const stem = word.replace(/(ing|ed|es|s)$/, "").slice(0, 5);
    if (stem.length >= 4) out.add(stem);
  }
  return out;
}

function storyText(spec: ParsedSpec, index: number): string {
  return [spec.stories[index] ?? "", spec.storyBodies[index] ?? ""].join(" ").trim();
}

function normalise(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Every story's normalised text in a project → where it appears, for the overlap hint. */
export function storyIndex(all: readonly ParsedSpec[]): Map<string, { spec: number; story: number }[]> {
  const index = new Map<string, { spec: number; story: number }[]>();
  all.forEach((spec, at) => {
    spec.stories.forEach((_, story) => {
      const text = normalise(storyText(spec, story));
      if (text.length < 12) return;
      const list = index.get(text) ?? [];
      list.push({ spec: at, story });
      index.set(text, list);
    });
  });
  return index;
}

export function specHints(spec: ParsedSpec, self: number, ids: readonly string[], stories: Map<string, { spec: number; story: number }[]>): SpecHint[] {
  if (spec.template) return templateHints(spec, self, ids, stories);
  const hints: SpecHint[] = [];
  if (!spec.goal) hints.push({ target: "goal", kind: "empty", text: "No goal paragraph. Say what this spec is for." });
  if (spec.questions.length > 0) {
    hints.push({ target: null, kind: "questions", text: spec.questions.length === 1 ? "1 open question left." : `${spec.questions.length} open questions left.` });
  }
  spec.acceptance.forEach((line, index) => {
    const word = VAGUE.exec(line)?.[1];
    if (word) hints.push({ target: `accept:${index}`, kind: "vague", text: `"${word}" can't be checked. Say what should be true.` });
  });
  if (spec.stories.length > 0 && spec.acceptance.length === 0) {
    hints.push({ target: null, kind: "empty", text: "No acceptance lines yet. Nothing says when this is done." });
  }
  const formed = spec.stories.map((_, index) => STORY_FORM.test(storyText(spec, index)));
  if (formed.some(Boolean)) {
    formed.forEach((ok, index) => {
      if (!ok) hints.push({ target: `story:${index}`, kind: "form", text: `Story ${index + 1} isn't written as As a / I want / so that.` });
    });
  }
  if (spec.acceptance.length > 0) {
    const acceptWords = spec.acceptance.map(words);
    // Words most stories share (the spec's topic, e.g. "label") say nothing about one story.
    const storyWords = spec.stories.map((_, index) => words(storyText(spec, index)));
    const common = new Set<string>();
    if (storyWords.length >= 3) {
      const seen = new Map<string, number>();
      for (const set of storyWords) for (const word of set) seen.set(word, (seen.get(word) ?? 0) + 1);
      for (const [word, count] of seen) if (count * 2 > storyWords.length) common.add(word);
    }
    spec.stories.forEach((_, index) => {
      const own = new Set([...(storyWords[index] ?? [])].filter((word) => !common.has(word)));
      if (own.size === 0) return;
      const covered = acceptWords.some((set) => [...own].some((word) => set.has(word)));
      if (!covered) hints.push({ target: `story:${index}`, kind: "uncovered", text: `No acceptance line seems to cover story ${index + 1}.` });
    });
  }
  spec.stories.forEach((_, index) => {
    const twins = stories.get(normalise(storyText(spec, index))) ?? [];
    for (const twin of twins) {
      if (twin.spec === self) continue;
      hints.push({ target: `story:${index}`, kind: "overlap", text: `Story ${index + 1} is also story ${twin.story + 1} of ${ids[twin.spec] ?? "another spec"}.` });
    }
  });
  return hints.slice(0, 40);
}

/** Hints for the template: the ids say what serves and covers what, so no word guessing. */
function templateHints(spec: ParsedSpec, self: number, ids: readonly string[], stories: Map<string, { spec: number; story: number }[]>): SpecHint[] {
  const hints: SpecHint[] = [];
  if (!spec.goal) hints.push({ target: "goal", kind: "empty", text: "Problem and outcome is empty. Say who has the problem and what changes for them." });
  const open = spec.questions.length;
  if (open > 0) {
    const deps = spec.questions.filter((question) => question.dependency).length;
    const what = deps === open ? (open === 1 ? "1 dependency is" : `${open} dependencies are`) : open === 1 ? "1 open question is" : `${open} open questions are`;
    hints.push({ target: null, kind: "questions", text: `${what} still open. The owner approves only when every row is resolved.` });
  }
  if (spec.stories.length === 0) hints.push({ target: null, kind: "empty", text: "No user stories yet." });
  if (spec.requirements.length > 0 && spec.acceptance.length === 0) hints.push({ target: null, kind: "empty", text: "No acceptance criteria yet. Nothing says when this is done." });
  const covered = new Set(spec.acceptCovers.flat());
  const served = new Set(spec.requirements.flatMap((fr) => fr.serves));
  spec.storyIds.forEach((id, index) => {
    if (!served.has(id) && !covered.has(id)) hints.push({ target: `story:${index}`, kind: "unserved", text: `${id} isn't served by any FR or covered by an AC.` });
  });
  spec.requirements.forEach((fr, index) => {
    if (fr.serves.length === 0) hints.push({ target: `fr:${index}`, kind: "unserved", text: `${fr.id} has no Serves line.` });
    else {
      const unknown = fr.serves.filter((id) => !spec.storyIds.includes(id));
      if (unknown.length > 0) hints.push({ target: `fr:${index}`, kind: "unserved", text: `${fr.id} serves ${unknown.join(", ")}, which isn't in the stories table.` });
    }
    if (!covered.has(fr.id)) hints.push({ target: `fr:${index}`, kind: "uncovered", text: `No AC covers ${fr.id}.` });
  });
  spec.acceptance.forEach((line, index) => {
    const id = spec.acceptIds[index] ?? `AC ${index + 1}`;
    if (!spec.acceptProof[index]) hints.push({ target: `accept:${index}`, kind: "proof", text: `${id} doesn't say how it is proven.` });
    if ((spec.acceptCovers[index] ?? []).length === 0) hints.push({ target: `accept:${index}`, kind: "uncovered", text: `${id} covers no FR.` });
    const word = VAGUE.exec(line)?.[1];
    if (word) hints.push({ target: `accept:${index}`, kind: "vague", text: `"${word}" can't be checked. Say what should be true.` });
  });
  spec.surfaces.forEach((ui, index) => {
    if (!ui.mockup) hints.push({ target: `ui:${index}`, kind: "empty", text: `${ui.id} has no mockup yet.` });
  });
  spec.stories.forEach((_, index) => {
    const twins = stories.get(normalise(storyText(spec, index))) ?? [];
    for (const twin of twins) {
      if (twin.spec === self) continue;
      hints.push({ target: `story:${index}`, kind: "overlap", text: `${spec.storyIds[index] ?? `Story ${index + 1}`} is also in ${ids[twin.spec] ?? "another spec"}.` });
    }
  });
  return hints.slice(0, 60);
}

// ---------------------------------------------------------------------------------------------
// Resolving open questions
// ---------------------------------------------------------------------------------------------

interface Span {
  heading: string;
  /** Line index of the heading. */
  start: number;
  /** One past the last line of the section (before the next heading of the same or higher level). */
  end: number;
  level: number;
}

function headingSpans(lines: readonly string[]): Span[] {
  const spans: Span[] = [];
  let fence = false;
  lines.forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const heading = fence ? null : /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) spans.push({ heading: (heading[2] ?? "").trim(), start: index, end: lines.length, level: (heading[1] ?? "").length });
  });
  spans.forEach((span, i) => {
    const next = spans.slice(i + 1).find((other) => other.level <= span.level);
    span.end = next ? next.start : lines.length;
  });
  return spans;
}

/**
 * Moves the answered questions from "Open questions" to "Decisions": each becomes
 * `- <question> → <answer>. <note> (<date>)`. Questions not answered stay. Returns null when none of
 * the ids is in the file.
 */
export function resolveQuestions(text: string, answers: readonly QuestionAnswer[], date: string): string | null {
  const table = resolveTableRows(text, answers, date);
  if (table !== undefined) return table;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const frontEnd = (() => {
    const match = FRONT.exec(text);
    return match ? match[0].split(/\r?\n/).length - 1 : 0;
  })();
  const spans = headingSpans(lines).filter((span) => span.start >= frontEnd);
  const qSpan = spans.find((span) => QUESTIONS_HEADING.test(span.heading));
  if (!qSpan) return null;
  const byId = new Map(answers.map((answer) => [answer.questionId, answer]));
  const sectionLines = lines.slice(qSpan.start + 1, qSpan.end);
  const questions = readQuestions(sectionLines);
  // Walk the section again, item by item, in the same order readQuestions saw them.
  const keep: string[] = [];
  const decided: string[] = [];
  let qIndex = -1;
  let dropping = false;
  for (const line of sectionLines) {
    const top = TOP_ITEM.exec(line);
    if (top) {
      const open = (top[1] ?? " ").trim() === "";
      if (open) qIndex += 1;
      const question = open ? questions[qIndex] : undefined;
      const answer = question ? byId.get(question.id) : undefined;
      dropping = !!answer;
      if (question && answer) {
        const note = answer.note.trim().replace(/\s+/g, " ");
        decided.push(`- ${question.text} → ${answer.answer.trim().replace(/\s+/g, " ")}${note ? `. ${note}` : ""} (${date})`);
        continue;
      }
      keep.push(line);
      continue;
    }
    if (dropping && (line.trim() === "" || /^\s{2,}\S/.test(line))) {
      // A blank line ends the item unless more indented lines follow; keep blanks as separators.
      if (line.trim() === "") keep.push(line);
      continue;
    }
    dropping = false;
    keep.push(line);
  }
  if (decided.length === 0) return null;
  // Tidy the kept lines: no runs of blank lines, and say so when nothing is left.
  const tidied = keep.filter((line, i) => !(line.trim() === "" && (keep[i - 1] ?? "x").trim() === ""));
  const anyLeft = tidied.some((line) => TOP_ITEM.test(line));
  const body = anyLeft ? tidied : ["", "None.", ""];
  if (body[body.length - 1]?.trim() !== "") body.push("");
  const next = [...lines.slice(0, qSpan.start + 1), ...(body[0]?.trim() === "" ? body : ["", ...body]), ...lines.slice(qSpan.end)];

  const after = headingSpans(next).filter((span) => span.start >= frontEnd);
  const dSpan = after.find((span) => DECISIONS_HEADING.test(span.heading));
  if (dSpan) {
    let at = dSpan.end;
    while (at > dSpan.start + 1 && (next[at - 1] ?? "").trim() === "") at -= 1;
    const none = next.slice(dSpan.start + 1, at).every((line) => line.trim() === "" || /^none\.?$/i.test(line.trim()));
    if (none) {
      next.splice(dSpan.start + 1, at - dSpan.start - 1, "", ...decided);
    } else next.splice(at, 0, ...decided);
  } else {
    const q2 = after.find((span) => QUESTIONS_HEADING.test(span.heading)) as Span;
    const hashes = "#".repeat(Math.max(2, q2.level));
    let at = q2.end;
    while (at > q2.start + 1 && (next[at - 1] ?? "").trim() === "") at -= 1;
    const block = ["", `${hashes} Decisions`, "", ...decided];
    if (at < next.length && (next[at] ?? "").trim() !== "") block.push("");
    next.splice(at, 0, ...block);
  }
  return next.join(eol);
}

const cell = (text: string) => text.trim().replace(/\s+/g, " ").replace(/\|/g, "\\|");

/**
 * The template's "Open questions and dependencies" table: each answered row gets Status resolved and
 * Resolution `<answer>. <note> (<date>)`. Undefined when the spec has no such table (use the list
 * form), null when none of the ids is an open row.
 */
function resolveTableRows(text: string, answers: readonly QuestionAnswer[], date: string): string | null | undefined {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const frontEnd = (() => {
    const match = FRONT.exec(text);
    return match ? match[0].split(/\r?\n/).length - 1 : 0;
  })();
  const span = headingSpans(lines).find((item) => item.start >= frontEnd && QUESTIONS_HEADING.test(item.heading));
  if (!span) return undefined;
  // Comments can't hide a table we write into: mask them line by line, keeping line numbers.
  const section = lines.slice(span.start + 1, span.end);
  const masked = section.join("\n").replace(/<!--[\s\S]*?-->/g, (match) => match.replace(/[^\n]/g, " ")).split("\n");
  const table = readTable(masked);
  if (!table) return undefined;
  const status = column(table.header, /^status$/);
  if (status < 0) return undefined;
  const id = column(table.header, /^id$/);
  const text_ = column(table.header, /question|dependency/);
  const resolution = column(table.header, /resolution|answer/);
  const byId = new Map(answers.map((answer) => [answer.questionId, answer]));
  let changed = 0;
  table.rows.forEach((row, index) => {
    const question = clean(row[text_] ?? "");
    const rowId = clean(row[id] ?? "") || questionId(question);
    const answer = byId.get(rowId);
    if (!answer || /^resolved$/i.test(clean(row[status] ?? ""))) return;
    const cells = [...row];
    while (cells.length < table.header.length) cells.push("");
    cells[status] = "resolved";
    const note = cell(answer.note);
    if (resolution >= 0) cells[resolution] = `${cell(answer.answer)}${note ? `. ${note}` : ""} (${date})`;
    const at = span.start + 1 + (table.at[index] as number);
    const original = lines[at] ?? "";
    const indent = /^\s*/.exec(original)?.[0] ?? "";
    lines[at] = `${indent}| ${cells.join(" | ")} |`;
    changed += 1;
  });
  return changed === 0 ? null : lines.join(eol);
}

// ---------------------------------------------------------------------------------------------
// The spec agent's proposals
// ---------------------------------------------------------------------------------------------

/** The last ```spec block in an agent message, and the message without it. */
export function extractProposal(message: string): { text: string; note: string } | null {
  const fence = /(^|\n)(`{3,}|~{3,})spec[^\n]*\n([\s\S]*?)\n\2[ \t]*(?=\n|$)/g;
  let found: RegExpExecArray | null = null;
  for (let match = fence.exec(message); match; match = fence.exec(message)) found = match;
  if (!found) return null;
  const text = `${(found[3] ?? "").replace(/\s+$/, "")}\n`;
  const note = (message.slice(0, found.index) + message.slice(found.index + found[0].length)).replace(/\n{3,}/g, "\n\n").trim();
  return { text, note };
}

/** Line diff by longest common subsequence. Large files fall back to "all removed, all added". */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  const b = after.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  const n = a.length;
  const m = b.length;
  if (n * m > 4_000_000) return [...a.map((text) => ({ kind: "del" as const, text })), ...b.map((text) => ({ kind: "add" as const, text }))];
  const table = new Int32Array((n + 1) * (m + 1));
  const at = (i: number, j: number) => i * (m + 1) + j;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[at(i, j)] = a[i] === b[j] ? (table[at(i + 1, j + 1)] ?? 0) + 1 : Math.max(table[at(i + 1, j)] ?? 0, table[at(i, j + 1)] ?? 0);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] as string });
      i++;
      j++;
    } else if ((table[at(i + 1, j)] ?? 0) >= (table[at(i, j + 1)] ?? 0)) out.push({ kind: "del", text: a[i++] as string });
    else out.push({ kind: "add", text: b[j++] as string });
  }
  while (i < n) out.push({ kind: "del", text: a[i++] as string });
  while (j < m) out.push({ kind: "add", text: b[j++] as string });
  return out;
}

/** Keeps changed lines with `context` lines around them; long unchanged runs become one "…" line. */
export function trimDiff(diff: readonly DiffLine[], context = 2): DiffLine[] {
  const near = diff.map(() => false);
  diff.forEach((line, index) => {
    if (line.kind === "same") return;
    for (let k = Math.max(0, index - context); k <= Math.min(diff.length - 1, index + context); k++) near[k] = true;
  });
  const out: DiffLine[] = [];
  let skipped = 0;
  diff.forEach((line, index) => {
    if (near[index]) {
      if (skipped > 0) out.push({ kind: "same", text: `… ${skipped} unchanged line${skipped === 1 ? "" : "s"}` });
      skipped = 0;
      out.push(line);
    } else skipped += 1;
  });
  if (skipped > 0 && out.length > 0) out.push({ kind: "same", text: `… ${skipped} unchanged line${skipped === 1 ? "" : "s"}` });
  return out.slice(0, 800);
}

// ---------------------------------------------------------------------------------------------
// Edits
// ---------------------------------------------------------------------------------------------

/**
 * Sets one front matter key, keeping every other line as written. Adds the line (after title:, or
 * at the end), or a front matter block, when there is none.
 */
export function withFront(text: string, key: string, value: string): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const match = FRONT.exec(text);
  if (!match) {
    const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
    return `${bom}---${eol}${key}: ${value}${eol}---${eol}${text.slice(bom.length)}`;
  }
  const block = match[1] ?? "";
  const lines = block.split(/\r?\n/);
  const at = lines.findIndex((line) => new RegExp(`^\\s*${key}\\s*:`, "i").test(line));
  if (at >= 0) {
    const comment = /\s+#.*$/.exec(lines[at] ?? "")?.[0] ?? "";
    lines[at] = `${key}: ${value}${comment}`;
  } else {
    const after = key === "approved_by" ? lines.findIndex((line) => /^\s*status\s*:/i.test(line)) : lines.findIndex((line) => /^\s*title\s*:/i.test(line));
    lines.splice(after >= 0 ? after + 1 : lines.length, 0, `${key}: ${value}`);
  }
  const start = match[0].indexOf(block);
  return text.slice(0, start) + lines.join(eol) + text.slice(start + block.length);
}

/**
 * Sets `status:`. Going back to draft or review takes the owner's approval away: approved_by is
 * set to null when the file has that line. `approved` is written only by approveSpec.
 */
export function withStatus(text: string, status: SpecFileStatus): string {
  let next = withFront(text, "status", status);
  if ((status === "draft" || status === "review") && frontText(next, "approved_by") !== null) next = withFront(next, "approved_by", "null");
  return next;
}

/** The owner's approval: status approved and `approved_by: owner, <date>`. */
export function approveSpec(text: string, date: string): { ok: true; text: string } | { ok: false; message: string } {
  const parsed = parseSpec("spec.md", text);
  if (parsed.questions.length > 0) {
    return { ok: false, message: parsed.questions.length === 1 ? "1 open question or dependency is still open. Resolve it first." : `${parsed.questions.length} open questions or dependencies are still open. Resolve them first.` };
  }
  return { ok: true, text: withFront(withFront(text, "status", "approved"), "approved_by", `owner, ${date}`) };
}
