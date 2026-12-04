/// <reference types="bun" />
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auditFreshMs, parseProxySessionSnapshot } from "../../src/core/proxy-session-audit";
import type { ProxySession } from "../../src/core/proxy-session-audit";
import { openProxyUsageStore } from "../../src/observability/proxy-usage-history";

const start = Date.UTC(2026, 11, 4);
const token = (n: number) => n.toString(16).padStart(32, "0");
function connection(n: number, patch: Partial<ProxySession> = {}): ProxySession {
  return {
    id: token(n),
    username: "user",
    sourceIp: "fd00::7",
    startedAt: start,
    lastSeenAt: start,
    endedAt: null,
    state: "active",
    uploadBytes: 120,
    downloadBytes: 300,
    ...patch,
  };
}
const sample = (sampledAt: number, ...sessions: ProxySession[]) => ({
  version: 1 as const,
  generation: token(999),
  sampledAt,
  sessions,
});

test("validates the relay snapshot before storage, including identity, IP, clocks and byte counters", () => {
  const shared = sample(start, connection(1, { username: null }));
  expect(parseProxySessionSnapshot(shared, "whatsapp", start)).toEqual(shared);
  for (const protocol of ["mtproxy", "socks5"] as const) {
    expect(() => parseProxySessionSnapshot(shared, protocol, start)).toThrow();
    const named = sample(start, connection(1, { username: "کاربر", sourceIp: "10.0.0.1" }));
    expect(parseProxySessionSnapshot(named, protocol, start)).toEqual(named);
  }
  const idle = sample(start);
  expect(parseProxySessionSnapshot(idle, "socks5", start + 110_000)).toEqual(idle);
  expect(() => parseProxySessionSnapshot(idle, "socks5", start + 151_000)).toThrow();
  expect(() => parseProxySessionSnapshot(idle, "mtproxy", start + 110_000)).toThrow();
  const now = start + 10;
  for (const patch of [
    { sourceIp: "example.com" },
    { sourceIp: "10.0.0.1:1234" },
    { sourceIp: "fe80::1%eth0" },
    { username: "name\n" },
    { username: "ی".repeat(128) },
    { id: "incomplete" },
    { startedAt: now + 1 },
    { lastSeenAt: now + 1 },
    { state: "closed" as const },
    { endedAt: now },
    { state: "closed" as const, endedAt: start, lastSeenAt: now },
    { uploadBytes: -1 },
    { downloadBytes: 1.5 },
    { uploadBytes: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    expect(() =>
      parseProxySessionSnapshot(sample(now, connection(1, patch)), "socks5", now),
    ).toThrow();
  }
  expect(() =>
    parseProxySessionSnapshot(sample(now, connection(1), connection(1)), "socks5", now),
  ).toThrow();
  expect(() =>
    parseProxySessionSnapshot(sample(start, connection(1)), "socks5", start + auditFreshMs + 1),
  ).toThrow();
  expect(() => parseProxySessionSnapshot(sample(start + 30_001), "socks5", start)).toThrow();
  expect(() =>
    parseProxySessionSnapshot({ ...sample(start), version: 2 }, "socks5", start),
  ).toThrow();
});

test("replays live and closed sessions once, including a connection entirely between polls, and preserves them across restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "proxy-session-audit-"));
  const path = join(dir, "usage.db");
  const store = await openProxyUsageStore(path);
  try {
    const twin = connection(2, { sourceIp: "10.0.0.8" });
    store.sessions.record("home", "socks5", start, sample(start, connection(1), twin));
    const end = start + 500;
    const finished = connection(1, {
      state: "closed",
      lastSeenAt: end,
      endedAt: end,
      uploadBytes: 500,
      downloadBytes: 750,
    });
    const brief = connection(3, {
      startedAt: start + 100,
      lastSeenAt: end,
      endedAt: end,
      state: "closed",
    });
    const next = sample(end, finished, brief, { ...twin, lastSeenAt: end });
    store.sessions.record("home", "socks5", end, next);
    store.sessions.record("home", "socks5", end + 1, next);
    store.sessions.record("home", "socks5", start + 1, sample(end + 1, connection(1)));
    store.sessions.record(
      "other",
      "socks5",
      end,
      sample(end, connection(1, { username: "other-router" })),
    );
    store.sessions.record("home", "whatsapp", end, sample(end, connection(1, { username: null })));
    expect(store.sessions.report("home", "socks5", true, 2, 0, end)).toMatchObject({
      status: "collecting",
      sampledAt: end,
      total: 3,
      rows: [
        { id: brief.id, startedAt: brief.startedAt, endedAt: end },
        { ...twin, lastSeenAt: end, location: null },
      ],
    });
    const reopened = await openProxyUsageStore(path);
    try {
      expect(reopened.sessions.report("home", "socks5", true, 2, 2, end).rows).toEqual([
        { ...finished, location: null },
      ]);
      expect(reopened.sessions.report("other", "socks5", true, 2, 0, end).rows[0].username).toBe(
        "other-router",
      );
      expect(
        reopened.sessions.report("home", "whatsapp", true, 2, 0, end).rows[0].username,
      ).toBeNull();
      expect(reopened.sessions.report("home", "mtproxy", true, 2, 0, end)).toEqual({
        status: "waiting",
        sampledAt: null,
        total: 0,
        rows: [],
      });
    } finally {
      reopened.close();
    }
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("keeps the last observed counters through gaps, reader failures and interrupted connections", async () => {
  const store = await openProxyUsageStore(":memory:");
  try {
    const audit = store.sessions;
    const report = (now: number) => audit.report("r", "mtproxy", true, 10, 0, now);
    audit.record("r", "mtproxy", start, sample(start, connection(1)));
    expect(report(start + auditFreshMs + 1)).toMatchObject({
      status: "unavailable",
      rows: [{ state: "unknown", lastSeenAt: start, endedAt: null }],
    });
    audit.failure("r", "mtproxy", start + 2, "unsupported");
    audit.failure("r", "mtproxy", start + 1, "unavailable");
    expect(report(start + 2)).toMatchObject({
      status: "unsupported",
      sampledAt: start,
      rows: [{ state: "unknown", uploadBytes: 120 }],
    });
    audit.record("r", "mtproxy", start + 3, sample(start + 3));
    expect(report(start + 3)).toMatchObject({
      status: "collecting",
      rows: [{ state: "unknown", endedAt: null }],
    });
    audit.record(
      "r",
      "mtproxy",
      start + 4,
      sample(start + 4, connection(1, { state: "interrupted" })),
    );
    audit.record(
      "r",
      "mtproxy",
      start + 5,
      sample(start + 5, connection(1, { lastSeenAt: start + 5 })),
    );
    expect(report(start + 5).rows).toMatchObject([
      { state: "interrupted", lastSeenAt: start, endedAt: null },
    ]);
    const closed = connection(1, { state: "closed", endedAt: start + 9, lastSeenAt: start + 9 });
    audit.record("r", "mtproxy", start + 10, sample(start + 10, closed));
    audit.record("r", "mtproxy", start + 11, sample(start + 11, connection(1)));
    expect(report(start + 11).rows).toEqual([{ ...closed, location: null }]);
    expect(audit.report("r", "mtproxy", false, 10, 0, start + 12)).toMatchObject({
      status: "unconfigured",
      total: 1,
    });
  } finally {
    store.close();
  }
});

test("a successful fresh replay restores collection and a delayed response cannot move the latest attempt backwards", async () => {
  const store = await openProxyUsageStore(":memory:");
  try {
    const audit = store.sessions;
    const first = sample(start, connection(1));
    audit.record("r", "socks5", start, first);
    audit.failure("r", "socks5", start + 2, "unavailable");
    audit.record("r", "socks5", start + 4, first);
    audit.failure("r", "socks5", start + 3, "unsupported");
    audit.record("r", "socks5", start + 6, sample(start - 1));
    audit.failure("r", "socks5", start + 5, "unavailable");
    expect(audit.report("r", "socks5", true, 10, 0, start + 6)).toMatchObject({
      status: "collecting",
      sampledAt: start,
      total: 1,
      rows: [{ id: token(1), state: "active", lastSeenAt: start }],
    });
  } finally {
    store.close();
  }
});

test("keeps the original account, address and counters when later samples recycle an ID or move counters backwards", async () => {
  const store = await openProxyUsageStore(":memory:");
  try {
    const live = connection(1);
    const update = (ms: number, patch: Partial<ProxySession>) => {
      const observed = start + ms;
      store.sessions.record(
        "r",
        "socks5",
        observed,
        sample(observed, { ...live, lastSeenAt: observed, ...patch }),
      );
    };
    update(0, {});
    update(1, { username: "different" });
    update(2, { sourceIp: "fd00::8" });
    update(3, { startedAt: start + 1 });
    update(4, { uploadBytes: 119, downloadBytes: 9999 });
    expect(store.sessions.report("r", "socks5", true, 10, 0, start + 4).rows).toEqual([
      { ...live, state: "unknown", location: null },
    ]);
    update(5, { uploadBytes: 123, downloadBytes: 400 });
    expect(store.sessions.report("r", "socks5", true, 10, 0, start + 5).rows).toEqual([
      { ...live, lastSeenAt: start + 5, uploadBytes: 123, downloadBytes: 400, location: null },
    ]);
  } finally {
    store.close();
  }
});

test("retains live connections alongside the newest historical rows within each device and protocol", async () => {
  const store = await openProxyUsageStore(":memory:", 2);
  try {
    const closed = [2, 3, 4, 5].map((n) =>
      connection(n, {
        startedAt: start + n,
        lastSeenAt: start + n,
        endedAt: start + n,
        state: "closed",
      }),
    );
    const now = start + 10;
    store.sessions.record("r", "socks5", now, sample(now, connection(1), ...closed));
    store.sessions.record("r", "whatsapp", now, sample(now, closed[0]));
    expect(
      store.sessions.report("r", "socks5", true, 10, 0, now).rows.map((row) => row.id),
    ).toEqual([token(5), token(4), token(1)]);
    expect(
      store.sessions.report("r", "whatsapp", true, 10, 0, now).rows.map((row) => row.id),
    ).toEqual([token(2)]);
  } finally {
    store.close();
  }
});

test("a cold public IP is marked pending while private addresses display no location", async () => {
  const store = await openProxyUsageStore(":memory:");
  try {
    store.sessions.record(
      "r",
      "socks5",
      start,
      sample(start, connection(1), connection(2, { sourceIp: "192.0.2.173" })),
    );
    const [cold, local] = store.sessions.report("r", "socks5", true, 10, 0, start).rows;
    expect(cold).toMatchObject({ sourceIp: "192.0.2.173", location: null, locationPending: true });
    expect(local).toMatchObject({ sourceIp: "fd00::7", location: null });
    expect(local).not.toHaveProperty("locationPending");
  } finally {
    store.close();
  }
});
