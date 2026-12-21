import { beforeEach, expect, test, vi } from "vite-plus/test";
import { MikrotikConfigSchema } from "../../src/config";
import { setConfig } from "../../src/core/runtime";
import {
  launchBandwidth,
  bandwidthStore,
  startBandwidthScheduler,
  stopBandwidthScheduler,
  bandwidthAccess,
  preflightBandwidth,
  validateBandwidthJob,
} from "../../src/bandwidth/service";
import { BandwidthJobSchema } from "../../src/bandwidth/model";
import { executeMikrotikCommand, executeMikrotikJson } from "../../src/core/connector";
vi.mock("../../src/core/connector", () => ({
  executeMikrotikCommand: vi.fn(),
  executeMikrotikJson: vi.fn(),
}));
vi.mock("../../src/ssh/safe-mode", () => ({
  getSafeModeManager: () => ({ isActive: false, requiresRecovery: false }),
}));
const config = () =>
  MikrotikConfigSchema.parse({
    devices: {
      a: { host: "192.0.2.1" },
      b: { host: "192.0.2.2", username: "test", password: "never-persist-this" },
    },
    defaultDevice: "a",
  });
const input = {
  ...BandwidthJobSchema.parse({
    id: "wg",
    name: "wg",
    source: "a",
    destination: "b",
    sourceInterface: "wg0",
    sourceAddress: "10.0.0.1",
    destinationAddress: "10.0.0.2",
  }),
  nextRunAt: 0,
};
beforeEach(() => {
  vi.clearAllMocks();
  setConfig(config());
  vi.mocked(executeMikrotikJson).mockImplementation(async (cmd, ctx) => ({
    format: "detail",
    columns: [],
    rows: cmd.startsWith("/ip address")
      ? [{ address: ctx.device === "a" ? "10.0.0.1/24" : "10.0.0.2/24", interface: "wg0" }]
      : cmd.startsWith("/interface")
        ? [{ name: "wg0", running: "true" }]
        : [{ active: "true", "dst-address": "10.0.0.2/32", gateway: "wg0" }],
  }));
  vi.mocked(executeMikrotikCommand).mockResolvedValue("enabled: yes\nauthenticate: yes");
});
test("preflight validates addressing, running interface, route, server and credentials using reads only", async () => {
  const result = await preflightBandwidth(validateBandwidthJob(input));
  expect(result.ready).toBe(true);
  expect(JSON.stringify(result)).not.toContain("never-persist-this");
  expect(result.warning).toContain("not bindings");
  for (const [cmd] of [
    ...vi.mocked(executeMikrotikJson).mock.calls,
    ...vi.mocked(executeMikrotikCommand).mock.calls,
  ])
    expect(cmd).toMatch(/ print(?: |$)/);
  expect(executeMikrotikCommand).toHaveBeenCalledWith(
    "/tool bandwidth-server print",
    expect.objectContaining({ device: "b" }),
  );
});
test("a retired tunnel with its address on loopback must be reselected before measurement", async () => {
  const saved = {
    ...input,
    sourceInterface: "wg-old",
    sourceAddress: "10.64.61.1",
    destinationAddress: "10.64.61.2",
  };
  vi.mocked(executeMikrotikJson).mockImplementation(async (cmd, ctx) => ({
    format: "detail",
    columns: [],
    rows: cmd.startsWith("/interface")
      ? [
          { name: "lo", flags: "R" },
          { name: "wg-new", flags: "R" },
        ]
      : cmd.startsWith("/ip address")
        ? ctx.device === "a"
          ? [
              { interface: "lo", address: "10.64.61.1/32" },
              { interface: "wg-new", address: "10.74.66.1/30" },
            ]
          : [
              { interface: "wg-peer", address: "10.74.66.2/30" },
              { interface: "wg-old", address: "10.64.61.2/30" },
            ]
        : [
            {
              flags: "DAc",
              "dst-address": "10.74.66.0/30",
              "immediate-gw": "wg-new",
              "routing-table": "main",
            },
          ],
  }));
  const stale = await preflightBandwidth(saved);
  expect(stale.ready).toBe(false);
  expect(stale.checks.filter((c) => !c.ok)).toEqual([
    { name: "source-interface", ok: false, message: expect.stringMatching(/not found.*Edit/i) },
  ]);
  const moved = { ...saved, sourceInterface: "wg-new" };
  expect((await preflightBandwidth(moved)).checks.filter((c) => !c.ok)).toMatchObject([
    { name: "source-address", message: expect.stringContaining("10.64.61.1") },
  ]);
  const sourceFixed = { ...moved, sourceAddress: "10.74.66.1" };
  expect((await preflightBandwidth(sourceFixed)).checks.filter((c) => !c.ok)).toMatchObject([
    { name: "route" },
  ]);
  const absent = await preflightBandwidth({ ...sourceFixed, destinationAddress: "10.74.66.3" });
  expect(absent.ready).toBe(false);
  expect(absent.checks.at(-1)).toMatchObject({ name: "destination-address", ok: false });
  expect(executeMikrotikCommand).not.toHaveBeenCalled();
  const valid = await preflightBandwidth({ ...sourceFixed, destinationAddress: "10.74.66.2" });
  expect(valid.ready).toBe(true);
  expect(valid.checks).toHaveLength(7);
  expect(executeMikrotikCommand).toHaveBeenCalledTimes(1);
});

test.each([
  ["X", "disabled"],
  ["", "not running"],
])("stops before checking the destination when source flags %j mean %s", async (flags, reason) => {
  vi.mocked(executeMikrotikJson).mockResolvedValueOnce({
    format: "detail",
    columns: [],
    rows: [{ name: "wg0", flags }],
  });
  const result = await preflightBandwidth(input);
  expect(result.ready).toBe(false);
  expect(result.checks.at(-1)).toMatchObject({
    name: "source-interface",
    ok: false,
    message: expect.stringContaining(reason),
  });
  expect(executeMikrotikCommand).not.toHaveBeenCalled();
});

test("server truth values support both SSH and REST formatter output", async () => {
  vi.mocked(executeMikrotikCommand).mockResolvedValue("enabled: true\nauthenticate: true");
  expect((await preflightBandwidth(input)).ready).toBe(true);
  vi.mocked(executeMikrotikCommand).mockResolvedValue("enabled: no\nauthenticate: yes");
  expect((await preflightBandwidth(input)).ready).toBe(false);
});
test("dedicated bandwidth authentication supports SSH-key-only management without exposing secrets", async () => {
  const cfg = config();
  cfg.devices.b.password = "";
  cfg.devices.b.bandwidthAuth = { username: "bandwidth-only", password: "dedicated-secret" };
  setConfig(cfg);
  const result = await preflightBandwidth(input);
  expect(result.ready).toBe(true);
  expect(JSON.stringify(result)).not.toContain("dedicated-secret");
  expect(cfg.devices.b.username).toBe("test");
  expect(cfg.devices.b.password).toBe("");
});
test("disabled/missing/passwordless and transport states fail closed", async () => {
  const cfg = config();
  cfg.devices.b.password = "";
  cfg.devices.a.api = false;
  setConfig(cfg);
  expect((await preflightBandwidth(input)).checks.find((c) => c.name === "transport")?.ok).toBe(
    true,
  );
  expect((await preflightBandwidth(input)).ready).toBe(false);
  cfg.devices.a.api = true;
  setConfig(cfg);
  expect((await preflightBandwidth(input)).checks.find((c) => c.name === "transport")?.ok).toBe(
    false,
  );
  vi.mocked(executeMikrotikJson).mockRejectedValue(new Error("secret raw command"));
  const result = await preflightBandwidth(input);
  expect(result.ready).toBe(false);
  expect(JSON.stringify(result)).not.toContain("secret raw command");
});
test("canonical identities, unknown routers, invalid source and read-only authorization are enforced", () => {
  expect(() => validateBandwidthJob({ ...input, destination: "a" })).toThrow();
  expect(() => validateBandwidthJob({ ...input, destination: "unknown" })).toThrow();
  expect(() => validateBandwidthJob({ ...input, sourceAddress: "127.0.0.1" })).toThrow();
  const cfg = config();
  cfg.readOnly = true;
  setConfig(cfg);
  expect(() => bandwidthAccess(input, true)).toThrow();
  expect(() => bandwidthAccess(input, false)).not.toThrow();
});

test("preflight rejects overlong fallback passwords without exposing them", async () => {
  const cfg = config();
  cfg.devices.b.password = "x".repeat(33);
  setConfig(cfg);
  const result = await preflightBandwidth(input);
  expect(result.ready).toBe(false);
  expect(result.checks.find((c) => c.name === "authentication")?.ok).toBe(false);
  expect(JSON.stringify(result)).not.toContain(cfg.devices.b.password);
});

const store = vi.hoisted(() => ({
  jobs: vi.fn(() => []),
  claim: vi.fn(() => true),
  recover: vi.fn(),
  finish: vi.fn(),
  close: vi.fn(),
}));
vi.mock("../../src/bandwidth/store", () => ({ openBandwidthStore: async () => store }));
test("equal endpoint addresses fail validation", () => {
  expect(() =>
    validateBandwidthJob({ ...input, destinationAddress: input.sourceAddress }),
  ).toThrow();
});
test("scheduler start is idempotent and shutdown drains measurements without saving credentials", async () => {
  vi.useFakeTimers();
  try {
    await startBandwidthScheduler();
    await startBandwidthScheduler();
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.recover).toHaveBeenCalledTimes(1);
    const db = await bandwidthStore();
    const { done } = launchBandwidth(db, input, "manual");
    await done;
    expect(store.finish).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(store.finish.mock.calls)).not.toContain("never-persist-this");
    expect(
      vi
        .mocked(executeMikrotikCommand)
        .mock.calls.some(([cmd]) => cmd.startsWith("/tool bandwidth-test")),
    ).toBe(true);
    await stopBandwidthScheduler();
    expect(store.close).toHaveBeenCalledTimes(1);
    expect(() => launchBandwidth(db, input, "manual")).toThrow("shutting down");
  } finally {
    await stopBandwidthScheduler();
    vi.useRealTimers();
  }
});
