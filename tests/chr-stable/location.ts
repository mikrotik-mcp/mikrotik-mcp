import assert from "node:assert/strict";
import { call, poll, q, setup, upload } from "./lab";
import { Cmd } from "../../src/core/routeros";
const dest = (await globalThis.Bun.dns.lookup("location", { family: 4 }))[0]!.address;
await q("/disk format pcie1 file-system=ext4");
await poll(() => q("/disk print where slot=pcie1"), /BM .*ext4/);
await upload("location.tar");
await setup(
  "/interface veth add name=labv address=192.0.2.2/24 gateway=192.0.2.1",
  "/ip address add address=192.0.2.1/24 interface=labv",
  new Cmd("/ip dns static add").set("name", "ipu.revue.ir").set("address", dest).build(),
  "/ip dns set allow-remote-requests=yes",
  new Cmd("/ip firewall nat add")
    .set("chain", "srcnat")
    .set("src-address", "192.0.2.2")
    .set("dst-address", dest)
    .set("protocol", "tcp")
    .set("dst-port", 443)
    .set("action", "masquerade")
    .build(),
  "/file add type=directory name=pcie1/usage",
  "/container mounts add list=usage src=/pcie1/usage dst=/run/whatsapp-usage mode=rw",
);
await call(
  "add_container",
  {
    name: "alpine",
    file: "location.tar",
    root_dir: "pcie1/relay",
    interface: "labv",
    mountlists: "usage",
    cmd: "sh /usage.sh",
    dns: "192.0.2.1",
  },
  /accepted/,
);
await poll(() => q("/container print detail where name=alpine"), /STOPPED/, 120);
await call("start_container", { name: "alpine" }, /accepted/);
await poll(
  () => q("/file print count-only where name=pcie1/usage/usage-v1.json and size>0"),
  /^1$/,
);

const result = await call("check_whatsapp_location_provider", {}, /status: ok/);
assert.match(result, /httpStatus: 200/);
assert.match(result, /curlExitCode: 0/);
assert.match(result, /matchedIp: 8\.8\.8\.8/);
process.exit(0);
