/// <reference types="bun" />
import { dimensions, settings } from "../../src/embeddings/runtime";
import { test, expect } from "bun:test";
import { openSqliteStore } from "../../src/observability/store";
import { getConfig, setConfig } from "../../src/core/runtime";
import { MikrotikConfigSchema } from "../../src/config";
import { getMemoryStore, closeMemoryStore } from "../../src/memory/accessor";
import { memoryRoutes } from "../../src/observability/memory-routes";
import { openMemoryStore } from "../../src/memory/store";
import { Batch, Prepare } from "../../src/memory/journal";
import { adherence, performanceReport } from "../../src/observability/memory-metrics";
import { RememberSchema } from "../../src/memory/knowledge";
import type { EventStore } from "../../src/observability/store";

test("Memory dashboard contract projects live knowledge, handles concurrency and isolates commands", async () => {
  const before = getConfig();
  closeMemoryStore();
  setConfig(
    MikrotikConfigSchema.parse({
      devices: { lab: { host: "127.0.0.1", username: "lab", password: "fixture" } },
      defaultDevice: "lab",
      memory: { enabled: true, dbPath: ":memory:", engine: { mode: "lexical" } },
    }),
  );
  const call = async (path: string, data?: unknown, status = 200, origin = "http://localhost") => {
    const url = new URL(`/api/memory/dashboard/${path}`, "http://localhost");
    const response = await memoryRoutes(
      new Request(
        url,
        data
          ? {
              method: "POST",
              headers: { origin, "Content-Type": "application/json" },
              body: JSON.stringify(data),
            }
          : {},
      ),
      url,
    );
    const value = await response!.json();
    expect(response?.status, JSON.stringify(value)).toBe(status);
    return value;
  };
  try {
    const s = await getMemoryStore();
    s.createEntities(["lab", "site"].map((name) => ({ name, entityType: "device" })));
    s.createRelations([{ from: "lab", to: "site", relationType: "uses" }]);
    s.journal.batch(
      Batch.parse({
        entityName: "lab",
        requestId: "seed",
        items: [
          { type: "lesson", content: "Check uplink counters" },
          { type: "goal", content: "Audit uplink capacity" },
        ],
      }),
    );
    const { lessons } = await s.journal.prepare(
      Prepare.parse({ entityName: "lab", query: "uplink" }),
    );
    s.journal.follow({
      surfaceId: lessons[0].surfaceId,
      outcome: "followed",
      note: "Checked counters",
    });
    expect(await call("lessons")).toMatchObject({ follow_rate: 1, total_surfaces: 1 });
    expect(await call("adherence")).toMatchObject({
      lesson_followthrough: 1,
      lesson_followed: 1,
      lesson_missed: 0,
    });
    expect(await call("stats")).toMatchObject({
      workspace: { events: { active: 2 } },
      graph: { n_entities: 2, n_edges: 1 },
    });
    expect(await call("graph")).toMatchObject({ edges: [{ weight: 1 }] });
    expect(await call("entities?kind=device")).toHaveLength(2);
    expect(await call("events")).toHaveLength(2);
    expect(await call("entity_events?entity_id=1")).toMatchObject({ events: [{}, {}] });
    expect(await call("activity?days=90")).toMatchObject({ total: 2 });
    expect(await call("perf?hours=1")).toMatchObject({ window_hours: 1 });
    expect(await call("errors")).toMatchObject({ errors: [] });
    expect(await call("config")).toMatchObject({ settings: expect.any(Array) });
    expect(await call("recall", { query: "uplink", top_k: 2, rerank: false })).toMatchObject({
      n_results: 2,
      results: [{ bm25_score: expect.any(Number) }, {}],
    });
    const preview = (await call("arcs?preview=1")) as { id: number }[];
    expect(preview).toMatchObject([{ source: "preview", n_events: 2, entity: "lab" }]);
    expect(await call("arcs")).toEqual([]);
    const events = await call(`arc_events?source=preview&id=${preview[0].id}`);
    expect(events).toHaveLength(2);
    await call("arc_events?source=invalid&id=1", undefined, 400);
    await call("arc_events?source=local&id=1&offset=-1", undefined, 400);
    await call("run", { cmd: "arcs" });
    expect(await call("arcs?preview=1")).toMatchObject([{ source: "local", n_events: 2 }]);
    expect(await call(`arc_events?source=local&id=${preview[0].id}`)).toEqual(events);
    expect(await call("arcs")).toMatchObject([{ n_events: 2 }]);
    await call("run", { cmd: "other" }, 400);
    await call("pin/1-1", {}, 403, "https://outside.example");
    expect(await call("config")).toMatchObject({
      settings: expect.arrayContaining([
        expect.objectContaining({
          key: "memory.profile",
          value: "bge",
          source: "default",
          help: "Default · bge",
        }),
        expect.objectContaining({ key: "memory.toolProfile", value: "bge", source: "default" }),
        expect.objectContaining({ key: "memory.rerank", value: true, source: "default" }),
        expect.objectContaining({
          key: "memory.mode",
          value: "lexical",
          source: "workspace",
          help: "Default · hybrid",
        }),
      ]),
    });
    await call("config_set", { key: "memory.dbPath", value: "out", version: "a".repeat(64) }, 400);
    const items = s.insights.events(10);
    const token = items[0].ulid;
    const pinned = (await call(`pin/${token}`, {})) as { ulid: string };
    expect(await call(`event/${pinned.ulid}`)).toMatchObject({ metadata: { pinned: true } });
    await call(`delete/${token}`, { hard: true }, 409);
    await call(`archive/${pinned.ulid}`, {});
    await call(`delete/${items[1].ulid}`, { hard: true });
    expect(await call("events")).toHaveLength(0);
    expect(await call("arcs")).toHaveLength(0);
    for (const expired of [true, false]) {
      s.remember(
        RememberSchema.parse({
          entityName: "lab",
          content: expired ? "Old lease" : "Current lease",
          pinned: true,
          expiresAt: expired ? Date.now() - 1000 : null,
        }),
      );
    }
    expect(await call("stats")).toMatchObject({
      workspace: { events: { active: 1, pinned: 1, archived: 1, total: 3 } },
    });
  } finally {
    closeMemoryStore();
    setConfig(before);
  }
});

test("Memory sweeps respect explicit keep-both decisions and turn rollups use real timestamps", async () => {
  const s = await openMemoryStore(":memory:", async (_, texts) =>
    texts.map(() => {
      const v = new Float32Array(dimensions(settings().profile));
      v[0] = 1;
      return v;
    }),
  );
  try {
    s.createEntities([{ name: "lab", entityType: "device" }]);
    for (const content of ["uplink one", "uplink two"])
      s.remember(RememberSchema.parse({ entityName: "lab", content }));
    await s.index.drain();
    const m = s.insights;
    const pair = m.pairs(1)[0];
    m.resolve({ pending_id: pair.id }, false);
    expect(await m.sweep(0.92)).toEqual({ n_clusters: 0, n_merged: 0 });
    const ts = Date.now();
    const db = {
      timings: () => [
        { ts, tool: "memory_record_batch", risk: "WRITE", isError: false, durationMs: 3 },
        { ts: ts - 1000, tool: "memory_prepare", risk: "READ", isError: false, durationMs: 1 },
        { ts: ts - 62000, tool: "memory_prepare", risk: "READ", isError: true, durationMs: 13 },
      ],
    } as unknown as EventStore;
    expect(adherence(db, m, 7)).toMatchObject({
      read_calls: 2,
      write_calls: 1,
      read_write_ratio: 2,
    });
    expect(performanceReport(db, m, 1)).toMatchObject({
      total_calls: 3,
      error_count: 1,
      by_tool: [{ p95: 13 }, {}],
      turns: [{ total_ms: 4 }, { total_ms: 13 }],
    });
  } finally {
    s.close();
  }
});

test("local narrative generation accepts only offered arcs and discards stale summaries", async () => {
  const store = await openMemoryStore(":memory:");
  try {
    const s = store.insights;
    store.createEntities([{ name: "demo", entityType: "device" }]);
    for (const content of ["Check fan", "Check thermal sensor", "Other event"])
      store.remember(RememberSchema.parse({ entityName: "demo", content }));
    const answers = [
      { action: "create", new_title: "Fan inspection" },
      { action: "join", arc_id: -1 },
      { action: "join", arc_id: 999 },
    ];
    await s.narratives.generate(async (_, structured) =>
      structured ? JSON.stringify(answers.shift()) : "Check the fan and sensor.",
    );
    expect(s.arcs()).toMatchObject([
      { title: "Fan inspection", summary: "Check the fan and sensor.", n_events: 2 },
    ]);
    s.cluster();
    expect(s.arcEvents("ollama", 1, 0)).toHaveLength(2);
    expect(s.arcEvents("local", 1, 0)).toHaveLength(3);
    expect(s.arcEvents("local", 1, 2)).toHaveLength(1);
    store.deleteObservations([{ entityName: "demo", observations: ["Check fan"] }]);
    expect(s.arcEvents("ollama", 1, 0)).toHaveLength(0);
    store.deleteObservations([{ entityName: "demo", observations: ["Other event"] }]);
    expect(s.arcs()).toHaveLength(0);
    await expect(s.narratives.generate(async () => "invalid json")).rejects.toThrow();
    expect(s.arcs()).toHaveLength(0);
  } finally {
    store.close();
  }
});

test("stage timings survive SQLite without revealing tool arguments or error bodies", async () => {
  const store = await openMemoryStore(":memory:");
  const db = await openSqliteStore(":memory:");
  try {
    db.insert({
      tool: "memory_prepare",
      title: "Prepare",
      ts: Date.now(),
      durationMs: 23,
      isError: false,
      risk: "READ",
      input: "private input",
      output: "private output",
      outputBytes: 14,
      id: "one",
      hasStructured: false,
      truncated: false,
      phases: { start: 3, end: 21 },
    });
    const report = performanceReport(db, store.insights, 1);
    expect(report.recent[0].stages?.stages).toEqual(["checks 3ms", "handler 18ms", "result 2ms"]);
    expect(JSON.stringify(report)).not.toContain("private");
  } finally {
    db.close();
    store.close();
  }
});
