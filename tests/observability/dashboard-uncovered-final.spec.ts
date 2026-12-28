import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { DashboardConfigSchema, MikrotikConfigSchema } from "../../src/config";
import { getConfig, setConfig } from "../../src/core/runtime";
import * as configAdmin from "../../src/observability/config-admin";
import { runDashboard } from "../../src/observability/dashboard";

const fixture = vi.hoisted(() => ({
  options: null as null | { fetch: (req: Request, server: unknown) => Promise<Response> },
  versions: new Map<string, { ts: number; kind: string; label?: string; config: unknown }>(),
  write: vi.fn(),
  fetchDevices: vi.fn(),
  sample: vi.fn(),
  traffic: vi.fn(),
  operation: vi.fn(),
  aaa: vi.fn(),
  capsman: vi.fn(),
}));

vi.mock("bun", () => ({
  serve: (options: typeof fixture.options) => {
    fixture.options = options;
    return {
      port: 9109,
      upgrade: () => false,
      requestIP: () => ({ address: "127.0.0.1" }),
      stop: vi.fn(),
    };
  },
}));
vi.mock("../../src/observability/store", () => ({
  openSqliteStore: async () => ({
    tasks: {
      detail: (id: string) => (id === "known" ? { id } : null),
      list: (q: string, archived: boolean, offset: number, range: string) => ({
        q,
        archived,
        offset,
        range,
      }),
      edit: vi.fn(),
    },
    query: () => [],
    total: () => 0,
    get: () => null,
    delete: () => 0,
    clear: () => 0,
    close: vi.fn(),
  }),
}));
vi.mock("../../src/observability/health", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  startHealthChecks: vi.fn(),
  stopHealthChecks: vi.fn(),
}));
vi.mock("../../src/observability/geo", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  startGeoLookups: vi.fn(),
  stopGeoLookups: vi.fn(),
}));
vi.mock("../../src/observability/openvpn-history", () => ({
  openOpenVpnHistory: async () => {
    throw new Error("offline");
  },
}));
vi.mock("../../src/observability/usage-store", () => ({
  openUsageStore: async () => {
    const series = () => [
      { day: "2026-01-01", rx: 1, tx: 2 },
      { day: "2026-01-02", rx: 3, tx: 4 },
    ];
    return {
      umUsers: () => ["a"],
      clientDailyUsage: series,
      umUserDailyUsage: series,
      heatmap: () => [{ count: 3 }, { count: 4 }],
      close: vi.fn(),
    };
  },
}));
vi.mock("../../src/observability/capsman-store", () => ({
  openCapsmanStore: async () => {
    throw new Error("offline");
  },
}));
vi.mock("../../src/config-write", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  atomicWrite: fixture.write,
}));
vi.mock("../../src/observability/config-history", () => ({
  AUTO_RETENTION: 50,
  isEmpty: () => false,
  historyBytes: () => 128,
  listVersions: () =>
    [...fixture.versions].map(([id, v]) => ({
      id,
      ts: v.ts,
      kind: v.kind,
      label: v.label,
      bytes: 64,
    })),
  readVersion: (id: string) => {
    const v = fixture.versions.get(id);
    if (!v) throw new Error("missing");
    return v;
  },
  recordVersion: (config: unknown, kind: string, ts: number, label?: string) => {
    const id = `v${ts + fixture.versions.size}`;
    fixture.versions.set(id, { ts, kind, label, config });
    return { id, ts, kind, label, bytes: 64 };
  },
  deleteVersion: (id: string) => fixture.versions.delete(id),
}));
vi.mock("../../src/tools/connected-devices", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchDevices: fixture.fetchDevices,
  devicesView: (data: unknown) => ({ rows: data }),
  sampleDeviceTraffic: fixture.sample,
  setDeviceLimits: fixture.operation,
  blockDevice: fixture.operation,
  allowDevice: fixture.operation,
  makeDeviceStatic: fixture.operation,
  removeDeviceLease: fixture.operation,
  setDeviceIp: fixture.operation,
  setDeviceLabel: fixture.operation,
}));
vi.mock("../../src/observability/traffic-hub", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readTrafficSample: fixture.traffic,
}));
vi.mock("../../src/tools/aaa-data", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getRadiusIncoming: fixture.aaa,
  getUmSettings: fixture.aaa,
  listAaaEntity: fixture.aaa,
  setRadiusIncoming: fixture.aaa,
  setUmSettings: fixture.aaa,
  resetRadiusCounters: fixture.aaa,
  addAaaEntity: fixture.aaa,
  updateAaaEntity: fixture.aaa,
  removeAaaEntity: fixture.aaa,
  toggleAaaEntity: fixture.aaa,
}));
vi.mock("../../src/utils/wifi-query", () => ({ fetchCapsmanState: fixture.capsman }));
vi.mock("../../src/observability/capsman-manager", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readCapsmanManagers: fixture.capsman,
  setCapsmanManager: fixture.capsman,
}));

let original: ReturnType<typeof getConfig>;
let handle: Awaited<ReturnType<typeof runDashboard>>;
const server = { port: 9109, upgrade: () => false, requestIP: () => ({ address: "127.0.0.1" }) };

async function request(
  path: string,
  method = "GET",
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  if (!fixture.options) throw new Error("dashboard not started");
  const url = `http://127.0.0.1:9109${path}${path.includes("?") ? "&" : "?"}token=final-token`;
  return fixture.options.fetch(
    new Request(url, {
      method,
      ...(body === undefined
        ? { headers }
        : {
            headers: { "content-type": "application/json", ...headers },
            body: JSON.stringify(body),
          }),
    }),
    server,
  );
}

beforeEach(async () => {
  original = getConfig();
  vi.clearAllMocks();
  fixture.versions.clear();
  fixture.fetchDevices.mockResolvedValue([{ mac: "02:00:00:00:00:01" }]);
  fixture.sample.mockResolvedValue({ rx: 12, tx: 23 });
  fixture.traffic.mockResolvedValue({ sampled: true });
  fixture.operation.mockResolvedValue({ ok: true, message: "applied" });
  fixture.aaa.mockResolvedValue({ ok: true, rows: [] });
  fixture.capsman.mockResolvedValue({ path: "/caps-man", clients: [], radios: [] });
  setConfig(
    MikrotikConfigSchema.parse({
      devices: { fixture: { host: "192.0.2.1", port: 22 } },
      defaultDevice: "fixture",
    }),
  );
  const files = new Map<string, string>();
  const admin = configAdmin.createConfigAdmin({
    getConfig,
    setConfig,
    source: () => ({ path: "/fixture/config.json", fromFile: true }),
    readFile: (path) => files.get(path) ?? null,
    writeText: (path, content) => {
      fixture.write(path, content);
      files.set(path, content);
    },
    now: Date.now,
    schedule: vi.fn(),
    cancel: vi.fn(),
  });
  vi.spyOn(configAdmin, "getConfigAdmin").mockReturnValue(admin);
  handle = await runDashboard(
    DashboardConfigSchema.parse({
      host: "127.0.0.1",
      port: 9109,
      dbPath: ":memory:",
      token: "final-token",
    }),
    "final-fixture",
  );
});

afterEach(() => {
  handle.stop();
  vi.restoreAllMocks();
  fixture.options = null;
  setConfig(original);
});

test("config history lists drift, checkpoints, retrieves, diffs and deletes snapshots", async () => {
  fixture.versions.set("v1", {
    ts: 1,
    kind: "checkpoint",
    label: "before edit",
    config: { ...getConfig(), defaultDevice: "other" },
  });
  fixture.versions.set("v2", { ts: 2, kind: "auto", config: getConfig() });
  const list = (await (await request("/api/config/history")).json()) as {
    versions: { drift: { added: number } }[];
    bytes: number;
    retention: number;
  };
  expect(list).toMatchObject({ bytes: 128, retention: 50 });
  expect(list.versions).toHaveLength(2);
  expect(list.versions[0].drift.added).toBeGreaterThan(0);
  expect((await request("/api/config/history/get")).status).toBe(400);
  expect((await request("/api/config/history/get?id=missing")).status).toBe(404);
  expect(await (await request("/api/config/history/get?id=v1")).json()).toMatchObject({
    label: "before edit",
  });
  expect((await request("/api/config/history/diff")).status).toBe(400);
  expect((await request("/api/config/history/diff?id=missing")).status).toBe(404);
  expect(await (await request("/api/config/history/diff?id=v1")).json()).toHaveProperty("unified");
  const checkpoint = (await (
    await request("/api/config/history/checkpoint", "POST", { label: "  release gate  " })
  ).json()) as { version: { label: string } };
  expect(checkpoint.version.label).toBe("release gate");
  expect((await request("/api/config/history/delete", "POST", {})).status).toBe(400);
  expect((await request("/api/config/history/delete", "POST", { id: "missing" })).status).toBe(404);
  expect(await (await request("/api/config/history/delete", "POST", { id: "v2" })).json()).toEqual({
    ok: true,
  });
});

test("config restore validates ids and restores a snapshot despite persistence failure", async () => {
  expect((await request("/api/config/history/restore", "POST", {})).status).toBe(400);
  expect((await request("/api/config/history/restore", "POST", { id: "missing" })).status).toBe(
    404,
  );
  fixture.versions.set("invalid", {
    ts: 1,
    kind: "auto",
    config: { ...getConfig(), devices: { fixture: { host: "192.0.2.1", port: -1 } } },
  });
  expect((await request("/api/config/history/restore", "POST", { id: "invalid" })).status).toBe(
    400,
  );
  fixture.versions.set("valid", {
    ts: 2,
    kind: "checkpoint",
    label: "known good",
    config: getConfig(),
  });
  fixture.write.mockImplementationOnce(() => {
    throw new Error("read only");
  });
  expect(
    await (await request("/api/config/history/restore", "POST", { id: "valid" })).json(),
  ).toMatchObject({ ok: true, persisted: false, restored: "valid" });
  expect([...fixture.versions.values()].some((v) => v.label === 'restored "known good"')).toBe(
    true,
  );
});

test("client routes validate targets and return refreshed views only after successful mutations", async () => {
  expect(await (await request("/api/clients")).json()).toEqual({
    rows: [{ mac: "02:00:00:00:00:01" }],
  });
  expect((await request("/api/clients/traffic")).status).toBe(400);
  expect(await (await request("/api/clients/traffic?ip=192.0.2.3")).json()).toEqual({
    rx: 12,
    tx: 23,
  });
  expect(await (await request("/api/clients/traffic-bulk?device=fixture")).json()).toEqual({
    sampled: true,
  });
  expect(fixture.traffic).toHaveBeenCalledWith("fixture");
  expect((await request("/api/clients/limits", "POST", {})).status).toBe(400);
  expect(
    await (
      await request("/api/clients/limits", "POST", { ip: "192.0.2.3", download: "2M" })
    ).json(),
  ).toMatchObject({ ok: true });
  expect((await request("/api/clients/block", "POST", {})).status).toBe(400);
  expect((await request("/api/clients/set-ip", "POST", { mac: "02:00:00:00:00:01" })).status).toBe(
    400,
  );
  expect((await request("/api/clients/label", "POST", { mac: "02:00:00:00:00:01" })).status).toBe(
    400,
  );
  for (const path of ["block", "allow", "pin", "remove", "set-ip", "label"]) {
    const response = await request(`/api/clients/${path}`, "POST", {
      mac: "02:00:00:00:00:01",
      ip: "192.0.2.3",
      label: "printer",
    });
    expect(await response.json()).toMatchObject({
      ok: true,
      view: { rows: [{ mac: "02:00:00:00:00:01" }] },
    });
  }
  fixture.operation.mockResolvedValueOnce({ ok: false, message: "rejected" });
  expect(
    await (await request("/api/clients/block", "POST", { mac: "02:00:00:00:00:01" })).json(),
  ).toEqual({ ok: false, message: "rejected" });
});

test("AAA routes handle metadata, unknown entities, reads, writes and missing ids", async () => {
  const entities = (await (await request("/api/aaa/entities")).json()) as {
    entities: Record<string, unknown>;
  };
  const slug = Object.keys(entities.entities)[0];
  expect(slug).toBeTruthy();
  expect((await request("/api/aaa/list/no-such-entity")).status).toBe(404);
  expect((await request("/api/aaa/add", "POST", { slug: "missing" })).status).toBe(404);
  for (const path of ["radius-incoming", "um-settings", `list/${slug}`]) {
    expect(await (await request(`/api/aaa/${path}?device=fixture`)).json()).toMatchObject({
      ok: true,
    });
  }
  for (const path of ["radius-incoming", "um-settings", "radius-reset-counters"]) {
    expect(
      await (await request(`/api/aaa/${path}`, "POST", { fields: { enabled: "yes" } })).json(),
    ).toMatchObject({ ok: true });
  }
  for (const path of ["update", "remove", "toggle"]) {
    expect((await request(`/api/aaa/${path}`, "POST", { slug })).status).toBe(400);
  }
  for (const path of ["add", "update", "remove", "toggle"]) {
    expect(
      await (
        await request(`/api/aaa/${path}`, "POST", {
          slug,
          id: "*1",
          fields: { name: "alice" },
          enable: true,
        })
      ).json(),
    ).toMatchObject({ ok: true });
  }
  expect(fixture.aaa).toHaveBeenCalled();
});

test("CAPsMAN manager and apply routes validate requests without device writes", async () => {
  expect((await request("/api/capsman/manager")).status).toBe(400);
  expect(await (await request("/api/capsman/manager?device=fixture")).json()).toMatchObject({
    device: "fixture",
  });
  expect((await request("/api/capsman/manager", "POST", {})).status).toBe(400);
  expect((await request("/api/capsman/manager", "PUT")).status).toBe(405);
  expect(
    (await request("/api/capsman/apply/steer", "POST", { mac: "02:00:00:00:00:01" })).status,
  ).toBe(400);
  expect((await request("/api/capsman/apply/channel-plan", "POST", {})).status).toBe(400);
  expect((await request("/api/capsman/apply/ft", "POST", { confirm: true })).status).toBe(400);
  expect((await request("/api/capsman/trends")).status).toBe(503);
});

vi.mock("../../src/observability/usage-sampler", () => ({
  startUsageSampler: vi.fn(),
  stopUsageSampler: vi.fn(),
  getUsageSamplerInterval: () => 5000,
  setUsageSamplerInterval: (ms: number) => ms,
}));
vi.mock("../../src/observability/subscriptions", () => ({
  subscription: (provider: string) => ({ provider }),
}));
vi.mock("../../src/observability/codex-hooks", () => ({
  codexHooks: async () => ({ state: "unavailable", reason: "config" }),
}));
vi.mock("../../src/core/ip-location", async (original) => ({
  ...(await original<object>()),
  ipUpdateStatus: () => ({ running: false }),
  updateIpDatabases: vi.fn(),
  saveIpUpdateSettings: vi.fn(),
}));
vi.mock("../../src/snapshots/store", () => ({
  openSnapshotStore: async () => {
    const rows = [
      { id: "one", body: "/ip address print", ts: 1, label: "before" },
      { id: "two", body: "/ip route print", ts: 2 },
    ];
    return { list: () => [...rows], get: (id: string) => rows.find((row) => row.id === id) };
  },
}));
vi.mock("../../src/core/s3", () => ({
  isS3Configured: () => true,
  presignExpiresIn: () => 60,
  s3Target: () => "test",
  getS3Client: () => ({
    list: async ({ prefix }: { prefix: string }) =>
      prefix
        ? {}
        : { contents: [{ key: "one" }, { key: "two", size: 5, lastModified: "yesterday" }] },
    exists: async (key: string) => key === "one",
    delete: vi.fn(),
    presign: () => "/signed",
  }),
}));
vi.mock("../../src/backups/create", () => ({ createLocalBackup: async () => ({ ok: false }) }));
vi.mock("../../src/backups/vault", () => ({
  writeBackup: (name: string) => name,
  deleteBackup: (name: string) => name === "one.rsc",
}));

test("usage totals, time window and per-user validation", async () => {
  const get = async (path: string) => (await request(`/api/usage/${path}`)).json();
  expect(await get("um-users")).toEqual({ users: ["a"] });
  for (const path of ["client?ip=192.0.2.1&days=500", "um-user?user=a&device=fixture&days=-1"])
    expect(await get(path)).toMatchObject({ totalRx: 4, totalTx: 6 });
  for (const path of ["client", "um-user"])
    expect((await request(`/api/usage/${path}`)).status).toBe(400);
  for (const query of ["", "?user=a&days=5"])
    expect(await get(`heatmap${query}`)).toMatchObject({ max: 4, total: 7 });
  expect(await get("sampler")).toEqual({ intervalMs: 5000 });
  expect(await (await request("/api/usage/sampler", "POST", { intervalMs: 10000 })).json()).toEqual(
    { intervalMs: 10000 },
  );
});
test("snapshot retrieval, bidirectional diff and plan validation", async () => {
  expect(await (await request("/api/snapshots")).json()).toMatchObject({
    snapshots: [{ id: "two" }, { id: "one" }],
  });
  expect((await request("/api/snapshot/one")).status).toBe(200);
  expect((await request("/api/snapshot/missing")).status).toBe(404);
  for (const [from, to] of [
    ["one", "two"],
    ["two", "one"],
  ]) {
    const diff = await request("/api/snapshots/diff", "POST", { from, to });
    expect(await diff.json()).toMatchObject({ from: { id: from }, to: { id: to } });
  }
  for (const body of [{}, { from: "one", to: "bad" }])
    expect((await request("/api/snapshots/diff", "POST", body)).status).toBe(400);
  expect((await request("/api/plan", "POST", {})).status).toBe(400);
  expect(
    (
      await request("/api/plan", "POST", {
        commands: [" /ip address print ", " "],
        script: "/ip route print",
      })
    ).status,
  ).toBe(200);
});
test("S3 objects and local exports retain error semantics and filenames", async () => {
  expect(await (await request("/api/s3")).json()).toMatchObject({ configured: true });
  expect(await (await request("/api/s3/list")).json()).toMatchObject({
    objects: [{ size: 0 }, { size: 5 }],
  });
  expect(await (await request("/api/s3/list?prefix=empty")).json()).toMatchObject({ objects: [] });
  expect((await request("/api/s3/presign")).status).toBe(400);
  expect(await (await request("/api/s3/presign?key=one")).json()).toEqual({ url: "/signed" });
  for (const [body, status] of [
    [{}, 400],
    [{ key: "missing" }, 404],
    [{ key: "one" }, 200],
  ] as const)
    expect((await request("/api/s3/delete", "POST", body)).status).toBe(status);
  for (const name of ["one", "one.rsc"])
    expect(
      await (
        await request("/api/backups/upload", "POST", { name, content: "/ip route print" })
      ).json(),
    ).toMatchObject({ name: "one.rsc" });
  for (const [name, status] of [
    ["missing", 404],
    ["one.rsc", 200],
  ])
    expect((await request("/api/backups/delete", "POST", { name })).status).toBe(status);
  expect((await request("/api/backups/create", "POST", {})).status).toBe(502);
});
test("task sessions bound offsets and validate edits", async () => {
  const path = "/api/task-sessions";
  expect(await (await request(path)).json()).toEqual({
    q: "",
    archived: false,
    offset: 0,
    range: "",
  });
  expect(await (await request(`${path}?q=abc&archived=1&range=day&offset=2`)).json()).toMatchObject(
    { archived: true, offset: 2 },
  );
  for (const suffix of ["", "&offset=1"])
    expect(await (await request(`${path}?id=known${suffix}`)).json()).toMatchObject({
      id: "known",
      events: [],
    });
  expect((await request(`${path}?id=unknown`)).status).toBe(404);
  expect((await request(path, "DELETE")).status).toBe(405);
  expect((await request(path, "POST", {})).status).toBe(400);
  expect((await request(path, "POST", { id: crypto.randomUUID(), action: "pause" })).status).toBe(
    200,
  );
});
test("local subscription and Codex controls require valid providers and JSON actions", async () => {
  const path = "/api/task-sessions/codex";
  const headers = { origin: "http://127.0.0.1:9109", "sec-fetch-site": "same-origin" };
  for (const provider of ["Claude", "ChatGPT"])
    expect(
      await (
        await request(`/api/memory/subscription?provider=${provider}`, "GET", undefined, headers)
      ).json(),
    ).toEqual({ provider });
  expect((await request("/api/memory/subscription")).status).toBe(400);
  expect((await request(path, "PUT")).status).toBe(405);
  expect((await request(path, "POST", {})).status).toBe(403);
  for (const body of [
    { action: "other" },
    { action: "enable", captureUpdates: 1 },
    { action: "disable", captureUpdates: true },
  ])
    expect((await request(path, "POST", body, headers)).status).toBe(400);
  for (const body of [{ action: "enable", captureUpdates: false }, { action: "disable" }])
    expect((await request(path, "POST", body, headers)).status).toBe(200);
  expect((await request(path)).status).toBe(200);
});
test("live feeds require upgrade, lab requests validate devices, IP database targets are checked", async () => {
  for (const path of [
    "logs/live",
    "logs/live?device=fixture",
    "logs/live?device=fixture&reader=!!!",
    "interfaces/stream",
    "stream?traffic=fixture",
    "memory/live",
    "lab-events",
    "lab-events?device=unknown",
  ])
    expect((await request(`/api/${path}`)).status, path).toBe(400);
  for (const path of [
    "client-checks/network",
    "lab-activity",
    "lab-events?device=fixture",
    "ip-databases",
  ])
    expect((await request(`/api/${path}`)).status, path).toBe(200);
  const path = "/api/ip-databases/download";
  expect((await request(path)).status).toBe(405);
  expect((await request(path, "POST", { target: "bad" })).status).toBe(400);
  expect((await request(path, "POST", { target: "city" })).status).toBe(202);
});
const mocks = vi.hoisted(() => ({ safe: vi.fn(), snapshot: vi.fn(), um: vi.fn() }));
vi.mock("../../src/snapshots/capture", () => ({ captureSnapshot: mocks.snapshot }));
vi.mock("../../src/utils/safe-mode-apply", () => ({ applyWritesSafely: mocks.safe }));
vi.mock("../../src/observability/um-reports", async (original) => ({
  ...(await original<object>()),
  getUmSnapshot: mocks.um,
  getUmUserCounters: async () => ({ users: [] }),
  buildUmReport: () => ({ ready: true }),
}));
vi.mock("../../src/observability/capture", () => ({
  DEFAULT_TZSP_PORT: 37008,
  capture: {
    stats: () => ({ running: false }),
    recent: (limit: number) => [limit],
    pcap: () => new Uint8Array(24),
    start: async (port: number) => ({ port }),
    stop: vi.fn(),
  },
}));

test("packet capture accepts bounded dashboard requests without opening UDP", async () => {
  for (const [query, n] of [
    ["", 200],
    ["?limit=0", 200],
    ["?limit=5", 5],
  ]) {
    expect(await (await request(`/api/capture/packets${query}`)).json()).toMatchObject({
      packets: [n],
    });
  }
  for (const body of [{}, { port: 40000 }])
    expect(await (await request("/api/capture/start", "POST", body)).json()).toEqual({
      port: body.port ?? 37008,
    });
  expect(await (await request("/api/capture/stop", "POST", {})).json()).toMatchObject({
    ok: true,
    running: false,
  });
  expect((await request("/api/capture/pcap")).headers.get("content-type")).toContain(
    "tcpdump.pcap",
  );
});
test("CAPsMAN only applies confirmed commands in Safe Mode and skips duplicates", async () => {
  const { emptyCapsmanState } = await import("../../src/core/capsman");
  const state = emptyCapsmanState();
  const mac = "02:00:00:00:00:01";
  state.clients.push({ mac, radioId: "wifi1", band: "5ghz", signal: -85 });
  state.path = "/interface wifi";
  fixture.capsman.mockResolvedValue(state);
  for (const route of ["clients", "clients?weak_dbm=-65", "overview", "audit"])
    expect((await request(`/api/capsman/${route}`)).status).toBe(200);
  const apply = async (action: string, body: Record<string, unknown> = {}) =>
    (await request(`/api/capsman/apply/${action}`, "POST", body)).json();
  for (const action of ["load-balance", "channel-plan", "ft", "ha", "steer"])
    expect(await apply(action, { mac, mode: "soft" })).toHaveProperty("preview");
  expect(await apply("load-balance", { confirm: true })).toMatchObject({ ok: true, applied: 0 });
  expect(mocks.snapshot).not.toHaveBeenCalled();
  mocks.snapshot.mockResolvedValue("before");
  for (const outcome of [{ committed: true }, { committed: false, error: "lost" }]) {
    mocks.safe.mockResolvedValueOnce(outcome);
    expect(await apply("steer", { mac, confirm: true })).toMatchObject({
      ok: outcome.committed,
      snapshotId: "before",
    });
    expect(mocks.safe).toHaveBeenLastCalledWith(expect.anything(), "fixture", expect.any(Array), {
      allowDirectFallback: false,
    });
  }
  state.accessList.push({ macAddress: mac, comment: "capsman-steer" });
  expect(await apply("steer", { mac, confirm: true })).toMatchObject({
    message: "already steered (no-op)",
  });
  expect(mocks.safe).toHaveBeenCalledTimes(2);
});
test("user manager reports distinguish loading and unavailable states without caching either", async () => {
  for (const [data, status] of [
    [{ status: "collecting" }, 202],
    [{ status: "unavailable" }, 503],
    [{}, 200],
  ] as const) {
    mocks.um.mockResolvedValueOnce(data);
    const response = await request("/api/aaa/reports?device=fixture&refresh=true");
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("no-store");
  }
  expect(await (await request("/api/aaa/user-counters")).json()).toEqual({ users: [] });
});
test("config saves support keep, rollback and redacted device changes", async () => {
  const post = async (path: string, body: unknown) =>
    (await request(`/api/config${path}`, "POST", body)).json() as Promise<Record<string, unknown>>;
  expect((await request("/api/config", "POST", { config: { devices: 42 } })).status).toBe(400);
  expect(await post("/keep", {})).toEqual({ kept: false });
  expect(await post("/rollback", {})).toMatchObject({ rolledBack: false });
  const config = getConfig();
  const first = await post("", { config });
  expect(await post("/keep", { pendingId: first.pendingId })).toEqual({ kept: true });
  expect(first).toMatchObject({ rollbackMs: 60000, devicesChanged: false });
  const change = {
    ...config,
    devices: { ...config.devices, branch: { host: "192.0.2.3", password: "secret-here" } },
  };
  const second = await post("?scope=devices", { config: change, rollbackMs: 5000 });
  expect(await post("/rollback", { pendingId: second.pendingId })).toMatchObject({
    rolledBack: true,
  });
  expect(second.devicesChanged).toBe(true);
  expect(JSON.stringify(second)).not.toContain("secret-here");
  expect(getConfig().devices).not.toHaveProperty("branch");
});
