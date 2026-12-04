import { beforeEach, expect, test, vi } from "vite-plus/test";
import { MikrotikConfigSchema } from "../../src/config";
import { setConfig } from "../../src/core/runtime";
import { proxySessionRoutes } from "../../src/observability/proxy-sessions";
import type { ProxyUsageStore } from "../../src/observability/proxy-usage-history";

const { access, report } = vi.hoisted(() => ({ access: vi.fn(), report: vi.fn() }));
vi.mock("../../src/core/scoped-access", () => ({ assertDeviceAccess: access }));
const store = { sessions: { report } } as unknown as ProxyUsageStore;
function request(query: string, method = "GET", db: ProxyUsageStore | null = store) {
  const url = new URL(`http://dashboard.local/api/proxy-sessions?${query}`);
  return proxySessionRoutes(new Request(url, { method }), url, db ?? undefined);
}

beforeEach(() => {
  vi.resetAllMocks();
  setConfig(
    MikrotikConfigSchema.parse({
      defaultDevice: "home",
      devices: {
        home: {
          socks5: {
            containerName: "gate",
            accessDirectory: "/disk/socks",
            publicHost: "example.net",
            publicPort: 1080,
          },
          whatsapp: {
            containerName: "wa",
            publicHost: "example.net",
            accessDirectory: "/disk/wa",
            usageDirectory: "/disk/usage",
          },
          mtproxy: {
            apiUrl: "https://127.0.0.1:9444",
            tokenFrom: "file:/tmp/example",
            usageMetrics: true,
          },
        },
        spare: {},
        offline: { disabled: true },
      },
    }),
  );
  report.mockReturnValue({ status: "collecting", rows: [], total: 0, sampledAt: 123 });
});

test.each([
  ["socks5", "list_socks5_user_access"],
  ["mtproxy", "list_mtproxy_users"],
  ["whatsapp", "list_whatsapp_user_access"],
])(
  "authorizes a %s audit before looking up any session or location",
  async (protocol, requiredTool) => {
    const query = `device=home&protocol=${protocol}&limit=3&offset=2`;
    access.mockImplementation((_devices, tool) => {
      if (tool === requiredTool) throw new Error("forbidden");
    });
    const denied = request(query);
    expect(denied?.status).toBe(403);
    expect(denied?.headers.get("cache-control")).toContain("no-store");
    expect(await denied?.json()).not.toHaveProperty("rows");
    expect(report).not.toHaveBeenCalled();
    access.mockReset();
    const response = request(query);
    expect(response?.status).toBe(200);
    expect(response?.headers.get("cache-control")).toContain("no-store");
    expect(await response?.json()).toEqual({
      status: "collecting",
      rows: [],
      total: 0,
      sampledAt: 123,
    });
    expect(access).toHaveBeenCalledWith(["home"], requiredTool, "READ");
    expect(report).toHaveBeenCalledWith("home", protocol, true, 3, 2);
  },
);

test("validates the requested route, device, method and page bounds before serving session records", () => {
  const base = "device=home&protocol=socks5";
  for (const query of [
    "protocol=socks5",
    "device=home",
    "device=home&protocol=other",
    `${base}&limit=0`,
    `${base}&limit=9999999`,
    `${base}&offset=-1`,
    `${base}&limit=1.5`,
    `${base}&offset=nan`,
  ]) {
    expect(request(query)?.status).toBe(400);
  }
  for (const device of ["missing", "offline"]) {
    expect(request(`device=${device}&protocol=socks5`)?.status).toBe(404);
  }
  expect(request(base, "POST")?.status).toBe(405);
  expect(request(base, "GET", null)?.status).toBe(503);
  const other = new URL("http://dashboard.local/api/proxy-usage");
  expect(proxySessionRoutes(new Request(other), other, store)).toBeNull();
  expect(report).not.toHaveBeenCalled();
  request("device=spare&protocol=socks5");
  expect(report).toHaveBeenCalledWith("spare", "socks5", false, 50, 0);
});
