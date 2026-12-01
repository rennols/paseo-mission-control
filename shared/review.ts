/**
 * Review rules shared by the daemon and the app: the ready gate, the file signature that keeps a
 * "viewed" mark honest, and the prompt that Request changes sends. Pure functions, unit tested.
 */
import type { Blocker, ChangedFile, InboxItem, ReviewComment, TrackedPr } from "./queue";

/**
 * Ready to open a PR: the agent ran at least one check and every check passed. A turn that ended
 * with a question, or an agent waiting on a permission, never reaches the inbox at all (Needs you).
 * Uses only the checks the agent already ran; the plugin never runs its own.
 */
export function readiness(checks: InboxItem["checks"]): { ready: boolean; blockers: Blocker[] } {
  const failed = checks.filter((check) => !check.passed);
  if (failed.length > 0) {
    return { ready: false, blockers: failed.map((check) => ({ kind: "check_failed", text: check.line ? `${check.command} · ${check.line}` : check.command })) };
  }
  if (checks.length === 0) return { ready: false, blockers: [{ kind: "no_checks", text: "No checks run" }] };
  return { ready: true, blockers: [] };
}

/** A file's size and kind. A viewed mark counts only while this is unchanged. */
export function fileSig(file: Pick<ChangedFile, "added" | "removed" | "untracked" | "deleted">): string {
  return `${file.added ?? "b"}:${file.removed ?? "b"}:${file.untracked ? "u" : ""}${file.deleted ? "d" : ""}`;
}

/** Paths whose viewed mark still matches the file as it is now. */
export function viewedPaths(item: Pick<InboxItem, "files" | "viewed">): Set<string> {
  const sigs = new Map(item.viewed.map((entry) => [entry.path, entry.sig]));
  return new Set(item.files.filter((file) => sigs.get(file.path) === fileSig(file)).map((file) => file.path));
}

function formatComment(comment: ReviewComment, index: number): string {
  const where = comment.line === null ? comment.path : `${comment.path}:${comment.line}${comment.side === "old" ? " (removed line)" : ""}`;
  const quote = comment.quote.trim() ? `\n   > ${comment.quote.trim().slice(0, 200)}` : "";
  return `${index + 1}. ${where}${quote}\n   ${comment.text.trim().replace(/\n/g, "\n   ")}`;
}

/**
 * The next prompt for Request changes: this round's line comments in file order, then comments
 * from earlier rounds you have not marked addressed, then your note. Each comment names its file
 * and line and quotes the line, so the agent can find it after edits.
 */
export function changesPrompt(comments: readonly ReviewComment[], note: string, files: readonly Pick<ChangedFile, "path">[] = [], round = 1): string {
  const order = new Map(files.map((file, index) => [file.path, index]));
  const sorted = [...comments].sort((a, b) => (order.get(a.path) ?? 1e9) - (order.get(b.path) ?? 1e9) || a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0));
  const current = sorted.filter((comment) => comment.round >= round);
  const stillOpen = sorted.filter((comment) => comment.round < round && !comment.resolved);
  const parts: string[] = [];
  if (current.length > 0) {
    parts.push("I reviewed your changes. Please address these comments:");
    current.forEach((comment, index) => parts.push(formatComment(comment, index)));
  }
  if (stillOpen.length > 0) {
    parts.push(`${current.length > 0 ? "\n" : ""}Still open from my last review:`);
    stillOpen.forEach((comment, index) => parts.push(formatComment(comment, index)));
  }
  if (note.trim()) parts.push(parts.length > 0 ? `\n${note.trim()}` : note.trim());
  return parts.join("\n");
}

/** The prefilled note for a PR whose CI failed. It goes into a box; sending is a click. */
export function ciFailureNote(pr: Pick<TrackedPr, "url" | "failedChecks">): string {
  const names = pr.failedChecks.length > 0 ? pr.failedChecks.map((name) => `- ${name}`).join("\n") : "- (see the PR's checks)";
  return [`CI failed on your PR ${pr.url}:`, names, "", "Read the failing logs (`gh pr checks`, `gh run view --log-failed`), fix the cause, run the checks locally, then commit and push to the same branch."].join("\n");
}
