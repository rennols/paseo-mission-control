import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { finalMessage } from "../server/inbox/inbox";
import { findUrl } from "../server/inbox/publish";
import { hasChanges, parseNumstat, readFileDiff, readReview } from "../server/inbox/review-git";
import { rmSync } from "node:fs";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
}

function repoWithWorktree(): { main: string; worktree: string } {
  const root = mkdtempSync(path.join(tmpdir(), "mc-inbox-"));
  const main = path.join(root, "main");
  execFileSync("git", ["init", "-q", "-b", "main", main]);
  writeFileSync(path.join(main, "a.txt"), "one\ntwo\n");
  git(main, "add", ".");
  git(main, "commit", "-qm", "init");
  const worktree = path.join(root, "wt");
  git(main, "worktree", "add", "-q", "-b", "feature", worktree, "main");
  return { main, worktree };
}

describe("review git", () => {
  it("ignores a main checkout", async () => {
    const { main } = repoWithWorktree();
    writeFileSync(path.join(main, "a.txt"), "changed\n");
    expect(await readReview(main, null)).toBeNull();
  });

  it("sees nothing to review in a fresh worktree", async () => {
    const { worktree } = repoWithWorktree();
    const review = await readReview(worktree, null);
    expect(review).not.toBeNull();
    expect(hasChanges(review!)).toBe(false);
    expect(review!.branch).toBe("feature");
    expect(review!.baseBranch).toBe("main");
  });

  it("counts uncommitted edits, new files and commits ahead of the base", async () => {
    const { worktree } = repoWithWorktree();
    writeFileSync(path.join(worktree, "b.txt"), "x\ny\nz\n");
    git(worktree, "add", "b.txt");
    git(worktree, "commit", "-qm", "add b");
    writeFileSync(path.join(worktree, "a.txt"), "one\nTWO\nthree\n");
    writeFileSync(path.join(worktree, "new.txt"), "hello\n");
    const review = await readReview(worktree, "main");
    expect(review).not.toBeNull();
    expect(hasChanges(review!)).toBe(true);
    expect(review!.commitsAhead).toBe(1);
    expect(review!.uncommitted).toBe(true);
    const byPath = Object.fromEntries(review!.files.map((file) => [file.path, file]));
    expect(byPath["a.txt"]).toMatchObject({ added: 2, removed: 1, untracked: false, deleted: false });
    expect(byPath["b.txt"]).toMatchObject({ added: 3, removed: 0 });
    expect(byPath["new.txt"]).toMatchObject({ added: 1, untracked: true });
    expect(review!.linesAdded).toBe(6);
    expect(review!.diffExcerpt).toContain("+TWO");
    expect(review!.diffExcerpt).toContain("new.txt");
  });
});

describe("deleted files and one file's diff", () => {
  it("flags deleted files and reads one file's diff without the header", async () => {
    const { worktree } = repoWithWorktree();
    writeFileSync(path.join(worktree, "c.txt"), "keep\n");
    git(worktree, "add", "c.txt");
    git(worktree, "commit", "-qm", "add c");
    rmSync(path.join(worktree, "a.txt"));
    writeFileSync(path.join(worktree, "c.txt"), "keep\nmore\n");
    writeFileSync(path.join(worktree, "fresh.txt"), "x\ny\n");
    const review = await readReview(worktree, "main");
    const byPath = Object.fromEntries(review!.files.map((file) => [file.path, file]));
    expect(byPath["a.txt"]).toMatchObject({ deleted: true, removed: 2 });
    expect(byPath["c.txt"]).toMatchObject({ deleted: false });

    const tracked = await readFileDiff(worktree, "main", byPath["c.txt"]);
    expect(tracked.diff.startsWith("@@")).toBe(true);
    expect(tracked.diff).toContain("+more");
    expect(tracked.diff).not.toContain("a.txt");

    const fresh = await readFileDiff(worktree, "main", byPath["fresh.txt"]);
    expect(fresh.diff.split("\n").slice(0, 2)).toEqual(["+x", "+y"]);

    await expect(readFileDiff(worktree, "main", { path: "../outside.txt", added: 1, removed: 0, untracked: true, deleted: false })).rejects.toThrow(/outside/);
  });
});

describe("parsing", () => {
  it("reads numstat with renames and binary files", () => {
    const out = ["3\t1\tsrc/a.ts", "-\t-\timg.png", "0\t0\t", "old/name.ts", "new/name.ts", ""].join("\0");
    expect(parseNumstat(out)).toEqual([
      { path: "src/a.ts", added: 3, removed: 1, untracked: false, deleted: false },
      { path: "img.png", added: null, removed: null, untracked: false, deleted: false },
      { path: "new/name.ts", added: 0, removed: 0, untracked: false, deleted: false },
    ]);
  });

  it("takes the last message run after the last tool call", () => {
    const items = [
      { type: "user_message", text: "go" },
      { type: "assistant_message", text: "Looking." },
      { type: "tool_call", name: "Edit" },
      { type: "assistant_message", text: "Done: " },
      { type: "assistant_message", text: "fixed the bug." },
    ];
    expect(finalMessage(items)).toBe("Done: fixed the bug.");
    expect(finalMessage([{ type: "tool_call" }])).toBeNull();
  });

  it("finds the PR link in gh output", () => {
    expect(findUrl("Creating pull request\nhttps://github.com/o/r/pull/12\n")).toBe("https://github.com/o/r/pull/12");
    expect(findUrl("nothing")).toBeNull();
  });
});

describe("since your review", () => {
  it("lists and diffs only what changed between two snapshots", async () => {
    const { takeSnapshot } = await import("../server/chat/snapshot");
    const { changedBetween, readDiffBetween } = await import("../server/inbox/review-git");
    const { worktree } = repoWithWorktree();
    const scratch = mkdtempSync(path.join(tmpdir(), "mc-snap-"));
    writeFileSync(path.join(worktree, "a.txt"), "one\ntwo changed\n");
    writeFileSync(path.join(worktree, "b.txt"), "new file\n");
    const reviewed = await takeSnapshot(worktree, scratch);
    writeFileSync(path.join(worktree, "b.txt"), "new file\nfixed after review\n");
    const now = await takeSnapshot(worktree, scratch);
    expect(reviewed && now).toBeTruthy();
    expect(await changedBetween(now!.root, reviewed!.tree, now!.tree)).toEqual(["b.txt"]);
    const diff = await readDiffBetween(now!.root, reviewed!.tree, now!.tree, "b.txt");
    expect(diff.diff.split("\n")).toEqual(["@@ -1 +1,2 @@", " new file", "+fixed after review", ""]);
    expect(await changedBetween(now!.root, now!.tree, now!.tree)).toEqual([]);
  });
});
