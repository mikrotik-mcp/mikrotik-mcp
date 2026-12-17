import { z } from "zod";
import { createHash } from "node:crypto";

export const states = [
  "S0",
  "S1",
  "SF",
  "REJ",
  "S2",
  "S3",
  "RSTO",
  "RSTR",
  "RSTOS0",
  "RSTRH",
  "SH",
  "SHR",
  "OTH",
] as const;
export const version = "protocol-v1";
export const digest = (key: string) => createHash("sha256").update(key).digest("hex");
export const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const count = z.int().min(0).max(1e14);
const port = z.int().min(0).max(65535);
const ip = z.union([z.ipv4(), z.ipv6()]);
// A dedicated, unsampled Zeek conn.log feed. Strip every unrelated field.
export const connection = z
  .object({
    uid: id,
    ts: z.number().nonnegative(),
    duration: z.number().nonnegative(),
    "id.orig_h": ip,
    "id.resp_h": ip,
    "id.orig_p": port,
    "id.resp_p": port,
    proto: z.enum(["tcp", "udp"]),
    orig_ip_bytes: count,
    resp_ip_bytes: count,
    orig_pkts: count,
    resp_pkts: count,
    conn_state: z.enum(states),
    missed_bytes: z.literal(0),
    history: z.string().max(512).optional(),
  })
  .refine(
    (r) =>
      r.orig_pkts + r.resp_pkts > 0 &&
      r.orig_pkts > 0 === r.orig_ip_bytes > 0 &&
      r.resp_pkts > 0 === r.resp_ip_bytes > 0,
  );
export type RecordData = z.infer<typeof connection>;
export const completion = (r: RecordData) => Math.ceil(r.ts * 1000 + r.duration * 1000);
const signal = z.int().min(0).max(3);
const fields = z.strictObject({
  protocol: z.union([z.literal(6), z.literal(17)]),
  resp_p: port,
  orig_ip_bytes: count,
  resp_ip_bytes: count,
  src_2s: count,
  src_gap_ms: z.int().min(1).max(601000),
  orig_pkts: count,
  resp_pkts: count,
  service_60s: count,
  state_code: z.int().min(0).max(13),
  src_60s: count,
  destinations_60s: count,
  ports_60s: count,
  failed_60s: count,
  proto_2s: count,
  proto_60s: count,
  proto_600s: count,
  unanswered_60s: count,
  proto_peers_60s: count,
  peer_repeats_60s: count,
  inbound_sources_60s: count,
  same_service_600s: count,
  handshake: signal,
  payload_seen: signal,
  retransmission: signal.max(2),
  response_seen: z.int().min(0).max(1),
});
export const request = z.strictObject({
  observation: z.strictObject({
    event_id: id,
    at_ms: count,
    data: fields
      .extend({ kind: z.literal("protocol") })
      .refine(
        (d) =>
          d.orig_pkts + d.resp_pkts > 0 &&
          d.src_gap_ms <= 2000 === !!d.src_2s &&
          d.src_gap_ms <= 60000 === !!d.src_60s &&
          (!d.src_60s || !!(d.destinations_60s && d.ports_60s)) &&
          Math.max(d.src_2s, d.proto_60s, d.failed_60s, d.destinations_60s, d.ports_60s) <=
            d.src_60s &&
          d.proto_2s <= Math.min(d.src_2s, d.proto_60s) &&
          d.proto_60s <= d.proto_600s &&
          d.service_60s <= Math.min(d.same_service_600s, d.proto_60s) &&
          d.same_service_600s <= d.proto_600s &&
          d.proto_peers_60s <= d.destinations_60s &&
          Math.max(d.unanswered_60s, d.peer_repeats_60s, d.proto_peers_60s, d.service_60s) <=
            d.proto_60s &&
          !!d.proto_peers_60s === !!d.proto_60s &&
          d.response_seen === Number(d.resp_pkts > 0),
        "Inconsistent protocol history",
      ),
  }),
  context: z.strictObject({
    // The external feed verifies this exact alias before hashing it for Context.device.
    device: z
      .string()
      .min(1)
      .max(256)
      .regex(/^[^\r\n]+$/),
    environment: z.literal("live"),
    domain: z.literal("protocol"),
    correlation: id,
  }),
  questions: z.tuple([z.literal("is_attack"), z.literal("needs_review")]),
});
export type Input = z.infer<typeof request>;
const schema = z.toJSONSchema(request);
export const manifest = {
  version,
  order: Object.keys(fields.shape),
  states: ["unknown", ...states],
  windows_ms: [2000, 60000, 600000],
  gap_sentinel_ms: 601000,
  units: {
    src_gap_ms: "milliseconds",
    orig_ip_bytes: "IP bytes",
    resp_ip_bytes: "IP bytes",
    orig_pkts: "packets",
    resp_pkts: "packets",
    resp_p: "port",
    windows: "prior completions or distinct keys in [end-window,end)",
  },
  codes: {
    protocol: { 6: "TCP", 17: "UDP" },
    handshake: ["unavailable", "absent", "S", "h"],
    payload_seen: ["unavailable", "absent", "D", "d"],
    retransmission: ["unavailable", "absent", "T or t"],
    response_seen: ["no response packets", "response packets"],
  },
  trace_unavailable: 0,
  schema,
  fingerprint: digest(JSON.stringify(schema)),
};

function keys(r: RecordData) {
  const s = r["id.orig_h"],
    d = r["id.resp_h"],
    p = r["id.resp_p"],
    a = `${s}/${r.proto}`;
  return {
    s,
    d,
    p,
    a,
    service: `${a}/${p}`,
    peer: `${a}/${d}`,
    inbound: `${d}/${r.proto}/${p}`,
  };
}
// Reference counts allow distinct keys to expire exactly without rescanning a source.
class Counts extends Map<string, number> {
  read(k: string) {
    return this.get(k) ?? 0;
  }
  change(k: string, delta: number) {
    const n = this.read(k) + delta;
    if (n) this.set(k, n);
    else this.delete(k);
  }
  distinct(k: string, value: string | number, delta: number) {
    const pair = `${k}|${value}`;
    if (!this.has(pair)) this.change(k, 1);
    this.change(pair, delta);
    if (!this.has(pair)) this.change(k, -1);
  }
}
export class History {
  private rows: RecordData[] = [];
  private offsets = [0, 0, 0, 0];
  private short = new Counts();
  private minute = new Counts();
  private long = new Counts();
  private last = new Counts();
  private time = -1;
  constructor(private limit: number) {}
  private update(r: RecordData, i: number, n: number) {
    const { s, d, p, a, service, peer, inbound } = keys(r);
    if (i === 3) {
      if (n > 0) this.last.set(s, completion(r));
      else if (this.last.get(s) === completion(r)) this.last.delete(s);
      return;
    }
    const c = [this.short, this.minute, this.long][i]!;
    c.change(a, n);
    if (i !== 2) c.change(s, n);
    if (i !== 0) c.change(service, n);
    if (i !== 1) return;
    c.change(peer, n);
    if (!r.resp_pkts) c.change(`u${a}`, n);
    if ([1, 4, 9, 10].includes(states.indexOf(r.conn_state) + 1)) c.change(`f${s}`, n);
    c.distinct(`d${s}`, d, n);
    c.distinct(`p${s}`, p, n);
    c.distinct(`r${a}`, d, n);
    c.distinct(`i${inbound}`, s, n);
  }
  // Commit a timestamp as a group only when the next timestamp arrives.
  extract(r: RecordData) {
    const t = completion(r);
    if (t < this.time) throw new Error("LATE_RECORD");
    if (t !== this.time) {
      for (let j = this.rows.length - 1; j >= 0 && completion(this.rows[j]!) === this.time; j--)
        for (let i = 0; i < 4; i++) this.update(this.rows[j]!, i, 1);
      for (const [i, w] of [2000, 60000, 600000, 601000].entries()) {
        let j = this.offsets[i]!;
        while (j < this.rows.length && completion(this.rows[j]!) < t - w)
          this.update(this.rows[j++]!, i, -1);
        this.offsets[i] = j;
      }
      const skip = this.offsets[3]!;
      if (skip && (skip >= 4096 || this.rows.length >= this.limit)) {
        this.rows = this.rows.slice(skip);
        this.offsets = this.offsets.map((x) => x - skip);
      }
      this.time = t;
    }
    if (this.rows.length >= this.limit) throw new Error("HISTORY_CAPACITY");
    this.rows.push(r);
    const { s, p, a, service, peer, inbound } = keys(r),
      m = this.minute,
      h = r.history;
    const code = (first: RegExp, second?: RegExp) =>
      !h || h === "-" || h === "(empty)" ? 0 : second?.test(h) ? 3 : first.test(h) ? 2 : 1;
    return {
      kind: "protocol" as const,
      protocol: r.proto === "tcp" ? (6 as const) : (17 as const),
      resp_p: p,
      orig_ip_bytes: r.orig_ip_bytes,
      resp_ip_bytes: r.resp_ip_bytes,
      src_2s: this.short.read(s),
      src_gap_ms: t - (this.last.get(s) ?? t - 601000),
      orig_pkts: r.orig_pkts,
      resp_pkts: r.resp_pkts,
      service_60s: m.read(service),
      state_code: states.indexOf(r.conn_state) + 1,
      src_60s: m.read(s),
      destinations_60s: m.read(`d${s}`),
      ports_60s: m.read(`p${s}`),
      failed_60s: m.read(`f${s}`),
      proto_2s: this.short.read(a),
      proto_60s: m.read(a),
      proto_600s: this.long.read(a),
      unanswered_60s: m.read(`u${a}`),
      proto_peers_60s: m.read(`r${a}`),
      peer_repeats_60s: m.read(peer),
      inbound_sources_60s: m.read(`i${inbound}`),
      same_service_600s: this.long.read(service),
      handshake: code(/S/, /h/),
      payload_seen: code(/D/, /d/),
      retransmission: code(/[Tt]/),
      response_seen: Number(r.resp_pkts > 0),
    };
  }
}

// A backend's potential under its declared prerequisites is independent of
// the current router's readiness. In particular IPFIX lacks Zeek lifecycle data.
const partial = [
  "routeros_traffic_flow",
  "netflow_v9",
  "ipfix",
  "collector",
  "conntrack",
  "firewall_logs",
  "network_lab",
  "packet_metadata",
];
const direct = ["resp_p", "orig_ip_bytes", "resp_ip_bytes", "orig_pkts", "resp_pkts"];
export const capabilities = Object.fromEntries(
  [...partial, "management_logs", "interface_stats", "zeek"].map((source) => [
    source,
    Object.fromEntries(
      manifest.order.map((field) => {
        if (source === "zeek")
          return [field, direct.includes(field) ? "directly_observed" : "reliably_derived"];
        if (!partial.includes(source)) return [field, "unsupported"];
        if (["handshake", "payload_seen", "retransmission"].includes(field))
          return [field, "unavailable_encoded"];
        if (field === "protocol" && source !== "network_lab") return [field, "directly_observed"];
        return [field, "insufficient_evidence"];
      }),
    ),
  ]),
);
