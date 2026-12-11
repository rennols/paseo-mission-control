/**
 * The Specs tab's service. Touches files on your machine:
 * - Reads: in every git project Paseo knows on this host, the `.md` files in `docs/specs` (else
 *   `specs`), README.md skipped, at most 200 files and 64 KB of each. That is the project's main
 *   checkout, or the worktree workspace you picked for the project (./checkouts.ts); with worktrees
 *   around it also reads their spec folders to show where a spec differs. It watches those folders
 *   (fs.watch, not recursive) while the tab is open. It never follows a folder or file outside the
 *   project, also through a symlink.
 * - Writes, only when you click: a status button rewrites the `status:` line of that spec, Save
 *   writes your edited text, in the checkout being read (a worktree when you picked one). Each write goes to a temp file in the same folder, then a rename.
 *   It never runs git: the change stays uncommitted for you to commit.
 * Stages come from the queue (a task queued from the spec) and the Review inbox (its PR).
 */
import { type FSWatcher, watch } from "node:fs";
import { open, readFile, readdir, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PaseoApi } from "@getpaseo/client";
import type { QueueSnapshot, StepStatus } from "../../shared/queue";
import type { CheckoutRef, DiffLine, QuestionAnswer, SpecEntry, SpecFileStatus, SpecProject, SpecStage, SpecsSnapshot } from "../../shared/specs";
import { type ProjectCheckouts, changedFiles, listCheckouts, readSpecFile, readSpecFolder } from "./checkouts";
import type { PluginLogger as Logger } from "../log";
import type { CatalogService, Project } from "../queue/catalog";
import type { StateStore } from "../state/store";
import { type SpecInput, type SpecWork, approveSpec, buildProjectSpecs, lineDiff, resolveQuestions, slimSpec, trimDiff, withStatus } from "./model";

export const SPEC_FOLDERS = ["docs/specs", "specs"] as const;
const MAX_FILES = 1000;
const MAX_BYTES = 64 * 1024;
const DEBOUNCE_MS = 300;

type Result = { ok: boolean; message: string };

export interface SpecsService {
  /** Reads projects and files again; called when the tab opens. */
  rescan(paseo: PaseoApi): Promise<void>;
  /** Queue or inbox changed: stages may have moved. No file reads. */
  workChanged(): void;
  addWatcher(push: (snapshot: SpecsSnapshot) => void): () => void;
  read(projectId: string, relative: string): Promise<{ ok: boolean; message: string; text: string; editedAt: number }>;
  setStatus(projectId: string, relative: string, status: SpecFileStatus): Promise<Result>;
  save(projectId: string, relative: string, text: string, editedAt: number): Promise<Result>;
  /** Moves answered open questions to Decisions. Refused when the file changed since `editedAt`. */
  resolve(projectId: string, relative: string, editedAt: number, answers: readonly QuestionAnswer[]): Promise<Result>;
  /** The owner's approval. Refused while a row is open or when the file changed since `editedAt`. */
  approve(projectId: string, relative: string, editedAt: number): Promise<Result>;
  /** The spec as last read, with the folder of the checkout it was read from. */
  find(key: string): { spec: SpecEntry; projectPath: string; projectName: string } | null;
  /** Read the project's specs from a worktree Paseo lists for it, or from the main checkout (null). */
  setCheckout(paseo: PaseoApi, projectId: string, checkout: string | null): Promise<Result>;
  /** The spec as another checkout has it, as a diff from the checkout shown. */
  compare(key: string, checkout: string | null): Promise<Result & { diff: DiffLine[]; added: number; removed: number }>;
  stop(): void;
}

interface ProjectFiles {
  project: Project;
  /** The checkout read: the project root, or a worktree you picked. */
  readPath: string;
  checkout: CheckoutRef;
  /** Each checkout's spec files (name → text): the main one under null. Empty when there are no worktrees. */
  others: { ref: CheckoutRef & { status: SpecProject["checkouts"][number]["status"] }; files: Map<string, string> | null }[];
  /** Relative folder, or null when the project has none. */
  folder: string | null;
  /** Absolute, resolved. */
  folderPath: string | null;
  inputs: SpecInput[];
  error: string | null;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function inside(root: string, target: string): boolean {
  return target === root || target.startsWith(`${root}${path.sep}`);
}

async function readHead(file: string): Promise<string> {
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.alloc(MAX_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, MAX_BYTES, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
}

async function writeAtomic(file: string, text: string): Promise<void> {
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${Date.now()}.tmp`);
  try {
    await writeFile(temp, text, { encoding: "utf8", flag: "wx" });
    await rename(temp, file);
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}

/** Finds the project's spec folder, resolved inside the project. */
async function findFolder(projectPath: string): Promise<{ folder: string; folderPath: string } | null> {
  const root = await realpath(projectPath);
  for (const folder of SPEC_FOLDERS) {
    try {
      const target = await realpath(path.join(root, folder));
      if (!inside(root, target)) continue;
      if ((await stat(target)).isDirectory()) return { folder, folderPath: target };
    } catch {
      // Not there; try the next.
    }
  }
  return null;
}

const MAIN = "Main checkout";

async function readProject(project: Project, chosen: string | null, info: ProjectCheckouts | null): Promise<ProjectFiles> {
  const trees = info?.worktrees ?? [];
  const tree = chosen ? trees.find((entry) => entry.path === chosen) ?? null : null;
  const readPath = tree ? tree.path : project.path;
  const checkout: CheckoutRef = tree ? { path: tree.path, name: tree.name, branch: tree.branch } : { path: null, name: MAIN, branch: info?.mainBranch ?? null };
  const base = { project, readPath, checkout, others: [] as ProjectFiles["others"] };
  try {
    const found = await findFolder(readPath);
    if (!found) return { ...base, folder: null, folderPath: null, inputs: [], error: null };
    const entries = await readdir(found.folderPath, { withFileTypes: true });
    const names = entries
      .filter((entry) => entry.isFile() && /\.md$/i.test(entry.name) && !/^readme\.md$/i.test(entry.name) && !entry.name.startsWith("."))
      .map((entry) => entry.name)
      .slice(0, MAX_FILES);
    const inputs = await Promise.all(
      names.map(async (file): Promise<SpecInput | null> => {
        const absolute = path.join(found.folderPath, file);
        try {
          const real = await realpath(absolute);
          if (!inside(found.folderPath, real)) return null;
          const [text, info] = await Promise.all([readHead(real), stat(real)]);
          return { file, path: `${found.folder}/${file}`, text, editedAt: Math.round(info.mtimeMs) };
        } catch {
          return null;
        }
      }),
    );
    // With worktrees around, read every checkout's spec folder to tell where each spec differs.
    const others: ProjectFiles["others"] =
      trees.length === 0
        ? []
        : await Promise.all(
            [{ ref: { path: null, name: MAIN, branch: info?.mainBranch ?? null, status: null }, dir: project.path }, ...trees.map((entry) => ({ ref: { path: entry.path, name: entry.name, branch: entry.branch, status: entry.status }, dir: entry.path }))].map(async (entry) => ({
              ref: entry.ref,
              files: await readSpecFolder(entry.dir, found.folder),
            })),
          );
    return { ...base, ...found, others, inputs: inputs.filter((input): input is SpecInput => input !== null), error: null };
  } catch (error) {
    return { ...base, folder: null, folderPath: null, inputs: [], error: message(error) };
  }
}

/** Plan step status → the spec's stage, before PRs are looked at. */
function stageOf(status: StepStatus): SpecStage {
  switch (status) {
    case "waiting":
    case "ready":
      return "queued";
    case "blocked":
      return "blocked";
    case "running":
      return "running";
    case "held":
      return "needs";
    case "review":
      return "review";
    case "done":
      return "finished";
  }
}

export function createSpecs(deps: {
  catalog: CatalogService;
  queueSnapshot: () => QueueSnapshot;
  store: StateStore;
  hostLabel: () => string;
  log: Logger;
}): SpecsService {
  const { catalog, store, log } = deps;
  let projects: ProjectFiles[] = [];
  let ready = false;
  let error: string | null = null;
  const watchers = new Set<(snapshot: SpecsSnapshot) => void>();
  const folderWatchers = new Map<string, FSWatcher>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let workTimer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  /** Worktrees and main branch per project, as Paseo listed them at the last rescan. */
  let checkouts = new Map<string, ProjectCheckouts>();
  const chosen = (projectId: string): string | null => store.state.specCheckouts?.[projectId] ?? null;

  /** Stage of the latest task queued from each spec, by `<projectPath>\0<specPath>`. */
  function workIndex(): Map<string, SpecWork> {
    const index = new Map<string, SpecWork>();
    let snapshot: QueueSnapshot;
    try {
      snapshot = deps.queueSnapshot();
    } catch (error) {
      log.warn("specs", "Could not read the queue", message(error));
      return index;
    }
    const inbox = store.state.inbox;
    const prs = store.state.trackedPrs;
    const put = (task: QueueSnapshot["tasks"][number], status: StepStatus) => {
      if (!task.specPath) return;
      const key = `${task.projectPath}\0${task.specPath}`;
      const existing = index.get(key);
      if (existing && (existing.since ?? 0) > (task.createdAt ?? 0)) return;
      let stage = stageOf(status);
      let prUrl: string | null = null;
      if (task.agentId) {
        const item = [...inbox].reverse().find((entry) => entry.agentId === task.agentId && entry.prUrl);
        prUrl = item?.prUrl ?? null;
        const tracked = prs.find((pr) => pr.agentId === task.agentId);
        if (tracked) prUrl = tracked.url;
        if (tracked?.state === "merged") stage = "merged";
        else if (prUrl && (stage === "review" || stage === "finished")) stage = "pr";
      }
      index.set(key, { stage, since: task.finishedAt ?? task.startedAt ?? task.createdAt, agentId: task.agentId, prUrl });
    };
    for (const view of snapshot.plans) for (const step of view.steps) put(step.task, step.status);
    for (const task of snapshot.tasks) {
      const status: StepStatus = task.state === "queued" ? "ready" : task.state === "running" || task.state === "starting" ? "running" : task.state === "finished" ? "review" : "held";
      put(task, status);
    }
    return index;
  }

  function snapshot(): SpecsSnapshot {
    const work = workIndex();
    const out: SpecProject[] = projects.map((files) => {
      let specs: SpecProject["specs"] = [];
      try {
        specs = buildProjectSpecs(files.project.id, files.inputs, (relative) => work.get(`${files.project.path}\0${relative}`) ?? null);
      } catch (error) {
        log.error("specs", `Could not read the specs of ${files.project.name}`, error);
        return { id: files.project.id, name: files.project.name, folder: files.folder, specs: [], error: message(error), checkout: files.checkout, checkouts: [] };
      }
      const view = files.others.find((entry) => entry.ref.path === files.checkout.path)?.files ?? null;
      const main = files.others.find((entry) => entry.ref.path === null)?.files ?? null;
      const list = files.others.map((entry) => ({ path: entry.ref.path, name: entry.ref.name, branch: entry.ref.branch, status: entry.ref.status, changed: main && entry.files && entry.ref.path !== null ? changedFiles(main, entry.files).map((name) => `${files.folder}/${name}`) : [] }));
      if (view) {
        specs = specs.map((spec) => ({
          ...spec,
          elsewhere: files.others
            .filter((entry) => entry.ref.path !== files.checkout.path && entry.files && entry.files.has(spec.file) && entry.files.get(spec.file) !== view.get(spec.file))
            .map((entry) => ({ path: entry.ref.path, name: entry.ref.name, branch: entry.ref.branch })),
        }));
      }
      return { id: files.project.id, name: files.project.name, folder: files.folder, specs, error: files.error, checkout: files.checkout, checkouts: list };
    });
    const next = new Map<string, { spec: SpecEntry; files: ProjectFiles }>();
    out.forEach((project, index) => {
      const files = projects[index] as ProjectFiles;
      for (const spec of project.specs) next.set(spec.key, { spec, files });
    });
    built = next;
    for (const project of out) project.specs = project.specs.map(slimSpec);
    return { generatedAt: Date.now(), hostLabel: deps.hostLabel(), ready, projects: out, error };
  }

  /** The specs as last built for the app, by key. Rebuilt with every snapshot. */
  let built = new Map<string, { spec: SpecEntry; files: ProjectFiles }>();

  function push() {
    if (watchers.size === 0) return;
    const next = snapshot();
    for (const send of watchers) {
      try {
        send(next);
      } catch (error) {
        log.warn("specs", "Could not push specs", message(error));
      }
    }
  }

  function schedule(projectId: string) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void rereadProject(projectId);
    }, DEBOUNCE_MS);
  }

  async function rereadProject(projectId: string) {
    const index = projects.findIndex((entry) => entry.project.id === projectId);
    const current = projects[index];
    if (!current || stopped) return;
    const next = await readProject(current.project, chosen(projectId), checkouts.get(projectId) ?? null);
    projects = projects.map((entry) => (entry.project.id === projectId ? next : entry));
    syncFolderWatchers();
    push();
  }

  function syncFolderWatchers() {
    if (watchers.size === 0 || stopped) {
      for (const handle of folderWatchers.values()) handle.close();
      folderWatchers.clear();
      return;
    }
    const wanted = new Map(projects.filter((entry) => entry.folderPath).map((entry) => [entry.folderPath as string, entry.project.id]));
    for (const [folder, handle] of folderWatchers) {
      if (!wanted.has(folder)) {
        handle.close();
        folderWatchers.delete(folder);
      }
    }
    for (const [folder, projectId] of wanted) {
      if (folderWatchers.has(folder)) continue;
      try {
        const handle = watch(folder, { persistent: false }, () => schedule(projectId));
        handle.on("error", () => {
          handle.close();
          folderWatchers.delete(folder);
        });
        folderWatchers.set(folder, handle);
      } catch (error) {
        log.warn("specs", `Can't watch ${folder}; changes show when the tab reopens`, message(error));
      }
    }
  }

  async function locate(projectId: string, relative: string): Promise<{ project: ProjectFiles; file: string } | string> {
    const project = projects.find((entry) => entry.project.id === projectId);
    if (!project || !project.folder || !project.folderPath) return "That project has no spec folder on this host.";
    const cleaned = relative.replace(/\\/g, "/");
    if (!cleaned.startsWith(`${project.folder}/`) || !/\.md$/i.test(cleaned)) return "That file is not in the project's spec folder.";
    const name = cleaned.slice(project.folder.length + 1);
    if (!name || name.includes("/") || name.startsWith(".")) return "That file is not in the project's spec folder.";
    try {
      const real = await realpath(path.join(project.folderPath, name));
      if (!inside(project.folderPath, real)) return "That file is outside the spec folder.";
      return { project, file: real };
    } catch {
      return "That spec file is gone.";
    }
  }

  return {
    async rescan(paseo) {
      try {
        const read = await catalog.read(paseo);
        error = read.error;
        try {
          checkouts = await listCheckouts(paseo);
        } catch (caught) {
          log.warn("specs", "Could not list worktrees; reading main checkouts", message(caught));
        }
        projects = await Promise.all(read.projects.map((project) => readProject(project, chosen(project.id), checkouts.get(project.id) ?? null)));
        ready = true;
      } catch (caught) {
        error = message(caught);
        log.error("specs", "Could not read projects", caught);
      }
      syncFolderWatchers();
      push();
    },
    workChanged() {
      // Queue, inbox and agents change often; one rebuild per second is enough.
      if (watchers.size === 0 || workTimer) return;
      workTimer = setTimeout(() => {
        workTimer = null;
        push();
      }, 1000);
    },
    addWatcher(send) {
      watchers.add(send);
      try {
        send(snapshot());
      } catch (caught) {
        log.warn("specs", "Could not send specs", message(caught));
      }
      syncFolderWatchers();
      return () => {
        watchers.delete(send);
        syncFolderWatchers();
      };
    },
    async read(projectId, relative) {
      const found = await locate(projectId, relative);
      if (typeof found === "string") return { ok: false, message: found, text: "", editedAt: 0 };
      const info = await stat(found.file);
      if (info.size > 200_000) return { ok: false, message: "That spec is over 200 KB; edit it in your editor.", text: "", editedAt: 0 };
      const text = await readFile(found.file, "utf8");
      return { ok: true, message: "", text, editedAt: Math.round(info.mtimeMs) };
    },
    async setStatus(projectId, relative, status) {
      if (status === "approved") return { ok: false, message: "Approve the spec from Review spec, so approved_by records it." };
      const found = await locate(projectId, relative);
      if (typeof found === "string") return { ok: false, message: found };
      try {
        const text = await readFile(found.file, "utf8");
        const next = withStatus(text, status);
        if (next !== text) await writeAtomic(found.file, next);
        log.info("specs", "Set spec status", { file: found.file, status });
        await rereadProject(projectId);
        return { ok: true, message: `Marked ${status}. Not committed.` };
      } catch (caught) {
        log.error("specs", "Could not set the status", caught);
        return { ok: false, message: `Could not write the spec: ${message(caught)}` };
      }
    },
    async save(projectId, relative, text, editedAt) {
      const found = await locate(projectId, relative);
      if (typeof found === "string") return { ok: false, message: found };
      try {
        const info = await stat(found.file);
        if (Math.round(info.mtimeMs) !== editedAt) return { ok: false, message: "The file changed on disk since you opened it. Reopen it to see the change." };
        await writeAtomic(found.file, text);
        log.info("specs", "Saved spec", { file: found.file, chars: text.length });
        await rereadProject(projectId);
        return { ok: true, message: "Saved. Not committed." };
      } catch (caught) {
        log.error("specs", "Could not save the spec", caught);
        return { ok: false, message: `Could not write the spec: ${message(caught)}` };
      }
    },
    async resolve(projectId, relative, editedAt, answers) {
      const found = await locate(projectId, relative);
      if (typeof found === "string") return { ok: false, message: found };
      try {
        const info = await stat(found.file);
        if (Math.round(info.mtimeMs) !== editedAt) return { ok: false, message: "The spec changed on disk since you opened it. Check the questions again." };
        const text = await readFile(found.file, "utf8");
        const next = resolveQuestions(text, answers, new Date().toISOString().slice(0, 10));
        if (next === null) return { ok: false, message: "Those questions are no longer in the spec." };
        await writeAtomic(found.file, next);
        log.info("specs", "Resolved open questions", { file: found.file, count: answers.length });
        await rereadProject(projectId);
        return { ok: true, message: `Resolved ${answers.length === 1 ? "1 question" : `${answers.length} questions`} in the spec. Not committed.` };
      } catch (caught) {
        log.error("specs", "Could not resolve questions", caught);
        return { ok: false, message: `Could not write the spec: ${message(caught)}` };
      }
    },
    async approve(projectId, relative, editedAt) {
      const found = await locate(projectId, relative);
      if (typeof found === "string") return { ok: false, message: found };
      try {
        const info = await stat(found.file);
        if (Math.round(info.mtimeMs) !== editedAt) return { ok: false, message: "The spec changed on disk since you reviewed it. Review it again." };
        const text = await readFile(found.file, "utf8");
        const result = approveSpec(text, new Date().toISOString().slice(0, 10));
        if (!result.ok) return result;
        await writeAtomic(found.file, result.text);
        log.info("specs", "Owner approved spec", { file: found.file });
        await rereadProject(projectId);
        return { ok: true, message: "Approved. approved_by is set. Not committed." };
      } catch (caught) {
        log.error("specs", "Could not approve the spec", caught);
        return { ok: false, message: `Could not write the spec: ${message(caught)}` };
      }
    },
    find(key) {
      if (built.size === 0 && projects.length > 0) snapshot();
      const found = built.get(key);
      return found ? { spec: found.spec, projectPath: found.files.readPath, projectName: found.files.project.name } : null;
    },
    async setCheckout(paseo, projectId, checkout) {
      const project = projects.find((entry) => entry.project.id === projectId);
      if (!project) return { ok: false, message: "That project is not on this host." };
      try {
        checkouts = await listCheckouts(paseo);
      } catch (caught) {
        return { ok: false, message: `Could not list worktrees: ${message(caught)}` };
      }
      if (checkout !== null && !(checkouts.get(projectId)?.worktrees ?? []).some((entry) => entry.path === checkout)) {
        return { ok: false, message: "That worktree is not one of this project's workspaces." };
      }
      const saved = (store.state.specCheckouts ??= {});
      if (checkout === null) delete saved[projectId];
      else saved[projectId] = checkout;
      store.changed();
      await rereadProject(projectId);
      return { ok: true, message: checkout === null ? "Reading the main checkout." : "Reading the worktree." };
    },
    async compare(key, checkout) {
      const empty = { diff: [], added: 0, removed: 0 };
      const found = built.get(key);
      if (!found) return { ok: false, message: "That spec is gone.", ...empty };
      const files = found.files;
      const dir = checkout === null ? files.project.path : (checkouts.get(files.project.id)?.worktrees ?? []).find((entry) => entry.path === checkout)?.path;
      if (!dir) return { ok: false, message: "That worktree is not one of this project's workspaces.", ...empty };
      const [shown, other] = await Promise.all([readSpecFile(files.readPath, found.spec.path), readSpecFile(dir, found.spec.path)]);
      if (shown === null || other === null) return { ok: false, message: "The spec is not in both checkouts.", ...empty };
      const diff = lineDiff(shown, other);
      return { ok: true, message: "", diff: trimDiff(diff), added: diff.filter((line) => line.kind === "add").length, removed: diff.filter((line) => line.kind === "del").length };
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (workTimer) clearTimeout(workTimer);
      for (const handle of folderWatchers.values()) handle.close();
      folderWatchers.clear();
      watchers.clear();
    },
  };
}
