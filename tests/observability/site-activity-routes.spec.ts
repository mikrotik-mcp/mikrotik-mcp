import { test, vi, expect } from "vite-plus/test";
import { siteActivityRoutes } from "../../src/observability/site-activity-routes";
const entries = vi.hoisted(() => vi.fn());
vi.mock("../../src/observability/site-address-lists", () => ({ siteAddressEntries: entries }));
vi.mock("../../src/observability/site-activity-collector", () => ({ SITE_DNS_PORT: 5300 }));
const store = {
  setPolicy: vi.fn(),
  policy: () => ({ enabled: true }),
  endpoints: () => [
    { router: "lab", ip: "10.0.0.1" },
    { router: "lab", ip: "10.0.0.2" },
    { router: "other", ip: "10.0.0.3" },
  ],
  visits: vi.fn(() => [
    { client: "10.0.0.1", owner: '=bad"formula', firstSeen: 1, lastSeen: 2, bytes: null },
  ]),
};
const send = (path: string, method = "GET", input?: unknown) => {
  const url = new URL(`http://localhost/api/site-activity${path}`);
  return siteActivityRoutes(
    new Request(url, { method, body: JSON.stringify(input) }),
    url,
    store as never,
    false,
    ["lab"],
  );
};
test("policy and filters validate accounts, time windows and methods", async () => {
  const url = new URL("http://localhost/api/site-activity");
  expect((await siteActivityRoutes(new Request(url), url))?.status).toBe(503);
  for (const path of ["", "/policy", "/live"]) expect((await send(path, "POST"))?.status).toBe(405);
  for (const path of ["?client=abc", "?offset=-1", "?from=2&to=1"])
    expect((await send(path))?.status).toBe(400);
  const policy = { enabled: true, owners: ["alice", "alice"], until: null, device: "lab" };
  for (const data of [null, { ...policy, device: 2 }, { ...policy, device: "unknown" }])
    expect((await send("/policy", "PUT", data))?.status).toBe(400);
  expect((await send("/policy", "PUT", policy))?.status).toBe(200);
  expect(store.setPolicy).toHaveBeenCalledWith({ ...policy, owners: ["alice"] });
});
test("CSV export escapes formulas and never silently drops unavailable address filters", async () => {
  entries.mockResolvedValue([{ row: { list: "local" }, low: 167772161n, high: 167772161n }]);
  const path = "/export?sourceList=local&destinationList=remote";
  const response = await send(path);
  expect(await response?.text()).toContain("'=bad" + '""formula');
  expect(store.visits).toHaveBeenCalledWith(
    expect.objectContaining({ sourceMatches: [["lab", "10.0.0.1"]], destinationMatches: [] }),
    0,
    10000,
  );
  entries.mockRejectedValue(new Error("offline"));
  expect((await send(path))?.status).toBe(503);
  expect((await send("/export"))?.status).toBe(200);
});
