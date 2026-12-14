import { expect, test } from "vite-plus/test";
import { budget } from "../../src/network-lab/budget";
test("enforce bandwidth reservations and plan job capacity", () => {
  const run = budget.run;
  expect(run(budget.example).rows.map((r) => r[4])).toEqual([
    "Admit",
    "Admit",
    "CPU cap",
    "Traffic cap",
  ]);
  expect(run({ ...budget.example, slots: 1 }).rows[1][4]).toBe("Slots full");
});
