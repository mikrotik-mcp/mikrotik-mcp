import { addressInterval, numeric } from "../core/address-interval";
import { projectedRows } from "./_projected-rows";
import type { ToolContext } from "../core/context";
import { z } from "zod";
import ipaddr from "ipaddr.js";
import {
  ldpKeyVersionError,
  isRouterOS6,
  printWithRowIds,
  legacyVteps,
  routerOSVersion,
} from "../core/routeros-v6";
import { unsetProperties } from "../core/schema";
import {
  Cmd,
  commandUnsupported,
  looksLikeError,
  parseItemId,
  quoted,
  readBackUnavailable,
} from "../core/routeros";
import { DANGEROUS, defineTool } from "../core/registry";
import { executeMikrotikCommand } from "../core/connector";

export const rowId = z
  .string()
  .regex(/^\*[0-9a-fA-F]+$/)
  .describe("Stable .id from a fresh listing");

/** RouterOS accepts VRF prefixes, which can select a different network than requested. */
export async function vrfNameError(ctx: ToolContext, name: unknown) {
  if (name === undefined || name === "main") return;
  if (typeof name !== "string" || !name.trim()) return "Error: Supply an exact VRF name.";
  const query = new Cmd("/ip vrf print count-only where").set("name", name);
  if ((await executeMikrotikCommand(query.build(), ctx).catch(() => "")).trim() !== "1")
    return "Error: Supply an exact VRF name.";
}

/** Fetch selected values only after the selector matches exactly one row. Reject incomplete replies. */
export async function readRowValues(
  ctx: ToolContext,
  path:
    | "/port"
    | "/system console"
    | "/system ups"
    | "/iot lora netid"
    | "/iot lora joineui"
    | "/system resource irq"
    | "/system logging"
    | "/system ntp client servers"
    | "/ip dhcp-relay"
    | "/ipv6 dhcp-relay"
    | "/caps-man interface"
    | "/caps-man configuration"
    | "/caps-man datapath"
    | "/interface wifi network"
    | "/interface wifi aaa"
    | "/interface wifi channel"
    | "/interface wifi datapath"
    | "/interface wifi interworking"
    | "/interface wireless channels"
    | "/interface wireless wds"
    | "/interface wireless nstreme-dual"
    | "/interface wireless interworking-profiles"
    | "/interface wifi provisioning"
    | "/interface wifi steering"
    | "/ip address"
    | "/ipv6 address"
    | "/ip arp"
    | "/ipv6 neighbor"
    | "/ip pool"
    | "/ip vrf"
    | "/queue interface"
    | "/queue simple"
    | "/queue tree"
    | "/ip dns static"
    | "/ip dns forwarders"
    | "/interface bonding"
    | "/interface vxlan"
    | "/interface mesh"
    | "/interface mesh port"
    | "/mpls interface"
    | "/mpls ldp interface"
    | "/mpls ldp local-mapping"
    | "/mpls ldp remote-mapping"
    | "/mpls local-bindings"
    | "/mpls remote-bindings"
    | "/mpls ldp accept-filter"
    | "/mpls ldp advertise-filter"
    | "/mpls mangle"
    | "/mpls traffic-eng interface"
    | "/mpls traffic-eng path"
    | "/mpls traffic-eng tunnel"
    | "/mpls traffic-eng tunnel-path"
    | "/interface traffic-eng"
    | "/interface bridge"
    | "/interface bridge port",
  find: Cmd,
  keys: string[],
) {
  const read = new Cmd(`:local ids [${find.build()}]; :if ([:len $ids]=1) do={ :put "found";`);
  return readSelectedValues(ctx, read, `${path} get [:pick $ids 0]`, keys);
}

/** Read settings without the dynamic counters or wrapped list output of print. */
export function readSettingsValues(
  ctx: ToolContext,
  path:
    | "/interface wifi radio settings"
    | "/interface wireless align"
    | "/iot lora traffic options"
    | "/iot wiliot options"
    | "/interface lte settings"
    | "/ip dns"
    | "/system clock manual"
    | "/system ntp client"
    | "/system ntp server",
  keys: string[],
) {
  return readSelectedValues(ctx, new Cmd(':do { :put "found";'), `${path} get`, keys);
}

async function readSelectedValues(ctx: ToolContext, read: Cmd, get: string, keys: string[]) {
  if (keys.length)
    read.raw(
      `:local saved [${get}]; :foreach key in={${keys.map(quoted).join(";")}} do={ :put ("v=" . [:tostr ($saved->$key)]) }`,
    );
  const raw = await executeMikrotikCommand(read.raw("}").build(), ctx).catch(() => "");
  const [status, ...rows] = raw.replace(/\r?\n$/, "").split(/\r?\n/);
  if (status !== "found" || rows.length !== keys.length || rows.some((v) => !v.startsWith("v=")))
    return;
  return rows.map((v) => v.slice(2));
}

/** Verify local credential removal in the same router command, without returning key material. */
export async function clearRowCredentials(
  ctx: ToolContext,
  path: string,
  id: string,
  keys: string[],
  find: Cmd,
  unused = "",
) {
  if (path === "/mpls ldp" || path === "/mpls ldp neighbor") {
    const invalid = await ldpKeyVersionError(ctx);
    if (invalid) return `Error: ${invalid}`;
  }
  const tunnel = keys.includes("ipsec-secret");
  if (tunnel) find.raw("and !dynamic and !running");
  const eligible = `[:len [${find.build()}]]=1${unused}`;
  const write = new Cmd(`${path} set`).set("numbers", id);
  for (const key of keys) {
    write.switch(key, false);
    find.raw("and").switch(key, false);
  }
  const cmd = new Cmd(
    `:if (${eligible}) do={ ${write.build()}; :put ([:len [${find.build()}]]=1) } else={ :put "skipped" }`,
  );
  const result = (await executeMikrotikCommand(cmd.build(), ctx).catch(() => "")).trim();
  if (tunnel && result === "skipped")
    return "Error: Check the row ID. Only a stopped, disabled static tunnel can be changed.";
  if (tunnel && result === "true")
    return "Unset verified. The tunnel remains disabled. Verify IPsec protection before enabling.";
  if (result === "skipped")
    return path.startsWith("/routing ") || path.startsWith("/mpls ")
      ? "Error: Check the row ID. Only a disabled static routing row can be changed."
      : "Error: Check the row ID. Use a disabled local row, a stopped static interface or an unused CAPsMAN profile.";
  return result === "true"
    ? "Unset verified. Check authentication and inherited settings before enabling."
    : "Error: Could not verify local credential removal. Check the row before retrying.";
}

/** CHR 7.26rc4 drops omitted hint addresses even for a comment-only edit. */
export function peerHintWrite(cmd: Cmd, id: string) {
  const get = new Cmd("/zerotier peer hint get")
    .set("number", id)
    .set("value-name", "addresses")
    .build();
  const write = cmd.build();
  return `:local hints [${get}]; :if ([:len $hints]>0) do={ ${write} addresses=$hints } else={ ${write} }; :if ($hints!=[${get}]) do={ :put "failure: ZeroTier addresses changed" }`;
}

/** Compare the saved name as text because RouterOS resolves script= to a unique prefix. */
export function jobScriptCondition(name: string, operator: "=" | "!=" = "=") {
  return referenceCondition("script", name, operator);
}

/** RouterOS accepts unique prefixes for interface and VRF references. Compare the saved name as text. */
export function interfaceCondition(
  value: string,
  operator: "=" | "!=" = "=",
  field: "interface" | "actual-interface" | "vrf" = "interface",
) {
  return referenceCondition(field, value, operator);
}

export function referenceCondition(
  field:
    | "interface"
    | "interfaces"
    | "list"
    | "include"
    | "exclude"
    | "bridge"
    | "on-interface"
    | "ports"
    | "on-ports"
    | "tagged"
    | "untagged"
    | "mvrp-forbidden"
    | "current-tagged"
    | "current-untagged"
    | "vlan-ids"
    | "actual-interface"
    | "vrf"
    | "script"
    | "routing-table"
    | "6to4-interface"
    | "group"
    | "via"
    | "instance"
    | "key-chain"
    | "area"
    | "vlink-transit-area"
    | "network-type"
    | "level-type"
    | "mode"
    | "level"
    | "state"
    | "type"
    | "user"
    | "profile"
    | "address-lists"
    | "comment"
    | "text"
    | "regexp"
    | "region-name"
    | "prefix"
    | "from-pool"
    | "limitation",
  value: string,
  operator: "=" | "!=" = "=",
) {
  return `([:tostr $"${field}"]${operator}${quoted(value)})`;
}

/** RouterOS renders list values with semicolons when compared as text. */
export function listCondition(
  field: Parameters<typeof referenceCondition>[0],
  value: string,
  operator: "=" | "!=" = "=",
) {
  return referenceCondition(
    field,
    value
      .split(",")
      .map((name) => name.trim())
      .join(";"),
    operator,
  );
}

/** Resolve the pinned row's current name on builds where an ID comparison silently misses references. */
export function namedReferenceCondition(
  menu:
    | "/ip pool"
    | "/ipv6 pool"
    | "/interface"
    | "/interface list"
    | "/ip dhcp-server"
    | "/ipv6 dhcp-server"
    | "/ip dhcp-server option sets",
  field:
    | "pool"
    | "next-pool"
    | "list"
    | "address-pool"
    | "address"
    | "interface"
    | "bridge"
    | "mesh"
    | "mlag-peer-port"
    | "group-authority"
    | "group-master"
    | "server"
    | "option-set",
  value: string,
  legacy: boolean,
  operator: "=" | "!=" = "=",
) {
  const key = `[:tostr $"${field}"]`;
  if (!rowId.safeParse(value).success) return `(${key}${operator}${quoted(value)})`;
  if (!legacy) return `${field}${operator}${quoted(value)}`;
  const get = new Cmd(`${menu} get`).set("number", value).set("value-name", "name");
  return `(${key}${operator}[${get.build()}])`;
}

/** A chain may have several active key IDs. A disabled key cannot select a chain. */
export async function ripKeyChainError(ctx: ToolContext, chain: unknown) {
  if (typeof chain === "string" && chain.trim()) {
    const lookup = new Cmd("/routing rip keys find where").set("chain", chain).raw("and !disabled");
    const count = (
      await executeMikrotikCommand(`:put [:len [${lookup.build()}]]`, ctx).catch(() => "")
    ).trim();
    if (!/^\d+$/.test(count)) return "Error: Cannot verify key-chain.";
    if (Number(count) > 0) return;
  }
  return "Error: Supply an exact key-chain name with an enabled RIP key.";
}

/** Prevent RouterOS from attaching a link or area to a parent selected by abbreviation. */
export async function routingReferenceError(
  ctx: ToolContext,
  protocol: "OSPF" | "RIP",
  values: Record<string, unknown>,
) {
  for (const field of ["instance", "area", "vlink-transit-area"] as const) {
    const name = values[field];
    if (name === undefined) continue;
    const parent = field === "instance" ? "instance" : "area";
    if (typeof name === "string" && name.trim()) {
      const check = new Cmd(
        `/routing ${protocol.toLowerCase()} ${parent} print count-only where`,
      ).set("name", name);
      const count = (await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim();
      if (commandUnsupported(count)) return `Error: ${protocol} is not available on this device.`;
      if (!/^\d+$/.test(count)) return `Error: Could not verify the ${protocol} ${parent} name.`;
      if (count === "1") continue;
    }
    return `Error: Supply the exact ${protocol} ${parent} name for ${field}.`;
  }
}

/** Verify the resulting pseudowire, including settings inherited by edits and copies. */
export async function vplsError(
  ctx: ToolContext,
  menu: "/interface/vpls" | "/routing/bgp/vpls",
  changes: Record<string, string | number | boolean>,
  source?: string,
  unset: string[] = [],
  reset = false,
) {
  const bgp = menu === "/routing/bgp/vpls";
  const first = bgp ? "site-id" : "vpls-id";
  const second = bgp ? "cisco-id" : "cisco-static-id";
  const copy = changes["copy-from"];
  const touched = (key: string) => changes[key] !== undefined || unset.includes(key);
  if (bgp && changes.disabled === true) return;
  if (!bgp && !source && !changes.peer) return "Error: Supply the remote VPLS peer.";
  if (!bgp && copy && !changes.peer && !touched(first) && !touched(second))
    return "Error: Supply a distinct mac-address and change the peer or tunnel ID when copying a VPLS interface.";
  if (
    !bgp &&
    changes.mtu !== undefined &&
    changes["pw-l2mtu"] !== undefined &&
    Number(changes.mtu) > Number(changes["pw-l2mtu"])
  )
    return "Error: mtu cannot exceed pw-l2mtu.";
  const checkId =
    !source ||
    reset ||
    touched(first) ||
    touched(second) ||
    (bgp && (changes.disabled === false || !!copy));
  const checkMtu = !bgp && (!source || reset || touched("mtu") || touched("pw-l2mtu"));
  if (!checkId && !checkMtu) return;

  let current: Record<string, string> = {};
  if (source) {
    const rows = await projectedRows(
      new Cmd(bgp ? "/routing bgp vpls print" : "/interface vpls print"),
      [".id", first, second, ...(bgp ? ["disabled"] : ["mtu", "pw-l2mtu"])],
      ctx,
      new Cmd("where").set(".id", source),
    );
    if (rows?.length !== 1 || rows[0]?.[".id"]?.toUpperCase() !== source.toUpperCase())
      return "Error: Could not verify the selected VPLS row. No change sent.";
    current = rows[0]!;
    if (
      bgp &&
      changes.disabled === undefined &&
      (current.disabled === "true" || current.disabled === "yes")
    )
      return;
  }
  // Reset retains the interface MTU but clears the pseudowire MTU and signaling IDs.
  const next: Record<string, unknown> = { ...(reset ? { mtu: current.mtu } : current), ...changes };
  for (const key of unset) delete next[key];
  if (checkId && (next[first] !== undefined) === (next[second] !== undefined))
    return `Error: Supply exactly one of ${first} or ${second}. When switching, unset the previous identifier in the same edit.`;
  if (checkMtu && Number(next.mtu ?? 1500) > Number(next["pw-l2mtu"] ?? 1500))
    return "Error: mtu cannot exceed pw-l2mtu.";
}

/** RouterOS accepts remote VTEPs of the wrong family but never forwards to them. */
export async function vtepError(
  ctx: ToolContext,
  changes: Record<string, unknown>,
  source?: string,
) {
  const legacy = legacyVteps(await routerOSVersion(ctx.device));
  if (legacy && changes.disabled !== undefined)
    return "Error: This RouterOS release cannot disable individual VTEPs. No change sent.";
  if (!legacy && changes.port !== undefined)
    return "Error: Set port on the VXLAN interface. Only RouterOS before 7.18 supports a separate VTEP port.";
  if (
    source &&
    changes.disabled !== false &&
    changes.interface === undefined &&
    changes["remote-ip"] === undefined &&
    changes["copy-from"] === undefined &&
    changes.port === undefined
  )
    return;
  let iface = changes.interface,
    remote = changes["remote-ip"];
  if (source && (iface === undefined || remote === undefined)) {
    const rows = await projectedRows(
      new Cmd("/interface vxlan vteps print"),
      [".id", "interface", "remote-ip", ...(legacy ? [] : ["dynamic"])],
      ctx,
      new Cmd("where").set(".id", source),
    );
    if (
      rows?.length !== 1 ||
      rows[0]?.[".id"]?.toUpperCase() !== source.toUpperCase() ||
      (rows[0].dynamic && rows[0].dynamic !== "false" && rows[0].dynamic !== "no")
    )
      return "Error: Cannot verify the existing static VTEP. Refresh the table.";
    iface ??= rows[0].interface;
    remote ??= rows[0]["remote-ip"];
  }
  if (
    typeof iface !== "string" ||
    !iface.trim() ||
    typeof remote !== "string" ||
    !ipaddr.isValid(remote)
  )
    return "Error: Supply the full VXLAN interface name and remote-ip.";
  const parent = new Cmd("/interface vxlan find where").set("name", iface);
  const version = await executeMikrotikCommand(
    `:local ids [${parent.build()}]; :if ([:len $ids]=1) do={ :put [/interface vxlan get [:pick $ids 0] vteps-ip-version] }`,
    ctx,
  ).catch(() => "");
  const family = version.trim();
  if (family !== "ipv4" && family !== "ipv6")
    return "Error: Cannot verify the VXLAN interface. Use the complete name.";
  if (ipaddr.parse(remote).kind() !== family)
    return `Error: remote-ip must match vteps-ip-version=${family}. RouterOS ignores other destinations.`;
}

export async function interfaceNameError(ctx: ToolContext, name: string) {
  const exists = new Cmd("/interface print count-only where").set("name", name);
  if (!name.trim() || (await executeMikrotikCommand(exists.build(), ctx)).trim() !== "1")
    return "Error: Expected one existing destination interface. Use the complete name.";
}

export const leaseAddress = z
  .string()
  .trim()
  .min(1)
  .regex(/^\P{Cc}+$/u)
  .describe("IPv4 address, complete pool name or stable pool ID. Use 0.0.0.0 for the server pool.");

/** RouterOS expands partial pool names even for a static reservation. */
export async function resolveLeaseAddress(ctx: ToolContext, value: string) {
  if (z.ipv4().safeParse(value).success) return value;
  const byId = rowId.safeParse(value).success;
  return resolveSingleRowId(
    "/ip pool",
    "name",
    byId ? undefined : value,
    byId ? value : undefined,
    ctx,
  );
}

/** A reservation that inherits the server pool has no stored address. */
export function leaseAddressCondition(value: string, operator: "=" | "!=" = "=") {
  return namedReferenceCondition(
    "/ip pool",
    "address",
    value === "0.0.0.0" ? "" : value,
    true,
    operator,
  );
}

// Shared leases can omit the server property entirely on RouterOS 7.25.3.
export const sharedLeaseCondition = "(!server or server=all)";
export function matchLeaseServer(cmd: Cmd, server?: string) {
  return server === "all" ? cmd.raw(sharedLeaseCondition) : cmd.opt("server", server);
}

export type TunnelPath =
  `/interface ${"gre" | "ipip" | "eoip" | "gre6" | "ipipv6" | "eoipv6" | "6to4"}`;

/** Convert an independently validated netmask into the prefix RouterOS stores. */
export function effectiveCidr(address: string, mask?: string) {
  if (!mask) return z.ipv4().or(z.cidrv4()).safeParse(address).success ? address : undefined;
  if (!z.ipv4().safeParse(address).success) return undefined;
  return `${address}/${ipaddr.IPv4.parse(mask).prefixLengthFromSubnetMask()}`;
}

/** RouterOS calculates the network for shorter prefixes and accepts a peer on /32 links. */
export function ipv4NetworkError(cidr: string | undefined, network: unknown) {
  if (network === undefined) return;
  if (
    typeof network !== "string" ||
    !z.ipv4().safeParse(network).success ||
    (cidr?.includes("/") &&
      !cidr.endsWith("/32") &&
      numeric(network) !== addressInterval(cidr, 4)?.low)
  )
    return "Error: Supply the calculated network or a /32 address with a peer network.";
}

/** Keep address creation and reset consistent with RouterOS link-local and prefix rules. */
export function ipv6AssignmentError(
  address: string | undefined,
  advertise: unknown,
  eui: unknown,
  auto: unknown,
) {
  const prefix = Number(address?.split("/")[1] ?? 64);
  if (advertise === true && prefix !== 64) return "Error: Advertising requires a /64 prefix.";
  if (eui === true && prefix > 64) return "Error: EUI-64 requires a prefix length of 64 or less.";
  if (
    auto === false &&
    (!address || ipaddr.IPv6.parse(address.split("/")[0]).range() !== "linkLocal")
  )
    return "Error: auto-link-local=false requires a manual link-local IPv6 address.";
}

/** Older RouterOS compares the printed CIDR as text, including the host bits. */
export function canonicalAddress(value: string) {
  if (!value.includes(":")) return value;
  if (z.ipv6().safeParse(value).success) return ipaddr.IPv6.parse(value).toRFC5952String();
  if (!z.cidrv6().safeParse(value).success) return value;
  const [ip, bits] = ipaddr.IPv6.parseCIDR(value);
  return `${ip.toRFC5952String()}/${bits}`;
}

/** RouterOS 6 stores bare route destinations as full-width prefixes. RouterOS 7 can store both forms. */
export function addressLiteral(value: string, legacyRoute = false) {
  const address = canonicalAddress(value);
  if (legacyRoute && z.ipv4().safeParse(value).success) return quoted(`${address}/32`);
  if (legacyRoute && z.ipv6().safeParse(value).success) return quoted(`${address}/128`);
  return quoted(address);
}

/** Never replay a name or MAC search inside a write. New matches could join between calls. */
export async function resolveSingleRowId(
  menu:
    | "/interface"
    | "/interface list"
    | "/system logging action"
    | "/ip vrf"
    | "/mpls traffic-eng path"
    | "/mpls traffic-eng tunnel-path"
    | "/user group"
    | "/ip cloud back-to-home-user"
    | "/port"
    | "/interface ethernet switch"
    | "/interface ethernet switch port"
    | "/interface ethernet"
    | "/interface ethernet poe"
    | "/ip ipsec peer"
    | "/ip ipsec profile"
    | "/ip ipsec proposal"
    | "/queue type"
    | "/queue tree"
    | "/queue simple"
    | "/queue interface"
    | "/interface bonding"
    | "/interface mesh"
    | "/interface bridge port"
    | "/routing bgp connection"
    | "/routing ospf area"
    | "/routing ospf instance"
    | "/routing rip instance"
    | "/ppp active"
    | "/interface pppoe-server server"
    | "/ip dhcp-server lease"
    | "/ip dhcp-server"
    | "/ipv6 dhcp-server"
    | "/ip dhcp-relay"
    | "/ipv6 dhcp-relay"
    | "/ip dhcp-client"
    | "/ipv6 dhcp-client"
    | "/ipv6 dhcp-server binding"
    | "/ipv6 dhcp-server option"
    | "/ip dhcp-server option sets"
    | "/ip address"
    | "/ipv6 address"
    | "/ipv6 nd"
    | "/ipv6 nd prefix"
    | "/ipv6 neighbor"
    | "/ip pool"
    | "/ipv6 pool"
    | "/interface dot1x server"
    | "/interface dot1x client"
    | TunnelPath
    | "/interface wifi"
    | "/interface wifiwave2"
    | "/interface wireless"
    | "/zerotier"
    | "/interface wlan",
  field: "name" | "mac-address" | "service-name" | "interface" | "duid" | "address" | "prefix",
  value: string | undefined,
  numbers: string | undefined,
  ctx: ToolContext,
  iface?: string,
) {
  if ((value === undefined) === (numbers === undefined)) return undefined;
  const find = new Cmd(`${menu} find where`);
  if (numbers !== undefined) find.set(".id", rowId.parse(numbers));
  else if (value !== undefined && (value.trim() || field === "service-name")) {
    if (
      field === "interface" &&
      (menu === "/queue interface" ||
        menu === "/interface bridge port" ||
        menu === "/ip dhcp-client" ||
        menu === "/ipv6 dhcp-client" ||
        menu === "/ipv6 nd")
    )
      find.raw(interfaceCondition(value));
    else if (field === "address" && (menu === "/ip address" || menu === "/ipv6 address"))
      find.raw(`address=${addressLiteral(value)}`);
    else find.set(field, value);
  } else return undefined;
  if (menu === "/interface bridge port") find.raw("and !dynamic");
  if (iface) find.raw("and").raw(interfaceCondition(iface));
  const result = await executeMikrotikCommand(`:put [${find.build()}]`, ctx);
  const id = parseItemId(result);
  if (!id?.startsWith("*") || (numbers && id.toLowerCase() !== numbers.toLowerCase()))
    return undefined;
  return id;
}

/** Matcher keywords can be shadowed by real names. Resolve references before the write. */
export const matcherReferences = {
  server: ["/ip dhcp-server", "all"],
  "address-pool": ["/ip pool", "static-only"],
  "option-set": ["/ip dhcp-server option sets", "none"],
} as const;

/** RouterOS stores server=all and option-set=none as absent references. */
export function matcherCondition(
  field: keyof typeof matcherReferences,
  value: string,
  operator: "=" | "!=" = "=",
) {
  const [path, keyword] = matcherReferences[field];
  const target = value === keyword && field !== "address-pool" ? "" : value;
  return namedReferenceCondition(path, field, target, true, operator);
}

export async function matcherReference(
  ctx: ToolContext,
  key: keyof typeof matcherReferences,
  value: string,
) {
  const [menu, keyword] = matcherReferences[key];
  if (value === keyword) {
    const count = new Cmd(`${menu} print count-only where`).set("name", keyword);
    return (await executeMikrotikCommand(count.build(), ctx)).trim() === "0" ? keyword : undefined;
  }
  const byId = rowId.safeParse(value).success;
  return resolveSingleRowId(menu, "name", byId ? undefined : value, byId ? value : undefined, ctx);
}

/** Pin chained pools by ID. A real pool named "none" shadows the CLI clear value. */
export async function resolveNextPool(ctx: ToolContext, value: string) {
  if (value === "" || value === "none") {
    const count = await executeMikrotikCommand("/ip pool print count-only where name=none", ctx);
    return count.trim() === "0" ? "none" : undefined;
  }
  const byId = rowId.safeParse(value).success;
  return resolveSingleRowId(
    "/ip pool",
    "name",
    byId ? undefined : value,
    byId ? value : undefined,
    ctx,
  );
}

export const nextPoolError =
  "Error: Use the complete name or stable ID of an existing next pool. Clearing requires no pool named none.";

const addressLabels = {
  "/ip address": "IP address",
  "/ipv6 address": "IPv6 address",
  "/ipv6 nd": "IPv6 ND config",
  "/ipv6 nd prefix": "IPv6 ND prefix",
  "/ipv6 neighbor": "IPv6 neighbor",
} as const;

export function resolveAddressId(
  menu: keyof typeof addressLabels,
  selector: string,
  ctx: ToolContext,
  iface?: string,
) {
  const byId = rowId.safeParse(selector).success;
  return resolveSingleRowId(
    menu,
    menu === "/ipv6 nd" ? "interface" : menu === "/ipv6 nd prefix" ? "prefix" : "address",
    byId ? undefined : selector,
    byId ? selector : undefined,
    ctx,
    iface,
  );
}

/** A CIDR can appear on more than one interface. Only inspect a unique result. */
export async function getInterfaceAddress(
  menu: keyof typeof addressLabels,
  selector: string,
  ctx: ToolContext,
  iface?: string,
) {
  const id = await resolveAddressId(menu, selector, ctx, iface);
  const label = addressLabels[menu];
  if (!id) return `${label} not found or ambiguous. List rows and use a stable .id.`;
  const query = new Cmd(`${menu} print detail show-ids where`).set(".id", id);
  const output = await executeMikrotikCommand(await printWithRowIds(query.build(), ctx), ctx);
  if (
    readBackUnavailable(output) ||
    output.match(/^[ \t]*(\*[\dA-F]+)\s/im)?.[1]?.toUpperCase() !== id.toUpperCase()
  )
    return `Error: Could not verify ${label} ${id}.`;
  return `${label.toUpperCase()} DETAILS:\n\n${output}`;
}

export async function removeInterfaceAddress(
  menu: keyof typeof addressLabels,
  selector: string,
  ctx: ToolContext,
  iface?: string,
) {
  const id = await resolveAddressId(menu, selector, ctx, iface);
  const label = addressLabels[menu];
  if (!id) return `Error: ${label} not found or ambiguous. List rows and use a stable .id.`;
  const result = await executeMikrotikCommand(
    new Cmd(`${menu} remove`).set("numbers", id).build(),
    ctx,
  );
  if (looksLikeError(result)) return `Failed to remove ${label}: ${result}`;
  const verify = new Cmd(`${menu} print count-only where`).set(".id", id);
  if ((await executeMikrotikCommand(verify.build(), ctx).catch(() => "")).trim() !== "0")
    return `Error: ${label} removal unverified. Inspect the row before retrying.`;
  return `${label} '${selector}' removed successfully.`;
}

export function rowOperation({
  name,
  title,
  path: menu,
  operation: mode,
  description,
  fields,
  bareSwitches = [],
  managedUnset,
  staticOnly = false,
  serverSelector = false,
  required = [],
  validate,
  verify,
  paths,
}: {
  name: string;
  title: string;
  path: string;
  operation: "add" | "set" | "remove" | "manage";
  description: string;
  required?: string[];
  paths?: Record<string, readonly [string, string]>;
  validate?: (
    a: Record<string, unknown>,
    op: string,
    ctx: ToolContext,
  ) => string | undefined | Promise<string | undefined>;
  verify?: (a: Record<string, unknown>, id: string, ctx: ToolContext) => Promise<boolean>;
  fields: z.ZodRawShape;
  bareSwitches?: readonly string[];
  managedUnset?: readonly string[];
  staticOnly?: boolean;
  serverSelector?: boolean;
}) {
  const inputSchema = {
    ...fields,
    ...(mode === "set" && !managedUnset ? { unset: unsetProperties } : {}),
    ...(mode !== "add" && mode !== "remove" && managedUnset?.length
      ? {
          unset: z
            .array(z.enum(managedUnset.flatMap((k) => [k, k.replaceAll("-", "_")])))
            .min(1)
            .max(managedUnset.length)
            .optional(),
        }
      : {}),
    ...(paths ? { direction: z.enum(Object.keys(paths) as [string, ...string[]]) } : {}),
    ...(mode === "add"
      ? {}
      : mode === "manage"
        ? { action: z.enum(["add", "set", "remove"]), id: rowId.optional() }
        : { id: rowId }),
    confirm: z.boolean().describe("Set true after reviewing the target and impact"),
  };
  return defineTool({
    name,
    title,
    annotations: DANGEROUS,
    description: `${description} (${menu} ${
      mode
    }). Confirm the target. Refresh before retrying an unverified write.`,
    inputSchema,
    async handler(input, ctx) {
      const a = z.object(inputSchema).parse(input) as Record<string, unknown>;
      if (a.confirm !== true) return "Error: Confirm this change.";
      const id = typeof a.id === "string" ? a.id : undefined;
      const operation = mode === "manage" ? String(a.action) : mode;
      if ((operation === "add") !== (id === undefined))
        return "Error: Supply a stable ID only for set and remove.";
      if (a.copy_from !== undefined && operation !== "add")
        return "Error: copy_from is only valid for add.";
      if (operation === "add" && required.some((k) => a[k] === undefined))
        return `Error: Creation requires ${required.join(", ")}.`;
      if (operation === "remove" && Object.keys(fields).some((k) => a[k] !== undefined))
        return "Error: Removal does not accept field changes.";
      const invalid = await validate?.(a, operation, ctx);
      if (invalid) return `Error: ${invalid}`;
      const path = paths ? paths[String(a.direction)]![(await isRouterOS6(ctx)) ? 1 : 0] : menu;
      const newServer =
        serverSelector && typeof a.new_server === "string" ? a.new_server : undefined;
      const count = async (target: string, server = a.server) => {
        const check = new Cmd(`${path} print count-only where`).set(".id", target);
        if (staticOnly) {
          // LDP omits the dynamic property on static rows.
          if (path.startsWith("/mpls ")) check.raw("and !dynamic");
          else check.raw("and").bool("dynamic", false);
        }
        if (serverSelector) matchLeaseServer(check.raw("and"), String(server));
        return (await executeMikrotikCommand(check.build(), ctx)).trim();
      };
      if (typeof a.copy_from === "string" && (await count(a.copy_from)) !== "1")
        return "Error: Source row missing or not editable. Refresh the table.";
      const cmd = new Cmd(`${path} ${operation}`);
      if (id) cmd.set("numbers", id);
      let changes = 0;
      for (const key of Object.keys(fields)) {
        if (serverSelector && key === "server") continue;
        const v = a[key];
        if (v === undefined) continue;
        const field = serverSelector && key === "new_server" ? "server" : key.replaceAll("_", "-");
        if (typeof v === "boolean" && bareSwitches.includes(field)) cmd.switch(field, v);
        else if (typeof v === "boolean") cmd.bool(field, v);
        else if (typeof v === "string" || typeof v === "number") cmd.set(field, v);
        else return "Error: Unsupported field value.";
        changes++;
      }
      if (Array.isArray(a.unset)) {
        if (operation !== "set") return "Error: Only set accepts unset.";
        const unset = a.unset.map((key: string) => key.replaceAll("-", "_"));
        if (managedUnset && new Set(unset).size !== unset.length)
          return "Error: Duplicate unset option.";
        for (const key of unset) {
          if (
            !Object.hasOwn(fields, key) ||
            (serverSelector && (key === "server" || key === "new_server"))
          )
            return "Error: Only editable properties may be unset.";
          if (a[key] !== undefined) return "Error: Cannot set and unset the same property.";
        }
        if (path === "/mpls ldp neighbor" && unset.includes("tcp_md5_key")) {
          if (!id || changes || unset.length !== 1)
            return "Error: Clear only the TCP authentication key on one disabled static LDP neighbor.";
          const find = new Cmd(`${path} find where`)
            .set(".id", id)
            .raw("and disabled=yes and !dynamic");
          return clearRowCredentials(ctx, path, id, ["tcp-md5-key"], find);
        }
        cmd.unset([...new Set(unset)]);
        changes += unset.length;
      }
      if (!changes && operation !== "remove") return "Error: Supply at least one change.";
      if (id && (await count(id)) !== "1") return "Error: Expected one matching editable row.";
      if (newServer && newServer !== "all" && newServer !== a.server) {
        const exists = new Cmd("/ip dhcp-server print count-only where").set("name", newServer);
        if ((await executeMikrotikCommand(exists.build(), ctx)).trim() !== "1")
          return "Error: Expected one existing destination DHCP server.";
      }
      const output = (
        await executeMikrotikCommand(
          operation === "add"
            ? new Cmd(":put").raw(`[${cmd.build()}]`).build()
            : operation === "set" &&
                id &&
                path === "/zerotier peer hint" &&
                a.addresses === undefined
              ? peerHintWrite(cmd, id)
              : cmd.build(),
          ctx,
        ).catch((error: unknown) => {
          if (a.password !== undefined || a.otp_secret !== undefined || a.tcp_md5_key !== undefined)
            return;
          throw error;
        })
      )?.trim();
      if (output === undefined)
        return "Error: Write outcome unknown. Inspect the row before retrying.";
      if (looksLikeError(output)) return "Error: RouterOS rejected the operation.";
      const target = id ?? output;
      if (
        !rowId.safeParse(target).success ||
        (await count(target, newServer)) !== (operation === "remove" ? "0" : "1") ||
        (operation !== "remove" && verify && !(await verify(a, target, ctx)))
      )
        return "Error: Change unverified. Refresh before retrying.";
      if (newServer)
        return `DHCP lease server verified on ${target}. Review any other settings separately.`;
      return `${title} accepted for ${target}. Row ${operation === "remove" ? "absence" : "presence"} verified.`;
    },
  });
}
