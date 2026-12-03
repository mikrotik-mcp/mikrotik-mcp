/// <reference types="bun" />
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openProxyUsageStore } from "../../src/observability/proxy-usage-history";

const t = Date.UTC(2026, 11, 3, 10, 0);
const row = (username: string, value: number, activeConnections = 0) => ({
  username,
  uploadBytes: value * 3,
  downloadBytes: value * 7,
  connections: value,
  activeConnections,
});
test("commits deltas once across collectors, keeps UTC gaps and isolates accounts, devices and protocols on reopen", async () => {
  const dir = mkdtempSync(join(tmpdir(), "proxy-usage-"));
  const path = join(dir, "history.db");
  const a = await openProxyUsageStore(path);
  const b = await openProxyUsageStore(path);
  try {
    a.record("home", "socks5", t, { epoch: "gate", users: [row("ali", 900, 1)] });
    const reading = { epoch: "gate", users: [row("ali", 902, 1), row("new", 4, 2)] };
    b.record("home", "socks5", t + 5000, reading);
    a.record("home", "socks5", t + 4000, { epoch: "gate", users: [row("ali", 901)] });
    a.record("home", "socks5", t + 6000, reading);
    const later = t + 2 * 3_600_000;
    a.failure("home", "socks5", later - 1000);
    expect(a.report("home", "socks5", 1, null, true, later - 800).status).toBe("unavailable");
    b.record("home", "socks5", later, {
      epoch: "gate",
      users: [row("ali", 903), row("new", 5, 3)],
    });
    const all = a.report("home", "socks5", 1, null, true, later);
    expect(all.totals).toEqual({
      bytes: 80,
      uploadBytes: 24,
      downloadBytes: 56,
      connections: 8,
      peakActive: 3,
    });
    expect(all.series.map((p) => p.ts)).toEqual([t, later]);
    expect(all.firstSampleAt).toBe(t);
    expect(all.status).toBe("collecting");
    const filtered = b.report("home", "socks5", 1, "ali", true, later);
    expect(filtered.totals).toMatchObject({ bytes: 30, connections: 3, peakActive: 1 });
    expect(filtered.users.map((x) => x.username)).toEqual(["new", "ali"]);
    expect(a.report("elsewhere", "socks5", 1, null, true, later).series).toEqual([]);
    expect(a.report("home", "mtproxy", 1, null, false, later).status).toBe("unconfigured");
    const reopened = await openProxyUsageStore(path);
    try {
      expect(reopened.report("home", "socks5", 7, null, true, later).totals).toEqual(all.totals);
      const lifetime = reopened.report(
        "home",
        "socks5",
        "all",
        null,
        true,
        later + 1100 * 86_400_000,
      );
      expect(lifetime.totals).toEqual(all.totals);
      expect(lifetime.bucketMs).toBe(4 * 86_400_000);
      expect(reopened.claim("home", "socks5", later)).toBe(true);
      expect(b.claim("home", "socks5", later + 1000)).toBe(false);
      reopened.release("home", "socks5", later);
      expect(b.claim("home", "socks5", later + 30_000)).toBe(true);
    } finally {
      reopened.close();
    }
  } finally {
    a.close();
    b.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test("handles a Telemt restart even when the new counters exceed the old, account retirement, and source replacement", async () => {
  const s = await openProxyUsageStore(":memory:");
  try {
    s.record("a", "mtproxy", t, {
      epoch: "server",
      startedAt: t - 90_000,
      users: [row("foo", 30)],
    });
    s.record("a", "mtproxy", t + 60_000, {
      epoch: "server",
      startedAt: t + 1000,
      users: [row("foo", 40, 3)],
    });
    s.record("a", "mtproxy", t + 65_000, { epoch: "server", startedAt: t + 1020, users: [] });
    s.record("a", "mtproxy", t + 75_000, {
      epoch: "server",
      startedAt: t + 1200,
      users: [row("foo", 2)],
    });
    s.record("a", "mtproxy", t + 85_000, {
      epoch: "replacement",
      startedAt: t - 900_000,
      users: [row("foo", 800)],
    });
    expect(s.report("a", "mtproxy", 30, null, true, t + 85_000).totals).toMatchObject({
      connections: 42,
      bytes: 420,
      peakActive: 3,
    });
  } finally {
    s.close();
  }
});

test("WhatsApp measures simultaneous channel peaks, rebases a replaced source and keeps data across process restarts", async () => {
  const store = await openProxyUsageStore(":memory:");
  function sample(
    at: number,
    generation: string,
    chat: number,
    media: number,
    chatActive: number,
    mediaActive: number,
    epoch = "dedicated",
  ) {
    store.record("r", "whatsapp", at, {
      epoch,
      generation,
      users: [row("chat", chat, chatActive), row("media", media, mediaActive)],
      live: {
        sampledAt: at,
        chat: { activeConnections: chatActive, backendUp: true },
        media: { activeConnections: mediaActive, backendUp: false },
      },
    });
  }
  try {
    sample(t, "one", 40, 50, 5, 0);
    sample(t + 1000, "one", 41, 55, 0, 6);
    sample(t + 2000, "two", 1, 2, 1, 1);
    sample(t + 3000, "different", 999, 1000, 0, 0, "new directory");
    const report = store.whatsAppReport("r", 1, null, true, t + 3000);
    expect(report.totals).toMatchObject({ connections: 9, peakActive: 6, bytes: 90 });
    expect(report.channels).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ channel: "chat", connections: 2, peakActive: 5 }),
        expect.objectContaining({ channel: "media", connections: 7, peakActive: 6 }),
      ]),
    );
    expect(report.live?.media.backendUp).toBe(false);
    expect(report).not.toHaveProperty("users");
    expect(store.whatsAppReport("r", 1, "chat", true, t + 3000).totals.bytes).toBe(20);
    expect(store.whatsAppReport("r", 1, null, true, t + 100000).live).toBeNull();
    store.failure("r", "whatsapp", t + 4000);
    expect(store.whatsAppReport("r", 1, null, true, t + 4100)).toMatchObject({
      status: "unavailable",
      live: null,
    });
  } finally {
    store.close();
  }
});

test("uses a separate source for named WhatsApp leases, shared IPs and the original channel timeline", async () => {
  const { sharedWhatsAppAccount } = await import("../../src/observability/proxy-usage-history");
  const s = await openProxyUsageStore(":memory:");
  function put(ts: number, n: number) {
    s.record("home", "whatsapp", ts, {
      epoch: "endpoint",
      generation: "boot",
      live: {
        sampledAt: ts,
        chat: { activeConnections: 1, backendUp: true },
        media: { activeConnections: 2, backendUp: true },
      },
      users: [row("chat", n * 5), row("media", n * 3)],
    });
    s.record("home", "whatsapp-accounts", ts, {
      epoch: "endpoint",
      generation: "instance1",
      sampledAt: ts,
      disconnectSupported: true,
      users: [row("chat", n, 1), row("media", 2 * n, 0), row(sharedWhatsAppAccount, n, 2)],
    });
  }
  try {
    put(t, 10);
    put(t + 30_000, 11);
    const all = s.accountReport("home", "whatsapp", 1, null, true, t + 31_000);
    expect(all.totals.bytes).toBe(80);
    expect(all.shared?.bytes).toBe(10);
    expect(all.users.map((u) => u.username).sort()).toEqual(["chat", "media"]);
    expect(s.accountReport("home", "whatsapp", 1, "chat", true, t + 31_000).totals.bytes).toBe(10);
    expect(s.whatsAppReport("home", 1, "chat", true, t + 31_000).totals.bytes).toBe(50);
    expect(s.online("home", "whatsapp", t + 30_000)).toEqual({
      sampledAt: t + 30_000,
      disconnectSupported: true,
      sharedActive: 2,
      users: [{ username: "chat", active: 1 }],
    });
    expect(s.online("home", "whatsapp", t + 121_000)).toBeNull();
    expect(s.online("other", "whatsapp", t + 30_000)).toBeNull();
    s.record("home", "whatsapp-accounts", t + 150_000, {
      epoch: "endpoint",
      generation: "instance2",
      sampledAt: t + 150_000,
      users: [row("chat", 3), row(sharedWhatsAppAccount, 0)],
    });
    const selected = s.accountReport("home", "whatsapp", 1, "chat", true, t + 150_100);
    expect(selected.totals.bytes).toBe(40);
    expect(
      s.accountReport("home", "whatsapp", 1, null, true, t + 5 * 24 * 3600_000).knownUsers,
    ).toEqual(["chat", "media"]);
  } finally {
    s.close();
  }
});

test("frozen SOCKS and WhatsApp account samples cannot manufacture new UTC buckets or active sessions", async () => {
  const s = await openProxyUsageStore(":memory:");
  const boundary = Date.UTC(2026, 1, 1, 1);
  try {
    for (const protocol of ["socks5", "whatsapp-accounts"] as const) {
      const liveProtocol = protocol === "socks5" ? "socks5" : "whatsapp";
      const stamp = boundary - 6_000;
      const reading = { epoch: "device", sampledAt: stamp, users: [row("jo", 15, 2)] };
      s.record("r", protocol, stamp, reading);
      s.record("r", protocol, boundary + 5_000, reading);
      s.record("r", protocol, boundary + 15_000, { ...reading, sampledAt: stamp - 1 });
      const report = s.report("r", protocol, 1, "jo", true, boundary + 95_000);
      expect(report.status).toBe("unavailable");
      expect(report.lastSampleAt).toBe(stamp);
      expect(report.series).toHaveLength(1);
      expect(report.series[0].ts).toBe(boundary - 3600_000);
      expect(s.online("r", liveProtocol, boundary + 95_000)).toBeNull();
      s.record("r", protocol, boundary + 100_000, {
        ...reading,
        sampledAt: boundary + 100_000,
        users: [row("jo", 16, 0)],
      });
      expect(s.online("r", liveProtocol, boundary + 100_001)?.users).toEqual([]);
      expect(s.report("r", protocol, 1, "jo", true, boundary + 100_001).series[1]).toMatchObject({
        peakActive: 0,
        connections: 1,
      });
      s.failure("r", protocol, boundary + 100_002);
      expect(s.online("r", liveProtocol, boundary + 100_003)).toBeNull();
    }
    const legacy = {
      epoch: "old",
      sampledAt: boundary - 6_000,
      users: [row("jo", 15, 2)],
      historyMaxAgeMs: 20 * 60_000,
    };
    s.record("legacy", "socks5", boundary - 6_000, legacy);
    s.record("legacy", "socks5", boundary + 100_000, legacy);
    const report = s.report("legacy", "socks5", 1, null, true, boundary + 100_000);
    expect(report.status).toBe("collecting");
    expect(report.series).toHaveLength(1);
    expect(s.online("legacy", "socks5", boundary + 100_000)).toBeNull();
  } finally {
    s.close();
  }
});
