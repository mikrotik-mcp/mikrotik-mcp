import assert from "node:assert/strict";
import { closeDevice } from "../../src/core/connection-pool";
import { call, poll, q, version } from "./lab";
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
process.exit(0);
