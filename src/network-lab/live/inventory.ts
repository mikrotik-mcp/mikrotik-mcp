import { rows } from "../../home/read";
import { enabled } from "../../home/model";
import type { ToolContext } from "../../core/context";
import { defaults } from "./routes";
import { projectGraph } from "../export-graph";

export async function inventory(ctx: ToolContext) {
  const { routes, missing } = await defaults(ctx);
  const sections = [];
  let line = 0,
    skipped = missing.length;
  for (const [menu, fields, limit] of [
    ["/interface", "type,name,disabled", 55],
    ["/interface list", "name,disabled", 12],
    ["/interface list member", "list,interface,disabled", 120],
    ["/routing table", "name,disabled", 20],
    ["/routing rule", "table,interface,disabled", 20],
    [
      "/ip firewall mangle",
      "in-interface,out-interface,in-interface-list,out-interface-list,new-routing-mark,routing-mark,src-address-list,dst-address-list,disabled",
      30,
    ],
    [
      "/ipv6 firewall mangle",
      "in-interface,out-interface,in-interface-list,out-interface-list,new-routing-mark,routing-mark,src-address-list,dst-address-list,disabled",
      20,
    ],
  ] as const) {
    try {
      const active = (await rows(menu, fields, ctx)).filter(enabled);
      skipped += Math.max(0, active.length - limit);
      const records = active.slice(0, limit).map((fields) => ({ fields, line: ++line, op: "add" }));
      sections.push({ path: menu.replaceAll(" ", "/"), records });
    } catch {
      skipped++;
    }
  }
  for (const r of routes.slice(0, 35)) {
    sections.push({
      path: r.family === "ipv4" ? "/ip/route" : "/ipv6/route",
      records: [
        { line: ++line, op: "add", fields: { gateway: r.gateway, "routing-table": r.table } },
      ],
    });
  }
  skipped += Math.max(0, routes.length - 35);
  return projectGraph({ sections }, skipped);
}
