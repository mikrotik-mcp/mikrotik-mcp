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

test("structured RPKI responses distinguish no ROA, unknown origin and an unready group", async () => {
  const input = { group: "local", prefix: "192.0.2.0/24", as_value: true };
  const check = { ...input, origin_as: 64496 };
  for (const result of ["valid", "invalid", "unknown"]) {
    command.mockResolvedValueOnce(JSON.stringify({ result, ignored: true }));
    expect(await run("query_rpki_prefix", check)).toBe(JSON.stringify({ result }));
  }
  expect(command.mock.calls[0]?.[0]).toContain("origin-as=64496 as-value]");
  for (const results of ["", "192.0.2.0/24 max: 24 as: 64496\n", "a".repeat(8200)]) {
    command.mockResolvedValueOnce(JSON.stringify({ results }));
    expect(await run("query_rpki_prefix", { ...input, exact: true })).toBe(
      JSON.stringify({
        results: results.slice(0, 8192),
        truncated: results.length > 8192 || undefined,
      }),
    );
  }
  expect(command.mock.calls.at(-1)?.[0]).toContain("prefix=192.0.2.0/24 exact as-value]");
  for (const bad of ['{"result":"rpki group not ready"}', '{"result":"bad"}', "null", "valid"]) {
    command.mockResolvedValueOnce(bad);
    expect(await run("query_rpki_prefix", check)).toMatch(/^Error:/);
  }
  command.mockResolvedValueOnce('{"results":"rpki group not ready"}');
  expect(await run("query_rpki_prefix", input)).toMatch(/^Error:/);
});

test("an RTR transport can sync before the group is ready", async () => {
  command.mockResolvedValueOnce("rpki group not ready");
  expect(await run("query_rpki_prefix", { group: "lab", prefix: "192.0.2.0/24" })).toMatch(
    /^Error:/,
  );
});
