import { expect, test } from "vite-plus/test";
import { decision } from "../../src/network-lab/decision";
test("explain decisions with revision evidence", () => {
  const run = decision.run;
  const r = run(decision.example);
  expect(r.rows[0][3]).toBe("Review");
  expect(r.rows[0][4]).toBe("Test 49");
});
