import { it, expect } from "vite-plus/test";
import { labGraph, labPorts, validateLabReport } from "../src/automation/chr";
const graph = labGraph.parse({
  nodes: ["left", "right"],
  exit: "right",
  failed: ["right"],
  links: [{ from: "left", to: "right" }],
});
it("reserves management ports and validates complete directed evidence", () => {
  const id = crypto.randomUUID();
  expect(labPorts(graph)[0].map((e) => e.iface)).toEqual(["ether2", "ether2"]);
  const checks = ["baseline", "outage"].flatMap((phase) =>
    graph.nodes.map((from, i) => ({
      from,
      to: graph.nodes[1 - i],
      phase,
      expected: phase === "baseline",
      received: phase === "baseline" ? 3 : 0,
    })),
  );
  const report = {
    id,
    state: "passed",
    expires: Date.now(),
    ready: graph.nodes,
    checks,
    cleaned: true,
  };
  expect(validateLabReport(id, graph, report).state).toBe("passed");
  for (const invalid of [
    checks.slice(1),
    [...checks, checks[0]],
    checks.map((c) => ({ ...c, received: 1 })),
  ])
    expect(() => validateLabReport(id, graph, { ...report, checks: invalid })).toThrow();
  expect(() => validateLabReport(crypto.randomUUID(), graph, report)).toThrow();
  expect(() =>
    labGraph.parse({ ...graph, nodes: ["left", "right", "a", "b", "c", "d", "e"] }),
  ).toThrow();
  expect(() => labGraph.parse({ ...graph, failed: ["none"] })).toThrow();
  expect(() =>
    labGraph.parse({ ...graph, links: [...graph.links, { from: "right", to: "left" }] }),
  ).toThrow(/one link per pair/);
});
