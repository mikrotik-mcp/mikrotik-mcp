import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ResourceUpdatedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { AlertEngine, emitAlertEvent, setAlertEngine } from "../src/alerts/engine";
import { AlertRuleSchema } from "../src/alerts/model";
import { MikrotikConfigSchema } from "../src/config";
import { narrowSession, resetSessionScope } from "../src/core/access";
import { getSubscribedResources, LIVE_RESOURCE_URIS as live } from "../src/core/live-resources";
import { getConfig, setConfig } from "../src/core/runtime";
import { sampleLoss } from "../src/observability/packet-loss";
import { probeDevice } from "../src/observability/health";
import { publishRollout } from "../src/observability/rollout-hub";
import { publishTxn } from "../src/observability/txn-hub";
import { emptyCapsmanState } from "../src/core/capsman";
import * as vpn from "../src/core/openvpn-sessions";
import * as clients from "../src/tools/connected-devices";
import * as wifi from "../src/utils/wifi-query";
import { sampleCapsmanOnce } from "../src/observability/capsman-sampler";
import { subscribeLogs } from "../src/observability/logs-live";
import { startOpenVpnHistorySampler } from "../src/observability/openvpn-history-sampler";
import type { OpenVpnHistoryStore } from "../src/observability/openvpn-history";
import { subscribeTraffic } from "../src/observability/traffic-hub";
import { createServer } from "../src/server";

const command = vi.hoisted(() => vi.fn(async (_command: string) => ""));
vi.mock("../src/core/connector", async (original) => ({
  ...(await original<typeof import("../src/core/connector")>()),
  executeMikrotikCommand: command,
}));
vi.mock("../src/core/transport", async (original) => ({
  ...(await original<typeof import("../src/core/transport")>()),
  createDeviceClient: () => ({
    connect: async () => false,
    disconnect() {},
    lastError: "private-message",
  }),
}));

const original = getConfig();
const servers = new Set<ReturnType<typeof createServer>["server"]>();
const device = "edge / 1";
const deviceUri = `mikrotik://live/device/${encodeURIComponent(device)}`;
const interfaces = `mikrotik://live/interfaces/${encodeURIComponent(device)}`;

beforeEach(() => {
  setConfig(
    MikrotikConfigSchema.parse({
      devices: {
        [device]: { host: "edge.invalid", password: "private-password" },
        other: { host: "other.invalid" },
        disabled: { host: "disabled.invalid", disabled: true },
      },
      defaultDevice: device,
      disableUpdateCheck: true,
      memory: { enabled: false },
    }),
  );
});
afterEach(async () => {
  for (const server of servers) await server.close();
  servers.clear();
  setAlertEngine();
  resetSessionScope();
  setConfig(original);
  vi.useRealTimers();
  vi.restoreAllMocks();
  command.mockReset();
});

async function connect(liveExpiresAt?: () => number) {
  const { server } = createServer({ liveExpiresAt });
  servers.add(server);
  const client = new Client({ name: "watch", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const updates: string[] = [];
  client.setNotificationHandler(ResourceUpdatedNotificationSchema, ({ params }) => {
    updates.push(params.uri);
  });
  await server.connect(b);
  await client.connect(a);
  const subscribe = (uri: string) => client.subscribeResource({ uri });
  const read = async (uri: string) => {
    const { contents } = await client.readResource({ uri });
    if (!("text" in contents[0]!)) throw new Error("Expected JSON text");
    return JSON.parse(contents[0].text);
  };
  return { server, client, updates, subscribe, read };
}

test("SDK discovery, session-local tool/module timeline, duplicate subscribe, unsubscribe and reconnect", async () => {
  const a = await connect();
  const b = await connect();
  expect(a.client.getServerCapabilities()?.resources?.subscribe).toBe(true);
  expect((await a.client.listResources()).resources.map((r) => r.uri)).toEqual(
    expect.arrayContaining(Object.values(live)),
  );
  expect(
    (await a.client.listResourceTemplates()).resourceTemplates.map((t) => t.uriTemplate),
  ).toEqual(
    expect.arrayContaining([
      "mikrotik://live/device/{device}",
      "mikrotik://live/interfaces/{device}",
      "mikrotik://live/tool/{tool}",
      "mikrotik://live/module/{slug}",
    ]),
  );
  const inventory = await a.read(live.devices);
  expect(inventory.devices[0]).toMatchObject({ live: deviceUri, interfaces });
  expect(JSON.stringify(inventory)).not.toContain("private-password");
  const tool = "mikrotik://live/tool/list_mikrotik_devices";
  const module = "mikrotik://live/module/devices";
  const wanted = [live.tools, live.timeline, tool, module, deviceUri];
  for (const uri of [...wanted, live.changes, live.failures, tool]) await a.subscribe(uri);
  await b.subscribe(live.timeline);
  const result = await a.client.callTool({ name: "list_mikrotik_devices", arguments: {} });
  expect(result.isError).not.toBe(true);
  await vi.waitFor(() => expect([...a.updates].sort()).toEqual([...wanted].sort()));
  expect(b.updates).toEqual([]);
  expect((await b.read(live.timeline)).events).toEqual([]);
  for (const uri of wanted) {
    const data = await a.read(uri);
    expect(data.events).toEqual([
      expect.objectContaining({
        kind: "tool",
        tool: "list_mikrotik_devices",
        module: "devices",
        ok: true,
        device,
      }),
    ]);
    expect(JSON.stringify(data)).not.toContain("edge.invalid");
  }
  await a.client.unsubscribeResource({ uri: live.timeline });
  expect((await a.read(live.timeline)).events).toEqual([]);
  await a.client.close();
  expect(getSubscribedResources(a.server)).toEqual([]);
  setConfig({ ...getConfig(), readOnly: true });
  await vi.waitFor(() => expect(b.updates).toEqual([live.timeline]));
  expect(command).not.toHaveBeenCalled();
});

test("real producers coalesce bursts, preserve order, and omit free text", async () => {
  const a = await connect();
  const wanted = [
    live.health,
    live.failures,
    live.drift,
    live.attacks,
    live.audits,
    live.rollouts,
    live.transactions,
    live.alerts,
    live.timeline,
    deviceUri,
  ];
  for (const uri of wanted) await a.subscribe(uri);
  vi.useFakeTimers();
  const engine = new AlertEngine({
    rules: [
      AlertRuleSchema.parse({
        id: "wan",
        when: { event: "device_state", to: "offline" },
        channels: ["mcp"],
      }),
    ],
    channels: { mcp: {} },
  });
  setAlertEngine(engine);
  const detail = "private-message";
  await probeDevice(device, getConfig().devices[device]!);
  emitAlertEvent({ kind: "device_state", device, to: "offline", detail });
  emitAlertEvent({ kind: "drift", device, to: "detected", detail });
  emitAlertEvent({ kind: "attack", device, isError: true, detail });
  emitAlertEvent({ kind: "audit", device, isError: false, detail });
  publishRollout({
    rolloutId: "r",
    device,
    phase: "apply",
    action: "apply",
    ok: true,
    ts: 1,
    devices: [],
    gates: [],
    currentWave: 1,
  });
  publishTxn({
    txnId: "t",
    device,
    phase: "prepare",
    action: "prepare",
    ok: false,
    ts: 2,
    participants: [],
    detail,
  });
  await vi.advanceTimersByTimeAsync(60);
  expect([...a.updates].sort()).toEqual([...wanted].sort());
  expect((await a.read(live.health)).devices[0]).toMatchObject({ device, reachable: false });
  const timeline = await a.read(live.timeline);
  expect(timeline.events.map((row: { kind: string }) => row.kind)).toEqual([
    "reachability",
    "alert",
    "drift",
    "attack",
    "audit",
    "rollout",
    "transaction",
  ]);
  expect(JSON.stringify(timeline)).not.toContain(detail);
  expect((await a.read(live.failures)).events).toHaveLength(2);
  emitAlertEvent({ kind: "device_state", device, to: "online" });
  expect((await a.read(live.alerts)).events.map((e: { state: string }) => e.state)).toEqual([
    "fire",
    "resolve",
  ]);
  for (let i = 0; i < 55; i++)
    emitAlertEvent({ kind: "drift", device, to: i % 2 ? "detected" : "resolved" });
  const drift = await a.read(live.drift);
  expect(drift.revision).toBe(56);
  expect(drift.dropped).toBe(16);
  expect(drift.events).toHaveLength(40);
  expect(drift.events.at(-1).state).toBe("resolved");
  await a.client.unsubscribeResource({ uri: live.drift });
  await vi.advanceTimersByTimeAsync(100);
  expect(a.updates.filter((uri) => uri === live.drift)).toHaveLength(1);
});

test("invalid or denied targets cannot start sampling and scope narrowing hides old events", async () => {
  const a = await connect();
  await a.subscribe(live.timeline);
  emitAlertEvent({ kind: "drift", device: "other", to: "detected" });
  expect((await a.read(live.timeline)).events).toHaveLength(1);
  narrowSession({ devices: [device], denyTools: ["get_interface_stats"] });
  expect((await a.read(live.timeline)).events).toEqual([]);
  const inventory = await a.read(live.devices);
  expect(inventory.count).toBe(1);
  expect(inventory.devices[0].interfaces).toBeUndefined();
  for (const uri of [
    interfaces,
    "mikrotik://live/interfaces/disabled",
    "mikrotik://live/interfaces/other",
    "mikrotik://live/device/other",
    "mikrotik://live/interfaces/%",
    "mikrotik://live/tool/unknown",
    "mikrotik://live/module/unknown",
    `${deviceUri}?device=other`,
  ]) {
    await expect(a.subscribe(uri)).rejects.toThrow();
    await expect(a.read(uri)).rejects.toThrow();
  }
  expect(command).not.toHaveBeenCalled();
});

test("two clients share interface reads, see rate and link transitions, and stop on expiry", async () => {
  let expires = Infinity;
  const a = await connect();
  const b = await connect(() => expires);
  vi.useFakeTimers();
  let running = true;
  command.mockImplementation(async (cmd) =>
    cmd.includes("stats-detail")
      ? `0 name="wan" rx-byte=${running ? 100 : 350} tx-byte=100`
      : `0 ${running ? "R " : ""}name="wan" type="ether" comment="private-message"`,
  );
  expect((await a.read(interfaces)).state).toBe("waiting");
  expect(command).not.toHaveBeenCalled();
  await a.subscribe(interfaces);
  await a.subscribe(interfaces);
  await b.subscribe(interfaces);
  await b.subscribe(live.failures);
  await vi.advanceTimersByTimeAsync(100);
  expect(command).toHaveBeenCalledTimes(2);
  expect((await a.read(interfaces)).interfaces[0].rxBps).toBeNull();
  await a.client.close();
  running = false;
  await vi.advanceTimersByTimeAsync(2000);
  expect(command).toHaveBeenCalledTimes(4);
  const data = await b.read(interfaces);
  expect(data.interfaces[0]).toMatchObject({ name: "wan", rxBps: 1000, running: false });
  expect(JSON.stringify(data)).not.toContain("private-message");
  expect((await b.read(live.failures)).events[0]).toMatchObject({ kind: "link", state: "down" });
  expires = Date.now();
  await vi.advanceTimersByTimeAsync(4000);
  expect(command).toHaveBeenCalledTimes(4);
  await expect(b.read(interfaces)).rejects.toThrow();
  expect(getSubscribedResources(b.server)).not.toContain(interfaces);
});

test("incident evidence pairs by device and signal, correlates a delegated change only once, and ages out", async () => {
  const a = await connect();
  await a.subscribe(live.changes);
  await a.subscribe(live.incidents);
  vi.useFakeTimers();
  const write = await a.client.callTool({
    name: "invoke_tool",
    arguments: {
      name: "set_safe_mode_timeout",
      arguments: { device, commandTimeoutMs: 120000, idleTimeoutMs: 15000 },
    },
  });
  expect(write.isError).not.toBe(true);
  expect((await a.read(live.changes)).events).toEqual([
    expect.objectContaining({ tool: "set_safe_mode_timeout", ok: true }),
  ]);
  await vi.advanceTimersByTimeAsync(300);
  emitAlertEvent({ kind: "device_state", device, to: "offline" });
  emitAlertEvent({ kind: "drift", device: "other", to: "detected" });
  emitAlertEvent({ kind: "device_state", device: "other", to: "online" });
  await vi.advanceTimersByTimeAsync(4200);
  emitAlertEvent({ kind: "device_state", device, to: "online" });
  await vi.advanceTimersByTimeAsync(300001);
  emitAlertEvent({ kind: "drift", device, to: "detected" });
  const data = await a.read(live.incidents);
  expect(data.incidents).toHaveLength(3);
  expect(data.incidents[0]).toMatchObject({
    device,
    signal: "reachability",
    durationMs: 4200,
    precedingChange: { tool: "set_safe_mode_timeout", elapsedMs: 300 },
  });
  expect(data.incidents[1]).not.toHaveProperty("closedBy");
  expect(data.incidents[1]).not.toHaveProperty("precedingChange");
  expect(data.incidents[2]).not.toHaveProperty("precedingChange");
  narrowSession({ denyTools: ["set_safe_mode_timeout"] });
  expect((await a.read(live.incidents)).incidents[0]).not.toHaveProperty("precedingChange");
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    "/system history print",
    "/system history print",
  ]);
});

test("passive resources never start router reads and reflect actual config and TCP samples", async () => {
  const a = await connect();
  const passive = Object.values(live);
  for (const uri of passive) await a.subscribe(uri);
  vi.useFakeTimers();
  await sampleLoss(async (host) => (host === "edge.invalid" ? null : 10));
  await vi.advanceTimersByTimeAsync(100);
  expect(a.updates).toEqual([live.loss]);
  const data = await a.read(live.loss);
  expect(data.devices[0].addresses[0]).toMatchObject({ lost: 1, pct: 100 });
  a.updates.length = 0;
  setConfig({ ...getConfig(), readOnly: true, defaultDevice: "other" });
  await vi.advanceTimersByTimeAsync(100);
  expect(a.updates).toEqual(expect.arrayContaining([live.devices, live.status]));
  expect(await a.read(live.status)).toMatchObject({ readOnly: true, defaultDevice: "other" });
  expect(command).not.toHaveBeenCalled();
});

test("removing access during the first interface command cancels the stats command", async () => {
  const a = await connect();
  vi.useFakeTimers();
  command.mockImplementationOnce(async () => {
    narrowSession({ denyDevices: [device] });
    return '0 R name="wan" type="ether"';
  });
  await a.subscribe(interfaces);
  await vi.advanceTimersByTimeAsync(5000);
  expect(command).toHaveBeenCalledTimes(1);
  expect(getSubscribedResources(a.server)).toEqual([]);
  expect(a.updates).toEqual([]);
});

test("read-only and filtered modules are checked on both registration and reload", async () => {
  setConfig({ ...getConfig(), readOnly: true });
  const a = await connect();
  await expect(a.subscribe("mikrotik://live/tool/enable_safe_mode")).rejects.toThrow();
  setConfig({ ...getConfig(), tools: { ...getConfig().tools, disabledModules: ["interfaces"] } });
  await expect(a.subscribe(interfaces)).rejects.toThrow();
  await expect(a.read("mikrotik://live/module/interfaces")).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

test("expiry cancels queued updates before delivery", async () => {
  let expires = Infinity;
  const a = await connect(() => expires);
  await a.subscribe(live.drift);
  vi.useFakeTimers();
  emitAlertEvent({ kind: "drift", device, to: "detected" });
  expires = Date.now() + 10;
  await vi.advanceTimersByTimeAsync(100);
  expect(a.updates).toEqual([]);
  expect(getSubscribedResources(a.server)).toEqual([]);
});

test("a slow or failed transport holds one pending notification and cannot break producers", async () => {
  const a = await connect();
  await a.subscribe(live.drift);
  vi.useFakeTimers();
  let release!: () => void;
  const send = vi
    .spyOn(a.server.server, "sendResourceUpdated")
    .mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    )
    .mockRejectedValueOnce(new Error("offline"));
  for (const to of ["detected", "resolved", "detected"]) {
    emitAlertEvent({ kind: "drift", device, to });
    await vi.advanceTimersByTimeAsync(100);
  }
  expect(send).toHaveBeenCalledTimes(1);
  release();
  await vi.advanceTimersByTimeAsync(100);
  expect(send).toHaveBeenCalledTimes(2);
  expect((await a.read(live.drift)).events).toHaveLength(3);
  emitAlertEvent({ kind: "drift", device, to: "resolved" });
  await vi.advanceTimersByTimeAsync(100);
  expect(a.updates).toEqual([live.drift]);
});

test("dashboard samples publish counts and aggregate rates without log messages or host keys", async () => {
  const a = await connect();
  const feeds = [live.logs, live.traffic, live.wifi, live.vpn];
  for (const uri of feeds) await a.subscribe(uri);
  vi.useFakeTimers();
  vi.spyOn(clients, "sampleAllTraffic").mockResolvedValue({
    ts: Date.now(),
    source: "kid-control",
    limits: {},
    hosts: {
      "private-host": { rxRate: 400, txRate: 200, rxBytes: 0, txBytes: 0 },
      "private-ip": { rxRate: 500, txRate: null, rxBytes: 0, txBytes: 0 },
    },
  });
  vi.spyOn(wifi, "fetchCapsmanState").mockResolvedValue(emptyCapsmanState());
  vi.spyOn(vpn, "listOpenVpnSessions").mockResolvedValue({
    device,
    observedAt: Date.now(),
    sessions: [],
    canDisconnect: false,
  });
  command
    .mockReturnValueOnce(new Promise<string>(() => {}))
    .mockResolvedValueOnce(JSON.stringify({ total: 0, offset: 0, rows: [] }));
  const stopLogs = subscribeLogs(device, {
    send: () => 1,
    close: vi.fn(),
    getBufferedAmount: () => 0,
  });
  const stopTraffic = subscribeTraffic(device, vi.fn());
  const stopVpn = startOpenVpnHistorySampler({
    ingest: vi.fn(),
    enrich: vi.fn(),
    failure: vi.fn(),
  } as unknown as OpenVpnHistoryStore);
  try {
    const { onData } = (
      command.mock.calls[0] as unknown as [string, unknown, { onData: (chunk: string) => void }]
    )[2];
    onData("0\r\n*2 2026-12-14 08:04:40 system,error private-message\r\n");
    await sampleCapsmanOnce({
      recordRadioSamples: vi.fn(),
      radioSeries: vi.fn(),
      pruneSamples: vi.fn(),
      close: vi.fn(),
    });
    await vi.advanceTimersByTimeAsync(100);
    expect([...a.updates].sort()).toEqual([...feeds].sort());
    const results = await Promise.all(feeds.map(a.read));
    expect(JSON.stringify(results)).not.toContain("private-");
    expect(results[0].events[0]).toMatchObject({ total: 1, errors: 1 });
    expect(results[1].events[0]).toMatchObject({ hosts: 2, rxBps: 900, txBps: null });
    expect(results[2].events[0]).toMatchObject({ radios: 0, clients: 0 });
    expect(results[3].events[0]).toMatchObject({ sessions: 0 });
  } finally {
    stopLogs();
    stopTraffic();
    stopVpn();
  }
});
