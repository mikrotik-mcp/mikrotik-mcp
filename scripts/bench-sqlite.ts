/** bun --no-env-file scripts/bench-sqlite.ts — real stores, synthetic inputs only. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSqliteStore } from "../src/observability/store";
import { openMemoryStore } from "../src/memory/store";
import { openFlowStore } from "../src/flows/store";
import { Database } from "bun:sqlite";
import { hash } from "bun";
import { openAttackStore } from "../src/attack/store";
import { openFeedbackStore } from "../src/feedback/store";
import { dimensions, settings } from "../src/embeddings/runtime";
import { redactAuditText } from "../src/observability/event";

const root = mkdtempSync(join(tmpdir(), "sqlite-bench-"));
const results: Record<string, number> = {};
function measure(key: string, count: number, run: () => unknown) {
  if (count > 1) run();
  const elapsed = [];
  for (let i = 0; i < count; i++) {
    const start = performance.now();
    run();
    elapsed.push(performance.now() - start);
  }
  results[key] = elapsed.sort((a, b) => a - b)[Math.floor(count / 2)];
}
try {
  const events = await openSqliteStore(join(root, "events.db"));
  const body = "name=ether1 running=yes mtu=1500 rx-byte=1048576 tx-byte=123456\n"
    .repeat(18)
    .slice(0, 1024);
  const rows = Array.from({ length: 10000 }, (_, i) => ({
    id: `${hash.wyhash(`event${i}`).toString(16).padStart(16, "0")}-1234-1234-1234567890`,
    ts: 1750000000000 + Math.floor(i / 4),
    tool: `tool_${i % 40}`,
    title: "Interfaces",
    risk: "READ" as const,
    device: `router${i % 7}`,
    durationMs: i % 200,
    isError: i % 31 === 0,
    input: "{}",
    output: body,
    outputBytes: body.length,
    hasStructured: false,
    truncated: false,
  }));
  measure("insertEvents", 1, () => {
    for (const r of rows) events.insert(r);
  });
  assert.equal(events.total(), rows.length);
  const reader = new Database(join(root, "events.db"), { readonly: true });
  const page = reader.query("SELECT * FROM events ORDER BY ts DESC,id DESC LIMIT ? OFFSET ?");
  measure("pageSQL", 100, () => {
    const r = page.all(50, 0);
    assert.equal(r.length, 50);
  });
  measure("page", 20, () => events.query({ limit: 50 }));
  measure("tool", 20, () => events.query({ limit: 50, tool: "tool_2" }));
  measure("device", 20, () => events.query({ limit: 50, device: "router3" }));
  measure("rareSearch", 5, () => assert.equal(events.query({ q: "missing-value" }).length, 0));
  measure("summary", 60, () => events.summaries!({ limit: 200 }));
  measure("prune", 1, () => assert.equal(events.prune(9000), 1000));
  reader.close();
  events.close();

  const vector = new Float32Array(dimensions(settings().profile));
  vector[0] = 1;
  const memory = await openMemoryStore(join(root, "memory.db"), async (_, texts) =>
    texts.map(() => vector),
  );
  const entities = Array.from({ length: 1000 }, (_, i) => ({
    name: `router-${i}`,
    entityType: "device",
    observations: Array.from({ length: 5 }, (_, j) => `interface ethernet ${j} on router ${i}`),
  }));
  measure("createEntities", 1, () => assert.equal(memory.createEntities(entities).length, 1000));
  const additions = entities.map((e) => ({ entityName: e.name, contents: ["new link"] }));
  measure("addObservations", 1, () => assert.equal(memory.addObservations(additions).length, 1000));
  const browse = { state: "active" as const, limit: 100, offset: 0, query: "" };
  assert.equal(memory.facts(browse).total, 6000);
  measure("facts", 40, () => memory.facts(browse));
  measure("inventory", 40, () => memory.listEntities());
  measure("graph", 10, () => assert.equal(memory.readGraph().entities.length, 1000));
  measure("search", 20, () => memory.searchNodes("ethernet", 50));
  measure("openNodes", 30, () => memory.openNodes(entities.slice(0, 100).map((e) => e.name)));
  // Synthetic embeddings isolate SQLite lookup cost from inference and network access.
  const seed = new Database(join(root, "memory.db"));
  seed
    .query(`INSERT INTO memory_vectors(gen,id,revision,data)
    SELECT g.id,o.id,o.revision,? FROM embedding_generations g CROSS JOIN observations o WHERE g.state='building'`)
    .run(new Uint8Array(vector.buffer));
  seed.close();
  const times = [];
  for (let i = 0; i < 31; i++) {
    const start = performance.now();
    const matches = await memory.index.nearest("ethernet", ["router-777"], false);
    if (i) times.push(performance.now() - start);
    assert.equal(matches?.hits.length, 6);
  }
  results.vector = times.sort((a, b) => a - b)[15];
  memory.close();

  const flows = await openFlowStore(join(root, "flows.db"));
  const records = Array.from({ length: 30000 }, (_, i) => ({
    start: i,
    end: i + 100,
    exporter: `192.0.2.${i % 20}`,
    src: `10.0.0.${i % 200}`,
    dst: `10.1.0.${i % 100}`,
    srcPort: 3000 + (i % 1000),
    dstPort: 443,
    protocol: 6,
    bytes: 1024,
    packets: 2,
    version: 9 as const,
  }));
  measure("insertFlows", 1, () => {
    for (let i = 0; i < records.length; i += 500) flows.insert(records.slice(i, i + 500));
  });
  const window = { from: 0, to: 30000, limit: 50 };
  assert.equal(flows.stats().rawRows, 30000);
  assert.equal(
    flows.rollups(0, 60000).reduce((a, r) => a + r.flows, 0),
    30000,
  );
  measure("flowAddress", 100, () =>
    assert.equal(flows.query({ ...window, address: "10.0.0.1" }).length, 50),
  );
  measure("flowExporter", 100, () =>
    assert.equal(flows.query({ ...window, exporter: "192.0.2.1" }).length, 50),
  );
  measure("flowTuple", 100, () =>
    assert.equal(
      flows.query({
        ...window,
        tuple: { src: "10.0.0.1", dst: "10.1.0.1", srcPort: 3001, dstPort: 443, protocol: 6 },
      }).length,
      30,
    ),
  );
  flows.close();
  const attack = await openAttackStore(join(root, "attack.db"));
  const entries = Array.from({ length: 500 }, (_, i) => ({
    source: `192.0.2.${i % 200}`,
    ts: i,
  }));
  measure("baseline", 1, () => {
    if (typeof attack.recordBaselineSources === "function")
      attack.recordBaselineSources("a", entries);
    else for (const row of entries) attack.recordBaselineSource("a", row.source, row.ts);
  });
  assert.equal(attack.baselineFor("a", 100, 500).sources.length, 200);
  attack.close();

  const feedback = await openFeedbackStore(join(root, "feedback.db"));
  const issues = new Database(join(root, "feedback.db"));
  issues.run(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<2000)
    INSERT INTO feedback_issues(fingerprint,kind,impact,title,detail,first_seen_at,last_seen_at)
    SELECT i,'bug','blocker','Interface issue','Missing interface',i,i FROM seq`);
  issues.close();
  measure("feedback", 20, () =>
    assert.equal(feedback.list({ sort: "recent", offset: 10 }).items.length, 25),
  );
  feedback.close();
  const longField = `${"x".repeat(4096)}-password=hidden ${"x".repeat(2048)}`;
  measure("redaction", 10, () => assert.ok(!redactAuditText(longField).includes("hidden")));
  for (const name of ["events", "memory", "flows", "attack", "feedback"]) {
    const path = join(root, `${name}.db`);
    const db = new Database(path);
    db.run("PRAGMA wal_checkpoint(TRUNCATE)");
    assert.equal(
      db.query<{ quick_check: string }, []>("PRAGMA quick_check").get()?.quick_check,
      "ok",
    );
    db.close();
    results[`${name}Bytes`] = statSync(path).size;
  }
  process.stdout.write(`${JSON.stringify(results)}\n`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
