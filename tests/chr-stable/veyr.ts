import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { connection } from "../../src/veyr/protocol";
import { queueFor } from "../../src/veyr/service";
import { call, poll } from "./lab";

// Use Zeek's completed SSH records from the isolated management link.
// Keep original timestamps. The feature history needs more than ten minutes.
const lines = (await globalThis.Bun.stdin.text()).trim().split("\n");
const records = lines
  .map((line) => JSON.parse(line))
  .filter((r) => r.proto === "tcp" && r.conn_state === "SF" && r["id.resp_p"] === 22)
  .map((r) => connection.parse(r));
assert(records.length >= 2);
const dir = "/tmp/chr/.mikrotik-mcp/veyr";
mkdirSync(dir, { recursive: true, mode: 0o700 });
writeFileSync(`${dir}/guest.jsonl`, `${records.map((row) => JSON.stringify(row)).join("\n")}\n`, {
  mode: 0o600,
});
const device = "chr";
const queue = queueFor(device)!;
await poll(async () => (queue.entries.length ? "ready" : "waiting"), /^ready$/, 20);
const input = queue.entries.at(-1)!.input;
const event_id = input.observation.event_id;
await call("veyr_get_capabilities", { device }, /directly_observed/);
await call("veyr_get_feature_schema", { device }, /protocol-v1/);
await call("veyr_get_device_coverage", { device }, /guest/);
await call("veyr_get_health", { device }, /OBSERVATION_AVAILABLE/);
await call("veyr_get_stats", { device }, /retained: [1-9]/);
await call("veyr_get_observations", { device, limit: 100 }, new RegExp(event_id));
await call("veyr_next_observation", { device, consumer_id: "lab" }, /event_id/);
await call("veyr_get_observation_evidence", { device, event_id }, /destination_port: 22/);
await call("veyr_validate_observation", { device, request: input }, /valid: true/);
process.exit(0);
