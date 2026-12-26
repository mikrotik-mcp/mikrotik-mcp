import ipaddr from "ipaddr.js";
import { addressInterval } from "../core/address-interval";
import { z } from "zod";
import { parseExport, recordsOf } from "../policy/parse";
import { traverseChain } from "./firewall";
import type { SimPacket, TraversalStep } from "./firewall";
import { formatIp, parseCidr, parseIp } from "./ip";
import { buildModel } from "./model";

export const verificationSchema = z.object({
  config_text: z.string().min(1).max(200_000),
  source: z.string().max(64),
  destination: z.string().max(64),
  source_ports: z.string().max(64).default("0-65535"),
  destination_ports: z.string().max(64).default("0-65535"),
  protocol: z.enum(["tcp", "udp"]).default("tcp"),
  chain: z.enum(["input", "forward", "output"]).default("forward"),
  in_interface: z.string().max(128).default("bridge"),
  out_interface: z.string().max(128).default("ether1"),
  connection_state: z.enum(["new", "established", "related", "invalid"]).default("new"),
  expect: z.enum(["accept", "drop", "reject"]).default("drop"),
});

export const v6Verification = verificationSchema.extend({
  protocol: z.enum(["tcp", "udp", "icmpv6"]).default("tcp"),
  source: z.string().min(2).max(100),
  destination: z.string().min(2).max(100),
  icmpv6_type: z.number().int().min(0).max(255).optional(),
  icmpv6_code: z.number().int().min(0).max(255).optional(),
});
export function verifyV6(input: z.input<typeof v6Verification>) {
  return evaluate(v6Verification.parse(input), undefined, true);
}
export const impactSchema = verificationSchema
  .omit({ expect: true })
  .extend({ candidate: verificationSchema.shape.config_text });
export interface VerificationReport {
  changes?: { packet: SimPacket; before: string; after: string }[];
  changedCells?: number;
  status: "proved" | "violated" | "unknown";
  scope: string;
  reason: string;
  cells: number;
  checked: number;
  witness?: SimPacket;
  trace?: TraversalStep[];
}

// Only model limitations created by this verifier are suitable for its public report.
class UnsupportedModel extends Error {}

type Interval = [number, number];
const SCOPE =
  "IPv4 filter-chain entry only; declared interfaces/state; static export. Not end-to-end reachability or NAT/routing verification.";
const MAX_CELLS = 4096;
const ALLOWED = new Set([
  "chain",
  "action",
  "disabled",
  "comment",
  "log",
  "log-prefix",
  "jump-target",
  "reject-with",
  "src-address",
  "dst-address",
  "src-address-list",
  "dst-address-list",
  "src-port",
  "dst-port",
  "port",
  "protocol",
  "in-interface",
  "out-interface",
  "connection-state",
]);

function addressRange(text: string): Interval {
  if (text.includes("-")) {
    const parts = text.split("-");
    const lo = parseIp(parts[0]);
    const hi = parseIp(parts[1] ?? "");
    if (parts.length === 2 && lo !== null && hi !== null && lo <= hi) return [lo, hi];
  } else if (/^\d+\.\d+\.\d+\.\d+(\/\d{1,2})?$/.test(text)) {
    const cidr = parseCidr(text);
    if (cidr) return [cidr.network, cidr.network + 2 ** (32 - cidr.prefix) - 1];
  }
  throw new UnsupportedModel(`Unsupported IPv4 address/range: ${text}`);
}

function portRange(text: string): Interval {
  if (!/^\d+(?:-\d+)?$/.test(text)) throw new UnsupportedModel(`Invalid port range: ${text}`);
  const [lo, end] = text.split("-").map(Number);
  const hi = end ?? lo;
  if (lo > hi || hi > 65535) throw new UnsupportedModel(`Invalid port range: ${text}`);
  return [lo, hi];
}

/** Every matcher is constant inside each cell; one representative covers the entire cell. */
function representatives(scope: Interval, boundaries: Interval[]): number[] {
  const points = new Set([scope[0]]);
  for (const [lo, hi] of boundaries) {
    if (lo > scope[0] && lo <= scope[1]) points.add(lo);
    if (hi + 1 > scope[0] && hi + 1 <= scope[1]) points.add(hi + 1);
  }
  return [...points].sort((a, b) => a - b);
}

export function verifyPolicy(input: z.input<typeof verificationSchema>): VerificationReport {
  return evaluate(verificationSchema.parse(input));
}
export function compareFilters(input: z.input<typeof impactSchema>) {
  const { candidate, ...a } = impactSchema.parse(input);
  return evaluate({ ...a, expect: "drop" }, candidate);
}
function evaluate(
  a: z.output<typeof v6Verification>,
  candidate?: string,
  v6 = false,
): VerificationReport {
  const base = v6 ? "/ipv6/firewall" : "/ip/firewall";
  function span(text: string): [bigint, bigint] {
    if (!v6) {
      const [lo, hi] = addressRange(text);
      return [BigInt(lo), BigInt(hi)];
    }
    const range = addressInterval(text, 6);
    if (!range || text.includes("%")) throw new UnsupportedModel("Invalid IPv6 interval");
    return [range.low, range.high];
  }
  function addresses(scope: [bigint, bigint], bounds: [bigint, bigint][]) {
    const points = new Set([scope[0]]);
    for (const [lo, hi] of bounds)
      for (const p of [lo, hi + 1n]) if (p > scope[0] && p <= scope[1]) points.add(p);
    return [...points].map((n) =>
      v6
        ? ipaddr
            .fromByteArray(Array.from(Buffer.from(n.toString(16).padStart(32, "0"), "hex")))
            .toString()
        : formatIp(Number(n)),
    );
  }

  const result: VerificationReport = {
    status: "unknown",
    scope: v6
      ? "IPv6 filter-chain entry only. Static export with declared state and interfaces."
      : SCOPE,
    reason: "",
    cells: 0,
    checked: 0,
  };
  try {
    const source = span(a.source);
    const destination = span(a.destination);
    const sourcePorts = portRange(a.source_ports);
    const destinationPorts = portRange(a.destination_ports);
    const src: [bigint, bigint][] = [],
      dst: [bigint, bigint][] = [],
      sp: Interval[] = [],
      dp: Interval[] = [];
    const models = [a.config_text, ...(candidate ? [candidate] : [])].map((text) => {
      const parsed = parseExport(text);
      if (parsed.unparsed.length) throw new UnsupportedModel("Export contains unparsed lines.");
      const filter = recordsOf(parsed, `${base}/filter`);
      if (!filter.length)
        throw new UnsupportedModel(
          "No filter rules in supplied export; completeness cannot be established.",
        );
      if (filter.length > 256)
        throw new UnsupportedModel("More than 256 filter rules; narrow the supplied model.");
      const model = buildModel(text, v6 ? 6 : 4);
      const lists = recordsOf(parsed, `${base}/address-list`);
      for (const rule of filter) {
        if (rule.op !== "add")
          throw new UnsupportedModel(`Only exported add rules supported (line ${rule.line}).`);
        if (["yes", "true"].includes(rule.fields.disabled)) continue;
        for (const [field, raw] of Object.entries(rule.fields)) {
          if (!ALLOWED.has(field) && !(v6 && field === "icmp-options"))
            throw new UnsupportedModel(`Unsupported ${field} at line ${rule.line}.`);
          const value = raw.replace(/^!/, "");
          if (
            field === "action" &&
            !["accept", "drop", "reject", "jump", "return", "log", "passthrough"].includes(value)
          )
            throw new UnsupportedModel(`Unsupported action ${value} at line ${rule.line}.`);
          if (field === "src-address" || field === "dst-address")
            (field === "src-address" ? src : dst).push(span(value));
          if (field === "src-address-list" || field === "dst-address-list") {
            const members = lists.filter((r) => r.fields.list === value);
            if (!members.length)
              throw new UnsupportedModel(
                `List ${value} is absent; dynamic membership cannot be proven.`,
              );
            for (const member of members) {
              if (member.op !== "add" || member.fields.timeout || member.fields.dynamic)
                throw new UnsupportedModel(`List ${value} has non-static membership.`);
              (field === "src-address-list" ? src : dst).push(span(member.fields.address ?? ""));
            }
          }
          if (["src-port", "dst-port", "port"].includes(field)) {
            const ranges = value.split(",").map(portRange);
            if (field !== "dst-port") sp.push(...ranges);
            if (field !== "src-port") dp.push(...ranges);
          }
        }
      }
      return model;
    });
    const [model, after] = models;
    if (after) {
      result.changes = [];
      result.changedCells = 0;
    }
    const axes = [
      addresses(source, src),
      addresses(destination, dst),
      representatives(sourcePorts, sp),
      representatives(destinationPorts, dp),
    ] as const;
    result.cells = axes.reduce((n, axis) => n * axis.length, 1);
    if (result.cells > MAX_CELLS)
      throw new UnsupportedModel(
        `Analysis requires ${result.cells} cells; limit is ${MAX_CELLS}. Narrow the scope.`,
      );
    for (const s of axes[0])
      for (const d of axes[1])
        for (const p of axes[2])
          for (const q of axes[3]) {
            const packet: SimPacket = {
              srcAddress: s,
              icmpType: a.icmpv6_type,
              icmpCode: a.icmpv6_code,
              dstAddress: d,
              srcPort: a.protocol === "icmpv6" ? undefined : p,
              dstPort: a.protocol === "icmpv6" ? undefined : q,
              protocol: a.protocol,
              inInterface: a.in_interface,
              outInterface: a.out_interface,
              connectionState: a.connection_state,
            };
            const trace = traverseChain(model, model.filter, a.chain, packet);
            result.checked++;
            if (after) {
              const next = traverseChain(after, after.filter, a.chain, packet);
              if (next.verdict === "unknown" || trace.verdict === "unknown")
                return {
                  ...result,
                  witness: packet,
                  reason: "Unsupported traversal. Comparison incomplete.",
                };
              if (trace.verdict !== next.verdict) {
                result.changedCells = (result.changedCells ?? 0) + 1;
                if (result.changes && result.changes.length < 100)
                  result.changes.push({ packet, before: trace.verdict, after: next.verdict });
              }
              continue;
            }
            if (trace.verdict !== a.expect) {
              return {
                ...result,
                status: trace.verdict === "unknown" ? "unknown" : "violated",
                reason: `Expected ${a.expect}; model returned ${trace.verdict}.`,
                witness: packet,
                trace: trace.steps,
              };
            }
          }
    return {
      ...result,
      status: "proved",
      reason: after
        ? "Comparison complete. First 100 changed cell witnesses shown."
        : `All ${result.cells} equivalence cells satisfy ${a.expect} within the stated filter-only model.`,
    };
  } catch (error) {
    return {
      ...result,
      reason:
        error instanceof UnsupportedModel
          ? error.message
          : "Could not evaluate this firewall model.",
    };
  }
}
