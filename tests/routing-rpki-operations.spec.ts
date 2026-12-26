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

test("prefix lookup separates exact queries from origin checks", async () => {
  const input = { prefix: "192.0.2.0/24", group: "edge", exact: true };
  await expect(run("query_rpki_prefix", { ...input, prefix: "192.0.2.1" })).rejects.toThrow();
  expect(await run("query_rpki_prefix", { ...input, origin_as: 64512 })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("no match").mockResolvedValueOnce("invalid");
  expect(await run("query_rpki_prefix", input)).toBe("no match");
  expect(
    await run("query_rpki_prefix", { prefix: "2001:db8::/32", group: "edge", origin_as: 64512 }),
  ).toBe("invalid");
  expect(command.mock.calls[0]?.[0]).toBe(
    "/routing rpki rpki-query group=edge prefix=192.0.2.0/24 exact",
  );
  expect(command.mock.calls[1]?.[0]).toBe(
    "/routing rpki rpki-check group=edge prefix=2001:db8::/32 origin-as=64512",
  );
});

test("an RTR transport can sync before the group is ready", async () => {
  command.mockResolvedValueOnce("rpki group not ready");
  expect(await run("query_rpki_prefix", { group: "lab", prefix: "192.0.2.0/24" })).toMatch(
    /^Error:/,
  );
});
