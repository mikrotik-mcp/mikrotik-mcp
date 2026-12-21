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

test("doctor distinguishes missing source from clean code and flags risky syntax separately", () => {
  const inspections = inspectScripts([{ name: "none" }, { name: "clean", source: ":put 1" }]);
  expect(doctor.run({ inspections }).rows.map((row) => row[2])).toEqual([null, 0]);
  const result = doctor.run({
    script: ':put "a\\"b"\n:while (true) do={ :execute "x" }\n/ping 192.0.2.1\n}\n:put "oops',
    permissions: [],
  });
  for (const issue of ["Dynamic", "Loop", "Policy", "Syntax"])
    expect(result.rows.some((r) => r.includes(issue))).toBe(true);
  expect(
    doctor.run({ script: ":while (true) do={ :delay 1s; /ping 192.0.2.1 }", permissions: ["test"] })
      .rows,
  ).toHaveLength(0);
});
