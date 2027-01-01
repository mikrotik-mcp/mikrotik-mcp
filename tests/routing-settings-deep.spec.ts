import { beforeEach, expect, test, vi } from "vite-plus/test";
import type { ToolContext } from "../src/core/context";
import { routingSettingsTools } from "../src/tools/routing-settings";

const command = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
vi.mock("../src/core/capability-cache", () => ({
  getCapabilities: async () => ({ version: null }),
}));
const ctx: ToolContext = { device: "fixture", info: vi.fn(), error: vi.fn() };
const run = (name: string, args: Record<string, unknown> = {}) =>
  routingSettingsTools.find((t) => t.name === name)!.handler(args as never, ctx);
beforeEach(() => {
  command.mockReset();
  command.mockResolvedValue("");
});

test("read distinguishes unsupported, empty and populated settings", async () => {
  command
    .mockResolvedValueOnce("bad command name settings")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("ipv4-multipath-hash-policy: l4");
  expect(await run("get_routing_settings")).toContain("not available");
  expect(await run("get_routing_settings")).toBe("No routing settings reported.");
  expect(await run("get_routing_settings")).toContain("ipv4-multipath-hash-policy: l4");
  expect(command).toHaveBeenCalledTimes(3);
});

test("no-op update avoids I/O and full update retains false", async () => {
  expect(await run("update_routing_settings")).toBe("No updates specified.");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("ipv4-multipath-hash-policy: l3")
    .mockResolvedValueOnce("multipath-hash-policy: l3")
    .mockResolvedValueOnce("ipv4-vrf-as-interface: yes")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("ipv4-multipath-hash-policy: l4")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("multipath-hash-policy: l3-inner")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("ipv4-vrf-as-interface: no");
  expect(
    await run("update_routing_settings", {
      ipv4_multipath_hash_policy: "l4",
      ipv6_multipath_hash_policy: "l3-inner",
      ipv4_vrf_as_interface: false,
    }),
  ).toContain("updated");
  expect(command.mock.calls.map(([text]) => text).filter((t) => t.includes(" set "))).toEqual([
    "/ip settings set ipv4-multipath-hash-policy=l4",
    "/ipv6 settings set multipath-hash-policy=l3-inner",
    "/routing settings set ipv4-vrf-as-interface=no",
  ]);
});

test("unsupported second menu prevents a partial write", async () => {
  command
    .mockResolvedValueOnce("ipv4-multipath-hash-policy: l3")
    .mockResolvedValueOnce("single-process: no");
  expect(
    await run("update_routing_settings", {
      ipv4_multipath_hash_policy: "l4",
      ipv4_vrf_as_interface: false,
    }),
  ).toContain("No changes");
  expect(command.mock.calls.every(([text]) => text.endsWith(" print"))).toBe(true);
});

test("unsupported and generic write errors stop before verification", async () => {
  command
    .mockResolvedValueOnce("bad command name settings")
    .mockResolvedValueOnce("failure: denied");
  expect(await run("update_routing_settings", { ipv4_vrf_as_interface: true })).toContain(
    "not available",
  );
  expect(await run("update_routing_settings", { ipv4_vrf_as_interface: true })).toContain(
    "Failed to update routing settings",
  );
  expect(command).toHaveBeenCalledTimes(2);
});

test("Gateway checks enforce whole milliseconds and the native count range before any write", async () => {
  const update = (args: Record<string, unknown>) => run("update_routing_settings", args);
  for (const arg of [
    { check_gateway_ping_timeout: "1001ms" },
    { check_gateway_ping_timeout: "1.5ms" },
    { check_gateway_ping_interval: "99ms" },
    { check_gateway_ping_interval: "601s" },
    { check_gateway_ping_count: 65536 },
  ]) {
    expect(await update({ ...arg, ipv4_multipath_hash_policy: "l3" })).toContain("Invalid");
  }
  expect(command).not.toHaveBeenCalled();
  for (const [interval, timeout, count] of [
    ["100ms", "1s", 0],
    ["10m", "1ms", 65535],
  ]) {
    command.mockClear().mockResolvedValueOnce("").mockResolvedValueOnce("true");
    expect(
      await update({
        check_gateway_ping_interval: interval,
        check_gateway_ping_timeout: timeout,
        check_gateway_ping_count: count,
      }),
    ).toContain("verified");
    expect(command.mock.calls[0][0]).toContain(`check-gateway-ping-count=${count}`);
    expect(command.mock.calls[1][0]).toContain(":totime");
  }
});

test("Routing chain changes require an enabled rule and clearing checks saved values", async () => {
  command.mockResolvedValueOnce("0");
  expect(await run("update_routing_settings", { connected_in_chain: "dead" })).toContain(
    "enabled rule",
  );
  expect(command).toHaveBeenCalledOnce();
  expect(command.mock.calls[0][0]).toContain('([:tostr $chain]="dead") and !disabled');
  command.mockClear().mockResolvedValueOnce("").mockResolvedValueOnce("false");
  expect(
    await run("update_routing_settings", { unset: ["connected_in_chain", "dynamic-in-chain"] }),
  ).toContain("unconfirmed");
  expect(command.mock.calls[0][0]).toBe(
    '/routing settings set connected-in-chain="" dynamic-in-chain=""',
  );
});
