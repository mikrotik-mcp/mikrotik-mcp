import { test, vi, expect, afterEach, beforeEach } from "vite-plus/test";
import { getConfig, setConfig } from "../src/core/runtime";
import { MikrotikConfigSchema } from "../src/config";
import { generateWireGuardKeypair } from "../src/tools/vpn-onboard";
import {
  startAccountWireguardSampler,
  syncAccountWireGuardPeer,
  accountOverview,
  accountProfile,
  revokeAccountDevice,
  disconnectAccountOpenVpn,
  setAccountVpnProfile,
} from "../src/proxy-portal/account";
import { syncVerifiedPeer } from "../src/proxy-portal/account-wireguard";

const { command, disconnect, list } = vi.hoisted(() => ({
  command: vi.fn(),
  disconnect: vi.fn(),
  list: vi.fn(),
}));
vi.mock("bun:sqlite", () => import("./_stubs/sqlite"));
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
vi.mock("../src/core/scoped-access", () => ({ assertDeviceAccess: vi.fn() }));
vi.mock("../src/core/openvpn-sessions", () => ({
  listOpenVpnSessions: list,
  disconnectOpenVpnSession: disconnect,
}));
vi.mock("../src/mtproxy/service", () => ({ accountMtproxyLinks: async () => ["tg://proxy"] }));
vi.mock("../src/observability/proxy-usage", () => ({ assertUsageReadable: vi.fn() }));
const initial = getConfig();
const edge = MikrotikConfigSchema.parse({
  devices: { edge: {}, other: {} },
  dashboard: { dbPath: ":memory:" },
});
Object.assign(edge.devices.edge!, {
  whatsapp: { publicHost: "proxy.test", chatPort: 443, mediaPort: 444 },
  socks5: { publicHost: "proxy.test", publicPort: 1080 },
});
beforeEach(() => {
  setConfig(edge);
  vi.resetAllMocks();
});
afterEach(() => {
  vi.useRealTimers();
  setConfig(initial);
});

test("only exact RADIUS sessions are eligible for account disconnect", async () => {
  const token = crypto.randomUUID();
  const session = {
    name: "a",
    id: "one",
    radius: true,
    disconnectToken: token,
    uptimeSeconds: 3,
    callerId: "10.1.1.1",
    downloadBytes: 10,
    uploadBytes: 5,
  };
  const sessions = [{ ...session, name: "b" }, { ...session, radius: false }, session];
  list.mockResolvedValue({ observedAt: 10000, canDisconnect: true, sessions });
  const days = 1;
  const history = {
    openvpn: {
      seriesForAccount: () => ({
        available: true,
        series: [
          { ts: 0, uploadBytes: 50, downloadBytes: 50 },
          { ts: Date.now(), downloadBytes: 10, uploadBytes: 5 },
        ],
      }),
    },
  } as unknown as Parameters<typeof accountOverview>[3];
  const r = await accountOverview("edge", "a", ["openvpn", "whatsapp"], history, days);
  expect(r.devices).toMatchObject([{ startedAt: 7000, canDisconnect: true }]);
  expect(r.usage).toMatchObject({ downloadBytes: 10, uploadBytes: 5 });
  for (const id of ["wireguard/abc", "openvpn/bad"])
    await expect(revokeAccountDevice("edge", "a", id, ["openvpn"])).rejects.toThrow();
  await expect(revokeAccountDevice("edge", "a", `openvpn/${token}`, [])).rejects.toMatchObject({
    status: 403,
  });
  expect(disconnect).not.toHaveBeenCalled();
  for (const status of ["disconnected", "already-ended"]) {
    disconnect.mockResolvedValue({ status });
    await disconnectAccountOpenVpn("edge", "a");
    expect(disconnect).toHaveBeenLastCalledWith({ token, confirm: true }, expect.anything(), "a");
    expect(await revokeAccountDevice("edge", "a", `openvpn/${token}`, ["openvpn"])).toEqual({
      ok: true,
    });
  }
  expect(disconnect).toHaveBeenCalledTimes(4);
  disconnect.mockResolvedValue({ status: "changed" });
  await expect(
    revokeAccountDevice("edge", "a", `openvpn/${token}`, ["openvpn"]),
  ).rejects.toMatchObject({ status: 409 });
  await expect(disconnectAccountOpenVpn("edge", "a")).rejects.toMatchObject({ status: 409 });
  list.mockResolvedValue({
    canDisconnect: true,
    sessions: ["a", "b"].map((id) => ({ id, name: "a", radius: true, uptimeSeconds: null })),
  });
  expect((await accountOverview("edge", "a", ["openvpn"], {})).devices).toMatchObject([
    { id: "openvpn/a", canDisconnect: false },
    { id: "openvpn/b", canDisconnect: false },
  ]);
  await expect(disconnectAccountOpenVpn("edge", "a")).rejects.toMatchObject({ status: 409 });
  list.mockRejectedValue(new Error("offline"));
  expect((await accountOverview("edge", "a", ["openvpn"], {})).devices).toEqual([]);
  await expect(accountOverview("edge", "a", [], {}, 3)).rejects.toMatchObject({ status: 400 });
});
test("proxy downloads include only the selected account instructions", async () => {
  expect((await accountProfile("edge", "a", "mtproxy")).links).toEqual(["tg://proxy"]);
  expect((await accountProfile("edge", "a", "whatsapp")).content).toContain("chatTLS=true");
  expect((await accountProfile("edge", "a", "socks5")).content).toContain("Username: a");
  for (const p of ["socks5", "whatsapp"] as const)
    await expect(accountProfile("other", "a", p)).rejects.toMatchObject({ status: 404 });
});
test("invalid VPN input is rejected before router I/O", async () => {
  for (const username of ["", "\u0000", "x".repeat(256), "\uD800"])
    await expect(setAccountVpnProfile("edge", username, "openvpn", null)).rejects.toMatchObject({
      status: 400,
    });
  for (const value of [
    "<key>\n<ca>",
    "client",
    "remote edge",
    "client\nremote vpn\nca /file",
    "\0",
    "x".repeat(131073),
    "<connection>\nclient\nremote vpn",
  ]) {
    await expect(setAccountVpnProfile("edge", "a", "openvpn", value)).rejects.toMatchObject({
      status: 400,
    });
  }
  for (const value of [
    "PrivateKey = x",
    "[Interface]\nPrivateKey = x\nPrivateKey = y",
    "[Interface]\nPrivateKey = abc\n[Peer]",
  ]) {
    await expect(setAccountVpnProfile("edge", "a", "wireguard", value)).rejects.toMatchObject({
      status: 400,
    });
  }
  const body =
    "client\n<connection>\nremote example.test\n</connection>\nauth-user-pass\nca [inline]\n<ca>\ntest\n</ca>";
  await setAccountVpnProfile("edge", "a", "openvpn", body);
  expect((await accountProfile("edge", "a", "openvpn")).content).toBe(body);
  expect(command).not.toHaveBeenCalled();
});
test("sampling requires a unique owned peer, accounts for deltas, and forgets offline endpoints", async () => {
  const { publicKey, privateKey } = generateWireGuardKeypair();
  const config = `[Interface]\nPrivateKey = ${privateKey}\n[Peer]\nPublicKey = ${publicKey}`;
  const peer = {
    ".id": "*1",
    "public-key": publicKey,
    comment: "vpn-user: a",
    disabled: true,
    rx: 10,
    tx: 20,
    "last-handshake": "5s",
    "current-endpoint-address": "192.0.2.1",
  };
  let rows: unknown[] = [peer];
  command.mockImplementation(async (text: string) => {
    if (text.startsWith(":put")) return JSON.stringify(rows);
    peer.disabled = text.includes(" disable ");
    return "";
  });
  await setAccountVpnProfile("edge", "a", "wireguard", config, true);
  expect(peer.disabled).toBe(false);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-03-01T12:00Z"));
  const overview = () => accountOverview("edge", "a", ["wireguard"], {}, 1);
  const stop = startAccountWireguardSampler("edge");
  try {
    await vi.advanceTimersByTimeAsync(1);
    expect((await overview()).devices[0]?.ip).toBe("192.0.2.1");
    peer.rx += 5;
    peer.tx += 7;
    await vi.advanceTimersByTimeAsync(30000);
    expect((await overview()).usage).toMatchObject({ uploadBytes: 5, downloadBytes: 7 });
    for (const sample of [
      [peer, peer],
      [{ ...peer, comment: "vpn-user: other" }],
      [{ ...peer, rx: undefined }],
      [{ ...peer, tx: undefined }],
      [{ ...peer, "current-endpoint-address": "", "last-handshake": undefined }],
    ]) {
      rows = sample;
      await vi.advanceTimersByTimeAsync(30000);
      expect((await overview()).devices).toEqual([]);
    }
  } finally {
    stop();
    vi.useRealTimers();
  }
  rows = [peer];
  await syncAccountWireGuardPeer("edge", "a", false);
  expect(peer.disabled).toBe(true);
  await setAccountVpnProfile("edge", "a", "wireguard", config, false);
  rows = [];
  await setAccountVpnProfile("edge", "a", "wireguard", null);
  expect(JSON.stringify(command.mock.calls)).not.toContain(privateKey);
});
test("peer changes reject unconfirmed router writes and oversized inventories", async () => {
  const { publicKey } = generateWireGuardKeypair();
  const peer = JSON.stringify([
    { ".id": "*2", "public-key": publicKey, comment: "vpn-user: a", disabled: false },
  ]);
  for (const response of ["failure: denied", ""]) {
    command.mockResolvedValueOnce(peer).mockResolvedValueOnce(response).mockResolvedValue(peer);
    await expect(syncVerifiedPeer("edge", "a", publicKey, false)).rejects.toThrow();
  }
  command.mockResolvedValue("x".repeat(2000001));
  await expect(syncVerifiedPeer("edge", "a", publicKey, false)).rejects.toMatchObject({
    status: 503,
  });
});
