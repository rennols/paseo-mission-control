import { describe, expect, it } from "vitest";
import type { PlanView, QueueSnapshot, QueueTask, StepStatus } from "../shared/queue";
import { glyphSvg, layoutMetro, metroSvg, ringSvg, stripSvg, type ArtPalette, type MetroStop } from "../client/queue-art";
import { buildBoard, planFocus, planProgress, taskStatus } from "../client/queue-board-model";

const PALETTE: ArtPalette = {
  done: "#2f7a4b",
  review: "#a86c16",
  held: "#c0392b",
  blocked: "#a3a39b",
  running: "#2f64c9",
  ready: "#2f64c9",
  waiting: "#a3a39b",
  line: "#dcdbd5",
  doneLine: "rgba(47, 122, 75, 0.55)",
  bg: "#f7f7f5",
  fg: "#1d1d1b",
  muted: "#7a7a72",
  select: "#efeeea",
  onFill: "#ffffff",
};

function task(id: string, partial: Partial<QueueTask> = {}): QueueTask {
  return {
    id,
    title: `Spec ${id}`,
    prompt: `do ${id}`,
    projectId: "prj",
    projectName: "web-app",
    projectPath: "/repo",
    baseRef: null,
    profileKey: "provider:claude",
    profileLabel: "Claude defaults",
    state: "queued",
    createdAt: 0,
    attempt: 1,
    startedAt: null,
    finishedAt: null,
    startedBy: null,
    overLimit: false,
    agentId: null,
    workspaceId: null,
    lastChangeAt: null,
    outcome: null,
    planId: null,
    step: null,
    specPath: null,
    dependsOn: [],
    branch: null,
    skipped: false,
    uncommitted: false,
    ...partial,
  };
}

function stop(id: string, status: StepStatus, dependsOn: string[] = []): MetroStop {
  return { id, label: id, title: `Spec ${id}`, status, dependsOn };
}

// The ten-spec example from the design: two chains, two loners, and 09 joining 04 and 08.
const TEN: MetroStop[] = [
  stop("01", "done"),
  stop("02", "review", ["01"]),
  stop("03", "held", ["02"]),
  stop("04", "blocked", ["03"]),
  stop("05", "done"),
  stop("06", "running", ["05"]),
  stop("07", "running"),
  stop("08", "waiting", ["06"]),
  stop("09", "blocked", ["04", "08"]),
  stop("10", "ready"),
];

describe("metro layout", () => {
  it("puts chains on lines, joins on the first parent's line, and loners on their own lines", () => {
    const places = Object.fromEntries(layoutMetro(TEN).map((place) => [place.id, [place.col, place.row]]));
    expect(places).toEqual({
      "01": [0, 0],
      "02": [1, 0],
      "03": [2, 0],
      "04": [3, 0],
      "05": [0, 1],
      "06": [1, 1],
      "07": [0, 2],
      "08": [2, 1],
      "09": [4, 0],
      "10": [0, 3],
    });
  });

  it("branches a second child of the same parent onto a new line", () => {
    const places = layoutMetro([stop("a", "done"), stop("b", "ready", ["a"]), stop("c", "ready", ["a"])]);
    expect(places.map((place) => [place.id, place.col, place.row])).toEqual([
      ["a", 0, 0],
      ["b", 1, 0],
      ["c", 1, 1],
    ]);
  });

  it("ignores unknown parents and survives a cycle", () => {
    const places = layoutMetro([stop("a", "waiting", ["gone"]), stop("b", "waiting", ["c"]), stop("c", "waiting", ["b"])]);
    expect(places).toHaveLength(3);
    expect(places[0]).toEqual({ id: "a", col: 0, row: 0 });
  });

  it("draws one stop per step, a join curve, dotted blocked links and the selected highlight", () => {
    const map = metroSvg(PALETTE, TEN, "03");
    expect(map.points).toHaveLength(10);
    expect(map.svg.startsWith("<svg")).toBe(true);
    expect(map.svg).toContain(" C"); // 08 → 09 joins with a curve
    expect(map.svg).toContain('stroke-dasharray="1 10"'); // into blocked stops
    expect(map.svg).toContain("<rect"); // selection
    expect(map.svg).not.toMatch(/<script|<style|<foreignObject|on\w+=/);
    expect(new TextEncoder().encode(map.svg).byteLength).toBeLessThan(64 * 1024);
  });

  it("escapes titles", () => {
    const map = metroSvg(PALETTE, [{ ...stop("01", "ready"), title: `<b>"x" & y</b>` }], null);
    expect(map.svg).toContain("&lt;b&gt;&quot;x&quot; &amp; y");
  });
});

describe("small drawings", () => {
  it("draws a distinct shape per status", () => {
    const statuses: StepStatus[] = ["done", "review", "held", "blocked", "running", "ready", "waiting"];
    const shapes = new Set(statuses.map((status) => glyphSvg(PALETTE, status, 18)));
    expect(shapes.size).toBe(statuses.length);
  });

  it("draws a strip sized to its stops and a ring with its count", () => {
    const strip = stripSvg(PALETTE, ["done", "running", "waiting"]);
    expect(strip.width).toBe(3 * 26 + 4);
    expect(ringSvg(PALETTE, 3, 10, 34)).toContain(">3/10<");
    expect(ringSvg(PALETTE, 0, 5, 34)).not.toContain("stroke-dasharray");
  });
});

describe("board model", () => {
  const plan = (steps: PlanView["steps"]): PlanView => ({ plan: { id: "p1", name: "checkout-v2", projectName: "web-app", folder: "specs", createdAt: 0 }, steps });
  const snapshot = (partial: Partial<QueueSnapshot>): QueueSnapshot => ({
    generatedAt: 0,
    hostLabel: "vm",
    dispatcherReady: true,
    slotLimit: 3,
    unattendedStopMinutes: 60,
    holders: [],
    tasks: [],
    plans: [],
    nextUp: { text: "", tone: "idle" },
    readyOrder: [],
    projects: [],
    profiles: [],
    catalogError: null,
    ...partial,
  });

  it("maps single task states to step shapes", () => {
    expect(taskStatus(task("a"), ["a"])).toBe("ready");
    expect(taskStatus(task("a"), [])).toBe("waiting");
    expect(taskStatus(task("a", { state: "running" }), [])).toBe("running");
    expect(taskStatus(task("a", { state: "finished" }), [])).toBe("done");
    expect(taskStatus(task("a", { state: "stopped" }), [])).toBe("held");
  });

  it("groups plans and tasks by project and lists what needs you, most blocking first", () => {
    const s1 = task("s1", { planId: "p1", step: "01", state: "finished" });
    const s2 = task("s2", { planId: "p1", step: "02", state: "failed", dependsOn: ["s1"] });
    const s3 = task("s3", { planId: "p1", step: "03", dependsOn: ["s2"] });
    const view = plan([
      { task: s1, status: "done", note: null, blocks: 0 },
      { task: s2, status: "held", note: "Failed", blocks: 1 },
      { task: s3, status: "blocked", note: "Blocked by 02", blocks: 0 },
    ]);
    const board = buildBoard(
      snapshot({
        plans: [view],
        tasks: [task("t1", { state: "stopped", projectId: "api", projectName: "api" }), task("t2", { projectId: "api", projectName: "api" })],
        readyOrder: ["t2"],
      }),
    );
    expect(board.projects.map((project) => project.name)).toEqual(["web-app", "api"]);
    expect(board.projects[1]?.tasks.map((item) => item.status)).toEqual(["held", "ready"]);
    expect(board.needsYou.map((item) => item.task.id)).toEqual(["s2", "t1"]);
    expect(board.dependents.get("s2")).toEqual(["s3"]);
    expect(planProgress(view)).toEqual({ done: 1, total: 3 });
    expect(planFocus(view)?.task.id).toBe("s2");
  });
});
