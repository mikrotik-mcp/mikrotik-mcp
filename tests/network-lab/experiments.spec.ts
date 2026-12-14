import { expect, test } from "vite-plus/test";
import { experiments } from "../../src/network-lab/experiments";
test("run balanced bandwidth experiments with job checks", () => {
  const run = experiments.run;
  const r = run(experiments.example);
  expect(r.rows[1][5]).toBe("Consistent gain");
  expect(run({ ...experiments.example, metric: "Latency" }).rows[1][5]).toBe("Consistent loss");
});
