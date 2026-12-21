import { test, vi, expect } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "./_stubs/sqlite";
import { createContext } from "../src/core/context";
import {
  analyzeOpenVpnUsage,
  clearOpenVpnGeoMemoryCache,
  enrichOpenVpnCallerIps,
  AnalyzeOpenVpnUsageSchema,
} from "../src/core/openvpn-analytics";
const dir = mkdtempSync(join(tmpdir(), "ovpn-cache-"));
vi.mock("bun:sqlite", () => import("./_stubs/sqlite"));
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: async () => "{}" }));
vi.mock("../src/core/scoped-access", () => ({ assertDeviceAccess: vi.fn() }));
vi.mock("../src/core/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/core/runtime")>()),
  resolveDeviceName: () => "edge",
  getConfig: () => ({ dashboard: { dbPath: join(dir, "events.db") } }),
}));
vi.mock("../src/core/ip-location", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/core/ip-location")>()),
  lookupIpLocation: async () => ({}),
}));
test("SQLite cache survives an in-memory reset and enriches only the requested device's history", async () => {
  vi.stubGlobal("Bun", {});
  try {
    const ctx = createContext(undefined, "edge");
    const analyze = (args: Record<string, unknown>) =>
      analyzeOpenVpnUsage(
        AnalyzeOpenVpnUsageSchema.parse({
          include_sessions: true,
          exclude_zero_traffic: false,
          ...args,
        }),
        ctx,
      );
    expect((await analyze({ from: "2026-01-01" })).report.summary.totalConnections).toBe(0);
    const lookup = vi.fn(async (ip: string) =>
      ip === "8.8.8.8"
        ? {
            city: null,
            asn: null,
            country: "Germany",
            country_code: "DE",
            region: "Hesse",
            continent: "Europe",
            timezone: "UTC",
            latitude: 50,
            longitude: 8,
            cityName: "Frankfurt",
            network: "8.8.8.0/24",
            asnNumber: 64500,
            asn_organization: "Example",
          }
        : {
            city: null,
            asn: null,
            cityName: "Berlin",
            network: undefined,
            country: undefined,
            country_code: undefined,
            region: undefined,
            continent: undefined,
            timezone: undefined,
            latitude: undefined,
            longitude: undefined,
            asnNumber: undefined,
            asn_organization: undefined,
          },
    );
    await enrichOpenVpnCallerIps(
      {
        pppActive: [
          {},
          ...["8.8.8.8", "8.8.8.8:443", "2001:4860:4860::8888", "invalid"].map((ip) => ({
            "caller-id": ip,
          })),
        ],
      },
      [],
      new Map(),
      { lookup },
    );
    expect(lookup).toHaveBeenCalledTimes(2);
    clearOpenVpnGeoMemoryCache();
    const db = new Database(join(dir, "openvpn-history.db"));
    try {
      db.run(
        "CREATE TABLE ovpn_history (device,user,id,ip,tunnel,started,ended,uptime,country,countryCode,asn,organization)",
      );
      for (const ip of ["8.8.8.8", "2001:4860:4860::8888", "10.0.0.1", ""])
        db.run(
          "INSERT INTO ovpn_history VALUES ('edge','a',?,?,'',1000,NULL,NULL,'Local','xx','AS123','Local ISP')",
          [ip, ip],
        );
      db.run("INSERT INTO ovpn_history VALUES ('other','b','b','','',1000,NULL,NULL,'','','','')");
    } finally {
      db.close();
    }
    const r = (await analyze({ all_time: true })).report;
    expect(r.sessions?.items).toHaveLength(4);
    expect(r.sessions?.items.find((s) => s.id === "8.8.8.8")).toMatchObject({
      city: "Frankfurt",
      asn: "AS64500",
    });
    expect(r.sessions?.items.find((s) => s.id === "2001:4860:4860::8888")).toMatchObject({
      city: "Berlin",
      asn: "AS123",
    });
    expect((await analyze({ until: "2026-01-01" })).report.users.map((u) => u.user)).toEqual(["a"]);
  } finally {
    vi.unstubAllGlobals();
    clearOpenVpnGeoMemoryCache();
    rmSync(dir, { recursive: true, force: true });
  }
});
