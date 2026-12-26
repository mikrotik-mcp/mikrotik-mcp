import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { label, vlan } from "./read";
import { at } from "./timeline";

const input = z.object({
  client_mac: z.mac(),
  ssid: label,
  from: at,
  to: at,
  samples: z
    .array(
      z.object({
        at,
        mac: z.mac(),
        ssid: label,
        ap: label,
        rssi: z.number().min(-150).max(0).optional(),
        vlan_id: vlan.optional(),
        authentication: z.enum(["ok", "failed", "pending"]).optional(),
      }),
    )
    .max(4096),
});
export const traceWifiRoaming = defineTool({
  name: "trace_wifi_roaming",
  title: "Trace WiFi roaming",
  description:
    "Sort retained WiFi association samples for one station and SSID. Correlate AP, signal, authentication and VLAN transitions. Observation gaps are not outage durations.",
  annotations: READ,
  noDevice: true,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, _ctx) {
    if (a.from > a.to) return "Error: Reversed interval.";
    const matches = a.samples
      .filter(
        (s) =>
          s.mac.toLowerCase() === a.client_mac.toLowerCase() &&
          s.ssid === a.ssid &&
          s.at >= a.from &&
          s.at <= a.to,
      )
      .sort((x, y) => x.at - y.at);
    const transitions = matches.flatMap((s, i) => {
      const prev = matches[i - 1];
      if (!prev || prev.ap === s.ap) return [];
      return [
        {
          at: s.at,
          from: prev.ap,
          to: s.ap,
          observation_gap_ms: s.at - prev.at,
          rssi: [prev.rssi, s.rssi],
          authentication: s.authentication,
          vlan_changed: prev.vlan_id && s.vlan_id ? prev.vlan_id !== s.vlan_id : null,
        },
      ];
    });
    return JSON.stringify({
      samples: matches.length,
      transitions,
      failed_auth: matches.filter((s) => s.authentication === "failed").map((s) => s.at),
      outage_ms: null,
    });
  },
});
