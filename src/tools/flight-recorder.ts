import { flow, workflowInput, replayFlow } from "../automation/flows";
import {
  saveWorkflows,
  saveIntent,
  getFlight,
  configureFlight,
  freezeIncident,
  exportIncident,
} from "../flight-recorder/service";
import { correlate } from "../automation/logs";
import { logEvidence, recorderInput } from "../flight-recorder/model";
import { intent, validateIntent } from "../automation/intent";
import { history } from "../flight-recorder/history";
import { z } from "zod";
import { defineTool, READ, WRITE } from "../core/registry";
import type { ToolModule } from "../core/registry";
export const flightRecorderTools: ToolModule = [
  defineTool({
    name: "save_event_workflows",
    title: "Replace recorder workflows",
    annotations: WRITE,
    description:
      "Save up to eight named device workflows using the revision from get_flight_recorder (initially 0). Requires active recording to run. Trigger on violated expectation, require all guards to pass, then journal, freeze evidence, propose failover or request a switch. A switch requires separate one-shot arm_service_routing authorization bound to this revision and exit. Saving never arms a route. Cooldown in seconds.",
    inputSchema: workflowInput.shape,
    async handler(a, ctx) {
      return JSON.stringify(await saveWorkflows(a, ctx));
    },
  }),
  defineTool({
    name: "preview_event_workflow",
    title: "Replay a draft workflow",
    annotations: READ,
    description:
      "Dry-run a draft as enabled over retained samples without actions, starting with no prior cooldown.",
    inputSchema: flow.shape,
    async handler(a, ctx) {
      const r = (await getFlight(ctx)).recorder;
      return JSON.stringify(replayFlow(a, r.samples, r.intervalSeconds));
    },
  }),

  defineTool({
    name: "normalize_router_logs",
    title: "Classify log observations",
    annotations: READ,
    description:
      "Classify supplied sanitized RouterOS log rows. No raw messages in the result. Use host receive timestamps in milliseconds. Remove secrets before submitting.",
    inputSchema: {
      rows: z
        .array(
          z.object({
            at: z.number().int().nonnegative(),
            message: z.string().max(512),
            topics: z.string().max(100).optional(),
          }),
        )
        .max(250),
    },
    handler(a) {
      return JSON.stringify(
        a.rows.map((row: { message: string; topics?: string; at: number }) =>
          logEvidence(row, row.at),
        ),
      );
    },
  }),
  defineTool({
    name: "correlate_network_events",
    title: "Group recorded incidents",
    annotations: READ,
    description:
      "Group local Flight Recorder events by receive time, with recurring event counts. Window starts at the first event in each group. Correlation is not proof of cause.",
    inputSchema: { windowSeconds: z.number().int().min(1).max(3600).default(120) },
    async handler(a, ctx) {
      return JSON.stringify(correlate((await getFlight(ctx)).recorder.events, a.windowSeconds));
    },
  }),

  defineTool({
    name: "create_network_intent",
    title: "Save router expectations",
    annotations: WRITE,
    description:
      "Replace the local checks for this device. Management ms measures resource read time. Event metrics count newly observed classified logs per complete poll since baseline. Event and duration limits are maxima. CPU and memory are maximum percentages, default routes is a minimum main-table count. Interface checks need a name. No router writes.",
    inputSchema: intent.shape,
    async handler(a, ctx) {
      return JSON.stringify(await saveIntent(a.checks, ctx));
    },
  }),
  defineTool({
    name: "validate_network_intent",
    title: "Check recorded router state",
    annotations: READ,
    description:
      "Compare supplied or saved expectations against the last retained sample. Includes observed time, violations, unknowns and remediation advice. This is historical evidence.",
    inputSchema: intent.partial().shape,
    async handler(a, ctx) {
      const r = (await getFlight(ctx)).recorder;
      const sample = r.samples.at(-1);
      const checks = a.checks ?? r.checks;
      if (!checks) throw new Error("Supply checks or save an intent first.");
      return JSON.stringify({
        at: sample?.finishedAt ?? null,
        results: validateIntent(checks, sample),
      });
    },
  }),

  defineTool({
    name: "find_network_changes",
    title: "Replay network observations",
    annotations: READ,
    description:
      "Replay retained observations from the last completed sample at or before from through to (Unix milliseconds). Set both equal for point-in-time state. Filter by IP, MAC, route or interface. Missing observations do not prove removal. Inventory requires opt-in.",
    inputSchema: {
      from: z.number().int().nonnegative(),
      to: z.number().int().nonnegative(),
      query: z.string().max(128).optional(),
    },
    async handler(a, ctx) {
      return JSON.stringify(
        history((await getFlight(ctx)).recorder.samples, a.from, a.to, a.query),
      );
    },
  }),
  defineTool({
    name: "get_flight_recorder",
    title: "Read Network Flight Recorder",
    annotations: READ,
    description:
      "Read bounded persistent telemetry, off-router log metadata, capture gaps and frozen incidents for this router. No active probes. Times are host receipt times; correlation never proves cause, identity or a network outage.",
    inputSchema: {},
    async handler(_, ctx) {
      return JSON.stringify(await getFlight(ctx));
    },
  }),
  defineTool({
    name: "configure_flight_recorder",
    title: "Configure Network Flight Recorder",
    annotations: WRITE,
    description:
      "Explicitly enable/disable periodic read-only router collection and local retention. intervalSeconds, windowMinutes and retentionDays keep their saved value when left out (first use: 60 s, 60 min, 7 days). No router configuration writes. inventory=true also retains IP, MAC, Wi-Fi and IPv4 route metadata in samples and exports. Stores bounded resources, interface state, classified log metadata and MCP write/failure metadata; no raw messages or credentials. Requires the MCP process to stay running. SSH polling can miss logs; not a lossless syslog service.",
    inputSchema: recorderInput.shape,
    async handler(a, ctx) {
      return JSON.stringify(await configureFlight(a, ctx));
    },
  }),
  defineTool({
    name: "freeze_network_incident",
    title: "Freeze Network Incident Evidence",
    annotations: WRITE,
    description:
      "Preserve this router's available rolling evidence plus two minutes of future samples when recording is enabled. Local operation only. Empty history stays empty; cannot recover past logs. Maximum 30 incidents, configured age retention.",
    inputSchema: { title: z.string().trim().min(1).max(120) },
    async handler(a, ctx) {
      return JSON.stringify(await freezeIncident(a.title, ctx));
    },
  }),
  defineTool({
    name: "export_network_incident",
    title: "Export Network Incident Evidence",
    annotations: READ,
    description:
      "Export a device-scoped frozen incident with coverage gaps and separate router/receive timestamps. No raw logs or command bodies. Review device/interface names before sharing. Do not attribute an attack to a user based only on these observations.",
    inputSchema: { id: z.uuid() },
    async handler(a, ctx) {
      return JSON.stringify(await exportIncident(a.id, ctx));
    },
  }),
];
