import { test, vi, expect, afterEach, beforeEach } from "vite-plus/test";
import { getConfig, setConfig } from "../src/core/runtime";
import { MikrotikConfigSchema } from "../src/config";
import {
  issuePortalResource,
  legacyPortalProfile,
  listPortalResources,
  openPortalResource,
  reconcilePortalResources,
  refreshLegacyTelegram,
  resourceConnectionAllowed,
  revokePortalResource,
  withdrawProtocolResources,
} from "../src/proxy-portal/resources";
import { assertOpenVpnForwarder, ensureReplacement } from "../src/proxy-portal/vpn-retirement";
import { setAccountVpnProfile } from "../src/proxy-portal/account-storage";
import {
  telegramOwners,
  telegramResourceName,
  sumTelegramCounters,
} from "../src/proxy-portal/telegram-accounting";
import { resourceDb } from "../src/proxy-portal/resource-store";

const state = vi.hoisted(() => ({
  command: vi.fn(),
  enabled: vi.fn(),
  list: vi.fn(),
  mutate: vi.fn(),
  retire: vi.fn(),
  disconnect: vi.fn(),
  socks: vi.fn(),
  peer: vi.fn(),
}));
vi.mock("bun:sqlite", () => import("./_stubs/sqlite"));
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: state.command }));
vi.mock("../src/core/scoped-access", () => ({ assertDeviceAccess: vi.fn() }));
vi.mock("../src/core/proxy-client-control", () => ({ disconnectProxyUser: state.disconnect }));
vi.mock("../src/mtproxy/service", () => ({
  listMtproxy: state.list,
  mutateMtproxy: state.mutate,
  retirePortalTelegram: state.retire,
  accountMtproxyLinks: async () => ["tg://proxy"],
}));
vi.mock("../src/observability/portal-access", () => ({
  hasEnabledPortalAccount: state.enabled,
  portalProtocols: ["mtproxy", "socks5", "openvpn", "wireguard", "whatsapp"],
  readPortalAccess: async () => ({ mtproxy: true, socks5: true, openvpn: true, wireguard: true }),
}));
vi.mock("../src/socks5/access", () => ({ setSocksAccess: state.socks }));
vi.mock("../src/proxy-portal/account", () => ({
  accountProfile: async () => ({ content: "profile" }),
  disconnectAccountOpenVpn: state.disconnect,
  syncAccountWireGuardPeer: state.peer,
}));
vi.mock("../src/proxy-portal/account-wireguard", () => ({
  syncVerifiedPeer: state.peer,
  withPeerChange: (_d: string, fn: () => Promise<void>) => fn(),
}));
vi.mock("../src/proxy-portal/openvpn-native", () => ({
  blockNativeOpenVpn: vi.fn(),
  releaseNativeOpenVpn: vi.fn(),
}));
const initial = getConfig();
beforeEach(() => {
  const cfg = MikrotikConfigSchema.parse({
    devices: { edge: {}, other: {} },
    dashboard: { dbPath: ":memory:" },
  });
  Object.assign(cfg.devices.edge!, { mtproxy: { maxCredentialHours: 2 } });
  setConfig(cfg);
  state.enabled.mockResolvedValue(true);
  state.mutate.mockResolvedValue({ ok: true });
  state.list.mockResolvedValue({ users: [] });
});
afterEach(() => {
  setConfig(initial);
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});
const request = (protocol: "socks5" | "mtproxy" | "openvpn" | "wireguard") => ({
  protocol,
  requestId: crypto.randomUUID(),
  label: "laptop",
});
test("legacy credentials count against quota until gone and refresh deduplicates reads", async () => {
  const expiry = new Date(Date.now() + 3600000).toISOString();
  const user = { username: "legacy", enabled: true };
  state.list.mockResolvedValue({
    users: [
      user,
      { ...user, username: "dated", expiresAt: expiry },
      { username: "off", enabled: false },
      { ...user, username: "old", expiresAt: "2000-01-01" },
    ],
  });
  await refreshLegacyTelegram("other");
  await refreshLegacyTelegram("edge", true);
  const list = () => listPortalResources("edge", "legacy", ["mtproxy"]);
  const row = (await list()).items[0]!;
  expect(state.list).toHaveBeenCalledTimes(1);
  expect(row.expiresAt).toBeNull();
  expect((await legacyPortalProfile("edge", "legacy", "mtproxy")).links).toEqual(["tg://proxy"]);
  state.list.mockResolvedValue({ users: [{ ...user, expiresAt: expiry }] });
  await refreshLegacyTelegram("edge", true);
  expect((await list()).items[0]?.expiresAt).toBe(Date.parse(expiry));
  await revokePortalResource("edge", "legacy", row.id);
  expect(state.retire).toHaveBeenCalledWith("edge", row.id, "legacy");
  expect((await list()).items).toHaveLength(0);
  state.list.mockRejectedValue(new Error("offline"));
  await expect(refreshLegacyTelegram("edge", true)).rejects.toThrow("offline");
  expect((await list()).unavailable).toEqual(["mtproxy"]);
});
test("issued Telegram credentials expire and failed issues do not leak slots", async () => {
  const user = "telegram";
  const req = request("mtproxy");
  await expect(issuePortalResource("edge", user, { ...req, label: "" })).rejects.toMatchObject({
    status: 400,
  });
  const { item } = await issuePortalResource("edge", user, req);
  expect(item.expiresAt).toBeGreaterThan(Date.now());
  expect(() => telegramResourceName("edge", "bad")).toThrow();
  const owners = await telegramOwners("edge", user, true);
  const name = telegramResourceName("edge", item.id);
  expect(owners.get(name)).toBe(user);
  const record = {
    username: name,
    connections: 1,
    activeConnections: 1,
    uploadBytes: 10,
    downloadBytes: 20,
  };
  expect(
    await sumTelegramCounters("edge", 1, [record, { ...record, username: user }], owners),
  ).toMatchObject([{ username: user, connections: 2, activeConnections: 2, uploadBytes: 20 }]);
  expect(await sumTelegramCounters("edge", 2, [], owners)).toMatchObject([
    { username: user, connections: 2, activeConnections: 0 },
  ]);
  expect((await openPortalResource("edge", user, item.id)).resourceId).toBe(item.id);
  await resourceDb((db) =>
    db.query("UPDATE portal_resource SET expiresAt=1 WHERE id=?").run(item.id),
  );
  await expect(openPortalResource("edge", user, item.id)).rejects.toMatchObject({ status: 409 });
  await reconcilePortalResources("edge");
  expect((await revokePortalResource("edge", user, item.id)).item.state).toBe("expired");
  expect(state.retire).toHaveBeenCalledWith("edge", item.id);
  expect((await telegramOwners("edge")).get(name)).toBe(user);
  expect((await telegramOwners("edge", user, true)).has(name)).toBe(false);
  state.mutate.mockResolvedValue({ ok: false });
  await expect(issuePortalResource("edge", user, request("mtproxy"))).rejects.toMatchObject({
    status: 503,
  });
  expect((await listPortalResources("edge", user, ["mtproxy"])).items).toHaveLength(0);
});
test("SOCKS policy withdrawal revokes an existing connection only after confirming the change", async () => {
  const user = "socks";
  const req = request("socks5");
  expect(await resourceConnectionAllowed("edge", user, "socks5")).toBe(true);
  await issuePortalResource("edge", user, req);
  await expect(
    issuePortalResource("edge", user, { ...req, label: "changed" }),
  ).rejects.toMatchObject({ status: 409 });
  await reconcilePortalResources("edge");
  expect(state.disconnect).not.toHaveBeenCalled();
  state.enabled.mockResolvedValue(false);
  await reconcilePortalResources("edge");
  expect(state.disconnect).toHaveBeenCalledWith("edge", { username: user, protocol: "socks5" });
  expect(await resourceConnectionAllowed("edge", user, "socks5")).toBe(false);
});
test.each(["openvpn", "wireguard"] as const)(
  "bound %s identity changes are detected before download",
  async (protocol) => {
    const user = protocol;
    await expect(issuePortalResource("edge", user, request(protocol))).rejects.toMatchObject({
      status: 409,
    });
    if (protocol === "openvpn")
      await setAccountVpnProfile("edge", user, protocol, "client\nremote vpn.test");
    else
      await resourceDb((db) =>
        db
          .query("INSERT INTO portal_vpn_profile VALUES(?,?,?,?,?)")
          .run("edge", user, protocol, "profile", "peer"),
      );
    const { item } = await issuePortalResource("edge", user, request(protocol));
    expect((await openPortalResource("edge", user, item.id)).resourceId).toBe(item.id);
    await resourceDb((db) =>
      db.query("UPDATE portal_resource SET identity='aa11' WHERE id=?").run(item.id),
    );
    await expect(openPortalResource("edge", user, item.id)).rejects.toMatchObject({ status: 409 });
    await withdrawProtocolResources("edge", user, protocol);
    expect(await resourceConnectionAllowed("edge", user, protocol)).toBe(false);
    if (protocol === "wireguard") {
      await ensureReplacement("edge", user, protocol, "peer");
      expect(state.peer).toHaveBeenCalledWith("edge", user, "aa11", false, true);
    } else {
      const crl = (enabled: string, servers: unknown[], certs: unknown[]) =>
        state.command.mockImplementation(async (cmd: string) =>
          cmd.includes("crl-use")
            ? enabled
            : JSON.stringify(cmd.includes("ovpn-server") ? servers : certs),
        );
      const server = { disabled: false, "require-client-certificate": "yes" };
      const cert = { revoked: "2026-01-02", fingerprint: "AA:11" };
      for (const [flag, servers, rows] of [
        ["no", [server], [cert]],
        ["yes", [], []],
        ["yes", [{ ...server, "require-client-certificate": false }], [cert]],
        ["yes", [server], []],
      ] as const) {
        crl(flag, [...servers], [...rows]);
        await expect(ensureReplacement("edge", user, protocol, "bb22")).rejects.toMatchObject({
          status: 409,
        });
      }
      crl("yes", [server], [cert]);
      await ensureReplacement("edge", user, protocol, "bb22");
    }
  },
);
test("OpenVPN forwarding requires the only live PPP target and no local fallback", async () => {
  vi.stubEnv("PROXY_PORTAL_DEVICE", "edge");
  for (const target of ["127.0.0.1:0", "127.0.0.1:65536", "999.1.1.1:22", "bad"]) {
    vi.stubEnv("PROXY_PORTAL_OVPN_RADIUS_TARGET", target);
    await expect(assertOpenVpnForwarder("edge", "a")).rejects.toMatchObject({ status: 409 });
  }
  expect(state.command).not.toHaveBeenCalled();
  vi.stubEnv("PROXY_PORTAL_OVPN_RADIUS_TARGET", "[::1]:1812");
  const target = { address: "::1", "authentication-port": 1812, service: ["ppp"], disabled: false };
  for (const [aaa, users, servers] of [
    ["no", 0, [target]],
    ["yes", 1, [target]],
    ["yes", 0, [target, target]],
    ["yes", 0, [{ ...target, address: "::2" }]],
    ["yes", 0, [{ ...target, "authentication-port": 1813 }]],
    ["yes", 0, {}],
  ] as const) {
    state.command
      .mockResolvedValueOnce(JSON.stringify(servers))
      .mockResolvedValueOnce(aaa)
      .mockResolvedValueOnce(String(users));
    await expect(assertOpenVpnForwarder("edge", "a")).rejects.toMatchObject({ status: 409 });
  }
  state.command
    .mockResolvedValueOnce(JSON.stringify([null, {}, target, { ...target, service: "login" }]))
    .mockResolvedValueOnce("yes")
    .mockResolvedValueOnce("0");
  await assertOpenVpnForwarder("edge", "a");
});
vi.mock("../src/proxy-portal/whatsapp-resource", () => ({ publishWhatsAppResource: vi.fn() }));
