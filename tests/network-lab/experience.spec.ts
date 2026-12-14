import { expect, test } from "vite-plus/test";
import { experience } from "../../src/network-lab/experience";
test("score observed service experience", () => {
  const run = experience.run;
  const c = { target: "svc", at: 1, ms: 200, status: "unknown" };
  expect(run({ checks: [c] }).rows[0][1]).toBeNull();
  expect(run({ targetMs: 100, checks: [c, { ...c, status: "pass" }] }).rows[0].slice(1, 3)).toEqual(
    [85, 50],
  );
});
