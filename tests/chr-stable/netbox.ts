import assert from "node:assert/strict";
import { call, q, setup } from "./lab";

// Terminate HTTPS on loopback. Only this read-only inventory endpoint is forwarded.
const path = "/api/ipam/ip-addresses/";
const gateway = globalThis.Bun.serve({
  hostname: "127.0.0.1",
  port: 8446,
  tls: { key: globalThis.Bun.file("/tmp/priv"), cert: globalThis.Bun.file("/tmp/root.crt") },
  fetch(req) {
    const url = new URL(req.url);
    if (req.method !== "GET" || url.pathname !== path) return new Response(null, { status: 404 });
    return fetch(`http://netbox:8080${path}${url.search}`, {
      headers: { authorization: req.headers.get("authorization") ?? "" },
      redirect: "error",
    });
  },
});
process.env.MIKROTIK_NETBOX_URL = `https://127.0.0.1:8446${path}`;
process.env.MIKROTIK_NETBOX_AUTH = `Token ${"1".repeat(40)}`;
process.env.MIKROTIK_NETBOX_DEVICE = "chr";
await setup(
  "/interface bridge add name=inventory",
  "/ip address add interface=inventory address=192.0.2.11/32",
);
const assigned = await q(":put [/ip address get [find interface=inventory] address]");
assert.equal(assigned, "192.0.2.11/32");
const report = await call(
  "compare_netbox_inventory",
  { occupied: [assigned], pool: "192.0.2.0/24", hosts: 2 },
  /192\.0\.2\.10/,
);
assert.match(report, /192\.0\.2\.11/);
await gateway.stop(true);
process.exit(0);
