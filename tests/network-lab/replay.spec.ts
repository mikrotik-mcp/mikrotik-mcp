import { expect, test } from "vite-plus/test";
import { replay } from "../../src/network-lab/replay";
test("replay link states and traffic", () => {
  const run = replay.run;
  const r = run(replay.example);
  expect(JSON.stringify(r)).not.toContain("uplink");
  expect(r.chart?.series[0].values[0]).toBeNull();
  expect(r.chart?.series[0].values[1]).toBe(0.03);
});
