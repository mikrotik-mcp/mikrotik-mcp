import assert from "node:assert/strict";
import { closeDevice } from "../../src/core/connection-pool";
import { call, poll, q, upload, version } from "./lab";
assert.equal(await q(":put [/system resource get version]"), "7.25.2");
await call("firmware_repo_list", {}, /routeros-7\.25\.3\.npk/);
await call("firmware_stage_from_repo", { apply: true, version }, /Staged 1 package/);
assert.equal(
  Number(await q(":put [/file get routeros-7.25.3.npk size]")),
  globalThis.Bun.file("/images/firmware/routeros-7.25.3.npk").size,
);
try {
  await q("/system reboot");
} catch {
  /* Require a new SSH session and the new version below. */
}
closeDevice("chr");
await poll(() => q(":put [/system resource get version]"), /^7\.25\.3$/, 300);
await call(
  "firmware_post_upgrade",
  { expected_version: version, commands: [":put 42"] },
  /Ran 1 command/,
);
// This fresh guest has never had a license or trial and is discarded after downgrade.
const system_id = await q(":put [/system license get system-id]");
assert.match(system_id, /^[A-Za-z0-9+/-]{4,64}$/);
assert.equal(await q(":put [/system license get level]"), "free");
await call(
  "manage_chr_license",
  {
    system_id,
    request: { action: "generate-new-id", never_licensed_clone: true },
    confirm_target: `generate-new-id ${system_id}`,
  },
  /Request submitted/,
);
const generated = await q(":put [/system license get system-id]");
assert.match(generated, /^[A-Za-z0-9+/-]{4,64}$/);
assert.notEqual(generated, system_id);
const pkg = "routeros-7.25.2.npk";
await upload(pkg);
await call(
  "request_routeros_installation",
  {
    version: "7.25.2",
    request: {
      action: "downgrade",
      packages: [pkg],
      backup_verified: true,
      physical_recovery: true,
      confirm_reboot: true,
    },
    confirm_target: "downgrade 7.25.2 reboot",
  },
  /Request sent/,
);
closeDevice("chr");
await poll(() => q(":put [/system resource get version]"), /^7\.25\.2$/, 280);
process.exit(0);
