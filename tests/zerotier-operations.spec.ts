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

test("ZeroTier binds authorization to one network and node, then checks the result", async () => {
  const input = {
    network: "abcdef0123456789",
    address: "0123456789",
    authorized: false,
    confirm_target: "revoke abcdef0123456789 0123456789",
  };
  expect(await run("manage_zerotier_member", { ...input, authorized: true })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("2")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await run("manage_zerotier_member", input)).toMatch(/^Error/);
  expect(await run("manage_zerotier_member", input)).toContain("verified");
  expect(command.mock.calls[2]?.[0]).toBe(
    "/zerotier controller member set [find where network=[/zerotier controller find where network=abcdef0123456789] and zt-address=0123456789] authorized=no",
  );
  expect(command.mock.calls[3]?.[0]).toContain("and authorized=no");
});
