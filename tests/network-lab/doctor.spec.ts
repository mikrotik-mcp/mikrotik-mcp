import { expect, test } from "vite-plus/test";
import { doctor } from "../../src/network-lab/doctor";
test("lint RouterOS script structure and permissions", () => {
  const run = doctor.run;
  expect(run(doctor.example).rows).toHaveLength(3);
  expect(run({ script: ':log info "}"; # [', permissions: [] }).rows).toHaveLength(0);
});
