import { expect, test } from "vite-plus/test";
import { inspectPath, tracePoints } from "../../ui/observability/pages/network-lab/tunnel-detail";

const base = { name: "shared", protocol: "interface", intervalSeconds: 1 };

test("compares Mbps before conversion and distinguishes growth from a drop", () => {
  const paths = [
    { ...base, rxMbps: [800, 700] },
    {
      ...base,
      rxMbps: [45.12, 45, 168.64, 168.64],
      txMbps: [8, 8, 4, 4],
      elapsedSeconds: [1, 2, 4, 6],
    },
  ];
  const receive = inspectPath({ paths }, 1, false);
  expect(receive.change).toBe(273.76);
  expect(receive.rates.sustainedMBps).toBe(21.08);
  expect(receive.detail.dropSeconds).toBeNull();
  const send = inspectPath({ paths }, 1, true);
  expect(send.change).toBe(-50);
  expect(send.detail.dropSeconds).toBe(4);
  expect(send.rates.sustainedMBps).toBe(0.5);
});

test("handles a missing transmit series and a zero baseline without inventing a change", () => {
  const view = inspectPath({ paths: [{ ...base, rxMbps: [0, null, 0, 20] }] }, 0, true);
  expect(view.canSend).toBe(false);
  expect(view.upload).toBe(false);
  expect(view.change).toBeNull();
  expect(view.rates.samples).toBe(3);
  expect(view.detail.delay).toBeNull();
});

test("plots elapsed time, preserving gaps, isolated points and zero readings", () => {
  const chart = tracePoints([1, 2, 4, 5], [0, null, 2, 4]);
  expect(chart.points).toEqual([
    { x: 0, y: 100 },
    { x: 25, y: null },
    { x: 75, y: 54 },
    { x: 100, y: 8 },
  ]);
  expect(chart.lines.map((line) => line.d)).toEqual(["M0,100", "M75,54 L100,8"]);
  expect(tracePoints([1], [0]).points).toEqual([{ x: 50, y: 100 }]);
  expect(tracePoints([1, 2], [null, null]).lines).toEqual([]);
});
