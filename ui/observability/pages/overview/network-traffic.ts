import type { TopoNode, TopologyPayload, FlowTimelinePayload } from "../../types";
import { flowAddress } from "../../routing/overview-context";

export const models = ["router", "server", "laptop", "phone", "generic"] as const;
export type Model = (typeof models)[number];

export function deviceModel(node: TopoNode): Model {
  // The virtual lab advertises identical CHR boards. These are visual roles only.
  if (node.kind === "neighbor" && node.board === "CHR") {
    switch (node.label) {
      case "Studio":
        return "laptop";
      case "Media":
        return "phone";
      case "Office":
        return "server";
    }
  }
  const description = [node.board, node.platform, node.identity, node.label].join(" ");
  if (/iphone|android|pixel |galaxy|phone|mobile/i.test(description)) return "phone";
  if (/laptop|notebook|macbook|thinkpad|surface pro/i.test(description)) return "laptop";
  if (/server|poweredge|proliant|rack|\bnas\b/i.test(description)) return "server";
  return node.kind === "device" || /router|mikrotik|routeros|\bchr\b|\bCCR\d/i.test(description)
    ? "router"
    : "generic";
}

export interface Traffic {
  sent: number;
  received: number;
}
// The illustration has six numbered ports. An unlabelled bridge cannot
// establish which physical socket carried a sample.
export function activePorts(topology: TopologyPayload, rates: Map<string, Traffic> | undefined) {
  const mask = new Map<string, number>();
  if (!rates) return mask;
  for (const edge of topology.edges) {
    const port = /^ether([1-6])$/i.exec(edge.interface ?? "");
    const traffic = rates.get(edge.to);
    if (!port || !traffic || traffic.sent + traffic.received <= 0) continue;
    mask.set(edge.from, (mask.get(edge.from) ?? 0) | (1 << (Number(port[1]) - 1)));
  }
  return mask;
}

// The conversations report folds both directions. Timeline keys preserve source → destination.
// Only project client counters onto an unambiguous single uplink, never an inferred transit path.
export function endpointTraffic(topology: TopologyPayload, data: FlowTimelinePayload) {
  const rates = new Map<string, Traffic>();
  const bucket = data.buckets.at(-1);
  if (data.error || !bucket || data.bucketMs <= 0) return rates;
  const peers = new Map<string, number>();
  for (const { from, to } of topology.edges) {
    for (const a of [from, to]) {
      peers.set(a, (peers.get(a) ?? 0) + 1);
    }
  }
  const byIP = new Map<string, Traffic>();
  for (const node of topology.nodes) {
    if (node.kind !== "neighbor" || node.reachable === false || peers.get(node.id) !== 1) continue;
    const ip = flowAddress(node, topology.nodes);
    if (!ip) continue;
    const entry = { sent: 0, received: 0 };
    byIP.set(ip, entry);
    rates.set(node.id, entry);
  }
  for (const [key, bytes] of Object.entries(bucket.series)) {
    const [src, dst] = key.split(" → ");
    if (!src || !dst || src === dst || !Number.isFinite(bytes) || bytes <= 0) continue;
    if (/^((22[4-9]|23\d)\.|255\.255\.255\.255$|ff[0-9a-f]{2}:)/i.test(dst)) continue;
    const sender = byIP.get(src),
      receiver = byIP.get(dst);
    const rate = (bytes * 1000) / data.bucketMs;
    if (sender) sender.sent += rate;
    if (receiver) receiver.received += rate;
  }
  return rates;
}
