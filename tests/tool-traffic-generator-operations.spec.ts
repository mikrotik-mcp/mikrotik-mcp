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

test("one-frame self-test requires an isolated bench and fixes the port, duration and size", async () => {
  const tool = "test_local_generator_fixture",
    input = { exclusive_lab: true, confirm_fixture: "mcp-lab mcp-bench lab-selftest" };
  await expect(run(tool, { ...input, exclusive_lab: false })).rejects.toThrow();
  await expect(run(tool, { ...input, confirm_fixture: "other" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  responses("1", "1");
  expect(await run(tool, input)).toMatch(/^Error/);
  expect(command.mock.calls.some(([s]) => s.includes(" quick "))).toBe(false);
  responses(...isolated, "error: lab check failed");
  expect(await run(tool, input)).toMatch(/^Error/);
  responses(...isolated, "unexpected private text");
  expect(await run(tool, input)).toMatch(/^Error/);
  responses(...isolated, "Columns: TX-PACKET, RX-PACKET\nTX-PACKET RX-PACKET\n1 0");
  expect(await run(tool, { ...input, pps: 500, port: "ether1" })).toContain("TX 1, RX 0");
  const cmd = command.mock.calls.at(-1)![0];
  expect(cmd).toContain("port=mcp-bench and comment=approved-offline-fixture and header-stack=mac");
  expect(cmd).toContain("raw-packet-template find where name=lab-selftest]]=1");
  expect(cmd).toContain(
    "name=lab-selftest and dynamic=yes and header-length=14 and port=mcp-bench and comment=approved-offline-fixture]]=1",
  );
  expect(cmd).toContain("bridge=mcp-lab or interface=mcp-lab]]=0");
  expect(cmd).toContain("/ip address find where interface=mcp-lab]]=0");
  expect(cmd).toContain("stream find]]=0");
  expect(cmd).toContain(
    "quick port=mcp-bench tx-template=lab-selftest packet-size=64 packet-count=1 pps=1 duration=1s proplist=tx-packet,rx-packet without-paging",
  );
  expect(cmd).not.toContain("ether1");
});

test("structured self-test projects only local counters within the fixed one-frame limits", async () => {
  const input = {
    exclusive_lab: true,
    confirm_fixture: "mcp-lab mcp-bench lab-selftest",
    as_value: true,
  };
  const sample = () => run("test_local_generator_fixture", input);
  const row = { "tx-packet": 1, "rx-packet": 0, ".id": "private" };
  for (const payload of [row, [row]]) {
    responses(...isolated, JSON.stringify(payload));
    expect(await sample()).toBe('{"tx-packet":1,"rx-packet":0}');
  }
  const cmd = command.mock.calls.at(-1)![0];
  expect(cmd).toContain(
    "packet-count=1 pps=1 duration=1s proplist=tx-packet,rx-packet without-paging as-value]",
  );
  expect(cmd).not.toContain("print count-only");
  for (const bad of [{ ...row, "tx-packet": 2 }, [row, row], { "rx-packet": 0 }, null, "private"]) {
    responses(...isolated, JSON.stringify(bad));
    expect(await sample()).toContain("No verified self-test counters");
  }
  responses(...isolated, "failure: not allowed by device-mode");
  expect(await sample()).toContain("device mode");
  responses(...isolated);
  command.mockRejectedValueOnce(new Error("failure: not allowed by device-mode"));
  expect(await sample()).toContain("device mode");
  expect(command.mock.calls.filter(([line]) => line.includes(" quick "))).toHaveLength(9);
});
