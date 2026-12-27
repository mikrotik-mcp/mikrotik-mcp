import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { utils } from "ssh2";
import { getConfig, setConfig } from "../../src/core/runtime";
import { Cmd } from "../../src/core/routeros";
import { call, poll, q, setup, upload } from "./lab";

// Unencrypted MikroTik v1 advertisement with synthetic 25 C and 80% readings.
const reading = await call(
  "decode_bluetooth_sensor_sample",
  { data_hex: "02010615ff4f09010001000000000000000019010000000050" },
  /temperature=25000/,
);
assert.match(reading, /battery=80/);
assert.match(await q("/system device-mode print"), /container:\s+yes/);
await setup("/routing bgp instance add name=lab as=65001");
await call(
  "update_bgp_instance_med_comparison",
  {
    name: "lab",
    always_compare_med: true,
    confirm_routing_change: true,
  },
  /always-compare-med=yes/,
);
await call(
  "update_routing_settings",
  {
    ipv4_multipath_hash_policy: "l4",
    ipv6_multipath_hash_policy: "l4",
  },
  /ipv6 settings multipath-hash-policy: l4/,
);
assert.equal(await q(":put [/ip settings get ipv4-multipath-hash-policy]"), "l4");
await call("list_reverse_proxy_records", { count_only: true }, /count: 0/);
await setup(
  "/interface bridge add name=guest",
  "/ipv6 neighbor add address=2001:db8:1::a interface=guest mac-address=02:00:00:00:00:01",
);
await call("remove_ipv6_neighbor", { neighbor_id: "2001:db8:1::a" }, /removed successfully/);
assert.equal(await q("/ipv6 neighbor print count-only where address=2001:db8:1::a"), "0");
await call("read_network_lab_evidence", { channel: "frame" }, /reachable: true/);
await call(
  "forecast_link_saturation",
  { interface: "ether1", capacity_mbps: 100 },
  /LINK FORECAST/,
);
const key = utils.generateKeyPairSync("ed25519").public.trim().split(" ");
const host = "192.0.2.19";
const fp = createHash("sha256")
  .update(Buffer.from(key[1]!, "base64"))
  .digest("base64")
  .replace(/=+$/, "");
await call(
  "pin_router_ssh_host",
  {
    host,
    confirm_host: host,
    public_key: key.slice(0, 2).join(" "),
    expected_fingerprint: `SHA256:${fp}`,
  },
  /fingerprint verified/,
);

// Identify precisely the extra virtio disk created by the lab before erasing it.
const disk = await q("/disk print detail where slot=pcie1");
assert.match(disk, /serial="vdb"/);
assert.match(disk, /size=268\s*435\s*456\b/);
assert.match(disk, /fs=-/);
await call("format_disk", { slot: "pcie1", confirm: true, file_system: "ext4" }, /Formatting disk/);
await poll(() => q("/disk print where slot=pcie1"), /BM .*ext4/);
await upload("alpine.tar");
await setup(
  "/interface veth add name=labv address=192.0.2.2/24 gateway=192.0.2.1",
  '/container envs add list=labenv key=RADIUS_SERVER value="192.0.2.1:1812"',
);
// Inspect policy files on actual read-only mounts, without a public relay.
for (const [dir, service] of [
  ["socks", "socks"],
  ["chat", "whatsapp"],
]) {
  await setup(
    `/file add type=directory name=pcie1/${dir}`,
    `/file add name=pcie1/${dir}/policy-v1 contents=lab`,
    `/container mounts add list=policy src=/pcie1/${dir} dst=/run/${service}-access mode=ro`,
  );
}
await setup(
  new Cmd("/user-manager user add name=labguest").set("password", crypto.randomUUID()).build(),
);
await call(
  "save_user_manager_database",
  { name: "labacct", confirm: true },
  /Backup file verified/,
);
await setup("/user-manager user remove [find where name=labguest]");
const action = "/user-manager/database/load";
await call(
  "transfer_routeros_database",
  { action, path: "labacct.umb", backup_verified: true, confirm_target: `${action} labacct.umb` },
  /Request accepted/,
);
await poll(() => q("/user-manager user print count-only where name=labguest"), /^1$/);
const name = "alpine";
await call(
  "add_container",
  {
    name,
    interface: "labv",
    file: "alpine.tar",
    root_dir: "pcie1/alpine",
    cmd: "sleep 300",
    envlists: "labenv",
    mountlists: "policy",
  },
  /Container add accepted/,
);
const state = () => q("/container print detail where name=alpine");
await poll(state, /STOPPED/);
await call("get_container", { name }, /STOPPED/);
await call("get_socks5_radius_endpoint", { name }, /192\.0\.2\.1:1812/);
await call("get_whatsapp_proxy_service", {}, /configured: true/);
for (const [protocol, enabled] of [
  ["whatsapp", true],
  ["socks5", false],
] as const) {
  await call(
    `set_${protocol}_user_access`,
    { username: "labguest", enabled },
    protocol === "whatsapp" ? /portal access verified/ : /ok: true/,
  );
  await call(`list_${protocol}_user_access`, {}, new RegExp(`labguest,false,${enabled}`));
}
await call(
  "upgrade_container_image",
  { name, file: "alpine.tar", apply: true, accept_data_loss: true },
  /new image is being pulled/,
);
await poll(state, /STOPPED/);
await call("update_container", { name, comment: "tested" }, /tested/);
await call("start_container", { name }, /start accepted/);
await poll(state, /RUNNING/);
await call(
  "exec_container_command",
  { name, diagnostic: "architecture", confirm: true },
  /^x86_64\s*$/,
);
const memory = await call(
  "exec_container_command",
  { name, diagnostic: "memory", confirm: true },
  /current_bytes: \d+/,
);
assert.match(memory, /\{pid,rss_bytes\}:\s+1,\d+/);
assert.doesNotMatch(memory, /cmdline|environ|sleep 300|VmRSS/);
await call("stop_container", { name }, /stop accepted/);
await poll(state, /STOPPED/);
const id = await q(":put [/container find where name=alpine]");
assert.match(id, /^\*[0-9A-F]+$/i);
await call(
  "maintain_container",
  {
    id,
    action: "save",
    archive: "saved.tar",
    confirm_target: `save ${id} saved.tar`,
  },
  /Request accepted/,
);
await poll(() => q("/file print count-only where name=saved.tar and size>1048576"), /^1$/);
await poll(state, /STOPPED/);
await call("preview_container_cleanup", { name }, /previewOnly: true/);
await call("remove_container", { name }, /removal verified/);
await upload("usage.tar");
await setup("/file add type=directory name=pcie1/usage");
await call(
  "deploy_container_stack",
  {
    services: [
      {
        name: "stacklab",
        file: "usage.tar",
        root_dir: "pcie1/stacklab",
        mounts: [{ name: "accounting", src: "/pcie1/usage", dst: "/run/whatsapp-usage" }],
        veth: { name: "stackv", address: "192.0.2.3/24", gateway: "192.0.2.1" },
        cmd: "sh /usage.sh",
        start_on_boot: false,
      },
    ],
    apply: true,
  },
  /Created 1 container/,
);
await poll(() => q("/container print detail where name=stacklab"), /STOPPED/);
await call("start_container", { name: "stacklab" }, /start accepted/);
await poll(
  () => q("/file print count-only where name=pcie1/usage/usage-v1.json and size>0"),
  /^1$/,
);
const previous = getConfig();
const chr = previous.devices.chr!;
setConfig({
  ...previous,
  devices: {
    chr: {
      ...chr,
      whatsapp: { ...chr.whatsapp!, containerName: "stacklab", usageDirectory: "/pcie1/usage" },
    },
  },
});
const stats = await call("get_whatsapp_proxy_usage", {}, /chat/);
assert.match(stats, /chat,[1-9]\d*,[1-9]\d*,2,0/);
assert.match(stats, /media,[1-9]\d*,[1-9]\d*,1,0/);
setConfig(previous);
await call("stop_container", { name: "stacklab" }, /stop accepted/);
await poll(() => q("/container print detail where name=stacklab"), /STOPPED/);
await call("remove_container", { name: "stacklab" }, /removal verified/);
await call(
  "prepare_routeros_app",
  {
    request: { action: "setup", disk: "pcie1", bridge: "guest", router_ip: "192.0.2.1" },
    confirm_target: "setup pcie1 guest 192.0.2.1",
  },
  /App settings verified/,
);
await call("eject_disk", { slot: "pcie1" }, /ejected/);
await poll(() => q("/disk print where slot=pcie1"), /EMPTY/);
await setup(
  new Cmd("/iot mqtt brokers add name=lab").set("address", "10.0.2.2").set("port", 1883).build(),
);
await call(
  "manage_iot_mqtt_session",
  {
    broker: "lab",
    action: "connect",
    confirm_target: "connect lab",
  },
  /Request accepted/,
);
await poll(() => q("/iot mqtt brokers print detail where name=lab"), /CONNECTED|connected=yes/);
await call(
  "publish_iot_mqtt",
  { broker: "lab", topic: "chr/live", message: "from-chr" },
  /Published/,
);
await poll(() => globalThis.Bun.file("/tmp/received").text(), /^from-chr\s*$/);
process.exit(0);
