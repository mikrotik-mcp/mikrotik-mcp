import { test, afterEach, expect, vi } from "vite-plus/test";
import { defaults } from "../src/embeddings/settings";
import { beginMemorySetup, allowToolCalls } from "../src/embeddings/startup";
import { memoryWaitResult, waitingForMemory } from "../src/embeddings/setup";

const state = vi.hoisted(() => ({
  store: vi.fn(),
  catalog: vi.fn(),
  settings: vi.fn(),
  tools: vi.fn(),
  config: vi.fn(),
  notify: vi.fn(),
}));
vi.mock("../src/core/runtime", () => ({ getConfig: state.config, onConfigChanged: vi.fn() }));
vi.mock("../src/embeddings/events", () => ({
  observeIndex: (fn: () => void) => {
    state.notify.mockImplementation(fn);
    return () => state.notify.mockReset();
  },
  notifyIndex: vi.fn(),
}));
vi.mock("../src/memory/accessor", () => ({ getMemoryStore: state.store }));
vi.mock("../src/embeddings/runtime", () => ({ catalog: state.catalog, settings: state.settings }));
vi.mock("../src/core/tool-semantic", () => ({ toolIndexStatus: state.tools }));

afterEach(() => {
  allowToolCalls();
  vi.resetAllMocks();
});

function configure(dashboard = true) {
  const config = {
    memory: { enabled: true },
    dashboard: { enabled: dashboard },
    mcp: { semanticSearch: true },
  };
  state.config.mockReturnValue(config);
  state.settings.mockReturnValue({ ...defaults, rerank: false });
  state.catalog.mockReturnValue([{ key: "bge", installed: true }]);
  state.tools.mockReturnValue({ status: "ready" });
  const index = {
    ready: true,
    paused: false,
    generations: [{ state: "active", failed: 0, pending: 0 }],
  };
  state.store.mockResolvedValue({ index: { status: () => index } });
  return { config, index };
}
test("disabled or lexical memory never delays a tool", () => {
  const { config } = configure();
  config.memory.enabled = false;
  beginMemorySetup();
  config.memory.enabled = true;
  state.settings.mockReturnValue({ ...defaults, mode: "lexical", images: false });
  beginMemorySetup();
  expect(waitingForMemory()).toBe(false);
  expect(state.store).not.toHaveBeenCalled();
});
test.each([true, false])(
  "storage failures block only interactive installations, dashboard=%s",
  async (dashboard) => {
    configure(dashboard);
    state.store.mockRejectedValue(new Error("offline"));
    beginMemorySetup();
    await Promise.resolve();
    expect(waitingForMemory()).toBe(dashboard);
    if (dashboard) expect(memoryWaitResult()?.content[0]?.text).toContain("operator");
  },
);
test("manual corrections, import progress and index recovery unblock startup", async () => {
  const { index } = configure();
  state.catalog.mockReturnValue([]);
  beginMemorySetup();
  await Promise.resolve();
  const message = () => memoryWaitResult()?.content[0]?.text;
  expect(message()).toContain("Install or import");
  state.settings.mockReturnValue({ ...defaults, rerank: false, downloads: false });
  for (const status of ["cancelled", "failed", "running"]) {
    state.catalog.mockReturnValue([
      { key: "bge", job: { status, source: "import", done: 5, total: 10, error: "disk" } },
    ]);
    state.notify();
    await Promise.resolve();
    expect(message()).toContain(status === "running" ? "importing" : "Import");
  }
  state.catalog.mockReturnValue([{ key: "bge", installed: true }]);
  const change = async (patch: Partial<typeof index>, expected: string) => {
    Object.assign(index, patch);
    state.notify();
    await Promise.resolve();
    expect(message()).toContain(expected);
  };
  const generation = (state: string, pending = 0) => [{ state, pending, failed: 0 }];
  await change({ generations: [] }, "Rebuild");
  await change({ generations: generation("active", 1), paused: true }, "Resume");
  await change({ paused: false, ready: false }, "provider");
  await change({ ready: true, generations: generation("building", 2) }, "Embedding");
  for (const status of ["unavailable", "failed"]) {
    state.tools.mockReturnValue({ status });
    await change({ generations: generation("active") }, "tool profile");
  }
  state.tools.mockReturnValue({ status: "ready" });
  state.notify();
  await Promise.resolve();
  expect(waitingForMemory()).toBe(false);
});
test("a stale storage read cannot reinstate a wait after memory has been disabled", async () => {
  const { config } = configure();
  state.catalog.mockReturnValue([]);
  beginMemorySetup();
  config.memory.enabled = false;
  state.notify();
  await Promise.resolve();
  expect(waitingForMemory()).toBe(false);
  expect(state.catalog).not.toHaveBeenCalled();
});
