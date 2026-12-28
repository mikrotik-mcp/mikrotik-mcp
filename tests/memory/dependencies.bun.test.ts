/// <reference types="bun" />
import { expect, test, afterEach, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { z } from "zod";
import { MikrotikConfigSchema } from "../../src/config";
import { getConfig, setConfig } from "../../src/core/runtime";
import { getMemoryStore, closeMemoryStore } from "../../src/memory/accessor";
import { openMemoryStore } from "../../src/memory/store";
import type { MemoryStore } from "../../src/memory/store";
import { analyzeBuild, observedTargets, reconcile } from "../../src/memory/dependency-evidence";
import { memoryTools } from "../../src/tools/memory";
import { memoryRoutes } from "../../src/observability/memory-routes";

const previous = getConfig();
const a = { from: "ci", to: "a", relationType: "uses_gateway" },
  b = { ...a, to: "b" };
let store: MemoryStore;
beforeEach(async () => {
  setConfig(MikrotikConfigSchema.parse({ memory: { enabled: true, dbPath: ":memory:" } }));
  store = await getMemoryStore();
  store.createEntities(["ci", "a", "b", "registry"].map((name) => ({ name, entityType: "node" })));
  store.createRelations([{ ...a, validFrom: 100, changeRef: "C1" }]);
});
afterEach(() => {
  closeMemoryStore();
  setConfig(previous);
});

test("backdated cutover preserves half-open topology, provenance, active-only recall and page boundaries", () => {
  const g = store.dependencies;
  const { retiredId, newId } = g.change({
    ...a,
    newTo: "b",
    effectiveAt: 200,
    changeRef: "C2",
    reason: "moved",
  });
  expect(g.snapshot({ at: 99 }).relations).toHaveLength(0);
  expect(g.snapshot({ at: "1970-01-01T00:00:00.100Z" }).relations[0]).toMatchObject({
    ...a,
    id: retiredId,
    changeRef: "C1",
    validTo: 200,
    endChangeRef: "C2",
    endReason: "moved",
  });
  expect(g.snapshot({ at: 200 }).relations[0]).toMatchObject({
    ...b,
    id: newId,
    validFrom: 200,
    validTo: null,
  });
  expect(g.snapshot({ at: 200 }).entities).toEqual(["ci", "b"]);
  expect(g.snapshot({ at: 200, entityName: "a" }).entities).toEqual([]);
  expect(g.diff({ before: 199, after: 200, limit: 1 })).toMatchObject({
    nextOffset: 1,
    added: [b],
    removed: [],
  });
  expect(g.diff({ before: 199, after: 200, limit: 1, offset: 1 })).toMatchObject({
    nextOffset: null,
    added: [],
    removed: [a],
  });
  expect(g.diff({ before: 200, after: 201 }).added).toEqual([]);
  expect(store.readGraph().relations).toMatchObject([b]);
  expect(store.openNodes(["a"]).relations).toHaveLength(0);
  expect(store.stats().relations).toBe(1);
  g.change({ ...b, effectiveAt: 300 });
  expect(g.history({ entityName: "ci", limit: 1 }).nextOffset).toBe(1);
  expect(g.history({ from: "ci", to: "a" }).relations[0].createdAt).toBeGreaterThan(300);
  expect(store.stats().relations).toBe(0);
  expect(g.diff({ before: 0, after: 301 })).toMatchObject({ added: [], removed: [] });
  expect(() => store.createRelations([{ ...a, validFrom: 199 }])).toThrow("overlaps");
  store.createRelations([{ ...a, validFrom: 300 }]);
  expect(() => g.change({ ...a, expectedId: retiredId })).toThrow("changed since");
  expect(g.diff({ before: 150, after: 350 })).toMatchObject({ added: [a], removed: [a] });
  store.deleteEntities(["ci"]);
  expect(g.history({}).relations).toEqual([]);
});

test("invalid replacements roll back all writes and never leave half a move", () => {
  const g = store.dependencies;
  for (const newTo of ["absent", "a"])
    expect(() => g.change({ ...a, newTo, effectiveAt: 150 })).toThrow();
  expect(() => g.change({ ...a, effectiveAt: 99 })).toThrow("precedes");
  expect(() => g.change({ ...a, effectiveAt: Date.now() + 60000 })).toThrow();
  expect(() => g.diff({ before: 200, after: 100 })).toThrow();
  expect(() => g.snapshot({ at: "2025-03-04T10:00:00" })).toThrow();
  store.createRelations([{ ...b, validFrom: 105 }]);
  expect(() => g.change({ ...a, newTo: "b", effectiveAt: 200 })).toThrow("already exists");
  expect(g.history({}).relations.every((r) => r.validTo === null)).toBe(true);
  expect(store.stats().relations).toBe(2);
  expect(store.stats().recentActivity.some((r) => r.action === "replace_relation")).toBe(false);
});

test("legacy active edges keep identity through backup, migration, close and reopen", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dependencies-"));
  try {
    const path = join(dir, "memory.db");
    let s = await openMemoryStore(path);
    s.createEntities(["a", "ci"].map((name) => ({ name, entityType: "node" })));
    s.close();
    const db = new Database(path);
    db.run("DROP VIEW relation_versions");
    db.run("DROP TABLE relation_history");
    db.run("DROP TABLE relations");
    db.run(
      "CREATE TABLE relations(id INTEGER PRIMARY KEY AUTOINCREMENT,from_entity TEXT,to_entity TEXT,relation_type TEXT,created_at INTEGER,UNIQUE(from_entity,to_entity,relation_type))",
    );
    db.run("INSERT INTO relations VALUES(41,'ci','a','uses_gateway',199)");
    db.close();
    s = await openMemoryStore(path);
    expect(s.dependencies.history({}).relations[0]).toMatchObject({ ...a, id: 41, validFrom: 199 });
    s.dependencies.change({ ...a, effectiveAt: 200 });
    s.close();
    s = await openMemoryStore(path);
    expect(s.dependencies.snapshot({ at: 199 }).relations[0].id).toBe(41);
    expect(s.readGraph().relations).toHaveLength(0);
    s.close();
    const backups = readdirSync(dir).filter(
      (f) => f.includes(".pre-relations-") && f.endsWith(".bak"),
    );
    expect(backups).toHaveLength(1);
    const original = new Database(join(dir, backups[0]), { readonly: true });
    expect(original.query("SELECT id FROM relations").all()).toEqual([{ id: 41 }]);
    original.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("compare complete evidence sets without modifying memory, isolate drift and reject ambiguous reads", async () => {
  const g = store.dependencies;
  const q = { from: "ci", source: "observed" as const, relationType: a.relationType };
  expect(await reconcile(g, { ...q, targets: ["a", "a"] })).toMatchObject({ status: "match" });
  expect(await reconcile(g, { ...q, targets: [] })).toMatchObject({ missing: ["a"] });
  expect(await reconcile(g, { ...q, targets: ["b"] })).toMatchObject({
    missing: ["a"],
    unexpected: ["b"],
  });
  await expect(reconcile(g, q)).rejects.toThrow("Supply all");
  await expect(reconcile(g, { ...q, source: "routeros" })).rejects.toThrow("Live checks");
  expect(
    observedTargets(
      "uses_gateway",
      "Flags: A - ACTIVE\n 0 As dst-address=0.0.0.0/0 routing-table=main gateway=192.0.2.1,192.0.2.2",
    ),
  ).toEqual(["192.0.2.1", "192.0.2.2"]);
  for (const raw of [
    "",
    "failure: denied",
    "0 As dst-address=0.0.0.0/0",
    "0 As dst-address=0.0.0.0/0 routing-table=alt gateway=a",
  ])
    expect(observedTargets("uses_gateway", raw)).toBeNull();
  expect(g.history({}).relations).toHaveLength(1);
});

const stages = [
  { name: "fetch", kind: "network" as const, beforeMs: 10, afterMs: 10 },
  { name: "compile", kind: "compute" as const, beforeMs: 5, afterMs: 50 },
];
test("stage timings distinguish compute regressions, missing evidence and possible network regressions", () => {
  const g = store.dependencies;
  const q = { runner: "ci", before: 150, after: 200, stages };
  g.change({ ...a, newTo: "b", effectiveAt: 200 });
  const result = analyzeBuild(g, q);
  expect(result.finding).toContain("No measured network");
  expect(result.stages[0].deltaMs).toBe(45);
  expect(analyzeBuild(g, { ...q, before: 0 }).gatewayChanged).toBeNull();
  expect(analyzeBuild(g, { ...q, stages: [{ ...stages[0], afterMs: 20 }] }).finding).toContain(
    "gateways changed",
  );
  expect(() => analyzeBuild(g, { ...q, stages: [...stages, stages[0]] })).toThrow("unique");
});

async function tool(name: string, data: object) {
  const t = memoryTools.find((t) => t.name === `memory_${name}`)!;
  const schema = z.object(t.inputSchema);
  expect(z.toJSONSchema(schema).type).toBe("object");
  const result = await t.handler(schema.parse(data) as never, {} as never);
  if (typeof result === "string") throw new TypeError(result);
  return result.structuredContent;
}
async function request(path: string, data: object) {
  const url = new URL(`http://localhost/api/memory/dependencies/${path}`);
  return (await memoryRoutes(
    new Request(url, { method: "POST", body: JSON.stringify(data) }),
    url,
  ))!;
}
test("MCP handlers and dashboard routes operate on the same timeline and reject stale edits", async () => {
  const observed = { from: "ci", relationType: a.relationType, source: "observed", targets: ["b"] };
  const build = { runner: "ci", before: 120, after: 240, stages };
  expect(await tool("relation_history", {})).toMatchObject({ relations: [a] });
  expect(await tool("replace_relation", { ...a, newTo: "b", effectiveAt: 200 })).toMatchObject({
    effectiveAt: 200,
  });
  expect(await tool("graph_as_of", { at: 190 })).toMatchObject({ relations: [a] });
  expect(await tool("graph_diff", { before: 110, after: 200 })).toMatchObject({
    added: [b],
    removed: [a],
  });
  expect(await tool("reconcile", observed)).toMatchObject({ status: "match" });
  expect(await tool("analyze_build", build)).toMatchObject({ gatewayChanged: true });
  expect(await tool("retire_relation", { ...b, effectiveAt: 300 })).toMatchObject({ newId: null });
  expect((await request("replace", { ...a, newTo: "b" })).status).toBe(409);
  expect((await request("retire", { ...a, newTo: "b" })).status).toBe(400);
  expect((await request("snapshot", { at: "invalid" })).status).toBe(400);
  expect(await (await request("snapshot", { at: 250 })).json()).toMatchObject({ relations: [b] });
  expect(await (await request("history", { to: "a" })).json()).toMatchObject({ relations: [a] });
  expect(await (await request("diff", { before: 150, after: 230 })).json()).toMatchObject({
    added: [b],
  });
  expect(await (await request("analyze", build)).json()).toMatchObject({ gatewayChanged: true });
  expect(await (await request("reconcile", { ...observed, observedAt: 199 })).json()).toMatchObject(
    { status: "drift" },
  );
  store.createRelations([{ ...a, validFrom: 400 }]);
  expect((await request("replace", { ...a, newTo: "b", effectiveAt: 500 })).status).toBe(200);
  expect((await request("retire", { ...b, effectiveAt: 600 })).status).toBe(200);
});

test("live probes project only the documented identifiers and fail closed on missing values", () => {
  expect(observedTargets("bridge_pvid", "0 interface=ether1 pvid=40")).toEqual(["ether1=40"]);
  expect(observedTargets("routes_via", "0 As dst-address=192.0.2.0/24 gateway=ether1")).toEqual([
    "192.0.2.0/24 via ether1",
  ]);
  expect(
    observedTargets("wireguard_peer", "0 interface=wg1 public-key=abc preshared-key=hidden"),
  ).toEqual(["wg1=abc"]);
  expect(
    observedTargets("dhcp_lease", "0 address=192.0.2.50 mac-address=AA:BB:CC:DD:EE:FF"),
  ).toEqual(["AA:BB:CC:DD:EE:FF=192.0.2.50"]);
  expect(
    observedTargets("bridge_pvid", "0 interface=ether1 pvid=1\n1 interface=ether2"),
  ).toBeNull();
});

test("bridge drift compares distinct port and PVID pairs even when RouterOS repeats a port", async () => {
  const targets = observedTargets(
    "bridge_pvid",
    "0 interface=ether1 pvid=40\n1 interface=ether1 pvid=40\n2 interface=ether2 pvid=40",
  );
  expect(targets).toEqual(["ether1=40", "ether2=40"]);
  const scope = { from: "ci", relationType: "bridge_pvid" };
  store.createEntities(targets!.map((name) => ({ name, entityType: "port" })));
  store.createRelations(targets!.map((to) => ({ ...scope, to })));
  expect(
    await reconcile(store.dependencies, {
      ...scope,
      source: "observed",
      targets: ["ether1=41", "ether2=40"],
    }),
  ).toMatchObject({
    status: "drift",
    missing: ["ether1=40"],
    unexpected: ["ether1=41"],
  });
});
