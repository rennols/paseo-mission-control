/**
 * Reads a folder of spec files for a plan. Touches files and processes on your machine, read only:
 * it lists one folder inside a git project Paseo knows, reads the `.md` files in it (at most 50,
 * the first 8 KB of each, the whole file up to 15 000 characters when it must go into the prompt),
 * and runs `git rev-parse` and `git hash-object` (which only hashes, it writes nothing without
 * `-w`) to tell whether each file is committed as it is on disk at the branch the plan starts from.
 * It refuses a folder outside the project, also through a symlink.
 */
import { execFile } from "node:child_process";
import { open, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { MAX_SPECS } from "./plan";

// Enough for the spec template's Open questions and dependencies table near the end of the file.
const HEAD_BYTES = 64 * 1024;
export const MAX_INLINE_CHARS = 15_000;
const GIT_TIMEOUT_MS = 5_000;

export interface SpecFileRead {
  file: string;
  /** Relative to the project, with forward slashes. */
  relativePath: string;
  absolutePath: string;
  head: string;
  /** True when the file at the base ref is byte for byte the file on disk. */
  committed: boolean;
}

export type FolderRead = { ok: true; folder: string; files: SpecFileRead[] } | { ok: false; message: string };

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      ["-C", cwd, "--no-optional-locks", ...args],
      { timeout: GIT_TIMEOUT_MS, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } },
      (error, stdout) => (error ? reject(error) : resolve(stdout.trim())),
    );
  });
}

async function readHead(file: string, bytes: number): Promise<string> {
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
}

/** The spec's text for the prompt, cut at MAX_INLINE_CHARS with a note. */
export async function readSpecText(absolutePath: string): Promise<string> {
  const text = await readHead(absolutePath, MAX_INLINE_CHARS * 4);
  if (text.length <= MAX_INLINE_CHARS) return text;
  return `${text.slice(0, MAX_INLINE_CHARS)}\n\n[Cut at ${MAX_INLINE_CHARS} characters. Commit the spec so the agent can read all of it.]`;
}

async function isCommitted(projectPath: string, ref: string, relativePath: string, absolutePath: string): Promise<boolean> {
  try {
    const [atRef, onDisk] = await Promise.all([git(projectPath, ["rev-parse", "--verify", "-q", `${ref}:${relativePath}`]), git(projectPath, ["hash-object", "--", absolutePath])]);
    return atRef.length > 0 && atRef === onDisk;
  } catch {
    return false;
  }
}

export async function readSpecFolder(projectPath: string, folder: string, baseRef: string | null): Promise<FolderRead> {
  const cleaned = folder.trim().replace(/\\/g, "/").replace(/^\.\/+/, "").replace(/\/+$/, "");
  if (!cleaned || path.isAbsolute(cleaned) || cleaned.split("/").includes("..")) {
    return { ok: false, message: "Give a folder inside the project, such as specs." };
  }
  let root: string;
  let target: string;
  try {
    root = await realpath(projectPath);
    target = await realpath(path.join(projectPath, cleaned));
  } catch {
    return { ok: false, message: `No folder "${cleaned}" in this project.` };
  }
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) return { ok: false, message: "That folder is outside the project." };
  if (!(await stat(target)).isDirectory()) return { ok: false, message: `"${cleaned}" is not a folder.` };

  const names = (await readdir(target, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && /\.md$/i.test(entry.name) && !/^readme\.md$/i.test(entry.name))
    .map((entry) => entry.name);
  if (names.length === 0) return { ok: false, message: `No .md spec files in "${cleaned}" (README.md is skipped).` };
  if (names.length > MAX_SPECS) return { ok: false, message: `${names.length} spec files in "${cleaned}"; a plan holds at most ${MAX_SPECS}.` };

  const ref = baseRef?.trim() || "HEAD";
  const relativeFolder = path.relative(root, target).split(path.sep).join("/");
  const files = await Promise.all(
    names.map(async (file): Promise<SpecFileRead> => {
      const absolutePath = path.join(target, file);
      const relativePath = relativeFolder ? `${relativeFolder}/${file}` : file;
      const [head, committed] = await Promise.all([readHead(absolutePath, HEAD_BYTES), isCommitted(root, ref, relativePath, absolutePath)]);
      return { file, relativePath, absolutePath, head, committed };
    }),
  );
  return { ok: true, folder: relativeFolder || ".", files };
}
