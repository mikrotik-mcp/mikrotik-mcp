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

test("AS path testing performs one bounded query", async () => {
  const request = { operation: "test", regexp: "^64512", path: [64512, 64513] };
  command.mockResolvedValueOnce("true");
  expect(await run("review_routing_filter", { request })).toBe("true");
  expect(command.mock.calls[0]?.[0]).toContain("as-path=64512,64513");
  expect(command).toHaveBeenCalledTimes(1);
});
test("wizard refuses existing chains and verifies the new row", async () => {
  const request = {
    operation: "wizard",
    chain: "mcp-review-lab",
    confirm_unused_chain: "mcp-review-lab",
    action: "reject",
    prefix: "2001:db8::/32",
  };
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await run("review_routing_filter", { request })).toMatch(/^Error/);
  expect(await run("review_routing_filter", { request })).toContain("One rule");
  expect(command.mock.calls[2]?.[0]).toBe(
    "/routing filter filter-wizard chain=mcp-review-lab afi=ipv6 dst=2001:db8::/32 action=reject",
  );
});
