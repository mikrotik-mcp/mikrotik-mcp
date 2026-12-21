import { vi, test, expect } from "vite-plus/test";
import { bandwidthRoutes } from "../../src/observability/bandwidth-routes";
const saved = { id: "lab" };
const service = vi.hoisted(() => ({ launch: vi.fn(), jobs: vi.fn(() => [] as object[]) }));
vi.mock("../../src/bandwidth/inventory", () => ({
  bandwidthInventory: async (device: string) => ({ device }),
}));
vi.mock("../../src/bandwidth/service", async (orig) => {
  const { BandwidthError } = await orig<typeof import("../../src/bandwidth/service")>();
  return {
    BandwidthError,
    bandwidthAccess: vi.fn(),
    canReadBandwidth: () => true,
    bandwidthDevices: () => ["lab"],
    launchBandwidth: service.launch,
    preflightBandwidth: async () => ({ ok: true }),
    validateBandwidthJob: (job: object) => {
      if (!job) throw new BandwidthError("missing");
      return job;
    },
  };
});
const send = (path: string, data?: object) => {
  const url = new URL(`http://localhost/api/bandwidth${path}`);
  return bandwidthRoutes(
    new Request(url, { method: data ? "POST" : "GET", body: JSON.stringify(data) }),
    url,
    async () =>
      ({
        recover: vi.fn(),
        jobs: service.jobs,
        runs: () => [],
        job: (id: string) => (id === "lab" ? saved : null),
      }) as never,
  );
};
test("budget parsing and invalid cursors never launch a test", async () => {
  try {
    for (const [raw, expected] of [
      [undefined, null],
      ["bad", 0],
      ["-1", 0],
      ["50", 50],
    ] as const) {
      vi.stubEnv("MIKROTIK_BANDWIDTH_BUDGET_MBPS", raw);
      expect(await (await send(""))?.json()).toMatchObject({ budgetMbps: expected });
    }
  } finally {
    vi.unstubAllEnvs();
  }
  for (const path of ["/notifications?limit=101", "/options", "/options?device=other"])
    expect((await send(path))?.status).toBe(400);
  expect(await (await send("/options?device=lab"))?.json()).toEqual({ device: "lab" });
  expect((await send("/run"))?.status).toBe(405);
  expect((await send("/run", { id: "none" }))?.status).toBe(404);
  expect((await send("/run", { id: "lab" }))?.status).toBe(400);
  expect((await send("/preflight", { job: null }))?.status).toBe(400);
  expect(await (await send("/preflight", { job: saved }))?.json()).toEqual({ ok: true });
  service.jobs.mockReturnValueOnce(Array.from({ length: 100 }, () => saved));
  expect((await send("/save", { job: { id: "extra" } }))?.status).toBe(400);
  expect(service.launch).not.toHaveBeenCalled();
});
