import { expect, test } from "vite-plus/test";
import { cost } from "../../src/network-lab/cost";
test("estimate link usage and quota spend", () => {
  const run = cost.run;
  const r = run(cost.example);
  expect(r.rows[0][4]).toBe(12);
  expect(r.rows[1][4]).toBe(16.22);
  expect(
    run({ ...cost.example, accounts: [{ name: "a", rxGB: null, txGB: 1, gaps: 1 }] }).rows[0][3],
  ).toBeNull();
});
