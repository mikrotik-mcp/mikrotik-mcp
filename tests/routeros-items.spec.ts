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

test.each([true, false])("verifies exactly one item transition to enabled=%s", async (enabled) => {
  const input = { menu: "/ip/dns/adlist", id: "*AB", enabled, confirm: true };
  for (const value of ["1", "0", "", "1"]) command.mockResolvedValueOnce(value);
  expect(await run("set_routeros_item_enabled", input)).toContain("verified");
  expect(command.mock.calls[2]?.[0]).toBe(
    `/ip dns adlist ${enabled ? "enable" : "disable"} numbers=*AB`,
  );
  expect(command.mock.calls[3]?.[0]).toContain(`and disabled=${enabled ? "no" : "yes"}`);
});
test("item state changes reject unlisted menus and unsafe IDs, and skip repeated writes", async () => {
  const input = { menu: "/interface/list/member", id: "*1", enabled: true, confirm: true };
  for (const bad of [{ menu: "/user" }, { id: "0" }, { id: "*1,*2" }])
    await expect(run("set_routeros_item_enabled", { ...input, ...bad })).rejects.toThrow();
  expect(await run("set_routeros_item_enabled", { ...input, confirm: false })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await run("set_routeros_item_enabled", input)).toContain("already");
  expect(command).toHaveBeenCalledTimes(2);
});
