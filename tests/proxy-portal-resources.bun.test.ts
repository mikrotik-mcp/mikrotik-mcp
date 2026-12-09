import { Database } from "bun:sqlite";
/// <reference types="bun" />
import { afterEach, beforeEach, expect, spyOn, test, mock } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getConfig, setConfig } from "../src/core/runtime";
import { MikrotikConfigSchema } from "../src/config";
import * as policy from "../src/observability/portal-access";
import * as marker from "../src/proxy-portal/whatsapp-resource";
import {
  issuePortalResource,
  legacyPortalProfile,
  listPortalResources,
  openPortalResource,
  portalOperations,
  reconcilePortalResources,
  recordPortalActivity,
  revokePortalResource,
  setPortalQuota,
} from "../src/proxy-portal/resources";
import {
  portalLimitSummary,
  resourceDb,
  setPortalCapacity,
} from "../src/proxy-portal/resource-store";
import {
  ensureReplacement,
  assignedIdentity,
  assertOpenVpnForwarder,
} from "../src/proxy-portal/vpn-retirement";
import { sumTelegramCounters } from "../src/proxy-portal/telegram-accounting";
import { setAccountVpnProfile } from "../src/proxy-portal/account-storage";
let old: ReturnType<typeof getConfig>;
let dir: string;
let active: boolean;
const markers = new Set<string>();
const generate = (label: string) => ({
  protocol: "whatsapp" as const,
  label,
  requestId: randomUUID(),
});
beforeEach(async () => {
  old = getConfig();
  dir = await mkdtemp(join(tmpdir(), "portal-issued-"));
  setConfig(
    MikrotikConfigSchema.parse({
      devices: {
        home: { whatsapp: { containerName: "test-only", publicHost: "chat.example.test" } },
      },
      dashboard: { dbPath: join(dir, "events.sqlite") },
    }),
  );
  active = true;
  markers.clear();
  spyOn(policy, "hasEnabledPortalAccount").mockImplementation(async () => active);
  spyOn(policy, "readPortalAccess").mockResolvedValue({
    whatsapp: true,
    openvpn: true,
    mtproxy: false,
    wireguard: false,
    socks5: false,
  });
  spyOn(marker, "publishWhatsAppResource").mockImplementation(async (_device, _user, id, on) => {
    if (on) markers.add(id);
    else markers.delete(id);
  });
});
afterEach(async () => {
  mock.restore();
  setConfig(old);
  await rm(dir, { recursive: true, force: true });
});
test("transactional per-account limits, inherited global zero and idempotent retry", async () => {
  await setPortalQuota("home", "whatsapp", null, 2);
  await setPortalQuota("home", "whatsapp", "alice", 3);
  const job = generate("Mobile");
  const one = await issuePortalResource("home", "alice", job);
  expect((await issuePortalResource("home", "alice", job)).item.id).toBe(one.item.id);
  const results = await Promise.allSettled(
    Array.from({ length: 5 }, (_, i) =>
      issuePortalResource("home", "alice", generate(`Device ${i}`)),
    ),
  );
  expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(2);
  expect(markers.size).toBe(3);
  expect((await listPortalResources("home", "alice", ["whatsapp"])).limits.whatsapp).toMatchObject({
    limit: 3,
    used: 3,
  });
  await setPortalQuota("home", "whatsapp", null, 0);
  await expect(issuePortalResource("home", "bob", generate("New"))).rejects.toMatchObject({
    status: 422,
  });
  await expect(issuePortalResource("home", "alice", generate("New"))).rejects.toMatchObject({
    status: 422,
  });
  const adminEvents = (await portalOperations("home", "whatsapp", "alice")).activity;
  expect(adminEvents.some((event) => event.action === "resource.limit")).toBe(true);
  expect(JSON.stringify(adminEvents)).not.toContain("Mobile");
  expect((await listPortalResources("home", "alice", [])).items).toHaveLength(0);
});
test("owned markers, retryable revocation, expired permission and secret-free activity", async () => {
  const { item } = await issuePortalResource("home", "alice", generate("First phone"));
  await expect(openPortalResource("home", "bob", item.id)).rejects.toMatchObject({ status: 404 });
  await expect(
    revokePortalResource("home", "alice", item.id, "admin", "socks5"),
  ).rejects.toMatchObject({ status: 404 });
  expect((await openPortalResource("home", "alice", item.id)).resourceId).toBe(item.id);
  expect(markers.has(item.id)).toBe(true);
  spyOn(marker, "publishWhatsAppResource").mockRejectedValueOnce(new Error("offline"));
  await expect(
    revokePortalResource("home", "alice", item.id, "admin", "whatsapp"),
  ).rejects.toThrow();
  expect((await listPortalResources("home", "alice", ["whatsapp"])).items[0]?.state).toBe(
    "revoking",
  );
  await expect(openPortalResource("home", "alice", item.id)).rejects.toMatchObject({ status: 409 });
  await reconcilePortalResources("home");
  expect(markers.size).toBe(0);
  active = false;
  await expect(legacyPortalProfile("home", "alice", "whatsapp")).rejects.toMatchObject({
    status: 403,
  });
  const source = { id: "a".repeat(32), at: Date.now() - 4000 };
  await recordPortalActivity("home", "alice", "logout", "user", undefined, undefined, source);
  await recordPortalActivity("home", "alice", "logout", "user", undefined, undefined, source);
  const audit = (await portalOperations("home", "whatsapp", "alice")).activity;
  expect(audit.filter((a) => a.action === "logout")).toHaveLength(1);
  expect(audit.some((a) => a.action === "resource.open")).toBe(true);
  expect(JSON.stringify(audit)).not.toContain("wa.me");
});
test("replaced account cannot issue resources or retrieve old files; revocation blocks resuming a password-only VPN profile", async () => {
  await setAccountVpnProfile(
    "home",
    "alice",
    "openvpn",
    "client\nremote vpn.example.org 1194\nauth-user-pass\n",
  );
  const { item } = await issuePortalResource("home", "alice", {
    ...generate("My VPN"),
    protocol: "openvpn",
  });
  expect(await assignedIdentity("home", "alice", "openvpn")).toBe("radius-only");
  await resourceDb((db) =>
    db.query("UPDATE portal_resource SET state='revoked' WHERE id=?").run(item.id),
  );
  await expect(ensureReplacement("home", "alice", "openvpn", "radius-only")).rejects.toMatchObject({
    status: 409,
  });
  await expect(
    ensureReplacement("home", "alice", "openvpn", "replacement-fingerprint"),
  ).rejects.toMatchObject({ status: 409 });
  await expect(assertOpenVpnForwarder("nonexistent", "alice")).rejects.toMatchObject({
    status: 409,
  });
  active = false;
  await expect(issuePortalResource("home", "alice", generate("Old browser"))).rejects.toMatchObject(
    { status: 403 },
  );
});
test("Telegram totals preserve removed-key measurements and independent resets", async () => {
  const owners = new Map([
    ["k1", "alice"],
    ["k2", "alice"],
  ]);
  const m = (username: string, up: number) => ({
    username,
    uploadBytes: up,
    downloadBytes: 0,
    connections: 1,
    activeConnections: 1,
  });
  expect(
    (await sumTelegramCounters("home", 10000, [m("k1", 10), m("k2", 20)], owners))[0]?.uploadBytes,
  ).toBe(30);
  expect(
    (await sumTelegramCounters("home", 20000, [m("k1", 2), m("k2", 26)], owners))[0]?.uploadBytes,
  ).toBe(38);
  expect((await sumTelegramCounters("home", 30000, [m("k2", 31)], owners))[0]).toMatchObject({
    uploadBytes: 43,
    activeConnections: 1,
  });
  expect((await sumTelegramCounters("home", 1000, [m("k2", 3)], owners))[0]?.uploadBytes).toBe(3);
});

test("native OpenVPN block uses an owned exact-user secret only on a dedicated NAS; changed administrator records survive", async () => {
  const { blockNativeOpenVpn, releaseNativeOpenVpn } =
    await import("../src/proxy-portal/openvpn-native");
  const router = await import("../src/core/connector");
  let rows: { name: string; ".id": string; comment: string; service: string; disabled: boolean }[] =
    [];
  let pptp = false;
  let verifiedPassword = "";
  let creates = 0;
  let deletes = 0;
  spyOn(router, "executeMikrotikCommand").mockImplementation(async (cmd) => {
    if (cmd.includes("/interface ovpn-server server print")) return "2";
    if (cmd.includes("/interface pppoe-server server print")) return "0";
    if (cmd.includes("l2tp-server server get") || cmd.includes("sstp-server server get"))
      return "false";
    if (cmd.includes("pptp-server server get")) return String(pptp);
    if (cmd.includes("/interface print"))
      return JSON.stringify([{ type: "ether", disabled: false }]);
    if (cmd.includes("/ppp secret print as-value")) return JSON.stringify(rows);
    if (cmd.includes("/ppp secret add")) {
      const marker = cmd.match(/comment=(portal-deny-[a-f0-9]+)/)?.[1];
      const password = cmd.match(/password=([a-zA-Z0-9_-]+)/)?.[1];
      if (!marker || !password) throw new Error("Unverifiable test add");
      expect(password.length).toBeGreaterThan(40);
      verifiedPassword = password;
      creates++;
      rows = [{ name: "alice", ".id": "*D", comment: marker, service: "ovpn", disabled: false }];
      return "";
    }
    if (cmd.includes("/ppp secret print count-only"))
      return rows.length && cmd.includes(verifiedPassword) ? "1" : "0";
    if (cmd.includes("/ppp secret remove")) {
      expect(cmd).toContain(verifiedPassword);
      expect(cmd).toContain("portal-deny-");
      deletes++;
      rows = [];
      return "";
    }
    throw new Error("Unexpected mocked router operation");
  });
  pptp = true;
  await expect(blockNativeOpenVpn("home", "alice")).rejects.toMatchObject({ status: 409 });
  expect(creates).toBe(0);
  pptp = false;
  rows = [{ name: "alice", ".id": "*F", comment: "operator", service: "ovpn", disabled: false }];
  await expect(blockNativeOpenVpn("home", "alice")).rejects.toMatchObject({ status: 409 });
  expect(rows).toHaveLength(1);
  rows = [];
  await blockNativeOpenVpn("home", "alice");
  await blockNativeOpenVpn("home", "alice");
  expect(creates).toBe(1);
  const original = rows[0]!;
  rows = [{ ...original, ".id": "*9" }];
  await expect(releaseNativeOpenVpn("home", "alice")).rejects.toMatchObject({ status: 409 });
  expect(deletes).toBe(0);
  rows = [original];
  await releaseNativeOpenVpn("home", "alice");
  expect(deletes).toBe(1);
  expect(rows).toHaveLength(0);
});

test("concurrent accounts share a router-wide capacity within independent personal limits", async () => {
  await setPortalCapacity("home", "whatsapp", 1);
  await setPortalQuota("home", "whatsapp", null, 2);
  const owners = ["alice", "bob"];
  const results = await Promise.allSettled(
    owners.map((owner) => issuePortalResource("home", owner, generate("Travel phone"))),
  );
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(results.filter((r) => r.status === "rejected" && r.reason?.status === 422)).toHaveLength(
    1,
  );
  const winner = results.findIndex((r) => r.status === "fulfilled");
  const owner = owners[winner]!;
  const records = await listPortalResources("home", owner, ["whatsapp"]);
  expect((await portalOperations("home", "whatsapp")).capacity).toEqual({ limit: 1, used: 1 });
  await revokePortalResource("home", owner, records.items[0]!.id);
  await issuePortalResource("home", owners[1 - winner]!, generate("Phone"));
  await setPortalCapacity("home", "whatsapp", null);
  expect((await portalOperations("home", "whatsapp")).capacity).toEqual({ limit: null, used: 1 });
});

test("portalLimitSummary returns router capacity, default limit, max limit, and overrides for mtproxy, socks5, and wireguard", async () => {
  await setPortalCapacity("home", "mtproxy", 25);
  await setPortalQuota("home", "mtproxy", null, 4);
  await setPortalQuota("home", "mtproxy", "alice", 8);
  await setPortalCapacity("home", "socks5", 10);
  await setPortalQuota("home", "socks5", null, 1);
  await setPortalCapacity("home", "wireguard", 15);
  await setPortalQuota("home", "wireguard", null, 1);

  expect(await portalLimitSummary("home", "mtproxy")).toEqual({
    capacity: { limit: 25, used: 0 },
    globalLimit: 4,
    maxLimit: 32,
    overrides: [{ username: "alice", limit: 8 }],
  });
  expect(await portalLimitSummary("home", "socks5")).toEqual({
    capacity: { limit: 10, used: 0 },
    globalLimit: 1,
    maxLimit: 1,
    overrides: [],
  });
  expect(await portalLimitSummary("home", "wireguard")).toEqual({
    capacity: { limit: 15, used: 0 },
    globalLimit: 1,
    maxLimit: 1,
    overrides: [],
  });
});

test("upgrades intermediate on-disk portal resources once and preserves their IDs on reopen", async () => {
  const configured = getConfig();
  const base = configured.dashboard.dbPath;
  await mkdir(`${base}.portal`, { mode: 0o700 });
  const db = new Database(join(`${base}.portal`, "accounts.sqlite"));
  db.exec(`CREATE TABLE portal_resource(id TEXT PRIMARY KEY,device TEXT NOT NULL,username TEXT NOT NULL,protocol TEXT NOT NULL,label TEXT NOT NULL,state TEXT NOT NULL,createdAt INTEGER NOT NULL,expiresAt INTEGER,requestId TEXT NOT NULL,touched INTEGER NOT NULL,UNIQUE(device,username,requestId));
 INSERT INTO portal_resource VALUES('test-id','home','alice','wireguard','Laptop','revoked',1,NULL,'test-request',1);`);
  db.close();
  const check = () =>
    resourceDb((db) =>
      db.query("SELECT id,legacy,identity FROM portal_resource WHERE id=?").get("test-id"),
    );
  expect(await check()).toEqual({ id: "test-id", legacy: 0, identity: null });
  setConfig({
    ...configured,
    dashboard: { ...configured.dashboard, dbPath: join(dir, "other.sqlite") },
  });
  await resourceDb((db) => db.query("SELECT 1").get());
  setConfig(configured);
  expect(await check()).toEqual({ id: "test-id", legacy: 0, identity: null });
  await expect(ensureReplacement("home", "alice", "wireguard", "new-key")).rejects.toMatchObject({
    status: 409,
  });
});
