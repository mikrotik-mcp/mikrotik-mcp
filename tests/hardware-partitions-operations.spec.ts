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

test.each([
  [
    { action: "save-config-to", partition: "part1" },
    "save-config-to part1",
    "/partitions save-config-to part1",
  ],
  [
    { action: "restore-config-from", partition: "part1" },
    "restore-config-from part1",
    "/partitions restore-config-from part1",
  ],
  [
    { action: "reset-configuration", id: "*B" },
    "reset-configuration *B",
    "/interface w60g reset-configuration *B",
  ],
  [{ action: "flush" }, "flush all-unicast", "/interface ethernet switch unicast-fdb flush"],
] as const)(
  "board operation %j requires reviewed recovery and performs no fallback",
  async (input, confirm_target, expected) => {
    expect(await run("maintain_routerboard_state", { ...input, confirm_target })).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    if (input.action !== "flush") command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
    command.mockResolvedValueOnce("");
    expect(await run("maintain_routerboard_state", input)).toContain("Preview");
    expect(
      await run("maintain_routerboard_state", {
        ...input,
        confirm_target,
        recovery_verified: true,
      }),
    ).toContain("submitted");
    expect(command.mock.calls.at(-1)?.[0]).toBe(expected);
  },
);
test("partition names cannot supply CLI selectors", async () => {
  await expect(
    run("maintain_routerboard_state", { action: "save-config-to", partition: "[find]" }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
