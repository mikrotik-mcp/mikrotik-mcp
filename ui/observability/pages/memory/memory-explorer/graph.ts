import type { Entity } from "./shared";

export interface Edge {
  source: number;
  target: number;
  weight: number;
}
export interface Graph {
  nodes: Entity[];
  edges: Edge[];
}
export type Point = { x: number; y: number };

/** Weighted label propagation. Ties use stable database ids so a refresh doesn't shuffle colours. */
export function analyze({ nodes, edges }: Graph) {
  const neighbors = new Map(nodes.map((n) => [n.id, new Map<number, number>()]));
  for (const e of edges) {
    for (const [a, b] of [
      [e.source, e.target],
      [e.target, e.source],
    ]) {
      const row = neighbors.get(a);
      if (row && a !== b && neighbors.has(b)) row.set(b, (row.get(b) ?? 0) + e.weight);
    }
  }
  const labels = new Map(nodes.map((n) => [n.id, n.id]));
  const ids = [...labels.keys()].sort((a, b) => a - b);
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (const id of ids) {
      const weights = new Map<number, number>();
      for (const [other, weight] of neighbors.get(id)!) {
        const label = labels.get(other)!;
        weights.set(label, (weights.get(label) ?? 0) + weight);
      }
      const best = [...weights].sort(([a, x], [b, y]) => y - x || a - b)[0];
      if (best && best[0] !== labels.get(id)) {
        labels.set(id, best[0]);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const groups = new Map<number, Entity[]>();
  for (const node of nodes) {
    const key = labels.get(node.id)!;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(node);
  }
  const clusters = [...groups].sort((a, b) => b[1].length - a[1].length);
  const projects = new Set(
    nodes
      .filter(
        (n) =>
          n.kind === "project" || (n.mentions >= 3 && /^[\p{L}][\p{L}\d _-]{3,29}$/u.test(n.name)),
      )
      .map((n) => n.id),
  );
  const project = (id: number) =>
    projects.has(id)
      ? id
      : [...neighbors.get(id)!]
          .filter(([key]) => projects.has(key))
          .sort((a, b) => b[1] - a[1])[0]?.[0];
  const membership = new Map(ids.map((id) => [id, project(id)]));
  const median =
    edges.map((e) => e.weight).sort((a, b) => a - b)[Math.floor(edges.length / 2)] ?? 0;
  function matches(e: Edge, mode: string) {
    if (mode === "strong") return e.weight >= median;
    if (mode === "cluster") return labels.get(e.source) === labels.get(e.target);
    if (mode === "project")
      return (
        membership.get(e.source) !== undefined &&
        membership.get(e.source) === membership.get(e.target)
      );
    return true;
  }
  return { clusters, labels, neighbors, matches };
}

/** Fit ranked entities on an elliptical golden-angle spiral, or in concentric bands. */
export function layout(
  nodes: Entity[],
  width: number,
  height: number,
  radial: boolean,
  edges: Edge[] = [],
) {
  const marginX = Math.min(width * 0.155, 78),
    marginY = Math.min(height * 0.18, 82);
  const rx = width / 2 - marginX,
    ry = height / 2 - marginY;
  const positions = new Map<number, Point>();
  const rings = Math.max(1, Math.ceil((Math.sqrt(1 + (4 * (nodes.length - 1)) / 3) - 1) / 2));
  nodes.forEach((node, i) => {
    let r = Math.sqrt(i / Math.max(1, nodes.length - 1)),
      angle = i * 2.39996323 + 0.35;
    if (radial && i > 0) {
      const band = Math.ceil((Math.sqrt(1 + (4 * i) / 3) - 1) / 2);
      const start = 1 + 3 * (band - 1) * band;
      angle =
        ((i - start) * 2 * Math.PI) / Math.min(6 * band, nodes.length - start) -
        Math.PI / 2 +
        0.24 * band;
      r = band / rings;
    }
    positions.set(node.id, {
      x: width / 2 + rx * r * Math.cos(angle),
      y: height / 2 + ry * r * Math.sin(angle),
    });
  });
  // Relax crowded labels once per snapshot. Keep radial bands fixed and never invent edges.
  if (!radial && nodes.length > 1 && nodes.length <= 100) {
    const points = [...positions.values()];
    const gap = Math.min(134, Math.sqrt((4 * rx * ry) / nodes.length) * 0.98);
    for (let pass = 0; pass < 40; pass++) {
      if (pass < 24)
        for (const edge of edges) {
          const a = positions.get(edge.source),
            b = positions.get(edge.target);
          if (!a || !b) continue;
          const dx = (b.x - a.x) * 0.04,
            dy = (b.y - a.y) * 0.04;
          a.x += dx;
          a.y += dy;
          b.x -= dx;
          b.y -= dy;
        }
      for (const [i, a] of points.entries()) {
        for (let j = 0; j < i; j++) {
          const b = points[j];
          const dx = a.x - b.x,
            dy = a.y - b.y;
          const distance = Math.hypot(dx, dy);
          if (!distance || distance >= gap) continue;
          const push = ((gap - distance) * 0.5) / distance;
          a.x += dx * push;
          a.y += dy * push;
          b.x -= dx * push;
          b.y -= dy * push;
        }
      }
      for (const p of points) {
        p.x = Math.min(width - marginX, Math.max(marginX, p.x));
        p.y = Math.min(height - marginY, Math.max(marginY - 15, p.y));
      }
    }
  }
  return positions;
}

/** Reserve the selected caption first. Keep other labels clear of nodes and each other. */
export function labelOffsets(
  nodes: Entity[],
  point: (id: number) => Point,
  radius: (node: Entity) => number,
  label: (node: Entity) => string,
  selected: number | undefined,
  adjacent: Map<number, number> | undefined,
  all: boolean,
) {
  const occupied = nodes.map((n) => ({ ...point(n.id), w: radius(n), h: radius(n) }));
  const offsets = new Map<number, number>();
  const priority = (n: Entity) => (n.id === selected ? 0 : adjacent?.has(n.id) ? 1 : 2);
  for (const n of [...nodes].sort((a, b) => priority(a) - priority(b))) {
    if (!all && offsets.size >= 8 && priority(n) === 2) break;
    const p = point(n.id);
    const w = label(n).length * 3.8 + 3;
    for (const dy of [radius(n) + 17, -radius(n) - 9]) {
      const y = p.y + dy - 4;
      const blocked = occupied.some(
        (b) => Math.abs(b.x - p.x) < b.w + w && Math.abs(b.y - y) < b.h + 9,
      );
      if (blocked && (dy > 0 || n.id !== (selected ?? nodes[0].id))) continue;
      occupied.push({ x: p.x, y, w, h: 9 });
      offsets.set(n.id, dy);
      break;
    }
  }
  return offsets;
}

/** Use the theme's categorical colours for nodes, cluster keys and timeline lanes. */
export const palette = Array.from({ length: 10 }, (_, i) => `var(--entity-${i + 1})`);
const kinds = [
  "device",
  "person",
  "project",
  "tech",
  "file",
  "service",
  "concept",
  "router",
  "theme",
];
export function kindColor(kind: string) {
  const index = kinds.indexOf(kind.toLowerCase());
  return index < 0 ? palette[9] : palette[index];
}
