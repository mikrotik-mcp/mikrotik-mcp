import assert from "node:assert/strict";
import { Resolver } from "node:dns/promises";
import { call, rejected, q } from "./lab";

const dns = new Resolver();
dns.setServers(["127.0.0.1"]);
assert.deepEqual(await dns.resolve4("ns.lab.test"), ["127.0.0.1"]);
await rejected(
  "dns_update",
  { dns_server: "10.0.2.2", zone: "lab.test", name: "router", address: "192.0.2.10" },
  /not implemented/,
);
await assert.rejects(dns.resolve4("router.lab.test"), { code: "ENOTFOUND" });

// Only serve the static test list to this isolated guest.
const web = globalThis.Bun.serve({
  hostname: "127.0.0.1",
  port: 8443,
  tls: { key: globalThis.Bun.file("/tmp/key"), cert: globalThis.Bun.file("/tmp/cert") },
  fetch(req) {
    if (new URL(req.url).pathname !== "/fixture.rsc") return new Response(null, { status: 404 });
    return new Response("/ip firewall address-list add list=labfeed address=192.0.2.22\r\n");
  },
});
await call(
  "subscribe_threat_feed",
  {
    name: "fixture",
    url: "https://10.0.2.2:8443/fixture.rsc",
    address_list: "labfeed",
    apply: true,
  },
  /subscribed/,
);
assert.equal(
  await q("/ip firewall address-list print count-only where list=labfeed and address=192.0.2.22"),
  "1",
);
await call("remove_threat_feed", { name: "fixture" }, /removed/);
for (const menu of ["scheduler", "script"])
  assert.equal(await q(`/system ${menu} print count-only where name=threat-feed-fixture`), "0");
assert.equal(
  await q('/ip firewall raw print count-only where comment="threat-feed: drop fixture"'),
  "0",
);
await web.stop(true);

// A single read-only Modbus TCP instrument with register 0 set to 42.
const instrument = globalThis.Bun.listen<Buffer>({
  hostname: "127.0.0.1",
  port: 502,
  socket: {
    open(socket) {
      socket.data = Buffer.alloc(0);
    },
    data(socket, chunk) {
      const input = (socket.data = Buffer.concat([socket.data, chunk]));
      if (input.length < 12) return;
      assert.equal(input.subarray(2).toString("hex"), "00000006010300000001");
      socket.end(Buffer.concat([input.subarray(0, 4), Buffer.from([0, 5, 1, 3, 2, 0, 42])]));
    },
  },
});
await call(
  "read_modbus_holding_registers",
  {
    transport: "tcp",
    ip: "10.0.2.2",
    unit: 1,
    register: 0,
    count: 1,
    confirm_target: "tcp 10.0.2.2 1 0 1",
  },
  /values:\s*42/,
);
instrument.stop();
process.exit(0);
