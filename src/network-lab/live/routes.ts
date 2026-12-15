import { checkedRead } from "../../home/read";
import { parseRecords } from "../../core/routeros-parse";
import { Cmd } from "../../core/routeros";
import { activeRoute } from "../../home/model";
import { isYes as yes } from "../../utils/yes";
import type { ToolContext } from "../../core/context";
export async function defaults(ctx: ToolContext) {
  const routes = [];
  const missing: string[] = [];
  for (const family of ["ipv4", "ipv6"] as const) {
    try {
      const path = family === "ipv4" ? "/ip route" : "/ipv6 route";
      const network = family === "ipv4" ? "0.0.0.0/0" : "::/0";
      const rows = parseRecords(
        await checkedRead(
          new Cmd(`${path} print detail without-paging where`).set("dst-address", network).build(),
          ctx,
        ),
      ).rows;
      for (const r of rows) {
        if (r["dst-address"] !== network || yes(r.disabled) || r.flags?.includes("X")) continue;
        const blocked = yes(r.blackhole) || yes(r.unreachable) || yes(r.prohibit);
        const gateway = r["immediate-gw"] || r.gateway;
        if (!gateway && !blocked) continue;
        routes.push({
          family,
          table: r["routing-table"] || "main",
          gateway: gateway || "Discard",
          distance: Number(r.distance || 1),
          blocked,
          active: activeRoute(r),
        });
      }
    } catch {
      missing.push(family);
    }
  }
  if (missing.length === 2) throw new Error("Routes unavailable");
  return { routes, missing };
}
export type Defaults = Awaited<ReturnType<typeof defaults>>;
