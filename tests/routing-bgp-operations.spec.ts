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
  ["clear", "flag", "stopped"],
  ["refresh", "afi", "ip"],
  ["resend", "afi", "ipv6"],
  ["dump-saved-advertisements", "save_to", "rib.pcap"],
] as const)("BGP %s binds the session and argument", async (action, key, value) => {
  const input = { id: "*A", action, [key]: value };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  if (key === "save_to") command.mockResolvedValueOnce("0");
  command.mockResolvedValueOnce("");
  expect(await run("manage_bgp_session", input)).toContain("Preview");
  expect(command).toHaveBeenCalledTimes(1);
  expect(
    await run("manage_bgp_session", { ...input, confirm_target: `${action} *A ${value}` }),
  ).toContain("accepted");
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    `/routing bgp session ${action} numbers=*A ${key === "afi" ? "address-family" : key.replace("_", "-")}=${value}`,
  );
});
test("BGP export refuses conflicting flags and existing files", async () => {
  const input = {
    action: "dump-saved-advertisements",
    id: "*A",
    save_to: "rib.pcap",
    confirm_target: "dump-saved-advertisements *A rib.pcap",
  };
  expect(await run("manage_bgp_session", { ...input, afi: "ip" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await run("manage_bgp_session", input)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(2);
});
