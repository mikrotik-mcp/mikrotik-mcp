import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getConfig, setConfig } from "../../src/core/runtime";
import { backgroundStore, flowReport } from "../../src/flows/processing";
import { openSqliteStore } from "../../src/observability/store";
import { automaticWorkers, processJob, schedule, workerStatus } from "../../src/processing/pool";

test("CPU and memory cap automatic parallelism", () => {
  expect(automaticWorkers({ cores: 1, total: 256 * 1024 ** 2 })).toBe(1);
  expect(automaticWorkers({ cores: 8, total: 64 * 2 ** 30 })).toBe(7);
  expect(automaticWorkers({ cores: 64, total: 3 * 2 ** 30 })).toBe(3);
});

test("real worker writes, reports, dashboard reads and live limits", async () => {
  const root = mkdtempSync(join(tmpdir(), "mcp-workers-"));
  const old = getConfig();
  const resize = (maxWorkers: number) => {
    setConfig({ ...old, dashboard: { ...old.dashboard, maxWorkers } });
    schedule();
  };
  try {
    resize(1);
    const store = backgroundStore({ ...old.flows, db: join(root, "flows.db"), maxRows: 2 });
    const row = {
      start: 4,
      end: 10,
      src: "192.0.2.1",
      dst: "192.0.2.2",
      srcPort: 55555,
      dstPort: 443,
      protocol: 6,
      bytes: 15,
      packets: 1,
      version: 9 as const,
    };
    const writes = [
      store.insert([row]),
      store.insert([
        { ...row, start: 6 },
        { ...row, start: 7 },
      ]),
    ];
    expect(workerStatus()).toMatchObject({ active: 1, limit: 1, queued: 1 });
    await Promise.all(writes);
    expect(await store.stats()).toMatchObject({
      evicted: 1,
      rawRows: 2,
      rollupRows: 1,
      oldestRaw: 6,
      newestRaw: 7,
    });
    resize(2);
    const args = { query: { from: 1, to: 12 }, dimension: "source" as const, limit: 5 };
    const reports = Promise.all([
      flowReport(store, "top", args),
      flowReport(store, "analysis", args),
      flowReport(store, "timeline", args),
    ]);
    expect(workerStatus()).toMatchObject({ active: 2, queued: 1 });
    resize(1);
    const [top, analysis, timeline] = await reports;
    expect(top.totals.bytes).toBe(30);
    expect(analysis?.sources[0].key).toBe(row.src);
    expect(timeline.keys).toEqual([row.src]);
    expect(workerStatus()).toMatchObject({ active: 1, queued: 0 });
    const path = join(root, "events.db");
    await expect(processJob({ type: "meta", path })).rejects.toThrow();
    const db = await openSqliteStore(path);
    db.close();
    expect(await processJob({ type: "meta", path })).toEqual({ tools: [], devices: [], total: 0 });
    expect(
      await processJob({ type: "events", path, now: 100, windowMs: 50, buckets: 2 }),
    ).toMatchObject({ total: 0 });
    const writer = await openSqliteStore(path);
    try {
      writer.insert({
        id: "first",
        ts: 42,
        tool: "list_interfaces",
        title: "Interfaces",
        risk: "READ",
        durationMs: 1,
        isError: false,
        input: "{}",
        output: "name=ether1 password=hidden",
        outputBytes: 27,
        hasStructured: false,
        truncated: false,
      });
      const read = (q: string) => processJob({ type: "eventPage", path, filter: { q } });
      expect(await read("ether1")).toEqual({ events: writer.query({ q: "ether1" }), total: 1 });
      expect(await read("hidden")).toEqual({ events: [], total: 1 });
    } finally {
      writer.close();
    }
    expect(await store.prune(40 * 86400000)).toEqual({ rawDeleted: 2, rollupDeleted: 1 });
    expect(await store.stats()).toMatchObject({ evicted: 3, rawRows: 0, rollupRows: 0 });
  } finally {
    setConfig(old);
    rmSync(root, { recursive: true, force: true });
  }
});
