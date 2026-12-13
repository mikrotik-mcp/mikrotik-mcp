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

test("reads only job metadata, quoting both filters", async () => {
  command.mockResolvedValueOnce(".id=*10;script=daily check;owner=admin");
  expect(await run("list_script_jobs", { script: "daily check", owner: "admin" })).toContain("*10");
  expect(command.mock.calls[0]?.[0]).toContain(
    '/system script job print as-value proplist=script,owner,started,policy where script="daily check" and owner=admin',
  );
  expect(command.mock.calls[0]?.[0]).not.toContain("source");
});
test("distinguishes empty job lists from router errors", async () => {
  command.mockResolvedValueOnce("").mockResolvedValueOnce("failure: no permission");
  expect(await run("list_script_jobs")).toContain("No running");
  expect(await run("list_script_jobs")).toContain("Error:");
});
