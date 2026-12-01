/**
 * Follows PRs opened from the Review inbox until they are merged or closed.
 *
 * Touches processes and the network on your machine: runs `gh pr view <url> --json …` (network:
 * GitHub, with the `gh` login you already have). Read-only: it never pushes, comments, merges or
 * re-runs anything. Runs when the Review tab opens and every few minutes while a PR is open; never
 * inside a hook handler. No credentials are read or stored by the plugin.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import type { TrackedPr } from "../../shared/queue";

const GH_TIMEOUT_MS = 30_000;

export type PrStatus = Pick<TrackedPr, "number" | "state" | "checks" | "failedChecks" | "review">;

interface RollupEntry {
  __typename?: string;
  name?: string;
  context?: string;
  status?: string;
  conclusion?: string;
  state?: string;
}

const FAILED = new Set(["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"]);
const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

/** Reads `gh pr view --json number,state,reviewDecision,statusCheckRollup` output. */
export function parsePrView(json: string): PrStatus {
  const data = JSON.parse(json) as { number?: number; state?: string; reviewDecision?: string; statusCheckRollup?: RollupEntry[] };
  const state = data.state === "MERGED" ? "merged" : data.state === "CLOSED" ? "closed" : data.state === "OPEN" ? "open" : "unknown";
  const failedChecks: string[] = [];
  let pending = false;
  let any = false;
  for (const entry of data.statusCheckRollup ?? []) {
    any = true;
    const name = entry.name ?? entry.context ?? "check";
    if (entry.__typename === "StatusContext" || (entry.state && !entry.status)) {
      const value = (entry.state ?? "").toUpperCase();
      if (FAILED.has(value)) failedChecks.push(name);
      else if (!PASSED.has(value)) pending = true;
      continue;
    }
    if ((entry.status ?? "").toUpperCase() !== "COMPLETED") pending = true;
    else if (FAILED.has((entry.conclusion ?? "").toUpperCase())) failedChecks.push(name);
  }
  const checks = failedChecks.length > 0 ? "failing" : pending ? "pending" : any ? "passing" : "none";
  const review =
    data.reviewDecision === "APPROVED" ? "approved" : data.reviewDecision === "CHANGES_REQUESTED" ? "changes_requested" : data.reviewDecision === "REVIEW_REQUIRED" ? "review_required" : "none";
  return { number: typeof data.number === "number" ? data.number : null, state, checks, failedChecks, review };
}

export function prNumber(url: string): number | null {
  const match = /\/pull\/(\d+)/.exec(url);
  return match ? Number(match[1]) : null;
}

/** One `gh pr view` for the PR's URL, run from its worktree when it still exists. */
export function readPr(url: string, cwd: string): Promise<PrStatus> {
  return new Promise((resolve, reject) => {
    execFile(
      "gh",
      ["pr", "view", url, "--json", "number,state,reviewDecision,statusCheckRollup"],
      { cwd: existsSync(cwd) ? cwd : homedir(), timeout: GH_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, windowsHide: true, env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } },
      (error, stdout, stderr) => {
        if (error) {
          const code = (error as NodeJS.ErrnoException).code;
          reject(new Error(code === "ENOENT" ? "gh is not installed on this host" : String(stderr || "").trim().split("\n").slice(-1)[0] || error.message));
          return;
        }
        try {
          resolve(parsePrView(stdout));
        } catch (parseError) {
          reject(parseError instanceof Error ? parseError : new Error(String(parseError)));
        }
      },
    );
  });
}
