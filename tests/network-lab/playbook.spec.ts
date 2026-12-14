import { expect, test } from "vite-plus/test";
import { playbook } from "../../src/network-lab/playbook";
test("turn call history into gated playbooks", () => {
  const run = playbook.run;
  const r = run(playbook.example);
  expect(r.rows[1][2]).toBe("Next");
  expect(r.rows[2][2]).toBe("Blocked");
  expect(run({ ...playbook.example, ready: false }).rows[0][2]).toBe("Blocked");
});
