/// <reference types="bun" />
import { expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getConfig, setConfig } from "../src/core/runtime";
import { MikrotikConfigSchema } from "../src/config";
import {
  accountOverview,
  accountProfile,
  hasAccountVpnProfile,
  listAccountVpnProfiles,
  setAccountVpnProfile,
} from "../src/proxy-portal/account";
import { ProxyUsageStore, sharedWhatsAppAccount } from "../src/observability/proxy-usage-history";
import { OpenVpnHistoryStore } from "../src/observability/openvpn-history";
import type { OpenVpnSession } from "../src/core/openvpn-sessions-model";
import { generateWireGuardKeypair } from "../src/tools/vpn-onboard";
import * as connector from "../src/core/connector";

test("downloads exact VPN assignments and keeps the administrator inventory free of secrets", async () => {
  const dir = await mkdtemp(join(tmpdir(), "portal-profile-"));
  const old = getConfig();
  const dbPath = join(dir, "events.db");
  setConfig(
    MikrotikConfigSchema.parse({ devices: { home: {}, other: {} }, dashboard: { dbPath } }),
  );
  try {
    const body = "client\nremote vpn.example.test 1194\n<key>\nprivate-example\n</key>\n";
    for (const directive of [
      "up",
      "plugin",
      "config",
      "management",
      "<connection>\nup\n</connection>",
    ]) {
      await expect(
        setAccountVpnProfile("home", "alice", "openvpn", `${body + directive}\n`),
      ).rejects.toMatchObject({ status: 400 });
    }
    await setAccountVpnProfile("home", "user/../ALICE", "openvpn", body);
    expect(await listAccountVpnProfiles("home")).toEqual([
      { username: "user/../ALICE", protocol: "openvpn" },
    ]);
    expect(await hasAccountVpnProfile("home", "user/../ALICE", "openvpn")).toBe(true);
    expect((await accountProfile("home", "user/../ALICE", "openvpn")).content).toBe(body);
    expect((await stat(`${dbPath}.portal/accounts.sqlite`)).mode & 0o077).toBe(0);
    for (const [device, user] of [
      ["home", "ALICE"],
      ["other", "user/../ALICE"],
      ["home", "user/../alice"],
    ])
      await expect(accountProfile(device, user, "openvpn")).rejects.toMatchObject({ status: 404 });
    await setAccountVpnProfile("home", "user/../ALICE", "openvpn", null);
    expect(await hasAccountVpnProfile("home", "user/../ALICE", "openvpn")).toBe(false);
  } finally {
    setConfig(old);
    await rm(dir, { recursive: true, force: true });
  }
});

test("WireGuard binding derives the uploaded client key and rejects a different account tag before gateway writes", async () => {
  const old = getConfig(),
    dir = await mkdtemp(join(tmpdir(), "portal-wg-"));
  setConfig(
    MikrotikConfigSchema.parse({ devices: { home: {} }, dashboard: { dbPath: join(dir, "m.db") } }),
  );
  const { publicKey, privateKey } = generateWireGuardKeypair();
  const config = `[Interface]\nPrivateKey = ${privateKey}\n\n[Peer]\nPublicKey = ${publicKey}\n`;
  const run = spyOn(connector, "executeMikrotikCommand").mockResolvedValue(
    JSON.stringify([
      {
        ".id": "*1",
        "public-key": publicKey,
        comment: "vpn-user: bob",
        disabled: true,
      },
    ]),
  );
  try {
    for (const extra of ["PostUp = unused", `[Interface]\nPrivateKey = ${privateKey}`]) {
      await expect(
        setAccountVpnProfile("home", "alice", "wireguard", `${config}\n${extra}`),
      ).rejects.toMatchObject({ status: 400 });
    }
    expect(run.mock.calls).toHaveLength(0);
    await expect(
      setAccountVpnProfile("home", "alice", "wireguard", config, true),
    ).rejects.toMatchObject({ status: 409 });
    expect(run.mock.calls).toHaveLength(1);
    expect(run.mock.calls[0][0]).toContain(publicKey);
    expect(run.mock.calls[0][0]).not.toContain(privateKey);
    expect(await hasAccountVpnProfile("home", "alice", "wireguard")).toBe(false);
    run.mockResolvedValue(
      JSON.stringify([
        { ".id": "*1", "public-key": publicKey, comment: "vpn-user: alice", disabled: true },
      ]),
    );
    await setAccountVpnProfile("home", "alice", "wireguard", config, false);
    await expect(accountProfile("home", "alice", "wireguard")).rejects.toMatchObject({
      status: 403,
    });
    run.mockResolvedValue(
      JSON.stringify([
        { ".id": "*1", "public-key": publicKey, comment: "vpn-user: bob", disabled: false },
      ]),
    );
    await expect(accountProfile("home", "alice", "wireguard")).rejects.toMatchObject({
      status: 409,
    });
    run.mockResolvedValue(
      JSON.stringify([
        { ".id": "*1", "public-key": publicKey, comment: "vpn-user: alice", disabled: false },
      ]),
    );
    expect((await accountProfile("home", "alice", "wireguard")).content).toBe(config);
    run.mockResolvedValue(
      JSON.stringify([
        { ".id": "*1", "public-key": publicKey, comment: "vpn-user: alice", disabled: true },
      ]),
    );
    await setAccountVpnProfile("home", "alice", "wireguard", null);
    expect(await hasAccountVpnProfile("home", "alice", "wireguard")).toBe(false);
  } finally {
    run.mockRestore();
    setConfig(old);
    await rm(dir, { recursive: true, force: true });
  }
});

test("private usage and live proxy sessions exclude other users, routers and ambiguous IP counters", async () => {
  const old = getConfig();
  setConfig(MikrotikConfigSchema.parse({ devices: { home: {} } }));
  const db = new Database(":memory:");
  const store = new ProxyUsageStore(db);
  const now = Date.now(),
    start = Math.floor(now / 86400000) * 86400000;
  for (const [name, value] of [
    ["alice", 2],
    ["bob", 6],
    [sharedWhatsAppAccount, 17],
    ["", 25], // Relay total already includes both named and ambiguous traffic.
  ] as const) {
    db.query("INSERT INTO proxy_hour VALUES(?,?,?,?,?,?,?,?,?)").run(
      "home",
      "whatsapp-accounts",
      start,
      name,
      value,
      10 * value,
      1,
      1,
      now,
    );
    db.query("INSERT INTO proxy_hour VALUES(?,?,?,?,?,?,?,?,?)").run(
      "other",
      "whatsapp-accounts",
      start,
      name,
      300,
      300,
      1,
      1,
      now,
    );
  }
  store.sessions.record("home", "whatsapp", now, {
    version: 1,
    generation: "a".repeat(32),
    sampledAt: now,
    sessions: ["alice", "bob", null].map((username, i) => ({
      id: String(i).repeat(32),
      username,
      startedAt: now - 50,
      lastSeenAt: now,
      endedAt: null,
      sourceIp: `192.0.2.${String(i + 1)}`,
      state: "active",
      uploadBytes: i,
      downloadBytes: i,
    })),
  });
  try {
    expect(store.namedAccountSeries("home", "whatsapp", null, start, now).series).toEqual([
      { ts: start, uploadBytes: 8, downloadBytes: 80, connections: 2 },
    ]);
    expect(store.seriesForAccount("home", "whatsapp", "alice", start, now).series).toEqual([
      { ts: start, uploadBytes: 2, downloadBytes: 20, connections: 1 },
    ]);
    expect(
      store.sessions.activeForAccount("home", "whatsapp", "alice", now).map((row) => row.sourceIp),
    ).toEqual(["192.0.2.1"]);
    expect(store.sessions.activeForAccount("home", "whatsapp", "alice", now + 130000)).toEqual([]);
    const out = await accountOverview("home", "alice", ["whatsapp"], { usage: store }, 7);
    expect(out.usage).toMatchObject({ days: 7, downloadBytes: 20, uploadBytes: 2, connections: 1 });
    expect(out.devices.map((row) => row.ip)).toEqual(["192.0.2.1"]);
    expect(JSON.stringify(out)).not.toContain("bob");
  } finally {
    setConfig(old);
    store.close();
  }
});

test("OpenVPN daily samples use only RADIUS sessions and count byte deltas in the observed UTC buckets", () => {
  const db = new Database(":memory:"),
    store = new OpenVpnHistoryStore(db);
  const day = Date.UTC(2026, 1, 1);
  const session: OpenVpnSession = {
    id: "*1",
    sessionId: "u",
    name: "alice",
    radius: true,
    callerId: "203.0.113.1",
    address: "192.0.2.1",
    uptime: "5s",
    uptimeSeconds: 5,
    downloadBytes: 2,
    uploadBytes: 5,
    encoding: "AES",
  };
  const ingest = (at: number, rows: OpenVpnSession[]) =>
    store.ingest({ observedAt: at, device: "home", sessions: rows, canDisconnect: false });
  try {
    ingest(day + 100, []);
    ingest(day + 10000, [session]);
    ingest(day + 20000, [
      { ...session, uptimeSeconds: 15, downloadBytes: 22, uploadBytes: 25 },
      {
        ...session,
        id: "*2",
        sessionId: "local",
        radius: false,
        downloadBytes: 5000,
        uploadBytes: 6000,
      },
    ]);
    expect(store.seriesForAccount("home", "alice", day, day + 21000).series).toEqual([
      { ts: day, downloadBytes: 22, uploadBytes: 25, connections: 1 },
    ]);
    expect(store.seriesForAccount("home", "bob", day, day + 21000).series).toEqual([]);
  } finally {
    store.close();
  }
});
