/// <reference types="bun" />
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { parseProxyUpload } from "../../src/core/web-proxy-upload";
import { join } from "node:path";
import {
  openProxyHistory,
  PROXY_RANGES,
  proxyReading,
  proxyReport,
} from "../../src/observability/web-proxy-history";

function reading(ts: number, value: number) {
  return {
    ts,
    uptime: ts / 1000,
    received: value,
    sent: value * 2,
    requests: value,
    clients: 2,
    servers: 1,
  };
}
test("reads RouterOS monitor units and distinguishes missing counters from idle readings", () => {
  const raw =
    "uptime: 10m\nreceived-from-servers: 2KiB\nsent-to-clients: 0B\nrequests: 0\nclient-connections: 3";
  expect(proxyReading(raw, 1000)).toEqual({
    ts: 1000,
    uptime: 600,
    received: 2048,
    sent: 0,
    requests: 0,
    clients: 3,
    servers: null,
  });
  expect(proxyReading("status: stopped", 1000)).toBeNull();
});
test("clips measured deltas to the window and keeps gaps, restarts and counter resets out of totals", () => {
  const rows = [
    reading(0, 0),
    reading(15000, 150),
    reading(30000, 0),
    reading(45000, 150),
    reading(120000, 600),
    { ...reading(135000, 750), uptime: 1 },
    { ...reading(150000, 750), uptime: 16 },
  ];
  const report = proxyReport(rows, 5000, 155000);
  expect(report).toMatchObject({ coveredMs: 40000, received: 250, sent: 500, requests: 250 });
  expect(report.points[0]).toMatchObject({ rx: 80, tx: 160 });
  expect(report.points[20]).toMatchObject({ rx: null, tx: null });
  expect(report.points.at(-3)).toMatchObject({ rx: 0, tx: 0 });
});
test("retains historical samples across restarts and isolates routers in every time range", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mcp-proxy-"));
  const path = join(dir, "history.db");
  const now = Date.now();
  const history = await openProxyHistory(path);
  try {
    for (const [offset, delta] of [
      [0, 1],
      [1800000, 2],
      [7200000, 4],
      [2 * 86400000, 8],
      [8 * 86400000, 16],
    ]) {
      history.record("a", reading(now - offset - 15000, 0));
      history.record("a", reading(now - offset, delta));
    }
    history.record("b", reading(now, 999));
    history.prune();
    history.close();
    const reopened = await openProxyHistory(path);
    try {
      const expected = { "15m": 1, "1h": 3, "24h": 7, "7d": 15 };
      for (const range of Object.keys(PROXY_RANGES) as (keyof typeof PROXY_RANGES)[]) {
        const report = reopened.report("a", range, now);
        expect(report.received).toBe(expected[range]);
        expect(report.points).toHaveLength(60);
        expect(report.latest?.received).toBe(1);
      }
      expect(reopened.report("b", "7d", now)).toMatchObject({
        coveredMs: 0,
        latest: { received: 999 },
      });
      expect(reopened.report("c", "7d", now)).toMatchObject({ coveredMs: 0, latest: null });
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("upload uses active TCP counters for the dedicated source only", () => {
  const text = [
    "10.0.0.1",
    "*72 10.0.0.1 14142 tcp false false false",
    "*73 10.0.0.1/32 1122406455 tcp false false false",
    "*74 10.0.0.2 99 tcp false false false",
    "*75 10.0.0.1 99 tcp true false false",
    "*76 10.0.0.1 99 tcp false true false",
    "*77 10.0.0.1 99 tcp false false true",
    "*78 10.0.0.1 99 udp false false false",
    "*79 10.0.0.1 18446744073709551615 tcp false false false",
    "*80  0  false false false",
    "1h",
  ].join("\r\n");
  const rules = parseProxyUpload(text)!.rules;
  expect(rules.filter((rule) => rule.matched).map((rule) => rule.id)).toEqual(["*72", "*73"]);
  expect(rules[7].bytes).toBe("18446744073709551615");
  expect(
    parseProxyUpload("0.0.0.0\n*1 0.0.0.0 0 tcp false false false\n1h")?.rules[0].matched,
  ).toBe(false);
  expect(parseProxyUpload("10.0.0.1\n1h")?.rules).toEqual([]);
  expect(parseProxyUpload("::\r\n1w2d03:04:05\r\n")).toEqual({
    srcAddress: "::",
    routerUptimeSeconds: 788645,
    rules: [],
  });
  expect(parseProxyUpload("failure: no permissions")).toBeUndefined();
});

test("calendar totals survive proxy and MCP restarts, counter resets and raw sample retention", async () => {
  const dir = mkdtempSync(join(tmpdir(), "proxy-calendar-"));
  const path = join(dir, "web-proxy.db");
  let db = await openProxyHistory(path);
  const midnight = new Date(2022, 1, 1).getTime();
  function record(offset: number, uptime: number, sent: number, a: number, b: number) {
    db.record("home", { ...reading(midnight + offset * 1000, 1), sent, uptime, upload: { a, b } });
  }
  try {
    record(-10, 9000, 800, 400, 40);
    record(10, 9020, 900, 450, 50);
    record(10, 9020, 900, 450, 50);
    record(9, 9019, 899, 449, 50);
    record(20, 9010, 900, 450, 50);
    record(21, 9009, 890, 440, 45);
    record(30, 9040, 920, 4, 55);
    record(40, 5, 50, 1, 2);
    db.prune();
    db.close();
    db = await openProxyHistory(path);
    record(50, 15, 70, 6, 7);
    record(86450, 86415, 80, 10, 10);
    expect(db.usage("home", "daily", true).rows).toEqual([
      { period: "2022-02-02", upload: 7, download: 10, partial: 1 },
      { period: "2022-02-01", upload: 52, download: 140, partial: 1 },
      { period: "2022-01-31", upload: 30, download: 50, partial: 0 },
    ]);
    expect(db.usage("home", "monthly", true).rows).toEqual([
      { period: "2022-02", upload: 59, download: 150, partial: 1 },
      { period: "2022-01", upload: 30, download: 50, partial: 0 },
    ]);
    expect(db.usage("other", "daily", true).rows).toEqual([]);
    expect(db.usage("home", "daily", false).rows[0]?.upload).toBeNull();
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("imports old samples exactly once, without charging the first reading or stale uptimes", async () => {
  const { Database } = await import("bun:sqlite");
  const dir = mkdtempSync(join(tmpdir(), "proxy-legacy-"));
  const path = join(dir, "old.db");
  try {
    const old = new Database(path, { create: true });
    old.run(
      "CREATE TABLE proxy_samples(device TEXT,ts INTEGER,received INTEGER,sent INTEGER,requests INTEGER,uptime INTEGER,clients INTEGER,servers INTEGER, PRIMARY KEY(device,ts)) WITHOUT ROWID",
    );
    for (const name of ["r1", "r2"])
      for (const [ts, sent, up] of [
        [1000, 1e9, 1026667],
        [1918, 1e9, 1026661],
        [17000, 1e9 + 25, 1026683],
      ] as const)
        old.query("INSERT INTO proxy_samples VALUES(?,?,0,?,0,?,0,0)").run(name, ts, sent, up);
    old.close();
    for (let i = 0; i < 2; i++) {
      const h = await openProxyHistory(path);
      try {
        for (const name of ["r1", "r2"])
          expect(h.usage(name, "daily", true).rows[0]).toMatchObject({
            upload: null,
            download: 25,
            partial: 1,
          });
      } finally {
        h.close();
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a router restart can replace rule IDs, a proxy-only restart preserves firewall deltas", async () => {
  const h = await openProxyHistory(":memory:");
  try {
    const start = new Date(2026, 0, 1, 12).getTime();
    h.record("lab", { ...reading(start, 3), uptime: 400, routerUptime: 500, upload: { a: 100 } });
    h.record("lab", {
      ...reading(start + 15000, 7),
      uptime: 5,
      routerUptime: 515,
      upload: { a: 150 },
    });
    h.record("lab", {
      ...reading(start + 75000, 10),
      uptime: 4,
      routerUptime: 5,
      upload: { b: 250 },
    });
    expect(h.usage("lab", "daily", true).rows[0]).toMatchObject({
      upload: 300,
      download: 34,
      partial: 1,
    });
  } finally {
    h.close();
  }
});
