import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../src/server";
import { getConfig, setConfig } from "../../src/core/runtime";
import { decode } from "@toon-format/toon";
import { clientCheckRoutes } from "../../src/client-check/routes";
import { createCheck } from "../../src/client-check/service";
import { labs } from "../../src/network-lab";
import { call, q } from "./lab";

// Use the published input fixtures with the actual MCP serializers and analyzers.
for (const lab of labs) {
  const report = decode(await call(lab.id, lab.example, /rows/)) as {
    title: string;
    columns: string[];
    rows: unknown[][];
  };
  assert(report.title && report.columns.length && report.rows.length, lab.id);
  for (const row of report.rows) assert.equal(row.length, report.columns.length, lab.id);
}
const config_text = "/ip firewall filter add chain=forward action=accept";
await call(
  "analyze_change_impact",
  {
    config_text,
    candidate: config_text.replace("accept", "drop"),
    source: "192.0.2.9",
    destination: "192.0.2.10",
    chain: "forward",
    protocol: "tcp",
  },
  /changes\[1\]/,
);
await call(
  "generate_wireguard_client_config",
  {
    client_private_key: "<client-key>",
    client_address: "192.0.2.2/32",
    server_public_key: "<server-key>",
    server_endpoint: "192.0.2.1",
  },
  /Endpoint = 192\.0\.2\.1:51820/,
);

const check = await createCheck({ label: "loopback" }, "chr");
const endpoint = globalThis.Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(req) {
    return (
      (await clientCheckRoutes(req, new URL(req.url), "127.0.0.1")) ??
      new Response(null, { status: 404 })
    );
  },
});
async function phase(action: string, body?: string | Uint8Array) {
  const start = performance.now();
  const response = await fetch(`${endpoint.url.href}client-check-api/${check.id}/${action}`, {
    method: body ? "POST" : "GET",
    headers: { "x-client-check-token": check.token },
    body,
  });
  assert.equal(response.status, 200, action);
  const data = await response.arrayBuffer();
  return { data, ms: performance.now() - start };
}
async function run(label: string) {
  const idleMs = [];
  for (let i = 0; i < 5; i++) idleMs.push((await phase("ping")).ms);
  const payload = new Uint8Array(65536);
  const [down, loaded] = await Promise.all([phase("download"), phase("ping")]);
  const up = await phase("upload", payload);
  const result = await phase(
    "result",
    JSON.stringify({
      label,
      path: "other",
      idleMs,
      loadedMs: [loaded.ms],
      errors: [],
      download: { bytes: down.data.byteLength, ms: down.ms },
      upload: { bytes: payload.length, ms: up.ms },
    }),
  );
  return JSON.parse(new TextDecoder().decode(result.data)).runId;
}
await call(
  "compare_client_checks",
  { id: check.id, first: await run("first"), second: await run("second") },
  /comparable: true/,
);
await endpoint.stop(true);
await call("check_server_pulse", { include_release_notes: false }, /SERVER PULSE/);
await call("get_ip_database_status", {}, /dailyTime/);
await call(
  "update_ip_database_settings",
  { changes: { dailyTime: "03:10", startup: false, scheduled: false } },
  /03:10/,
);
for (const action of ["rollback", "confirm"]) {
  const changes = { disableUpdateCheck: false };
  const preview = decode(await call("preview_mcp_settings", { changes }, /disableUpdateCheck/)) as {
    revision: string;
  };
  const pending = decode(
    await call(
      "update_mcp_settings",
      { changes, confirm: true, revision: preview.revision },
      /applied: true/,
    ),
  ) as { revision: string; pendingId: string };
  await call(
    `${action}_mcp_settings`,
    { pending_id: pending.pendingId, revision: pending.revision },
    /ok: true/,
  );
  const saved = await globalThis.Bun.file("/tmp/chr/config.json").json();
  assert.equal(saved.disableUpdateCheck, action === "rollback");
}
assert.match(await q(":put [/system resource get version]"), /^7\.25\.3/);
await call(
  "narrow_access_scope",
  { max_risk: "READ", expires_in_minutes: 1 },
  /Access scope narrowed/,
);
await call("get_access_scope", {}, /READ/);
// Prove the restricted surface can still read this guest without exposing
// network scans or traffic generation. Never send these requests to RouterOS.
setConfig({ ...getConfig(), readOnly: true });
const { server: restricted } = createServer();
const reader = new Client({ name: "chr-reader", version: "1" });
const [from, to] = InMemoryTransport.createLinkedPair();
await restricted.connect(to);
await reader.connect(from);
const visible = new Set<string>();
let cursor: string | undefined;
do {
  const page = await reader.listTools({ cursor });
  for (const tool of page.tools) visible.add(tool.name);
  cursor = page.nextCursor;
} while (cursor);
assert(visible.has("get_system_resources"));
const resources = await reader.callTool({ name: "get_system_resources", arguments: {} });
assert(!resources.isError);
assert.match(JSON.stringify(resources.content), /7\.25\.3/);
for (const name of [
  "mac_scan",
  "ip_scan",
  "flood_ping",
  "start_traffic_generator",
  "stop_traffic_generator",
  "test_local_generator_fixture",
]) {
  assert(!visible.has(name), name);
  process.stdout.write(`RESTRICTED ${name}\n`);
}
await reader.close();
process.exit(0);
