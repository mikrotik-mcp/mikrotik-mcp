import { expect, test } from "vite-plus/test";
import { chartBuckets } from "../../ui/observability/pages/overview/chart-buckets";
import {
  activePorts,
  deviceModel,
  endpointTraffic,
} from "../../ui/observability/pages/overview/network-traffic";
import type { FlowTimelinePayload, TopoNode, TopologyPayload } from "../../ui/observability/types";

const client: TopoNode = {
  kind: "neighbor",
  ip: "192.0.2.2",
  label: "Studio",
  id: "a",
  configured: false,
  onboardable: true,
};
const map: TopologyPayload = {
  nodes: [client],
  edges: [{ from: "router", to: "a" }],
  server: "mcp",
  defaultDevice: "router",
  generatedAt: 0,
  stats: { devices: 1, neighbors: 1, onboardable: 1 },
};
const sample: FlowTimelinePayload = {
  bucketMs: 60000,
  keys: [],
  window: { from: 0, to: 120000 },
  buckets: [
    { ts: 0, series: { "192.0.2.2 → 192.0.2.1": 60000000 } },
    {
      ts: 60000,
      series: {
        "192.0.2.2 → 192.0.2.1": 1200,
        "192.0.2.1 → 192.0.2.2": 2400,
        "192.0.2.2 → 255.255.255.255": 1234,
        "192.0.2.2 → 239.0.0.1": 9000,
        other: 99,
      },
    },
  ],
};

test("uses the last bucket, keeps return traffic separate and ignores non-unicast totals", () => {
  expect(endpointTraffic(map, sample).get("a")).toEqual({ sent: 20, received: 40 });
  expect(endpointTraffic(map, { ...sample, error: "unavailable" }).size).toBe(0);
  expect(endpointTraffic(map, { ...sample, buckets: [] }).size).toBe(0);
});
test("only marks identified router ports with attributable traffic", () => {
  const rates = endpointTraffic(map, sample);
  expect(activePorts(map, rates).size).toBe(0);
  const labeled = { ...map, edges: [{ ...map.edges[0], interface: "ether4" }] };
  expect(activePorts(labeled, rates).get("router")).toBe(8);
  expect(activePorts(labeled, new Map([["a", { sent: 0, received: 0 }]])).size).toBe(0);
});
test("does not animate ambiguous addresses or multi-homed clients", () => {
  expect(endpointTraffic({ ...map, nodes: [client, { ...client, id: "b" }] }, sample).size).toBe(0);
  expect(
    endpointTraffic({ ...map, edges: [...map.edges, { from: "second", to: "a" }] }, sample).size,
  ).toBe(0);
});
test("distinguishes lab roles from discovered hardware", () => {
  expect(deviceModel(client)).toBe("generic");
  expect(
    ["Studio", "Office", "Media"].map((label) => deviceModel({ ...client, board: "CHR", label })),
  ).toEqual(["laptop", "server", "phone"]);
  expect(deviceModel({ ...client, board: "MikroTik" })).toBe("router");
  expect(deviceModel({ ...client, identity: "MacBook Pro" })).toBe("laptop");
  expect(deviceModel({ ...client, platform: "Android" })).toBe("phone");
  expect(deviceModel({ ...client, board: "PowerEdge" })).toBe("server");
});
test("keeps a one-way sample directional and never draws an ambiguous or down link", () => {
  const outbound = { ...sample, buckets: sample.buckets.slice(0, 1) };
  expect(endpointTraffic(map, outbound).get("a")).toEqual({ sent: 1000000, received: 0 });
  expect(endpointTraffic({ ...map, edges: [...map.edges, ...map.edges] }, outbound).size).toBe(0);
  expect(endpointTraffic({ ...map, nodes: [{ ...client, reachable: false }] }, outbound).size).toBe(
    0,
  );
  expect(endpointTraffic({ ...map, nodes: [] }, outbound).size).toBe(0);
  expect(
    endpointTraffic(map, {
      ...sample,
      buckets: [{ ts: 0, series: { "192.0.2.2 → 192.0.2.1": 0 } }],
    }).get("a"),
  ).toEqual({ sent: 0, received: 0 });
});
test("compares equal adjacent time spans and rejects missing samples", () => {
  const full = chartBuckets([1, 0, 4, 7], [10, 20, 30, 40], 10, true);
  expect(full.comparable).toBe(true);
  expect(full.rows.map((r) => r.previous)).toEqual([1, 0]);
  expect(chartBuckets([1, 4, 7, 9], [10, 30, 40, 50], 10, true).comparable).toBe(false);
  expect(chartBuckets([1, Number.NaN, 4, 7], [10, 20, 30, 40], 10, true).comparable).toBe(false);
});
