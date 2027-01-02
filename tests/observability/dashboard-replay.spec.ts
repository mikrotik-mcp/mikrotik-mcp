import { describe, expect, it } from "vite-plus/test";
import {
  observe,
  timeline,
  advice,
  draft,
  gap,
  archive,
} from "../../ui/observability/app/observations";
import type { DevicesPayload, TopologyPayload } from "../../ui/observability/types";
import type { FlightRecord } from "../../src/flight-recorder/model";
const at = 1_800_000_000_000;
const fleet = {
  devices: [
    {
      name: "lab",
      status: {
        checkedAt: at,
        reachable: true,
        cpuLoad: 10,
        memUsedPct: 41,
        connectedHost: "private-host",
      },
      history: [{ ts: at - 30000, cpuLoad: 0, memUsedPct: 40, latencyMs: 1 }],
    },
  ],
} as DevicesPayload;
const graph = {
  generatedAt: at,
  nodes: [
    { id: "lab", label: "Lab" },
    { id: "n", label: "client-private" },
  ],
  edges: [{ from: "lab", to: "n" }],
} as TopologyPayload;
describe("Hybrid replay", () => {
  it("preserves zero, timestamps and identity across duplicate polling", () => {
    const a = observe(new Map(), fleet, graph, at + 500);
    expect(a.get("lab")?.[0]?.cpu).toBe(0);
    expect(a.get("lab")?.[1]).toMatchObject({ at, received: at + 500, links: 1 });
    expect(observe(a, fleet, graph, at + 2000)).toBe(a);
    expect(observe(a, fleet, graph, at + 3700000).get("lab")).toHaveLength(0);
    expect(observe(a, { ...fleet, devices: [] }, graph, at).size).toBe(0);
  });
  it("does not backfill a missing topology with a later live observation", () => {
    const a = observe(new Map(), fleet, { ...graph, generatedAt: at + 45000 }, at + 45000);
    expect(a.get("lab")!.at(-1)?.links).toBeUndefined();
  });
  it("keeps earlier incident samples and deduplicates overlaps", () => {
    const s = { at, cpu: 20, interfaces: [], gaps: [], reachable: true };
    const rows = archive(
      {
        intervalSeconds: 60,
        samples: [s],
        incidents: [{ samples: [s, { ...s, at: at - 60000 }] }],
      } as unknown as FlightRecord,
      at + 1000,
    );
    const merged = timeline(observe(new Map(), fleet, graph, at).get("lab")!, rows);
    expect(merged.map((s) => s.source)).toEqual(["Incident", "Health history", "Recorder"]);
    expect(merged.at(-1)?.cpu).toBe(20);
  });
  it("does not infer a trend across a gap or copy device names into prompts", () => {
    const s = observe(new Map(), fleet, graph, at).get("lab")![1]!;
    const next = { ...s, at: at + 300000, cpu: 52 };
    expect(gap(s, next)).toBe(true);
    expect(advice(next, s)).not.toContain("rose");
    expect(draft(s)).not.toMatch(/private|lab/);
    expect(draft(undefined)).toBe("");
  });
});
