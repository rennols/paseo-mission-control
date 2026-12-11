/**
 * What a spec links to, read when its page opens: the contract file, the design files, and the
 * project's docs/KNOWN-GAPS.md and docs/CHANGELOG.md. Touches files and processes on your machine:
 * - Reads, inside the project only (symlinks out of it are refused): the contract (up to 512 KB),
 *   the design files (up to 4 MB, only when a frame is shown), KNOWN-GAPS.md and CHANGELOG.md.
 * - Runs read-only git in the project with a 5 s timeout: `git config user.name`, `git log` and
 *   `git status --porcelain` on the contract file.
 * - Writes, only when you click: a gap's Decision line in KNOWN-GAPS.md, and a new CHANGELOG.md
 *   entry when you accept a spec agent change. Temp file then rename; never commits.
 * Never edits the contract or design files.
 */
import { execFile } from "node:child_process";
import { readFile, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PaseoApi } from "@getpaseo/client";
import type { GapDecision, SpecContract, SpecEntry, SpecLinked } from "../../shared/specs";
import type { PluginLogger } from "../log";
import type { SpecsService } from "./specs";
import {
  addChange,
  approvedOn,
  contractApprovedOn,
  contractShape,
  parseFollowLog,
  shapeChanges,
  designSources,
  inlineMockup,
  designKind,
  forSpec,
  formatChange,
  linkOps,
  parseChangelog,
  parseContract,
  parseGaps,
  readAgentChange,
  setGapDecision,
  sortIds,
  specNames,
} from "./linked-model";

export const GAPS_FILE = "docs/KNOWN-GAPS.md";
export const CHANGELOG_FILE = "docs/CHANGELOG.md";
const MAX_TEXT = 512 * 1024;
const MAX_DESIGN = 4 * 1024 * 1024;
const GIT_TIMEOUT_MS = 5_000;

type Result = { ok: boolean; message: string };

export interface LinkedService {
  linked(api: PaseoApi | null, key: string): Promise<{ ok: boolean; message: string; linked: SpecLinked | null }>;
  designFile(key: string, relative: string): Promise<{ ok: boolean; message: string; dataUrl: string | null; html: string | null }>;
  decide(key: string, at: number, heading: string, decision: GapDecision, editedAt: number): Promise<Result>;
  /** After you accept a spec agent change: one CHANGELOG.md entry. Failures are logged, never thrown. */
  recordAccepted(key: string, before: string, after: string, note: string): Promise<void>;
  /** docs/CHANGELOG.md of a project folder, or null when there is none (or it is over 512 KB). */
  readChangelog(projectPath: string): Promise<string | null>;
  /** Writes docs/CHANGELOG.md back to an earlier text (Undo of a spec agent edit). Inside the project only. */
  restoreChangelog(projectPath: string, text: string): Promise<Result>;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function inside(root: string, target: string): boolean {
  return target === root || target.startsWith(`${root}${path.sep}`);
}

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("git", ["-C", cwd, "--no-optional-locks", ...args], { timeout: GIT_TIMEOUT_MS, maxBuffer: 1024 * 1024, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
}

/** An absolute path for a project-relative one, or null when it leaves the project. */
async function resolveIn(projectPath: string, relative: string): Promise<{ file: string; exists: boolean } | null> {
  const cleaned = relative.replace(/\\/g, "/").replace(/^\.\//, "").split("#")[0] ?? "";
  if (!cleaned || path.isAbsolute(cleaned) || cleaned.split("/").includes("..")) return null;
  const root = await realpath(projectPath);
  const target = path.join(root, cleaned);
  try {
    const real = await realpath(target);
    return inside(root, real) ? { file: real, exists: true } : null;
  } catch {
    return inside(root, target) ? { file: target, exists: false } : null;
  }
}

/** The first of `tries` that exists inside the project, or the first that would be inside it. */
async function firstIn(projectPath: string, tries: readonly string[]): Promise<{ relative: string; exists: boolean } | null> {
  let fallback: { relative: string; exists: boolean } | null = null;
  for (const relative of tries) {
    const where = await resolveIn(projectPath, relative).catch(() => null);
    if (where?.exists) return { relative, exists: true };
    if (where && !fallback) fallback = { relative, exists: false };
  }
  return fallback;
}

const MAX_ASSET = 2 * 1024 * 1024;
const MAX_ASSETS_TOTAL = 12 * 1024 * 1024;
const ASSET_MIME: Record<string, string> = {
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
};

/**
 * Reads the files a mockup links to, for inlining: only inside the project (the resolver refuses
 * `..` and symlinks out), only the kinds above, 2 MB each and 12 MB in all. Never writes.
 */
function assetLoader(projectPath: string) {
  let spent = 0;
  const seen = new Map<string, Promise<string | null>>();
  return (relative: string, as: "text" | "data"): Promise<string | null> => {
    const key = `${as}:${relative}`;
    const known = seen.get(key);
    if (known) return known;
    const job = (async () => {
      const ext = (relative.split(".").pop() ?? "").toLowerCase();
      const mime = ASSET_MIME[ext];
      if (!mime) return null;
      const where = await resolveIn(projectPath, relative).catch(() => null);
      if (!where?.exists) return null;
      const info = await stat(where.file).catch(() => null);
      if (!info?.isFile() || info.size > MAX_ASSET || spent + info.size > MAX_ASSETS_TOTAL) return null;
      spent += info.size;
      const bytes = await readFile(where.file);
      return as === "text" ? bytes.toString("utf8") : `data:${mime};base64,${bytes.toString("base64")}`;
    })().catch(() => null);
    seen.set(key, job);
    return job;
  };
}

async function readSmall(file: string, max = MAX_TEXT): Promise<{ text: string; editedAt: number } | null> {
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size > max) return null;
    return { text: await readFile(file, "utf8"), editedAt: Math.round(info.mtimeMs) };
  } catch {
    return null;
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

/** Ids a change touched: every US/FR/AC/UI id on an added or removed line, qualified with the spec. */
export function changedIds(before: string, after: string, specId: string): string[] {
  const a = new Set(before.split(/\r?\n/));
  const b = new Set(after.split(/\r?\n/));
  const ids = new Set<string>();
  for (const line of [...[...a].filter((line) => !b.has(line)), ...[...b].filter((line) => !a.has(line))]) {
    for (const id of line.match(/\b(?:US|FR|AC|UI)-\d+\b/g) ?? []) ids.add(id);
  }
  return [...ids].sort(sortIds).slice(0, 12).map((id) => `${specId} ${id}`);
}

const today = () => new Date().toISOString().slice(0, 10);

export function createLinked(deps: { specs: SpecsService; log: PluginLogger }): LinkedService {
  const { specs, log } = deps;

  async function gitUser(projectPath: string): Promise<string | null> {
    try {
      return (await git(projectPath, ["config", "user.name"])).trim() || null;
    } catch {
      return null;
    }
  }

  async function workspaceFor(api: PaseoApi | null, projectPath: string): Promise<string | null> {
    if (!api) return null;
    try {
      const result = await api.workspaces.list();
      const root = await realpath(projectPath).catch(() => projectPath);
      const same = (dir: string | undefined) => Boolean(dir) && (dir === projectPath || dir === root);
      const entries = result.entries.filter((entry) => !entry.archivingAt);
      const exact = entries.find((entry) => same(entry.workspaceDirectory));
      return (exact ?? entries.find((entry) => same(entry.projectRootPath)))?.id ?? null;
    } catch (error) {
      log.warn("specs", "Could not list workspaces to open files in", message(error));
      return null;
    }
  }

  async function contractFor(spec: SpecEntry, projectPath: string): Promise<SpecContract | null> {
    const relative = spec.meta.contract;
    if (!relative) return null;
    const fromSpec = approvedOn(spec.meta.approvedBy);
    const empty: SpecContract = { path: relative, exists: false, ops: [], sections: [], approvedOn: fromSpec, commits: [], edits: 0, changes: [], compared: false, uncommitted: false, error: null };
    const where = await resolveIn(projectPath, relative).catch(() => null);
    if (!where) return { ...empty, error: "The contract path leaves the project." };
    if (!where.exists) return empty;
    const read = await readSmall(where.file);
    if (!read) return { ...empty, exists: true, error: "The contract is not a file under 512 KB." };
    const parsed = parseContract(read.text, where.file);
    // The contract's own `approved:` date wins over the spec's: it is when this file was signed off.
    const approved = contractApprovedOn(read.text) ?? fromSpec;
    const out: SpecContract = { ...empty, approvedOn: approved, exists: true, ops: linkOps(parsed.ops, spec), sections: parsed.sections.slice(0, 40) };
    const rel = path.relative(await realpath(projectPath), where.file);
    try {
      out.uncommitted = (await git(projectPath, ["status", "--porcelain=v1", "--", rel])).trim() !== "";
      if (approved) {
        // Every commit of the file, following renames, with the path it had then (from the repo root).
        // Filtered here, not with --since: git stops walking at the first older commit it meets.
        const history = parseFollowLog(await git(projectPath, ["log", "--follow", "--name-only", "--format=%x01%h%x09%cs%x09%s", "-n", "200", "--", rel]));
        // Commits after the approval day. Same-day commits are taken as part of what was approved.
        const after = history.filter((commit) => commit.date > approved);
        out.edits = after.length;
        out.commits = after.slice(0, 10).map(({ sha, date, subject }) => ({ sha, date, subject }));
        // The file as approved: the last commit on or before the approval day. Only what the contract
        // promises (calls, tables, error codes) is compared; rewording and notes do not count.
        const baseline = history.find((commit) => commit.date <= approved);
        if (baseline && (after.length > 0 || out.uncommitted)) {
          const before = await git(projectPath, ["show", `${baseline.sha}:${baseline.file}`]);
          out.changes = shapeChanges(contractShape(before, where.file), contractShape(read.text, where.file)).slice(0, 20);
          out.compared = true;
        }
      }
    } catch (error) {
      log.warn("specs", "Could not read the contract's git history", message(error));
    }
    return out;
  }

  return {
    async linked(api, key) {
      const found = specs.find(key);
      if (!found) return { ok: false, message: "That spec is not on this host any more.", linked: null };
      const { spec, projectPath } = found;
      try {
        const names = specNames(spec);
        const [gapsAt, logAt] = await Promise.all([resolveIn(projectPath, GAPS_FILE), resolveIn(projectPath, CHANGELOG_FILE)]);
        const [gapsText, logText, contract, user, workspaceId] = await Promise.all([
          gapsAt?.exists ? readSmall(gapsAt.file) : Promise.resolve(null),
          logAt?.exists ? readSmall(logAt.file) : Promise.resolve(null),
          contractFor(spec, projectPath),
          gitUser(projectPath),
          workspaceFor(api, projectPath),
        ]);
        const design = await Promise.all(
          designSources(spec).map(async (source) => {
            const found = await firstIn(projectPath, source.tries);
            const relative = found?.relative ?? source.tries[0] ?? source.ref;
            return { path: relative, name: relative.split("/").pop() ?? relative, kind: designKind(relative), ui: source.ui, exists: Boolean(found?.exists) };
          }),
        );
        const changelog = forSpec(logText ? parseChangelog(logText.text) : [], names).sort((a, b) => b.date.localeCompare(a.date));
        return {
          ok: true,
          message: "",
          linked: {
            workspaceId,
            contract,
            design,
            gapsFile: GAPS_FILE,
            gapsExists: Boolean(gapsText),
            gapsEditedAt: gapsText?.editedAt ?? 0,
            gaps: forSpec(gapsText ? parseGaps(gapsText.text) : [], names),
            changelogFile: CHANGELOG_FILE,
            changelogExists: Boolean(logText),
            changelog,
            gitUser: user,
          },
        };
      } catch (error) {
        log.error("specs", "Could not read what the spec links to", error);
        return { ok: false, message: `Could not read the spec's links: ${message(error)}`, linked: null };
      }
    },

    async designFile(key, relative) {
      const found = specs.find(key);
      if (!found) return { ok: false, message: "That spec is not on this host any more.", dataUrl: null, html: null };
      // Only a file the spec itself names: its design list or a path in one of its UI blocks.
      if (!designSources(found.spec).some((source) => source.tries.includes(relative))) return { ok: false, message: "That file is not one the spec names.", dataUrl: null, html: null };
      const where = await resolveIn(found.projectPath, relative).catch(() => null);
      if (!where?.exists) return { ok: false, message: "The design file is missing.", dataUrl: null, html: null };
      try {
        const info = await stat(where.file);
        if (!info.isFile() || info.size > MAX_DESIGN) return { ok: false, message: "The design file is over 4 MB; open it in your editor.", dataUrl: null, html: null };
        const kind = designKind(relative);
        if (kind === "html") {
          const project = found.projectPath;
          const html = await inlineMockup(await readFile(where.file, "utf8"), relative, assetLoader(project));
          return { ok: true, message: "", dataUrl: null, html };
        }
        if (kind !== "image") return { ok: false, message: "Mission Control shows images and HTML mockups.", dataUrl: null, html: null };
        const ext = (relative.split(".").pop() ?? "").toLowerCase();
        const mime = ext === "svg" ? "image/svg+xml" : ext === "jpg" ? "image/jpeg" : `image/${ext}`;
        return { ok: true, message: "", dataUrl: `data:${mime};base64,${(await readFile(where.file)).toString("base64")}`, html: null };
      } catch (error) {
        return { ok: false, message: `Could not read the design file: ${message(error)}`, dataUrl: null, html: null };
      }
    },

    async decide(key, at, heading, decision, editedAt) {
      const found = specs.find(key);
      if (!found) return { ok: false, message: "That spec is not on this host any more." };
      const where = await resolveIn(found.projectPath, GAPS_FILE).catch(() => null);
      if (!where?.exists) return { ok: false, message: `${GAPS_FILE} is gone.` };
      try {
        const info = await stat(where.file);
        if (Math.round(info.mtimeMs) !== editedAt) return { ok: false, message: `${GAPS_FILE} changed since you opened it. Look again.` };
        const text = await readFile(where.file, "utf8");
        const next = setGapDecision(text, at, heading, decision, today());
        if (next === null) return { ok: false, message: "That gap moved or is gone. Look again." };
        await writeAtomic(where.file, next);
        log.info("specs", "Set a known gap's decision", { file: where.file, heading, decision });
        return { ok: true, message: "Decision written to KNOWN-GAPS.md. Not committed." };
      } catch (error) {
        log.error("specs", "Could not write the gap decision", error);
        return { ok: false, message: `Could not write ${GAPS_FILE}: ${message(error)}` };
      }
    },

    async readChangelog(projectPath) {
      const at = await resolveIn(projectPath, CHANGELOG_FILE).catch(() => null);
      if (!at?.exists) return null;
      return (await readSmall(at.file))?.text ?? null;
    },
    async restoreChangelog(projectPath, text) {
      try {
        const at = await resolveIn(projectPath, CHANGELOG_FILE);
        if (!at?.exists) return { ok: false, message: "docs/CHANGELOG.md is gone." };
        await writeAtomic(at.file, text);
        log.info("specs", "Restored the changelog", { file: at.file });
        return { ok: true, message: "" };
      } catch (error) {
        log.error("specs", "Could not restore the changelog", error);
        return { ok: false, message: `Could not write docs/CHANGELOG.md: ${message(error)}` };
      }
    },
    async recordAccepted(key, before, after, note) {
      try {
        const found = specs.find(key);
        if (!found) return;
        const { spec, projectPath } = found;
        const where = await resolveIn(projectPath, CHANGELOG_FILE);
        if (!where) return;
        const specId = specNames(spec)[0] ?? spec.id;
        const user = (await gitUser(projectPath)) ?? "owner";
        const own = readAgentChange(note);
        const firstLine = note.split("\n").map((line) => line.trim()).find((line) => line && !line.startsWith("```")) ?? "Spec updated";
        const block = formatChange({
          date: today(),
          specs: [specId],
          summary: own?.summary ?? firstLine.slice(0, 120),
          affected: own && own.affected.length > 0 ? own.affected : changedIds(before, after, specId),
          before: own?.before || "as before",
          after: own?.after || "see the diff in git",
          why: own?.why || firstLine.slice(0, 240),
          decidedBy: `spec agent, accepted by ${user}`,
        });
        const current = where.exists ? ((await readSmall(where.file))?.text ?? null) : "";
        if (current === null) {
          log.warn("specs", `${CHANGELOG_FILE} is too big to add to; no entry written`);
          return;
        }
        if (!where.exists) {
          const dir = path.dirname(where.file);
          const info = await stat(dir).catch(() => null);
          if (!info?.isDirectory()) {
            log.warn("specs", `No docs folder in ${projectPath}; no changelog entry written`);
            return;
          }
        }
        await writeAtomic(where.file, addChange(current, block));
        log.info("specs", "Added a changelog entry", { file: where.file, spec: specId });
      } catch (error) {
        log.error("specs", "Could not add the changelog entry", error);
      }
    },
  };
}
