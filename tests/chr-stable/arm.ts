import assert from "node:assert/strict";
import { downloadFileFromDevice } from "../../src/core/connector";
import { Cmd } from "../../src/core/routeros";
import { closeDevice } from "../../src/core/connection-pool";
import { call, poll, q, setup, upload } from "./lab";

assert.equal(await q(":put [/system resource get architecture-name]"), "arm64");
const packages = ["zerotier", "user-manager", "rose-storage"];
for (const pkg of packages) await upload(`${pkg}-7.25.3-arm64.npk`);
try {
  await q("/system reboot");
} catch {
  /* Require all packages to be present below. */
}
closeDevice("chr");
await poll(
  async () => {
    const installed = await q("/system package print terse");
    return packages.every((p) => installed.includes(`name=${p} version=7.25.3`))
      ? "ready"
      : "waiting";
  },
  /^ready$/,
  300,
);

await call("update_zerotier_instance", { name: "zt1", disabled: false, port: 9994 }, /port=9994/);
await call(
  "manage_zerotier_controller",
  { action: "add", name: "localmesh", instance: "zt1", private: true, confirm: true },
  /presence verified/,
);
const network = await poll(
  () => q(":put [/zerotier controller get [find name=localmesh] network]"),
  /^[a-f0-9]{16}$/,
);
assert.match(network, /^[a-f0-9]{16}$/);
await call(
  "add_zerotier_interface",
  { network, name: "ztlab", allow_managed: false },
  /name="ztlab"/,
);
await call("update_zerotier_interface", { name: "ztlab", comment: "tested" }, /tested/);
const address = network.slice(0, 10);
await poll(
  () =>
    q(
      new Cmd("/zerotier controller member print count-only where network=localmesh and")
        .set("zt-address", address)
        .build(),
    ),
  /^1$/,
  150,
);
await call(
  "manage_zerotier_member",
  { network, address, authorized: true, confirm_target: `authorize ${network} ${address}` },
  /verified/,
);
assert.equal(
  await q(
    "/zerotier controller member print count-only where network=localmesh and authorized=yes",
  ),
  "1",
);
await setup("/zerotier add name=peer port=9995 disabled=no");
const identity = await poll(
  () => q(":put [/zerotier get [find name=peer] identity.public]"),
  /^[a-f0-9]{10}:0:[a-f0-9]+$/,
);
await call(
  "manage_zerotier_peer_hint",
  { action: "add", instance: "zt1", identity, addresses: "192.0.2.1/9995", confirm: true },
  /presence verified/,
);
await call("remove_zerotier_interface", { name: "ztlab" }, /removed/);
assert.equal(await q("/zerotier interface print count-only where name=ztlab"), "0");

await setup("/routing rpki add group=local address=10.0.2.2 port=8282 disabled=no");
await poll(() => q("/routing rpki session print detail"), /state=sync/);
await poll(() => q("/routing rpki rpki-query group=local prefix=192.0.2.0/24"), /64496/);
const route = { group: "local", prefix: "192.0.2.0/24" };
await call("query_rpki_prefix", route, /192\.0\.2\.0\/24.*64496/);
await call("query_rpki_prefix", { ...route, origin_as: 64496 }, /^valid$/);
await call("query_rpki_prefix", { ...route, origin_as: 64497 }, /^invalid$/);
await call(
  "query_rpki_prefix",
  { ...route, as_value: true, exact: true },
  /results.*192\.0\.2\.0\/24.*64496/,
);
await call(
  "query_rpki_prefix",
  { ...route, as_value: true, origin_as: 64496 },
  /result.*\bvalid\b/,
);
await call("profile_cpu", { duration: 3, as_value: true, without_paging: true }, /usage/);

const username = "testacct";
await setup(
  new Cmd("/user-manager user add")
    .set("name", username)
    .set("password", crypto.randomUUID())
    .build(),
);
const expiry = (hours: number) => new Date(Date.now() + 3600000 * hours).toISOString();
const accepted = /Telemt (confirmed|accepted)/;
await call("issue_mtproxy_user", { username, expiresAt: expiry(1) }, accepted);
await call("list_mtproxy_users", {}, /testacct,true/);
// The session-control API must accept the request without revoking the account.
await call(
  "disconnect_proxy_user",
  { protocol: "mtproxy", username },
  /confirmed the targeted disconnect/,
);
await call("list_mtproxy_users", {}, /testacct,true/);
await call("rotate_mtproxy_user_secret", { username }, accepted);
const expiresAt = expiry(2);
await call("update_mtproxy_user_expiry", { username, expiresAt }, accepted);
assert((await call("list_mtproxy_users", {}, /testacct,true/)).includes(expiresAt.slice(0, 19)));
await call("revoke_mtproxy_user", { username }, accepted);
await call("list_mtproxy_users", {}, /users: \[\]/);

const disk = await q("/disk print terse where slot=pcie1");
assert.match(disk, /type=hardware slot=pcie1 .*fs=- size=536 870 912 /);
await q("/disk format pcie1 file-system=btrfs");
await poll(() => q("/disk print where slot=pcie1"), /BM .*btrfs/);
const id = await q(":put [/disk btrfs filesystem find]");
assert.match(id, /^\*[A-F0-9]+$/i);
// The additional blank disk has no user data. Preserve and verify the scratch input off-device.
await setup(
  "/file add name=from.scratch contents=abcdefgh",
  "/file add name=to.scratch contents=12345678",
);
assert.equal((await downloadFileFromDevice("chr", "from.scratch")).toString(), "abcdefgh");
await call(
  "manage_btrfs_filesystem",
  {
    action: "balance-start",
    id,
    data_usage: 5,
    backup_verified: true,
    confirm_target: `balance-start ${id} 5`,
  },
  /Request accepted/,
);
await call(
  "check_router_storage",
  {
    request: { action: "copy", source: "from.scratch", destination: "to.scratch", bytes: 4 },
    confirm_target: "copy from.scratch to.scratch 4",
  },
  /copy verified/,
);
assert.equal(await q(":put [/file get to.scratch contents]"), "abcd5678");
process.exit(0);
