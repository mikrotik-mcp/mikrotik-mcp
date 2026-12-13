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

function responses(...values: string[]) {
  for (const value of values) command.mockResolvedValueOnce(value);
}
const isolated = ["1", "0", "0", "1", "0"];
test.each(["standard", "raw"])(
  "bench copies only approved %s templates without reading bytes",
  async (kind) => {
    const tool = "copy_lab_traffic_template";
    const input = {
      kind,
      source_id: "*A",
      name: "lab-check",
      exclusive_lab: true,
      confirm_copy: `${kind} *A lab-check`,
    };
    expect(await run(tool, { ...input, confirm_copy: "other" })).toMatch(/^Error/);
    await expect(run(tool, { ...input, name: "unsafe;quit" })).rejects.toThrow();
    expect(command).not.toHaveBeenCalled();
    responses("1", "1");
    expect(await run(tool, input)).toMatch(/^Error/);
    responses(...isolated, "0");
    expect(await run(tool, input)).toMatch(/^Error/);
    responses(...isolated, "1", "1");
    expect(await run(tool, input)).toMatch(/^Error/);
    expect(command.mock.calls.some(([s]) => s.includes(" add "))).toBe(false);
    responses(...isolated, "1", "0", "", "1");
    expect(await run(tool, { ...input, header: "ignored" })).toContain("Verified");
    const menu = kind === "raw" ? "raw-packet-template" : "packet-template";
    expect(command.mock.calls.at(-2)?.[0]).toBe(
      `/tool traffic-generator ${menu} add copy-from=*A name=lab-check port=mcp-bench comment=offline-copy`,
    );
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      "name=lab-check and port=mcp-bench and comment=offline-copy",
    );
    expect(
      command.mock.calls.every(
        ([s]) => !s.includes(" start") && !s.includes(" quick") && !s.includes("header="),
      ),
    ).toBe(true);
    responses(...isolated, "1", "0", "", "0");
    expect(await run(tool, input)).toMatch(/^Error/);
  },
);
