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

test("mangle rule port fields match whole values and keep complete detail records", async () => {
  command.mockResolvedValueOnce(
    "Flags: X - disabled\n 0 chain=forward protocol=tcp dst-port=4430\n 1 chain=forward protocol=tcp dst-port=443\n    new-routing-mark=isp2 in-interface=ether3\n 2 chain=forward protocol=tcp",
  );
  const text = await run("list_mangle_rules", {
    dst_port_filter: "443",
    protocol_filter: "tcp",
    new_routing_mark_filter: "isp2",
    in_interface_filter: "ether3",
  });
  expect(command.mock.calls[0]?.[0]).toContain("print detail");
  expect(text).toContain("new-routing-mark=isp2");
  expect(text).not.toContain("4430");
  expect(text).not.toContain("2 chain");
});
test("mangle listing preserves RouterOS errors as failures", async () => {
  command.mockResolvedValueOnce("failure: no permissions");
  expect(await run("list_mangle_rules", { src_port_filter: "22" })).toContain("Error:");
});
