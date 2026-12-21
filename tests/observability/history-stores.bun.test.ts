import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { openAlertStore, toAlertRecord } from "../../src/alerts/store";
import { openPolicyResultStore } from "../../src/policy/results";
import { contractInput } from "../../src/service-contracts/model";
import { ContractStore } from "../../src/service-contracts/store";

test("alert retention keeps the latest delivery outcome per ID and prunes across rules", async () => {
  const store = await openAlertStore(":memory:");
  try {
    const alert = toAlertRecord(
      {
        ruleId: "latency",
        title: "Slow",
        body: "Threshold exceeded",
        at: 10,
        kind: "fire",
        severity: "high",
      },
      [{ channel: "slack", ok: false, attempts: 2, error: "timeout", durationMs: 50 }],
      "first",
    );
    store.insert(alert);
    store.insert({ ...alert, id: "other", ruleId: "traffic", ts: 20 });
    store.insert({ ...alert, id: "last", ts: 30, kind: "resolve", device: "lab" });
    expect(store.list({ ruleId: "latency" })).toMatchObject([
      { id: "last", kind: "resolve" },
      { id: "first", deliveries: [{ channel: "slack", ok: false, attempts: 2 }] },
    ]);
    store.insert({ ...alert, id: "last", ts: 30, kind: "resolve", deliveries: [] });
    expect(store.list({ sinceMs: 20, limit: 1 })).toMatchObject([{ id: "last", deliveries: [] }]);
    store.prune(2);
    expect(store.list().map((r) => r.id)).toEqual(["last", "other"]);
  } finally {
    store.close();
  }
});

test("policy history retains failed findings and separates snapshot scores from live routers", async () => {
  const store = await openPolicyResultStore(":memory:");
  try {
    const finding = { section: "dns", tags: [], severity: "high" as const, reason: "DNS setting" };
    const failed = { ...finding, ruleId: "rule-a", status: "fail" as const };
    const report = {
      unparsedLines: 0,
      summary: {
        total: 2,
        passed: 1,
        failed: 1,
        score: 50,
        notApplicable: 0,
        bySeverity: { critical: 0, high: 1, medium: 0, low: 0, info: 0 },
      },
      findings: [failed, { ...finding, ruleId: "rule-b", status: "pass" as const }],
    };
    store.insert({ ...report, device: "lab", ts: 10 });
    store.insert({ ...report, ts: 20 });
    expect(store.list("lab")).toMatchObject([{ device: "lab", score: 50, findings: [failed] }]);
    expect(store.list(undefined, 1)).toMatchObject([
      { device: "(snapshot)", ts: 20, bySeverity: { high: 1 } },
    ]);
  } finally {
    store.close();
  }
});

test("service contracts stay immutable while their run history grows independently", () => {
  const db = new Database(":memory:");
  try {
    const store = new ContractStore(db);
    const contract = {
      id: "one",
      device: "lab",
      createdAt: 1,
      ...contractInput.parse({ name: "DNS", checks: [{ target: "resolver" }] }),
    };
    store.save(contract);
    expect(() => store.save({ ...contract, name: "Changed" })).toThrow();
    expect(store.get("one")).toEqual(contract);
    expect(store.get("unknown")).toBeUndefined();
    expect(store.list("lab")).toEqual([contract]);
    expect(store.list("other")).toEqual([]);
    for (const startedAt of [1, 3, 2]) {
      store.record({
        id: String(startedAt),
        device: "lab",
        contractId: "one",
        vantage: "mcp-host",
        status: "unknown",
        checks: [],
        startedAt,
        finishedAt: startedAt + 1,
      });
    }
    expect(store.history("one").map((r) => r.startedAt)).toEqual([3, 2, 1]);
    expect(store.history("other")).toEqual([]);
  } finally {
    db.close();
  }
});
