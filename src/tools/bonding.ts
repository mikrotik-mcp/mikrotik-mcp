/** Link Aggregation / Bonding — `/interface bonding`. */
import { Arp } from "./_interface-options";
import { z } from "zod";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted, whereClause } from "../core/routeros";
import { interfaceName, mtuBytes, unsetProperties } from "../core/schema";

const BondingMode = z.enum([
  "802.3ad",
  "active-backup",
  "balance-alb",
  "balance-rr",
  "balance-tlb",
  "balance-xor",
  "broadcast",
]);

const lacpOptions = {
  lacp_user_key: z.number().int().min(0).max(1023).optional(),
  esi: z
    .string()
    .regex(/^(?:[0-9a-fA-F]{2}:){9}[0-9a-fA-F]{2}$/)
    .optional()
    .describe("Ten-byte EVPN Ethernet segment identifier for 802.3ad"),
  lacp_strict: z
    .boolean()
    .optional()
    .describe("Count only collecting and distributing slaves towards min-links"),
};

const LinkMonitoring = z.enum(["mii", "arp", "none"]);

export const bondingTools: ToolModule = [
  defineTool({
    name: "create_bonding_interface",
    title: "Create Bonding (LAG / LACP) Interface",
    annotations: WRITE,
    description:
      "Creates an Ethernet link-aggregation / bonding interface (`/interface bonding add`) — " +
      "supports 802.3ad (LACP), active-backup, balance-rr, balance-xor, broadcast, balance-tlb, and balance-alb.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      arp_timeout: z.string().trim().min(1).optional(),
      arp: Arp.optional(),

      ...lacpOptions,
      lacp_mode: z.enum(["passive", "active"]).optional(),
      lacp_system_id: z.mac().optional(),
      lacp_system_priority: z.number().int().min(0).max(65535).optional(),
      min_links: z.number().int().min(0).max(255).optional(),
      mlag_id: z.number().int().min(0).max(65535).optional(),
      up_delay: z.string().trim().min(1).optional(),
      down_delay: z.string().trim().min(1).optional(),
      arp_interval: z.string().trim().min(1).optional(),
      forced_mac_address: z.mac().optional(),

      name: interfaceName("Bonding interface name, e.g. 'bond-uplink'"),
      slaves: z.string().describe("Comma-separated member interfaces, e.g. 'sfp1,sfp2'"),
      mode: BondingMode.optional().describe(
        "Defaults to 802.3ad for new bonds. Copies inherit the source mode.",
      ),
      transmit_hash_policy: z
        .enum(["layer-2", "layer-2-and-3", "layer-3-and-4", "encap-2-and-3", "encap-3-and-4"])
        .optional()
        .describe("Transmit hash policy for 802.3ad / balance-xor"),
      lacp_rate: z.enum(["1sec", "30secs"]).optional().describe("LACPDU rate for 802.3ad"),
      link_monitoring: LinkMonitoring.optional().describe("Link monitoring method: mii, arp, none"),
      mii_interval: z.string().optional().describe("MII polling interval, e.g. '100ms'"),
      arp_ip_targets: z.string().optional().describe("Comma-separated ARP monitor target IPs"),
      primary: z.string().optional().describe("Primary slave interface for active-backup mode"),
      mtu: mtuBytes().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const mode = a.mode ?? (a.copy_from ? undefined : "802.3ad");
      if (
        mode !== "802.3ad" &&
        (a.esi || a.lacp_strict !== undefined || a.lacp_user_key !== undefined)
      ) {
        const match = new Cmd("/interface bonding print count-only where")
          .opt(".id", a.copy_from)
          .raw("and mode=802.3ad");
        if (
          mode !== undefined ||
          !a.copy_from ||
          (await executeMikrotikCommand(match.build(), ctx)).trim() !== "1"
        )
          return "Error: ESI, lacp_strict and lacp_user_key require 802.3ad.";
      }
      ctx.info(
        `Creating bonding interface: name=${a.name}, slaves=${a.slaves}, mode=${mode ?? "inherited"}`,
      );
      const cmd = new Cmd("/interface bonding add")
        .set("name", a.name)
        .set("slaves", a.slaves)
        .opt("mode", mode)
        .opt("transmit-hash-policy", a.transmit_hash_policy)
        .opt("arp-timeout", a.arp_timeout)
        .opt("arp", a.arp)
        .opt("lacp-user-key", a.lacp_user_key)
        .opt("lacp-rate", a.lacp_rate)
        .opt("link-monitoring", a.link_monitoring)
        .opt("mii-interval", a.mii_interval)
        .opt("arp-ip-targets", a.arp_ip_targets)
        .opt("primary", a.primary)
        .opt("lacp-mode", a.lacp_mode)
        .opt("esi", a.esi)
        .bool("lacp-strict", a.lacp_strict)
        .opt("lacp-system-id", a.lacp_system_id)
        .opt("lacp-system-priority", a.lacp_system_priority)
        .opt("min-links", a.min_links)
        .opt("mlag-id", a.mlag_id)
        .opt("up-delay", a.up_delay)
        .opt("down-delay", a.down_delay)
        .opt("arp-interval", a.arp_interval)
        .opt("forced-mac-address", a.forced_mac_address)
        .opt("mtu", a.mtu)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      if (a.copy_from) return addVerifiedRow("/interface bonding", cmd, ctx, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to create bonding interface: ${result}`;
      const details = await executeMikrotikCommand(
        `/interface bonding print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `Bonding interface created successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "list_bonding_interfaces",
    title: "List Bonding Interfaces",
    annotations: READ,
    description:
      "Lists all bonding / LAG interfaces (`/interface bonding print detail`). Optional `name_filter`.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing bonding interfaces");
      const filters = a.name_filter ? [`name~${quoted(a.name_filter)}`] : [];
      const result = await executeMikrotikCommand(
        `/interface bonding print detail${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result) ? "No bonding interfaces found." : `BONDING INTERFACES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "monitor_bonding_interface",
    title: "Monitor Bonding Interface Status",
    annotations: READ,
    description:
      "Reads live bonding link status (`/interface bonding monitor ... once`) — active/inactive slaves, " +
      "LACP state, and partner info.",
    inputSchema: {
      name: z.string().describe("Bonding interface name"),
    },
    async handler(a, ctx) {
      ctx.info(`Monitoring bonding interface: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/interface bonding monitor [find name=${quoted(a.name)}] once`,
        ctx,
      );
      return isEmpty(result)
        ? `Bonding interface '${a.name}' not found.`
        : `BONDING STATUS (${a.name}):\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_bonding_interface",
    title: "Update Bonding Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing bonding interface (`/interface bonding set [find name=...]`). Supports `unset`.",
    inputSchema: {
      arp_timeout: z.string().trim().min(1).optional(),
      arp: Arp.optional(),

      ...lacpOptions,
      lacp_mode: z.enum(["passive", "active"]).optional(),
      lacp_system_id: z.mac().optional(),
      lacp_system_priority: z.number().int().min(0).max(65535).optional(),
      min_links: z.number().int().min(0).max(255).optional(),
      mlag_id: z.number().int().min(0).max(65535).optional(),
      up_delay: z.string().trim().min(1).optional(),
      down_delay: z.string().trim().min(1).optional(),
      arp_interval: z.string().trim().min(1).optional(),
      forced_mac_address: z.mac().optional(),

      name: z.string().describe("Current bonding interface name"),
      new_name: interfaceName("Optional new name").optional(),
      slaves: z.string().optional(),
      mode: BondingMode.optional(),
      transmit_hash_policy: z
        .enum(["layer-2", "layer-2-and-3", "layer-3-and-4", "encap-2-and-3", "encap-3-and-4"])
        .optional(),
      lacp_rate: z.enum(["1sec", "30secs"]).optional(),
      link_monitoring: LinkMonitoring.optional(),
      mii_interval: z.string().optional(),
      arp_ip_targets: z.string().optional(),
      primary: z.string().optional(),
      mtu: mtuBytes().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      if (
        a.mode &&
        a.mode !== "802.3ad" &&
        (a.esi || a.lacp_strict !== undefined || a.lacp_user_key !== undefined)
      )
        return "Error: ESI, lacp_strict and lacp_user_key require 802.3ad.";
      ctx.info(`Updating bonding interface: name=${a.name}`);
      const base = `/interface bonding set [find name=${quoted(a.name)}]`;
      const cmd = new Cmd(base)
        .opt("name", a.new_name)
        .opt("slaves", a.slaves)
        .opt("mode", a.mode)
        .opt("transmit-hash-policy", a.transmit_hash_policy)
        .opt("arp-timeout", a.arp_timeout)
        .opt("arp", a.arp)
        .opt("lacp-user-key", a.lacp_user_key)
        .opt("lacp-rate", a.lacp_rate)
        .opt("link-monitoring", a.link_monitoring)
        .opt("mii-interval", a.mii_interval)
        .opt("arp-ip-targets", a.arp_ip_targets)
        .opt("primary", a.primary)
        .opt("lacp-mode", a.lacp_mode)
        .opt("esi", a.esi)
        .bool("lacp-strict", a.lacp_strict)
        .opt("lacp-system-id", a.lacp_system_id)
        .opt("lacp-system-priority", a.lacp_system_priority)
        .opt("min-links", a.min_links)
        .opt("mlag-id", a.mlag_id)
        .opt("up-delay", a.up_delay)
        .opt("down-delay", a.down_delay)
        .opt("arp-interval", a.arp_interval)
        .opt("forced-mac-address", a.forced_mac_address)
        .opt("mtu", a.mtu)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .unset(a.unset)
        .build();
      if (cmd === base) return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update bonding interface: ${result}`;
      const details = await executeMikrotikCommand(
        `/interface bonding print detail where name=${quoted(a.new_name ?? a.name)}`,
        ctx,
      );
      return isEmpty(details)
        ? `Bonding interface '${a.name}' not found.`
        : `Bonding interface updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_bonding_interface",
    title: "Remove Bonding Interface",
    annotations: DESTRUCTIVE,
    description: "Permanently deletes a bonding interface (`/interface bonding remove`).",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing bonding interface: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface bonding print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `Bonding interface '${a.name}' not found.`;
      const result = await executeMikrotikCommand(
        `/interface bonding remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove bonding interface: ${result}`;
      return `Bonding interface '${a.name}' removed successfully.`;
    },
  }),
];
