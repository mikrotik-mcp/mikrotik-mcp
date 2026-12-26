import { isRouterOS6 } from "../../core/routeros-v6";
import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { label, ip, report } from "./read";
import { resolveAlias } from "./probe";
import { Cmd } from "../../core/routeros";
import { executeMikrotikCommand } from "../../core/connector";
const size = z.number().int().min(68).max(9216);
const input = z.object({
  target_alias: label,
  family: z.enum(["ipv4", "ipv6"]).default("ipv4"),
  source: ip.optional(),
  table: label.optional(),
  min_bytes: size.default(1280),
  max_bytes: size.default(1500),
  probe_budget: z.number().int().min(1).max(12).default(10),
});
export const measurePathMtu = defineTool({
  name: "measure_path_mtu",
  title: "Measure path MTU bounds",
  description:
    "The table option selects a routing table on v6 and a VRF on v7. Bounded RouterOS ICMP probes to one operator-approved alias. Size is the RouterOS ping size, with estimated payload for standard IP and ICMP headers. Report a lower bound from replies. Silence is inconclusive, never proof of fragmentation.",
  annotations: READ,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    const legacy = await isRouterOS6(ctx);
    const v6 = a.family === "ipv6";
    if (a.min_bytes > a.max_bytes || (a.source && a.source.includes(":") !== v6))
      return "Error: Check size bounds and source family.";
    const resolved = await resolveAlias(a.target_alias, 2000).catch(() => null);
    const address = resolved?.ips.find((v) => v.includes(":") === v6);
    if (!address) return "Error: No approved address for this family.";
    let lo = a.min_bytes,
      hi = a.max_bytes,
      lower: number | null = null,
      upper: number | null = null;
    const samples = [];
    for (let i = 0; i < a.probe_budget && lo <= hi; i++) {
      const bytes = i === 0 ? lo : i === 1 ? hi : Math.floor((lo + hi) / 2);
      const cmd = new Cmd("/ping")
        .set("address", address)
        .set("count", 1)
        .set("size", bytes)
        .opt("src-address", a.source)
        .opt(legacy ? "routing-table" : "vrf", a.table)
        .raw(v6 ? undefined : "do-not-fragment");
      const raw = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 3000 }).catch(() => "");
      const status = /\breceived=1\b/.test(raw)
        ? "reply"
        : /too large|too big|fragmentation needed|cannot fragment/i.test(raw)
          ? "size rejected"
          : "unknown";
      samples.push({ bytes, status });
      if (status === "unknown") break;
      if (status === "reply") {
        lower = bytes;
        lo = bytes + 1;
      } else {
        upper = bytes;
        hi = bytes - 1;
      }
    }
    return report(ctx, {
      address,
      samples,
      largest_reply: lower,
      estimated_payload: lower === null ? null : lower - (v6 ? 48 : 28),
      smallest_rejection: upper,
      scope: v6
        ? "IPv6 echo observations. Source fragmentation may occur."
        : "IPv4 DF observations only.",
    });
  },
});
