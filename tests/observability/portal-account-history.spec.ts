import { test, vi, expect } from "vite-plus/test";
import { Database } from "../_stubs/sqlite";
import { portalAccountHistory } from "../../src/observability/portal-account-history";
import type { PortalHistoryStores } from "../../src/observability/portal-account-history";
import { initializeWireguardHistory } from "../../src/observability/portal-wireguard-history";
vi.mock("../../src/core/runtime", () => ({
  getDevice: () => ({
    mtproxy: {},
    socks5: { accessDirectory: "test" },
    whatsapp: { usageDirectory: "test" },
  }),
}));
vi.mock("../../src/core/scoped-access", () => ({ assertDeviceAccess: vi.fn() }));
vi.mock("../../src/observability/geo", () => ({
  getIpGeo: () => ({ country: "Germany", city: "Berlin", countryCode: "de" }),
}));
vi.mock("../../src/observability/proxy-usage", () => ({ assertUsageReadable: vi.fn() }));
vi.mock("../../src/observability/openvpn-history", () => ({ OPENVPN_HISTORY_INTERVAL: 30000 }));
const db = new Database(":memory:");
vi.mock("../../src/proxy-portal/account-storage", () => ({
  withAccountDb: (fn: (db: Database) => unknown) => fn(db),
}));
const now = 86400000;
test("WireGuard history isolates devices, scopes accounts and separates stale samples from closed sessions", async () => {
  try {
    initializeWireguardHistory(db as never);
    db.run(
      "CREATE TABLE portal_wg_usage (device,username,day,down,up); INSERT INTO portal_wg_usage VALUES ('lab','alice',86400000,12,8),('other','bob',86400000,10,5)",
    );
    for (const [username, last, closed, ip] of [
      ["alice", now, 0, "192.0.2.1"],
      ["alice", now - 5000, 1, null],
      ["bob", now - 100000, 0, null],
    ] as const)
      db.query(
        "INSERT INTO portal_wg_interval(device,username,peer,ip,started,lastSeen,closed,down,up) VALUES ('lab',?,'p',?, ?,?,?,12,8)",
      ).run(username, ip, last - 1000, last, closed);
    const read = (user: string | null) =>
      portalAccountHistory("lab", "wireguard", user, 2, 0, {}, now);
    expect((await read(null)).rows.map((r) => r.status)).toEqual(["observed", "ended", "unknown"]);
    expect(await read("alice")).toMatchObject({
      total: 2,
      rows: [{ city: "Berlin" }, { city: null }],
      series: [{ downloadBytes: 12 }],
    });
    expect(await read("bob")).toMatchObject({ status: "waiting", series: [] });
  } finally {
    db.close();
  }
});
test("OpenVPN distinguishes interrupted and stale records without inventing traffic", async () => {
  const sessions = [
    {
      ended: null,
      lastSeen: now,
      city: "Berlin",
      ip: "1",
      country: "Germany",
      countryCode: "DE",
      downloadBytes: 0,
      uploadBytes: 3,
    },
    { ended: null, lastSeen: 0 },
    { ended: 1, uncertain: true },
    { ended: 2 },
  ];
  for (const last of [0, now]) {
    const openvpn = {
      seriesForAccount: () => ({ available: true, series: [] }),
      report: () => ({ coverage: { last }, totals: { connections: 4 }, sessions }),
    };
    const result = await portalAccountHistory(
      "lab",
      "openvpn",
      last ? "alice" : null,
      2,
      0,
      { openvpn } as unknown as PortalHistoryStores,
      now,
    );
    expect(result.status).toBe(last ? "collecting" : "unavailable");
    expect(result.rows.map((r) => r.status)).toEqual([
      "active",
      "unknown",
      "interrupted",
      "closed",
    ]);
    expect(result.rows.map((r) => r.download)).toEqual([0, null, null, null]);
  }
});
test.each(["socks5", "mtproxy", "whatsapp"] as const)(
  "%s retains optional location fields",
  async (protocol) => {
    const report = vi.fn(() => ({
      total: 2,
      status: "collecting",
      rows: [{}, { location: { city: "Paris", country: "France", countryCode: "fr" } }],
    }));
    const usage = {
      namedAccountSeries: () => ({ available: true, series: [] }),
      sessions: { report },
    };
    expect((await portalAccountHistory("lab", protocol, null, 2, 0, {}, now)).status).toBe(
      "unavailable",
    );
    for (const user of ["alice", null])
      expect(
        (
          await portalAccountHistory(
            "lab",
            protocol,
            user,
            2,
            0,
            { usage } as unknown as PortalHistoryStores,
            now,
          )
        ).rows,
      ).toMatchObject([{ city: null }, { city: "Paris" }]);
    expect(report.mock.calls[0]).toMatchObject([
      "lab",
      protocol,
      true,
      expect.any(Number),
      0,
      now,
      { username: "alice" },
    ]);
  },
);
