import { describe, expect, it, vi } from "vitest";
import { createPaseoAdapter } from "../server/paseo/adapter";
import { DEFAULT_LAYOUT_SETTINGS } from "../shared/layout";

function fakeServer() {
  const hooks = new Map<string, (payload: unknown, context: unknown) => Promise<unknown>>();
  const server = {
    addHook: (name: string, handler: (payload: unknown, context: unknown) => Promise<unknown>) => {
      hooks.set(name, handler);
      return () => hooks.delete(name);
    },
    registerSettings: vi.fn(),
    handle: vi.fn(),
  };
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { hooks, server, log };
}

describe("Specs only", () => {
  it("is on by default", () => {
    expect(DEFAULT_LAYOUT_SETTINGS.specsOnly).toBe(true);
  });

  it("a paused feature's hook handler does not run, and runs again when resumed", async () => {
    const { hooks, server, log } = fakeServer();
    const adapter = createPaseoAdapter(server as never, log as never);
    const handler = vi.fn(async () => undefined);
    adapter.addHook("agent.turn.after", "watchdog", handler as never);
    const run = () => hooks.get("agent.turn.after")!({ agent: { id: "a" } }, { paseo: {} });

    adapter.setPaused("watchdog", true);
    expect(adapter.isPaused("watchdog")).toBe(true);
    await run();
    expect(handler).not.toHaveBeenCalled();

    adapter.setPaused("watchdog", false);
    await run();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("pausing one feature leaves the others running", async () => {
    const { hooks, server, log } = fakeServer();
    const adapter = createPaseoAdapter(server as never, log as never);
    const summary = vi.fn(async () => undefined);
    adapter.addHook("agent.turn.before", "summary", summary as never);
    adapter.setPaused("watchdog", true);
    await hooks.get("agent.turn.before")!({ agent: { id: "a" } }, { paseo: {} });
    expect(summary).toHaveBeenCalledTimes(1);
  });
});
