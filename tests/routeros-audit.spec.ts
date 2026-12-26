import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { moduleCatalog } from "../src/tools";
import type { ToolContext } from "../src/core/context";

const command = vi.hoisted(() => vi.fn<(text: string) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
vi.mock("../src/core/capability-cache", () => ({
  getCapabilities: async () => ({ version: { major: 7, minor: 25, patch: 3 } }),
}));
const ctx: ToolContext = { device: "offline", info: vi.fn(), error: vi.fn() };
const tools = new Map(moduleCatalog.flatMap((m) => m.tools).map((tool) => [tool.name, tool]));
const parse = (name: string, data: Record<string, unknown>) =>
  z.object(tools.get(name)!.inputSchema ?? {}).parse(data);
const run = (name: string, data: Record<string, unknown>) =>
  tools.get(name)!.handler(parse(name, data), ctx);
const issued = () => command.mock.calls.map(([text]) => text).join("\n");
beforeEach(() => {
  command.mockReset().mockResolvedValue("1");
});

test("create_wireless_interface builds the requested command", async () => {
  await run("create_wireless_interface", {
    name: "guest",
    master_interface: "wifi1",
    ssid: "Guest",
    mode: "ap",
    security_profile: "guest-sec",
    frequency: "5180",
    hide_ssid: true,
  });
  expect(issued()).toContain("master-interface=wifi1");
  expect(issued()).toContain("configuration.ssid=Guest");
  expect(issued()).toContain("configuration.mode=ap");
  expect(issued()).toContain("security=guest-sec");
  expect(issued()).toContain("channel.frequency=5180");
  expect(issued()).toContain("configuration.hide-ssid=yes");
});
