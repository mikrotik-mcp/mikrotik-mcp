import { expect, test } from "vite-plus/test";
import { twin } from "../../src/network-lab/twin";
test("simulate dual stack failover and path weights", () => {
  const run = twin.run;
  const data = { ...twin.example, offline: ["North"] };
  expect(run(data).rows[1][5]).toBe(100);
  expect(run(data).rows[4][5]).toBeNull();
  expect(run({ ...data, offline: ["Fiber"] }).rows[0][6]).toBe("No route");
});
