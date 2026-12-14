import { z } from "zod";
import { defineLab, label, required } from "./model";
export const node = z.object({
  name: label,
  kind: label,
  requires: z.array(label).max(64),
  critical: z.boolean().optional(),
});
export const graph = z.object({ nodes: z.array(node).min(1).max(200) });
export const inventory = [
  { name: "Office", kind: "Client", requires: ["Web policy"] },
  { name: "Remote", kind: "VPN", requires: ["Web policy", "Resolver"] },
  { name: "Web policy", kind: "Rule", requires: ["Media", "Exit table"] },
  { name: "Media", kind: "Address list", requires: ["Resolver"] },
  { name: "Resolver", kind: "Service", requires: ["Uplink"] },
  { name: "Exit table", kind: "Route", requires: ["North"] },
  { name: "North", kind: "Tunnel", requires: ["Uplink"] },
  { name: "Uplink", kind: "Interface", requires: [], critical: true },
];
type Node = z.infer<typeof node>;
export function closure(nodes: Node[]) {
  const map = new Map(nodes.map((n) => [n.name, n]));
  required(map.size === nodes.length, "Use a distinct ID for each object.");
  return nodes.map((n) => {
    const seen = new Set<string>();
    const queue = n.requires.slice();
    for (let i = 0; i < queue.length; i++) {
      const k = queue[i];
      if (seen.has(k)) continue;
      seen.add(k);
      for (const target of map.get(k)?.requires ?? []) if (!seen.has(target)) queue.push(target);
    }
    return {
      node: n,
      all: seen,
      cycle: seen.has(n.name),
      missing: [...seen].filter((k) => !map.has(k)),
    };
  });
}
export function diagram(nodes: Node[]) {
  return {
    kind: "graph" as const,
    unit: "",
    labels: nodes.map((n) => n.name),
    series: nodes.map((n) => ({
      label: n.kind,
      values: nodes.map((m) => (n.requires.includes(m.name) ? 1 : 0)),
    })),
  };
}
export const dependencies = defineLab({
  id: "trace_config_dependencies",
  title: "Config dependencies",
  group: "Routing",
  description:
    "Trace declared configuration references across interfaces, tunnels, rules and tables. Select an object to inspect incoming and outgoing dependencies.",
  schema: graph,
  example: { nodes: inventory },
  analyze({ nodes }) {
    const all = closure(nodes);
    return {
      title: `${nodes.length} configuration objects`,
      note: "Arrows point to required objects. Missing targets and cyclic references need review. The graph only covers supplied references.",
      columns: ["Object", "Kind", "Requires", "Used by", "Missing", "Cycle"],
      rows: all.map(({ node: n, missing, cycle }) => [
        n.name,
        n.kind,
        n.requires.join(", ") || null,
        all.filter((a) => a.node !== n && a.all.has(n.name)).length,
        missing.join(", ") || null,
        cycle ? "Yes" : "No",
      ]),
      chart: diagram(nodes),
    };
  },
});
