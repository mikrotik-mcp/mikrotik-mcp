import { expect, test } from "vite-plus/test";
import { matrix } from "../../src/network-lab/matrix";
test("map directional connectivity with evidence expiry", () => {
  const run = matrix.run;
  const d = {
    asOf: 70000,
    nodes: ["a", "b"],
    edges: [{ from: "a", to: "b", at: 1, state: "pass" }],
  };
  expect(run(d).chart?.series[1].values[0]).toBeNull();
  expect(run({ ...d, maxAgeMinutes: 1 }).rows[0][2]).toBe("Stale");
});
