/**
 * Shared Zod field schemas for tool inputs.
 *
 * These encode RouterOS-side naming rules that every relevant tool must enforce
 * the same way, so a bad value is rejected once at the input boundary with an
 * actionable message rather than being quoted faithfully by `quoteValue` and then
 * failing device-side with a cryptic parser error.
 */
import { z } from "zod";
import ipaddr from "ipaddr.js";
import { addressInterval, numeric } from "./address-interval";
import { scaledValue } from "./routeros-parse";
import { routerOSDurationNanos } from "./routeros-time";

export const routerUint32 = z.int().min(0).max(4294967295);
/** Accept RouterOS decimal and hex values as well as native MCP integers. */
export function switchNumber(max: number) {
  return z
    .union([
      z.int().min(0).max(max),
      z
        .string()
        .regex(/^(?:\d+|0x[\da-f]+)$/i)
        .refine((v) => Number(v) <= max),
    ])
    .describe(`Integer from 0 to ${max}.`);
}

const tpid = switchNumber(65535)
  .optional()
  .describe("16-bit VLAN tag protocol identifier, e.g. 0x8100.");
const assignment = z
  .enum(["none", "untagged-and-priority-tagged-frame-only", "tagged-frame-only", "all"])
  .optional();
/** Expand a CRS priority table so a compressed range and its individual entries compare equally. */
export function crsMapping(value: string, target: number | "color") {
  const slots: string[] = [];
  for (const pair of value.split(",")) {
    const m = /^(\d{1,2})(?:-(\d{1,2}))?:(\d{1,2}|green|yellow|red|drop)$/.exec(pair);
    if (!m) return;
    const start = Number(m[1]);
    const end = Number(m[2] ?? m[1]);
    const result = m[3]!;
    if (start > end || end > 15) return;
    if (target === "color") {
      if (!Number.isNaN(Number(result))) return;
    } else if (Number.isNaN(Number(result)) || Number(result) > target) return;
    for (let i = start; i <= end; i++) {
      if (slots[i] !== undefined) return;
      slots[i] = target === "color" ? result : String(Number(result));
    }
  }
  return slots.join(",");
}

function crsMap(target: number | "color") {
  const choices = target === "color" ? "green, yellow, red or drop" : `0..${target}`;
  const help = `Comma-separated disjoint 0..15 inputs or ranges mapped to ${choices}, e.g. ${target === "color" ? "0-7:green,8-15:red" : "0-7:0,8-15:1"}.`;
  return z
    .string()
    .max(16 * "15-15:yellow,".length - 1)
    .refine((v) => crsMapping(v, target) !== undefined, help)
    .optional()
    .describe(help);
}

export function crsList(options: string[], label: string) {
  const help = `${label}. Comma-separated choices from ${options.join(", ")}.`;
  return z
    .string()
    .max(255)
    .refine((value) => {
      const names = value.split(",");
      return names.length === new Set(names).size && names.every((name) => options.includes(name));
    }, help)
    .optional()
    .describe(help);
}
const queueDrops = crsList(
  ["red", "yellow", "green", ...Array.from({ length: 8 }, (_, i) => `queue${i}`)],
  "Queue drop counter flags",
);
export const switchPortNames = z
  .string()
  .max(4096)
  .refine((value) => {
    const names = value.split(",");
    return (
      new Set(names).size === names.length &&
      names.every((name) => name.length > 0 && name.trim() === name && !/[;\p{Cc}]/u.test(name))
    );
  }, "Supply distinct port names separated by commas.")
  .optional()
  .describe("Comma-separated switch ports. Review access to the management VLAN first.");

export const crsPortLists = {
  qos_scheme_precedence: crsList(
    [
      "pcp-based",
      "vlan-based",
      "protocol-based",
      "da-based",
      "sa-based",
      "dscp-based",
      "ingress-acl-based",
    ],
    "QoS schemes in precedence order",
  ),
  pcp_based_qos_drop_precedence_mapping: crsMap("color"),
  pcp_based_qos_dscp_mapping: crsMap(63),
  pcp_based_qos_dei_mapping: crsMap(1),
  pcp_based_qos_pcp_mapping: crsMap(7),
  pcp_based_qos_priority_mapping: crsMap(15),
  priority_to_queue: crsMap(7),
  per_queue_scheduling: z
    .string()
    .max(160)
    .refine((value) => {
      const queues = value.split(",");
      return (
        queues.length <= 8 &&
        queues.every((entry) => {
          const match = /^(?:strict-priority|wrr-group[01])(?::(\d{1,3}))?$/.exec(entry);
          return match && Number(match[1] ?? 0) <= 255;
        })
      );
    }, "Use up to eight queue policies with optional weights of 0..255.")
    .optional()
    .describe(
      "One policy per queue in order. Use strict-priority, wrr-group0 or wrr-group1 with optional :weight (0..255), separated by commas.",
    ),
  custom_drop_counter_includes: crsList(
    [
      "device-loopback",
      "fdb-hash-violation",
      "exceeded-port-learn-limitation",
      "dynamic-station-move",
      "static-station-move",
      "ufdb-source-drop",
      "host-source-drop",
      "unknown-host",
      "ingress-vlan-filtered",
    ],
    "Port drop counter flags",
  ),
  queue_custom_drop_counter0_includes: queueDrops,
  queue_custom_drop_counter1_includes: queueDrops,
  policy_drop_counter_includes: crsList(
    ["ingress-policing", "ingress-acl", "egress-policing", "egress-acl"],
    "Policy drop counter flags",
  ),
};
const analyzerPort = z
  .string()
  .max(255)
  .regex(/^(?!\d+$|\*|\s)(?!.*\s$)[^,;\p{Cc}]+$/u);
const mirrorPort = analyzerPort.regex(/^(?!cpu$)/);
export const switchMirrorPorts = {
  mirror_source: mirrorPort
    .optional()
    .describe("Exact source port on this chip, or none. Prestera uses per-port direction flags."),
  mirror_target: analyzerPort
    .optional()
    .describe(
      "Exact local monitor port, cpu on supported chips, or none. Check for CPU loops across bridged chips.",
    ),
};
export const crsPortControls = {
  ...crsPortLists,
  mirror_ingress: z
    .boolean()
    .optional()
    .describe("Copy incoming frames from this port to the configured analyzer."),
  mirror_egress: z
    .boolean()
    .optional()
    .describe("Copy outgoing frames from this port to the configured analyzer."),
  mirror_ingress_target: mirrorPort
    .optional()
    .describe("Local ingress analyzer port on 88E6393X, 88E6191X or 88E6190, or none."),
  allow_unicast_loopback: z.boolean().optional(),
  allow_multicast_loopback: z.boolean().optional(),
  action_on_static_station_move: z
    .enum(["forward", "redirect-to-cpu", "copy-to-cpu", "drop"])
    .optional(),
  ingress_customer_tpid_override: tpid,
  egress_customer_tpid_override: tpid,
  ingress_service_tpid_override: tpid,
  egress_service_tpid_override: tpid,
  learn_limit: switchNumber(4294967295)
    .optional()
    .describe(
      "Limit the MAC addresses learned on this port. The chip determines the effective range.",
    ),
  drop_secure_static_mac_move: z.boolean().optional(),
  drop_dynamic_mac_move: z.boolean().optional(),
  drop_when_ufdb_entry_src_drop: z.boolean().optional(),
  isolation_leakage_profile_override: switchNumber(31)
    .optional()
    .describe("0 for an uplink, 1 for an isolated port, 2..31 for a community."),
  vlan_type: z.enum(["edge-port", "network-port"]).optional(),
  allow_fdb_based_vlan_translate: z.boolean().optional(),
  allow_mac_based_service_vlan_assignment_for: assignment,
  allow_mac_based_customer_vlan_assignment_for: assignment,
  filter_untagged_frame: z.boolean().optional(),
  filter_priority_tagged_frame: z.boolean().optional(),
  filter_tagged_frame: z.boolean().optional(),
  egress_vlan_tag_table_lookup_key: z.enum(["egress-vid", "according-to-bridge-type"]).optional(),
  egress_vlan_mode: z.enum(["untagged", "tagged", "unmodified"]).optional(),
  default_customer_pcp: switchNumber(7).optional(),
  default_service_pcp: switchNumber(7).optional(),
  pcp_propagation_for_initial_pcp: z.boolean().optional(),
  egress_pcp_propagation: z.boolean().optional(),
  dscp_based_qos_dscp_to_dscp_mapping: z.boolean().optional(),
  pcp_or_dscp_based_qos_change_dei: z.boolean().optional(),
  pcp_or_dscp_based_qos_change_pcp: z.boolean().optional(),
  pcp_or_dscp_based_qos_change_dscp: z.boolean().optional(),
};
export const crsChipLists = {
  drop_if_no_vlan_assignment_on_ports: switchPortNames,
  drop_if_invalid_or_src_port_not_member_of_vlan_on_ports: switchPortNames,
};
export const crsChipControls = {
  ...crsChipLists,
  mirror_egress_target: mirrorPort
    .optional()
    .describe("Local egress analyzer port on 88E6393X, 88E6191X or 88E6190, or none."),
  unicast_fdb_timeout: z
    .string()
    .refine((value) => routerOSDurationNanos(value) !== null, "Supply a RouterOS duration.")
    .optional()
    .describe("Unicast forwarding database timeout, e.g. 5m."),
  bridge_type: z
    .enum(["customer-vid-used-as-lookup-vid", "service-vid-used-as-lookup-vid"])
    .optional(),
  unknown_vlan_lookup_mode: z.enum(["ivl", "svl"]).optional(),
  forward_unknown_vlan: z.boolean().optional(),
  use_svid_in_one2one_vlan_lookup: z.boolean().optional(),
  use_cvid_in_one2one_vlan_lookup: z.boolean().optional(),
  mac_level_isolation: z.boolean().optional(),
  multicast_lookup_mode: z.enum(["dst-mac-and-vid-always", "dst-ip-and-vid-for-ipv4"]).optional(),
  override_existing_when_ufdb_full: z.boolean().optional(),
};

export const dnsPacketSize = z.int().min(64).max(65507);
export const dnsCacheSize = routerUint32.min(64);
export const dohLimit = routerUint32.min(1);
export const radioMtu = z
  .int()
  .min(32)
  .max(2290)
  .describe("Use 32..2290 bytes within the radio's MTU limits.");
export const mplsMtu = scaledInteger(512, 65535).describe(
  "MPLS MTU in bytes, including labels. Use 512..65535, decimal scales or hex.",
);
export const eoipv6Id = z
  .int()
  .min(0)
  .max(4095)
  .describe("Required for EoIP over IPv6. Use 0..4095.");
export const dhcp6PoolLength = z
  .int()
  .min(32)
  .max(128)
  .describe("Use 32..128, at least the delegated prefix length.");
export const serialBaud = z.enum([
  "auto",
  "50",
  "75",
  "110",
  "134",
  "150",
  "200",
  "300",
  "600",
  "1200",
  "1800",
  "2400",
  "4800",
  "9600",
  "19200",
  "38400",
  "57600",
  "115200",
  "230400",
  "460800",
  "500000",
  "576000",
  "921600",
  "1000000",
  "1152000",
  "1500000",
  "2000000",
  "2500000",
  "3000000",
  "3500000",
  "4000000",
]);
export const serialLatency = z.int().min(0).max(255);

export function measurementTime(minMs: number, maxMs: number) {
  return z
    .string()
    .max(32)
    .refine((value) => {
      const ns = routerOSDurationNanos(value);
      return ns !== null && ns >= BigInt(minMs) * 1000000n && ns <= BigInt(maxMs) * 1000000n;
    }, "Time outside the supported measurement interval")
    .optional();
}

// Subsecond values can silently turn into "disabled", "always" or "none" on RouterOS.
export function wholeSecondTimer(keyword: string, minimum = 0, maximum = 4294967295) {
  const hint = `Use ${keyword} or a RouterOS duration in whole seconds (${minimum}..${maximum}).`;
  return z
    .string()
    .refine((value) => {
      if (value === keyword) return true;
      const nanos = routerOSDurationNanos(value);
      return (
        nanos !== null &&
        nanos % 1000000000n === 0n &&
        nanos >= BigInt(minimum) * 1000000000n &&
        nanos <= BigInt(maximum) * 1000000000n
      );
    }, hint)
    .describe(hint);
}

/** Reject fractions that RouterOS would truncate in an unsigned millisecond timer. */
export function wholeMillisecondTimer(minimum: number, maximum = 4294967295) {
  const hint = `Use a duration in whole milliseconds from ${minimum} to ${maximum} ms.`;
  return z
    .string()
    .trim()
    .refine((v) => {
      const ns = routerOSDurationNanos(v);
      return (
        ns !== null &&
        ns >= BigInt(minimum) * 1000000n &&
        ns <= BigInt(maximum) * 1000000n &&
        ns % 1000000n === 0n
      );
    }, hint)
    .describe(hint);
}

export const flowCache = z
  .enum([
    "1k",
    "2k",
    "4k",
    "8k",
    "16k",
    "32k",
    "64k",
    "128k",
    "256k",
    "512k",
    "1M",
    "2M",
    "4M",
    "8M",
    "16M",
    "32M",
  ])
  .describe("Flow cache size. Use a power of two from 1k through 32M.");
/** Keep address-list expiry precise. Subsecond values can turn a temporary entry into one that lasts until reboot. */
export const firewallListTimeout = wholeSecondTimer("none-dynamic", 0, 21474836)
  .or(z.literal("none-static"))
  .describe(
    "Whole seconds from 0 to 21474836 (35w3d13h13m56s), none-dynamic (also 0s) or none-static.",
  );
export const flowTimeout = wholeSecondTimer("30m", 1);
export const accountingInterval = wholeSecondTimer("0s");
/** Validate in native units so a decimal prefix or a hex literal cannot hide overflow. */
export function scaledInteger(min: number, max: number | bigint, unit?: "bps" | "%" | "C") {
  const hint = `Use ${min}..${String(max)} whole units${unit ? ` (${unit})` : ""}. Decimal scales and hex are supported.`;
  return z
    .union([
      z
        .int()
        .min(min)
        .max(typeof max === "bigint" ? Number.MAX_SAFE_INTEGER : max),
      z.string().min(1).max(64),
    ])
    .refine((raw) => {
      const s = String(raw);
      const n = scaledValue(unit && s.endsWith(unit) ? s.slice(0, -unit.length) : s);
      return n !== undefined && n >= min && n <= max;
    }, hint)
    .describe(hint);
}

const dhcp4Codes = { hostname: 12, "vendor-specific": 43, "vendor-class-id": 60, "client-id": 61 };
const dhcp4Number = scaledInteger(1, 254);
const dhcpServerCode = dhcp4Number
  .or(z.literal("vendor-specific"))
  .describe("Use 1..254 or vendor-specific (43).");
export const dhcp6OptionCode = scaledInteger(1, 65535);
export const dhcpCodeFields: Readonly<Record<string, { code: z.ZodType }>> = {
  "/ip/dhcp-client/option": {
    code: dhcp4Number
      .or(z.enum(Object.keys(dhcp4Codes)))
      .describe(
        "Use 1..254, hostname (12), vendor-specific (43), vendor-class-id (60) or client-id (61).",
      ),
  },
  "/ip/dhcp-server/option": { code: dhcpServerCode },
  "/ip/dhcp-server/matcher": { code: dhcpServerCode },
  "/ipv6/dhcp-client/option": { code: dhcp6OptionCode },
  "/ipv6/dhcp-server/option": { code: dhcp6OptionCode },
  "/ipv6/dhcp-relay/option": { code: dhcp6OptionCode },
};

/** Use decimal on the wire. RouterOS 6 rejects option names and 7.17.2 misses quoted hex in find. */
export function dhcpCodeNumber(code: string | number) {
  return Object.hasOwn(dhcp4Codes, code)
    ? dhcp4Codes[code as keyof typeof dhcp4Codes]
    : Number(scaledValue(String(code)));
}

export const ipv4Netmask = z
  .ipv4()
  .refine(
    (mask) =>
      ipaddr.IPv4.isValid(mask) && ipaddr.IPv4.parse(mask).prefixLengthFromSubnetMask() !== null,
    "Expected a contiguous IPv4 netmask",
  );
export const dhcpNetworkMask = z
  .union([
    z.int().min(0).max(32),
    z
      .string()
      .regex(/^(?:[0-9]+|0x[0-9a-fA-F]+)$/)
      .refine((v) => Number(v) <= 32),
    ipv4Netmask,
  ])
  .describe(
    "Use a prefix length from 0 to 32 or a contiguous dotted mask. Zero uses the network prefix.",
  );
export const dhcpCustomId = scaledInteger(0, 4294967295).describe(
  "Use a 32-bit IAID in decimal or hexadecimal. Unavailable on RouterOS 7.17.2.",
);
export const dhcpIaid = z.union([
  z.uint32(),
  z
    .string()
    .trim()
    .regex(/^(?:[0-9]+|0x[0-9a-fA-F]+)$/)
    .refine((v) => Number(v) <= 4294967295, "Expected a 32-bit IAID"),
]);
export const dhcpAgentId = z
  .string()
  .trim()
  .regex(/^(?:0x)?(?:[a-fA-F0-9]{2})+$/)
  .describe(
    "Use complete hexadecimal bytes with an optional 0x prefix. Unavailable on RouterOS 6 and 7.17.2.",
  );
export const dhcpAllocationTime = wholeSecondTimer("0s");
export const dhcpDuid = z
  .string()
  .regex(/^0x(?:[\da-fA-F]{2})+$/, "Use a 0x-prefixed DUID in hexadecimal octets");
export const dhcpBindingAddress = z.union([z.ipv6(), z.cidrv6()]);
export const dhcpIaType = z.enum(["pd", "na"]);
export const dhcpLeaseStatus = z.enum([
  "waiting",
  "testing",
  "declined",
  "offered",
  "bound",
  "authorizing",
  "conflict",
]);
export const dhcpBindingStatus = z.enum(["waiting", "offered", "bound"]);

const clientStates = [
  "stopped",
  "searching...",
  "requesting...",
  "bound",
  "renewing...",
  "rebinding...",
  "error",
  "searching",
  "requesting",
  "renewing",
  "rebinding",
] as const;
export const dhcpClientStatus = z.enum(clientStates);
export const dhcp6ClientStatus = z.enum([
  ...clientStates,
  "idle",
  "stopping...",
  "declining...",
  "requesting-info...",
  "confirming...",
  "stopping",
  "declining",
  "requesting-info",
  "confirming",
]);

/** Expand shorthand before RouterOS can interpret requesting as an ambiguous DHCPv6 state. */
export function dhcpClientWireStatus(value: string) {
  return dhcp6ClientStatus.options.find((state) => state === `${value}...`) ?? value;
}

/** Unknown client states can match stopped clients. Lease and binding menus can reject the command. */
export function validDhcpStatus(menu: string, value: unknown) {
  if (menu === "/ip/dhcp-client") return dhcpClientStatus.safeParse(value).success;
  if (menu === "/ipv6/dhcp-client") return dhcp6ClientStatus.safeParse(value).success;
  if (menu === "/ip/dhcp-server/lease") return dhcpLeaseStatus.safeParse(value).success;
  if (menu === "/ipv6/dhcp-server/binding") return dhcpBindingStatus.safeParse(value).success;
  return true;
}

// Numeric selectors are transient console positions. A leading * belongs to stable IDs.
export const inventoryItemName = z
  .string()
  .min(1)
  .max(512)
  .regex(
    /^(?!\*|\d+(?:-\d+)?$)\S(?:[^\r\n]*\S)?$/,
    "Use an exact non-numeric item name without outer whitespace",
  )
  .refine((name) => !name.includes("\0"), "An item name cannot contain NUL");

export const tableFilter = z
  .object({
    field: z.string().min(1),
    operator: z
      .enum(["=", "!=", "<", "<=", ">", ">=", "~", "in", "contains"])
      .optional()
      .describe(
        "Default =. Use ~ for a RouterOS pattern, in for field in value, contains for value in field.",
      ),
    value: z.union([z.string().max(512), z.boolean()]),
  })
  .strict();

/** Preserve filters that use special RouterOS flags or a separate on-device lookup. */
export function supportsTableFilter(
  menu: string,
  { field, operator, value }: z.infer<typeof tableFilter>,
  matchAny: boolean,
) {
  const protocol = menu === "/ip/ipsec/installed-sa" && (field === "AH" || field === "ESP");
  if (protocol && matchAny) return false;
  if (
    field === "code" &&
    dhcpCodeFields[menu] &&
    !["~", "in", "contains"].includes(operator ?? "=")
  )
    return dhcpCodeFields[menu].code.safeParse(value).success;
  if (menu === "/ip/dhcp-server/matcher" && field === "matching-type" && operator !== "~")
    return value === "exact" || value === "substring";
  // RouterOS can wrap 4294967296 to zero and select the wrong association.
  if (typeof value === "string" && operator !== "~") {
    if (field === "iaid") return dhcpIaid.safeParse(value).success;
    if (field === "custom-iana-id" || field === "custom-iapd-id")
      return dhcpCustomId.safeParse(value).success;
  }
  if (!operator) return true;
  if (typeof value !== "string") return false;
  if (operator === "=") return true;
  if (
    protocol ||
    field === "DHCP" ||
    field === "HTTPS" ||
    field.includes(" ") ||
    (menu === "/user/active" && field === "by-romon") ||
    (menu === "/user-manager/session" && field === "status")
  )
    return false;
  return true;
}

// The CLI advertises uint32 but stores larger positive values as 2147483647.
export const dhcpClientMacLimit = z
  .union([z.literal("unlimited"), z.int().min(0).max(2147483647)])
  .describe("Use 0..2147483647 leases per client MAC or unlimited.");
export const dhcpLeaseTime = wholeSecondTimer("30m", 1);
export const dhcp6LeaseTime = wholeSecondTimer("3d");
export const dhcpBootpTime = wholeSecondTimer("lease-time")
  .or(z.literal("forever"))
  .describe("Use lease-time, forever or a duration in whole seconds (0..4294967295).");
export const dhcpDelay = wholeSecondTimer("none");

export const dhcpRelayDelay = z
  .string()
  .trim()
  .pipe(wholeSecondTimer("none"))
  .describe(
    "Minimum client delay before forwarding, e.g. 5s or 1m30s. Use none or zero to disable the threshold.",
  );

export const wifiSsidValue = z
  .string()
  .max(32)
  .refine((v) => Buffer.byteLength(v) <= 32, "Maximum 32 bytes")
  .describe("SSID up to 32 UTF-8 bytes.");
export const wifiSsid = wifiSsidValue.min(1).describe(wifiSsidValue.description!);

// The 7.26 reference lists a second configuration layout. CHR does not advertise these fields.
const wifiDriverDuration = z
  .string()
  .refine((value) => {
    const ns = routerOSDurationNanos(value);
    return ns !== null && ns <= 9223372036854775807n;
  })
  .describe("RouterOS interval on drivers advertising this field.");
export const wifiDriverFields = {
  "max-sta-count": routerUint32
    .min(1)
    .describe("Station limit on drivers advertising max-sta-count."),
  "multicast-helper": z
    .enum(["default", "disabled", "full", "dhcp"])
    .describe("Use default, disabled, full or dhcp."),
  "rx-chains": z
    .string()
    .regex(/^[0-3](?:,[0-3])*$/)
    .describe("Comma-separated receive chains 0..3. Use unset to inherit."),
  "guard-interval": z.enum(["any", "long"]).describe("Use any or long."),
  "load-balancing-group": z
    .string()
    .min(1)
    .max(255)
    .regex(/^[^\p{Cc}]+$/u)
    .describe("Exact load balancing group name."),
  "hw-retries": routerUint32.describe("Whole retry count supported by the driver."),
  "hw-protection-threshold": routerUint32.describe(
    "Whole protection threshold supported by the driver.",
  ),
  "frame-lifetime": wifiDriverDuration,
  "disconnect-timeout": wifiDriverDuration,
  "keepalive-frames": z.enum(["enabled", "disabled"]).describe("Use enabled or disabled."),
};
export const wifiDriverOverrides = Object.fromEntries(
  Object.entries(wifiDriverFields).map(([field, schema]) => [`configuration.${field}`, schema]),
) as { [K in keyof typeof wifiDriverFields as `configuration.${K}`]: (typeof wifiDriverFields)[K] };

export function validScopedIPv6(entry: string) {
  const [address, scope, extra] = entry.split("%");
  return (
    extra === undefined &&
    z.ipv6().safeParse(address).success &&
    (scope === undefined || scope.trim().length > 0)
  );
}

export const dhcpServers = z
  .string()
  .regex(/^[^\p{Cc}]+$/u)
  .refine(
    (list) =>
      list.split(",").every((entry) => {
        const address = entry.trim();
        return (
          address !== "0.0.0.0" &&
          address !== "255.255.255.255" &&
          z.ipv4().safeParse(address).success
        );
      }),
    "Expected one or more valid upstream DHCP server IPv4 addresses.",
  )
  .describe(
    "Comma-separated upstream DHCP server IPv4 addresses. Use dhcp_server_vrf for the routing table.",
  );

export const dhcpv6Servers = z
  .string()
  .regex(/^[^\p{Cc}]+$/u)
  .refine(
    (list) => list.split(",").every((entry) => validScopedIPv6(entry.trim())),
    "Use comma-separated IPv6 addresses with an optional %interface per address.",
  )
  .describe("Upstream DHCPv6 servers, e.g. 2001:db8::1,fe80::2%ether3.");

export const watchdogTimeout = z
  .string()
  .trim()
  .refine((value) => {
    const ns = routerOSDurationNanos(value);
    return ns !== null && ns >= 10000000000n && ns <= 600000000000n && ns % 1000000000n === 0n;
  }, "Use whole seconds from 10s to 10m.")
  .describe("Time for six watchdog pings. Use whole seconds from 10s to 10m.");
export const watchdogDelay = z
  .string()
  .trim()
  .refine((value) => {
    const ns = routerOSDurationNanos(value);
    return ns !== null && ns >= 0n && ns <= 42949672950000000n && ns % 10000000n === 0n;
  }, "Use 0..42949672950ms in 10ms increments.")
  .describe("Delay after boot before pinging. Use 0..42949672950ms in 10ms increments.");
export const watchdogAddress = z
  .union([
    z.literal("none"),
    z.ipv4(),
    z
      .string()
      .regex(/^[^,\p{Cc}]+$/u)
      .refine((v) => v.trim() === v && validScopedIPv6(v))
      .describe("One IPv6 address, optionally scoped to an interface, e.g. fe80::1%ether3."),
  ])
  .describe(
    "Use a single IPv4 or IPv6 address (optional %interface) or none. Six failed pings can trigger repeated reboots.",
  );

/** Preserve the configured interval in the unit stored by the RouterOS menu. */
export function wholeUnitTimer(unit: "s" | "us", min = 0, max = 4294967295) {
  const scale = unit === "s" ? 1000000000n : 1000n;
  const hint = `Use ${min}..${max} whole ${unit === "s" ? "seconds" : "microseconds"} in RouterOS duration syntax.`;
  return z
    .string()
    .trim()
    .refine((v) => {
      const ns = routerOSDurationNanos(v);
      return (
        ns !== null && ns % scale === 0n && ns >= BigInt(min) * scale && ns <= BigInt(max) * scale
      );
    }, hint)
    .describe(hint);
}

/** Reject a prefix that would match more hosts than the supplied address suggests. */
export function hostOrNetwork(family: 4 | 6) {
  const value = family === 4 ? z.union([z.ipv4(), z.cidrv4()]) : z.union([z.ipv6(), z.cidrv6()]);
  return value.refine((v) => {
    const range = addressInterval(v, family);
    return range && range.low === numeric(v.split("/")[0]!);
  }, "Use a host address or a network prefix with zero host bits.");
}

const network4 = hostOrNetwork(4);
const network6 = hostOrNetwork(6);

/** RouterOS prints a prefix length even when a DHCP subnet was added with a dotted mask. */
export function dhcpNetworkPrefix(raw: string) {
  const [address, mask, extra] = raw.split("/");
  if (!mask || extra !== undefined) return;
  const length = ipv4Netmask.safeParse(mask).success
    ? ipaddr.IPv4.parse(mask).prefixLengthFromSubnetMask()
    : mask;
  const prefix = `${address}/${length}`;
  if (network4.safeParse(prefix).success) return prefix;
}

export const dhcpSubnet = z
  .string()
  .refine((value) => !!dhcpNetworkPrefix(value), "Use an aligned IPv4 subnet.")
  .describe("IPv4 network with zero host bits and a prefix length or contiguous dotted mask.");
export const dhcpAddressList = z
  .string()
  .refine(
    (value) =>
      value === "" || value.split(",").every((address) => z.ipv4().safeParse(address).success),
    "Use IPv4 addresses.",
  )
  .describe("Comma-separated IPv4 addresses or an empty string to clear the list.");
export const bfdAddresses = z
  .string()
  .trim()
  .refine(
    (list) =>
      list
        .split(",")
        .every((entry) => (entry.includes(":") ? network6 : network4).safeParse(entry).success),
    "Use IPv4 or IPv6 hosts or networks with zero host bits.",
  )
  .describe("Comma-separated IPv4 or IPv6 hosts or network prefixes with zero host bits.");

export const igmpSubnets = z
  .string()
  .trim()
  .refine(
    (list) =>
      !list ||
      list.split(",").every((entry) => {
        const [address, mask, extra] = entry.split("/");
        if (!mask || extra !== undefined) return false;
        const bits =
          mask.includes(".") && ipaddr.IPv4.isValidFourPartDecimal(mask)
            ? ipaddr.IPv4.parse(mask).prefixLengthFromSubnetMask()
            : mask;
        return bits !== null && network4.safeParse(`${address}/${bits}`).success;
      }),
    "Use IPv4 networks with zero host bits and a prefix length or contiguous netmask.",
  )
  .describe("Comma-separated IPv4 networks, e.g. 10.0.0.0/8. Empty clears the list.");

export const bfdInterval = wholeUnitTimer("us");
export const igmpInterval = wholeSecondTimer("125s", 1, 3600);
export const igmpRobustness = z.int().min(1).max(7).describe("IGMP robustness from 1 to 7.");

export const ldpTimers = {
  "hello-interval": wholeSecondTimer("5s"),
  "hold-time": wholeSecondTimer("15s"),
};

/** The RTR CLI accepts integer seconds. Keep earlier duration inputs without rounding them. */
export function rpkiSeconds(value: string | number | undefined) {
  if (typeof value !== "string") return value;
  const nanos = routerOSDurationNanos(value);
  if (nanos === null || nanos % 1000000000n !== 0n) throw new Error("Expected whole seconds.");
  return Number(nanos / 1000000000n);
}

function rpkiInterval(min: number, max: number, example: string) {
  return z
    .union([z.int().min(min).max(max), wholeSecondTimer(example, min, max)])
    .describe(`Use ${min}..${max} whole seconds or an equivalent duration such as ${example}.`);
}

export const rpkiIntervals = {
  "refresh-interval": rpkiInterval(1, 86400, "10m"),
  "retry-interval": rpkiInterval(1, 7200, "30s"),
  "expire-interval": rpkiInterval(600, 172800, "2h"),
};

export const ospfLinkTimer = z
  .string()
  .refine((value) => {
    const ns = routerOSDurationNanos(value);
    return ns !== null && ns >= 1000000000n && ns <= 65535000000000n && ns % 1000000000n === 0n;
  }, "Expected a whole number of seconds from 1 to 65535.")
  .describe("OSPF interval from 1 to 65535 whole seconds, e.g. 10s.");

export const peerAddress = z.union([z.ipv4(), z.ipv6()]);
export const scopedPeerAddress = z
  .string()
  .refine((value) => {
    const [ip, iface, extra] = value.split("%");
    return (
      peerAddress.safeParse(ip).success &&
      extra === undefined &&
      (iface === undefined || (iface.trim().length > 0 && !/\p{Cc}/u.test(iface)))
    );
  })
  .describe("A complete IPv4 or IPv6 address with an optional %interface suffix.");
// Only an explicit empty string may clear an inherited routing list.
const routingSelection = z
  .string()
  .refine((value) => value === "" || value.trim().length > 0)
  .overwrite((value) =>
    value
      .split(",")
      .map((item) => item.trim())
      .join(","),
  );
// CHR preserves host bits in IPv4 prefixes but silently masks them in IPv6.
export const routingMatch = z
  .union([z.ipv4(), z.cidrv4(), network6])
  .describe("Use a complete IPv4 or IPv6 host or prefix with zero IPv6 host bits.");
export const ospfNetwork = routingMatch;
export const ospfNetworks = routingSelection
  .refine(
    (list) => list === "" || list.split(",").every((entry) => ospfNetwork.safeParse(entry).success),
    "Use complete IPv4 or IPv6 addresses or prefixes with zero IPv6 host bits.",
  )
  .describe(
    "Comma-separated IPv4 or IPv6 addresses or prefixes. IPv6 prefixes require zero host bits. Empty text clears networks on copy.",
  );
export const ripSources = routingSelection
  .refine(
    (list) => list === "" || list.split(",").every((entry) => peerAddress.safeParse(entry).success),
    "Expected complete IPv4 or IPv6 addresses without prefixes or interface suffixes.",
  )
  .describe(
    "Comma-separated IPv4 or IPv6 addresses without prefixes or interface suffixes. RouterOS 7 allows these without interfaces. Empty text clears the list on copy.",
  );
export const pimGroup = z
  .union([peerAddress, z.cidrv4(), z.cidrv6()])
  .refine(
    (value) => ipaddr.parse(value.split("/")[0]!).range() === "multicast",
    "Expected a multicast group address or prefix.",
  )
  .describe("One multicast address or prefix, e.g. 239.0.0.0/8 or ff00::/8.");
export const pimSources = z
  .string()
  .trim()
  .refine(
    (list) => list.split(",").every((entry) => peerAddress.safeParse(entry).success),
    "Expected comma-separated IPv4 or IPv6 addresses without prefixes or interface suffixes.",
  )
  .describe("Comma-separated IPv4 or IPv6 addresses without prefixes or interface suffixes.");
export const pimTimers = {
  "hello-period": wholeSecondTimer("30s"),
  "hello-delay": wholeSecondTimer("5s"),
  "join-prune-period": wholeSecondTimer("1m"),
  "override-interval": wholeMillisecondTimer(0),
  "propagation-delay": wholeMillisecondTimer(0),
};
export const pimSptInterval = wholeSecondTimer("1m");

/** Validate only the family supplied by the caller. A copy can inherit the source AFI. */
export function pimInstanceError(afi: unknown, length: unknown, range: unknown) {
  if (afi === undefined) return;
  const ipv6 = afi === "ipv6";
  if (!ipv6 && Number(length) > 32) return "IPv4 RP hash masks cannot exceed 32 bits.";
  if (typeof range === "string" && range.includes(":") !== ipv6)
    return "The SSM range must match the instance address family.";
}

/** A mismatched RP and group can be stored but remain inactive. */
export function pimGroupError(address: unknown, group: unknown) {
  if (
    typeof address === "string" &&
    typeof group === "string" &&
    address.split("%")[0]!.includes(":") !== group.includes(":")
  )
    return "Use the same address family for the RP and multicast group.";
}

export const zerotierNetwork = z.string().regex(/^[a-fA-F0-9]{16}$/);
export const zerotierPriorities = z
  .string()
  .trim()
  .refine(
    (value) =>
      value === "" ||
      value.split(",").every((item) => {
        const i = item.lastIndexOf(":");
        const priority = item.slice(i + 1);
        return (
          i > 0 &&
          !!item.slice(0, i).trim() &&
          /^\d+$/.test(priority) &&
          Number(priority) <= 4294967295
        );
      }),
    "Use interface:priority pairs with priorities from 0 to 4294967295.",
  )
  .describe(
    "Comma-separated interface:priority pairs, e.g. ether1:1,ether2:2. An empty string clears the list.",
  );
function zerotierRange(address: z.ZodType<string>) {
  return z
    .string()
    .trim()
    .refine((v) => {
      const parts = v.split("-");
      return !v || (parts.length <= 2 && parts.every((p) => address.safeParse(p).success));
    }, "Use one address or first-last, or an empty string to clear.");
}
const route4 = { address: z.ipv4(), prefix: z.cidrv4() };
const route6 = { address: z.ipv6(), prefix: z.cidrv6() };
export const zerotierControllerFields = {
  "ip-range": zerotierRange(z.ipv4()).describe("IPv4 address or range. Empty clears the pool."),
  "ip6-range": zerotierRange(z.ipv6()).describe("IPv6 address or range. Empty clears the pool."),
  routes: z
    .string()
    .trim()
    .refine(
      (v) =>
        !v ||
        v.split(",").every((item) => {
          const [dst = "", gw, ...extra] = item.trim().split("@");
          const v6 = dst.includes(":");
          const route = v6 ? route6 : route4;
          return (
            !extra.length &&
            (route.address.safeParse(dst).success || route.prefix.safeParse(dst).success) &&
            (gw === undefined || route.address.safeParse(gw).success)
          );
        }),
      "Use destinations with optional same-family gateways.",
    )
    .describe(
      "Comma-separated destinations, optionally followed by @gateway. Use an empty string to clear all routes.",
    ),
  mtu: z
    .int()
    .min(0)
    .max(4294967295)
    .describe(
      "RouterOS stores an unsigned 32-bit MTU. Choose a size supported by all network members.",
    ),
  "multicast-limit": z
    .int()
    .min(0)
    .max(4294967295)
    .describe("Maximum multicast recipients, 0 to 4294967295."),
};
export const zerotierPort = z
  .int()
  .min(0)
  .max(65535)
  .describe("Unique UDP port, or 0 for automatic assignment.");
export const zerotierIdentitySecret = z
  .string()
  .regex(/^[a-fA-F0-9]{10}:0:[a-fA-F0-9]{128}:[a-fA-F0-9]{128}$/)
  .toLowerCase()
  .optional()
  .describe(
    "Restore a complete ZeroTier identity only on a disabled instance. Includes private key material. Use a trusted client and keep the original node offline.",
  );
export const zerotierHintFields = {
  identity: z
    .string()
    .regex(/^[a-fA-F0-9]{10}:0:[a-fA-F0-9]+$/)
    .optional()
    .describe("Public ZeroTier identity only. Do not include the private component."),
  instance: z.string().trim().min(1).optional(),
  addresses: z
    .string()
    .trim()
    .min(1)
    .refine(
      (value) =>
        value.split(",").every((item) => {
          const [address, port, ...extra] = item.trim().split("/");
          return (
            extra.length === 0 &&
            peerAddress.safeParse(address).success &&
            !!port &&
            /^\d{1,5}$/.test(port) &&
            Number(port) >= 1 &&
            Number(port) <= 65535
          );
        }),
      "Use comma-separated IPv4/port or IPv6/port entries, with ports from 1 to 65535.",
    )
    .optional()
    .describe("IP/port pairs separated by commas, e.g. 192.0.2.1/9993,2001:db8::1/9993."),
};

export const routerDateTime = z
  .templateLiteral([z.iso.date(), " ", z.iso.time({ precision: 0 })])
  .describe("YYYY-MM-DD HH:MM:SS using the clock on the router.");

export const byteQuota = z
  .union([
    z.int().nonnegative(),
    z
      .string()
      .regex(/^(?:0|[1-9]\d{0,18})$/)
      .refine((v) => v.length < 19 || v <= "9223372036854775807"),
  ])
  .describe(
    "Byte limit, 0 for unlimited. Supply a decimal string above 9007199254740991, up to 9223372036854775807.",
  );
export const modemDiagnostic = z.enum(["AT+CSQ", "AT+CGMR"]);
export const tlsVersion = z.enum(["any", "only-1.2", "only-1.3", "min-1.2", "min-1.3"]);

const dscpNumber = z.number().int().min(0).max(63);
export const dscpMatch = z.union([
  dscpNumber,
  z.string().regex(/^!?(?:0*[0-9]|0*[1-5][0-9]|0*6[0-3]|0x0*[0-3]?[0-9a-fA-F])$/),
]);
export const clearableDscpMatch = dscpMatch.or(z.literal(""));
export const dscpValue = z.union([
  dscpNumber,
  z.string().regex(/^(?:0*[0-9]|0*[1-5][0-9]|0*6[0-3]|0x0*[0-3]?[0-9a-fA-F])$/),
]);
export const ipv4DscpValue = dscpValue.or(
  z.enum(["from-priority", "from-priority-to-high-3-bits"]),
);
export const packetPriority = z.union([
  z.number().int().min(0).max(7),
  z.string().regex(/^(?:0*|0x0*)[0-7]$/),
  z.enum(["from-dscp", "from-ingress", "from-dscp-high-3-bits"]),
]);

export const netinstallInterface = z
  .string()
  .min(1)
  .max(255)
  .refine((name) => !/\p{Cc}/u.test(name), "Use an interface name without control characters.")
  .describe("Exact existing interface name. Abbreviations are not accepted.");
export const netinstallBoot = z.enum(["none", "reboot", "shutdown"]);
const netinstallExtra = z.enum([
  "container",
  "dude",
  "extra-nic",
  "gps",
  "iot",
  "iot-bt-extra",
  "lora",
  "lte",
  "netinstall",
  "openflow",
  "rose-storage",
  "switch-marvell",
  "tr069-client",
  "ups",
  "user-manager",
  "wifi-halow-mm",
  "wifi-mediatek",
  "wifi-qcom",
  "wifi-qcom-ac",
  "wifi-qcom-be",
  "wireless",
  "zerotier",
]);
const uniquePackages = (names: string[]) => new Set(names).size === names.length;
export const netinstallExtras = z
  .array(netinstallExtra)
  .min(1)
  .max(netinstallExtra.options.length)
  .refine(uniquePackages, "Duplicate extra package.")
  .optional()
  .describe("Additional packages supported by the target architecture. RouterOS is implicit.");
export const netinstallCachePackages = z
  .array(netinstallExtra.or(z.literal("routeros")))
  .min(1)
  .max(netinstallExtra.options.length + 1)
  .refine(uniquePackages, "Duplicate cache package.")
  .optional();

export const packageUpdateChannel = z.enum(["stable", "long-term", "testing", "development"]);

export const checkGateway = z.enum(["none", "arp", "ping", "bfd"]);
// Leading zeros can make RouterOS parse a decimal ASN as octal.
const asPlain = z.int().min(1).max(0xffffffff);
const asText = z
  .string()
  .regex(/^(?:[1-9]\d{0,9}|(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4}))$/)
  .refine((value) => {
    const [hi, lo] = value.split(".").map(Number);
    return lo === undefined
      ? asPlain.safeParse(hi).success
      : hi! <= 65535 && lo <= 65535 && (hi !== 0 || lo !== 0);
  }, "Expected AS-Plain or AS-Dot with two 16-bit components.");
const bgpNumber = /^(?:0|[1-9]\d{0,9}|0x[\da-f]{1,8})$/i;
export const evpnVni = z
  .string()
  .refine((value) =>
    value.split(",").every((item) => {
      const [lo, hi = lo, extra] = item.split("-");
      return (
        extra === undefined &&
        !!lo &&
        !!hi &&
        bgpNumber.test(lo) &&
        bgpNumber.test(hi) &&
        Number(lo) <= Number(hi) &&
        Number(hi) <= 4294967295
      );
    }),
  )
  .describe(
    "Use unsigned 32-bit VNIs or ascending ranges, e.g. 1010,1020-1030. Avoid leading zeroes. VXLAN uses 1..16777215. Enabled bundles require rd and explicit import and export route targets.",
  );

// Four-byte administrators leave only 16 bits for the assigned number.
function validBgpTarget(value: string) {
  const [admin, assigned, extra] = value.split(":");
  if (!admin || !assigned || extra !== undefined || !bgpNumber.test(assigned)) return false;
  const asn = admin.replace(/L$/i, "");
  if (bgpNumber.test(asn) && Number(asn) <= 4294967295) {
    return Number(assigned) <= (asn === admin && Number(asn) <= 65535 ? 4294967295 : 65535);
  }
  const dot = admin.split(".");
  return (
    Number(assigned) <= 65535 &&
    (z.ipv4().safeParse(admin).success ||
      (dot.length === 2 && dot.every((n) => bgpNumber.test(n) && Number(n) <= 65535)))
  );
}
export const bgpRd = z
  .string()
  .refine(validBgpTarget)
  .describe(
    "Use one route distinguisher such as 192.0.2.1:1010 or 65011:1010. A four-byte AS or IPv4 address allows a suffix of 0..65535.",
  );
export const bgpTargets = z
  .string()
  .refine((value) => value.split(",").every(validBgpTarget))
  .describe(
    "Use comma-separated route targets, e.g. 65011:1010,65011:1020. A four-byte AS or IPv4 address allows a suffix of 0..65535.",
  );

export const evpnBundleFields = ["rd", "import.route-targets", "export.route-targets"];
/** RouterOS derives automatic route targets only for single-VNI entries. */
export function missingEvpnFields(row: Record<string, string | number | boolean>) {
  const vni = String(row.vni ?? "");
  const [lo, hi] = vni.split("-");
  return vni.includes(",") || (hi !== undefined && Number(lo) !== Number(hi))
    ? evpnBundleFields.filter((key) => !String(row[key] ?? "").trim())
    : [];
}

export const bgpAs = z
  .union([asPlain, asText])
  .describe(
    "AS-Plain or AS-Dot, for example 65538 or 1.2. Configure a local confederation on the BGP instance.",
  );
export const bgpConfederationAs = z
  .union([
    bgpAs,
    z
      .string()
      .max(23)
      .regex(/^\d+(?:\.\d+)?\/\d+(?:\.\d+)?$/)
      .refine((value) => {
        const parts = value.split("/");
        return parts.length === 2 && parts.every((part) => asText.safeParse(part).success);
      }, "Expected confederation_as/as."),
  ])
  .describe("AS-Plain, AS-Dot or confederation_as/as, for example 1.2/64512.");
export const bgpAllowAs = z
  .int()
  .min(0)
  .max(10)
  .describe("Allow 0 through 10 occurrences of the local AS in the AS path.");
export const bgpHoldTime = z
  .string()
  .refine((value) => {
    if (value === "infinity") return true;
    const ns = routerOSDurationNanos(value);
    return (
      ns !== null && ns >= 3_000_000_000n && ns <= 65_535_000_000_000n && ns % 1_000_000_000n === 0n
    );
  }, "Expected infinity or 3 to 65535 whole seconds.")
  .describe("Whole seconds from 3 to 65535, e.g. 3m, or infinity.");
export const bgpKeepaliveTime = z
  .string()
  .refine((value) => {
    const ns = routerOSDurationNanos(value);
    return (
      ns !== null && ns >= 1_000_000_000n && ns <= 1_800_000_000_000n && ns % 10_000_000n === 0n
    );
  }, "Expected 1s through 30m in 10ms increments.")
  .describe("1s through 30m in 10ms increments, e.g. 1.5s.");
function routingList(values: string[], label: string, empty = false, input = z.string()) {
  const hint = `Comma-separated ${label} from ${values.join(", ")}.${empty ? " Empty text clears the list." : ""}`;
  return input
    .refine(
      (value) => (empty && value === "") || value.split(",").every((x) => values.includes(x)),
      hint,
    )
    .describe(hint);
}
export const bgpFamilies = routingList(
  ["ip", "ipv6", "l2vpn", "l2vpn-cisco", "vpnv4", "vpnv6", "evpn"],
  "BGP address families",
);
export const routeSources = [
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
  "bgp-mpls-vpn",
  "slaac",
];
export const routerIdFlags = [
  "any",
  "only-static",
  "only-loopback",
  "only-vrf",
  "only-active",
  "lowest",
];
export const routerIdSelection = routingList(
  routerIdFlags,
  "router ID election flags",
  false,
  routingSelection,
);
export const ospfRedistribute = routingList(
  routeSources,
  "OSPF route sources",
  true,
  routingSelection,
);
export const ospfDomainId = z
  .union([bgpRd, z.literal("")])
  .describe("OSPF domain ID such as 65011:10 or 192.0.2.1:42. Empty text clears it.");
export const ripRedistribute = routingList(
  routeSources,
  "RIP route sources",
  true,
  routingSelection,
);
export const bgpRedistribute = routingList(routeSources, "BGP route sources");
export const vpnRedistribute = routingList(
  routeSources.filter((source) => source !== "bgp-mpls-vpn"),
  "VPN export sources",
  true,
);
export const isisRedistribute = routingList(
  routeSources.filter((source) => source !== "isis"),
  "IS-IS route sources",
  true,
);
export const isisFamilies = routingList(["ip", "ipv6"], "IS-IS address families", true);
// CHR accepts intermediate values too. Larger literals are clamped, negatives wrap.
export const bgpRouteLimit = z.int().min(0).max(2147483647);
export const bgpInputAffinity = z.union([
  z.enum(["main", "alone", "remote-as", "instance", "afi", "vrf"]),
  z.int().min(0).max(2147483647),
]);
export const bgpOutputAffinity = bgpInputAffinity.or(z.literal("input"));
export const isisLevels = z.enum(["l1", "l2", "l1,l2", "l2,l1"]);
export const originateDefault = z.enum(["never", "always", "if-installed"]);
export const nexthopChoice = z.enum(["default", "force-self", "propagate"]);
export const mvrpApplicantState = z.enum(["normal-participant", "non-participant"]);
export const mvrpRegistrarState = z.enum(["normal", "fixed"]);
export const bridgePortPriority = z.enum([
  "0x00",
  "0x10",
  "0x20",
  "0x30",
  "0x40",
  "0x50",
  "0x60",
  "0x70",
  "0x80",
  "0x90",
  "0xa0",
  "0xb0",
  "0xc0",
  "0xd0",
  "0xe0",
  "0xf0",
]);
export const accountingStatus = z.enum(["start", "stop", "interim", "close-acked", "expired"]);
export const radiusTimeout = z
  .string()
  .trim()
  .refine((value) => {
    const ns = routerOSDurationNanos(value);
    return ns !== null && ns >= 10_000_000n && ns <= 60_000_000_000n && ns % 1_000_000n === 0n;
  }, "Use whole milliseconds from 10ms to 60s.")
  .describe("RADIUS response timeout in whole milliseconds, 10ms to 60s.");
export const radiusProtocol = z.enum(["udp", "radsec"]);
const radiusServices = new Set(["ppp", "login", "hotspot", "wireless", "dhcp", "ipsec", "dot1x"]);
export const peerAddressWithVrf = z
  .string()
  .trim()
  .refine((value) => {
    const [host, vrf, ...extra] = value.split("@");
    return (
      peerAddress.safeParse(host).success &&
      extra.length === 0 &&
      (vrf === undefined || (vrf.trim() !== "" && vrf === vrf.trim()))
    );
  }, "Expected an IP address with an optional @VRF suffix.");
export const radiusFields = {
  address: peerAddressWithVrf.describe(
    "Server IPv4 or IPv6 address, optionally followed by @VRF, e.g. 2001:db8::1@blue.",
  ),
  "src-address": peerAddress.describe(
    "Source IPv4 or IPv6 address without a prefix or VRF. Use 0.0.0.0 for automatic selection.",
  ),
  service: z
    .string()
    .trim()
    .refine(
      (value) => value === "" || value.split(",").every((s) => radiusServices.has(s.trim())),
      "Expected a comma-separated list of RADIUS services.",
    )
    .describe(
      "Comma-separated ppp, login, hotspot, wireless, dhcp, ipsec or dot1x. Empty selects no services.",
    ),
  protocol: radiusProtocol.describe("Transport protocol used to reach the server (default udp)"),
  "require-message-auth": z
    .enum(["no", "yes-for-request-resp"])
    .describe(
      "Require Message-Authenticator on Access-Accept, Access-Reject and Access-Challenge replies (yes-for-request-resp by default).",
    ),
  timeout: radiusTimeout,
  "radsec-timeout": radiusTimeout,
};

/** RouterOS omits @main in stored addresses, even in exact find predicates. */
export function storedRadiusAddress(address: string) {
  return address.replace(/@main$/, "");
}

/** Keep an active RADIUS client usable and require fresh credentials for a copy. */
export function radiusCreationError(input: {
  protocol?: string;
  secret?: string;
  certificate?: string;
  disabled?: boolean;
  copy_from?: string;
}) {
  if (input.protocol !== "radsec") {
    if (!input.secret) return "Supply a shared secret for RADIUS over UDP.";
  } else if (
    (!input.disabled || input.copy_from) &&
    (!input.certificate?.trim() || input.certificate === "none")
  )
    return "Supply the client certificate for RadSec.";
}

export const logCount = z.number().int().min(1).max(65535);
export const logPort = z.number().int().min(0).max(65535);
// CHR advertises cmr but only the controller can create it.
export const logTarget = z.enum(["memory", "disk", "echo", "remote", "email", "script"]);
export const logActionName = z
  .string()
  .regex(/^[A-Za-z0-9]+$/, "Action names contain only letters and digits.")
  .describe("Unique logging action name using letters and digits only.");
export const logProtocol = z.enum(["udp", "tcp", "tls"]);
export const logFormat = z.enum(["default", "syslog", "cef"]);
export const syslogTime = z.enum(["bsd-syslog", "iso8601"]);
export const syslogFacility = z.enum([
  "kern",
  "user",
  "mail",
  "daemon",
  "auth",
  "syslog",
  "lpr",
  "news",
  "uucp",
  "cron",
  "authpriv",
  "ftp",
  "ntp",
  "local0",
  "local1",
  "local2",
  "local3",
  "local4",
  "local5",
  "local6",
  "local7",
]);
export const syslogSeverity = z.enum([
  "auto",
  "emergency",
  "alert",
  "critical",
  "error",
  "warning",
  "notice",
  "info",
  "debug",
  "emerg",
  "crit",
  "err",
  "warn",
]);

export const mqttKeepAlive = z.number().int().min(30).max(64800);
export const mqttQos = z.number().int().min(0).max(2);
export const mqttScriptLimit = z.union([z.number().int().min(3).max(1000), z.literal("off")]);

export const ripTemplatePassword = z
  .string()
  .min(1)
  .max(16)
  .refine(
    (value) => !value.includes("\0") && new TextEncoder().encode(value).length <= 16,
    "Supply a RIP password of at most 16 bytes without NUL.",
  )
  .describe("Plain-text RIP authentication. The password travels unencrypted.");

export const keyId = z.number().int().min(1).max(65535);
export const ntpKeyReference = z
  .union([
    z.literal("none"),
    keyId,
    z
      .string()
      .regex(/^[1-9]\d{0,4}$/)
      .refine((v) => keyId.safeParse(Number(v)).success),
  ])
  .describe("Existing NTP key ID (1-65535) or none. Never supply the secret value.");

/** RouterOS object names may not contain whitespace. */
const NO_WHITESPACE = /^\S+$/;

const INTERFACE_NAME_MESSAGE =
  "RouterOS interface names cannot contain spaces or whitespace — use a dash instead, " +
  "e.g. 'wireguard-internal' not 'wireguard internal'.";

/**
 * The name of an interface (or interface-like named object) being CREATED or
 * RENAMED. RouterOS silently fails an `add`/rename whose name carries a space, so
 * reject any whitespace up front. Non-empty by construction (`^\S+$` requires at
 * least one non-space character). Pass a `description` to document the field.
 */
export function interfaceName(description?: string): z.ZodString {
  const s = z.string().regex(NO_WHITESPACE, INTERFACE_NAME_MESSAGE);
  return description ? s.describe(description) : s;
}

/**
 * TCP/UDP port number (1–65535). Rejects 0, negative numbers, floats, and
 * values above 65535 at the MCP input boundary instead of failing device-side.
 */
export function portNumber(description?: string): z.ZodNumber {
  const n = z.number().int().min(1).max(65535);
  return description ? n.describe(description) : n;
}

export const bridgeHostMac = z.mac();

// Allow mixed-case input. z.mac() requires consistent case.
export const adapterMac = z.string().regex(/^(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/);

/** Restrict a validated hardware address to one nonzero station. */
export function unicastMac(value: string) {
  return (Number.parseInt(value.slice(0, 2), 16) & 1) === 0 && value !== "00:00:00:00:00:00";
}

export const vlanForcedMac = adapterMac
  .refine(unicastMac, "Use one nonzero unicast MAC address.")
  .describe("RouterOS 7.25+ nonzero unicast VLAN MAC address, e.g. 02:00:00:00:00:01");

// Torch and quick diagnostics share RouterOS service and protocol names. Only Torch accepts any.
export const trafficPortName = z.enum(
  `any acap activision afpovertcp agentx aol apple-licman appleqtc appleqtcsrvr appleugcontrol
arcp asia asip-webadmin asipregistry aurp auth avt-profile-1 avt-profile-2 bdp bftp bgp biff
bootpc bootps btserv buddyphone ccmail cfdptkt chargen cops cpq-wbem csnet-ns daytime dict
discard discovery distributed-net dixie dlsrap dlsrpn dlswpn dns dns2go doom dsp dtspcd echo
epmap eppc esro-emsdp esro-gen etftp fcp-addr-srvr1 fcp-addr-srvr2 fcp-cics-gw1 fcp-srvr-inst1
fcp-srvr-inst2 finger ftp ftp-data glimpse gopher h323gatestat h323hostcall half-life hbci
hostname hotsync-1 hotsync-2 hsrp htcp http http-alt https ica icabrowser icpv2 icq imail-www
imap3 imaps ipp irc isakmp iso-tsap kerberos klogin l2tp ldap ldaps link linuxconf liquidaudio
lotusnote lpr mac-srvr-admin madcap matip-type-a matip-type-b mc-ftp mgcp-callagent
mgcp-gateway microcom-sbp mobileip mountd mpp ms-rpc ms-sql-m ms-sql-s ms-streaming
ms-wbt-server msbd msg-auth msg-icp msql mtp mysql mzap name napster napster-2 napster-3
net-assistant netbios-dgm netbios-ns netbios-ssn netrek netstat nextstep nfile nfs nicname
nntp nntps ntp odette-ftp odmr oracle-sql pcanywheredata pcanywherestat pdap-np pgp5-key
photuris pop2 pop3 pop3s poppassd pptp prospero-np pwdgen qotd quake quake-world quake3 radius
radius-acct rap re-mail-ck realsecure reftek rip ripng rje rlogin rlp rrp rsvp-tunnel rtp rtsp
rwhois rwp secureid sftp sgmp sift-uft sip slmail smb smtp smux snmp snpp socks sql*net
sql-net squid ssh statsrv sunrpc supdup swat syslog systat t.120 tacacs talk tcp-id-port
tcpmux telnet tftp tftp-mcast timbuktu timbuktu-srv1 timbuktu-srv2 timbuktu-srv3 timbuktu-srv4
time tinc tlisrv uls unreal uucp-path vemmi veracity virtualuser vmnet vnc-1 vnc-2 webobjects
whois++ winbox winbox-old winbox-old-tls wingate wlbs xdmcp yahoo z39.50`.split(/\s+/),
);
export const trafficIpProtocol = z.enum(
  `any dccp ddp egp encap etherip ggp gre hmp icmp icmpv6 idpr-cmtp igmp ipencap ipip ipsec-ah
ipsec-esp ipv6-encap ipv6-frag ipv6-nonxt ipv6-opts ipv6-route iso-tp4 l2tp ospf pim pup rdp
rspf rsvp sctp st tcp udp udp-lite vmtp vrrp xns-idp xtp`.split(/\s+/),
);
export const trafficMacProtocol = z.enum(
  `any 802.2 arp capsman dot1x homeplug-av ip ipv6 ipx lacp lldp loop-protect macsec
mpls-multicast mpls-unicast mvrp packing-compr packing-simple pppoe pppoe-discovery rarp romon
service-vlan vlan`.split(/\s+/),
);

export const vlanRanges = z
  .string()
  .regex(/^\d{1,4}(?:-\d{1,4})?(?:,\d{1,4}(?:-\d{1,4})?)*$/)
  .refine(
    (value) =>
      value.split(",").every((range) => {
        const [start, end = start] = range.split("-").map(Number);
        return start! >= 1 && end! <= 4094 && start! <= end!;
      }),
    "Use VLAN IDs or ascending ranges in 1-4094, e.g. 10,20-30",
  );

/**
 * IEEE 802.1Q VLAN ID (1–4094). VLAN 0 and 4095 are reserved by the standard
 * and rejected by RouterOS.
 */
export function vlanId(description?: string): z.ZodNumber {
  const n = z.number().int().min(1).max(4094);
  return description ? n.describe(description) : n;
}

/**
 * Interface / tunnel MTU or MRU in bytes (68–65535 — RFC 791 IPv4 minimum is
 * 68 bytes and RouterOS caps L2/L3 MTU/MRU at 65535).
 */
export function mtuBytes(description?: string): z.ZodNumber {
  const n = z.number().int().min(68).max(65535);
  return description ? n.describe(description) : n;
}

/**
 * RouterOS route administrative distance (1–255).
 */
export function routeDistance(description?: string): z.ZodNumber {
  const n = z.number().int().min(1).max(255);
  return description ? n.describe(description) : n;
}

/**
 * `unset` input for `update_*` tools: properties to clear (RouterOS `!prop`),
 * as opposed to setting them to a value. Names are validated here and again by
 * `unsetFragments`, which builds the command fragment.
 */
export const unsetProperties = z
  .array(z.string().regex(/^[a-z][a-z0-9_-]*$/, "Use a bare property name, e.g. 'dst-address'."))
  .optional()
  .describe(
    "Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] " +
      "removes the destination-address match. snake_case or kebab-case. Not for setting a value.",
  );

export const eventScriptName = z
  .string()
  .regex(
    /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/,
    "Use a saved script name without spaces or command text.",
  )
  .describe("Reviewed /system script name with permission checks enabled.");
export const confirmScripts = z
  .boolean()
  .optional()
  .describe("Confirm that the named scripts have been reviewed for automatic execution.");

// RouterOS host-key-fingerprint includes padding, while known-hosts and OpenSSH omit it.
export const sshFingerprint = z
  .string()
  .regex(/^SHA256:[A-Za-z0-9+/]{43}=?$/)
  .overwrite((value) => value.replace(/=$/, ""));

export const dataPath = z
  .string()
  .min(1)
  .max(240)
  .regex(/^[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/);
export const reservedFile = /(?:^|[./])auto\.rsc$|\.(?:npk|fwf|dpk)$/i;
