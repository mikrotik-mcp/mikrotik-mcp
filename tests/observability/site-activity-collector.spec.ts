import { EventEmitter } from "node:events";
import { createSocket } from "node:dgram";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { executeMikrotikCommand } from "../../src/core/connector";
import { fetchDevices } from "../../src/tools/connected-devices";
import { vpnIdentityCommand, vpnSiteSampleCommand } from "../../src/observability/site-vpn-sample";
import {
  parseProxyConnections,
  parseProxyLogRows,
  startSiteActivityCollector,
  SITE_DNS_PORT,
} from "../../src/observability/site-activity-collector";

const flow = vi.hoisted(() => ({ subscribe: vi.fn(), stats: vi.fn() }));
vi.mock("../../src/flows/collector", () => ({ getFlowCollector: () => flow }));
vi.mock("../../src/core/connector", () => ({ executeMikrotikCommand: vi.fn() }));
vi.mock("../../src/tools/connected-devices", () => ({ fetchDevices: vi.fn() }));
vi.mock("../../src/core/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/core/runtime")>()),
  getConfig: () => ({
    defaultDevice: "edge",
    devices: {
      edge: { host: "192.0.2.1", fallbackHosts: ["192.0.2.2", "192.0.2.3"] },
      other: { host: "192.0.2.3" },
    },
  }),
}));
vi.mock("node:dgram", () => ({ createSocket: vi.fn() }));
vi.mock("../../src/core/tzsp", () => ({
  decodeTzsp: (data: Uint8Array) => ({ encap: data[0], frame: data }),
}));
vi.mock("../../src/observability/site-activity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/observability/site-activity")>()),
  dnsAnswers: () => [
    { client: "10.0.0.1", destination: "192.0.2.10", domain: "example.org", expires: 20, seen: 10 },
  ],
}));

const client = "10.0.0.1",
  destination = "192.0.2.10";
const connection = { "src-address": client, "dst-address": destination, "rx-bytes": "22" };
const visit = {
  ".id": "*1",
  time: "12:00",
  message: "from 10.0.0.1 CONNECT example.org:443 /secret?token=abc",
};
it("keeps only the host and a router-specific deduplication key from proxy logs", () => {
  const input = JSON.stringify([null, {}, visit, { ...visit, message: "error" }]);
  const rows = parseProxyLogRows(input, "edge");
  expect(rows).toEqual([
    { client, host: "example.org", id: expect.stringMatching(/^[a-f0-9]{64}$/) },
  ]);
  expect(parseProxyLogRows(input, "edge")).toEqual(rows);
  expect(parseProxyLogRows(input, "other")).not.toEqual(rows);
});
it("bounds both proxy responses and rejects invalid byte counters", () => {
  for (const parse of [parseProxyConnections, parseProxyLogRows]) {
    expect(() => parse("{}", "edge")).toThrow(/Invalid/);
    expect(() => parse(" ".repeat(250001), "edge")).toThrow(/exceeds/);
  }
  const rows = [
    null,
    {},
    ...[-1, "nan", 2 ** 53, undefined, "22"].map((bytes) => ({ ...connection, "rx-bytes": bytes })),
  ];
  expect(parseProxyConnections(JSON.stringify(rows)).map((r) => r.bytes)).toEqual([0, 0, 0, 0, 22]);
});

let stop: () => void;
afterEach(() => {
  stop?.();
  vi.useRealTimers();
  vi.resetAllMocks();
});
async function start() {
  vi.useFakeTimers();
  const policy = { device: "edge", enabled: true, until: null as number | null };
  const store = {
    policy: () => policy,
    flows: vi.fn(),
    answer: vi.fn(),
    identify: vi.fn(),
    proxy: vi.fn(),
    sampleDestination: vi.fn(),
    prune: vi.fn(),
  };
  const history = {
    activeTunnelOwners: () => ["a", "a", "b"].map((ip) => ({ device: "edge", ip, user: "u" })),
  };
  const socket = Object.assign(new EventEmitter(), {
    bind: vi.fn((_: number, cb: () => void) => cb()),
    close: vi.fn(),
  });
  vi.mocked(createSocket).mockReturnValue(socket as never);
  const unsubscribe = vi.fn();
  flow.subscribe.mockReturnValue(unsubscribe);
  flow.stats.mockReturnValue({ exporterHealth: [] });
  const status = { listening: false };
  stop = await startSiteActivityCollector(store as never, history as never, status);
  await vi.advanceTimersByTimeAsync(0);
  return { policy, store, socket, unsubscribe, status };
}
it("filters ambiguous exporters, retries DNS after a bind error and cancels retries on stop", async () => {
  vi.mocked(executeMikrotikCommand).mockResolvedValue("[]");
  vi.mocked(fetchDevices).mockResolvedValue([]);
  const { socket, store, unsubscribe, status } = await start();
  expect(socket.bind).toHaveBeenCalledWith(SITE_DNS_PORT, expect.any(Function));
  const packets = ["192.0.2.2", "192.0.2.3", "192.0.2.9"].map((exporter) => ({ exporter }));
  flow.subscribe.mock.calls[0][0](packets);
  expect(store.flows.mock.calls).toEqual([[[packets[0]], "edge"]]);
  for (const { exporter } of packets)
    socket.emit("message", Buffer.from([1]), { address: exporter });
  socket.emit("message", Buffer.from([2]), { address: "192.0.2.1" });
  expect(store.answer.mock.calls).toEqual([[client, destination, "example.org", 20, 10, "edge"]]);
  socket.emit("error", new Error("busy"));
  expect(status.listening).toBe(false);
  await vi.advanceTimersByTimeAsync(30000);
  expect(status.listening).toBe(true);
  socket.emit("error", new Error("busy"));
  stop();
  stop = () => {};
  await vi.advanceTimersByTimeAsync(30000);
  expect(createSocket).toHaveBeenCalledTimes(2);
  expect(unsubscribe).toHaveBeenCalledOnce();
});
it("samples missing VPN flows, caches LAN identities and stops polling after expiry", async () => {
  vi.mocked(fetchDevices).mockResolvedValue([
    { ip: client, mac: "AA:BB:CC:DD:EE:FF", host: "phone" },
    { ip: "10.0.0.2", mac: "ab", iface: "ether1", comment: "wired" },
    { ip: "10.0.0.3", mac: "cd", iface: "bridge" },
  ] as never);
  vi.mocked(executeMikrotikCommand).mockImplementation(async (cmd) => {
    if (cmd === vpnIdentityCommand || cmd === vpnSiteSampleCommand)
      return JSON.stringify([{ kind: "wireguard", client, destination }]);
    if (cmd.startsWith("/interface wifi")) return "0 mac-address=AA:BB:CC:DD:EE:FF";
    if (cmd === "/ip proxy print") return "enabled: yes";
    return JSON.stringify([cmd.includes("/log print") ? visit : connection]);
  });
  const { policy, store } = await start();
  expect(store.identify.mock.calls[0][0]).toMatchObject([{ client: "b", kind: "openvpn" }]);
  expect(store.identify.mock.calls[2][0]).toMatchObject([
    { kind: "wifi", owner: "phone" },
    { kind: "lan", owner: "wired" },
    { kind: "lan-wifi", owner: "cd" },
  ]);
  expect(store.proxy).toHaveBeenCalledWith(
    expect.any(String),
    client,
    "example.org",
    Date.now(),
    "edge",
  );
  expect(store.sampleDestination.mock.calls).toEqual([
    [client, destination, Date.now(), 0, "edge", "vpn-sample"],
    [client, destination, Date.now(), 22, "edge", "proxy"],
  ]);
  expect(vi.mocked(executeMikrotikCommand).mock.calls.map(([cmd]) => cmd)).toContainEqual(
    expect.stringContaining(
      "/ip proxy connections print as-value proplist=src-address,dst-address,rx-bytes where client]",
    ),
  );
  flow.stats.mockReturnValue({ exporterHealth: [{ exporter: "192.0.2.1", stale: false }] });
  await vi.advanceTimersByTimeAsync(5000);
  expect(store.sampleDestination).toHaveBeenCalledTimes(3);
  expect(fetchDevices).toHaveBeenCalledOnce();
  policy.until = Date.now();
  await vi.advanceTimersByTimeAsync(5000);
  expect(store.prune).toHaveBeenCalledTimes(2);
});
