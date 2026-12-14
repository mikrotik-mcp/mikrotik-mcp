import { expect, test } from "vite-plus/test";
import { claims } from "../../src/network-lab/claims";
test("review memory conflicts and expiring evidence", () => {
  const run = claims.run;
  const r = run(claims.example);
  expect(r.rows.map((x) => x[4])).toEqual([
    "Conflicting",
    "Conflicting",
    "Recheck",
    "User policy",
    "Recheck",
  ]);
  expect(JSON.stringify(r)).not.toContain("offline");
});
