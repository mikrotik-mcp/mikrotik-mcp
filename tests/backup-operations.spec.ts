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

test.each(["file", "directory"])("creates one new %s with a verified path", async (type) => {
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run("create_router_file", { name: "flash/reports", type })).toContain("verified");
  expect(command.mock.calls[1]?.[0]).toBe(`/file add name=flash/reports type=${type}`);
  expect(command.mock.calls[0]?.[0]).toBe(command.mock.calls[2]?.[0]);
});
test("rejects traversal and refuses to replace an existing file", async () => {
  for (const name of ["../f", "/absolute", "flash/../x", "a;b"])
    await expect(run("create_router_file", { name, type: "file" })).rejects.toThrow();
  command.mockResolvedValueOnce("1");
  expect(await run("create_router_file", { name: "a.txt", type: "file" })).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(1);
});
