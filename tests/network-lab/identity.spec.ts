import { expect, test } from "vite-plus/test";
import { identity } from "../../src/network-lab/identity";
test("compare observed IPv4 and IPv6 exit identity", () => {
  const run = identity.run;
  const rows = run(identity.example).rows;
  expect(rows[0][9]).toContain("Browser differs");
  expect(rows[1][9]).toBe("Aligned");
  expect(() => run({ target: "USA", observations: [] })).toThrow();
});
