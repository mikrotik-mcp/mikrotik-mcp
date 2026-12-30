import assert from "node:assert/strict";
import { Cmd } from "../../src/core/routeros";
import { call, q, rejected, setup } from "./lab";

assert.equal(await q(":put [/system license get level]"), "free");
assert.match(await q("/ip cloud print"), /Cloud services not supported on CHR free/i);
const blocked = /Cloud services not supported on CHR free/i;
await setup("/ip cloud set ddns-enabled=yes back-to-home-vpn=enabled");
await rejected("force_cloud_update", {}, blocked);
const name = "unavailable";
await rejected(
  "add_back_to_home_user",
  { name, allow_lan: false, disabled: true },
  /back-to-home vpn not enabled/i,
);
await rejected("update_back_to_home_user", { name, disabled: true }, /not found/i);
await rejected("remove_back_to_home_user", { name }, /not found/i);
await rejected(
  "save_back_to_home_profile",
  {
    id: "*999",
    user: name,
    file: "lab.conf",
    sensitive_file_approved: true,
    confirm_target: "*999 unavailable lab.conf",
  },
  /Verify account/,
);
assert.equal(await q("/file print count-only where name=lab.conf"), "0");
assert.equal(await q("/ip cloud back-to-home-user print count-only"), "0");

// Test local share metadata only. The sample never becomes accessible.
await setup("/file add name=hello.txt contents=hello");
const share = "manage_back_to_home_file";
await call(
  share,
  { action: "add", path: "hello.txt", disabled: true, expires: "10m", confirm: true },
  /presence verified/,
);
const id = await q(":put [/ip cloud back-to-home-file find where path=/hello.txt]");
assert.match(id, /^\*[0-9A-F]+$/i);
const permanent = { action: "set", id, expires: "never", confirm: true };
await rejected(share, permanent, /confirm_no_expiry/);
await call(share, { ...permanent, confirm_no_expiry: true }, /verified/);
const expiry = new Cmd(":put [/ip cloud back-to-home-file get")
  .set("number", id)
  .raw("value-name=expires]")
  .build();
assert.equal(await q(expiry), "never");
await rejected(
  share,
  { action: "set", id, allow_uploads: true, expires: "1h", confirm: true },
  /directory/,
);
await call(
  share,
  { action: "set", id, comment: "edited", expires: "1.5h", confirm: true },
  /verified/,
);
assert.equal(
  await q(
    "/ip cloud back-to-home-file print count-only where disabled=yes and allow-uploads=no and comment=edited",
  ),
  "1",
);
await call(share, { action: "remove", id, confirm: true }, /verified/);
assert.equal(await q("/ip cloud back-to-home-file print count-only"), "0");
await setup(
  "/file remove hello.txt",
  "/ip cloud set back-to-home-vpn=revoked-and-disabled ddns-enabled=auto",
);

assert.match(
  await q(new Cmd("/system backup save name=empty").set("password", crypto.randomUUID()).build()),
  /backup saved/i,
);
await rejected(
  "manage_cloud_backup",
  {
    action: "upload",
    file: "empty.backup",
    cloud_name: "lab",
    confirm_target: "upload lab empty.backup",
  },
  blocked,
);
assert.equal(await q("/system backup cloud print count-only"), "0");
await setup("/file remove empty.backup");

await setup(
  '/system logging action add name=mcpfixture target=memory comment="MCP test fixture" memory-lines=1 memory-stop-on-full=yes',
  new Cmd("/system logging add action=mcpfixture topics=script,warning")
    .set("regex", "^MCP diagnostic test$")
    .build(),
  ':log warning "MCP diagnostic test"',
);
const log = "/log print count-only where buffer=mcpfixture";
assert.equal(await q(log), "1");
await rejected(
  "reset_diagnostic_log_fixture",
  { confirm_fixture: "mcpfixture", expected_lines: 2 },
  /protected fixture/,
);
assert.equal(await q(log), "1");
await call(
  "reset_diagnostic_log_fixture",
  { confirm_fixture: "mcpfixture", expected_lines: 1 },
  /verified.*empty/i,
);
assert.equal(await q(log), "0");
await setup(
  "/system logging remove [find action=mcpfixture]",
  "/system logging action remove [find name=mcpfixture]",
);
process.exit(0);
