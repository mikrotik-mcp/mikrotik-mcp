import assert from "node:assert/strict";
import { decode } from "@toon-format/toon";
import { sampleFlight } from "../../src/flight-recorder/service";
import { gitMirrorIdle } from "../../src/snapshots/git-mirror";
import { attackStore } from "../../src/attack/store";
import { correlate } from "../../src/attack/correlate";
import { call, poll, q, setup } from "./lab";

let delivered = 0;
const webhook = globalThis.Bun.serve({
  hostname: "127.0.0.1",
  port: 8899,
  async fetch(req) {
    if (new URL(req.url).pathname !== "/alert" || req.method !== "POST")
      return new Response(null, { status: 404 });
    await req.json();
    delivered++;
    return new Response("OK");
  },
});
await call("test_alert_channel", { channel: "webhook" }, /delivered/);
const id = "labalert";
await call(
  "add_alert_rule",
  {
    id,
    channels: ["webhook"],
    trigger: JSON.stringify({ event: "tool_call", tool: ["get_system_resources"] }),
  },
  /added/,
);
await call("update_alert_rule", { id, severity: "high" }, /updated/);
await call("list_alert_rules", {}, /labalert\s+\[high\]/);
await call("get_system_resources", {}, /7\.25\.3/);
await poll(async () => String(delivered), /^2$/);
await call("get_alert_history", { rule_id: id }, /FIRE\s+labalert[\s\S]*webhook ok/);
await call("mute_alert_rule", { id, duration: "1m" }, /muted until/);
await call("remove_alert_rule", { id }, /removed/);
await webhook.stop(true);
const calls = decode(
  await call(
    "list_tool_calls",
    {
      tool: "get_system_resources",
      limit: 1,
    },
    /get_system_resources/,
  ),
) as { calls: { id: string }[] };
await call("get_tool_call", { call_id: calls.calls[0]!.id }, /7\.25\.3/);

const trigger = { metric: "cpu", limit: 100 };
await call("configure_flight_recorder", { enabled: true }, /enabled: true/);
await call("create_network_intent", { checks: [trigger] }, /cpu/);
await sampleFlight("chr");
await call("validate_network_intent", {}, /pass/);
const t = Date.now();
await call("find_network_changes", { from: t, to: t }, /baseline: \d+/);
await call(
  "normalize_router_logs",
  {
    rows: [
      {
        at: t,
        topics: "interface,info",
        message: "ether1 link down",
      },
    ],
  },
  /Link or session interruption/,
);
const flow = {
  name: "watch",
  enabled: true,
  trigger,
  guards: [],
  consecutive: 1,
  cooldown: 60,
  action: "journal",
};
await call("preview_event_workflow", flow, /idle/);
await call("save_event_workflows", { flows: [flow], revision: 0 }, /revision: 1/);
const frozen = decode(
  await call("freeze_network_incident", { title: "Lab Sample" }, /Lab Sample/),
) as {
  recorder: { incidents: { id: string }[] };
};
await call("export_network_incident", { id: frozen.recorder.incidents[0]!.id }, /Lab Sample/);
await call("configure_flight_recorder", { enabled: false }, /enabled: false/);

const before = await q("/export terse");
await call("capture_config_snapshot", { label: "before", force: true }, /Snapshot captured/);
await gitMirrorIdle();
await setup("/system identity set name=stablelab");
const after = await q("/export terse");
await call("capture_config_snapshot", { label: "after" }, /Snapshot captured/);
await gitMirrorIdle();
await call("list_git_config_history", {}, /chr: after[\s\S]*chr: before/);
await call("get_git_config_revision", { ref: "HEAD" }, /stablelab/);
await call("diff_git_config", { from_ref: "HEAD~1" }, /stablelab/);
await call("diff_explanations", { before_text: before, after_text: after }, /stablelab/);
await call("export_lab_config", { config_text: after }, /bridge add name=guest/);
await call("search_routeros_library", { section: "versions" }, /7\.25\.3/);
await call("analyze_upgrade_compatibility", { from: "7.25.2", to: "7.25.3" }, /checked: [1-9]/);

// Insert a synthetic incident. Only the response and its reversal touch CHR.
const now = Date.now(),
  address = "203.0.113.91";
const [incident] = correlate([
  {
    device: "chr",
    source: address,
    detector: "brute-force",
    firstTs: now - 60000,
    lastTs: now,
    count: 40,
    severity: "high",
    spoofable: false,
    summary: "synthetic lab event",
    evidence: [],
  },
]);
assert(incident);
(await attackStore()).saveIncident(incident);
await call("configure_attack_response", {}, /Mode:\s+detect/);
await call("list_attack_incidents", {}, /203\.0\.113\.91/);
await call("get_attack_incident", { id: incident.id }, /synthetic lab event/);
const blocked = () =>
  q(
    "/ip firewall address-list print count-only where list=mcp-attack-block and address=203.0.113.91",
  );
await call("block_attacker", { incident_id: incident.id, timeout: "2m", confirm: true }, /✓ chr/);
assert.equal(await blocked(), "1");
await call("list_attack_responses", {}, /203\.0\.113\.91/);
await call("unblock_attacker", { address }, /✓ chr/);
assert.equal(await blocked(), "0");
process.exit(0);
