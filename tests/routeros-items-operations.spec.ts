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

test("diagnostics bind the selector and sampling options to the action", async () => {
  const cases = {
    "/disk/monitor-traffic": ["numbers", "once"],
    "/disk/smart-info": ["numbers", "duration=2s"],
    "/file/sync/monitor": ["numbers", "once"],
    "/interface/bonding/monitor-slaves": ["bond", "once"],
    "/caps-man/radio/hw-info": ["number", ""],
    "/caps-man/interface/hw-info": ["interface", ""],
    "/caps-man/interface/possible-channels": ["interface", ""],
    "/interface/lte/show-capabilities": ["number", ""],
    "/interface/ppp-client/info": ["number", "once proplist=manufacturer,model,revision"],
    "/interface/lte/cell-monitor": ["number", "duration=3s proplist=band,rsrp,rsrq,rssi"],
    "/interface/wireless/align/monitor": [
      "interface",
      "duration=3s proplist=avg-rxq,last-rx,last-tx,rxq,txq",
    ],
  } as const;
  for (const [action, [arg, options]] of Object.entries(cases)) {
    command.mockClear();
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("x".repeat(9000));
    expect(await run("diagnose_routeros_item", { action, id: "*A" })).toHaveLength(8192);
    expect(command.mock.calls[1]?.[0]).toBe(
      `/${action.slice(1).replaceAll("/", " ")} ${arg}=*A ${options}`.trim(),
    );
  }
});
test("diagnostics refuse missing rows and malformed or mutating actions", async () => {
  const action = "/disk/smart-info";
  await expect(
    run("diagnose_routeros_item", { action: "/disk/repair", id: "*A" }),
  ).rejects.toThrow();
  await expect(run("diagnose_routeros_item", { action, id: "0,1" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("failure: no permissions");
  expect(await run("diagnose_routeros_item", { action, id: "*A" })).toMatch(/^Error/);
  expect(await run("diagnose_routeros_item", { action, id: "*A" })).toMatch(/^Error/);
});
