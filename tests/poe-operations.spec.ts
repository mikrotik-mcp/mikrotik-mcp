import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { cliToolForQuery } from "../src/core/tool-search";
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

const configure = "configure_poe_settings";
const menu = "/interface/ethernet/poe/settings";
const print = "/interface ethernet poe settings print";
const previous = "  jack-max-power: 96W\r\n  2pin-max-power: 150W\r\n  poe-out-limit-power: 240W";
const props = { "jack-max-power": 90, "2pin-max-power": 120 };

async function preview(properties: Record<string, number | boolean>, raw = previous) {
  command.mockResolvedValueOnce(raw);
  const out = await run(configure, { properties });
  if (typeof out !== "string") throw new TypeError("Missing PoE preview");
  return JSON.parse(out);
}

test("global PoE supports every supply with separate limits and read-only outputs", async () => {
  expect(cliToolForQuery(`${menu}/set poe-in-max-power=144`)).toBe(configure);
  expect(cliToolForQuery(`${menu}/print`)).toBe("read_routeros_settings");
  const sources = [
    "psu",
    "psu1",
    "psu2",
    "jack",
    "jack1",
    "jack2",
    "2pin",
    "2pin1",
    "2pin2",
    "poe-in",
  ];
  for (const s of sources) {
    const field = `${s}-max-power`,
      limit = `${s}-poe-out-max-power`;
    const current = { [field]: 96, [limit]: 66 };
    command.mockResolvedValueOnce(JSON.stringify(current));
    const result = await run("read_routeros_settings", { menu, fields: [field, limit] });
    expect(result).toBe(JSON.stringify({ menu, values: current }));
    const data = await preview({ [field]: 80 }, `${field}: 96W`);
    expect(data.current).toEqual({ [field]: 96 });
    await expect(run(configure, { properties: { [limit]: 80 } })).rejects.toThrow();
  }
  command.mockResolvedValueOnce("value=120W");
  expect(
    await run("read_routeros_settings", { menu, value_name: "2pin-poe-out-max-power" }),
  ).toContain("120W");
  expect(command.mock.calls.at(-1)?.[0]).toContain("get value-name=2pin-poe-out-max-power");
});

test("global PoE rechecks the preview then verifies the exact requested watts", async () => {
  const data = await preview(props);
  expect(data).toMatchObject({
    device: "test",
    current: { "jack-max-power": 96, "2pin-max-power": 150 },
    proposed: props,
  });
  expect(command).toHaveBeenCalledOnce();
  const confirm_target = data.confirm_target;
  for (const [properties, raw] of [
    [props, previous.replace("96", "97")],
    [{ "jack-max-power": 75 }, previous],
  ] as const) {
    command.mockResolvedValueOnce(raw);
    expect(await run(configure, { properties, confirm_target })).toContain("changed");
  }
  expect(command.mock.calls.every(([c]) => c === print)).toBe(true);
  command
    .mockResolvedValueOnce(previous)
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("jack-max-power: 90W\n2pin-max-power: 120");
  expect(await run(configure, { properties: props, confirm_target })).toBe(
    JSON.stringify({ device: "test", verified: props }),
  );
  expect(command.mock.calls.slice(-3).map(([c]) => c)).toEqual([
    print,
    "/interface ethernet poe settings set jack-max-power=90 2pin-max-power=120",
    print,
  ]);
});

test("long cable changes require a separate warning and acknowledgement", async () => {
  const flag = "ether1-poe-in-long-cable";
  const properties = { [flag]: true };
  const data = await preview(properties, `${flag}: no`);
  expect(data.warning).toContain("short-circuit");
  const args = { properties, confirm_target: data.confirm_target };
  command.mockResolvedValueOnce(`${flag}: no`);
  expect(await run(configure, args)).toContain("acknowledgement");
  expect(command.mock.calls.every(([c]) => c === print)).toBe(true);
  command
    .mockResolvedValueOnce(`${flag}: no`)
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(`${flag}: yes`);
  expect(await run(configure, { ...args, acknowledge_reduced_protection: true })).toContain(
    "verified",
  );
  expect(command.mock.calls.at(-2)?.[0]).toBe(
    "/interface ethernet poe settings set ether1-poe-in-long-cable=yes",
  );
  const reset = await preview({ [flag]: false }, `${flag}: yes`);
  command
    .mockResolvedValueOnce(`${flag}: yes`)
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(`${flag}: no`);
  expect(
    await run(configure, { properties: { [flag]: false }, confirm_target: reset.confirm_target }),
  ).toContain("verified");
  expect(command.mock.calls.at(-2)?.[0]).toContain(`${flag}=no`);
});

test("PoE never writes unsupported, malformed, empty or unchanged settings", async () => {
  for (const properties of [
    { "psu-max-power": 0 },
    { "jack-max-power": 1.5 },
    { "2pin-max-power": "120W" },
    { "poe-out-limit-power": 1 },
    { "ether1-poe-in-long-cable": "no" },
  ])
    await expect(run(configure, { properties })).rejects.toThrow();
  expect(await run(configure, { properties: {} })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  for (const raw of [
    "bad command name settings",
    "jack-max-power: 96W",
    previous.replace("150W", "?"),
  ]) {
    command.mockResolvedValueOnce(raw);
    expect(await run(configure, { properties: props })).toContain("Cannot verify");
  }
  command.mockResolvedValueOnce(previous);
  expect(await run(configure, { properties: { "2pin-max-power": 150 } })).toContain("No change");
  expect(command.mock.calls.every(([c]) => c === print)).toBe(true);
});

test.each(["lost", "rejected", "mismatch"])(
  "PoE handles %s without repeating the write",
  async (failure) => {
    const { confirm_target } = await preview(props);
    command.mockResolvedValueOnce(previous);
    if (failure === "lost") command.mockRejectedValueOnce(new Error("lost"));
    else if (failure === "rejected") command.mockResolvedValueOnce("failure: invalid setting");
    else command.mockResolvedValueOnce("").mockResolvedValueOnce(previous);
    expect(await run(configure, { properties: props, confirm_target })).toContain("Error:");
    expect(command.mock.calls.filter(([c]) => c.includes(" set "))).toHaveLength(1);
  },
);
