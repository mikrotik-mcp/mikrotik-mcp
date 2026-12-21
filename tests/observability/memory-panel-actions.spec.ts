import { test, vi, expect } from "vite-plus/test";
import { memoryDashboard } from "../../src/observability/memory-dashboard";
vi.mock("../../src/memory/rosetta-graph", async (orig) => ({
  ...(await orig<object>()),
  referenceMap: vi.fn(),
  referenceGraph: async (input: object) => input,
}));
vi.mock("../../src/observability/memory-engine", () => ({
  engineVersion: () => "0".repeat(64),
  engineRoutes: async (_req: Request, _path: string, body: () => Promise<{ version: string }>) =>
    new Response(null, { status: (await body()).version.startsWith("0") ? 200 : 409 }),
}));
const store = {
  insights: {
    pairs: (limit: number) => ({ limit }),
    event: (id: string) => ({ id }),
    sweep: (threshold: number) => ({ threshold }),
    resolve: (data: object, merge: boolean) => ({ ...data, merge }),
    change: (id: string, action: string, hard: boolean) => ({ id, action, hard }),
  },
  index: { rescan: vi.fn() },
  search: () => ({ items: [] }),
  health: () => ({ active: 0 }),
};
const call = (path: string, data?: object) => {
  const url = new URL(`http://localhost/api/memory/dashboard/${path}`);
  return memoryDashboard(
    new Request(url, {
      method: data ? "POST" : "GET",
      headers: { "content-type": "application/json" },
    }),
    url,
    store as never,
    async () => data,
    (obj, status) => Response.json(obj, { status }),
  );
};
test("reference graph requests retain pagination, unavailable maps and event IDs", async () => {
  expect(await (await call("knowledge-map")).json()).toEqual({ unavailable: true });
  expect(
    await (
      await call("knowledge?query=bridge&start=1&offset=2&node=rosetta:abcdef0123456789:1")
    ).json(),
  ).toMatchObject({ query: "bridge", start: 1, offset: 2 });
  expect(await (await call("event/1-2")).json()).toEqual({ id: "1-2" });
  expect((await call("not-here")).status).toBe(404);
  expect(
    await (await call("recall", { query: "test", top_k: 2, rerank: false })).json(),
  ).toMatchObject({ confidence: 0, n_results: 0 });
});
test("deduplication and revision mutations remain distinct", async () => {
  expect(await (await call("dedup_candidates")).json()).toEqual({ limit: 200 });
  expect(await (await call("dedup_sweep", { threshold: 0.92 })).json()).toEqual({
    threshold: 0.92,
  });
  for (const merge of [true, false])
    expect(await (await call(merge ? "dedup_merge" : "dedup_keep_both", {})).json()).toEqual({
      merge,
    });
  expect(await (await call("delete/34-2", { hard: true })).json()).toEqual({
    id: "34-2",
    action: "delete",
    hard: true,
  });
  expect((await call("run", { cmd: "dedupe" })).status).toBe(200);
  expect(store.index.rescan).toHaveBeenCalledOnce();
});
test("config edits require known fields, explicit values and the reviewed version", async () => {
  const request = { key: "memory.downloads", version: "0".repeat(64) };
  expect((await call("config_set", request)).status).toBe(400);
  expect((await call("config_reset", { ...request, key: "fake" })).status).toBe(400);
  expect(
    (await call("config_set", { ...request, version: "1".repeat(64), value: true })).status,
  ).toBe(409);
  expect((await call("config_reset", request)).status).toBe(200);
});
