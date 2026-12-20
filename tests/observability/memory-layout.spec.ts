import { expect, test } from "vite-plus/test";
import {
  analyze,
  layout,
  labelOffsets,
} from "../../ui/observability/pages/memory/memory-explorer/graph";

const nodes = Array.from({ length: 10 }, (_, i) => ({
  id: i + 1,
  name: `router-${i + 1}`,
  kind: i === 0 ? "project" : "device",
  mentions: 1,
  last_seen: 0,
}));
test("unrelated entities remain separate and their mobile map has room for labels", () => {
  const data = { nodes, edges: [] };
  const info = analyze(data);
  expect(info.clusters).toHaveLength(10);
  const positions = layout(nodes, 356, 490, false);
  expect(positions).toEqual(layout(nodes, 356, 490, false));
  expect(positions).not.toEqual(layout(nodes, 356, 490, true));
  for (const [id, p] of positions) {
    expect(p.x).toBeGreaterThan(40);
    expect(p.x).toBeLessThan(316);
    for (const [other, q] of positions)
      if (id !== other) expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(71);
  }
});
test("crowded captions move above their node and reserve space for the selected one", () => {
  const offsets = labelOffsets(
    nodes.slice(0, 3),
    (id) => ({ x: id * 18, y: 80 }),
    () => 5,
    (n) => n.name,
    2,
    undefined,
    true,
  );
  expect(offsets.get(2)).toBeGreaterThan(0);
  expect(offsets.get(1)).toBeLessThan(0);
  expect(offsets.has(3)).toBe(false);
});
test("the compact map keeps the center caption and looks beyond the first crowded nodes", () => {
  const offsets = labelOffsets(
    nodes,
    (id) => ({ x: id < 7 ? 50 : 100 * id, y: id < 7 ? id * 10 : 50 }),
    () => 8,
    (n) => n.name,
    undefined,
    undefined,
    false,
  );
  expect(offsets.has(1)).toBe(true);
  expect(offsets.has(10)).toBe(true);
  expect(offsets.size).toBeLessThanOrEqual(8);
});
test("the strongest edges and project links only include recorded relationships", () => {
  const edges = [
    { source: 1, target: 2, weight: 6 },
    { source: 1, target: 3, weight: 4 },
    { source: 4, target: 5, weight: 1 },
  ];
  const { matches, neighbors, clusters } = analyze({ nodes, edges });
  expect(edges.filter((e) => matches(e, "strong"))).toEqual(edges.slice(0, 2));
  expect(edges.filter((e) => matches(e, "project"))).toEqual(edges.slice(0, 2));
  expect(neighbors.get(2)?.get(1)).toBe(6);
  expect(clusters.map(([, members]) => members.length)).toEqual([3, 2, 1, 1, 1, 1, 1]);
});
