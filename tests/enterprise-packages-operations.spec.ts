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
test("CALEA inspection uses firewall and bridge state fields and detects unavailable packages", async () => {
  command.mockResolvedValueOnce("bytes=0").mockResolvedValueOnce("");
  expect(await run("list_calea_rules")).toContain("bytes=0");
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual(
    ["/ip firewall calea", "/interface bridge calea"].map(
      (menu) =>
        `${menu} print detail proplist=chain,action,disabled,invalid,bytes,packets without-paging`,
    ),
  );
  command.mockResolvedValueOnce("bad command name calea");
  expect(await run("list_calea_rules")).toMatch(/^Error/);
});
