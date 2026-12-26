import assert from "node:assert/strict";
import { Resolver } from "node:dns/promises";
import { call, poll } from "./lab";

const dns = new Resolver();
dns.setServers(["127.0.0.1"]);
assert.deepEqual(await dns.resolve4("ns.lab.test"), ["127.0.0.1"]);
// endpoints.ts already verified NXDOMAIN in a separate process. Avoid caching it here.
const dns_server = (await globalThis.Bun.dns.lookup("router", { family: 4 }))[0]!.address;
await call(
  "dns_update",
  { dns_server, zone: "lab.test", name: "router", address: "192.0.2.10", ttl: "300" },
  /DNS update sent/,
);
await poll(async () => (await dns.resolve4("router.lab.test")).join(","), /^192\.0\.2\.10$/);
process.exit(0);
