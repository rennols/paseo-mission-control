import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readSpecFolder } from "../server/queue/spec-folder";

function repo(): string {
  const root = mkdtempSync(path.join(tmpdir(), "mc-specs-"));
  const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  mkdirSync(path.join(root, "specs"));
  writeFileSync(path.join(root, "specs", "01-a.md"), "# A\n");
  writeFileSync(path.join(root, "specs", "README.md"), "index\n");
  git("add", ".");
  git("commit", "-q", "-m", "specs");
  writeFileSync(path.join(root, "specs", "02-b.md"), "# B\n");
  return root;
}

describe("spec folder", () => {
  it("lists .md files, skips README and tells committed from uncommitted", async () => {
    const root = repo();
    const read = await readSpecFolder(root, "./specs/", null);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.folder).toBe("specs");
    const byName = Object.fromEntries(read.files.map((file) => [file.file, file]));
    expect(Object.keys(byName).sort()).toEqual(["01-a.md", "02-b.md"]);
    expect(byName["01-a.md"]?.committed).toBe(true);
    expect(byName["01-a.md"]?.relativePath).toBe("specs/01-a.md");
    expect(byName["02-b.md"]?.committed).toBe(false);
    // Edited on disk after the commit: not what the agent's branch has.
    writeFileSync(path.join(root, "specs", "01-a.md"), "# A changed\n");
    const again = await readSpecFolder(root, "specs", "main");
    expect(again.ok && again.files.find((file) => file.file === "01-a.md")?.committed).toBe(false);
  });

  it("refuses folders outside the project, also through a symlink", async () => {
    const root = repo();
    expect((await readSpecFolder(root, "../", null)).ok).toBe(false);
    expect((await readSpecFolder(root, "/etc", null)).ok).toBe(false);
    symlinkSync(tmpdir(), path.join(root, "out"));
    const linked = await readSpecFolder(root, "out", null);
    expect(linked.ok ? "" : linked.message).toBe("That folder is outside the project.");
    expect((await readSpecFolder(root, "missing", null)).ok).toBe(false);
  });
});
