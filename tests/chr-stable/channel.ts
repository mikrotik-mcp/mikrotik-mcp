import assert from "node:assert/strict";
import { closeDevice } from "../../src/core/connection-pool";
import { call, poll, q, setup } from "./lab";
import { Cmd } from "../../src/core/routeros";
for (const [name, sidecar] of [
  ["upgrade.mikrotik.com", "releases"],
  ["download.mikrotik.com", "packages"],
] as const) {
  const ip = (await globalThis.Bun.dns.lookup(sidecar, { family: 4 }))[0]!.address;
  await setup(new Cmd("/ip dns static add").set("name", name).set("address", ip).build());
}
const settings = await q("/system package update print");
assert.match(settings, /mode:\s*https\b/);
assert.match(settings, /check-certificate:\s*yes\b/);
assert.match(settings, /channel:\s*stable\b/);
await call("check_for_updates", {}, /latest-version:\s*7\.25\.3\b/);
await call("firmware_check", {}, /7\.25\.3/);
await call("firmware_stage", {}, /FIRMWARE STAGED/);
assert.match(
  await q("/system package update print"),
  /latest-version:\s*7\.25\.3\b[\s\S]*status:\s*Downloaded/i,
);
await call("firmware_upgrade", { confirm: true, capture_health: false }, /UPGRADE INITIATED/);
closeDevice("chr");
await poll(() => q(":put [/system resource get version]"), /^7\.25\.3\b/, 300);
process.exit(0);
