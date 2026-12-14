import { expect, test } from "vite-plus/test";
import { impact } from "../../src/network-lab/impact";
test("evaluate change impact and verification gates", () => {
  const run = impact.run;
  const r = run(impact.example);
  expect(r.rows).toHaveLength(5);
  expect(r.note).toContain("rollback");
  expect(() => run({ ...impact.example, changes: ["Missing"] })).toThrow();
});
