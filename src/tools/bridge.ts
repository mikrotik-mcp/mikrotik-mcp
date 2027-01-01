/**
 * Bridges — `/interface bridge`.
 *
 * Bridge CRUD plus the three child tables RouterOS hangs off a bridge: ports
 * (`/interface bridge port`), the learned MAC table (`/interface bridge host`),
 * and the VLAN table (`/interface bridge vlan`). Follows the canonical
 * tool-module pattern from `vlan.ts`.
 */
import {
  routerOSVersion,
  legacyBridgeOption82,
  legacyBridgeInterval,
  bridgePortCostHint,
  bridgePortCostError,
} from "../core/routeros-v6";
import { routerOSDurationNanos } from "../core/routeros-time";
import { interfaceTimers } from "./_interface-options";
import type { ToolContext } from "../core/context";
import { resetFields } from "../core/routeros-config-fields";
import { linkMemberError } from "./_interface-refs";
import {
  resolveSingleRowId,
  interfaceCondition,
  rowId,
  listCondition,
  readRowValues,
  namedReferenceCondition,
  referenceCondition,
} from "./_row-operation";
import { cliOptions } from "./_cli-options";
import { writeInterface } from "./_checked-write";
import { z } from "zod";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import {
  adapterMac,
  unicastMac,
  bridgePortPriority,
  bridgeHostMac,
  vlanId,
  vlanRanges,
  interfaceName,
  mtuBytes,
  wholeSecondTimer,
  mvrpApplicantState,
  mvrpRegistrarState,
  unsetProperties,
} from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  bridgePrintInput,
  bridgeMemberInput,
  bridgeForwardingInput,
  bridgeMemberFilters,
  printInventory,
} from "./_terse";
import { bridgePortPrintModes } from "../core/routeros-menus";
import { looksLikeError, isEmpty, Cmd, quoted, quoteValue } from "../core/routeros";

const ProtocolMode = z
  .enum(["none", "rstp", "stp", "mstp"])
  .describe("MSTP requires VLAN filtering. Reserved frame forwarding requires none.");

// Add and reset use defaults. An omitted setting on set keeps the current value.
export function bridgeModeError(
  mode: unknown,
  filtering: unknown,
  forwardReserved: unknown,
  partial = false,
) {
  if (mode === "mstp" && (filtering === false || (!partial && filtering === undefined)))
    return "Error: MSTP requires vlan-filtering=yes. Review VLAN membership and management access first.";
  if (forwardReserved === true && mode !== "none" && (!partial || mode !== undefined))
    return "Error: Forwarding reserved frames requires protocol-mode=none.";
}
const ArpMode = z.enum(["disabled", "enabled", "proxy-arp", "reply-only", "local-proxy-arp"]);
const EtherType = z.enum(["0x8100", "0x88a8", "0x9100"]);
const FrameTypes = z.enum([
  "admit-all",
  "admit-only-untagged-and-priority-tagged",
  "admit-only-vlan-tagged",
]);
const PortLearn = z.enum(["auto", "yes", "no"]);
const PortCost = z.int().min(0).max(4294967295).optional();
const PortEdge = z.enum(["auto", "no", "yes", "no-discover", "yes-discover"]);
const PortPointToPoint = z.enum(["auto", "yes", "no"]);
const MulticastRouter = z.enum(["disabled", "permanent", "temporary-query"]);

// IGMP/MLD timers store hundredths of a second, unlike STP and MLAG timers.
const intervalHint = "Use 1s through 42949672.95s in 10ms increments.";
const bridgeInterval = z
  .string()
  .trim()
  .refine((value) => {
    const ns = routerOSDurationNanos(value);
    return (
      ns !== null &&
      ns >= 1_000_000_000n &&
      ns <= 42_949_672_950_000_000n &&
      ns % 10_000_000n === 0n
    );
  }, intervalHint)
  .describe(intervalHint);
const unsignedText = z
  .string()
  .trim()
  .regex(/^(?:[0-9]+|0x[0-9a-fA-F]+)$/);
const queryCount = z.int().min(0).max(4294967295);
export const bridgeLimits = {
  mtu: z
    .union([mtuBytes(), z.literal("auto")])
    .describe("Bridge MTU in bytes, 68..65535 or auto. Check actual-mtu after port changes."),
  "max-hops": z.int().min(6).max(40),
  "mlag-priority": z.int().min(0).max(128),
  "startup-query-count": queryCount,
  "last-member-query-count": queryCount,
  "max-learned-entries": z
    .union([
      z.enum(["auto", "unlimited"]),
      z.uint32(),
      unsignedText.refine((v) => Number(v) <= 4294967295),
    ])
    .describe("MAC learning limit. Zero means unlimited and 4294967295 means auto."),
  priority: z
    .union([z.int().min(0).max(65535), unsignedText.refine((v) => Number(v) <= 65535)])
    .describe(
      "Bridge priority from 0 to 65535, as a number, decimal string or hex such as 0x8000.",
    ),
  "region-name": z
    .string()
    .refine(
      (v) => !v.includes("\0") && Buffer.byteLength(v) <= 32,
      "Use at most 32 UTF-8 bytes without NUL.",
    )
    .describe("MST region name up to 32 UTF-8 bytes. Empty text clears it."),
};

const relayId = z
  .string()
  .min(1)
  .max(255)
  .refine((value) => Buffer.byteLength(value) <= 255, "Use at most 255 UTF-8 bytes.")
  .refine(
    (value) => !value.replace(/\$\([^()]*\)/g, "").includes("$("),
    "Close each $(VARIABLE) placeholder.",
  )
  .describe(
    "Relay ID template, 1..255 UTF-8 bytes. Use $(HOSTNAME), $(INTERFACE), $(VID) or $(BRIDGEMAC).",
  );
const bridgeMac = adapterMac
  .refine(unicastMac, "Use a nonzero unicast MAC address.")
  .describe(
    "Static unicast bridge MAC, e.g. 02:00:00:00:00:01. Use auto_mac=false to activate it.",
  );
const peerPort = z
  .string()
  .trim()
  .min(1)
  .describe("Exact MLAG peer interface name, stable interface ID or none.");

export const bridgeIdentity = { "admin-mac": bridgeMac, "mlag-peer-port": peerPort };
export const bridgeRelayIds = {
  "dhcp-agent-circuit-id": relayId,
  "dhcp-agent-remote-id": relayId,
  "dhcpv6-agent-circuit-id": relayId,
  "dhcpv6-agent-remote-id": relayId,
};

/** The CLI expands even quoted peer prefixes. Bind the exact interface to its stable ID. */
export async function bridgePeer(ctx: ToolContext, value: string) {
  if (value === "none") return value;
  const byId = rowId.safeParse(value).success;
  return resolveSingleRowId(
    "/interface",
    "name",
    byId ? undefined : value,
    byId ? value : undefined,
    ctx,
  );
}
export const peerError =
  "Error: Supply an exact MLAG peer interface name, stable interface ID or none.";

export const bridgeTimers = {
  "arp-timeout": interfaceTimers["arp-timeout"],
  "ageing-time": wholeSecondTimer("5m", 10, 1000000),
  "forward-delay": wholeSecondTimer("15s", 4, 30),
  "max-message-age": wholeSecondTimer("20s", 6, 40),
  "mlag-init-delay": wholeSecondTimer("2m", 60, 3600),
  "mlag-heartbeat": wholeSecondTimer("none", 1, 10),
  "last-member-query-interval": bridgeInterval,
  "last-member-interval": bridgeInterval.describe(
    "Deprecated alias of last_member_query_interval. Supply only one. Use 1s through 42949672.95s in 10ms increments.",
  ),
  "membership-interval": bridgeInterval,
  "querier-interval": bridgeInterval,
  "query-interval": bridgeInterval,
  "query-response-interval": bridgeInterval,
  "startup-query-interval": bridgeInterval,
};

function bridgeValueMatches(key: string, expected: string, saved: string) {
  if (expected === saved) return true;
  if (key === "admin-mac") return expected.toUpperCase() === saved.toUpperCase();
  if (key === "dhcp-snooping-vlan-ids") return expected.replaceAll(",", ";") === saved;
  if (key === "horizon" && expected === "none") return saved === "0";
  if (key === "mtu" && expected === "auto") return saved === "0";
  if (key === "max-learned-entries" && saved === "auto") return Number(expected) === 4294967295;
  if (key === "max-learned-entries" && saved === "unlimited") return Number(expected) === 0;
  if (key === "priority" || key === "ether-type" || key === "max-learned-entries")
    return !!saved && Number(expected) === Number(saved);
  if (Object.hasOwn(bridgeTimers, key)) {
    const nanos = routerOSDurationNanos(expected);
    return nanos !== null && nanos === routerOSDurationNanos(saved);
  }
  return false;
}

/** Read the stored settings, including the port multicast mode that print can shadow with live state. */
export async function verifyBridgeSettings(
  ctx: ToolContext,
  menu: "/interface/bridge" | "/interface/bridge/port",
  id: string | undefined,
  input: Record<string, unknown>,
  unset: string[] = [],
) {
  const path = menu === "/interface/bridge" ? "/interface bridge" : "/interface bridge port";
  const find = new Cmd(`${path} find where`);
  if (id) find.set(".id", id).raw("and");
  find.raw("!dynamic");
  const spec = resetFields[menu]!;
  const fields: Record<string, string> = {};
  for (const key of [spec.values, spec.switches].join(" ").split(" ")) {
    const value =
      key === "name"
        ? (input.new_name ?? input.name)
        : (input[key] ?? input[key.replaceAll("-", "_")]);
    if (value === undefined) continue;
    if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean")
      return "Error: Unexpected bridge value. Inspect the row before retrying.";
    if (key === "name") find.raw("and").set("name", String(value));
    else if (key === "comment" || key === "region-name")
      find.raw("and").raw(referenceCondition(key, String(value)));
    else if (
      (key === "bridge" || key === "interface" || key === "mlag-peer-port") &&
      rowId.safeParse(value).success
    ) {
      const ref = String(value);
      const list =
        key === "interface" &&
        (
          await executeMikrotikCommand(
            new Cmd("/interface list print count-only where").set(".id", ref).build(),
            ctx,
          )
        ).trim() === "1";
      find
        .raw("and")
        .raw(namedReferenceCondition(list ? "/interface list" : "/interface", key, ref, true));
    } else fields[key] = String(value);
  }
  for (const field of unset) fields[field.trim().replace(/^!/, "").replaceAll("_", "-")] = "";
  const keys = Object.keys(fields);
  const values = await readRowValues(ctx, path, find, keys);
  const failed = keys.filter((k, i) => !values || !bridgeValueMatches(k, fields[k]!, values[i]!));
  if (!values || failed.length)
    return `Error: Bridge settings unconfirmed${failed.length ? ` (${failed.join(", ")})` : ""}. Some fields are hidden in the current mode. Inspect the row before retrying.`;
}

const bridgeOptions = cliOptions({
  "add-dhcp-option82": z
    .boolean()
    .describe(
      "Before RouterOS 7.23, insert DHCP Option 82 with DHCP snooping enabled. On 7.23+ use dhcp_agent_circuit_id and dhcp_agent_remote_id.",
    ),
  ...bridgeLimits,
  "hello-time": z
    .string()
    .regex(/^(?:[1-9]|10)s$/)
    .describe("BPDU interval on supporting builds, 1s to 10s. No effect with protocol-mode=none."),
  ...bridgeRelayIds,
  "forward-reserved-addresses": z.boolean().describe("For protocol-mode=none only."),
  "querier-uses-bridge-address": z.boolean(),
  ...bridgeTimers,
});

/** Never translate a legacy opt-in into replacement templates on an upgraded bridge. */
export async function bridgeOption82Error(
  ctx: ToolContext,
  input: Record<string, unknown>,
  unset: string[] = [],
) {
  const flag = input.add_dhcp_option82 ?? input["add-dhcp-option82"];
  const templates = ["dhcp-agent-circuit-id", "dhcp-agent-remote-id"].some(
    (key) =>
      input[key] !== undefined ||
      input[key.replaceAll("-", "_")] !== undefined ||
      unset.some((k) => k.replace(/^!/, "").replaceAll("_", "-") === key),
  );
  if (flag === undefined && !templates) return;
  const legacy = legacyBridgeOption82(await routerOSVersion(ctx.device));
  if (flag !== undefined && !legacy)
    return "Error: add-dhcp-option82 requires a confirmed RouterOS release before 7.23. On 7.23+ use dhcp-agent-circuit-id and dhcp-agent-remote-id.";
  if (templates && legacy)
    return "Error: Before RouterOS 7.23 use add-dhcp-option82 instead of relay ID templates.";
}

async function bridgeInputs(
  ctx: ToolContext,
  builder: Cmd,
  input: Record<string, unknown> & { mlag_peer_port?: string; unset?: string[] },
) {
  const problem = await bridgeOption82Error(ctx, input, input.unset);
  if (problem) return problem;
  const interval = input.last_member_query_interval;
  if (interval !== undefined && input.last_member_interval !== undefined)
    return "Error: Supply last_member_query_interval or its legacy alias, not both.";
  if (input.mlag_peer_port !== undefined) {
    const peer = await bridgePeer(ctx, input.mlag_peer_port);
    if (!peer) return peerError;
    builder.set("mlag-peer-port", peer);
  }
  if (interval !== undefined && legacyBridgeInterval(await routerOSVersion(ctx.device)))
    return { ...input, last_member_interval: interval, last_member_query_interval: undefined };
  return input;
}

export const bridgeTools: ToolModule = [
  defineTool({
    name: "create_bridge",
    title: "Create Bridge Interface",
    annotations: WRITE,
    description:
      "Creates a bridge interface (`/interface bridge`) — combines multiple interfaces into a Layer-2 switch domain. " +
      "For VLAN migration read get_vlan_segmentation_guide first. Stage a new bridge with filtering off; enable it LAST after VLAN membership and protected management access are ready. Set `protocol_mode` for STP/RSTP/MSTP spanning-tree. " +
      "For adding a member interface to an existing bridge use `add_bridge_port`; " +
      "for standalone 802.1Q VLAN sub-interfaces use `create_vlan_interface`. " +
      "Returns the created bridge's full detail including its `.id`.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      ...bridgeOptions.schema,
      ra_guard: z.boolean().optional(),
      dhcpv6_snooping: z.boolean().optional(),
      multicast_querier: z.boolean().optional(),
      multicast_router: z.enum(["disabled", "temporary-query", "permanent"]).optional(),
      igmp_version: z.number().int().min(2).max(3).optional(),
      mld_version: z.number().int().min(1).max(2).optional(),
      port_cost_mode: z.enum(["short", "long"]).optional(),
      region_revision: z.number().int().min(0).max(65535).optional(),
      mlag_peer_port: peerPort.optional(),

      name: interfaceName("Name for the new bridge, e.g. 'bridge1'"),
      comment: z.string().optional(),
      vlan_filtering: z.boolean().optional().describe("Enable 802.1Q VLAN filtering on the bridge"),
      protocol_mode: ProtocolMode.optional(),
      disabled: z.boolean().optional(),
      arp: ArpMode.optional().describe("ARP resolution mode"),
      auto_mac: z
        .boolean()
        .optional()
        .describe("Automatically pick the bridge MAC from a member port"),
      admin_mac: bridgeMac.optional(),
      ether_type: EtherType.optional().describe(
        "Service VLAN (S-tag) EtherType when VLAN filtering",
      ),
      pvid: z
        .number()
        .int()
        .min(1)
        .max(4094)
        .optional()
        .describe("Bridge-level default port VLAN ID"),
      frame_types: FrameTypes.optional().describe("Default accepted frame types for ports"),
      ingress_filtering: z
        .boolean()
        .optional()
        .describe("Default ingress VLAN filtering for ports"),
      dhcp_snooping_option82_policy: z.enum(["drop", "keep", "replace"]).optional(),
      dhcp_snooping_vlan_ids: vlanRanges.optional(),
      dhcp_snooping: z.boolean().optional().describe("Enable DHCP snooping"),
      arp_inspection: z
        .boolean()
        .optional()
        .describe("RouterOS 7.25+ validate ARP against DHCP snooping bindings"),
      ip_source_guard: z
        .boolean()
        .optional()
        .describe("RouterOS 7.25+ validate IPv4 source against DHCP snooping bindings"),
      mlag_lacp_fallback: z
        .boolean()
        .optional()
        .describe("RouterOS 7.25+ MLAG LACP fallback after peer loss"),
      confirm_security_disruption: z
        .literal(true)
        .optional()
        .describe(
          "Required when enabling ARP inspection or IP source guard; DHCP bindings may be cleared and traffic interrupted",
        ),
      igmp_snooping: z.boolean().optional().describe("Enable IGMP/MLD snooping"),
      fast_forward: z.boolean().optional().describe("Enable Fast Forward optimization"),
      mvrp: z.boolean().optional().describe("Enable Multiple VLAN Registration Protocol"),
      transmit_hold_count: z
        .number()
        .int()
        .min(1)
        .max(10)
        .optional()
        .describe("STP transmit hold count"),
    },
    async handler(a, ctx) {
      let mode = a.protocol_mode;
      let filtering = a.vlan_filtering;
      if (a.copy_from) {
        const source = new Cmd("/interface bridge get").set("number", a.copy_from).build();
        if (mode === undefined && (filtering === false || a.forward_reserved_addresses)) {
          const read = ProtocolMode.safeParse(
            (await executeMikrotikCommand(`:put [${source} value-name=protocol-mode]`, ctx)).trim(),
          );
          if (!read.success) return "Error: Source protocol mode unconfirmed.";
          mode = read.data;
        }
        if (mode === "mstp" && filtering === undefined)
          filtering =
            (
              await executeMikrotikCommand(`:put [${source} value-name=vlan-filtering]`, ctx)
            ).trim() === "true";
        if (!a.confirm_security_disruption) {
          const check = new Cmd("/interface bridge print count-only where")
            .set(".id", a.copy_from)
            .raw(
              "and (arp-inspection=yes or ip-source-guard=yes or ra-guard=yes or dhcpv6-snooping=yes)",
            );
          if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
            return "Error: Check inherited bridge protections and set confirm_security_disruption=true before copying.";
        }
      }
      const problem = bridgeModeError(mode, filtering, a.forward_reserved_addresses);
      if (problem) return problem;
      if (
        (a.arp_inspection || a.ip_source_guard || a.ra_guard || a.dhcpv6_snooping) &&
        !a.confirm_security_disruption
      )
        return "Enabling ARP inspection, IP source guard, RA guard or DHCPv6 snooping can clear DHCP bindings and interrupt clients. Review DHCP snooping and trusted ports, then set confirm_security_disruption=true.";
      ctx.info(`Creating bridge: name=${a.name}, vlan_filtering=${a.vlan_filtering}`);
      const builder = new Cmd("/interface bridge add")
        .set("name", a.name)
        .opt("comment", a.comment)
        .bool("vlan-filtering", a.vlan_filtering)
        .opt("protocol-mode", a.protocol_mode)
        .opt("arp", a.arp)
        .bool("auto-mac", a.auto_mac)
        .opt("admin-mac", a.admin_mac)
        .opt("ether-type", a.ether_type)
        .opt("pvid", a.pvid)
        .opt("frame-types", a.frame_types)
        .bool("ingress-filtering", a.ingress_filtering)
        .bool("dhcp-snooping", a.dhcp_snooping)
        .opt("dhcp-snooping-option82-policy", a.dhcp_snooping_option82_policy)
        .opt("dhcp-snooping-vlan-ids", a.dhcp_snooping_vlan_ids)
        .bool("arp-inspection", a.arp_inspection)
        .bool("ip-source-guard", a.ip_source_guard)
        .bool("mlag-lacp-fallback", a.mlag_lacp_fallback)
        .bool("ra-guard", a.ra_guard)
        .bool("dhcpv6-snooping", a.dhcpv6_snooping)
        .bool("multicast-querier", a.multicast_querier)
        .opt("multicast-router", a.multicast_router)
        .opt("igmp-version", a.igmp_version)
        .opt("mld-version", a.mld_version)
        .opt("port-cost-mode", a.port_cost_mode)
        .opt("region-revision", a.region_revision)
        .bool("igmp-snooping", a.igmp_snooping)
        .bool("fast-forward", a.fast_forward)
        .bool("mvrp", a.mvrp)
        .opt("transmit-hold-count", a.transmit_hold_count)
        .bool("disabled", a.disabled);
      const options = await bridgeInputs(ctx, builder, a);
      if (typeof options === "string") return options;
      const cmd = bridgeOptions.append(builder, options);
      const result = await writeInterface("/interface/bridge", "add", a, cmd, ctx);
      if (result.startsWith("Error:")) return result;
      if (looksLikeError(result)) return `Failed to create bridge: ${result}`;
      const issue = await verifyBridgeSettings(ctx, "/interface/bridge", undefined, options);
      if (issue) return issue;

      const details = await executeMikrotikCommand(
        `/interface bridge print detail where name=${quoted(a.name)}`,
        ctx,
      );
      if (looksLikeError(details))
        return "Error: Interface creation unconfirmed. Refresh before retrying.";
      return details.trim()
        ? `Bridge created successfully:\n\n${details}`
        : "Bridge creation completed but unable to verify.";
    },
  }),

  defineTool({
    name: "list_bridges",
    title: "List Bridge Interfaces",
    annotations: READ,
    description:
      "Lists bridge interfaces (`/interface bridge`). " +
      "Use to enumerate all bridge domains or confirm whether a named bridge exists. " +
      "For member ports enslaved to a bridge use `list_bridge_ports`; " +
      "for the VLAN membership table use `list_bridge_vlans`; " +
      "for learned MAC addresses use `list_bridge_hosts`. " +
      "Optional `name_filter` does a partial name match. Returns bridge name, MTU, VLAN-filtering flag, and STP state.",
    inputSchema: {
      ...bridgePrintInput,
      name_filter: z.string().optional().describe("Partial name match"),
      exact_name: z.string().min(1).optional().describe("Exact interface name. Omit name_filter."),
      pvid_filter: vlanId("Exact bridge PVID when VLAN filtering is enabled").optional(),
      vlan_filtering: z.boolean().optional().describe("Match the VLAN filtering setting."),
    },
    async handler(a, ctx) {
      ctx.info("Listing bridges");
      const filters: string[] = [];
      if (a.exact_name && a.name_filter) return "Error: Choose exact_name or name_filter.";
      if (a.exact_name) filters.push(`name=${quoted(a.exact_name)}`);
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.disabled_only) filters.push("disabled=yes");
      if (a.pvid_filter !== undefined) filters.push(`pvid=${quoteValue(a.pvid_filter)}`);
      if (a.vlan_filtering !== undefined)
        filters.push(a.vlan_filtering ? "vlan-filtering=yes" : "vlan-filtering=no");
      return printInventory("/interface bridge", filters, a, ctx);
    },
  }),

  defineTool({
    name: "get_bridge",
    title: "Get Bridge Interface Detail",
    annotations: READ,
    description:
      "Fetches full detail for a single bridge interface (`/interface bridge print detail`). " +
      "Use to inspect STP/MSTP state, VLAN-filtering flag, MTU, MAC address, and operational status for one bridge. " +
      "For all bridges use `list_bridges`; for the member ports of this bridge use `list_bridge_ports`. " +
      "Requires the exact bridge `name`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting bridge details: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/interface bridge print detail where name=${quoted(a.name)}`,
        ctx,
      );
      // CHR prints the flag legend even when no bridge matches.
      return isEmpty(result.replace(/^\s*Flags:[^\r\n]*/, ""))
        ? `Bridge '${a.name}' not found.`
        : `BRIDGE DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_bridge",
    title: "Update Bridge Interface Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies settings on an existing bridge interface (`/interface bridge set`). " +
      "Use to rename a bridge (`new_name`), toggle VLAN filtering, change STP/RSTP/MSTP protocol mode, adjust MTU, or enable/disable the bridge. " +
      "VLAN filtering can interrupt management: read get_vlan_segmentation_guide, verify CPU membership, PVID/admission and recovery access before enabling it LAST. Do not disable existing filtering to simplify migration. " +
      "For adding or removing member interfaces use `add_bridge_port` / `remove_bridge_port`; " +
      "for VLAN table entries use `add_bridge_vlan`. " +
      "Identified by the current bridge `name`; supply only the fields you want to change.",
    inputSchema: {
      ...bridgeOptions.schema,
      ra_guard: z.boolean().optional(),
      dhcpv6_snooping: z.boolean().optional(),
      multicast_querier: z.boolean().optional(),
      multicast_router: z.enum(["disabled", "temporary-query", "permanent"]).optional(),
      igmp_version: z.number().int().min(2).max(3).optional(),
      mld_version: z.number().int().min(1).max(2).optional(),
      port_cost_mode: z.enum(["short", "long"]).optional(),
      region_revision: z.number().int().min(0).max(65535).optional(),
      mlag_peer_port: peerPort.optional(),

      unset: unsetProperties,
      name: z.string().describe("Current name of the bridge to update"),
      new_name: interfaceName().optional().describe("Rename the bridge to this (no spaces)."),
      comment: z.string().optional(),
      vlan_filtering: z.boolean().optional(),
      protocol_mode: ProtocolMode.optional(),
      disabled: z.boolean().optional(),
      arp: ArpMode.optional().describe("ARP resolution mode"),
      auto_mac: z
        .boolean()
        .optional()
        .describe("Automatically pick the bridge MAC from a member port"),
      admin_mac: bridgeMac.optional(),
      ether_type: EtherType.optional().describe(
        "Service VLAN (S-tag) EtherType when VLAN filtering",
      ),
      pvid: z
        .number()
        .int()
        .min(1)
        .max(4094)
        .optional()
        .describe("Bridge-level default port VLAN ID"),
      frame_types: FrameTypes.optional().describe("Default accepted frame types for ports"),
      ingress_filtering: z
        .boolean()
        .optional()
        .describe("Default ingress VLAN filtering for ports"),
      dhcp_snooping_option82_policy: z.enum(["drop", "keep", "replace"]).optional(),
      dhcp_snooping_vlan_ids: vlanRanges.optional(),
      dhcp_snooping: z.boolean().optional().describe("Enable DHCP snooping"),
      arp_inspection: z
        .boolean()
        .optional()
        .describe("RouterOS 7.25+ validate ARP against DHCP snooping bindings"),
      ip_source_guard: z
        .boolean()
        .optional()
        .describe("RouterOS 7.25+ validate IPv4 source against DHCP snooping bindings"),
      mlag_lacp_fallback: z
        .boolean()
        .optional()
        .describe("RouterOS 7.25+ MLAG LACP fallback after peer loss"),
      confirm_security_disruption: z
        .literal(true)
        .optional()
        .describe(
          "Required when enabling ARP inspection or IP source guard; DHCP bindings may be cleared and traffic interrupted",
        ),
      igmp_snooping: z.boolean().optional().describe("Enable IGMP/MLD snooping"),
      fast_forward: z.boolean().optional().describe("Enable Fast Forward optimization"),
      mvrp: z.boolean().optional().describe("Enable Multiple VLAN Registration Protocol"),
      transmit_hold_count: z
        .number()
        .int()
        .min(1)
        .max(10)
        .optional()
        .describe("STP transmit hold count"),
    },
    async handler(a, ctx) {
      const problem = bridgeModeError(
        a.protocol_mode,
        a.vlan_filtering,
        a.forward_reserved_addresses,
        true,
      );
      if (problem) return problem;
      if (
        (a.arp_inspection || a.ip_source_guard || a.ra_guard || a.dhcpv6_snooping) &&
        !a.confirm_security_disruption
      )
        return "Enabling ARP inspection, IP source guard, RA guard or DHCPv6 snooping can clear DHCP bindings and interrupt clients. Review DHCP snooping and trusted ports, then set confirm_security_disruption=true.";
      ctx.info(`Updating bridge: name=${a.name}`);
      const builder = new Cmd("")
        .opt("name", a.new_name)
        .opt("comment", a.comment)
        .bool("vlan-filtering", a.vlan_filtering)
        .opt("protocol-mode", a.protocol_mode)
        .bool("disabled", a.disabled)
        .opt("arp", a.arp)
        .bool("auto-mac", a.auto_mac)
        .opt("admin-mac", a.admin_mac)
        .opt("ether-type", a.ether_type)
        .opt("pvid", a.pvid)
        .opt("frame-types", a.frame_types)
        .bool("ingress-filtering", a.ingress_filtering)
        .bool("dhcp-snooping", a.dhcp_snooping)
        .opt("dhcp-snooping-option82-policy", a.dhcp_snooping_option82_policy)
        .opt("dhcp-snooping-vlan-ids", a.dhcp_snooping_vlan_ids)
        .bool("arp-inspection", a.arp_inspection)
        .bool("ip-source-guard", a.ip_source_guard)
        .bool("mlag-lacp-fallback", a.mlag_lacp_fallback)
        .bool("ra-guard", a.ra_guard)
        .bool("dhcpv6-snooping", a.dhcpv6_snooping)
        .bool("multicast-querier", a.multicast_querier)
        .opt("multicast-router", a.multicast_router)
        .opt("igmp-version", a.igmp_version)
        .opt("mld-version", a.mld_version)
        .opt("port-cost-mode", a.port_cost_mode)
        .opt("region-revision", a.region_revision)
        .bool("igmp-snooping", a.igmp_snooping)
        .bool("fast-forward", a.fast_forward)
        .bool("mvrp", a.mvrp)
        .opt("transmit-hold-count", a.transmit_hold_count);
      const options = await bridgeInputs(ctx, builder, a);
      if (typeof options === "string") return options;
      const cmd = bridgeOptions.append(builder, options).unset(a.unset).build().trim();
      if (!cmd) return "No updates specified.";

      const result = await writeInterface("/interface/bridge", "set", a, cmd, ctx);
      if (result.startsWith("Error:")) return result;
      if (looksLikeError(result)) return `Failed to update bridge: ${result}`;
      const issue = await verifyBridgeSettings(
        ctx,
        "/interface/bridge",
        undefined,
        options,
        a.unset,
      );
      if (issue) return issue;

      const target = a.new_name ?? a.name;
      const details = await executeMikrotikCommand(
        new Cmd("/interface bridge print detail where").set("name", target).build(),
        ctx,
      );
      if (isEmpty(details) || looksLikeError(details))
        return "Error: Interface update unconfirmed. Refresh before retrying.";
      return `Bridge updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_bridge",
    title: "Remove Bridge Interface",
    annotations: DESTRUCTIVE,
    description:
      "Deletes a bridge interface (`/interface bridge remove`). " +
      "Verifies existence first and returns an error if the bridge is not found. " +
      "Removing the bridge also releases all enslaved member ports. " +
      "To detach a single member without deleting the bridge use `remove_bridge_port`. " +
      "Identified by bridge `name`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing bridge: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface bridge print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `Bridge '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `/interface bridge remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove bridge: ${result}`;
      return `Bridge '${a.name}' removed successfully.`;
    },
  }),

  defineTool({
    name: "add_bridge_port",
    title: "Add Bridge Port (Enslave Interface)",
    annotations: WRITE,
    description:
      "Enslaves an interface as a member port of a bridge (`/interface bridge port add`). " +
      "Use to add an Ethernet, VLAN sub-interface, or other interface type to an existing bridge domain. " +
      "Set `pvid` (1-4094) to assign the port's native/untagged VLAN; set `hw=true` to enable hardware offload. " +
      "To create the bridge itself first use `create_bridge`; " +
      "to add a VLAN entry to the bridge VLAN table use `add_bridge_vlan`; " +
      "for standalone VLAN sub-interfaces use `create_vlan_interface`. " +
      "Returns the new port entry's detail.",
    inputSchema: {
      ...addSelectors,
      trusted_dhcpv6: z.boolean().optional(),
      trusted_ipsg: z.boolean().optional(),
      trusted_ra: z.boolean().optional(),
      mvrp_applicant_state: mvrpApplicantState.optional(),
      mvrp_registrar_state: mvrpRegistrarState.optional(),

      bridge: z.string().describe("Exact bridge name or stable ID"),
      interface: z
        .string()
        .describe("Exact interface or interface list name, or an unambiguous stable ID"),
      pvid: z
        .number()
        .int()
        .min(1)
        .max(4094)
        .optional()
        .describe("Port VLAN ID for untagged ingress"),
      comment: z.string().optional(),
      hw: z.boolean().optional().describe("Use hardware offload for this port"),
      disabled: z.boolean().optional().describe("Disable this bridge port"),
      frame_types: FrameTypes.optional().describe("Accepted frame types on ingress"),
      ingress_filtering: z
        .boolean()
        .optional()
        .describe("Drop ingress frames tagged with a VLAN the port isn't a member of"),
      tag_stacking: z.boolean().optional().describe("Force an extra VLAN tag (Q-in-Q) on ingress"),
      priority: bridgePortPriority.optional().describe("STP port priority, e.g. '0x80'"),
      path_cost: PortCost.describe(`STP path cost. ${bridgePortCostHint}`),
      internal_path_cost: PortCost.describe(`MSTP internal path cost. ${bridgePortCostHint}`),
      horizon: z
        .uint32()
        .or(z.literal("none"))
        .optional()
        .describe(
          "Split-horizon group from 0 to 4294967295. Use none to clear an inherited group.",
        ),
      learn: PortLearn.optional().describe("MAC address learning mode"),
      edge: PortEdge.optional().describe("STP edge-port setting"),
      point_to_point: PortPointToPoint.optional().describe("STP point-to-point link setting"),
      auto_isolate: z
        .boolean()
        .optional()
        .describe("Keep port in discarding until a BPDU is received"),
      bpdu_guard: z.boolean().optional().describe("Disable the port if it receives a BPDU"),
      restricted_role: z.boolean().optional().describe("Exclude port from becoming the root port"),
      restricted_tcn: z
        .boolean()
        .optional()
        .describe("Block topology change notifications from this port"),
      trusted: z
        .boolean()
        .optional()
        .describe("Trust DHCP server replies on this port (DHCP snooping)"),
      trusted_arp: z
        .boolean()
        .optional()
        .describe("RouterOS 7.25+ exempt this port from ARP inspection"),
      multicast_router: MulticastRouter.optional().describe("IGMP-snooping multicast router state"),
      fast_leave: z.boolean().optional().describe("IGMP-snooping fast leave"),
      unknown_unicast_flood: z
        .boolean()
        .optional()
        .describe("Flood unknown-unicast frames to this port"),
      unknown_multicast_flood: z
        .boolean()
        .optional()
        .describe("Flood unknown-multicast frames to this port"),
      broadcast_flood: z.boolean().optional().describe("Flood broadcast frames to this port"),
    },
    async handler(a, ctx) {
      const problem = await bridgePortCostError(ctx, a.path_cost, a.internal_path_cost);
      if (problem) return problem;
      const reference = await linkMemberError(ctx, "/interface/bridge/port", a);
      if (reference) return reference;
      ctx.info(`Adding bridge port: bridge=${a.bridge}, interface=${a.interface}`);
      const cmd = new Cmd("/interface bridge port add")
        .set("bridge", a.bridge)
        .set("interface", a.interface)
        .opt("pvid", a.pvid)
        .opt("comment", a.comment)
        .bool("hw", a.hw)
        .bool("disabled", a.disabled)
        .opt("frame-types", a.frame_types)
        .bool("ingress-filtering", a.ingress_filtering)
        .bool("tag-stacking", a.tag_stacking)
        .opt("priority", a.priority)
        .opt("path-cost", a.path_cost)
        .opt("internal-path-cost", a.internal_path_cost)
        .opt("horizon", a.horizon)
        .opt("learn", a.learn)
        .opt("edge", a.edge)
        .opt("point-to-point", a.point_to_point)
        .bool("auto-isolate", a.auto_isolate)
        .bool("bpdu-guard", a.bpdu_guard)
        .bool("restricted-role", a.restricted_role)
        .bool("restricted-tcn", a.restricted_tcn)
        .bool("trusted-dhcpv6", a.trusted_dhcpv6)
        .bool("trusted-ipsg", a.trusted_ipsg)
        .bool("trusted-ra", a.trusted_ra)
        .opt("mvrp-applicant-state", a.mvrp_applicant_state)
        .opt("mvrp-registrar-state", a.mvrp_registrar_state)
        .bool("trusted", a.trusted)
        .bool("trusted-arp", a.trusted_arp)
        .opt("multicast-router", a.multicast_router)
        .bool("fast-leave", a.fast_leave)
        .bool("unknown-unicast-flood", a.unknown_unicast_flood)
        .bool("unknown-multicast-flood", a.unknown_multicast_flood)
        .bool("broadcast-flood", a.broadcast_flood);
      let created: string | undefined;
      const result = await addVerifiedRow("/interface bridge port", cmd, ctx, a, async (id) => {
        const error = await verifyBridgeSettings(ctx, "/interface/bridge/port", id, a);
        if (!error) created = id;
        return error;
      });
      if (!created || a.copy_from || a.place_before || rowId.safeParse(a.interface).success)
        return result;
      const details = await executeMikrotikCommand(
        new Cmd("/interface bridge port print detail where").set(".id", created).build(),
        ctx,
      ).catch(() => "");
      return !details.trim() || looksLikeError(details)
        ? result
        : `Bridge port added successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "list_bridge_ports",
    title: "List Bridge Port Memberships",
    annotations: READ,
    description:
      "Lists bridge port memberships (`/interface bridge port print`). " +
      "Use to see which interfaces are enslaved to a bridge, their PVID, horizon, and hardware-offload status. " +
      "For the bridge interfaces themselves use `list_bridges`; " +
      "for MAC addresses learned on the bridge use `list_bridge_hosts`; " +
      "for VLAN table entries use `list_bridge_vlans`. " +
      "Filter by exact `bridge_filter` (bridge name) or `interface_filter` (member interface name).",
    inputSchema: {
      ...bridgeMemberInput,
      print_mode: z
        .enum(bridgePortPrintModes)
        .optional()
        .describe(
          "Native layout, including stats and debug. Terse is limited to 100 rows and 16 KiB.",
        ),
      interface_filter: z.string().optional().describe("Exact interface name"),
      pvid_filter: vlanId("Exact port PVID").optional(),
    },
    async handler(a, ctx) {
      ctx.info("Listing bridge ports");
      const filters = bridgeMemberFilters(a);
      if (a.pvid_filter !== undefined) filters.push(`pvid=${quoteValue(a.pvid_filter)}`);
      return printInventory("/interface bridge port", filters, a, ctx);
    },
  }),

  defineTool({
    name: "remove_bridge_port",
    title: "Remove Bridge Port (Release Interface)",
    annotations: DESTRUCTIVE,
    description:
      "Detaches a member interface from its bridge (`/interface bridge port remove`). " +
      "Verifies the port exists first and returns an error if not found. " +
      "Releases the interface back to standalone mode without deleting the bridge itself. " +
      "To delete the entire bridge (and release all ports) use `remove_bridge`. " +
      "Identified by the member `interface` name.",
    inputSchema: {
      interface: z
        .string()
        .describe("Exact interface or interface list name of a static bridge port"),
    },
    async handler(a, ctx) {
      ctx.info(`Removing bridge port: interface=${a.interface}`);
      const path = "/interface bridge port";
      const id = await resolveSingleRowId(path, "interface", a.interface, undefined, ctx);
      if (!id)
        return "Error: Static bridge port not found or ambiguous. Use the complete interface name.";
      const find = new Cmd(`${path} find where`)
        .set(".id", id)
        .raw("and !dynamic and")
        .raw(interfaceCondition(a.interface));
      const remove = new Cmd(`${path} remove`).set("numbers", id);
      const cmd = new Cmd(
        `:if ([:len [${find.build()}]]=1) do={ ${remove.build()}; :put "removed" } else={ :put "skipped" }`,
      );
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to remove bridge port: ${result}`;
      if (result.trim() !== "removed")
        return "Error: Bridge port removal unconfirmed. Refresh the table.";
      return `Bridge port for interface '${a.interface}' removed successfully.`;
    },
  }),

  defineTool({
    name: "list_bridge_hosts",
    title: "List Bridge MAC Address (Host) Table",
    annotations: READ,
    description:
      "Lists the learned MAC forwarding table of a bridge (`/interface bridge host print`). " +
      "Use to see which MAC addresses are known on each bridge port — useful for Layer-2 troubleshooting and verifying device reachability. " +
      "This is the bridge forwarding database, not the ARP table (ARP maps IP-to-MAC; use ARP tools for that). " +
      "Not the same as `list_bridge_ports` (which lists enslaved interfaces, not learned MACs). " +
      "Filter by exact `bridge_filter`; returns MAC address, port, age, and dynamic/static flag.",
    inputSchema: {
      ...bridgeForwardingInput,
      mac_address: bridgeHostMac.optional().describe("Exact MAC address"),
      local_only: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Listing bridge hosts");
      const filters = bridgeMemberFilters(a);
      if (a.mac_address) filters.push(`mac-address=${quoted(a.mac_address)}`);
      if (a.local_only) filters.push("local=yes");
      return printInventory("/interface bridge host", filters, a, ctx);
    },
  }),

  defineTool({
    name: "add_bridge_vlan",
    title: "Add Bridge VLAN Table Entry",
    annotations: WRITE,
    description:
      "Adds a VLAN membership entry to a bridge's 802.1Q VLAN table (`/interface bridge vlan add`). " +
      "Use to define which ports carry a specific VLAN as tagged (trunk) or untagged (access). " +
      "Entries can be staged BEFORE enabling filtering; filtering enforces membership and should be enabled LAST after management is protected. " +
      "For routed VLANs verify tagged bridge/CPU membership. Use one VLAN ID per entry containing access ports and align their PVID/admission; read get_vlan_segmentation_guide first. " +
      "`vlan_ids` accepts a single ID (e.g. '100') or comma-separated list with ranges (e.g. '100,200-205'); " +
      "`tagged` and `untagged` accept comma-separated interface names. " +
      "For standalone 802.1Q VLAN sub-interfaces use `create_vlan_interface`; " +
      "for listing existing VLAN table entries use `list_bridge_vlans`; " +
      "for setting per-port native VLAN use the `pvid` parameter in `add_bridge_port`.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      mvrp_forbidden: z
        .string()
        .optional()
        .describe(
          "Exact comma-separated MVRP exclusion members. Empty text clears inherited members.",
        ),

      bridge: z.string().describe("Exact bridge name or stable ID"),
      vlan_ids: vlanRanges.describe("VLAN IDs and ranges, e.g. 100,200-205"),
      tagged: z
        .string()
        .optional()
        .describe(
          "Exact comma-separated tagged interface names or IDs. Interface lists require RouterOS 7.17 or later.",
        ),
      untagged: z
        .string()
        .optional()
        .describe(
          "Exact comma-separated untagged interface names or IDs. Interface lists require RouterOS 7.17 or later.",
        ),
      comment: z.string().optional(),
      disabled: z.boolean().optional().describe("Disable this VLAN table entry"),
    },
    async handler(a, ctx) {
      ctx.info(`Adding bridge VLAN: bridge=${a.bridge}, vlan_ids=${a.vlan_ids}`);
      const problem = await linkMemberError(ctx, "/interface/bridge/vlan", a);
      if (problem) return problem;
      const cmd = new Cmd("/interface bridge vlan add")
        .set("bridge", a.bridge)
        .set("vlan-ids", a.vlan_ids)
        .opt("tagged", a.tagged)
        .opt("mvrp-forbidden", a.mvrp_forbidden)
        .opt("untagged", a.untagged)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      return addVerifiedRow("/interface bridge vlan", cmd, ctx, a);
    },
  }),

  defineTool({
    name: "list_bridge_vlans",
    title: "List Bridge VLAN Table Entries",
    annotations: READ,
    description:
      "Lists VLAN membership entries from the bridge VLAN table (`/interface bridge vlan print`). " +
      "Use to inspect which ports are tagged or untagged for each VLAN on a bridge where `vlan-filtering` is active. " +
      "For standalone 802.1Q VLAN sub-interfaces (not bridge VLAN table) use `create_vlan_interface` and related VLAN tools; " +
      "for bridge port PVID (native VLAN) settings use `list_bridge_ports`. " +
      "Filter by exact `bridge_filter`; returns VLAN IDs with their tagged and untagged port lists.",
    inputSchema: {
      ...bridgeMemberInput,
      vlan_ids_filter: vlanRanges
        .optional()
        .describe(
          "Equality on the complete VLAN list, e.g. 51,53-55. A single ID does not match a range containing it.",
        ),
    },
    async handler(a, ctx) {
      ctx.info("Listing bridge VLANs");
      const filters = bridgeMemberFilters(a);
      if (a.vlan_ids_filter) filters.push(listCondition("vlan-ids", a.vlan_ids_filter));
      return printInventory("/interface bridge vlan", filters, a, ctx);
    },
  }),
];
