import { expect, test } from "vite-plus/test";
import { dependencies } from "../../src/network-lab/dependencies";
test("trace config dependencies and reverse impact", () => {
  const run = dependencies.run;
  const n = { name: "a", kind: "interface", requires: ["a", "b"] };
  expect(run({ nodes: [n] }).rows[0].slice(4)).toEqual(["b", "Yes"]);
  expect(() => run({ nodes: [n, n] })).toThrow();
});
