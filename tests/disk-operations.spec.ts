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
  ["add-device", { new_slot: "usb1" }, "usb1", "device=usb1"],
  ["remove-device", { member_id: 2 }, "2", "device-id=2"],
  [
    "replace-device",
    { member_id: 2, new_slot: "usb1" },
    "2 usb1",
    "device-to-add=usb1 device-to-remove-id=2",
  ],
  ["balance-start", { data_usage: 25 }, "25", "data-usage=25"],
] as const)(
  "Btrfs %s requires a verified backup and idle filesystem",
  async (action, options, confirmation, expected) => {
    const input = { action, id: "*A", ...options, confirm_target: `${action} *A ${confirmation}` };
    expect(await run("manage_btrfs_filesystem", input)).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("0").mockResolvedValueOnce("1");
    if ("new_slot" in options) command.mockResolvedValueOnce("1");
    command.mockResolvedValueOnce("");
    expect(await run("manage_btrfs_filesystem", { ...input, backup_verified: true })).toMatch(
      /^Error/,
    );
    expect(await run("manage_btrfs_filesystem", { ...input, backup_verified: true })).toContain(
      "accepted",
    );
    expect(command.mock.calls.at(-1)?.[0]).toBe(
      `/disk btrfs filesystem ${action} numbers=*A ${expected}`,
    );
  },
);
