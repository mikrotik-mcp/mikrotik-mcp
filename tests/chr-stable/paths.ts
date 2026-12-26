import assert from "node:assert/strict";
import { decode } from "@toon-format/toon";
import { uploadFileToDevice } from "../../src/core/connector";
import { call, poll, q, setup } from "./lab";

import { Cmd } from "../../src/core/routeros";
import { getConfig, setConfig } from "../../src/core/runtime";
const original = getConfig();
const password = crypto.randomUUID();
await setup(
  new Cmd("/user add")
    .set("name", "pathlab")
    .set("password", password)
    .set("group", "full")
    .build(),
);
setConfig({
  ...original,
  devices: { chr: { ...original.devices.chr!, username: "pathlab+ct", password } },
});
await setup(
  "/ip vrf add name=second interfaces=ether2 place-before=0",
  "/ip address add interface=ether2 address=10.0.2.16/24",
);
await poll(() => q("/routing table print count-only where name=second and fib=yes"), /^1$/);
await setup("/ip route add dst-address=0.0.0.0/0 gateway=10.0.2.2@second routing-table=second");
await poll(
  () => q("/ip route print terse where routing-table=second"),
  /dst-address=0\.0\.0\.0\/0.*immediate-gw=10\.0\.2\.2%ether2/,
);
const server = globalThis.Bun.serve({
  port: 8445,
  hostname: "127.0.0.1",
  tls: { key: globalThis.Bun.file("/tmp/priv"), cert: globalThis.Bun.file("/tmp/root.crt") },
  fetch: (req) =>
    new Response(null, {
      status: req.method === "HEAD" && new URL(req.url).pathname === "/health" ? 200 : 404,
    }),
});
await uploadFileToDevice(
  "chr",
  "root.crt",
  Buffer.from(await globalThis.Bun.file("/tmp/root.crt").arrayBuffer()),
);
assert.match(
  await q('/certificate import file-name=root.crt passphrase=""'),
  /certificates-imported:\s*1/,
);
await setup("/ip dns static add name=lab.test address=10.0.2.2");
await call(
  "request_letsencrypt_certificate",
  { dns_name: "router.test", directory_url: "https://lab.test:14000/dir" },
  /request submitted/,
);
await poll(
  () => q("/certificate print terse proplist=subject-alt-name,acme-status where private-key=yes"),
  /^(?=[^\r\n]*subject-alt-name=DNS:router\.test\s)(?=[^\r\n]*acme-status=next update)/m,
  160,
);
await call("probe_router_https", { target: "lab" }, /finished/);
const policy = decode(
  await call(
    "create_service_routing",
    {
      name: "link",
      target: "lab",
      family: "ipv4",
      sources: ["192.0.2.0/24"],
      tables: ["main", "second"],
      primary: "main",
    },
    /state: draft/,
  ),
) as { id: string };
const { id } = policy;
const probes = async () => {
  const report = await call("probe_service_routing", { id }, /samples/);
  assert.match(report, /main,\d+,pass/);
  assert.match(report, /second,\d+,pass/);
};
await probes();
async function apply(table: string) {
  const { plan } = decode(await call("preview_service_routing", { id, table }, /plan:/)) as {
    plan: { id: string };
  };
  return decode(
    await call("apply_service_routing", { id, planId: plan.id, confirm: true }, /state: active/),
  ) as { activeTable: string; rollback: { id: string } };
}
assert.equal((await apply("main")).activeTable, "main");
await probes();
await call("arm_service_routing", { id, minutes: 1, confirm: true }, /armedUntil/);
await call("arm_service_routing", { id, minutes: 0, confirm: true }, /paused/i);
const changed = await apply("second");
assert.equal(changed.activeTable, "second");
const restored = await call(
  "rollback_service_routing",
  { id, rollbackId: changed.rollback.id, confirm: true },
  /activeTable: main/,
);
assert.match(restored, /Rollback verified/);
await server.stop(true);
process.exit(0);
