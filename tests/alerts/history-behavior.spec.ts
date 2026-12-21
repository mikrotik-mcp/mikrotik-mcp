import { test, expect, vi } from "vite-plus/test";
import { AlertEngine } from "../../src/alerts/engine";
import { AlertRuleSchema } from "../../src/alerts/model";
const store = vi.hoisted(() => ({ insert: vi.fn(), list: vi.fn(), prune: vi.fn() }));
vi.mock("../../src/alerts/store", async (original) => ({
  ...(await original<object>()),
  openAlertStore: async () => store,
}));
test("periodic retention cannot lose queued notifications after a history error", async () => {
  const onDelivery = vi.fn();
  const engine = new AlertEngine({ rules: [], channels: {}, historyDb: ":memory:", onDelivery });
  store.insert.mockImplementationOnce(() => {
    throw new Error("storage full");
  });
  store.list.mockImplementationOnce(() => {
    throw new Error("offline");
  });
  for (let i = 0; i < 50; i++)
    engine.broadcast(["webhook"], {
      kind: "fire",
      at: i,
      ruleId: "fixture",
      severity: "high",
      title: "test",
      body: "",
    });
  await engine.flush();
  expect(store.insert).toHaveBeenCalledTimes(50);
  expect(store.prune).toHaveBeenCalledWith(5000);
  expect(onDelivery).toHaveBeenCalledTimes(50);
  expect(await engine.history()).toEqual([]);
});
test("removing a rule clears firing subjects, filtering by tool and sampling errors stay isolated", async () => {
  const rules = [
    { event: "tool_call", tool: ["ping"] },
    { metric: "avg_duration_ms", below: 5, window: "1m" },
    { absence: "tool_call", within: "1h" },
  ].map((when, i) => AlertRuleSchema.parse({ id: `rule${i}`, when, channels: ["mcp"] }));
  const e = new AlertEngine({ rules, channels: {} });
  expect(e.snapshot()).toHaveLength(3);
  e.notify({ kind: "tool_call" });
  e.notify({ kind: "tool_call", tool: "other" });
  expect(e.active()).toHaveLength(0);
  e.notify({ kind: "tool_call", tool: "ping" });
  expect(e.active()).toHaveLength(1);
  e.sample(() => ({ calls: 100, errors: 0, avgDurationMs: 50, p95DurationMs: 100 }));
  e.sample(() => {
    throw new Error("sample");
  });
  await e.sampleAbsence(async () => {
    throw new Error("absent");
  }, Date.now());
  e.setRules([]);
  e.setRules(rules);
  expect(e.active()).toHaveLength(0);
  expect(await e.history()).toEqual([]);
  await e.flush();
});
