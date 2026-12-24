import { z } from "zod";
import { topology, analyzeFailure } from "./topology";

export const labGraph = topology
  .extend({ nodes: topology.shape.nodes.max(6), links: topology.shape.links.max(10) })
  .superRefine((a, ctx) => {
    try {
      analyzeFailure(a);
    } catch {
      ctx.addIssue({
        code: "custom",
        message: "Use unique nodes, known endpoints, one link per pair and a declared exit.",
      });
    }
  });
export type LabGraph = z.output<typeof labGraph>;
export const labReport = z.object({
  id: z.uuid(),
  state: z.enum(["booting", "wiring", "testing", "passed", "failed", "stopped", "expired"]),
  expires: z.number().int().positive(),
  ready: z.array(z.string().max(31)).max(6),
  checks: z
    .array(
      z.object({
        from: z.string().max(31),
        to: z.string().max(31),
        phase: z.enum(["baseline", "outage"]),
        expected: z.boolean(),
        received: z.number().int().min(0).max(3),
      }),
    )
    .max(40),
  cleaned: z.boolean(),
  error: z.string().max(200).optional(),
});
export type LabReport = z.output<typeof labReport>;
export function labPorts(graph: LabGraph) {
  const ports = new Map<string, number>();
  function side(node: string, index: number) {
    const port = (ports.get(node) ?? 1) + 1;
    ports.set(node, port);
    return {
      node,
      iface: `ether${port}`,
      udp: 26000 + index,
      address: `198.18.0.${Math.floor(index / 2) * 4 + 1 + (index % 2)}`,
    };
  }
  return graph.links.map(({ from, to }, i) => [side(from, i * 2), side(to, i * 2 + 1)] as const);
}

export function validateLabReport(id: string, graph: LabGraph, raw: unknown) {
  const r = labReport.parse(raw);
  const names = new Set(graph.nodes);
  if (id !== r.id || r.ready.some((n) => !names.has(n)) || new Set(r.ready).size !== r.ready.length)
    throw new Error("Runner identity mismatch.");
  const expected = new Map<string, boolean>();
  for (const { from, to } of graph.links) {
    for (const [a, b] of [
      [from, to],
      [to, from],
    ]) {
      expected.set(`baseline:${a}:${b}`, true);
      if (graph.failed.length)
        expected.set(`outage:${a}:${b}`, ![from, to].some((n) => graph.failed.includes(n)));
    }
  }
  for (const c of r.checks) {
    const key = `${c.phase}:${c.from}:${c.to}`;
    if (expected.get(key) !== c.expected || !expected.delete(key))
      throw new Error("Unexpected link evidence.");
  }
  if (
    r.state === "passed" &&
    (expected.size ||
      r.ready.length !== names.size ||
      r.checks.some((c) => c.expected !== c.received > 0))
  )
    throw new Error("Incomplete or contradictory lab evidence.");
  return r;
}
