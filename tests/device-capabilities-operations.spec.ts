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

test("inspects commands as comma-separated paths, without executing the operation", async () => {
  command.mockResolvedValueOnce("type=child name=address node-type=arg");
  expect(
    await run("inspect_routeros_command", { path: "/ip firewall/address-list add" }),
  ).toContain("node-type=arg");
  expect(command.mock.calls[0]?.[0]).toBe(
    "/console inspect request=child path=ip,firewall,address-list,add without-paging",
  );
});
test("rejects script syntax and assignment in inspection inputs", async () => {
  for (const path of ["/ip; /quit", "/ip/../user", "/ip firewall print where name=x"]) {
    const result = await run("inspect_routeros_command", { path }).catch(() => "Error:");
    expect(result).toContain("Error:");
  }
  expect(command).not.toHaveBeenCalled();
});
