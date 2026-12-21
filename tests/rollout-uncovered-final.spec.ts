import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { MikrotikConfigSchema } from "../src/config";
import type { ToolContext } from "../src/core/context";
import { getConfig, setConfig } from "../src/core/runtime";
import { rolloutTools } from "../src/tools/rollout";

const sim = vi.hoisted(() => ({
  run: vi.fn(),
  drop: vi.fn(),
  put: vi.fn((v) => v),
  get: vi.fn(),
  list: vi.fn(),
  log: vi.fn(),
}));
const probe = vi.hoisted(() => vi.fn());
const contract = vi.hoisted(() => vi.fn());
vi.mock("../src/rollout/runner", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  probeReachability: probe,
  createDeviceExecutor: () => ({}),
  runRollout: sim.run,
}));
vi.mock("../src/service-contracts/run", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  runServiceContract: contract,
}));
const original = getConfig();
const ctx: ToolContext = { device: "home", info: vi.fn(), error: vi.fn() };
const run = (name: string, args: Record<string, unknown>) => {
  const tool = rolloutTools.find((entry) => entry.name === name);
  if (!tool) throw new Error(name);
  return tool.handler(args as never, ctx);
};
beforeEach(() => {
  probe.mockReset().mockResolvedValue({ home: true, edge: true });
  contract.mockReset().mockResolvedValue({ status: "pass" });
  setConfig(
    MikrotikConfigSchema.parse({
      devices: { home: { host: "192.0.2.1", port: 22 }, edge: { host: "192.0.2.2", port: 22 } },
      defaultDevice: "home",
    }),
  );
});
afterEach(() => setConfig(original));

test("confirmed rollout rejects a contract owner outside the target set", async () => {
  await expect(
    run("start_rollout", {
      targets: ["home"],
      commands: ["/system identity print"],
      confirm: true,
      service_contracts: [{ id: "00000000-0000-4000-8000-000000000001", device: "edge" }],
    }),
  ).rejects.toThrow("among the rollout targets");
  expect(probe).not.toHaveBeenCalled();
});

test("confirmed rollout refuses contract gates with continue strategy", async () => {
  await expect(
    run("start_rollout", {
      targets: ["home"],
      commands: ["/system identity print"],
      confirm: true,
      strategy: { onFailure: "continue" },
      service_contracts: [{ id: "00000000-0000-4000-8000-000000000001", device: "home" }],
    }),
  ).rejects.toThrow("onFailure=continue");
  expect(probe).not.toHaveBeenCalled();
});
vi.mock("../src/rollout/session", () => ({
  dropRollout: sim.drop,
  putRollout: sim.put,
  getRollout: sim.get,
  listRollouts: sim.list,
  logRolloutEvent: sim.log,
  persistRollout: vi.fn(),
  newRolloutId: () => "wave",
}));
vi.mock("../src/observability/rollout-hub", () => ({ publishRollout: vi.fn() }));
const input = { targets: ["home", "edge"], commands: ["/system identity print"], confirm: true };
const checks = [{ device: "home", id: "00000000-0000-4000-8000-000000000001" }];
test("a failed contract or unreachable owner prevents execution", async () => {
  contract.mockResolvedValueOnce({ status: "fail" });
  await expect(run("start_rollout", { ...input, service_contracts: checks })).rejects.toThrow(
    "failed preflight",
  );
  probe.mockResolvedValueOnce({ home: false, edge: true });
  await expect(run("start_rollout", { ...input, service_contracts: checks })).rejects.toThrow(
    "unreachable",
  );
  expect(sim.run).not.toHaveBeenCalled();
  expect(await run("start_rollout", { ...input, targets: { tags: ["none"] } })).toContain(
    "No devices",
  );
  expect(await run("start_rollout", { ...input, commands: [] })).toContain("No commands");
});
test.each([
  ["completed", "COMPLETED —"],
  ["completed-with-failures", "COMPLETED WITH FAILURES"],
  ["halted", "HALTED —"],
  ["reverted", "HALTED and REVERTED"],
  ["needs-attention", "NEEDS ATTENTION"],
  ["aborted", "ABORTED"],
])("reports %s and records gate results", async (outcome, expected) => {
  sim.log.mockClear();
  probe.mockResolvedValueOnce({ home: true, edge: false });
  sim.run.mockImplementationOnce(async ({ state, onEvent }) => {
    onEvent({ state, action: { kind: "apply", device: "home" } });
    state.gates.push({ wave: 0, ok: true, failures: [] });
    onEvent({ state, action: { kind: "gate" } });
    if (outcome !== "completed") {
      state.gates.push({ wave: 1, ok: false, failures: [{ device: "home", reason: "offline" }] });
      onEvent({ state, action: { kind: "gate" } });
    }
    return { state, outcome };
  });
  const result = await run("start_rollout", {
    ...input,
    service_contracts: checks,
    label: "patch",
  });
  expect(result).toContain(expected);
  expect(result).toContain("edge was");
  expect(result).toContain("Wave 1: PASS");
  if (outcome !== "completed") expect(result).toContain("FAIL — home: offline");
  expect(sim.drop).toHaveBeenCalledWith("wave");
  expect(sim.log).toHaveBeenCalledWith(expect.objectContaining({ kind: "gate", ok: true }));
});
test("live rollout status and abort recovery instructions use the current wave", async () => {
  sim.run.mockImplementation(async ({ state }) => ({ state }));
  await run("start_rollout", input);
  const live = sim.put.mock.results.at(-1)!.value;
  sim.list.mockReturnValue([live, { ...live, label: "patch" }]);
  sim.get.mockReturnValueOnce(null).mockReturnValue(live);
  expect(await run("rollout_status", {})).toContain("patch");
  expect(await run("abort_rollout", { rollout_id: "other" })).toContain("Active: wave");
  const args = { rollout_id: "wave" };
  expect(await run("rollout_status", args)).toContain("wave 1/");
  for (const outcome of ["needs-attention", "aborted"]) {
    sim.run.mockImplementationOnce(async ({ state }) => ({ state, outcome }));
    expect(await run("abort_rollout", args)).toContain(
      outcome === "aborted" ? "restored" : "NEEDS ATTENTION",
    );
  }
});
