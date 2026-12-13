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

test.each(["enable", "disable", "uninstall", "unschedule"])(
  "package %s only affects one selected package without a reboot",
  async (action) => {
    const input = { name: "wifi-qcom", action, confirm_target: `${action} wifi-qcom` };
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("name=wifi-qcom");
    expect(await run("schedule_routeros_package", input)).toContain("No reboot");
    expect(command.mock.calls[1]?.[0]).toBe(`/system package ${action} [find name=wifi-qcom]`);
    expect(command.mock.calls).toHaveLength(3);
  },
);
test("rejects unconfirmed or ambiguous package changes", async () => {
  const input = { name: "extra", action: "enable", confirm_target: "enable extra" };
  expect(await run("schedule_routeros_package", { ...input, action: "uninstall" })).toMatch(
    /^Error/,
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("2");
  expect(await run("schedule_routeros_package", input)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(1);
});

test("package application requires reboot acknowledgement and the complete pending set", async () => {
  const apply = "apply_routeros_package_changes";
  const input = { packages: ["extra", "wifi-qcom"], confirm_reboot: true };
  await expect(run(apply, { ...input, confirm_reboot: false })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("extra");
  expect(await run(apply, input)).toContain("differs");
  expect(command).toHaveBeenCalledTimes(1);
  command.mockResolvedValueOnce("wifi-qcom\r\nextra\r\n").mockResolvedValueOnce("");
  expect(await run(apply, input)).toContain("requested");
  expect(command.mock.calls[2]?.[0]).toBe("/system package apply-changes");
});

test("direct package handler requires confirmation even without registry parsing", async () => {
  const tool = moduleCatalog
    .flatMap((m) => m.tools)
    .find((t) => t.name === "apply_routeros_package_changes")!;
  expect(await tool.handler({ packages: ["extra"] } as never, ctx)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
});
