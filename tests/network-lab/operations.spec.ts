import { expect, test } from "vite-plus/test";
import { operations } from "../../src/network-lab/operations";
test("track active MCP work and overlaps", () => {
  const run = operations.run;
  const r = run(operations.example);
  expect(r.rows[0][6]).toBe("apply_plan");
  expect(r.rows[1][6]).toBeNull();
  expect(run({ calls: [] }).rows).toHaveLength(0);
});
