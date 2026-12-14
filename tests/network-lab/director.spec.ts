import { expect, test } from "vite-plus/test";
import { director } from "../../src/network-lab/director";
test("rank service exits and add opt-in latency switching", () => {
  const run = director.run;
  expect(run(director.example).rows[0][0]).toBe("North");
  expect(run({ ...director.example, workload: "Download" }).rows[0][0]).toBe("East");
  expect(run({ ...director.example, asOf: 1 }).rows).toHaveLength(0);
});
