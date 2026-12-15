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
test("live CPU is a baseline and an unset cap has no free capacity estimate", () => {
  const active = { name: "a", router: "edge", mbps: 10, observedCpu: 85, active: true };
  const report = budget.run({
    limitMbps: null,
    slots: 2,
    cpuLimit: 90,
    jobs: [active, { ...active, active: false, cpu: 10 }],
  });
  expect(report.rows[0].slice(4)).toEqual(["Running", null, 85]);
  expect(report.rows[1][4]).toBe("CPU cap");
});
