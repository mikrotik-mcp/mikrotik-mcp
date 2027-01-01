import { z } from "zod";
import { Cmd } from "../core/routeros";
import { cliOptions } from "./_cli-options";

const uint32 = 4294967295;
const name = z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,62}$/);
const withoutNot = (value: string) => value.replace(/^!/, "");
const negatable = (schema: z.ZodType<string>) =>
  z
    .string()
    .max(512)
    .refine((v) => schema.safeParse(withoutNot(v)).success);
const flags = (choices: string[]) =>
  negatable(
    z.string().refine((v) => v.split(",").every((item) => choices.includes(item))),
  ).describe(`Comma-separated values from ${choices.join(", ")}. Prefix with ! to negate.`);
const ip = z.union([z.ipv4(), z.ipv6()]);
const prefix = z.union([z.cidrv4(), z.cidrv6()]);
const address = negatable(z.union([ip, prefix, name])).describe(
  "Address, prefix or address list. Prefix with ! to negate.",
);
const asPath = z
  .string()
  .min(1)
  .max(128)
  .regex(/\S/)
  .regex(/^(?:[0-9 ^$.*+?()|]|\[\^?(?:[0-9 -]|\[:[A-Za-z0-9_][A-Za-z0-9_.-]{0,62}:\])+\])+$/)
  .describe(
    "Numeric RouterOS AS path expression. Use [[:name:]] for a number list and ^$ for an empty path.",
  );
const numericProperty = z.enum([
  "distance",
  "scope",
  "target-scope",
  "dst-len",
  "bgp-weight",
  "bgp-med",
  "bgp-out-med",
  "bgp-local-pref",
  "bgp-path-len",
  "bgp-path-prepend",
  "bgp-path-peer-prepend",
  "bgp-input-local-as",
  "bgp-input-remote-as",
  "bgp-output-local-as",
  "bgp-output-remote-as",
  "ospf-metric",
  "ospf-tag",
  "ospf-ext-metric",
  "ospf-ext-tag",
  "rip-metric",
  "rip-tag",
  "rip-ext-metric",
  "rip-ext-tag",
]);

function range(max: number, lists = true) {
  return z
    .union([
      z.number().int().min(0).max(max),
      z
        .string()
        .max(64)
        .refine((value) => {
          const v = withoutNot(value);
          if (!/^\d+(?:-\d+)?$/.test(v))
            return lists && /^[a-z_]/i.test(v) && name.safeParse(v).success;
          const [lo, hi = lo] = v.split("-").map(Number);
          return lo <= hi && hi <= max;
        }),
    ])
    .describe(
      lists
        ? "Integer, range such as 20-40 or num-list name. Prefix with ! to negate."
        : "Integer or inclusive range, optionally prefixed with !.",
    );
}

function assignment(min: number, max: number) {
  return z
    .union([
      z.number().int().min(min).max(max),
      numericProperty,
      z
        .string()
        .regex(/^(add|sub)\/[0-9]{1,10}$/)
        .refine((v) => {
          const n = Number(v.split("/")[1]);
          return n >= min && n <= max;
        }),
    ])
    .describe(
      "Set an integer or copy a numeric property. Use add/3 or sub/3 for relative changes.",
    );
}

const operator = negatable(
  z.enum([
    "any",
    "any-list",
    "equal",
    "equal-list",
    "includes",
    "includes-list",
    "subset",
    "subset-list",
  ]),
).describe(
  "any, equal, includes or subset. Append -list for a named list. Prefix with ! to negate.",
);
export const knownCommunities = new Set([
  "accept-own",
  "accept-own-nh",
  "blackhole",
  "graceful-shutdown",
  "internet",
  "llgr-stale",
  "no-advertise",
  "no-export",
  "no-export-subconfed",
  "no-llgr",
  "no-peer",
  "route-filter-4",
  "route-filter-6",
  "route-filter-xlate-4",
  "route-filter-xlate-6",
]);
function components(v: string, count: number, max: number) {
  const parts = v.split(":");
  return parts.length === count && parts.every((n) => /^\d{1,10}$/.test(n) && Number(n) <= max);
}
const communities = (valid: (v: string) => boolean) =>
  z
    .string()
    .min(1)
    .max(1024)
    .refine((v) => v.split(",").every(valid));
const standard = communities((v) => knownCommunities.has(v) || components(v, 2, 65535)).describe(
  "Comma-separated AS:value or well-known communities.",
);
const large = communities((v) => components(v, 3, uint32)).describe(
  "Comma-separated AS:value:value communities.",
);
const extended = communities((v) => {
  const [type, admin, local, ...rest] = v.split(":");
  if (!["rt", "soo"].includes(type) || rest.length || !/^\d{1,10}$/.test(local)) return false;
  if (z.ipv4().safeParse(admin).success) return Number(local) <= 65535;
  return (
    /^\d{1,10}$/.test(admin) &&
    Number(admin) <= uint32 &&
    Number(local) <= (Number(admin) > 65535 ? 65535 : uint32)
  );
}).describe(
  "Comma-separated rt:AS:value or soo:AS:value communities. IPv4 administrators are supported.",
);

const matches = cliOptions({
  "dst-len": range(128, false),
  gateway: address,
  "match-chain": negatable(name),
  "routing-table": negatable(name),
  protocol: flags([
    "connected",
    "static",
    "rip",
    "ospf",
    "isis",
    "bgp",
    "vpn",
    "dhcp",
    "fantasy",
    "modem",
    "slaac",
    "bgp-mpls-vpn",
  ]),
  "bgp-atomic-aggregate": z.boolean(),
  "bgp-local-origin": z.boolean(),
  "suppress-hw-offload": z.boolean(),
  "use-te-nexthop": z.boolean(),
  blackhole: z.boolean(),
  "ospf-type": negatable(z.enum(["intra", "inter", "ext1", "ext2", "nssa1", "nssa2"])).describe(
    "intra, inter, ext1, ext2, nssa1 or nssa2, optionally negated.",
  ),
  rpki: negatable(z.enum(["unknown", "valid", "invalid"])).describe(
    "unknown, valid or invalid, optionally negated.",
  ),
  "bgp-origin": flags(["igp", "egp", "incomplete"]),
  "bgp-as-path": asPath,
  "bgp-communities-match": operator,
  "bgp-communities": standard,
  "bgp-communities-list-name": name,
  "bgp-ext-communities-match": operator,
  "bgp-ext-communities": extended,
  "bgp-ext-communities-list-name": name,
  "bgp-large-communities-match": operator,
  "bgp-large-communities": large,
  "bgp-large-communities-list-name": name,
  distance: range(255),
  scope: range(255),
  "scope-target": range(255),
  "bgp-weight": range(65535),
  "bgp-local-pref": range(uint32),
  "bgp-med": range(uint32),
  "bgp-out-med": range(uint32),
  "bgp-as-path-length": range(uint32),
  "ospf-metric": range(uint32),
});
const changes = cliOptions({
  "set-distance": assignment(1, 255),
  "set-scope": assignment(1, 255),
  "set-scope-target": assignment(1, 255),
  "set-bgp-weight": assignment(0, 65535),
  "set-bgp-local-pref": assignment(0, uint32),
  "set-bgp-med": assignment(0, uint32),
  "set-bgp-out-med": assignment(0, uint32),
  "set-suppress-hw-offload": z.boolean(),
  "set-use-te-nexthop": z.boolean(),
  "set-blackhole": z.boolean(),
  "set-gw-check": z.enum(["none", "arp", "ping", "bfd"]),
  "set-gateway": ip,
  // The wizard puts this string inside another quoted expression in the generated rule.
  "set-comment": z
    .string()
    .min(1)
    .max(255)
    .regex(/^[^"\\\r\n\0]+$/),
  "set-bgp-communities": standard,
  "set-bgp-communities-list": name,
  "set-bgp-ext-communities": extended,
  "set-bgp-large-communities": large,
});

export const wizardFields = [
  "as-value",
  "chain",
  "dst",
  "afi",
  ...matches.names.values(),
  ...changes.names.values(),
  "action",
  "jump-target-chain",
  "rpki-verify",
].join(" ");

export const reviewRequest = z.discriminatedUnion("operation", [
  z.strictObject({
    operation: z.literal("test"),
    path: z
      .array(z.number().int().min(1).max(uint32))
      .max(64)
      .describe("Ordered AS numbers. Use [] for an empty AS path."),
    regexp: asPath,
    as_value: z.boolean().optional().describe("Return match or no match in the JSON result field."),
  }),
  z.strictObject({
    operation: z.literal("wizard"),
    chain: z.string().regex(/^mcp-review-[a-z0-9-]{1,32}$/),
    prefix: prefix
      .optional()
      .describe("Exact prefix with inferred ip or ipv6 AFI. Alternative to dst."),
    dst: address.optional(),
    afi: flags(["ip", "ipv6", "l2vpn", "vpnv4", "vpnv6", "l2vpn-cisco"]).optional(),
    ...matches.schema,
    ...changes.schema,
    action: z.enum(["accept", "reject", "jump", "return"]).optional(),
    jump_target_chain: name.optional(),
    rpki_verify: name.optional().describe("RPKI group. Omit action so verification is reachable."),
    confirm_unused_chain: z.string(),
    as_value: z
      .boolean()
      .optional()
      .describe(
        "Create the rule and return the RouterOS result and verified rule as JSON. Review before attaching.",
      ),
  }),
]);

type Wizard = Extract<z.infer<typeof reviewRequest>, { operation: "wizard" }>;
export function wizardCommand(r: Wizard): Cmd | string {
  if (r.confirm_unused_chain !== r.chain) return "Error: Confirm an unused chain.";
  if (r.prefix && r.dst) return "Error: Choose prefix or dst.";
  if (!r.prefix && !r.dst && !r.afi && !matches.supplied(r))
    return "Error: Specify a route matcher.";
  if ((r.action === undefined) === (r.rpki_verify === undefined))
    return "Error: Choose action or rpki_verify. RouterOS emits verification after a terminal action.";
  if ((r.action === "jump") !== (r.jump_target_chain !== undefined))
    return "Error: Only jump requires jump_target_chain.";
  if (r.jump_target_chain === r.chain || (r.match_chain && withoutNot(r.match_chain) === r.chain))
    return "Error: Recursive chain reference.";
  if (r.set_bgp_communities && r.set_bgp_communities_list)
    return "Error: Set communities directly or by list.";
  for (const key of ["bgp_communities", "bgp_ext_communities", "bgp_large_communities"] as const) {
    const match = r[`${key}_match` as const];
    const list = r[`${key}_list_name` as const];
    if (match?.endsWith("-list") ? !list || r[key] : list || Boolean(match) !== Boolean(r[key]))
      return "Error: Pair the community operator with either its values or its named list.";
  }
  const family = r.prefix ? (r.prefix.includes(":") ? "ipv6" : "ip") : undefined;
  if (family && r.afi && family !== r.afi) return "Error: AFI does not match prefix.";
  const afi = r.afi ?? family;
  const dst = r.prefix ?? r.dst;
  const families = afi && !afi.startsWith("!") ? afi.split(",") : [];
  const ipv4Only = families.length > 0 && families.every((v) => v === "ip" || v === "vpnv4");
  const ipv6Only = families.length > 0 && families.every((v) => v === "ipv6" || v === "vpnv6");
  const literal = dst && (ip.safeParse(dst).success || prefix.safeParse(dst).success);
  if (literal && (dst.includes(":") ? ipv4Only : ipv6Only))
    return "Error: AFI does not match destination.";
  const ipv4 = ipv4Only || (literal && !dst.includes(":"));
  if (
    ipv4 &&
    r.dst_len !== undefined &&
    Number(withoutNot(String(r.dst_len)).split("-").at(-1)) > 32
  )
    return "Error: IPv4 prefix lengths cannot exceed 32.";
  const cmd = new Cmd("/routing filter filter-wizard")
    .set("chain", r.chain)
    .opt("afi", afi)
    .opt("dst", dst);
  matches.append(cmd, r);
  changes.append(cmd, r);
  return cmd
    .opt("action", r.action)
    .opt("jump-target-chain", r.jump_target_chain)
    .opt("rpki-verify", r.rpki_verify);
}
