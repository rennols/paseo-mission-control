import { describe, expect, it } from "vitest";
import { createSpecChat, proposalId } from "../server/specs/agent";
import type { SpecChat } from "../shared/specs";

const before = "---\nid: SPEC-1205\n---\n# Labels\n\n| AC-01 | Shows a label | FR-01 | test |\n";
const after = "---\nid: SPEC-1205\n---\n# Labels\n\n| AC-01 | Shows a label within 1 s | FR-01 | test |\n";

function setup() {
  const files: Record<string, string> = { spec: before, changelog: "# Changelog\n" };
  let edited = 1;
  const state = { specAgents: { k: "agent-1" } as Record<string, string>, discardedProposals: {} as Record<string, string>, specSnapshots: {} as Record<string, { spec: string; changelog: string | null; root: string; at: number }> };
  const sent: string[] = [];
  const spec = { id: "SPEC-1205", title: "Labels", path: "docs/specs/x.md", projectId: "p", agentId: null, meta: { specId: "SPEC-1205" } };
  const specs = {
    find: () => ({ spec, projectPath: "/p", projectName: "p" }),
    read: async () => ({ ok: true, message: "", text: files.spec, editedAt: edited }),
    save: async (_p: string, _r: string, text: string, at: number) => {
      if (at !== edited) return { ok: false, message: "changed" };
      files.spec = text;
      edited += 1;
      return { ok: true, message: "Saved" };
    },
  };
  const api = {
    agents: {
      ref: () => ({
        send: async (text: string) => {
          sent.push(text);
        },
        timeline: { refetch: async () => ({ entries: [] }), subscribe: () => ({ release: () => undefined }) },
      }),
    },
  };
  const chat = createSpecChat({
    specs: specs as never,
    reviews: {} as never,
    catalog: {} as never,
    registry: { get: () => undefined } as never,
    store: { state, changed: () => undefined } as never,
    log: { info: () => undefined, warn: () => undefined, error: () => undefined } as never,
    now: () => 5,
    changelog: {
      read: async () => files.changelog,
      restore: async (_root, text) => {
        files.changelog = text;
        return { ok: true, message: "" };
      },
    },
  });
  let last: SpecChat | null = null;
  chat.watch(api as never, "k", "spec", (view) => {
    last = view;
  });
  return { chat, api, files, state, sent, view: () => last as SpecChat | null, edit: () => { files.spec = after; files.changelog = "# Changelog\n- AC-01 within 1 s. Decided by: owner\n"; edited += 1; } };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("spec agent edits through the project's skills", () => {
  it("keeps a copy before a message and shows the agent's edit with Accept", async () => {
    const t = setup();
    await t.chat.send(t.api as never, "k", "spec", "Fix AC-01");
    expect(t.sent).toEqual(["Fix AC-01"]);
    expect(t.state.specSnapshots.k?.spec).toBe(before);
    t.edit();
    const result = await t.chat.accept("k", "nope", 0);
    expect(result.ok).toBe(false);
    // The timeline refetch is what reads the edit; drive it through a second watch.
    t.chat.watch(t.api as never, "k", "spec", () => undefined);
    await tick();
    await tick();
    const id = proposalId(after);
    const accepted = await t.chat.accept("k", id, 0);
    expect(accepted.ok).toBe(true);
    expect(t.state.specSnapshots.k).toBeUndefined();
    expect(t.files.spec).toBe(after);
  });

  it("Undo writes the spec and changelog back", async () => {
    const t = setup();
    await t.chat.send(t.api as never, "k", "spec", "Fix AC-01");
    t.edit();
    t.chat.watch(t.api as never, "k", "spec", () => undefined);
    await tick();
    await tick();
    const result = await t.chat.discard("k", proposalId(after));
    expect(result).toMatchObject({ ok: true });
    expect(result.message).toContain("CHANGELOG");
    expect(t.files.spec).toBe(before);
    expect(t.files.changelog).toBe("# Changelog\n");
    expect(t.state.specSnapshots.k).toBeUndefined();
  });

  it("Undo refuses when the spec moved on since the diff", async () => {
    const t = setup();
    await t.chat.send(t.api as never, "k", "spec", "Fix AC-01");
    t.edit();
    t.chat.watch(t.api as never, "k", "spec", () => undefined);
    await tick();
    await tick();
    t.files.spec = after + "\nmore\n";
    const result = await t.chat.discard("k", proposalId(after));
    expect(result.ok).toBe(false);
    expect(t.files.changelog).toContain("Decided by");
  });
});
