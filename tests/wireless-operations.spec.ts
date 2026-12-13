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

test("reads regulatory data for radio zero and quotes the country", async () => {
  command.mockResolvedValueOnce("ranges: 2402-2482");
  expect(await run("get_wifi_radio_reg_info", { radio: 0, country: "United Kingdom" })).toContain(
    "ranges",
  );
  expect(command.mock.calls[0]?.[0]).toBe(
    '/interface wifi radio reg-info number=0 country="United Kingdom"',
  );
  await expect(
    run("get_wifi_radio_reg_info", { radio: "[find]", country: "test" }),
  ).rejects.toThrow();
  command.mockResolvedValueOnce("failure: no matching radio");
  expect(await run("get_wifi_radio_reg_info", { radio: "*A", country: "test" })).toMatch(/^Error/);
});

test("legacy wireless information is a bounded info lookup, including zero antenna gain", async () => {
  const name = "get_legacy_wireless_info";
  for (const input of [
    { topic: "country-info" },
    { topic: "hw-info" },
    { topic: "country-list", band: "bad" },
  ])
    expect(await run(name, input)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValue("supported");
  for (const [topic, options, tail] of [
    ["country-list", {}, ""],
    ["country-info", { country: "Canada" }, " country=Canada"],
    ["hw-info", { interface: "wlan1" }, " interface=wlan1"],
    ...["allowed-channels", "scan-list", "default-scan-list"].map(
      (topic) => [topic, { antenna_gain: 0 }, " antenna-gain=0"] as const,
    ),
  ] as const) {
    expect(await run(name, { topic, ...options })).toBe("supported");
    expect(command.mock.calls.at(-1)?.[0]).toBe(`/interface wireless info ${topic}${tail}`);
  }
});

test("alignment audio sends only the bounded test value", async () => {
  const name = "test_wireless_alignment_audio";
  await expect(run(name, { test_value: 4 })).rejects.toThrow();
  await expect(run(name, { test_value: 123, confirm_audible_test: true })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("").mockResolvedValueOnce("bad command name test-audio");
  const input = { test_value: 2, confirm_audible_test: true };
  expect(await run(name, input)).toContain("onsite");
  expect(command.mock.calls[0]?.[0]).toBe("/interface wireless align test-audio test-value=2");
  expect(await run(name, input)).toMatch(/^Error/);
});

test("legacy radio sampling fails closed on unknown settings and exposes only counters", async () => {
  const name = "measure_legacy_radio_counters",
    input = { id: "*A", confirm_test_radio: "*A" };
  expect(await run(name, { ...input, id: "*B" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("bad command name");
  expect(await run(name, input)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(2);
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("true")
    .mockResolvedValueOnce("processed-packets: 42\r\naddress: private\nmetadata");
  expect(await run(name, input)).toBe("processed-packets: 42");
  expect(command.mock.calls[3]?.[0]).toContain("get streaming-enabled");
  expect(command.mock.calls[4]?.[0]).toContain(
    "proplist=processed-packets,memory-over-limit-packets once",
  );
});
