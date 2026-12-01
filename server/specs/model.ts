/**
 * Pure rules for the Specs tab: reading a spec file's front matter and sections, linking specs by
 * `after:`, working out each spec's status and problems, and the text edits the tab makes (set the
 * status, a new spec). No files, git or Paseo here, so every rule is unit tested (test/specs.test.ts).
 *
 * Dependencies follow the Queue's plan rules (./queue/plan.ts): without `after:` a spec waits for the
 * one before it in file order; `after: none` waits for nothing.
 */
import type { SpecEntry, SpecFileStatus, SpecStage, SpecStatus } from "../../shared/specs";
import { readFrontMatter, sortSpecFiles, specTitle, stepLabel } from "../queue/plan";

const FRONT = /^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

export interface ParsedSpec {
  num: string;
  title: string;
  fileStatus: SpecFileStatus;
  /** Raw `after:` refs; null when not given. */
  after: string[] | null;
  /** `prs:` from the front matter, as written (numbers or URLs). */
  prs: string[];
  goal: string | null;
  stories: string[];
  acceptance: string[];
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
  ready: "ready",
  todo: "ready",
  "to do": "ready",
  done: "done",
  complete: "done",
  completed: "done",
  shipped: "done",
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
function readStories(all: readonly Section[]): string[] {
  const index = all.findIndex((section) => section.level > 0 && section.level <= 3 && STORY_HEADING.test(section.heading));
  if (index < 0) return [];
  const parent = all[index] as Section;
  const subs: string[] = [];
  for (let i = index + 1; i < all.length; i++) {
    const section = all[i] as Section;
    if (section.level <= parent.level) break;
    if (section.level === parent.level + 1) subs.push(storyTitle(section.heading));
  }
  if (subs.length > 0) return subs.slice(0, 30);
  return listItems(parent.lines).slice(0, 30);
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
    else problems.push(`status: ${unquote(rawStatus)} is not draft, ready or done. Read as ready.`);
  }
  const rawPrs = frontValue(text, "prs") ?? frontValue(text, "pr");
  const body = text.replace(FRONT, "");
  const all = sections(body);
  const goalSection = all.find((section) => section.level > 0 && GOAL_HEADING.test(section.heading));
  const titleIndex = all.findIndex((section) => section.level === 1);
  const goal = firstParagraph(goalSection?.lines ?? all[titleIndex >= 0 ? titleIndex : 0]?.lines ?? []);
  const acceptSection = all.find((section) => section.level > 0 && ACCEPT_HEADING.test(section.heading));
  return {
    num: stepLabel(file),
    title: specTitle(file, text),
    fileStatus,
    after: front.after,
    prs: rawPrs ? list(rawPrs) : [],
    goal,
    stories: readStories(all),
    acceptance: acceptSection ? listItems(acceptSection.lines).slice(0, 30) : [],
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
    if (index < 0 && /^\d+$/.test(ref)) index = labels.findIndex((label) => /^\d+$/.test(label) && Number(label) === Number(ref));
    return index;
  }

  const waits: number[][] = parsed.map((spec, index) => {
    const out: number[] = [];
    if (spec.after === null) {
      if (index > 0) out.push(index - 1);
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

  return files.map((input, index): SpecEntry => {
    const spec = parsed[index] as ParsedSpec;
    const task = work(input.path);
    const prs = spec.prs.map((raw) => ({ label: prLabel(raw), url: prUrl(raw), merged: spec.fileStatus === "done" }));
    if (task?.prUrl && !prs.some((pr) => pr.url === task.prUrl || pr.label === prLabel(task.prUrl as string))) {
      prs.push({ label: prLabel(task.prUrl), url: task.prUrl, merged: task.stage === "merged" });
    }
    let status: SpecStatus = spec.fileStatus;
    if (spec.fileStatus !== "done" && task && task.stage !== "merged") status = "active";
    if (status === "draft" && task) status = "active";
    return {
      key: keys[index] as string,
      projectId,
      path: input.path,
      file: input.file,
      num: spec.num,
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
    };
  });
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

/** "Partial refunds!" → "partial-refunds". */
export function slugify(title: string): string {
  return (
    title
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48)
      .replace(/-+$/, "") || "spec"
  );
}

/** The next free number, padded like the folder's numbers (two digits by default). */
export function nextNumber(files: readonly string[]): string {
  let max = 0;
  let width = 2;
  for (const file of files) {
    const digits = /^(\d+)/.exec(file)?.[1];
    if (!digits) continue;
    max = Math.max(max, Number(digits));
    width = Math.max(width, digits.length);
  }
  return String(max + 1).padStart(width, "0");
}

export function newSpecText(title: string): string {
  return [
    "---",
    `title: ${title}`,
    "status: draft",
    "---",
    "",
    `# ${title}`,
    "",
    "## Goal",
    "",
    "What this changes and why, in a sentence or two.",
    "",
    "## User stories",
    "",
    "### First story",
    "",
    "As a …, I want …, so that ….",
    "",
    "## Acceptance",
    "",
    "- …",
    "",
  ].join("\n");
}
