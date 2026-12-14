import { expect, test } from "vite-plus/test";
import { adaptive } from "../../src/network-lab/adaptive";
test("increase recorder resolution around incidents", () => {
  const run = adaptive.run;
  const rows = run(adaptive.example).rows;
  expect(rows[19][2]).toBe(30);
  expect(rows[22][2]).toBe(120);
  expect(rows[25][1]).toBe("Management loss");
});
