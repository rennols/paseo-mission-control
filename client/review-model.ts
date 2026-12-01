/**
 * Review tab model: pure functions over the inbox snapshot, unit tested without React.
 * Which shape an item gets, its headline, how items group by project and how a long file list
 * folds into folders.
 */
import type { ChangedFile, InboxItem } from "../shared/queue";

/** The check shape: shield with a tick, red diamond with a cross, or a dashed shield. */
export type CheckState = "pass" | "fail" | "none";

export const CHECK_LABEL: Record<CheckState, string> = {
  pass: "Checks passed",
  fail: "Check failed",
  none: "No checks run",
};

/** An item waits "long" after a day: its age is drawn with an hourglass. */
export const OLD_MS = 24 * 60 * 60_000;

export function checkState(item: Pick<InboxItem, "checks" | "failedChecks">): CheckState {
  if (item.failedChecks.length > 0 || item.checks.some((check) => !check.passed)) return "fail";
  return item.checks.length > 0 ? "pass" : "none";
}

export function isOld(item: Pick<InboxItem, "finishedAt">, now: number): boolean {
  return now - item.finishedAt >= OLD_MS;
}

function same(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * The headline and the "you asked" line. Agent titles are often the first prompt as typed ("i plan
 * to …"), while the workspace has a clean name, so the workspace leads when it is more than the
 * project's folder name. The title then shows under it, unless it says the same thing.
 */
export function headline(item: Pick<InboxItem, "title" | "workspaceName" | "projectName">): { title: string; asked: string | null } {
  const ws = item.workspaceName.trim();
  const useWorkspace = ws.length > 0 && !(item.projectName && same(ws, item.projectName)) && ws !== "Workspace";
  if (!useWorkspace) return { title: item.title, asked: null };
  return { title: ws, asked: same(ws, item.title) ? null : item.title };
}

export interface ReviewGroup {
  key: string;
  name: string;
  items: InboxItem[];
}

/** Open items by project, projects in order of their oldest item; items oldest first. */
export function groupByProject(items: InboxItem[]): ReviewGroup[] {
  const groups = new Map<string, ReviewGroup>();
  for (const item of [...items].sort((a, b) => a.finishedAt - b.finishedAt)) {
    const name = item.projectName?.trim() || "Other";
    const key = name.toLowerCase();
    const group = groups.get(key) ?? { key, name, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export type ReviewFilter = "all" | CheckState;

export function matchesReviewFilter(item: InboxItem, filter: ReviewFilter): boolean {
  return filter === "all" || checkState(item) === filter;
}

/** One row of the file list: a single file, or a folder of files that opens. */
export type FileRow =
  | { kind: "file"; file: ChangedFile; dir: string; name: string }
  | { kind: "folder"; dir: string; files: { file: ChangedFile; dir: string; name: string }[]; added: number; removed: number };

function split(filePath: string, prefix = ""): { dir: string; name: string } {
  const rest = filePath.slice(prefix.length);
  const cut = rest.lastIndexOf("/");
  return cut < 0 ? { dir: "", name: rest } : { dir: rest.slice(0, cut + 1), name: rest.slice(cut + 1) };
}

/** Files under this count stay a flat list; above it they fold by top-level folder. */
export const FLAT_FILES = 8;

/**
 * Folds the file list by top-level folder when it is long. A folder with one file stays a file row.
 * Folders keep the order of their first file; root files stay where they are.
 */
export function fileRows(files: ChangedFile[]): FileRow[] {
  if (files.length <= FLAT_FILES) return files.map((file) => ({ kind: "file", file, ...split(file.path) }));
  // Fold by top folder; a top folder that is itself long folds one level deeper (src/ → src/pages/).
  const folderOf = (file: ChangedFile, depth: number): string => {
    const parts = file.path.split("/");
    if (parts.length <= 1) return `\u0000${file.path}`;
    return parts.slice(0, Math.min(depth, parts.length - 1)).join("/") + "/";
  };
  const tops = new Map<string, number>();
  for (const file of files) tops.set(folderOf(file, 1), (tops.get(folderOf(file, 1)) ?? 0) + 1);
  const order: string[] = [];
  const byKey = new Map<string, ChangedFile[]>();
  for (const file of files) {
    const top = folderOf(file, 1);
    const key = (tops.get(top) ?? 0) > FLAT_FILES ? folderOf(file, 2) : top;
    if (!byKey.has(key)) {
      byKey.set(key, []);
      order.push(key);
    }
    byKey.get(key)!.push(file);
  }
  return order.map((key): FileRow => {
    const group = byKey.get(key)!;
    if (group.length === 1 || key.startsWith("\u0000")) return { kind: "file", file: group[0], ...split(group[0].path) };
    return {
      kind: "folder",
      dir: key,
      files: group.map((file) => ({ file, ...split(file.path, key) })),
      added: group.reduce((sum, file) => sum + (file.added ?? 0), 0),
      removed: group.reduce((sum, file) => sum + (file.removed ?? 0), 0),
    };
  });
}

/** Width of a lines-changed bar, growing slowly so one huge file doesn't flatten the rest. */
export function barWidth(added: number, removed: number, max: number): number {
  const total = added + removed;
  if (total <= 0) return 0;
  return Math.max(8, Math.min(max, Math.round(Math.log2(total + 1) * (max / 11))));
}

/** The PR steps the confirm panel shows: Commit is skipped when nothing is uncommitted. */
export function prSteps(item: Pick<InboxItem, "uncommitted" | "commitsAhead" | "branch" | "baseBranch">): { commit: boolean; pushLabel: string; base: string } {
  const ahead = item.commitsAhead + (item.uncommitted ? 1 : 0);
  return {
    commit: item.uncommitted,
    pushLabel: ahead === 1 ? "1 commit" : `${ahead} commits`,
    base: item.baseBranch ?? "the default branch",
  };
}

/** Short age: 4m, 3h, 2d. */
export function shortAge(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

/** One row of a parsed diff, with line numbers in the old and new file. */
export interface DiffRow {
  kind: "hunk" | "ctx" | "add" | "del" | "note";
  old: number | null;
  new: number | null;
  text: string;
}

/**
 * Parses one file's unified diff (from `inbox.file.diff`, header already stripped) into rows with
 * line numbers. A new untracked file comes as bare `+` lines with no hunk header: it counts from 1.
 */
export function parseDiff(text: string): DiffRow[] {
  const rows: DiffRow[] = [];
  const lines = text.split("\n");
  // A trailing newline leaves one empty line (or a lone "+" for a new file): not part of the file.
  while (lines.length > 0 && (lines[lines.length - 1] === "" || (lines[lines.length - 1] === "+" && !text.startsWith("@@")))) lines.pop();
  let oldLine = 1;
  let newLine = 1;
  for (const line of lines) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(line);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      rows.push({ kind: "hunk", old: null, new: null, text: hunk[3] ? `@@ ${hunk[3]}` : line });
    } else if (line.startsWith("+")) rows.push({ kind: "add", old: null, new: newLine++, text: line.slice(1) });
    else if (line.startsWith("-")) rows.push({ kind: "del", old: oldLine++, new: null, text: line.slice(1) });
    else if (line.startsWith(" ")) rows.push({ kind: "ctx", old: oldLine++, new: newLine++, text: line.slice(1) });
    else rows.push({ kind: "note", old: null, new: null, text: line.replace(/^\\ /, "") });
  }
  return rows;
}

/** The line a comment on this row attaches to: new-file numbers, or old ones for a removed line. */
export function rowAnchor(row: DiffRow): { line: number; side: "new" | "old" } | null {
  if (row.kind === "del" && row.old !== null) return { line: row.old, side: "old" };
  if ((row.kind === "add" || row.kind === "ctx") && row.new !== null) return { line: row.new, side: "new" };
  return null;
}

/** The file to show after `path`: the next one not yet viewed, wrapping around; null when all are viewed. */
export function nextUnviewed(paths: readonly string[], viewed: ReadonlySet<string>, path: string | null): string | null {
  const start = path ? paths.indexOf(path) : -1;
  for (let step = 1; step <= paths.length; step += 1) {
    const candidate = paths[(start + step + paths.length) % paths.length];
    if (!viewed.has(candidate)) return candidate;
  }
  return null;
}

/** The prefilled note for a Not ready item's one-click fix. It goes into the note box; nothing is sent. */
export function fixNote(item: Pick<InboxItem, "blockers">): string {
  const failed = item.blockers.filter((blocker) => blocker.kind === "check_failed");
  if (failed.length > 0) {
    return [`These checks failed in your last turn:`, ...failed.map((blocker) => `- ${blocker.text}`), "", "Fix them, run them again, and tell me the result."].join("\n");
  }
  return "You didn't run any checks. Run the project's tests and type check, fix anything that fails, and tell me what you ran.";
}
