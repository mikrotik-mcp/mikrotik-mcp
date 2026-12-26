import { z } from "zod";
const node = z.string().regex(/^[a-z][a-z0-9-]{0,30}$/);
export const topology = z.object({
  nodes: z.array(node).min(2).max(32),
  links: z
    .array(z.object({ from: node, to: node }))
    .min(1)
    .max(128),
  exit: node,
  failed: z.array(node).max(32).default([]),
});

function topologyError(
  { nodes, links, failed, exit }: z.output<typeof topology>,
  mode: "directed" | "physical",
) {
  const names = new Set(nodes);
  if (names.size !== nodes.length || ![...failed, exit].every((n) => names.has(n)))
    return "Use unique nodes and existing exit and failure names.";
  const pairs = new Set<string>();
  for (const { from, to } of links) {
    if (from === to || !names.has(from) || !names.has(to))
      return "Each link needs two distinct known endpoints.";
    const pair = `${from}:${to}`;
    if (pairs.has(pair)) return "Each directed link needs a unique pair of endpoints.";
    if (mode === "physical" && pairs.has(`${to}:${from}`))
      return "Physical wiring allows only one link per pair of nodes.";
    pairs.add(pair);
  }
  return null;
}

export const physicalTopology = topology.superRefine((graph, ctx) => {
  const message = topologyError(graph, "physical");
  if (message) ctx.addIssue({ code: "custom", message });
});

export function analyzeFailure(input: z.input<typeof topology>) {
  const graph = topology.parse(input);
  const error = topologyError(graph, "directed");
  if (error) throw new Error(error);
  const { nodes, links, failed, exit } = graph;
  function trace(start: string, down: Set<string>) {
    let n = start;
    const path: string[] = [];
    while (!path.includes(n)) {
      path.push(n);
      if (down.has(n)) return { path, state: "offline" };
      if (n === exit) return { path, state: "reached" };
      const hop = links.find((l) => l.from === n && !down.has(l.to));
      if (!hop) return { path, state: "stranded" };
      n = hop.to;
    }
    return { path: [...path, n], state: "loop" };
  }
  const healthy = new Set<string>(),
    down = new Set(failed);
  return nodes.map((source) => {
    const before = trace(source, healthy),
      after = trace(source, down);
    return {
      source,
      before,
      after,
      changed: before.state !== after.state || before.path.join("/") !== after.path.join("/"),
    };
  });
}
