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
  command
    .mockResolvedValueOnce('[{".id":"*A","bytes":0,"comment":"hidden","sniff-target":"hidden"}]')
    .mockResolvedValueOnce("[]");
  const result = await run("list_calea_rules");
  expect(result).toContain("bytes=0");
  expect(result).toContain("BRIDGE CALEA RULES:\n\n(none)");
  expect(result).not.toContain("hidden");
  for (const [i, menu] of ["/ip firewall calea", "/interface bridge calea"].entries()) {
    const cmd = command.mock.calls[i]![0];
    expect(cmd).toContain(`[${menu} find]`);
    expect(cmd).toContain(`[${menu} get $i]`);
    expect(cmd).toContain('".id";"disabled";"dynamic";"invalid";"bytes";"packets"');
    expect(cmd).not.toMatch(/print|comment|target/);
  }
  command.mockResolvedValueOnce("bad command name calea");
  expect(await run("list_calea_rules")).toMatch(/^Error/);
  command.mockResolvedValueOnce("overflow");
  expect(await run("list_calea_rules")).toContain("read_routeros_table");
});
