import { startProxySampler } from "../../src/observability/web-proxy-history";
import {
  openProxyUsageStore,
  sharedWhatsAppAccount,
} from "../../src/observability/proxy-usage-history";
import { test, vi, expect, afterEach, beforeEach } from "vite-plus/test";
import { startOpenVpnHistorySampler } from "../../src/observability/openvpn-history-sampler";
import { startWireguardHistory, WireguardHistory } from "../../src/observability/wireguard-history";
import {
  sampleUsageOnce,
  startUsageSampler,
  stopUsageSampler,
  setUsageSamplerInterval,
} from "../../src/observability/usage-sampler";
const mocks = vi.hoisted(() => ({
  command: vi.fn(),
  sessions: vi.fn(),
  access: vi.fn(),
  hooks: [] as (() => void)[],
  devices: {} as Record<string, { mac?: string; disabled?: boolean }>,
}));
vi.mock("bun:sqlite", () => import("../_stubs/sqlite"));
vi.mock("../../src/core/connector", () => ({ executeMikrotikCommand: mocks.command }));
vi.mock("../../src/core/openvpn-sessions", () => ({ listOpenVpnSessions: mocks.sessions }));
vi.mock("../../src/core/scoped-access", () => ({ assertDeviceAccess: mocks.access }));
vi.mock("../../src/observability/geo", () => ({
  sourceIpLiteral: (ip: string) => ip.split(":")[0] || null,
  getIpGeo: vi.fn(),
}));
vi.mock("../../src/ssh/safe-mode", () => ({
  getSafeModeManager: (device: string) => ({ isActive: device === "safe" }),
}));
vi.mock("../../src/core/runtime", async (orig) => {
  const actual = await orig<typeof import("../../src/core/runtime")>();
  return {
    ...actual,
    getConfig: () => ({ ...actual.getConfig(), devices: mocks.devices }),
    onConfigChanged: (fn: () => void) => mocks.hooks.push(fn),
  };
});
function configure(devices: typeof mocks.devices) {
  mocks.devices = devices;
  for (const hook of mocks.hooks) hook();
}
beforeEach(() => {
  vi.useFakeTimers();
  configure({ lab: {}, off: { disabled: true }, mac: { mac: "00:11:22:33:44:55" } });
});
afterEach(() => {
  stopUsageSampler();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  configure({});
});
test("history sampler skips disabled, MAC and safe-mode devices and clears backoff after re-enable", async () => {
  configure({ ...mocks.devices, safe: {} });
  const store = { ingest: vi.fn(), enrich: vi.fn(), failure: vi.fn() };
  mocks.sessions
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({ sessions: [{ callerId: "10.1.1.1:99" }, { callerId: "" }] });
  const stop = startOpenVpnHistorySampler(store as never);
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(store.failure).toHaveBeenCalledWith("lab");
    configure({ lab: { disabled: true } });
    configure({ lab: {} });
    await vi.advanceTimersByTimeAsync(0);
    expect(store.ingest).toHaveBeenCalledWith(
      expect.objectContaining({
        sessions: [
          expect.objectContaining({ callerId: "10.1.1.1" }),
          expect.objectContaining({ callerId: "" }),
        ],
      }),
    );
    expect(mocks.sessions).toHaveBeenCalledTimes(2);
  } finally {
    stop();
  }
});
test("WireGuard sampler records managed peers only under restricted scope", async () => {
  configure({ ...mocks.devices, safe: {} });
  const record = vi.spyOn(WireguardHistory.prototype, "record");
  mocks.access.mockImplementation((_: unknown, tool: string) => {
    if (tool === "list_wireguard_peers") throw new Error("limited");
  });
  mocks.command.mockResolvedValue(
    JSON.stringify([
      { "public-key": "one", comment: "vpn-user: alice", rx: 1, tx: 2 },
      { "public-key": "two" },
    ]),
  );
  const service = await startWireguardHistory(":memory:");
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(record).toHaveBeenCalledWith("lab", expect.any(Number), [
      expect.objectContaining({ managed: true }),
    ]);
    mocks.access.mockReset();
    await vi.advanceTimersByTimeAsync(60000);
    expect(record.mock.calls[1]?.[2]).toHaveLength(2);
  } finally {
    service.stop();
  }
});
const usageStore = () => ({
  pruneSamples: vi.fn(),
  upsertSessions: vi.fn(),
  recordClientSamples: vi.fn(),
});
test("usage cursor falls back after invalid incremental data, never attributing unrequested records", async () => {
  let cursor = '{"active":"*1","last":null}';
  let delta = "";
  const db = usageStore();
  mocks.command.mockImplementation(async (cmd: string) => {
    if (cmd.includes("session find]; :local last")) return cursor;
    if (cmd.includes("/user-manager session get")) return delta;
    if (cmd === "/user-manager session print detail")
      return "0 user=a start-time=2026-01-01 01:02:03\n1 comment=missing";
    if (cmd.startsWith("/queue simple"))
      return "0 target=10.1.1.1/32 bytes=bad/23\n1 target=10.1.1.2/32\n2 comment=empty";
    return "";
  });
  const sample = () => sampleUsageOnce(db as never);
  await sample();
  expect(db.upsertSessions).toHaveBeenCalledWith("lab", [
    expect.objectContaining({ user: "a", sessionId: expect.stringMatching(/^a\|/) }),
  ]);
  for (const response of [
    "[null]",
    "failure: denied",
    "bad command name session",
    '{" .id":"*FF"}',
    '{".id":"*FFF"}',
  ]) {
    delta = response;
    db.upsertSessions.mockClear();
    await sample();
    expect(db.upsertSessions).not.toHaveBeenCalled();
    await sample();
    expect(db.upsertSessions).toHaveBeenCalledOnce();
  }
  for (const bad of ["[]", '{"active":"!"}', '{"last":"bad value"}']) {
    configure({});
    configure({ lab: {} });
    cursor = bad;
    db.upsertSessions.mockClear();
    await sample();
    expect(db.upsertSessions).not.toHaveBeenCalled();
  }
});
test("sampler cadence restarts without overlapping, and unsupported UM stays disabled until re-enabled", async () => {
  const db = usageStore();
  mocks.command.mockImplementation(async (cmd: string) =>
    cmd.includes("session find") ? "bad command name user-manager" : "",
  );
  expect(setUsageSamplerInterval(Number.NaN)).toBe(60000);
  startUsageSampler(db as never);
  await sampleUsageOnce(db as never);
  expect(setUsageSamplerInterval(1)).toBe(30000);
  await vi.advanceTimersByTimeAsync(30000);
  expect(db.pruneSamples).toHaveBeenCalledTimes(2);
  expect(mocks.command.mock.calls.filter(([cmd]) => cmd.includes("session find"))).toHaveLength(1);
  configure({ lab: { disabled: true } });
  configure({ lab: {} });
  await vi.advanceTimersByTimeAsync(0);
  expect(db.pruneSamples).toHaveBeenCalledTimes(3);
});
test("web proxy sampler backs off after a missing reading then retries once", async () => {
  configure({ lab: {}, safe: {}, off: { disabled: true } });
  const history = { record: vi.fn(), prune: vi.fn() };
  mocks.command
    .mockResolvedValueOnce("")
    .mockResolvedValue(
      "requests: 2\nuptime: 1h\nreceived-from-servers: 1KiB\nsent-to-clients: 2KiB",
    );
  const stop = startProxySampler(history as never);
  try {
    await vi.advanceTimersByTimeAsync(45000);
    expect(mocks.command).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(15000);
    expect(history.record).toHaveBeenCalledWith("lab", expect.objectContaining({ requests: 2 }));
    expect(history.prune).toHaveBeenCalledOnce();
  } finally {
    stop();
  }
});
test("WhatsApp counters reject anonymous access and ignore duplicate signals with unknown backend state", async () => {
  const db = await openProxyUsageStore(":memory:");
  const t = Date.now();
  const signal = { activeConnections: 1, backendUp: null };
  const reading = {
    epoch: "x",
    users: [
      { username: "chat", activeConnections: 1, connections: 1, downloadBytes: 2, uploadBytes: 3 },
    ],
  };
  try {
    expect(() => db.record("r", "whatsapp", t, reading)).toThrow();
    for (const username of ["", sharedWhatsAppAccount])
      expect(() => db.seriesForAccount("r", "whatsapp", username, t - 1, t)).toThrow();
    for (const at of [t, t + 1])
      db.record("r", "whatsapp", at, {
        ...reading,
        generation: "g",
        live: { sampledAt: t, chat: signal, media: signal },
      });
    expect(db.whatsAppReport("r", 1, null, true, t).live).toMatchObject({
      chat: { backendUp: null },
      media: { backendUp: null },
    });
    expect(db.accountReport("r", "socks5", 1, null, true, t)).toMatchObject({ knownUsers: [] });
  } finally {
    db.close();
  }
});

test("HTTP proxy sampler keeps download history with restricted upload access", async () => {
  configure({ lab: {} });
  const history = { record: vi.fn(), prune: vi.fn() };
  const monitor = "requests: 2\nuptime: 1h\nreceived-from-servers: 1KiB\nsent-to-clients: 2KiB";
  mocks.command
    .mockResolvedValueOnce(monitor)
    .mockResolvedValueOnce("10.0.0.1\r\n*72 10.0.0.1 144 tcp false false false\r\n2w3d17:30:42\r\n")
    .mockResolvedValue(monitor);
  const stop = startProxySampler(history as never);
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(history.record).toHaveBeenCalledWith(
      "lab",
      expect.objectContaining({
        sent: 2048,
        upload: { "10.0.0.1/*72": 144 },
        routerUptime: 1531842,
      }),
    );
    mocks.access.mockImplementation((_: unknown, name: string) => {
      if (name === "get_firewall_rule_counters") throw new Error("blocked");
    });
    await vi.advanceTimersByTimeAsync(15000);
    expect(mocks.command).toHaveBeenCalledTimes(3);
    expect(history.record.mock.calls[1][1].upload).toBeUndefined();
    expect(history.record.mock.calls[1][1].sent).toBe(2048);
  } finally {
    stop();
  }
});
