import { expect, test } from "vite-plus/test";
import {
  normalizeOpenVpnQuery,
  AnalyzeOpenVpnUsageSchema,
  computeOpenVpnUsageReport,
  buildOpenVpnAnalyticsCommand,
  formatOpenVpnUsageReport,
  parseRouterOpenVpnPayload,
  normalizeSessionHexId,
  parseAccountingUptimeSeconds,
} from "../src/core/openvpn-analytics";
import type {
  RawRouterOpenVpnPayload,
  LocalHistoryFallbackRow,
} from "../src/core/openvpn-analytics";
const clock = { date: "2026-02-02", time: "12:00:00", "gmt-offset": "invalid" };
const started = "2026-02-01 10:00:00";
const geo = {
  country: "Germany",
  countryCode: "DE",
  region: "Hesse",
  city: "Frankfurt",
  asn: "AS64500",
  asnNumber: 64500,
  asnOrganization: "Example",
  network: "192.0.2.0/24",
};
const geoByIp = new Map(
  Array.from(
    { length: 7 },
    (_, i) => [`192.0.2.${i}`, { ...geo, asnOrganization: `Example ${i}` }] as const,
  ),
);
const payload: RawRouterOpenVpnPayload = {
  clock,
  hasUserManager: true,
  umUsers: [{}, { name: "alice", comment: " account " }, { name: "off", disabled: "yes" }],
  pppSecrets: [
    {},
    { name: "alice", disabled: true },
    { name: "idle", disabled: "true", comment: "disabled" },
    { name: "new", comment: " " },
  ],
  umSessions: [
    {},
    { user: "unknown" },
    { user: "bob", started, active: "yes", download: 5 },
    { user: "carol", started, active: true, uptime: 20 },
    { user: "dave", started, "acct-session-id": "ff", ended: "bad", upload: -1, status: " " },
    { user: "eve", started: "bad", ended: started, download: "99999999999999999" },
    { user: "stale", started: "2025-01-01 00:00:00", ended: started },
    ...Array.from({ length: 7 }, (_, i) => ({
      user: "alice",
      started,
      ended: "2026-02-01 10:01:00",
      "terminate-cause": "user-request",
      "calling-station-id": `192.0.2.${i}`,
      "user-address": `10.0.0.${i}`,
      status: "start,stop",
      download: "50",
      upload: "10",
    })),
  ],
  pppActive: [
    {},
    { name: "bob", "tx-byte": 1, "rx-byte": 2 },
    { name: "carol", uptime: "10s" },
    { name: "carol", "caller-id": "unknown" },
    {
      name: "live",
      uptime: "1m",
      "session-id": 42,
      encoding: "AES",
      "caller-id": "192.0.2.1:42",
      "tx-byte": 100,
      "rx-byte": 50,
    },
    { name: 123, ".id": true },
  ],
};
type Query = Partial<Parameters<typeof normalizeOpenVpnQuery>[0]>;
const query = (input: Query) => normalizeOpenVpnQuery(AnalyzeOpenVpnUsageSchema.parse(input));
function report(options: Query = {}, raw = payload, localHistoryRows?: LocalHistoryFallbackRow[]) {
  return computeOpenVpnUsageReport(
    "edge",
    raw,
    query({
      all_time: true,
      include_sessions: true,
      include_daily_breakdown: true,
      exclude_zero_traffic: false,
      ...options,
    }),
    { geoByIp, localHistoryRows },
  );
}
test("local history preserves missing location fields and prefers cached locations", () => {
  const base = {
    id: "empty",
    user: "alice",
    started: Date.UTC(2026, 1, 1),
    ended: null,
    uptime: null,
    ip: "",
    tunnel: "",
    country: "",
    countryCode: "",
    asn: "",
    organization: "",
  };
  const located = {
    ...base,
    id: "located",
    country: "UK",
    countryCode: "GB",
    asn: "AS123",
    organization: "Provider",
    city: "London",
    ip: "unknown",
    ended: base.started + 60000,
  };
  const r = report({}, { clock }, [
    base,
    located,
    { ...located, id: "cached", ip: "192.0.2.1:42", uptime: 30 },
    { ...base, id: "sparse", organization: "Offline", uptime: -1 },
  ]);
  expect(r.dataSources.primaryAccountingSource).toBe("local-history");
  expect(r.sessions?.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "located", durationSeconds: 60, city: "London" }),
      expect.objectContaining({ id: "cached", durationSeconds: 30, city: "Frankfurt" }),
      expect.objectContaining({ id: "empty", active: true, durationSeconds: 0 }),
    ]),
  );
  expect(r.summary.totalBytes).toBe(0);
  expect(formatOpenVpnUsageReport(r)).toContain("London");
});
test("live sessions reconcile by tuple and never double count a shared interface", () => {
  const r = report({ include_inactive_users: true });
  expect(r.users.find((u) => u.user === "alice")).toMatchObject({
    disabled: false,
    comment: "account",
    totalBytes: 420,
    connections: 7,
  });
  expect(r.users.find((u) => u.user === "idle")).toMatchObject({ disabled: true, connections: 0 });
  expect(r.sessions?.items.filter((s) => s.user === "bob")).toMatchObject([
    { source: "user-manager+live", downloadBytes: 5 },
  ]);
  expect(r.users.find((u) => u.user === "carol")).toMatchObject({ connections: 2, totalBytes: 0 });
  expect(formatOpenVpnUsageReport(r)).toContain("Frankfurt");
});
test.each([
  { user: "alice" },
  { username: "LIC", user_match: "contains" },
  { source_ip: "192.0.2.0" },
  { caller_id: "192.0." },
  { address: "10.0.0.0" },
  { tunnel_ip: "10.0." },
  { country: "de" },
  { country: "Germany" },
  { country: "germ" },
  { city: "Frank" },
  { asn: "64500" },
  { isp: "Example" },
  { active_only: false },
  { active_only: true },
  { terminate_cause: "active" },
  { terminate_cause: "request" },
  { min_total_bytes: 50 },
  { min_download_bytes: 20 },
  { min_upload_bytes: 10 },
  { min_duration_seconds: 60 },
  { max_duration_seconds: 30 },
  { days: 2 },
  { since: "2026-02-01T10:00", until: "2026-02-01T10:00:00" },
] as Query[])("filters %j without changing the sum of retained sessions", (options) => {
  const r = report(options);
  const items = r.sessions!.items;
  expect(items.length).toBeGreaterThan(0);
  expect(items.length).toBeLessThan(report().sessions!.items.length);
  expect(r.summary.totalBytes).toBe(items.reduce((sum, s) => sum + s.totalBytes, 0));
});
test.each([
  ["download_bytes", "download_desc", "downloadBytes"],
  ["upload_bytes", "upload_desc", "uploadBytes"],
  ["connections", "total_bytes_desc", "totalBytes"],
  ["duration", "duration_desc", "durationSeconds"],
  ["user", "started_asc", "started"],
] as const)("sorts %s and %s", (sort_users_by, sort_sessions_by, key) => {
  const r = report({ sort_sessions_by, sort_users_by, include_daily_breakdown: false });
  const values = r.sessions!.items.map((s) => s[key]);
  expect(values).toEqual(
    [...values].sort((a, b) =>
      typeof a === "string" ? a.localeCompare(String(b)) : Number(b) - a,
    ),
  );
  expect(r.dailyTotals).toBeUndefined();
  expect(r.users[0]?.user).toBe(
    sort_users_by === "duration" ? "stale" : sort_users_by === "user" ? "123" : "alice",
  );
});
test("empty reports and session-free reports have no invalid numeric fields", () => {
  for (const r of [
    report({}, {}),
    report({ include_sessions: false, all_time: false }, { clock: { ...clock, time: "bad" } }),
    report({ until: "2024-01-01T00:00:00Z" }, { clock }, []),
  ]) {
    expect(r.dataSources.primaryAccountingSource).toBe("live-only");
    expect(formatOpenVpnUsageReport(r)).not.toMatch(/NaN|undefined|Infinity/);
  }
});
test("accounting command accepts an unbounded query, or limits to one active user", () => {
  expect(buildOpenVpnAnalyticsCommand(query({ user: "alice,", active_only: true }))).toContain(
    "alice",
  );
  expect(buildOpenVpnAnalyticsCommand(query({ all_time: true }))).toContain("umSessions");
  expect(() => parseRouterOpenVpnPayload("[]")).toThrow();
  expect(() => parseRouterOpenVpnPayload("broken")).toThrow();
  expect(normalizeSessionHexId(-1)).not.toBe("ffffffff");
  expect(parseAccountingUptimeSeconds(30)).toBe(30);
});
