import { expect, test } from "vite-plus/test";
import { experiments } from "../../src/network-lab/experiments";
test("run balanced bandwidth experiments with job checks", () => {
  const run = experiments.run;
  const r = run(experiments.example);
  expect(r.rows[1][5]).toBe("Consistent gain");
  expect(run({ ...experiments.example, metric: "Latency" }).rows[1][5]).toBe("Consistent loss");
});
test("unpaired measurements never imply gain or a scheduled execution order", () => {
  const r = experiments.run({ ...experiments.example, metric: "History" });
  expect(r.rows.every((row) => row[4] === null && row[5] === "Unpaired")).toBe(true);
  expect(r.details).toMatchObject({ order: [] });
});
