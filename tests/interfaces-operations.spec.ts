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

test("interface exact match, detail and IDs are opt in", async () => {
  command.mockResolvedValue("0 ether1");
  await run("list_interfaces");
  expect(command.mock.calls[0]?.[0]).toBe("/interface print");
  await run("list_interfaces", { exact_name: "ether1", detail: true, show_ids: true });
  expect(command.mock.calls[1]?.[0]).toBe('/interface print detail show-ids where name="ether1"');
  expect(await run("list_interfaces", { exact_name: "ether1", name_filter: "ether" })).toContain(
    "Error:",
  );
  expect(command).toHaveBeenCalledTimes(2);
});

test("resets just one confirmed stable interface ID", async () => {
  await expect(run("reset_interface_counters", { id: "all", confirm: true })).rejects.toThrow();
  expect(await run("reset_interface_counters", { id: "*A", confirm: false })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("1").mockResolvedValueOnce("");
  expect(await run("reset_interface_counters", { id: "*A", confirm: true })).toContain("Error:");
  expect(await run("reset_interface_counters", { id: "*A", confirm: true })).toContain("accepted");
  expect(command.mock.calls[2]?.[0]).toBe("/interface reset-counters numbers=*A");
});

test.each([true, false])(
  "update_interface verifies disabled=%s after a rename",
  async (disabled) => {
    const args = { name: "wan1", new_name: "lan1", disabled, confirm: true };
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1");
    expect(await run("update_interface", args)).toContain("accepted");
    const value = disabled ? "yes" : "no";
    expect(command.mock.calls[2]?.[0]).toBe(
      `/interface set [find name=wan1] name=lan1 disabled=${value}`,
    );
    expect(command.mock.calls[3]?.[0]).toBe(
      `/interface print count-only where name=lan1 and disabled=${value}`,
    );
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
    expect(await run("update_interface", { name: "wan1", disabled, confirm: true })).toContain(
      "unconfirmed",
    );
  },
);

test("update_interface changes only supplied fields for one confirmed name", async () => {
  const input = { name: "wan1", confirm: true };
  expect(await run("update_interface", input)).toContain("Error:");
  expect(await run("update_interface", { ...input, unset: ["name"] })).toContain("Error:");
  expect(await run("update_interface", { ...input, confirm: false, comment: "x" })).toContain(
    "Error:",
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
  expect(await run("update_interface", { ...input, mtu: 1400 })).toContain("accepted");
  expect(command.mock.calls[1]?.[0]).toBe("/interface set [find name=wan1] mtu=1400");
});
test("update_interface fails closed if the source cannot be identified", async () => {
  command.mockResolvedValueOnce("0");
  expect(
    await run("update_interface", { name: "missing", confirm: true, comment: "test" }),
  ).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(1);
});
test("interface renames reject existing target names", async () => {
  command.mockResolvedValue("1");
  expect(
    await run("update_interface", { name: "wan1", new_name: "lan1", confirm: true }),
  ).toContain("unavailable");
  expect(command).toHaveBeenCalledTimes(2);
});
