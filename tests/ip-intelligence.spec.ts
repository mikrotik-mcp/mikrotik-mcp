import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

const lookupMock = vi.hoisted(() => vi.fn());
vi.mock("../src/core/ip-location", () => ({ lookupIpLocation: lookupMock }));
let lookup: typeof import("../src/core/ip-intelligence").lookupIpIntelligence;
beforeEach(async () => {
  vi.resetModules();
  lookupMock.mockReset();

  lookup = (await import("../src/core/ip-intelligence")).lookupIpIntelligence;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const payload = {
  ip: "1.1.1.1",
  isp: { asn: "AS13335", org: "Example" },
  risk: { is_vpn: false, risk_score: 0 },
  future: { unknown: null, list: [1, "new"], empty: {} },
};

test("retains complete independent payloads and caches/coalesces duplicate lookups", async () => {
  lookupMock.mockResolvedValue({ city: payload, asn: payload });
  const [report, joined] = await Promise.all([
    lookup({ ip: "1.1.1.1" }),
    lookup({ ip: "1.1.1.1" }),
  ]);
  expect(report.providers.city.data).toEqual(payload);
  expect(report.providers.asn.data).toEqual(payload);
  expect(joined).toEqual({ ...report, cached: true });
  expect((await lookup({ ip: "1.1.1.1" })).cached).toBe(true);
  expect(lookupMock).toHaveBeenCalledExactlyOnceWith("1.1.1.1");
  expect(report.expiresAt - report.lookedUpAt).toBeGreaterThanOrEqual(300_000);
});

test("private and special addresses stay local; input cannot select arbitrary destinations", async () => {
  for (const ip of [
    "10.0.0.1",
    "127.0.0.1",
    "100.64.1.1",
    "192.168.1.1",
    "::1",
    "fd00::1",
    "fe80::1",
    "::ffff:10.1.1.1",
    "224.0.0.1",
  ]) {
    const report = await lookup({ ip });
    expect(report.public).toBe(false);
    expect(report.providers.city.status).toBe("skipped");
    expect(report.providers.asn.status).toBe("skipped");
  }
  for (const ip of [
    "localhost",
    "https://1.1.1.1",
    "1.1.1.1/24",
    "1.1.1.1:443",
    "1.1.1.1; /system reset",
    "999.1.1.1",
  ])
    await expect(lookup({ ip })).rejects.toThrow();
  expect(lookupMock).not.toHaveBeenCalled();
});

test("canonical IPv6 URLs, expiry and shorter partial-failure cache", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
  lookupMock.mockResolvedValue({ city: null, asn: payload });
  const report = await lookup({ ip: "2606:4700:0000:0000:0000:0000:0000:1111" });
  expect(lookupMock).toHaveBeenCalledWith("2606:4700::1111");
  expect(report.providers.city.status).toBe("error");
  expect(report.providers.asn.data).toEqual(payload);
  expect(report.expiresAt).toBe(31_000);
  clock.mockReturnValue(30_000);
  expect((await lookup({ ip: "2606:4700::1111" })).cached).toBe(true);
  clock.mockReturnValue(31_000);
  lookupMock.mockImplementation(async () => ({ city: payload, asn: payload }));
  expect((await lookup({ ip: "2606:4700::1111" })).cached).toBe(false);
  expect(lookupMock).toHaveBeenCalledTimes(2);
});

test("limits distinct concurrent lookups but still joins duplicate requests", async () => {
  const finish: ((response: { city: object; asn: object }) => void)[] = [];
  lookupMock.mockImplementation(
    () => new Promise<{ city: object; asn: object }>((resolve) => finish.push(resolve)),
  );
  const pending = ["1.1.1.1", "8.8.8.8", "9.9.9.9", "8.8.4.4"].map((ip) => lookup({ ip }));
  await expect(lookup({ ip: "1.0.0.1" })).rejects.toThrow("capacity");
  const joined = lookup({ ip: "1.1.1.1" });
  expect(lookupMock).toHaveBeenCalledTimes(4);
  for (const resolve of finish) resolve({ city: payload, asn: payload });
  await Promise.all(pending);
  expect((await joined).cached).toBe(true);
});

test("MCP tool is host-only, read-only and uses local databases", async () => {
  const { ipIntelligenceTools } = await import("../src/tools/ip-intelligence");
  const tool = ipIntelligenceTools[0];
  expect(tool.name).toBe("lookup_ip_intelligence");
  expect(tool.noDevice).toBe(true);
  expect(tool.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
  lookupMock.mockImplementation(async () => ({ city: payload, asn: payload }));
  const output = await tool.handler({ ip: "1.1.1.1" }, { info: vi.fn(), error: vi.fn() });
  expect(JSON.parse(output as string).providers.city.data).toEqual(payload);
});
test("full successes expire after five minutes and cache evicts old entries at its limit", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
  lookupMock.mockImplementation(async () => ({ city: payload, asn: payload }));
  await lookup({ ip: "1.1.1.1" });
  clock.mockReturnValue(301_000);
  expect((await lookup({ ip: "1.1.1.1" })).cached).toBe(false);
  for (let index = 0; index < 256; index++) await lookup({ ip: `8.8.4.${index}` });
  expect((await lookup({ ip: "1.1.1.1" })).cached).toBe(false);
  expect(lookupMock).toHaveBeenCalledTimes(259);
});

test("dashboard lookup validates method, origin, body limit and literal before fetching", async () => {
  const { ipIntelligenceRoutes } = await import("../src/observability/ip-intelligence-routes");
  const url = new URL("http://dashboard/api/ip-intelligence");
  const request = (body: string, headers = {}) =>
    ipIntelligenceRoutes(new Request(url, { method: "POST", headers, body }), url);
  expect((await ipIntelligenceRoutes(new Request(url), url))?.status).toBe(405);
  expect((await request("{}", { origin: "https://external.test" }))?.status).toBe(403);
  expect((await request("x".repeat(513)))?.status).toBe(413);
  expect((await request("bad"))?.status).toBe(400);
  expect((await request('{"ip":"localhost"}'))?.status).toBe(400);
  expect(lookupMock).not.toHaveBeenCalled();
  lookupMock.mockImplementation(async () => ({ city: payload, asn: payload }));
  const response = await request('{"ip":"1.1.1.1"}');
  expect(response?.headers.get("cache-control")).toBe("no-store");
  expect(await response?.json()).toMatchObject({ providers: { asn: { data: payload } } });
});
