import { describe, expect, it } from "vitest";
import type { QueueTask } from "../shared/queue";
import { nextTask, pruneHistory, KEEP_HISTORY_MS } from "../server/queue/model";
import {
  sortSpecFiles,
  OUTCOME_GRACE_MS,
  baseRefFor,
  describeNext,
  dependents,
  planSpecs,
  planSteps,
  readFrontMatter,
  specPrompt,
  specTitle,
  stepLabel,
  stepStates,
  type PlanContext,
  type TurnOutcome,
} from "../server/queue/plan";

const T0 = 1_700_000_000_000;

function task(id: string, partial: Partial<QueueTask> = {}): QueueTask {
  return {
    id,
    title: `Spec ${id}`,
    prompt: `do ${id}`,
    projectId: "prj",
    projectName: "repo",
    projectPath: "/repo",
    baseRef: "develop",
    profileKey: "provider:claude",
    profileLabel: "Claude defaults",
    state: "queued",
    createdAt: T0,
    attempt: 1,
    startedAt: null,
    finishedAt: null,
    startedBy: null,
    overLimit: false,
    agentId: null,
    workspaceId: null,
    lastChangeAt: null,
    outcome: null,
    planId: "plan",
    step: id,
    specPath: `specs/${id}.md`,
    dependsOn: [],
    branch: null,
    skipped: false,
    uncommitted: false,
    ...partial,
  };
}

function done(id: string, partial: Partial<QueueTask> = {}): QueueTask {
  return task(id, { state: "finished", agentId: `agent-${id}`, startedAt: T0, finishedAt: T0 + 60_000, branch: `branch-${id}`, ...partial });
}

function context(partial: Partial<PlanContext> & { outcomes?: Record<string, TurnOutcome> } = {}): PlanContext {
  const outcomes = partial.outcomes ?? {};
  return {
    now: partial.now ?? T0 + 10 * 60_000,
    outcome: partial.outcome ?? ((t) => outcomes[t.id] ?? { failedChecks: [], question: null }),
    busy: partial.busy ?? (() => false),
    inReview: partial.inReview ?? (() => false),
  };
}

const spec = (file: string, head = "") => ({ file, head });

describe("reading a spec folder", () => {
  it("orders files naturally and makes each spec wait for the one before it", () => {
    const plan = planSpecs([spec("10-ten.md"), spec("2-two.md"), spec("1-one.md")]);
    expect(plan.errors).toEqual([]);
    expect(plan.specs.map((s) => s.step)).toEqual(["1", "2", "10"]);
    expect(plan.specs.map((s) => s.after)).toEqual([[], [0], [1]]);
  });

  it("reads after: by label, number, file name and stem, and after: none runs in parallel", () => {
    const plan = planSpecs([
      spec("01-auth.md"),
      spec("02-db.md", "---\nafter: none\n---\n# Database"),
      spec("03-api.md", "---\nafter: [1, 02-db]\ntitle: \"The API\"\n---\n"),
      spec("04-ui.md", "---\nafter: 03-api.md\n---\n"),
    ]);
    expect(plan.errors).toEqual([]);
    expect(plan.specs.map((s) => s.after)).toEqual([[], [], [0, 1], [2]]);
    expect(plan.specs[1]?.title).toBe("Database");
    expect(plan.specs[2]?.title).toBe("The API");
    expect(plan.warnings[0]).toContain("03 waits for 01, 02 but starts from 02's branch only");
  });

  it("refuses unknown references, self references, duplicate steps and cycles", () => {
    expect(planSpecs([spec("01-a.md"), spec("02-b.md", "---\nafter: 9\n---")]).errors[0]).toContain('"after: 9" matches no spec');
    expect(planSpecs([spec("01-a.md", "---\nafter: 01\n---")]).errors[0]).toContain("waits for itself");
    expect(planSpecs([spec("01-a.md"), spec("01-b.md")]).errors[0]).toContain("both have step 01");
    const cycle = planSpecs([spec("01-a.md", "---\nafter: 02\n---"), spec("02-b.md")]);
    expect(cycle.errors[0]).toContain("wait for each other");
    expect(planSpecs([]).errors[0]).toContain("No .md files");
  });

  it("finds titles and labels", () => {
    expect(stepLabel("03-billing.md")).toBe("03");
    expect(stepLabel("billing.md")).toBe("billing");
    expect(stepLabel("SPEC-1102-feature-flags.md")).toBe("1102");
    expect(sortSpecFiles([{ file: "SPEC-1102-b.md" }, { file: "SPEC_1301_c.md" }, { file: "SPEC-1101-a.md" }]).map((f) => f.file)).toEqual(["SPEC-1101-a.md", "SPEC-1102-b.md", "SPEC_1301_c.md"]);
    expect(specTitle("SPEC-1102-feature-flags.md", "")).toBe("feature flags");
    expect(specTitle("03-add-billing.md", "")).toBe("add billing");
    expect(specTitle("03.md", "Intro\n## Billing page\n")).toBe("Billing page");
    expect(readFrontMatter("no front matter").after).toBeNull();
    expect(readFrontMatter("---\nafter:\n---").after).toEqual([]);
  });

  it("writes a prompt that names the file and inlines the text only when asked", () => {
    const prompt = specPrompt({ specPath: "specs/02.md", step: "02", index: 1, total: 10, planName: "specs", buildsOn: [{ step: "01", specPath: "specs/01.md" }], inlineText: null });
    expect(prompt).toContain("Implement the spec in `specs/02.md`");
    expect(prompt).toContain("2 of 10");
    expect(prompt).toContain("already has the work for `specs/01.md`");
    expect(prompt).toContain("commit your work on this branch");
    expect(prompt).not.toContain("here is its text");
    expect(specPrompt({ specPath: "s.md", step: "s", index: 0, total: 1, planName: "p", buildsOn: [], inlineText: "BODY" })).toContain("BODY");
  });
});

describe("where a step stands", () => {
  it("waits while the step before it runs, then is ready once it finished cleanly", () => {
    const tasks = [task("01", { state: "running", agentId: "agent-01" }), task("02", { dependsOn: ["01"] })];
    expect(stepStates(tasks, context()).get("02")).toMatchObject({ status: "waiting", note: "Waits for 01" });
    tasks[0] = done("01");
    expect(stepStates(tasks, context()).get("02")?.status).toBe("ready");
  });

  it("starts only ready steps, in queue order, and lets independent steps through", () => {
    const tasks = [task("01", { state: "running" }), task("02", { dependsOn: ["01"] }), task("03")];
    const states = stepStates(tasks, context());
    expect(nextTask(tasks, (t) => states.get(t.id)?.status === "ready")?.id).toBe("03");
  });

  it("holds the dependents of a failed, stopped or red step, and only those", () => {
    for (const parent of [
      task("01", { state: "failed", outcome: "Failed after 3 min: boom" }),
      task("01", { state: "stopped", outcome: "Stopped by the watchdog" }),
      done("01"),
    ]) {
      const tasks = [parent, task("02", { dependsOn: ["01"] }), task("03", { dependsOn: ["02"] }), task("04")];
      const states = stepStates(tasks, context({ outcomes: { "01": { failedChecks: ["npm test"], question: null } } }));
      expect(states.get("01")).toMatchObject({ status: "held", own: true });
      expect(states.get("02")).toMatchObject({ status: "blocked", own: false, note: "Blocked by 01, which needs you", rootIds: ["01"] });
      expect(states.get("03")).toMatchObject({ status: "blocked", note: "Blocked by 01, which needs you", rootIds: ["01"] });
      expect(states.get("04")?.status).toBe("ready");
      expect(planSteps(tasks, tasks, states)[0]?.blocks).toBe(2);
    }
  });

  it("says why a finished step is held", () => {
    const tasks = [done("01"), task("02", { dependsOn: ["01"] })];
    expect(stepStates(tasks, context({ outcomes: { "01": { failedChecks: ["npm test", "tsc"], question: null } } })).get("01")?.note).toBe("Failed checks: npm test; tsc");
    expect(stepStates(tasks, context({ outcomes: { "01": { failedChecks: [], question: "Which DB?" } } })).get("01")?.note).toContain("Ended with a question");
    expect(stepStates([done("01", { uncommitted: true }), tasks[1] as QueueTask], context()).get("01")?.note).toContain("uncommitted changes");
  });

  it("unblocks when the step is marked done, even if it failed", () => {
    const tasks = [task("01", { state: "failed", skipped: true }), task("02", { dependsOn: ["01"] })];
    const states = stepStates(tasks, context());
    expect(states.get("01")).toMatchObject({ status: "done", note: "Marked done" });
    expect(states.get("02")?.status).toBe("ready");
  });

  it("waits for the turn summary for a short while, then goes ahead without one", () => {
    const tasks = [done("01"), task("02", { dependsOn: ["01"] })];
    const pending = { outcome: (): TurnOutcome => "pending" };
    expect(stepStates(tasks, context({ ...pending, now: T0 + 60_000 + 1000 })).get("02")?.status).toBe("waiting");
    expect(stepStates(tasks, context({ ...pending, now: T0 + 60_000 + OUTCOME_GRACE_MS })).get("02")?.status).toBe("ready");
  });

  it("waits while the step's agent works again in its chat", () => {
    const tasks = [done("01"), task("02", { dependsOn: ["01"] })];
    const states = stepStates(tasks, context({ busy: (id) => id === "agent-01" }));
    expect(states.get("01")).toMatchObject({ status: "running", note: "Working again in its chat" });
    expect(states.get("02")?.status).toBe("waiting");
  });

  it("shows Review while the finished step's changes are in the inbox", () => {
    const states = stepStates([done("01")], context({ inReview: () => true }));
    expect(states.get("01")?.status).toBe("review");
  });

  it("treats a cleared dependency as met", () => {
    expect(stepStates([task("02", { dependsOn: ["gone"] })], context()).get("02")?.status).toBe("ready");
  });
});

describe("branches and history", () => {
  it("branches off the last dependency with a branch, else the plan's base", () => {
    const tasks = [done("01"), done("02", { branch: null }), task("03", { dependsOn: ["01", "02"] }), task("04")];
    expect(baseRefFor(tasks[2] as QueueTask, tasks)).toBe("branch-01");
    expect(baseRefFor(tasks[3] as QueueTask, tasks)).toBe("develop");
  });

  it("lists everything that waits on a step", () => {
    const tasks = [done("01"), task("02", { dependsOn: ["01"] }), task("03", { dependsOn: ["02"] }), task("04")];
    expect(dependents(tasks, "01").map((t) => t.id)).toEqual(["02", "03"]);
  });

  it("keeps old finished steps that queued steps still wait on", () => {
    const old = T0 - KEEP_HISTORY_MS - 1;
    const tasks = [done("01", { finishedAt: old }), done("x", { finishedAt: old }), task("02", { dependsOn: ["01"] })];
    expect(pruneHistory(tasks, T0)).toBe(true);
    expect(tasks.map((t) => t.id)).toEqual(["01", "02"]);
  });
});

describe("what starts next", () => {
  const slots = { busy: 0, limit: 3, dispatcherReady: true };
  it("names the first ready task, or says it waits for a slot", () => {
    const tasks = [task("01"), task("02", { dependsOn: ["01"] })];
    const states = stepStates(tasks, context());
    expect(describeNext(tasks, states, slots)).toMatchObject({ tone: "go", readyOrder: ["01"] });
    expect(describeNext(tasks, states, { ...slots, busy: 3 }).text).toBe("01 Spec 01 starts next, when one of the 3 busy slots frees up.");
  });
  it("says what a waiting step waits for", () => {
    const tasks = [task("01", { state: "running" }), task("02", { dependsOn: ["01"] })];
    expect(describeNext(tasks, stepStates(tasks, context()), slots).text).toBe("02 Spec 02 starts when 01 finishes.");
  });
  it("says which step blocks everything", () => {
    const tasks = [task("01", { state: "failed" }), task("02", { dependsOn: ["01"] }), task("03", { dependsOn: ["02"] })];
    const next = describeNext(tasks, stepStates(tasks, context()), slots);
    expect(next.tone).toBe("blocked");
    expect(next.text).toContain("2 queued steps are blocked by 01 Spec 01");
  });
  it("names every step that needs you", () => {
    const tasks = [task("01", { state: "failed" }), task("02", { state: "stopped", dependsOn: [] }), task("03", { dependsOn: ["01", "02"] })];
    const states = stepStates(tasks, context());
    expect(states.get("03")).toMatchObject({ status: "blocked", note: "Blocked by 01 and 02, which need you", rootIds: ["01", "02"] });
    expect(describeNext(tasks, states, slots).text).toContain("blocked by 01 Spec 01 and 1 other step");
  });
  it("is idle with nothing queued", () => {
    expect(describeNext([], new Map(), slots).tone).toBe("idle");
  });
});
