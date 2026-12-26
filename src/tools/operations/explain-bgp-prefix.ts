import { isRouterOS6 } from "../../core/routeros-v6";
import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { label, table, flag, report } from "./read";

const input = z.object({
  peer: label,
  prefix: z.union([z.cidrv4(), z.cidrv6()]),
  direction: z.enum(["in", "out"]),
  routing_table: label.default("main"),
  pre_filter_received: z.boolean().optional(),
  rpki: z.enum(["valid", "invalid", "unknown"]).optional(),
  filter_chain: label.optional(),
});
export const explainBgpPrefix = defineTool({
  name: "explain_bgp_prefix",
  title: "Explain BGP prefix visibility",
  description:
    "Compare one exact prefix with session state, route selection and outbound advertisement evidence. Supply optional retained pre-filter and RPKI observations. Local RIB visibility alone cannot establish inbound policy acceptance from this peer.",
  annotations: READ,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    const legacy = await isRouterOS6(ctx);
    const [session, rows, advertised, filters] = await Promise.all([
      table(
        ctx,
        legacy ? "/routing bgp peer" : "/routing bgp session",
        "name,established,uptime,remote.address,input.filter,output.filter-chain",
        { name: a.peer },
      ),
      table(
        ctx,
        legacy ? (a.prefix.includes(":") ? "/ipv6 route" : "/ip route") : "/routing route",
        "dst-address,active,disabled,belongs-to,gateway,distance,routing-mark,bgp.peer-cache-id,bgp.local-pref,bgp.med",
        legacy
          ? { "dst-address": a.prefix }
          : { "dst-address": a.prefix, "routing-table": a.routing_table },
      ),
      a.direction === "out"
        ? table(ctx, "/routing bgp advertisements", "peer,dst,nexthop", {
            peer: a.peer,
            dst: a.prefix,
          })
        : null,
      a.filter_chain
        ? table(ctx, legacy ? "/routing filter" : "/routing filter rule", "chain,disabled", {
            chain: a.filter_chain,
          })
        : null,
    ]);
    const rib =
      legacy && rows ? rows.filter((r) => (r["routing-mark"] ?? "main") === a.routing_table) : rows;
    const selected = rib?.filter((r) => flag(r.active));
    const next = !session?.length
      ? "Confirm session name and reachability"
      : session[0]?.established && !flag(session[0].established)
        ? "Session not established"
        : !rib
          ? "Route evidence unavailable"
          : !rib.length
            ? a.pre_filter_received
              ? "Check import policy and validation"
              : "Check received route evidence"
            : !selected?.length
              ? "Inspect competing paths and nexthop resolution"
              : a.direction === "out" && !advertised?.length
                ? "Verify export policy and retained advertisements"
                : "Inspect peer attribution";
    return report(ctx, {
      prefix: a.prefix,
      session,
      rib,
      selected,
      advertised,
      filters,
      pre_filter_received: a.pre_filter_received,
      rpki: a.rpki,
      next,
    });
  },
});
