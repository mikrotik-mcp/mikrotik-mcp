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

test("quick diagnostics bound duration, row count and scope", async () => {
  const input = { interface: "lab", confirm: true };
  for (const extra of [
    { seconds: 0 },
    { seconds: 11 },
    { rows: 51 },
    { interface: "all" },
    { interface: "a,b" },
  ])
    await expect(run("quick_sniffer", { ...input, ...extra })).rejects.toThrow();
  expect(await run("quick_sniffer", { ...input, confirm: false })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("lab tcp 102");
  expect(await run("quick_sniffer", input)).toContain("tcp");
  expect(command.mock.calls[1]?.[0]).toBe(
    "/tool sniffer quick interface=lab duration=3s rows=20 proplist=interface,time,dir,protocol,size without-paging",
  );
  expect(command).toHaveBeenCalledTimes(2);
});
