import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportWireGuardRelay } from "../src/core/wireguard-relay";
import { describe, expect, test } from "vite-plus/test";
import { z } from "zod";
import { compareEvidence, extractWanEvidence, siteEvidence } from "../src/core/wan-report";
import { planVpn, vpnInput, VPN_INSTRUCTIONS } from "../src/core/vpn-resilience";
import { listPrompts } from "../src/prompts";
import { moduleCatalog } from "../src/tools";

const success = { ok: true };
const reset = { ok: false, outcome: "TCP_RST_INJECTED", tcp_ms: 80, tls_ms: 9 };
const privateRelay = {
  client_router: "10.1.1.1",
  client_gateway: "10.1.1.2",
  server_router: "10.2.1.1",
  port: 13231,
  transport: "vless-reality-xhttp",
} as const;
describe("WAN diagnostic report projection and VPN selection", () => {
  test("projects Go data without operator details, unknown SNI, injected content or untested DNS", () => {
    const report = extractWanEvidence({
      operator_label: "PRIVATE",
      source_ip: "192.0.2.77",
      generated_at_utc: "2026-12-28T01:02:03Z",
      summary: {
        quic_blocked: true,
        anti_frag_trap_detected: true,
        working_evasions: ["split_5b", "rec_split_2", "PRIVATE", "rec_split_10"],
        blocked_evasions: ["rec_split_10 (TCP_RST_INJECTED)"],
        recommended_reality_sni: "PRIVATE",
        working_bare_ip_doh: [
          "https://PRIVATE",
          "https://1.1.1.1/dns-query",
          "https://9.9.9.9/dns-query",
        ],
        cloudflare_1111_h1_broken: true,
        dns_spoofed: true,
        intl_single_stream_ratio: 0.31,
      },
      protocols: {
        reality_snis: [
          { sni: "PRIVATE", ok: true, tls13: true, h2: true },
          { sni: "microsoft.com", ok: true, tls13: true, h2: true },
        ],
      },
    });
    expect(JSON.stringify(report)).not.toMatch(/PRIVATE|192\.0\.2/);
    const plan = planVpn({ site_a: report });
    expect(plan.native[0].protocol).toBe("sstp");
    expect(plan.external.candidates).not.toContain("tuic");
    expect(plan.site_a.external_client).toMatchObject({
      tested_methods: ["split_5b"],
      reality_sni_candidate: "microsoft.com",
      hiddify: { tls_fragment_size: "1-5", loss_resilient_mux: true },
      xray_outbound: { settings: { fragment: { interval: "1-3" } } },
    });
    expect(plan.site_a.dns.set_dns_servers_after_validation).toEqual({
      use_doh: true,
      verify_doh_cert: true,
      doh_server: "https://9.9.9.9/dns-query",
    });
    expect(plan.site_b.dns.mode).toBe("preserve");
  });
  test("handles Python nulls, anti-fragment controls, injection, DNS and UDP differential", () => {
    const evidence = extractWanEvidence({
      root_cause: { verdict: "ANTENNA_OR_LOCAL_LINK_ISSUE" },
      dns: { local: { ips: ["10.10.34.34"] }, tcp53_8888_x: { ok: true, ips: ["192.0.2.1"] } },
      dpi: {
        x_normal: reset,
        x_split_5b: { ok: false, tls_ms: null, tcp_ms: null, outcome: null },
        x_rec_hdr_split: success,
        x_rec_split_2: reset,
        x_sni_mixed_case: success,
        x_rec_split_10: { ok: false, outcome: "RAW_HTTP_302" },
        http_nsv2_404: { block_sig: null },
      },
      protocols: {
        portquiz_443: success,
        quic_cf_443: { ok: false },
        doq_adguard_853: { ok: false },
        ntp_google: success,
      },
      fastly: { pop_full: { stalled: true } },
    });
    expect(evidence.signals).toEqual(
      expect.arrayContaining([
        "local_loss",
        "midpath_rst",
        "sni_reset",
        "http_injection",
        "dns_spoof",
        "large_udp_loss",
        "anti_fragment",
        "all_pops_stalled",
      ]),
    );
    expect(evidence.tcp53).toEqual(["8.8.8.8"]);
    const plan = planVpn({ site_b: evidence });
    expect(plan.stage).toBe("repair_access");
    expect(plan.site_b.dns.mode).toBe("resolver_inside_tunnel");
    expect(plan.site_b.external_client.tested_methods).toEqual([
      "rec_hdr_split",
      "sni_upper_mixed",
    ]);
    expect(plan.site_a.external_client.hiddify.enable_tls_fragment).toBe(false);
    expect(plan.external.candidates).not.toContain("vless-ws-cdn");
    expect(compareEvidence({}, evidence).signals.added).toContain("anti_fragment");
  });
  test("incomplete observations do not imply blocking or justify splitting", () => {
    const e = extractWanEvidence({
      dpi: { x_normal: success, x_split_2b: success },
      protocols: { portquiz_443: success },
    });
    expect(e.signals).toEqual([]);
    expect(planVpn({ site_a: e }).site_a.external_client.xray_outbound).toBeUndefined();
    expect(() => extractWanEvidence({ users: [] })).toThrow();
    expect(siteEvidence.safeParse({ signals: ["PRIVATE"] }).success).toBe(false);
    expect(siteEvidence.safeParse({ summary: {}, source_ip: "secret" }).success).toBe(false);
  });
  test("direct evidence wins, failures and bridge requirements limit choices", () => {
    const plan = planVpn({
      site_b: { signals: ["quic_blocked"] },
      verified: ["wireguard"],
      path_mtu: 1450,
      outer_ipv6: false,
    });
    expect(plan.stage).toBe("peer_verified");
    expect(plan.native[0]).toMatchObject({
      protocol: "wireguard",
      create_wireguard_interface: { mtu: 1390 },
    });
    expect(planVpn({ bridge: true }).native.map((t) => t.protocol)).toEqual(["openvpn_tcp"]);
    expect(planVpn({ bridge: true, failed: ["openvpn_tcp"] }).stage).toBe("review_external");
    expect(planVpn({ requested: "ikev2" }).native[0].protocol).toBe("ikev2");
    expect(() => planVpn({ verified: ["sstp"], failed: ["sstp"] })).toThrow();
  });
  test("generates limited UDP routes for all ten external transports", () => {
    const all = planVpn({}).external.candidates;
    expect(all).toHaveLength(10);
    for (const transport of all) {
      const relay = planVpn({ relay: { ...privateRelay, transport } }).external.relay;
      expect(relay?.site_a_peer.endpoint_address).toBe(privateRelay.client_gateway);
      expect(JSON.stringify(relay)).toContain(privateRelay.server_router);
      expect(JSON.stringify(relay)).toContain(relay?.engine === "xray" ? "block" : "reject");
    }
    expect(
      z.object(vpnInput).safeParse({ relay: { ...privateRelay, client_gateway: "0.0.0.0" } })
        .success,
    ).toBe(false);
    expect(() =>
      planVpn({
        site_a: { signals: ["quic_blocked"] },
        relay: { ...privateRelay, transport: "tuic" },
      }),
    ).toThrow();
  });
  test("guidance covers all site recipes without entering unrelated prompts", () => {
    const prompts = listPrompts();
    const recipes = prompts.filter(
      (p) =>
        p.name.endsWith("-tunnel-between-sites") ||
        [
          "build-tunnel-transactionally",
          "choose-vpn-solution",
          "setup-wireguard-vpn",
          "setup-ipsec-site-to-site",
        ].includes(p.name),
    );
    expect(recipes.length).toBeGreaterThanOrEqual(12);
    for (const p of recipes) expect(p.body).toContain(VPN_INSTRUCTIONS);
    expect(prompts.find((p) => p.name === "setup-ospf-peering")?.body).not.toContain(
      VPN_INSTRUCTIONS,
    );
    const tool = moduleCatalog
      .flatMap((m) => m.tools)
      .find((t) => t.name === "plan_vpn_resilience");
    expect(tool?.noDevice).toBe(true);
    expect(tool?.annotations.readOnlyHint).toBe(true);
  });
});

test("the local relay exporter restricts listeners, enables TLS verification and refuses overwrite", () => {
  const root = mkdtempSync(join(tmpdir(), "vpn-bundle-"));
  const file = (name: string, value: unknown) =>
    writeFileSync(join(root, name), JSON.stringify(value));
  try {
    mkdirSync(join(root, "clients/a"), { recursive: true });
    mkdirSync(join(root, "server/xray"), { recursive: true });
    const transport = "trojan-tls";
    file("state.json", {
      users: [{ name: "a" }],
      protocols: [transport],
      tls_cert: "cert.pem",
      tls_key: "key.pem",
    });
    file("input.json", {
      relay: { ...privateRelay, transport },
      site_a: { signals: ["sni_reset"], working: ["split_5b"] },
    });
    const endpoint = {
      protocol: "trojan",
      settings: {},
      streamSettings: {
        security: "tls",
        tlsSettings: { serverName: "vpn.example.org", allowInsecure: true },
      },
    };
    file("clients/a/xray-client.json", {
      outbounds: [
        { ...endpoint, tag: "proxy-trojan-tls" },
        { tag: "direct", protocol: "freedom" },
      ],
    });
    file("server/xray/config.json", {
      inbounds: [{ ...endpoint, tag: transport, port: 443, sniffing: { enabled: true } }],
    });
    const dest = join(root, "out");
    const run = () => exportWireGuardRelay(join(root, "input.json"), root, dest);
    expect(run()).toBe("xray");
    const client = readFileSync(join(dest, "client.json"), "utf8");
    expect(client).not.toContain("allowInsecure");
    expect(JSON.parse(client).outbounds[1].streamSettings.sockopt).toEqual({
      dialerProxy: "fragment",
    });
    expect(readFileSync(join(dest, "server.json"), "utf8")).not.toContain("sniffing");
    if (process.platform !== "win32")
      expect(statSync(join(dest, "client.json")).mode & 0o777).toBe(0o600);
    expect(run).toThrow();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
