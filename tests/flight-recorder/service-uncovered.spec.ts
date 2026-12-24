import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import type { FlightRecord } from "../../src/flight-recorder/model";
import {
  freezeIncident,
  configureFlight,
  flightTick,
  getFlight,
  recordFlightTool,
  sampleFlight,
  startFlightRecorder,
  stopFlightRecorder,
} from "../../src/flight-recorder/service";
import type { ToolEvent } from "../../src/observability/event";

const state = vi.hoisted(() => ({
  records: new Map<string, FlightRecord>(),
  commands: [] as string[],
  log: "",
  interfaces: [] as Record<string, string>[],
  readFailure: false,
  interfaceFailure: false,
}));
vi.mock("../../src/core/runtime", () => ({
  resolveDeviceName: (device: string) => device,
  getConfig: () => ({ devices: { lab: {} } }),
}));
vi.mock("../../src/core/scoped-access", () => ({ assertDeviceAccess: () => {} }));
vi.mock("../../src/operations/store", () => ({
  operationsStore: async () => ({
    get: (_kind: string, _id: string, device: string) => structuredClone(state.records.get(device)),
    put: (_kind: string, record: FlightRecord) =>
      state.records.set(record.device, structuredClone(record)),
    lock: () => {},
    unlock: () => {},
  }),
}));
vi.mock("../../src/ssh/safe-mode", () => ({ getSafeModeManager: () => ({ isActive: false }) }));
vi.mock("../../src/observability/recorder", () => ({
  subscribe: () => () => {},
  isRecording: () => true,
}));
vi.mock("../../src/core/connector", () => ({
  executeMikrotikCommand: async (command: string) => {
    state.commands.push(command);
    return state.log;
  },
}));
vi.mock("../../src/home/read", () => ({
  rows: async () => {
    if (state.interfaceFailure) throw new Error("inventory unavailable");
    return state.interfaces;
  },
  checkedRead: async (command: string) => {
    state.commands.push(command);
    if (state.readFailure) throw new Error("offline");
    return "cpu-load: 18\ntotal-memory: 100MiB\nfree-memory: 25MiB";
  },
}));
const ctx = { device: "lab", info() {}, error() {} };
beforeEach(() => {
  state.records.clear();
  state.commands = [];
  state.interfaces = [];
  state.log = "";
  state.readFailure = false;
  state.interfaceFailure = false;
});
afterEach(() => {
  stopFlightRecorder();
});

test("records bounded interface metrics and notes a capped inventory", async () => {
  state.interfaces = Array.from({ length: 65 }, (_, i) => ({
    name: `ether${i}`,
    running: "yes",
    "rx-byte": "123",
    "tx-byte": "not-a-number",
  }));
  state.interfaces[0].disabled = "yes";
  await configureFlight({ enabled: true }, ctx);
  await sampleFlight("lab");
  const sample = (await getFlight(ctx)).recorder.samples[0];
  expect(sample.memory).toBe(75);
  expect(sample.interfaces).toHaveLength(64);
  expect(sample.interfaces[0].rx).toBe(123);
  expect(sample.interfaces[0].tx).toBeUndefined();
  expect(sample.gaps.join()).toContain("capped at 64");
});

test("malformed log data and failed interface inventory are explicit gaps", async () => {
  state.interfaceFailure = true;
  state.log = "not JSON";
  await configureFlight({ enabled: true }, ctx);
  await sampleFlight("lab");
  const gaps = (await getFlight(ctx)).recorder.samples[0].gaps.join(" ");
  expect(gaps).toContain("Interface state unavailable");
  expect(gaps).toContain("Router log collection unavailable");
});

test("tool events attach to an open incident and disabled records are trimmed by the tick", async () => {
  await configureFlight({ enabled: true }, ctx);
  await sampleFlight("lab");
  await recordFlightTool({
    id: "write",
    device: "lab",
    tool: "set_route",
    risk: "WRITE",
    isError: true,
  } as ToolEvent);
  expect((await getFlight(ctx)).recorder.events).toHaveLength(1);
  await configureFlight({ enabled: false }, ctx);
  const before = state.records.get("lab")!;
  before.updatedAt = Date.now() - 120_000;
  state.records.set("lab", before);
  await flightTick();
  expect(state.records.get("lab")?.updatedAt).toBeGreaterThan(before.updatedAt);
  startFlightRecorder();
  startFlightRecorder();
  stopFlightRecorder();
});

test("an active incident receives deduplicated router observations and failed reads only", async () => {
  await configureFlight({ enabled: true, adaptive: true }, ctx);
  await expect(freezeIncident("  ", ctx)).rejects.toThrow("title");
  await freezeIncident("hot router", ctx);
  state.interfaces = [{ flags: "R" }, {}];
  state.log = Array.from({ length: 50 }, () =>
    JSON.stringify({ time: "10:00", message: "reconnected", topics: "info" }),
  ).join("\n");
  await Promise.all([flightTick(), flightTick()]);
  await recordFlightTool({
    device: "lab",
    risk: "READ",
    tool: "ping",
    id: "ok",
    isError: false,
  } as ToolEvent);
  await recordFlightTool({
    device: "lab",
    risk: "READ",
    tool: "ping",
    id: "fail",
    isError: true,
  } as ToolEvent);
  const report = (await getFlight(ctx)).recorder;
  const incident = report.incidents[0];
  expect(incident.samples).toHaveLength(1);
  expect(incident.samples[0].gaps.join()).toContain("50");
  expect(incident.samples[0].interfaces[0]).toMatchObject({ name: "unknown", running: true });
  expect(incident.events).toHaveLength(2);
  expect(incident.events.at(-1)?.id).toBe("mcp:fail");
});
test("excessive router logs are marked as a gap", async () => {
  state.log = "{}\n".repeat(51);
  await configureFlight({ enabled: true }, ctx);
  await sampleFlight("lab");
  expect((await getFlight(ctx)).recorder.samples[0].gaps.join()).toContain(
    "log collection unavailable",
  );
});

test("an old CLI error inside JSON is metadata, but an actual failed log command is a gap", async () => {
  state.log = JSON.stringify({ message: "failure: bad command name", topics: ["script", "error"] });
  await configureFlight({ enabled: true }, ctx);
  await sampleFlight("lab");
  const record = (await getFlight(ctx)).recorder;
  expect(record.samples[0].gaps).toEqual([]);
  expect(record.events[0].source).toBe("router-log");
  expect(JSON.stringify(record)).not.toContain("bad command");
});
test.each(['{"error":"bad command"}', "failure: bad command name", " ".repeat(512001)])(
  "rejects malformed or oversized log input %#",
  async (log) => {
    state.log = log;
    await configureFlight({ enabled: true }, ctx);
    await sampleFlight("lab");
    expect((await getFlight(ctx)).recorder.samples[0].gaps.join()).toContain(
      "Router log collection unavailable",
    );
  },
);
