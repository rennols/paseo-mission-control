/**
 * Which checkout of a project the Specs tab reads: the main checkout (the project's root, as
 * Paseo lists it) or one of the project's worktree workspaces. Touches files on your machine:
 * - Reads only: the `.md` files of the spec folder in each worktree workspace Paseo lists for a
 *   project, at most 200 files and 256 KB each, to tell which specs a worktree changed. It never
 *   leaves the worktree (realpath checks) and never runs git.
 * - Nothing here writes. The chosen checkout is kept in the plugin state file.
 */
import { readFile, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { PaseoApi } from "@getpaseo/client";

const MAX_FILES = 200;
const MAX_BYTES = 256 * 1024;

export interface WorktreeInfo {
  /** Absolute, as Paseo lists the workspace's directory. */
  path: string;
  /** The workspace's title or name. */
  name: string;
  branch: string | null;
  status: "running" | "attention" | "failed" | "done" | null;
}

export interface ProjectCheckouts {
  /** Branch of the main checkout, when a workspace on it says. */
  mainBranch: string | null;
  worktrees: WorktreeInfo[];
}

type WorkspaceEntry = {
  projectId: string;
  projectRootPath: string;
  workspaceDirectory?: string;
  workspaceKind: string;
  name: string;
  title?: string | null;
  branch?: string | null;
  archivingAt?: string | null;
  status?: string;
};

/** Pure: the worktree workspaces of each project, and the main checkout's branch. */
export function checkoutsByProject(entries: readonly WorkspaceEntry[]): Map<string, ProjectCheckouts> {
  const out = new Map<string, ProjectCheckouts>();
  const get = (id: string) => {
    let found = out.get(id);
    if (!found) {
      found = { mainBranch: null, worktrees: [] };
      out.set(id, found);
    }
    return found;
  };
  for (const entry of entries) {
    if (entry.archivingAt) continue;
    const projectId = String(entry.projectId);
    const dir = entry.workspaceDirectory ?? "";
    if (entry.workspaceKind === "worktree" && dir && dir !== entry.projectRootPath) {
      const list = get(projectId).worktrees;
      if (list.some((tree) => tree.path === dir)) continue;
      const status = entry.status === "running" || entry.status === "attention" || entry.status === "failed" || entry.status === "done" ? entry.status : null;
      list.push({ path: dir, name: (entry.title || entry.name || path.basename(dir)).trim(), branch: entry.branch ?? null, status });
    } else if (!dir || dir === entry.projectRootPath) {
      const project = get(projectId);
      if (!project.mainBranch && entry.branch) project.mainBranch = entry.branch;
    }
  }
  for (const project of out.values()) project.worktrees.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

export async function listCheckouts(api: PaseoApi): Promise<Map<string, ProjectCheckouts>> {
  const result = await api.workspaces.list();
  return checkoutsByProject(result.entries as unknown as WorkspaceEntry[]);
}

function inside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** The spec folder's `.md` files in `checkout` (name → full text), or null when it has none. */
export async function readSpecFolder(checkout: string, folder: string): Promise<Map<string, string> | null> {
  try {
    const root = await realpath(checkout);
    const dir = await realpath(path.join(root, folder));
    if (!inside(root, dir)) return null;
    const names = (await readdir(dir, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && /\.md$/i.test(entry.name) && !entry.name.startsWith("."))
      .map((entry) => entry.name)
      .slice(0, MAX_FILES);
    const out = new Map<string, string>();
    for (const name of names) {
      try {
        const file = await realpath(path.join(dir, name));
        if (!inside(dir, file) || (await stat(file)).size > MAX_BYTES) continue;
        out.set(name, await readFile(file, "utf8"));
      } catch {
        // Gone or unreadable: leave it out.
      }
    }
    return out;
  } catch {
    return null;
  }
}

/** Pure: the file names whose text differs between two folders, plus files only `other` has. */
export function changedFiles(base: ReadonlyMap<string, string>, other: ReadonlyMap<string, string>): string[] {
  const out: string[] = [];
  for (const [name, text] of other) if (base.get(name) !== text) out.push(name);
  return out.sort();
}

/** Reads one spec file of a checkout, inside it, for a diff. Null when it is not there. */
export async function readSpecFile(checkout: string, relative: string): Promise<string | null> {
  try {
    const root = await realpath(checkout);
    const file = await realpath(path.join(root, relative));
    if (!inside(root, file) || (await stat(file)).size > MAX_BYTES) return null;
    return await readFile(file, "utf8");
  } catch {
    return null;
  }
}
