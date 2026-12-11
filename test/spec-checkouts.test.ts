import { describe, expect, it } from "vitest";
import { changedFiles, checkoutsByProject } from "../server/specs/checkouts";

describe("checkoutsByProject", () => {
  it("keeps live worktree workspaces per project and the main checkout's branch", () => {
    const out = checkoutsByProject([
      { projectId: "p", projectRootPath: "/r", workspaceDirectory: "/r", workspaceKind: "local_checkout", name: "main", branch: "develop" },
      { projectId: "p", projectRootPath: "/r", workspaceDirectory: "/w/b", workspaceKind: "worktree", name: "b", title: "Billing", branch: "feat/billing", status: "running" },
      { projectId: "p", projectRootPath: "/r", workspaceDirectory: "/w/b", workspaceKind: "worktree", name: "b again", branch: "feat/billing" },
      { projectId: "p", projectRootPath: "/r", workspaceDirectory: "/w/a", workspaceKind: "worktree", name: "auth", branch: "feat/auth", status: "weird" },
      { projectId: "p", projectRootPath: "/r", workspaceDirectory: "/w/old", workspaceKind: "worktree", name: "old", archivingAt: "2026-12-01" },
    ]);
    const p = out.get("p");
    expect(p?.mainBranch).toBe("develop");
    expect(p?.worktrees.map((tree) => [tree.name, tree.path, tree.branch, tree.status])).toEqual([
      ["auth", "/w/a", "feat/auth", null],
      ["Billing", "/w/b", "feat/billing", "running"],
    ]);
  });
});

describe("changedFiles", () => {
  it("names files that are new or read differently, sorted", () => {
    const base = new Map([["a.md", "1"], ["b.md", "2"]]);
    const other = new Map([["b.md", "2!"], ["a.md", "1"], ["0-new.md", "x"]]);
    expect(changedFiles(base, other)).toEqual(["0-new.md", "b.md"]);
  });
});
