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

test("filters DHCP networks by exact prefix", async () => {
  command.mockResolvedValueOnce("address=192.0.2.0/24");
  expect(await run("list_dhcp_networks", { network: "192.0.2.0/24" })).toContain("192.0.2.0/24");
  expect(command.mock.calls[0]?.[0]).toBe(
    "/ip dhcp-server network print detail show-ids where address=192.0.2.0/24",
  );
});
test("does not mistake a denied DHCP query for an empty list", async () => {
  command.mockResolvedValueOnce("failure: no permission");
  expect(await run("list_dhcp_networks")).toContain("Error:");
});
