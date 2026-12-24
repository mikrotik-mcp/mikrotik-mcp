import { history } from "../flight-recorder/history";
import { z } from "zod";
import { defineTool, READ, WRITE } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { recorderInput } from "../flight-recorder/model";
import {
  getFlight,
  configureFlight,
  freezeIncident,
  exportIncident,
} from "../flight-recorder/service";
export const flightRecorderTools: ToolModule = [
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
