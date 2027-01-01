import { getCapabilities } from "./capability-cache";
import { Cmd, quoted } from "./routeros";

export async function routerOSVersion(device?: string) {
  try {
    return (await getCapabilities(device)).version;
  } catch {
    // Unknown versions retain the existing command dialect. The connector
    // still resolves and authorizes the target before executing anything.
    return null;
  }
}

/** x86 health reports settings and has no sensor row IDs. Unknown boards retain the requested layout. */
export async function x86Health(device?: string) {
  try {
    const { arch } = await getCapabilities(device);
    return arch ? /^(?:x86(?:_64)?|i386)$/i.test(arch) : undefined;
  } catch {
    return undefined;
  }
}

/** RouterOS 7.23 replaced the single Option 82 flag with relay ID templates. */
export function legacyBridgeOption82(version: Awaited<ReturnType<typeof routerOSVersion>>) {
  return !!version && (version.major < 7 || (version.major === 7 && version.minor < 23));
}

export function legacyBridgeInterval(version: Awaited<ReturnType<typeof routerOSVersion>>) {
  return !!version && (version.major < 7 || (version.major === 7 && version.minor < 25));
}

/** Apply build-specific CLI limits only to the release verified on CHR. */
export function isRouterOS7172(v: Awaited<ReturnType<typeof routerOSVersion>>) {
  return v?.major === 7 && v.minor === 17 && v.patch === 2;
}

/** RouterOS 7.17.2 spells the IPv4 RIP address family ipv4. */
export async function ripAfi(ctx: { device?: string }, afi: string) {
  return afi === "ip" && isRouterOS7172(await routerOSVersion(ctx.device)) ? "ipv4" : afi;
}

/** CHR 7.17.2 rejects slaac even when the other RIP sources are supported. */
export async function ripRedistributionError(ctx: { device?: string }, sources: unknown) {
  if (
    typeof sources === "string" &&
    sources.split(",").includes("slaac") &&
    isRouterOS7172(await routerOSVersion(ctx.device))
  )
    return "Error: RouterOS 7.17.2 does not support RIP redistribution of slaac.";
}

/** Limit compatibility overrides to the older dialects verified on CHR. */
export function isRouterOS6Or7172(version: Awaited<ReturnType<typeof routerOSVersion>>) {
  return version?.major === 6 || isRouterOS7172(version);
}

export const missingPoolFields = {
  "/ip/pool": ["available", "total", "used"],
  "/ipv6/pool": ["actual-prefix", "from-pool", "inactive"],
} as const;

/** Service rows share version checks across dedicated commands and table operations. */
export function isDhcpServiceMenu(menu: string) {
  return /^\/ip(?:v6)?\/dhcp-(?:client|relay|server)$/.test(menu);
}

/** Avoid sending commands to missing DHCP submenus on older routers. */
export function dhcpMenuError(menu: string, version: Awaited<ReturnType<typeof routerOSVersion>>) {
  if (version?.major === 6 && menu === "/ip/dhcp-server/matcher")
    return "Error: RouterOS 6 has no DHCP matcher menu.";
  if (isRouterOS6Or7172(version) && menu === "/ipv6/dhcp-relay/option")
    return "Error: This RouterOS version has no DHCPv6 relay option menu.";
}
export const dhcpRowTables = new Set([
  "/ip/dhcp-client/option",
  "/ipv6/dhcp-client/option",
  "/ipv6/dhcp-relay/option",
  "/ip/dhcp-server/network",
  "/ip/dhcp-server/lease",
  "/ip/dhcp-server/option",
  "/ip/dhcp-server/option/sets",
  "/ipv6/dhcp-server/option",
  "/ipv6/dhcp-server/option/sets",
  "/ip/dhcp-server/matcher",
  "/ip/dhcp-server/alert",
]);

/** Columns missing from older address tables can silently match all rows or none. */
export function missingAddressFields(
  menu: string,
  version: Awaited<ReturnType<typeof routerOSVersion>>,
): readonly string[] {
  const v6 = version?.major === 6;
  if (!isRouterOS6Or7172(version)) {
    if (version?.major === 7 && version.minor < 26) {
      if (menu === "/ipv6/dhcp-server") return ["dns-none"];
      if (menu === "/ip/dhcp-server/network") return ["cmr-none", "cmr-server"];
      if (menu === "/ip/dhcp-client") return ["cmr-address"];
    }
    return [];
  }
  switch (menu) {
    case "/ip/address":
      return v6 ? ["vrf", "slave"] : ["vrf"];
    case "/ipv6/neighbor":
      return ["vrf", "dynamic", "disabled"];
    case "/ipv6/address":
      return [
        "vrf",
        "auto-link-local",
        "from-pool-policy",
        ...(v6 ? ["slave", "deprecated", "preferred", "valid"] : []),
      ];
    case "/ipv6/nd":
      return v6 ? ["dns", "pref64", "ra-preference"] : [];
    case "/ipv6/nd/prefix":
    case "/ipv6/nd/prefix/default":
      return ["dhcp6-pd-preferred"];
    case "/ip/dhcp-client":
      return [
        "name",
        "allow-reconfigure",
        "check-gateway",
        "custom-hostname-suffix",
        "custom-source-mac-address",
        "default-route-tables",
        "dscp",
        "cmr-address",
        "reconfigure-last-counter",
        "use-broadcast",
        "vlan-priority",
      ];
    case "/ip/dhcp-relay":
      return v6 ? ["dhcp-server-vrf", "local-address-as-src-ip"] : [];
    case "/ipv6/dhcp-relay":
      return ["dhcp-options", "store-relayed-bindings"];
    case "/ip/dhcp-server/network":
      return ["cmr-none", "cmr-server", "ntp-none"];
    case "/ip/dhcp-server/lease":
      return [
        "agent-circuit-id",
        "agent-remote-id",
        "reconfigure-last-sent",
        "reconfigure-status",
        ...(v6 ? ["queue-type", "parent-queue", "age", "routes"] : []),
      ];
    case "/ip/dhcp-server/option":
      return v6 ? ["force", "comment"] : [];
    case "/ip/dhcp-client/option":
    case "/ipv6/dhcp-client/option":
    case "/ipv6/dhcp-server/option":
      return v6 ? ["comment"] : [];
    case "/ip/dhcp-server/option/sets":
    case "/ipv6/dhcp-server/option/sets":
      return ["comment"];
    case "/ip/dhcp-server":
      return [
        "add-dns-entries",
        "add-dns-entries-suffix",
        "dynamic-lease-identifiers",
        "ipv6-only-preferred",
        "support-broadband-tr101",
        "use-reconfigure",
        ...(v6 ? ["address-lists", "server-address"] : []),
      ];
    case "/ipv6/dhcp-server":
      return [
        "add-dns-entries",
        "add-dns-entries-suffix",
        "dns-none",
        "ignore-ia-na-bindings",
        ...(v6 ? ["address-lists", "prefix-pool", "use-reconfigure"] : []),
      ];
    case "/ipv6/dhcp-client":
      return [
        "custom-iana-id",
        "custom-iapd-id",
        "custom-duid",
        "check-gateway",
        "default-route-tables",
        "accept-prefix-without-address",
        "validate-server-duid",
        ...(v6
          ? [
              "allow-reconfigure",
              "reconfigure-last-counter",
              "prefix-address-lists",
              "use-interface-duid",
            ]
          : []),
      ];
    case "/ipv6/dhcp-server/binding":
      return v6
        ? ["ia-type", "queue-type", "parent-queue", "reconfigure-last-sent", "reconfigure-status"]
        : [];
    default:
      return [];
  }
}

/** Keep stable IDs first. On v6 get includes disabled and dynamic flags omitted by as-value. */
export async function printWithRowIds(read: string, ctx: { device?: string }) {
  const match =
    /^(\/ip(?:v6)? (?:pool|address|route(?: rule)?|firewall address-list)|\/routing (?:bgp instance|igmp-proxy mfc|rip neighbor|ospf (?:instance|area(?: range)?))|\/queue type|\/interface list(?: member)?|\/interface mesh(?: port)?|\/mpls (?:interface|local-bindings|remote-bindings|ldp (?:interface|accept-filter|advertise-filter)|traffic-eng (?:interface|tunnel-path))|\/interface traffic-eng|\/ipv6 (?:nd(?: prefix)?|neighbor|dhcp-server (?:binding|option))) print( brief| detail| active| terse without-paging)? show-ids(?= |$)/.exec(
      read,
    );
  if (!match || !(await isRouterOS6(ctx))) return read;
  const rows = read.replace(" show-ids", " as-value");
  const menu = match[1]!;
  const record = menu.endsWith(" pool") || match[2] === " active" ? "$row" : `[${menu} get $item]`;
  return new Cmd(
    `:foreach row in=[${rows}] do={ :local item ($row->".id"); :put ($item . " " . [:tostr ${record}]) }`,
  ).build();
}

const earlyPortFields = [
  "rx-bpdu",
  "rx-tc",
  "tx-bpdu",
  "tx-tc",
  "managed",
  "actual-path-cost",
  "declared-vlan-ids",
  "designated-bridge-id",
  "designated-port-id",
  "discard-transitions",
  "forward-transitions",
  "internal-root-path-cost",
  "last-topology-change",
  "port-id",
  "registered-vlan-ids",
  "topology-changes",
  "trusted-arp",
  "trusted-dhcpv6",
  "trusted-ra",
];
const earlyBondFields = ["lacp-mode", "lacp-system-id", "lacp-system-priority", "mlag-id"];

/** Static LDP bindings moved under /mpls ldp in RouterOS 7. */
export const mappingPaths = {
  local: ["/mpls ldp local-mapping", "/mpls local-bindings"],
  remote: ["/mpls ldp remote-mapping", "/mpls remote-bindings"],
} as const;

export function mappingDirection(menu: string) {
  if (menu === "/mpls/ldp/local-mapping") return "local";
  if (menu === "/mpls/ldp/remote-mapping") return "remote";
}

/** RouterOS 6 has separate locations for RSVP tunnel interfaces and their explicit paths. */
const tePaths = {
  "/mpls/traffic-eng/interface": ["/mpls traffic-eng interface", "/mpls traffic-eng interface"],
  "/mpls/traffic-eng/path": ["/mpls traffic-eng path", "/mpls traffic-eng tunnel-path"],
  "/mpls/traffic-eng/tunnel": ["/mpls traffic-eng tunnel", "/interface traffic-eng"],
} as const;
export type TeMenu = keyof typeof tePaths;
export function isTeMenu(menu: string): menu is TeMenu {
  return Object.hasOwn(tePaths, menu);
}
export function tePath<T extends TeMenu>(menu: T, legacy: boolean): (typeof tePaths)[T][number] {
  return tePaths[menu][legacy ? 1 : 0];
}

const linkMenus = [
  "/interface/macvlan",
  "/interface/vlan",
  "/interface/vrrp",
  "/interface/bridge/port",
  "/interface/bonding",
  "/interface/bridge/host",
  "/interface/bridge/mdb",
  "/interface/bridge/vlan",
] as const;
export type LinkMenu = (typeof linkMenus)[number];
export function isLinkMenu(menu: string): menu is LinkMenu {
  return linkMenus.some((path) => path === menu);
}

/** Before 7.18 each remote VTEP could override the UDP destination port. */
export function legacyVteps(version: Awaited<ReturnType<typeof routerOSVersion>>) {
  return version?.major === 7 && version.minor < 18;
}

/** 7.20 renamed the underlay routing table without changing its role. */
export function vxlanVrfField(version: Awaited<ReturnType<typeof routerOSVersion>>) {
  return version?.major === 7 && version.minor < 20 ? "vrf" : "vtep-vrf";
}

/** RouterOS 7.19 renamed both configured and learned MDB port lists. */
export function mdbPortField(version: Awaited<ReturnType<typeof routerOSVersion>>) {
  return version && (version.major === 6 || (version.major === 7 && version.minor < 19))
    ? "ports"
    : "interface";
}

/** RouterOS 7.10 renamed the group selector. Later builds can return an empty legacy column. */
export function vrrpGroupField(version: Awaited<ReturnType<typeof routerOSVersion>>) {
  return version?.major === 7 && version.minor < 10 ? "group-master" : "group-authority";
}

/** Unsupported columns reject a whole print. Check the same names before changing a link. */
export function missingLinkFields(
  menu: LinkMenu,
  version: Awaited<ReturnType<typeof routerOSVersion>>,
) {
  if (!version || version.major > 7 || (version.major === 7 && version.minor >= 26)) return [];
  if (menu === "/interface/macvlan") return isRouterOS6Or7172(version) ? ["arp-accept"] : [];
  if (menu === "/interface/vlan") {
    const missing: string[] = [];
    if (version.major === 6 || version.minor < 25) missing.push("forced-mac-address");
    if (isRouterOS6Or7172(version)) missing.push("arp-accept", "hw-offloaded", "l3-hw-offloading");
    if (version.major === 6) missing.push("mvrp");
    return missing;
  }
  if (menu === "/interface/vrrp") {
    const missing = ["hw-offloaded"];
    if (isRouterOS6Or7172(version))
      missing.push("connection-tracking-mode", "connection-tracking-port", "v3-checksum-as-v2");
    if (version.major === 6)
      missing.push(
        "remote-address",
        "failure",
        "grp-authority",
        "grp-member",
        "group-authority",
        "group-master",
        "sync-connection-tracking",
      );
    return missing;
  }
  if (menu === "/interface/bridge/host")
    return isRouterOS6Or7172(version)
      ? [
          "aged",
          "aged-peer",
          "dhcpv4-expires-after",
          "dhcpv4-ip",
          "dhcpv4-server-id",
          "dhcpv4-status",
          "remote-ip",
        ]
      : [];
  if (menu === "/interface/bridge/vlan")
    return version.major === 6
      ? ["managed", "mvrp-forbidden"]
      : isRouterOS7172(version)
        ? ["managed"]
        : [];
  if (menu === "/interface/bridge/mdb")
    return version.major === 6 ? ["interface", "disabled", "invalid"] : [];
  const port = menu === "/interface/bridge/port";
  const fields = port ? ["host-moves", "trusted-ipsg"] : ["esi", "lacp-strict"];
  if (isRouterOS6Or7172(version)) fields.push(...(port ? earlyPortFields : earlyBondFields));
  if (version.major === 6)
    fields.push(...(port ? ["mvrp-applicant-state", "mvrp-registrar-state"] : ["lacp-user-key"]));
  return fields;
}

/** BGP VPN imports used a router ID before 7.20 introduced explicit instances. */
export function legacyBgpVpn(version: Awaited<ReturnType<typeof routerOSVersion>>) {
  return version?.major === 7 && version.minor < 20;
}

const bgpPolicy7172Missing = [
  "input.add-path",
  "input.attr-error-handling",
  "input.filter-communities",
  "input.filter-ext-communities",
  "input.filter-large-communities",
  "input.filter-nlri",
  "input.filter-unknown",
  "output.add-path",
  "output.network-blackhole",
];

export const missingBgp7172 = {
  "/routing/bgp/vpls": ["interface-list"],
  "/routing/bgp/connection": ["instance", ...bgpPolicy7172Missing],
  "/routing/bgp/template": bgpPolicy7172Missing,
  "/routing/bgp/session": ["instance", "input.add-path", "remote.role"],
};

/** Use the same native field for BGP policy writes, clears and inventory reads. */
export function bgpFamilyField(version: Awaited<ReturnType<typeof routerOSVersion>>) {
  return isRouterOS6Or7172(version) ? "address-families" : "afi";
}

// On 7.17.2 RouterOS lacks these IoT arguments in both reads and writes.
export const missingIoT7172 = {
  "/iot/bluetooth/advertisers": ["legacy", "phy"],
  "/iot/bluetooth/scanners": ["phy"],
  "/iot/lora": ["tx-immediate-delay-us"],
  "/iot/lora/joineui": ["type"],
  "/iot/lora/netid": ["type"],
  "/iot/mqtt/brokers": ["will-topic", "will-message", "will-qos", "will-retain"],
} as const;

export const netwatchV6Fields = [
  "host",
  "disabled",
  "interval",
  "timeout",
  "status",
  "since",
  "comment",
];
export const netwatch726Fields = [
  "http-host",
  "sni",
  "resolve-time",
  "thr-fail-count",
  "thr-resolve-time",
];
export const netwatchEarlyFields = ["early-failure-detection", "early-success-detection"] as const;
export const modbusTimingFields = ["interframe-gap", "rx-switch-offset"] as const;

export async function isRouterOS7253(ctx: { device?: string }) {
  const v = await routerOSVersion(ctx.device);
  return v?.major === 7 && v.minor === 25 && v.patch === 3;
}

/** Recent IPv4 and IPv6 settings reject neighbor limits above a signed 32-bit integer. */
export async function neighborLimitError(ctx: { device?: string }, maximum?: number) {
  if (maximum !== undefined && maximum > 2147483647 && (await isRouterOS725OrLater(ctx)))
    return "Error: max_neighbor_entries cannot exceed 2147483647 on this RouterOS version.";
}

/** Older LDP menus do not support TCP keys on either instances or neighbors. */
export async function ldpKeyVersionError(ctx: { device?: string }) {
  const version = await routerOSVersion(ctx.device);
  if (!version || version.major < 7 || (version.major === 7 && version.minor < 26))
    return "LDP TCP authentication requires a verified RouterOS 7.26 or later.";
}

/** User Manager introduced separate allowed and offered method lists in RouterOS 7.26. */
export async function legacyManagerGroups(device?: string) {
  const v = await routerOSVersion(device);
  return !!v && v.major === 7 && v.minor < 26;
}

export async function isRouterOS6(ctx: { device?: string }) {
  return (await routerOSVersion(ctx.device))?.major === 6;
}

export const bridgePortCostHint =
  "Use 1..200000000. A confirmed RouterOS 6 bridge port also accepts 0..4294967295.";

/** Ordinary bridge ports and legacy WDS accept the wider legacy range, never MST overrides. */
export async function bridgePortCostError(ctx: { device?: string }, ...costs: unknown[]) {
  if (costs.some((v) => Number(v) === 0 || Number(v) > 200000000) && !(await isRouterOS6(ctx)))
    return `Error: Invalid bridge path cost. ${bridgePortCostHint}`;
}

// Verified against the 7.25.3 and 7.26rc4 command trees. Keep the existing dialect on older or unknown devices.
export async function isRouterOS725OrLater(ctx: { device?: string }) {
  const v = await routerOSVersion(ctx.device);
  return !!v && (v.major > 7 || (v.major === 7 && v.minor >= 25));
}

/** RouterOS 7.26 expects both directions of the dynamic PPP queue. */
export async function pppQueueError(ctx: { device?: string }, queue: unknown) {
  if (queue === undefined || (typeof queue === "string" && /^[^/]+\/[^/]+$/.test(queue))) return;
  const version = await routerOSVersion(ctx.device);
  if (version && (version.major > 7 || (version.major === 7 && version.minor >= 26)))
    return "Error: Supply both PPP queue types as upload/download.";
}

export async function loggingVersionError(
  ctx: { device?: string },
  a: { topics?: string; regex_negated?: boolean },
) {
  if (
    !a.regex_negated &&
    !a.topics?.split(",").some((t) => /^!?(?:cmr|cmrclnt|synce|usb)$/i.test(t.trim()))
  )
    return;
  const version = await routerOSVersion(ctx.device);
  if (!version || version.major < 7 || (version.major === 7 && version.minor < 26))
    return "Error: Selected logging options require a verified RouterOS 7.26 or later.";
}

// On 7.25.3 only VPN and IP services accept tls-version, with two values.
// Never substitute a less restrictive setting for the requested policy.
export async function tlsVersionError(
  ctx: { device?: string },
  value: string | undefined,
  target: "vpn" | "service" | "email" | "fetch",
) {
  if (!value) return;
  const legacy = target === "vpn" || target === "service";
  if (legacy && (value === "any" || value === "only-1.2")) return;
  const v = await routerOSVersion(ctx.device);
  if (v && (v.major < 7 || (v.major === 7 && v.minor < 26)))
    return `Error: tls_version=${value} for ${target} requires RouterOS 7.26 or later. No changes were made.`;
}

// Only use with generated print commands and fixed, allowlisted fields.
// v6 has as-value but no proplist or show-ids. Project on the device so
// file contents and wireless credentials never cross the SSH channel.
export function legacyPrint(command: string, fields?: string) {
  const read = command.replace(
    /^(\/[a-z0-9 -]+? print)(?: detail| terse)? show-ids(?= |$)/,
    "$1 as-value",
  );
  const projection = fields
    ?.split(",")
    .map((key) => {
      if (!/^[.a-z0-9-]+$/.test(key)) throw new Error("Invalid projection field");
      return `${quoted(`${key}=`)} . ($row->${quoted(key)})`;
    })
    .join(' . ";" . ');
  // The v6 as-value rows omit fields such as the disabled flag.
  const menu = /^(\/tool netwatch|\/routing rip interface) print as-value/.exec(read)?.[1];
  return new Cmd(
    menu && projection
      ? `:foreach ref in=[${read.replace("print as-value", "find")}] do={ :local row [${menu} get $ref]; :put (${projection}) }`
      : `:foreach row in=[${read}] do={ :put ${projection ? `(${projection})` : "$row"} }`,
  ).build();
}

// RouterOS 6 has no :serialize. Length-prefix each value in bytes, including
// empty fields. Semicolons, quotes and newlines in user data are not separators.
export function legacyProjection(fields: string[]) {
  const keys = fields.map(quoted).join(";");
  return `:foreach k in={${keys}} do={ :local v [:tostr ($row->$k)]; :put ([:len $v] . ":" . $v . ",") }`;
}

export function legacyRows(output: string, fields: string[]) {
  if (!fields.length) throw new Error("Missing projection fields");
  const data = Buffer.from(output);
  const rows: Record<string, string>[] = [];
  let pos = 0;
  while (pos < data.length) {
    const row: Record<string, string> = {};
    for (const key of fields) {
      const colon = data.indexOf(58, pos);
      const n = data.toString("utf8", pos, colon);
      if (!/^\d{1,8}$/.test(n)) throw new Error("Invalid RouterOS 6 field length");
      const end = colon + 1 + Number(n);
      if (data[end] !== 44) throw new Error("Incomplete RouterOS 6 field");
      row[key] = data.toString("utf8", colon + 1, end);
      pos = end + 1;
      if (data[pos] === 13) pos++;
      if (data[pos] === 10) pos++;
    }
    rows.push(row);
  }
  return rows;
}

export async function specialLoginPrint(ctx: { device?: string }) {
  const cmd = "/special-login print detail show-ids";
  return (await isRouterOS6(ctx)) ? legacyPrint(cmd, ".id,user,port,channel,disabled") : cmd;
}
