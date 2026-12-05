/// <reference types="bun" />
import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import {
  initializeWireguardHistory,
  observeWireguardInterval,
} from "../../src/observability/portal-wireguard-history";
import { ProxySessionStore } from "../../src/observability/proxy-session-store";
import { OpenVpnHistoryStore } from "../../src/observability/openvpn-history";
import type { ProxySession } from "../../src/core/proxy-session-audit";

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getConfig, setConfig } from "../../src/core/runtime";
import { MikrotikConfigSchema } from "../../src/config";
import { resourceDb, portalOperations, activity } from "../../src/proxy-portal/resource-store";

test("WireGuard intervals split at endpoint and sample gaps; stale samples cannot close the current interval", () => {
  const db = new Database(":memory:");
  try {
    initializeWireguardHistory(db);
    const account = { device: "lab", username: "alice", peer: "public" };
    const tick = (at: number, ip: string, active: boolean, contiguous: boolean) =>
      observeWireguardInterval(db, account, { at, ip, active, contiguous, up: 3, down: 5 });
    tick(10, "192.0.2.1", true, false);
    tick(12, "192.0.2.1", true, true);
    tick(15, "192.0.2.2", true, true);
    tick(11, "192.0.2.1", false, true);
    tick(30, "192.0.2.2", true, false);
    tick(31, "192.0.2.2", false, true);
    const rows = db
      .query("SELECT started,lastSeen,closed,down,up FROM portal_wg_interval ORDER BY started")
      .all();
    expect(rows).toEqual([
      { started: 10, lastSeen: 12, closed: 1, down: 5, up: 3 },
      { started: 15, lastSeen: 15, closed: 1, down: 0, up: 0 },
      { started: 30, lastSeen: 30, closed: 1, down: 0, up: 0 },
    ]);
  } finally {
    db.close();
  }
});

test("proxy session filtering happens before counting and paging", () => {
  const db = new Database(":memory:");
  try {
    const store = new ProxySessionStore(db, 100);
    const rows = ["alice", "bob", "alice", null].map(
      (username, i) =>
        ({
          id: String(i),
          username,
          startedAt: 110 + i,
          lastSeenAt: 120,
          endedAt: 120,
          state: "closed",
          sourceIp: "192.168.10.1",
          uploadBytes: 3,
          downloadBytes: 7,
        }) as ProxySession,
    );
    store.record("lab", "whatsapp", 130, {
      version: 1,
      generation: "a".repeat(32),
      sampledAt: 130,
      sessions: rows,
    });
    const page = store.report("lab", "whatsapp", true, 1, 1, 140, { username: "alice", from: 100 });
    expect(page.total).toBe(2);
    expect(page.rows.map((r) => r.id)).toEqual(["0"]);
    expect(
      store
        .report("lab", "whatsapp", true, 50, 0, 140, { username: "alice", from: 112 })
        .rows.map((r) => r.id),
    ).toEqual(["2"]);
    expect(store.report("other", "whatsapp", true, 50, 0, 140, { from: 0 }).total).toBe(0);
  } finally {
    db.close();
  }
});

test("RADIUS history excludes local OpenVPN logins and can sum day buckets across users", () => {
  const db = new Database(":memory:");
  const store = new OpenVpnHistoryStore(db);
  try {
    for (const [id, radius] of [
      ["p1", 1],
      ["p2", 0],
    ] as const) {
      db.query(
        "INSERT INTO ovpn_history(id,device,user,identity,ip,tunnel,started,firstSeen,lastSeen,uptime,uncertain,country,countryCode,asn,organization,geoStatus,radius) VALUES(?, 'lab','alice','id','192.0.2.2','10.0.0.1',1,1,10,9,0,'','','','','pending',?)",
      ).run(id, radius);
    }
    const report = store.report(
      { device: "lab", user: "alice", from: 0, to: 50, offset: 0, radiusOnly: true },
      50,
    );
    expect(report.sessions.map((r) => r.id)).toEqual(["p1"]);
    expect(report.totals.connections).toBe(1);
    db.exec(
      "INSERT INTO ovpn_radius_usage VALUES('lab','alice',0,10,2,1),('lab','bob',0,8,7,1),('else','bob',0,100,100,1)",
    );
    expect(store.seriesForAccount("lab", null, 0, 50).series).toEqual([
      { ts: 0, downloadBytes: 18, uploadBytes: 9, connections: 2 },
    ]);
  } finally {
    store.close();
  }
});

test("portal inventory and activity page independently with exact router, account and protocol totals", async () => {
  const dir = await mkdtemp(join(tmpdir(), "portal-ops-pages-"));
  const old = getConfig();
  try {
    setConfig(
      MikrotikConfigSchema.parse({
        devices: { lab: {}, other: {} },
        dashboard: { dbPath: join(dir, "events.db") },
      }),
    );
    await resourceDb((db) => {
      const insert = db.query(
        "INSERT INTO portal_resource(id,device,username,protocol,label,state,createdAt,requestId,touched) VALUES(?,?,?,?,?,'active',?,?,?)",
      );
      for (let i = 0; i < 56; i++) {
        const device = i === 0 ? "other" : "lab";
        const user = i === 1 ? "bob" : "alice";
        const protocol = i === 2 ? "socks5" : "mtproxy";
        insert.run(String(i), device, user, protocol, `test ${i}`, i, String(i), i);
        activity(db, device, user, "resource.issue", "user", protocol, String(i));
      }
    });
    const first = await portalOperations("lab", "mtproxy", "alice");
    const next = await portalOperations("lab", "mtproxy", "alice", 50, 50);
    expect(first.counts).toEqual({ resources: 53, inUse: 53, activity: 53 });
    expect(first.items).toHaveLength(50);
    expect(next.items).toHaveLength(3);
    expect(next.activity).toHaveLength(3);
    expect(new Set([...first.activity, ...next.activity].map((e) => e.id)).size).toBe(53);
    expect((await portalOperations("lab", "mtproxy")).counts.resources).toBe(54);
  } finally {
    setConfig(old);
    await rm(dir, { recursive: true, force: true });
  }
});
