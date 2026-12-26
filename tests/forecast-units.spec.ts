import { expect, test, vi } from "vite-plus/test";
import { bandwidthForecastTools } from "../src/tools/bandwidth-forecast";
import type { ToolContext } from "../src/core/context";
const command = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const forecast = () =>
  bandwidthForecastTools[0]!.handler(
    { interface: "ether1", capacity_mbps: 100, monthly_growth_pct: 10 } as never,
    { info: vi.fn() } as unknown as ToolContext,
  );
test("keeps units in CHR interface samples and rejects partial reads", async () => {
  command.mockResolvedValueOnce("rx-bits-per-second: 12.5Mbps\r\ntx-bits-per-second: 800kbps");
  expect(await forecast()).toContain("12.5 Mbit/s");
  command.mockResolvedValueOnce("rx-bits-per-second: 123000");
  expect(await forecast()).toContain("Could not read throughput");
});
