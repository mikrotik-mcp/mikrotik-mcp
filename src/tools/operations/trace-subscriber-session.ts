import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { label } from "./read";
import { at } from "./timeline";

const input = z.object({
  session_id: label,
  access_device: label,
  from: at,
  to: at,
  events: z
    .array(
      z.object({
        at,
        session_id: label,
        access_device: label,
        stage: z.enum(["pppoe", "radius", "address", "queue", "disconnect"]),
        outcome: z.enum(["pass", "reject", "timeout", "unknown", "lost-carrier", "closed"]),
      }),
    )
    .min(1)
    .max(4096),
});
export const traceSubscriberSession = defineTool({
  name: "trace_subscriber_session",
  title: "Trace a subscriber session",
  description:
    "Correlate supplied, sanitized PPPoE, RADIUS, IP assignment, shaping and disconnect events by exact opaque session reference and time. Returns no user, IP or raw log values. Missing stages stay unverified.",
  annotations: READ,
  noDevice: true,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, _ctx) {
    if (a.to < a.from) return "Error: Reversed interval.";
    const timeline = a.events
      .filter(
        (e) =>
          e.session_id === a.session_id &&
          e.access_device === a.access_device &&
          e.at >= a.from &&
          e.at <= a.to,
      )
      .sort((x, y) => x.at - y.at)
      .map(({ stage, outcome, at }) => ({ stage, outcome, at }));
    return JSON.stringify({
      timeline,
      first_problem: timeline.find((x) =>
        ["timeout", "reject", "lost-carrier"].includes(x.outcome),
      ),
      missing: ["pppoe", "radius", "address", "queue"].filter(
        (s) => !timeline.some((x) => x.stage === s),
      ),
      termination: timeline.findLast((x) => x.stage === "disconnect"),
    });
  },
});
