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

test("update_hotspot_user scopes a patch to the confirmed ID without defaults", async () => {
  const input = { id: "*B", confirm: true };
  expect(await run("update_hotspot_user", input)).toMatch(/^Error/);
  expect(await run("update_hotspot_user", { ...input, comment: "x", confirm: false })).toMatch(
    /^Error/,
  );
  expect(await run("update_hotspot_user", { ...input, comment: "x", unset: ["comment"] })).toMatch(
    /^Error/,
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(
    await run("update_hotspot_user", { ...input, profile: "staff", limit_bytes_total: 0 }),
  ).toContain("accepted");
  expect(command.mock.calls[1]?.[0]).toBe(
    "/ip hotspot user set numbers=*B profile=staff limit-bytes-total=0",
  );
  expect(command.mock.calls[0]?.[0]).toBe(command.mock.calls[2]?.[0]);
});
test("update_hotspot_user stops on missing targets and RouterOS rejection", async () => {
  const input = { id: "*B", confirm: true, unset: ["comment"] };
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("failure: no permissions");
  expect(await run("update_hotspot_user", input)).toMatch(/^Error/);
  expect(await run("update_hotspot_user", input)).toContain("rejected");
  expect(command.mock.calls[2]?.[0]).toBe("/ip hotspot user set numbers=*B !comment");
});
