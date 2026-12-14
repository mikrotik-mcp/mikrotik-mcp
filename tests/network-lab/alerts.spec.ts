import { expect, test } from "vite-plus/test";
import { alerts } from "../../src/network-lab/alerts";
test("group correlated alerts into incidents", () => {
  const run = alerts.run;
  const a = { rule: "cpu", target: "test", severity: "warning", at: 0 };
  expect(
    run({ alerts: [a, { ...a, at: 1, severity: "critical" }, { ...a, at: 300000 }] }).rows[1].slice(
      2,
      5,
    ),
  ).toEqual(["critical", 2, 1]);
});
