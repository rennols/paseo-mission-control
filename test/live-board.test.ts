import { describe, expect, it } from "vitest";
import { activityBars, buildBoard, fileBlocks, filterBoard, needLine } from "../client/board-model";
import { LiveSnapshotSchema, type AgentRow, type NeedsItem } from "../shared/live";
import { InboxSnapshotSchema, QueueSnapshotSchema, type InboxItem, type QueueTask } from "../shared/queue";

const NOW = 1_000 * 60_000;

function agent(id: string, extra: Partial<AgentRow> = {}): AgentRow {
  return {
    id,
    serverId: "self",
    hostLabel: "vm",
    title: `Agent ${id}`,
    provider: "claude",
    workspaceKey: `self:${id}`,
    workspaceName: `ws-${id}`,
    projectName: "shop",
    branch: null,
    parentAgentId: null,
    status: "working",
    since: NOW - 5 * 60_000,
    linesAdded: null,
    linesRemoved: null,
    latestActivity: null,
    lane: [],
    marks: [],
    laneDescription: "",
    now: null,
    nowKind: null,
    helpers: [],
    minutes: [],
    watched: true,
    ...extra,
  };
}

function need(id: string, agentId: string, kind: NeedsItem["kind"] = "permission"): NeedsItem {
  return {
    id,
    agentId,
    agentTitle: `Agent ${agentId}`,
    kind,
    title: "Edit src/cart.js",
    detail: null,
    requests: kind === "permission" ? [{ requestId: "r1", title: "Edit", detail: "src/cart.js" }] : [],
    options: [],
    questionSource: null,
    openedAt: NOW - 60_000,
    resolvedAt: null,
    resolution: null,
    relatedAgentIds: [],
    key: null,
  };
}

function live(agents: AgentRow[], needs: NeedsItem[] = []) {
  return LiveSnapshotSchema.parse({ generatedAt: NOW, self: { serverId: "self", label: "vm" }, hosts: [], agents, needs });
}

function inboxItem(agentId: string, extra: Partial<InboxItem> = {}): InboxItem {
  return {
    id: agentId,
    agentId,
    title: `Agent ${agentId}`,
    provider: "claude",
    workspaceName: `ws-${agentId}`,
    projectName: "api",
    branch: "b",
    baseBranch: "develop",
    cwd: "/w",
    finishedAt: NOW - 3_600_000,
    taskId: null,
    summary: null,
    failedChecks: [],
    checks: [{ command: "npm test", passed: true, line: null }],
    files: [
      { path: "a.ts", added: 10, removed: 2, untracked: false, deleted: false },
      { path: "b.ts", added: 40, removed: 0, untracked: false, deleted: false },
    ],
    linesAdded: 50,
    linesRemoved: 2,
    uncommitted: true,
    commitsAhead: 0,
    diffExcerpt: "",
    diffTruncated: false,
    viewed: [],
    comments: [],
    round: 1,
    reviewedTree: null,
    sinceReview: [],
    ready: true,
    blockers: [],
    state: "open",
    prUrl: null,
    resolvedAt: null,
    resolution: null,
    ...extra,
  };
}

function task(id: string, extra: Partial<QueueTask> = {}): Partial<QueueTask> {
  return { id, title: `Task ${id}`, prompt: "p", projectId: null, projectName: "shop", projectPath: "/p", baseRef: null, profileKey: "k", profileLabel: "Claude", state: "queued", createdAt: 1, ...extra };
}

describe("buildBoard", () => {
  it("puts each agent in exactly one column, Needs you first", () => {
    const board = buildBoard(
      live([agent("a"), agent("b"), agent("c", { status: "idle" }), agent("d", { status: "idle" }), agent("e", { status: "idle" }), agent("kid", { parentAgentId: "a" })], [need("n1", "b")]),
      null,
      InboxSnapshotSchema.parse({
        generatedAt: NOW,
        hostLabel: "vm",
        items: [inboxItem("c"), inboxItem("b")],
        prs: [{ url: "https://github.com/o/r/pull/7", number: 7, agentId: "d", title: "D", cwd: "/w", openedAt: NOW - 1000, state: "open" }],
      }),
    );
    expect(board.needs.map((card) => card.agentId)).toEqual(["b"]);
    expect(board.working.map((card) => card.agentId)).toEqual(["a"]);
    expect(board.working[0]!.workers).toBe(1);
    expect(board.review.map((card) => card.item.agentId)).toEqual(["c"]);
    expect(board.pr.map((card) => card.pr.number)).toEqual([7]);
    expect(board.done.map((row) => row.agentId)).toEqual(["e"]);
    expect(board.projects).toEqual(["api", "shop"]);
  });

  it("orders queued tasks by when they start and says what blocked steps wait for", () => {
    const queue = QueueSnapshotSchema.parse({
      generatedAt: NOW,
      hostLabel: "vm",
      dispatcherReady: true,
      slotLimit: 3,
      unattendedStopMinutes: 60,
      holders: [],
      tasks: [task("t2"), task("t1")],
      plans: [
        {
          plan: { id: "p", name: "specs", projectName: "shop", folder: "specs", createdAt: 1 },
          steps: [
            { task: task("s2", { step: "02", title: "Cart", state: "running" }), status: "running", note: null, blocks: 0 },
            { task: task("s3", { step: "03", title: "Billing", dependsOn: ["s2"] }), status: "waiting", note: null, blocks: 0 },
          ],
        },
      ],
      readyOrder: ["t1", "t2"],
      projects: [],
      profiles: [],
      catalogError: null,
    });
    const board = buildBoard(live([]), queue, null);
    expect(board.queued.map((card) => [card.title, card.place, card.after])).toEqual([
      ["Task t1", 1, []],
      ["Task t2", 2, []],
      ["03 Billing", null, ["02"]],
    ]);
  });

  it("filters by project but keeps Done", () => {
    const board = buildBoard(live([agent("a"), agent("b", { projectName: "api" }), agent("c", { status: "idle", projectName: "api" })]), null, null);
    const shop = filterBoard(board, "shop");
    expect(shop.working.map((card) => card.agentId)).toEqual(["a"]);
    expect(shop.done).toHaveLength(1);
  });
});

describe("activityBars", () => {
  it("draws one bar per minute, edits and repeated errors marked", () => {
    const minutes: Array<[number, number]> = Array.from({ length: 30 }, () => [0, 0]);
    minutes[28] = [4, 1];
    minutes[29] = [2, 0];
    const bars = activityBars({ minutes, lane: [], marks: [{ kind: "repeat", at: NOW - 30_000 }] }, NOW);
    expect(bars).toHaveLength(30);
    expect(bars[28]).toEqual({ kind: "edit", height: 1 });
    expect(bars[29]!.kind).toBe("error");
    expect(bars[0]).toEqual({ kind: "none", height: 0 });
  });

  it("uses the lane for agents on other hosts, and shows waiting minutes", () => {
    const bars = activityBars(
      { minutes: [], lane: [{ kind: "working", from: NOW - 10 * 60_000, to: NOW - 5 * 60_000 }, { kind: "waiting", from: NOW - 5 * 60_000, to: NOW }], marks: [] },
      NOW,
    );
    expect(bars[21]!.kind).toBe("call");
    expect(bars[27]!.kind).toBe("wait");
    expect(bars[5]!.kind).toBe("none");
  });
});

describe("card helpers", () => {
  it("merges small files into one block past 12", () => {
    const files = Array.from({ length: 15 }, (_, i) => ({ path: `f${i}`, added: 15 - i, removed: 0, untracked: false, deleted: false }));
    const blocks = fileBlocks(files);
    expect(blocks).toHaveLength(12);
    expect(blocks[0]).toEqual([15, 0]);
    expect(blocks[11]).toEqual([4 + 3 + 2 + 1, 0]);
  });

  it("says why a card needs you in plain words", () => {
    expect(needLine(need("1", "a"))).toBe("Wants your approval");
    expect(needLine(need("2", "a", "question"))).toBe("Asks you");
  });
});
