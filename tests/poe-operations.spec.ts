import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { moduleCatalog } from "../src/tools";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "test", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
beforeEach(() => command.mockReset());

test("PoE targets a single named output and keeps cycling separate from configuration", async () => {
  const input = { port: "ether2", confirm_port: "ether2" };
  for (const extra of [
    {},
    { priority: 0, cycle_seconds: 5 },
    { confirm_port: "ether3", mode: "off" },
  ])
    expect(await run("manage_poe_port", { ...input, ...extra })).toMatch(/^Error/);
  for (const extra of [{ mode: "forced-on" }, { port: "ether2,ether3" }, { cycle_seconds: 61 }])
    await expect(run("manage_poe_port", { ...input, ...extra })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("");
  expect(await run("manage_poe_port", { ...input, mode: "auto-on", priority: 0 })).toContain(
    "accepted",
  );
  expect(await run("manage_poe_port", { ...input, cycle_seconds: 5 })).toContain("accepted");
  expect(command.mock.calls[1]?.[0]).toBe(
    "/interface ethernet poe set [find where name=ether2] poe-out=auto-on poe-priority=0",
  );
  expect(command.mock.calls[3]?.[0]).toBe(
    "/interface ethernet poe power-cycle [find where name=ether2] duration=5s",
  );
});

const target = { port: "ether2", confirm_port: "ether2" };
test.each([
  [{ cycle_seconds: 0 }, "0s"],
  [{ duration: "1m" }, "1m"],
  [{ duration: "00:00:59.5" }, "00:00:59.5"],
  [{ duration: "500ms" }, "500ms"],
] as const)("PoE cycle preserves %j", async (options, duration) => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
  await run("manage_poe_port", { ...target, ...options });
  expect(command.mock.calls[1]?.[0]).toBe(
    `/interface ethernet poe power-cycle [find where name=ether2] duration=${duration}`,
  );
});

test.each(["192.0.2.3", "2001:db8::1", "02:00:00:00:00:01"])(
  "PoE watchdog targets %s",
  async (address) => {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
    await run("manage_poe_port", {
      ...target,
      power_cycle_ping_address: address,
      power_cycle_ping_timeout: "1h",
      power_cycle_ping_enabled: true,
      power_cycle_interval: "1d",
    });
    expect(command.mock.calls[1]?.[0]).toContain(
      `power-cycle-ping-address=${
        address
      } power-cycle-ping-timeout=1h power-cycle-ping-enabled=yes power-cycle-interval=1d`,
    );
  },
);

test("PoE preserves disabled watchdog, disabled interval and confirmed voltage", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
  await run("manage_poe_port", {
    port: "AP west",
    confirm_port: "AP west",
    voltage: "low",
    confirm_voltage: "low",
    power_cycle_ping_enabled: false,
    power_cycle_ping_timeout: "0s",
    power_cycle_interval: "none",
  });
  expect(command.mock.calls[1]?.[0]).toBe(
    '/interface ethernet poe set [find where name="AP west"] poe-voltage=low power-cycle-ping-timeout=0s power-cycle-ping-enabled=no power-cycle-interval=none',
  );
});

test("invalid PoE durations, addresses and confirmations stop before port lookup", async () => {
  for (const options of [
    { duration: "60.1s" },
    { duration: "00:01:00.1" },
    { duration: "60001ms" },
    { duration: "1m;" },
    { power_cycle_ping_timeout: "1h1s" },
    { power_cycle_ping_timeout: "01:00:00.1" },
    { power_cycle_interval: "0s" },
    { power_cycle_ping_address: "invalid" },
    { port: "ether2\n" },
  ])
    await expect(run("manage_poe_port", { ...target, ...options })).rejects.toThrow();
  for (const options of [
    { cycle_seconds: 0, duration: "1m" },
    { duration: "1s", power_cycle_ping_enabled: false },
    { duration: "1s", power_cycle_interval: "none" },
    { power_cycle_ping_enabled: true },
    { voltage: "high" },
    { voltage: "auto", confirm_voltage: "low" },
    { confirm_voltage: "high", priority: 1 },
  ])
    expect(await run("manage_poe_port", { ...target, ...options })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});
