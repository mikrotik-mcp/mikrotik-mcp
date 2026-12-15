import { inspectScripts } from "../../src/network-lab/live/scripts";
import { expect, test } from "vite-plus/test";
import { doctor } from "../../src/network-lab/doctor";
test("lint RouterOS script structure and permissions", () => {
  const run = doctor.run;
  expect(run(doctor.example).rows).toHaveLength(3);
  expect(run({ script: ':log info "}"; # [', permissions: [] }).rows).toHaveLength(0);
});
test("live script reports never contain source literals or identifiers", () => {
  const inspections = inspectScripts([
    {
      name: "nightly",
      source: ':log info "private_literal"\n:put $private_identifier',
      policy: "read",
    },
  ]);
  const r = doctor.run({ inspections });
  expect(r.rows[0][2]).toBe(1);
  expect(JSON.stringify({ r, inspections })).not.toContain("private_");
});
test("only string policy names contribute to script permissions", () => {
  const r = inspectScripts([
    { name: "task", source: "/interface enable link", policy: { write: true } },
  ]);
  expect(r[0].issues[0]).toContain("Policy");
});
