import { expect, test, vi } from "vite-plus/test";
import { labs } from "../../src/network-lab";
import { api } from "../../ui/observability/services/api";
import { sources } from "../../ui/observability/pages/network-lab/sources";
vi.mock("../../ui/observability/services/api", () => ({
  api: vi.fn(),
  postJson: vi.fn(async (_path: string, { channel }: { channel: string }) => {
    const frame = {
      at: Date.now(),
      interfaces: [{ name: "bridge", running: true, rx: 10, tx: 20 }],
      reachable: true,
      gaps: [],
      cpu: 25,
    };
    const inventory = { nodes: [{ name: "bridge", kind: "Interface", requires: [] }], skipped: 0 };
    return {
      device: "east",
      data:
        channel === "identity"
          ? {
              observations: [
                { ip: "192.0.2.1", path: "IP Cloud", at: Date.now(), provider: "local" },
              ],
              missing: [],
            }
          : channel === "scripts"
            ? { inspections: [] }
            : channel === "frame"
              ? frame
              : channel === "inventory"
                ? inventory
                : undefined,
    };
  }),
}));

const at = Date.now();
const job = {
  source: "east",
  destination: "west",
  name: "exit",
  connectionCount: 1,
  durationSeconds: 5,
  reportIntervalSeconds: 1,
  protocol: "tcp",
  direction: "both",
  localTxBps: 5e6,
  remoteTxBps: 5e6,
};
const fact = {
  id: 1,
  entityName: "east",
  key: "uplink",
  kind: "fact",
  content: "fiber",
  source: "operator",
  confidence: 0.9,
  verifiedAt: null,
  expiresAt: null,
  supersededBy: null,
  updatedAt: at,
  revision: 1,
};
const responses: Record<string, unknown> = {
  "/api/devices": { devices: [{ name: "east" }], defaultDevice: "east" },
  "/api/flight-recorder": {
    recorder: {
      samples: [0, 1, 2].map((n) => ({
        at: at + n * 60000,
        cpu: 20,
        reachable: true,
        gaps: [],
        interfaces: [{ name: "bridge", running: n < 2, rx: n * 100, tx: n * 50 }],
      })),
      events: [],
    },
  },
  "/api/events": {
    events: [
      {
        tool: "list_routes",
        ts: at - 100,
        durationMs: 20,
        isError: false,
        risk: "READ",
        device: "east",
      },
    ],
  },
  "/api/lab-activity": [],
  "/api/bandwidth": {
    devices: ["east", "west"],
    concurrency: 2,
    jobs: [job],
    runs: [
      {
        status: "ok",
        startedAt: at - 5000,
        finishedAt: at,
        job,
        samples: [1, 2, 4, 5].map((seconds) => ({
          seconds,
          rxBps: seconds < 3 ? 4e6 : 0,
          txBps: null,
        })),
      },
    ],
  },
  "/api/alerts": { active: [{ id: "cpu", subject: "east", severity: "warning", since: at }] },
  "/api/client-checks": [
    {
      label: "guest",
      runs: [
        {
          receivedAt: at,
          path: "WireGuard",
          idleMs: [30],
          loadedMs: [45],
          family: "IPv6",
          errors: [],
        },
      ],
    },
  ],
  "/api/memory/facts": { items: [fact] },
  "/api/memory/facts/1/history": [{ fact, changedAt: at, action: "created" }],
  "/api/service-contracts": { contracts: [{ id: "dns" }] },
  "/api/service-contracts/history": {
    runs: [{ startedAt: at, checks: [{ target: "resolver", status: "pass", durationMs: 25 }] }],
  },
  "/api/service-routing": {
    policies: [
      {
        id: "x",
        state: "active",
        name: "media",
        host: "example.test",
        family: "ipv4",
        tables: ["west"],
        primary: "west",
        samples: [{ at, table: "west", state: "pass", elapsedMs: 70 }],
      },
    ],
  },
};
test.each(Object.keys(sources))("saved evidence fits the analyzer · %s", async (id) => {
  vi.mocked(api).mockImplementation(async (path) => {
    const route = path.split("?")[0].replace("/api/lab-events", "/api/events");
    if (!Object.hasOwn(responses, route)) throw new Error(route);
    return structuredClone(responses[route]);
  });
  const input = await sources[id].load(new AbortController().signal, "east");
  const report = labs.find((l) => l.id === id)!.run(input);
  expect(report.title).toBeTruthy();
  if (id === "compare_network_experiments") expect(report.rows[0][2]).toBeNull();
  if (id === "analyze_tunnel_performance")
    expect(report.chart?.series[0].values).toEqual([4, 4, null, 0, 0]);
});
