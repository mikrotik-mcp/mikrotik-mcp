import { expect, test } from "vite-plus/test";
import { vpn } from "../../src/network-lab/vpn";
test("compare VPN client experience", () => {
  const run = vpn.run;
  const c = { user: "a", path: "vpn", at: 12, idle: [], loaded: [90], failures: 0, family: "IPv4" };
  expect(run({ checks: [c] }).rows[0][4]).toBeNull();
  expect(run({ checks: [{ ...c, path: "wifi" }] }).rows).toHaveLength(0);
});
