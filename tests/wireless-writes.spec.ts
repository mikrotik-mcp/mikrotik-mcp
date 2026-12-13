import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { wirelessTools } from "../src/tools/wireless";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "wifi", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = wirelessTools.find((entry) => entry.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
beforeEach(() => command.mockReset());

test.each([true, false])(
  "assigns an existing profile and verifies it, modern=%s",
  async (modern) => {
    if (!modern)
      command
        .mockResolvedValueOnce("bad command name wifi")
        .mockResolvedValueOnce("bad command name wifiwave2");
    command.mockResolvedValue("1");
    const result = await run("set_wireless_security_profile", {
      interface_name: "wifi1",
      security_profile: "guest wifi",
    });
    expect(result).toContain("verified");
    const path = modern ? "/interface wifi" : "/interface wireless";
    const field = modern ? "security" : "security-profile";
    expect(command.mock.calls.at(-2)?.[0]).toBe(
      `${path} set [find name=wifi1] ${field}="guest wifi"`,
    );
    expect(command.mock.calls.at(-1)?.[0]).toContain(`and ${field}="guest wifi"`);
  },
);
test("assignment fails closed on a missing profile or failed readback", async () => {
  const input = { interface_name: "wifi1", security_profile: "guest" };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await run("set_wireless_security_profile", input)).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(2);
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0");
  expect(await run("set_wireless_security_profile", input)).toContain("not confirmed");
});
