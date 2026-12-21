import { beforeEach, expect, test, vi } from "vite-plus/test";
import { createContext } from "../../src/core/context";
import { pairedAddress, managedPaths } from "../../src/network-lab/live/peers";
import { defaults } from "../../src/network-lab/live/routes";
import { vpnEvidence } from "../../src/network-lab/live/vpn";
import { inspectRouter, inspectScripts } from "../../src/network-lab/live/scripts";
import { identityEvidence } from "../../src/network-lab/live/identity";
import { collect, frame } from "../../src/network-lab/live/collect";
const fake = vi.hoisted(() => ({ read: vi.fn(), rows: vi.fn(), active: false, terminal: true }));
vi.mock("../../src/home/read", () => ({ checkedRead: fake.read, rows: fake.rows }));
vi.mock("../../src/core/connector", () => ({ executeMikrotikCommand: fake.read }));
vi.mock("../../src/core/runtime", async (original) => ({
  ...(await original<object>()),
  getConfig: () => ({ dashboard: { terminal: fake.terminal } }),
  resolveDeviceName: () => "edge",
  listDevices: () => ({ names: ["edge", "remote", "offline"] }),
}));
vi.mock("../../src/core/scoped-access", () => ({ assertDeviceAccess: vi.fn() }));
vi.mock("../../src/ssh/safe-mode", () => ({
  getSafeModeManager: (device: string) => ({ isActive: fake.active || device === "offline" }),
}));
vi.mock("../../src/core/ip-location", () => ({
  lookupIpLocation: async (ip: string) => (ip === "8.8.8.8" ? { asnNumber: 15169 } : undefined),
}));
const ctx = createContext(undefined, "edge");
beforeEach(() => {
  fake.active = false;
  fake.terminal = true;
  fake.read.mockReset();
  fake.rows.mockReset();
});
test("point-to-point inference excludes invalid hosts and network or broadcast addresses", () => {
  for (const cidr of ["bad/31", "10.0.0.0/30", "10.0.0.3/30", "10.0.0.1/32"])
    expect(pairedAddress(cidr, "10.0.0.1")).toBeUndefined();
  expect(pairedAddress("10.0.0.1/32", "10.1.1.1")).toBe("10.1.1.1");
  expect(pairedAddress("10.0.0.0/31", undefined)).toBe("10.0.0.1");
});
test("only reciprocal managed paths are probed, with loss distinct from missing evidence", async () => {
  fake.rows.mockImplementation(async (path: string, _fields: string, { device }: typeof ctx) =>
    path === "/interface"
      ? [
          { name: "tun", type: "wg" },
          { name: "lan", type: "ether" },
          { type: "gre", disabled: "yes" },
        ]
      : [
          { interface: "tun", address: device === "edge" ? "10.0.0.1/30" : "10.0.0.2/30" },
          { interface: "tun" },
          { interface: "tun", address: "192.168.1.1/24" },
          { interface: "lan" },
          { disabled: "yes" },
        ],
  );
  expect(await managedPaths(ctx)).toMatchObject({
    samples: [{ service: "remote", health: "unknown" }],
    missing: 1,
  });
  expect(fake.read).not.toHaveBeenCalled();
  fake.read
    .mockResolvedValueOnce("sent=1 received=1 avg-rtt=2ms")
    .mockResolvedValueOnce("sent=1 received=0")
    .mockResolvedValueOnce("timeout");
  expect((await managedPaths(ctx, true)).samples.map((s) => s.health)).toEqual([
    "pass",
    "fail",
    "unknown",
  ]);
  expect(fake.read.mock.calls[0][0]).toContain("src-address=10.0.0.1");
  fake.active = true;
  await expect(collect("peers", "edge")).rejects.toThrow("Safe Mode");
  await expect(collect("constructor", "edge")).rejects.toThrow("Unknown");
});
test("default routes distinguish explicit discard from missing gateway and ignore disabled rows", async () => {
  fake.read
    .mockResolvedValueOnce(
      "0 dst-address=0.0.0.0/0 gateway=wan immediate-gw=wan1\n1 dst-address=0.0.0.0/0 disabled=yes gateway=off\n2 dst-address=0.0.0.0/0\n3 dst-address=0.0.0.0/0 blackhole=yes routing-table=backup distance=5\n4 dst-address=10.0.0.0/8 gateway=lan",
    )
    .mockResolvedValueOnce("0 dst-address=::/0 gateway=wan6");
  expect((await defaults(ctx)).routes).toMatchObject([
    { gateway: "wan1", distance: 1 },
    { gateway: "Discard", distance: 5 },
    { gateway: "wan6" },
  ]);
  fake.read.mockRejectedValue(new Error("offline"));
  await expect(defaults(ctx)).rejects.toThrow("Routes unavailable");
});
test("VPN observations omit unrelated PPP clients, disabled peers and unsafe counters", async () => {
  fake.read
    .mockResolvedValueOnce(
      JSON.stringify([
        { interface: "wg", rx: "20", tx: "invalid", "last-handshake": "1m" },
        { tx: "9007199254740992" },
        { disabled: "yes" },
      ]),
    )
    .mockResolvedValueOnce(
      JSON.stringify([{ service: "sstp" }, { service: "ovpn", uptime: "2m" }, { service: "ovpn" }]),
    );
  const { sessions } = await vpnEvidence(ctx);
  expect(sessions).toMatchObject([
    { kind: "WireGuard", age: "1m", rxBytes: 20, txBytes: undefined },
    { kind: "WireGuard", txBytes: undefined },
    { kind: "OpenVPN", age: "2m" },
    { kind: "OpenVPN", age: undefined },
  ]);
  fake.read.mockResolvedValue("{}");
  await expect(vpnEvidence(ctx)).rejects.toThrow("Unavailable VPN");
});
test("identity uses public addresses only and preserves IP Cloud attribution", async () => {
  fake.read.mockResolvedValue("public-address: 8.8.8.8\npublic-ipv6-address: 2001:4860:4860::8888");
  fake.rows
    .mockResolvedValueOnce([
      { address: "8.8.8.8/32" },
      { address: "1.1.1.1/32" },
      { address: "10.0.0.1/24" },
      { address: "9.9.9.9", disabled: "yes" },
      {},
    ])
    .mockRejectedValueOnce(new Error("offline"));
  const r = await identityEvidence(ctx);
  expect(r.observations).toMatchObject([
    { ip: "8.8.8.8", path: "IP Cloud", asn: "15169" },
    { ip: "2001:4860:4860::8888" },
    { ip: "1.1.1.1" },
  ]);
  expect(r.missing).toContain("/ipv6 address");
});
test("script review enforces the feature gate, response size and table shape", async () => {
  fake.terminal = false;
  await expect(inspectRouter(ctx)).rejects.toThrow("disabled");
  expect(fake.read).not.toHaveBeenCalled();
  fake.terminal = true;
  fake.read
    .mockResolvedValueOnce(" ".repeat(512001))
    .mockResolvedValueOnce("{}")
    .mockResolvedValueOnce(
      JSON.stringify([{}, { name: "hello", source: ":put 1", policy: ["read", 1] }]),
    );
  await expect(inspectRouter(ctx)).rejects.toThrow("limit");
  await expect(inspectRouter(ctx)).rejects.toThrow("Incomplete");
  expect((await inspectRouter(ctx)).inspections).toMatchObject([
    { name: "Script 1", lines: null },
    { name: "hello", lines: 1 },
  ]);
  expect(() => inspectScripts(Array.from({ length: 251 }, () => ({})))).toThrow("limit");
});
test("raw frames cap interface count and calculate percentage from available memory", async () => {
  fake.read
    .mockResolvedValueOnce("cpu-load: 4%\ntotal-memory: 100MiB\nfree-memory: 20MiB")
    .mockResolvedValueOnce(
      Array.from({ length: 257 }, (_, i) => `${i} name=eth${i} type=ether`).join("\n"),
    )
    .mockResolvedValueOnce("0 name=eth0 rx-byte=400 tx-byte=30");
  const r = await frame(ctx);
  expect(r.memory).toBe(80);
  expect(r.interfaces).toHaveLength(256);
  expect(r.gaps).toHaveLength(1);
});
