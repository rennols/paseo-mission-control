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
  ready: "ready",
  todo: "ready",
  "to do": "ready",
  approved: "ready",
  accepted: "ready",
  implementing: "implementing",
  "in progress": "implementing",
  "in-progress": "implementing",
  in_progress: "implementing",
  doing: "implementing",
  active: "implementing",
  review: "review",
  "in review": "review",
  "in-review": "review",
  in_review: "review",
  reviewing: "review",
  done: "done",
  complete: "done",
  completed: "done",
  implemented: "done",
  shipped: "done",
  merged: "done",
  superseded: "superseded",
  superseeded: "superseded",
  superceded: "superseded",
  replaced: "superseded",
  obsolete: "superseded",
  deprecated: "superseded",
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
    out.push({ id: unique, ...current });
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

export function parseSpec(file: string, text: string): ParsedSpec {
  const problems: string[] = [];
  const front = readFrontMatter(text);
  const rawStatus = frontValue(text, "status");
  let fileStatus: SpecFileStatus = "ready";
  if (rawStatus !== null && rawStatus.trim() !== "") {
    const word = unquote(rawStatus).toLowerCase();
    const known = STATUS_WORDS[word];
    if (known) fileStatus = known;
    else problems.push(`status: ${unquote(rawStatus)} is not one of draft, ready, implementing, review, done, superseded. Read as ready.`);
  }
  const rawPrs = frontValue(text, "prs") ?? frontValue(text, "pr");
  const rawSuperseded = frontValue(text, "superseded_by") ?? frontValue(text, "superseded-by") ?? frontValue(text, "replaced_by");
  const body = text.replace(FRONT, "");
  const all = sections(body);
  const goalSection = all.find((section) => section.level > 0 && GOAL_HEADING.test(section.heading));
  const titleIndex = all.findIndex((section) => section.level === 1);
  const goal = firstParagraph(goalSection?.lines ?? all[titleIndex >= 0 ? titleIndex : 0]?.lines ?? []);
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
    stories: stories.titles,
    storyBodies: stories.bodies,
    acceptance: acceptSection ? listItems(acceptSection.lines).slice(0, 30) : [],
    questions: questionsSection ? readQuestions(questionsSection.lines) : [],
    decisions: decisionsSection ? listItems(decisionsSection.lines).slice(0, 100) : [],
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
    // A queued task moves a draft or ready spec on; a status written in the file otherwise wins.
    let status: SpecStatus = spec.fileStatus;
    if (task && (status === "draft" || status === "ready")) {
      status = task.stage === "merged" ? "done" : task.stage === "review" || task.stage === "pr" || task.stage === "finished" ? "review" : "implementing";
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
 * Sets `status:` in the front matter, keeping every other line as written. Adds the line, or a
 * front matter block, when there is none.
 */
export function withStatus(text: string, status: SpecFileStatus): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const match = FRONT.exec(text);
  if (!match) {
    const bom = text.startsWith("﻿") ? "﻿" : "";
    return `${bom}---${eol}status: ${status}${eol}---${eol}${text.slice(bom.length)}`;
  }
  const block = match[1] ?? "";
  const lines = block.split(/\r?\n/);
  const at = lines.findIndex((line) => /^\s*status\s*:/i.test(line));
  if (at >= 0) lines[at] = `status: ${status}`;
  else {
    const titleAt = lines.findIndex((line) => /^\s*title\s*:/i.test(line));
    lines.splice(titleAt >= 0 ? titleAt + 1 : lines.length, 0, `status: ${status}`);
  }
  const start = match[0].indexOf(block);
  return text.slice(0, start) + lines.join(eol) + text.slice(start + block.length);
}

