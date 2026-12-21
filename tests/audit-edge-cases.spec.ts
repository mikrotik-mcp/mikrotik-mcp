import { test, expect } from "vite-plus/test";
import { rulesFromRows } from "../src/core/firewall-audit";
import {
  emptySecurityState,
  runSecurityHardeningAudit,
  renderHardeningReport,
  servicePortRestricted,
} from "../src/core/security-hardening";
import {
  emptyCapsmanState,
  runCapsmanAudit,
  buildFixPlan,
  capsmanOverview,
  haGuidance,
  parseFloorTag,
  channelToFrequencyMhz,
  bandOf,
} from "../src/core/capsman";

test("overlapping radios produce unique conflict pairs and idempotent fix commands", () => {
  const s = emptyCapsmanState();
  s.managerEnabled = true;
  s.accessList = [{}, { macAddress: "AA", comment: "manual" }];
  s.securityConfigs = [
    { name: "one", ft: true, wnm: true },
    { name: "two", ssid: "lab", ft: true, rrm: true },
  ];
  s.radios = [60, 6, 3, 50].map((clientCount, i) => ({
    radioId: String(i),
    cap: `ap${i}`,
    clientCount,
    channel: 36,
    band: "unknown",
    cpuLoad: i === 3 ? 95 : undefined,
  }));
  s.clients = s.radios.map(({ radioId, band }, i) => ({
    radioId,
    band,
    mac: `AA:BB:CC:DD:EE:0${i}`,
    signal: i === 0 ? -95 : -78,
    seenOn: { "0": -60, "1": -60, "2": -65, "3": -60, missing: -65 },
  }));
  const ids = runCapsmanAudit(s).findings.map((f) => f.finding_id);
  expect(ids.some((id) => id.startsWith("load:"))).toBe(true);
  const plan = buildFixPlan(s, [...ids, ...ids]);
  expect(plan.length).toBeGreaterThan(0);
  expect(plan).toEqual([...new Set(plan)]);
  expect(capsmanOverview(s).cochannel).toHaveLength(6);
  expect(haGuidance(s, "192.0.2.1").join(" ")).toContain("192.0.2.1");
  s.requirePeerCertificate = true;
  expect(haGuidance(s).join(" ")).not.toContain("192.0.2.1");
  s.radios.forEach((r) => {
    r.clientCount = 60;
  });
  expect(runCapsmanAudit(s).findings.some((f) => f.recommendation.includes("saturated"))).toBe(
    true,
  );
  expect(parseFloorTag(undefined)).toEqual({});
});
test.each([
  [6, "2ghz", 2437],
  [2412, "2ghz", 2412],
  [36, "5ghz", 5180],
  [5180, "5ghz", 5180],
] as const)("infers band for %d from either channel or MHz", (channel, band, mhz) => {
  expect(bandOf({ channel, band: "unknown", cap: "lab", radioId: "1", clientCount: 0 })).toBe(band);
  expect(channelToFrequencyMhz(channel, band)).toBe(mhz);
});
test.each([true, false])("audits sparse service and user records with multi-WAN=%s", (multi) => {
  const s = emptySecurityState();
  s.firewallFilter = rulesFromRows([
    { chain: "input", action: "accept", flags: "X" },
    { chain: "input", action: "drop", protocol: "udp", "dst-port": "53" },
    {
      chain: "input",
      action: "add-dst-to-address-list",
      "address-list": "ban",
      "src-address-list": "pending",
    },
    {
      chain: "input",
      action: "add-src-to-address-list",
      "address-list": "pending",
      "src-address-list": "!",
    },
    { chain: "input", action: "drop", "dst-address-list": "ban" },
    { chain: "forward", action: "drop" },
  ]);
  s.routes = Array.from({ length: multi ? 2 : 1 }, (_, i) => ({
    "dst-address": "0.0.0.0/0",
    gateway: `ether${i}`,
  }));
  s.ipSettings = { "rp-filter": "loose" };
  s.ipv6AddressCount = 1;
  s.ipv6Settings = { forward: "yes" };
  s.services = [{}, { name: "www" }, { name: "ssh", port: "22" }, { name: "api", port: "8728" }];
  s.servicePorts = [{}];
  s.pptpClients = [{}, { flags: "X" }];
  s.macWinbox = { "allowed-interface-list": "all" };
  s.snmp = { enabled: "yes" };
  s.snmpCommunity = [
    {},
    { name: "public", addresses: "::/0" },
    { name: "public", addresses: "0.0.0.0/0" },
  ];
  s.users = [{}];
  s.userGroups = [{}];
  s.ovpnClients = [{ certificate: "none" }, { certificate: "vpn" }];
  s.certSettings = { "crl-use": "yes" };
  s.dns = { "allow-remote-requests": "yes" };
  s.ipAddresses = [
    {},
    { interface: "lan", address: "10.0.0.1/24" },
    { interface: "lan", address: "10.0.1.1/24" },
  ];
  s.dhcpNetworks = [{}, { address: "10.0.0.0/24", "dns-server": "10.0.0.1" }];
  const r = runSecurityHardeningAudit(s);
  expect(r.total).toBeGreaterThan(0);
  expect(Object.values(r.summary).reduce((a, b) => a + b, 0)).toEqual(r.total);
  expect(renderHardeningReport(r, "edge")).toContain("edge");
  expect(servicePortRestricted("", s.firewallFilter)).toBe(false);
});
