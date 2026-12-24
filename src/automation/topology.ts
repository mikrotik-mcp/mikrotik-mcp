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
export function analyzeFailure(input: z.input<typeof topology>) {
  const { nodes, links, failed, exit } = topology.parse(input);
  const names = new Set(nodes);
  if (names.size !== nodes.length || ![...failed, exit].every((n) => names.has(n)))
    throw new Error("Use unique nodes and existing exit and failure names.");
  const pairs = new Set<string>();
  for (const l of links) {
    const pair = [l.from, l.to].sort((a, b) => a.localeCompare(b)).join(":");
    if (l.from === l.to || pairs.has(pair) || !names.has(l.from) || !names.has(l.to))
      throw new Error("Each directed link needs a unique pair of distinct known endpoints.");
    pairs.add(pair);
  }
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
