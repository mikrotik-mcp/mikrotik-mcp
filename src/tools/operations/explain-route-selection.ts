import { isRouterOS6 } from "../../core/routeros-v6";
import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { label, table, flag, report, ip } from "./read";
import type { Row } from "./read";
import { contains } from "./address";
import { quoteValue } from "../../core/routeros";
const prefix = (r: Row) => Number(r["dst-address"]?.split("/")[1] ?? 0);
const input = z.object({
  src: ip,
  dst: ip,
  ingress: label,
  vrf: label.optional(),
  routing_mark: label.optional(),
  connection_mark: label.optional(),
  protocol: z.enum(["tcp", "udp", "icmp", "icmpv6"]).optional(),
  dst_port: z.number().int().min(1).max(65535).optional(),
});
export const explainRouteSelection = defineTool({
  name: "explain_route_selection",
  title: "Explain route selection",
  description:
    "Inspect active and competing routes for both endpoints. Applies simple ordered routing rules, explicit marks and VRF context. Supply the actual post-mangle mark where applicable. Unsupported selectors or ECMP do not yield a guessed next hop.",
  annotations: READ,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    const legacy = await isRouterOS6(ctx);
    if (a.src.includes(":") !== a.dst.includes(":")) return "Error: Mixed address families.";
    const routes = (target: string) =>
      table(
        ctx,
        legacy ? (a.src.includes(":") ? "/ipv6 route" : "/ip route") : "/routing route",
        "dst-address,routing-table,active,disabled,distance,routing-mark,gateway,immediate-gw,blackhole,unreachable,prohibit,ecmp,belongs-to",
        {},
        256,
        `${quoteValue(target)} in dst-address`,
      );
    const [forward, back, rules, marks] = await Promise.all([
      routes(a.dst),
      routes(a.src),
      table(
        ctx,
        legacy ? "/ip route rule" : "/routing rule",
        "src-address,dst-address,interface,routing-mark,action,table,disabled,min-prefix",
      ),
      table(
        ctx,
        a.src.includes(":") ? "/ipv6 firewall mangle" : "/ip firewall mangle",
        "chain,action,new-routing-mark,connection-mark,protocol,dst-port,disabled",
        { action: "mark-routing" },
      ),
    ]);
    const candidates = (rows: Row[] | null, tableName: string) =>
      rows
        ?.filter(
          (r) =>
            (r["routing-table"] ?? r["routing-mark"] ?? "main") === tableName && !flag(r.disabled),
        )
        .sort((x, y) => prefix(y) - prefix(x) || Number(x.distance) - Number(y.distance));
    let selected = a.routing_mark ?? a.vrf ?? "main",
      reason = a.routing_mark ? "declared mark" : a.vrf ? "declared VRF" : "main",
      uncertain = !rules || (!a.routing_mark && (!marks || marks.some((m) => !flag(m.disabled))));
    if (!a.routing_mark)
      for (const r of rules ?? []) {
        if (
          flag(r.disabled) ||
          (r.interface && r.interface !== a.ingress) ||
          (r["src-address"] && !contains(r["src-address"], a.src)) ||
          (r["dst-address"] && !contains(r["dst-address"], a.dst)) ||
          r["routing-mark"]
        )
          continue;
        if (
          r["min-prefix"] ||
          !["lookup", "lookup-only-in-table"].includes(r.action ?? "") ||
          !r.table
        ) {
          uncertain = true;
          reason = "unsupported or terminal rule";
          break;
        }
        if (r.action === "lookup" && !candidates(forward, r.table)?.some((x) => flag(x.active)))
          continue;
        selected = r.table;
        reason = `rule ${r[".id"] ?? "matched"}`;
        break;
      }
    const entries = candidates(forward, selected),
      active = entries?.filter((r) => flag(r.active)),
      best = active?.filter((r) => prefix(r) === prefix(active[0]!));
    return report(ctx, {
      packet: a,
      table: selected,
      reason,
      candidates: entries,
      policy_marks: marks,
      best: uncertain ? undefined : best,
      return_candidates: candidates(back, a.vrf ?? "main"),
      status:
        uncertain || !best?.length
          ? "unknown"
          : best.length > 1 || flag(best[0]?.ecmp)
            ? "ecmp"
            : "active",
      scope: "Longest active prefix in the selected table. Return routes are candidates only.",
    });
  },
});
