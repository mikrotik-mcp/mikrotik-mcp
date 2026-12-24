import { it, expect } from "vite-plus/test";
import { auditLeases } from "../src/automation/leases";
it("preserves stale reservations, ignores unknown ages and flags competing owners", () => {
  const row = {
    address: "10.0.0.3",
    "last-seen": "27w1d",
    "mac-address": "AA:00:00:00:00:01",
    status: "waiting",
  };
  const audit = auditLeases(
    [row, { ...row, flags: "D" }, { ...row, "last-seen": "never" }, { ...row, status: "bound" }],
    [{ ...row, "mac-address": "BB:00:00:00:00:02" }],
    180,
  );
  expect(audit.stale).toHaveLength(1);
  expect(audit.conflicts).toHaveLength(1);
  expect(audit.occupied).toEqual([row.address]);
});
