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
