import { expect, test } from "vite-plus/test";
import { vpn } from "../../src/network-lab/vpn";
test("compare VPN client experience", () => {
  const run = vpn.run;
  const c = { user: "a", path: "vpn", at: 12, idle: [], loaded: [90], failures: 0, family: "IPv4" };
  expect(run({ checks: [c] }).rows[0][4]).toBeNull();
  expect(run({ checks: [{ ...c, path: "wifi" }] }).rows).toHaveLength(0);
});
test("configured peers without a handshake are not passing client checks", () => {
  const r = vpn.run({
    checks: [],
    sessions: [{ kind: "WireGuard", at: 1, ref: "wg1", rxBytes: 0 }],
  });
  expect(r.rows[0][2]).toBe("Peer");
  expect(r.rows[0][10]).toBeNull();
  expect(r.rows[0][13]).toBe(0);
});
