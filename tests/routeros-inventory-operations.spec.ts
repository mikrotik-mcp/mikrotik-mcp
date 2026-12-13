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

test.each(["default", "caps-mode-script", "custom-script", "script"])(
  "default configuration %s never returns source",
  async (view) => {
    const meta = { length: 50, bridge: true, firewall: false, wifi: true, dhcp: false };
    command
      .mockResolvedValueOnce(JSON.stringify({ ...meta, source: "private" }))
      .mockResolvedValueOnce("private");
    expect(JSON.parse((await run("inspect_default_configuration", { view })) as string)).toEqual({
      view,
      ...meta,
    });
    expect(command.mock.calls[0]?.[0]).toContain(
      `[/system default-configuration${view === "default" ? "" : ` ${view}`} print as-value]`,
    );
    expect(command.mock.calls[0]?.[0]).not.toContain(":put $body");
    expect(await run("inspect_default_configuration", { view })).toMatch(/^Error/);
  },
);
