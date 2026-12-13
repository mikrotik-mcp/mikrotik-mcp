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

test.each(["ipv4", "ipv6"])("resets only the selected %s table", async (family) => {
  for (const table of ["filter", "mangle", "nat", "raw"]) {
    command.mockResolvedValueOnce("");
    await run("reset_firewall_rule_counters", { family, table, all: true });
    expect(command.mock.calls.at(-1)?.[0]).toBe(
      `${family === "ipv6" ? "/ipv6" : "/ip"} firewall ${table} reset-counters-all`,
    );
  }
});
test("reset requires an unambiguous scope and a stable ID", async () => {
  const base = { family: "ipv4", table: "filter" };
  for (const extra of [{}, { all: true, rule_id: "*A" }])
    expect(await run("reset_firewall_rule_counters", { ...base, ...extra })).toContain("Error:");
  await expect(run("reset_firewall_rule_counters", { ...base, rule_id: "0" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("failure: no permission");
  expect(await run("reset_firewall_rule_counters", { ...base, rule_id: "*A" })).toContain("Error:");
  expect(command.mock.calls.at(-1)?.[0]).toBe("/ip firewall filter reset-counters numbers=*A");
});

test("filter rule port fields match whole values and keep complete detail records", async () => {
  command.mockResolvedValueOnce(
    "Flags: X - disabled\n 0 chain=forward protocol=tcp dst-port=4430\n 1 chain=forward protocol=tcp dst-port=443\n    new-routing-mark=isp2 in-interface=ether3\n 2 chain=forward protocol=tcp",
  );
  const text = await run("list_filter_rules", { dst_port_filter: "443", protocol_filter: "tcp" });
  expect(command.mock.calls[0]?.[0]).toContain("print detail");
  expect(text).toContain("new-routing-mark=isp2");
  expect(text).not.toContain("4430");
  expect(text).not.toContain("2 chain");
});
test("filter listing preserves RouterOS errors as failures", async () => {
  command.mockResolvedValueOnce("failure: no permissions");
  expect(await run("list_filter_rules", { src_port_filter: "22" })).toContain("Error:");
});
