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

test("monitors exactly one outbound client once and masks secrets", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("status: connected password=hidden");
  const result = await run("monitor_ovpn_client", { name: "vpn1" });
  expect(result).toContain("connected");
  expect(result).not.toContain("hidden");
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    "/interface ovpn-client monitor [find name=vpn1] once",
  );
});
test("does not monitor an ambiguous or missing interface", async () => {
  command.mockResolvedValueOnce("0");
  expect(await run("monitor_ovpn_client", { name: "vpn1" })).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(1);
});
