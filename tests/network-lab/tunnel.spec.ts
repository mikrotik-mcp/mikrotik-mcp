// @vitest-environment happy-dom
import { test, expect } from "vite-plus/test";
import { parseBandwidthResult } from "../../src/bandwidth/model";
import { tunnel } from "../../src/network-lab/tunnel";
import { linkTraffic } from "../../ui/observability/pages/network-lab/traffic";
import type { Frame } from "../../ui/observability/pages/network-lab/evidence";
test("keeps measured frames and excludes failed runs", () => {
  const raw =
    "status: running\nduration: 1s\nrx-current: 8Mbps\nstatus: done testing\nduration: 2s\nrx-current: 0bps\nrx-total-average: 4Mbps";
  expect(parseBandwidthResult(raw, "receive").samples?.map((x) => x.rxBps)).toEqual([8e6, 0]);
  expect(
    parseBandwidthResult(raw.replace("done testing", "failed"), "receive").samples,
  ).toBeUndefined();
});
test("decay, gaps and true zeros", () => {
  const path = { name: "a", connections: 1, intervalSeconds: 2, protocol: "tcp" };
  const r = tunnel.run({
    paths: [
      [80, 80, 40, 40],
      [null, 0],
      [1, 1, 0, 0],
    ].map((rxMbps) => ({ ...path, rxMbps })),
  });
  expect(r.rows[0].slice(1, 5)).toEqual([80, 5, 50, 6]);
  expect(r.rows[1][2]).toBeNull();
  expect(r.rows[2][2]).toBe(0);
});
test("dense reports preserve both ends and leave unobserved windows empty", () => {
  const raw = `${Array.from({ length: 500 }, (_, i) =>
    i >= 100 && i < 150
      ? ""
      : `status: running\nduration: ${(i + 1) * 20}ms\nrx-current: ${i < 100 ? 90 : 0}Mbps\n`,
  ).join("")}status: done testing\nrx-total-average: 18Mbps`;
  const result = parseBandwidthResult(raw, "receive", {
    durationSeconds: 10,
    reportIntervalSeconds: 0.02,
  });
  expect(result.samples!.length).toBeLessThanOrEqual(240);
  expect(result.samples![0].rxBps).toBe(90e6);
  expect(result.samples!.at(-1)?.rxBps).toBe(0);
  expect(result.samples!.every((p) => p.txBps === null && (p.seconds < 2.1 || p.seconds > 3))).toBe(
    true,
  );
});
test("passive traffic uses actual timestamps, skips resets and distinguishes idle links", () => {
  const input = linkTraffic(
    [0, 2, 5, 6, 9].map(
      (t, i) =>
        ({
          at: t * 1000,
          interfaces: [
            { name: "edge", type: "wg", running: true, rx: [100, 2000100, 2000100, 0, 3000000][i] },
          ],
        }) as Frame,
    ),
  );
  expect(tunnel.run(input).chart?.series[0].values).toEqual([8, 0, null, 8]);
});
