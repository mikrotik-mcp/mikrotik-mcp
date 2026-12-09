import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { MikrotikConfigSchema } from "../src/config";
import { getConfig, setConfig } from "../src/core/runtime";
import {
  sampleUsageOnce,
  startUsageSampler,
  stopUsageSampler,
  MIN_USAGE_INTERVAL_MS,
  SESSION_FULL_RESYNC_MS,
  SESSION_PROBE_WINDOW,
} from "../src/observability/usage-sampler";
import type { UsageStore } from "../src/observability/usage-store";
import { logger } from "../src/logger";
import { KID_CONTROL_COUNTERS_COMMAND } from "../src/tools/connected-devices";

const read = vi.hoisted(() => vi.fn(async (_command: string) => ""));
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: read }));
const original = getConfig();
const busyError = Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY", errno: 5 });
function store() {
  return {
    recordClientSamples: vi.fn(),
    upsertSessions: vi.fn(() => 0),
    clientDailyUsage: vi.fn(() => []),
    umUserDailyUsage: vi.fn(() => []),
    umUsers: vi.fn(() => []),
    heatmap: vi.fn(() => []),
    pruneSamples: vi.fn(() => 0),
    close: vi.fn(),
  } satisfies UsageStore;
}
beforeEach(() => {
  setConfig(
    MikrotikConfigSchema.parse({ defaultDevice: "edge", devices: { edge: { host: "192.0.2.1" } } }),
  );
  read.mockReset().mockResolvedValue("");
  vi.spyOn(logger, "warn").mockImplementation(() => {});
});
afterEach(() => {
  stopUsageSampler();
  vi.useRealTimers();
  vi.restoreAllMocks();
  setConfig(original);
});
test("retention contention never rejects the background pass, and the next pass recovers", async () => {
  const db = store();
  vi.mocked(db.pruneSamples).mockImplementationOnce(() => {
    throw busyError;
  });
  await expect(sampleUsageOnce(db)).resolves.toBeUndefined();
  expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("retention cleanup"));
  await sampleUsageOnce(db);
  expect(db.pruneSamples).toHaveBeenCalledTimes(2);
});
test("non-lock retention errors remain visible without killing the sampler", async () => {
  const db = store();
  vi.mocked(db.pruneSamples).mockImplementation(() => {
    throw new Error("disk I/O error");
  });
  await expect(sampleUsageOnce(db)).resolves.toBeUndefined();
  expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("disk I/O error"));
});
test("a sample write failure is logged and retention still runs", async () => {
  const db = store();
  read.mockResolvedValue("0 target=192.0.2.10/32 bytes=1/2");
  vi.mocked(db.recordClientSamples).mockImplementation(() => {
    throw busyError;
  });
  await expect(sampleUsageOnce(db)).resolves.toBeUndefined();
  expect(logger.warn).toHaveBeenCalledWith(
    expect.stringContaining("usage sample failed for 'edge'"),
  );
  expect(db.pruneSamples).toHaveBeenCalledTimes(1);
});
test("immediate and periodic timer passes survive retention failures", async () => {
  vi.useFakeTimers();
  const db = store();
  vi.mocked(db.pruneSamples).mockImplementation(() => {
    throw busyError;
  });
  startUsageSampler(db, MIN_USAGE_INTERVAL_MS);
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(MIN_USAGE_INTERVAL_MS);
  expect(db.pruneSamples).toHaveBeenCalledTimes(2);
  stopUsageSampler();
  await vi.advanceTimersByTimeAsync(MIN_USAGE_INTERVAL_MS);
  expect(db.pruneSamples).toHaveBeenCalledTimes(2);
});

test("records Kid Control counters even without queues, once per IPv4 client", async () => {
  read.mockImplementation(async (command?: string) =>
    command?.includes("kid-control")
      ? `0 D name="PS5"
    ip-address=fe80::1,
      10.10.10.191 rate-down=0bps rate-up=0bps bytes-down=1MiB bytes-up=64KiB`
      : "",
  );
  const db = store();
  await sampleUsageOnce(db);
  expect(db.recordClientSamples).toHaveBeenCalledWith("edge", expect.any(Number), [
    { ip: "10.10.10.191", rx: 1048576, tx: 65536, source: "kid-control" },
  ]);
  // Sampling is read-only: print/find/get only, never a write verb. Script
  // variables use `:set`, so only menu-level `set` counts as a write.
  for (const [command] of read.mock.calls) {
    expect(command).toMatch(/\b(print|find|get)\b/);
    expect(command).not.toMatch(/\b(add|remove|enable|disable|reset-counters)\b/);
    expect(command).not.toMatch(/\/[a-z-]+(?: [a-z-]+)* set\b/);
  }
});

const sessionRow = (id: string, user: string, active: boolean, download: number) => ({
  ".id": id,
  "acct-session-id": `acct-${id}`,
  active,
  user,
  started: "2026-12-08 20:54:02",
  download,
  upload: 1,
});

test("User Manager sessions: one full read, then only active rows and new IDs", async () => {
  const full = `0 user=alice acct-session-id="a1" started=2026-12-01 10:00:00 download=100 upload=10
1 A user=bob acct-session-id="b1" started=2026-12-08 20:00:00 download=200 upload=20`;
  const incremental = vi.fn(() =>
    JSON.stringify([sessionRow("*B", "bob", true, 900), sessionRow("*C", "carol", true, 5)]),
  );
  read.mockImplementation(async (command: string) => {
    if (command.includes("session find]; :local last")) return '{"active":["*B"],"last":"*B"}';
    if (command === "/user-manager session print detail") return full;
    if (command.includes("/user-manager session get")) return incremental();
    return "";
  });
  const db = store();
  await sampleUsageOnce(db);
  expect(db.upsertSessions).toHaveBeenLastCalledWith("edge", [
    expect.objectContaining({ sessionId: "a1", user: "alice", rx: 100 }),
    expect.objectContaining({ sessionId: "b1", user: "bob", rx: 200 }),
  ]);

  read.mockClear();
  await sampleUsageOnce(db);
  const commands = read.mock.calls.map(([command]) => command);
  expect(commands).not.toContain("/user-manager session print detail");
  const probe = commands.find((command) => command.includes("/user-manager session get"))!;
  // The active row plus the probe window after the highest known ID.
  expect(probe).toContain('in=[:toarray "*B,*C,*D,');
  expect(probe.match(/\*[0-9A-F]+/g)).toHaveLength(1 + SESSION_PROBE_WINDOW);
  expect(db.upsertSessions).toHaveBeenLastCalledWith("edge", [
    expect.objectContaining({ sessionId: "acct-*B", user: "bob", rx: 900 }),
    expect.objectContaining({ sessionId: "acct-*C", user: "carol", rx: 5 }),
  ]);

  // The cursor advanced: *C is now the highest ID; *B and *C were both active.
  read.mockClear();
  incremental.mockReturnValue(JSON.stringify([sessionRow("*C", "carol", false, 7)]));
  await sampleUsageOnce(db);
  const third = read.mock.calls.map(([command]) => command).find((c) => c.includes("session get"))!;
  expect(third).toContain('in=[:toarray "*B,*C,*D,');
  // *C ended and *B was not returned: neither is re-read, only new IDs are probed.
  read.mockClear();
  incremental.mockReturnValue("[]");
  await sampleUsageOnce(db);
  const fourth = read.mock.calls
    .map(([command]) => command)
    .find((c) => c.includes("session get"))!;
  expect(fourth).toContain('in=[:toarray "*D,*E,');
  expect(logger.warn).not.toHaveBeenCalled();
});

test("a failed incremental read falls back to a full read on the next pass", async () => {
  let failIncremental = false;
  read.mockImplementation(async (command: string) => {
    if (command.includes("session find]; :local last")) return '{"active":[],"last":"*A"}';
    if (command === "/user-manager session print detail")
      return `0 user=alice acct-session-id="a1" started=2026-12-01 10:00:00 download=1 upload=1`;
    if (command.includes("/user-manager session get")) {
      if (failIncremental) throw new Error("SSH connection lost");
      return "[]";
    }
    return "";
  });
  const db = store();
  await sampleUsageOnce(db);
  failIncremental = true;
  await sampleUsageOnce(db);
  expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("SSH connection lost"));
  read.mockClear();
  await sampleUsageOnce(db);
  expect(read.mock.calls.map(([command]) => command)).toContain(
    "/user-manager session print detail",
  );
});

test("handles RouterOS {} empty-array serialization in cursor and incremental reads", async () => {
  read.mockImplementation(async (command: string) => {
    if (command.includes("session find]; :local last")) return '{"active":{},"last":"*A"}';
    if (command === "/user-manager session print detail")
      return `0 user=alice acct-session-id="a1" started=2026-12-01 10:00:00 download=1 upload=1`;
    if (command.includes("/user-manager session get")) return "{}";
    return "";
  });
  const db = store();
  await sampleUsageOnce(db);
  read.mockClear();
  await sampleUsageOnce(db);
  expect(read.mock.calls.map(([command]) => command)).not.toContain(
    "/user-manager session print detail",
  );
  expect(logger.warn).not.toHaveBeenCalled();
});

test("chains another probe window when sessions reach the end of the current window", async () => {
  const startId = 0x10;
  const boundaryId = `*${(startId + SESSION_PROBE_WINDOW).toString(16).toUpperCase()}`;
  const overflowId = `*${(startId + SESSION_PROBE_WINDOW + 1).toString(16).toUpperCase()}`;
  let probeCalls = 0;
  read.mockImplementation(async (command: string) => {
    if (command.includes("session find]; :local last")) return '{"active":[],"last":"*10"}';
    if (command === "/user-manager session print detail")
      return `0 user=alice acct-session-id="a1" started=2026-12-01 10:00:00 download=1 upload=1`;
    if (command.includes("/user-manager session get")) {
      probeCalls++;
      return probeCalls === 1
        ? JSON.stringify([sessionRow(boundaryId, "bob", false, 50)])
        : JSON.stringify([sessionRow(overflowId, "carol", true, 75)]);
    }
    return "";
  });
  const db = store();
  await sampleUsageOnce(db);
  read.mockClear();
  await sampleUsageOnce(db);
  expect(probeCalls).toBe(2);
  expect(db.upsertSessions).toHaveBeenLastCalledWith("edge", [
    expect.objectContaining({ sessionId: `acct-${boundaryId}`, user: "bob", rx: 50 }),
    expect.objectContaining({ sessionId: `acct-${overflowId}`, user: "carol", rx: 75 }),
  ]);
});

test("forces a periodic full session resync after SESSION_FULL_RESYNC_MS", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-09T10:00:00Z"));
  read.mockImplementation(async (command: string) => {
    if (command.includes("session find]; :local last")) return '{"active":[],"last":"*A"}';
    if (command === "/user-manager session print detail")
      return `0 user=alice acct-session-id="a1" started=2026-12-01 10:00:00 download=1 upload=1`;
    if (command.includes("/user-manager session get")) return "[]";
    return "";
  });
  const db = store();
  await sampleUsageOnce(db);

  vi.advanceTimersByTime(SESSION_FULL_RESYNC_MS - 1_000);
  read.mockClear();
  await sampleUsageOnce(db);
  expect(read.mock.calls.map(([command]) => command)).not.toContain(
    "/user-manager session print detail",
  );

  vi.advanceTimersByTime(2_000);
  read.mockClear();
  await sampleUsageOnce(db);
  expect(read.mock.calls.map(([command]) => command)).toContain(
    "/user-manager session print detail",
  );
});

test("persists unrounded byte counters from the shared stats reader", async () => {
  read.mockImplementation(async (command: string) =>
    command === KID_CONTROL_COUNTERS_COMMAND
      ? "0 ip-address=10.0.0.10;fe80::1 rate-down=120000 rate-up=800 bytes-down=47814187295 bytes-up=3026699413"
      : "",
  );
  const db = store();
  await sampleUsageOnce(db);
  expect(db.recordClientSamples).toHaveBeenCalledWith("edge", expect.any(Number), [
    { ip: "10.0.0.10", rx: 47814187295, tx: 3026699413, source: "kid-control" },
  ]);
});

test("prefers Kid Control and only falls back to exact-host queues without double counting", async () => {
  read.mockImplementation(async (command?: string) => {
    if (command?.includes("kid-control")) return `0 ip-address=10.0.0.1 bytes-down=100 bytes-up=20`;
    if (command?.includes("queue simple"))
      return `0 target=10.0.0.1/32 bytes=999/999
1 target=10.0.0.2/32 bytes=10/50
2 target=10.0.0.0/24 bytes=500/800
3 target=10.0.0.3/32,10.0.0.4/32 bytes=600/900
4 target=bridge bytes=700/1000`;
    return "";
  });
  const db = store();
  await sampleUsageOnce(db);
  expect(db.recordClientSamples).toHaveBeenCalledWith("edge", expect.any(Number), [
    { ip: "10.0.0.1", rx: 100, tx: 20, source: "kid-control" },
    { ip: "10.0.0.2", rx: 50, tx: 10, source: "queue" },
  ]);
});

test("unsupported Kid Control retains legacy queue sampling", async () => {
  read.mockImplementation(async (command?: string) =>
    command?.includes("kid-control")
      ? "bad command name kid-control"
      : command?.includes("queue simple")
        ? "0 target=10.0.0.2/32 bytes=10/50"
        : "",
  );
  const db = store();
  await sampleUsageOnce(db);
  expect(db.recordClientSamples).toHaveBeenCalledWith("edge", expect.any(Number), [
    { ip: "10.0.0.2", rx: 50, tx: 10, source: "queue" },
  ]);
});

test("skips disabled devices without logging errors and samples immediately when re-enabled", async () => {
  setConfig(
    MikrotikConfigSchema.parse({
      defaultDevice: "edge",
      devices: {
        edge: { host: "192.0.2.1" },
        netherlands: { host: "192.0.2.2", disabled: true },
      },
    }),
  );
  const db = store();
  startUsageSampler(db, MIN_USAGE_INTERVAL_MS);
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(logger.warn).not.toHaveBeenCalled();
  expect(db.recordClientSamples).toHaveBeenCalledTimes(1);
  expect(db.recordClientSamples).toHaveBeenCalledWith("edge", expect.any(Number), []);

  // Re-enable 'netherlands' while sampler is running: triggers an immediate sample pass.
  vi.mocked(db.recordClientSamples).mockClear();
  setConfig(
    MikrotikConfigSchema.parse({
      defaultDevice: "edge",
      devices: {
        edge: { host: "192.0.2.1" },
        netherlands: { host: "192.0.2.2" },
      },
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(db.recordClientSamples).toHaveBeenCalledWith("netherlands", expect.any(Number), []);
});
