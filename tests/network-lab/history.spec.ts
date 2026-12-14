import { expect, test } from "vite-plus/test";
import { history } from "../../src/network-lab/history";
test("compare recorded network states", () => {
  const run = history.run;
  const data = history.example;
  expect(run(data).rows.some((row) => row[2] === "west down")).toBe(true);
  expect(() => run({ ...data, start: 52 })).toThrow();
  expect(run({ ...data, end: 2 }).rows).toHaveLength(0);
});
