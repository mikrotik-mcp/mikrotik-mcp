import assert from "node:assert/strict";
import { closeDevice } from "../../src/core/connection-pool";
import { call, poll, q, rejected, setup } from "./lab";

await setup("/system identity set name=before-test", "/system identity set name=after-test");
const review = await call("apply_routeros_history_step", { action: "undo" }, /preview: true/);
const approval = review.match(/approval: "?([a-f0-9]{64})/)?.[1];
assert(approval);
await call(
  "apply_routeros_history_step",
  { action: "undo", approval },
  /One history step requested/,
);
assert.equal(await q(":put [/system identity get name]"), "before-test");
const count = () => q("/certificate scep-server otp print count-only");
const before = Number(await count());
await call(
  "manage_local_certificate_access",
  { request: { action: "scep-otp", minutes: 5 }, confirm_action: "scep-otp" },
  /^Challenge generated\. Use the local SCEP OTP table for secure distribution\.$/,
);
assert.equal(Number(await count()), before + 1);

// The guest has no uplink. An unknown channel result must block installation.
await rejected("firmware_stage", {}, /No verified update result/);
await rejected("firmware_upgrade", { confirm: true }, /No verified update result/);

await setup("/system package disable [find name=iot]");
assert.match(await q("/system package print terse where name=iot"), /scheduled=.*disable/);
await call(
  "apply_routeros_package_changes",
  { packages: ["iot"], confirm_reboot: true },
  /Package application and reboot requested/,
);
closeDevice("chr");
await poll(
  () => q("/system package print terse where name=iot"),
  /X .*name=iot.*scheduled= size=/,
  240,
);

// This must run last. Confirm recovery after wiping the disposable guest.
await setup("/system identity set name=reset-marker");
assert.equal(await q(":put [/system identity get name]"), "reset-marker");
await call("reset_configuration", { confirm: true, skip_backup: true }, /Reset command sent/);
closeDevice("chr");
await poll(() => q(":put [/system identity get name]"), /^CHR$/, 240);
process.exit(0);
