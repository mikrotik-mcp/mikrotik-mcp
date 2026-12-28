import { z } from "zod";
import { readFileSync, statSync } from "node:fs";

export function readVpnJson(path: string): unknown {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > 4 * 1024 * 1024)
    throw new Error("Expected a regular file up to 4 MiB");
  return JSON.parse(readFileSync(path, "utf8"));
}

// Keep the report parser local to the CLI. Only closed vocabularies cross MCP,
// where even input arguments can be retained in session and dashboard history.
const probes = {
  split_5b: "x_split_5b",
  rec_hdr_split: "x_rec_hdr_split",
  hdr_mid_sni: "x_hdr_mid_sni",
  sni_end_shift: "x_sni_end_shift",
  rec_split_10: "x_rec_split_10",
  split_2b: "x_split_2b",
  rec_split_2: "x_rec_split_2",
  rec_split_5: "x_rec_split_5",
  sni_upper_mixed: "x_sni_mixed_case",
  pad_before_sni: "x_pad_before_sni",
  tls12_normal: "x_tls12_normal",
  ech_grease: "x_ech_grease",
  clean_sni_reality: "x_clean_sni_reality",
} as const;
export type Technique = keyof typeof probes;
const methods = Object.keys(probes) as Technique[];
const technique = z.enum(methods);
const resolvers = ["1.1.1.1", "9.9.9.9", "8.8.8.8", "94.140.14.14"] as const;
const sni = z.enum(["cloudflare.com", "cdn.jsdelivr.net", "microsoft.com", "dns.google"]);
const signals = z.enum([
  "local_loss",
  "backbone",
  "transit",
  "upload_stall",
  "single_stream_loss",
  "dns_spoof",
  "https_rr_stripped",
  "dot_blocked",
  "domain_doh_blocked",
  "cf_h2_only",
  "tcp443_only",
  "quic_blocked",
  "large_udp_loss",
  "sni_reset",
  "tls_differential",
  "midpath_rst",
  "http_injection",
  "anti_fragment",
  "cdn_stall",
  "all_pops_stalled",
  "cloud_failure",
  "ws_failed",
  "ipv6_reachable",
  "ipv6_failed",
]);
type Signal = z.infer<typeof signals>;
export const siteEvidence = z.strictObject({
  signals: z.array(signals).max(signals.options.length).optional(),
  working: z.array(technique).max(methods.length).optional(),
  blocked: z.array(technique).max(methods.length).optional(),
  doh: z.array(z.enum(resolvers)).max(4).optional(),
  tcp53: z.array(z.enum(resolvers)).max(3).optional(),
  reality_sni: sni.optional(),
  measured_at: z.iso.datetime({ offset: true }).optional(),
});
export type SiteEvidence = z.infer<typeof siteEvidence>;

const result = z.object({
  ok: z.boolean().optional(),
  outcome: z.string().nullish(),
  tls_ok: z.boolean().optional(),
  verdict: z.string().optional(),
  ips: z.array(z.string()).nullish(),
  stalled: z.boolean().optional(),
  reachable: z.boolean().optional(),
  block_sig: z.string().nullish(),
  tcp_ms: z.number().nullish(),
  tls_ms: z.number().nullish(),
});
const records = z.record(z.string(), result);
const report = z.object({
  generated_at_utc: z.string().optional(),
  root_cause: z.object({ verdict: z.string().optional() }).optional(),
  summary: z.record(z.string(), z.unknown()).optional(),
  dpi: records.nullish(),
  dns: records.nullish(),
  cloud: records.nullish(),
  fastly: records.nullish(),
  http_blockpage: result.optional(),
  protocols: z.record(z.string(), z.unknown()).optional(),
});
const flags = {
  dns_spoofed: "dns_spoof",
  https_rr_stripped: "https_rr_stripped",
  dot_blocked: "dot_blocked",
  domain_doh_blocked: "domain_doh_blocked",
  cloudflare_1111_h1_broken: "cf_h2_only",
  alt_ports_blocked: "tcp443_only",
  quic_blocked: "quic_blocked",
  udp_large_packet_drop: "large_udp_loss",
  sni_reset_confirmed: "sni_reset",
  mid_path_rst_detected: "midpath_rst",
  inline_http302_injected: "http_injection",
  anti_frag_trap_detected: "anti_fragment",
  access_backbone_degraded: "backbone",
  upload_stall_detected: "upload_stall",
  fastly_all_stalled: "all_pops_stalled",
} as const;

export function extractWanEvidence(input: unknown): SiteEvidence {
  const parsed = report.safeParse(input);
  if (!parsed.success) throw new Error("Invalid WAN diagnostic report structure");
  const r = parsed.data;
  const s = r.summary ?? {};
  const d = r.dpi ?? {};
  const raw = r.protocols ?? {};
  if (!("quic_cf_443" in raw || "x_normal" in d || typeof s.quic_blocked === "boolean"))
    throw new Error("Expected WAN diagnostic report or probe JSON");
  const probe = (key: string) => result.safeParse(raw[key]).data;
  const ok = (key: string) => probe(key)?.ok;
  const found = new Set<Signal>();
  for (const [field, signal] of Object.entries(flags)) if (s[field] === true) found.add(signal);
  const cause = s.root_cause_verdict ?? r.root_cause?.verdict;
  if (cause === "LOCAL_LINK_OR_SIGNAL_WEAK" || cause === "ANTENNA_OR_LOCAL_LINK_ISSUE")
    found.add("local_loss");
  if (cause === "DOMESTIC_BACKBONE_CONGESTION" || cause === "DOMESTIC_BACKBONE_CONGESTED")
    found.add("backbone");
  if (cause === "INTERNATIONAL_THROTTLING_SEVERE" || cause === "INTERNATIONAL_TRANSIT_THROTTLING")
    found.add("transit");
  if (
    typeof s.intl_single_stream_ratio === "number" &&
    s.intl_single_stream_ratio > 0 &&
    s.intl_single_stream_ratio < 0.7
  )
    found.add("single_stream_loss");

  if (ok("portquiz_443")) {
    if (["8443", "2083", "51820"].filter((port) => ok(`portquiz_${port}`) === false).length >= 2)
      found.add("tcp443_only");
    if (ok("quic_cf_443") === false && ok("doq_adguard_853") === false) {
      found.add("quic_blocked");
      if (ok("ntp_google") || ok("ntp_cloudflare")) found.add("large_udp_loss");
    }
  }
  if (probe("dot_1111")?.tls_ok === false && probe("dot_adguard")?.tls_ok === false)
    found.add("dot_blocked");
  if (ok("doh_domain_cf") === false && ok("doh_domain_google") === false)
    found.add("domain_doh_blocked");
  if (ok("doh_ip_1111") === false && ok("doh_ip_1111_h2")) found.add("cf_h2_only");
  if (ok("ws_upgrade_cf") === false) found.add("ws_failed");
  const ipv6 = probe("ipv6_check")?.reachable;
  if (ipv6 !== undefined) found.add(ipv6 ? "ipv6_reachable" : "ipv6_failed");
  const suspect = (ip: string) =>
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|216\.239\.38\.120$)/.test(ip);
  if (
    Object.values(r.dns ?? {}).some(
      (row) =>
        /^(SINKHOLE|FORCED_SAFESEARCH|PRIVATE_HIJACK)/.test(row.verdict ?? "") ||
        row.ips?.some(suspect),
    )
  )
    found.add("dns_spoof");
  const doh = resolvers.filter(
    (ip, i) =>
      ok(["doh_ip_1111", "doh_ip_9999", "doh_ip_8888", "doh_ip_adguard"][i]) ??
      (Array.isArray(s.working_bare_ip_doh) &&
        s.working_bare_ip_doh.includes(`https://${ip}/dns-query`)),
  );
  const tcp53 = resolvers.slice(0, 3).filter((ip) => {
    const row = r.dns?.[`tcp53_${ip.replaceAll(".", "")}_x`];
    return row
      ? row.verdict?.startsWith("OK") || (row.ok && row.ips?.length && !row.ips.some(suspect))
      : Array.isArray(s.clean_tcp53_servers) && s.clean_tcp53_servers.includes(ip);
  });

  const reset = (key: string) => d[key]?.outcome === "TCP_RST_INJECTED";
  const injected = (key: string) => reset(key) || d[key]?.outcome?.startsWith("RAW_HTTP_");
  if (
    ["x_normal", "synthetic_hetzner_404", "synthetic_vultr_404", "do_spaces_normal"].some(injected)
  )
    found.add("sni_reset");
  const tls = Object.values(d).concat(Object.values(r.cloud ?? {}));
  if (
    tls.some((t) => t.outcome?.startsWith("RAW_HTTP_")) ||
    [r.http_blockpage, d.http_nsv2_404].some((t) => t?.block_sig?.startsWith("ISP_HTTP_BLOCKPAGE"))
  )
    found.add("http_injection");
  if (
    tls.some(
      (t) =>
        t.outcome === "TCP_RST_INJECTED" &&
        t.tcp_ms &&
        t.tcp_ms >= 5 &&
        t.tls_ms &&
        t.tls_ms > 0 &&
        t.tls_ms < t.tcp_ms * 0.65,
    )
  )
    found.add("midpath_rst");
  if (
    (d.cloudflare_tls?.ok && reset("cf_clean_rec_split_2")) ||
    ((reset("x_rec_split_2") || reset("x_rec_split_5")) &&
      (d.x_split_5b?.ok || d.x_rec_hdr_split?.ok || d.x_split_2b?.ok))
  )
    found.add("anti_fragment");
  const pops = Object.entries(r.fastly ?? {}).filter(([key]) => key.endsWith("_full"));
  if (
    pops.some(([, p]) => p.stalled) ||
    (typeof s.fastly_stalled_count === "number" && s.fastly_stalled_count > 0)
  )
    found.add("cdn_stall");
  if (pops.length && pops.every(([, p]) => p.stalled)) found.add("all_pops_stalled");
  if (
    Object.values(r.cloud ?? {}).some((t) => t.ok === false) ||
    (typeof s.cloud_blocked_count === "number" && s.cloud_blocked_count > 0)
  )
    found.add("cloud_failure");

  const blocked = methods.filter(
    (m) =>
      injected(probes[m]) ||
      (Array.isArray(s.blocked_evasions) &&
        s.blocked_evasions.some((v) => typeof v === "string" && v.split(" ")[0] === m)),
  );
  const working = methods.filter(
    (m) =>
      !blocked.includes(m) &&
      (d[probes[m]]?.ok ?? (Array.isArray(s.working_evasions) && s.working_evasions.includes(m))),
  );
  if (d.x_normal?.ok === false && working.length) found.add("tls_differential");
  const pool = z
    .array(z.object({ sni: z.string(), ok: z.boolean(), tls13: z.boolean(), h2: z.boolean() }))
    .safeParse(raw.reality_snis).data;
  const candidate = pool?.find((p) => p.ok && p.tls13 && p.h2 && sni.safeParse(p.sni).success);
  return siteEvidence.parse({
    signals: [...found],
    working,
    blocked,
    doh,
    tcp53,
    reality_sni: candidate?.sni,
    measured_at: r.generated_at_utc,
  });
}

export function compareEvidence(previous: SiteEvidence, current: SiteEvidence) {
  return Object.fromEntries(
    (["signals", "working", "blocked", "doh", "tcp53"] as const).map((key) => {
      const before = new Set<string>(previous[key]);
      const after = new Set<string>(current[key]);
      return [
        key,
        {
          added: [...after].filter((v) => !before.has(v)),
          absent: [...before].filter((v) => !after.has(v)),
        },
      ];
    }),
  );
}
