/** ZeroTier SD-WAN — `/zerotier` & `/zerotier interface` & `/zerotier controller`. */
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted, whereClause } from "../core/routeros";
import { interfaceName, portNumber, routeDistance, unsetProperties } from "../core/schema";

export const zerotierTools: ToolModule = [
  defineTool({
    name: "list_zerotier",
    title: "List ZeroTier Instances, Interfaces & Peers",
    annotations: READ,
    description:
      "Inspects ZeroTier SD-WAN configuration and runtime state on RouterOS v7 " +
      "(`/zerotier print detail`, `/zerotier interface print detail`, and optionally `/zerotier peer print`). " +
      "Requires the `zerotier` extra package (ARM/ARM64).",
    inputSchema: {
      include_peers: z.boolean().default(true),
    },
    async handler(a, ctx) {
      ctx.info("Listing ZeroTier status");
      const instances = await executeMikrotikCommand("/zerotier print detail", ctx);
      const ifaces = await executeMikrotikCommand("/zerotier interface print detail", ctx);
      const parts = [
        `ZEROTIER INSTANCES:\n\n${isEmpty(instances) ? "(none)" : instances}`,
        `ZEROTIER INTERFACES:\n\n${isEmpty(ifaces) ? "(none)" : ifaces}`,
      ];
      if (a.include_peers) {
        const peers = await executeMikrotikCommand("/zerotier peer print", ctx);
        parts.push(`ZEROTIER PEERS:\n\n${isEmpty(peers) ? "(none)" : peers}`);
      }
      return parts.join("\n\n");
    },
  }),

  defineTool({
    name: "update_zerotier_instance",
    title: "Update ZeroTier Instance",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Enables/disables or tunes a ZeroTier instance (`/zerotier set [find name=...]`) — e.g. " +
      "enable `zt1`, set `port`, `identity`, `route_distance`, or `interfaces`. Supports `unset`.",
    inputSchema: {
      name: z.string().default("zt1").describe("ZeroTier instance name (default: 'zt1')"),
      port: portNumber().optional().describe("UDP port (default 9993)"),
      interfaces: z.string().optional().describe("Interface list or 'all'"),
      route_distance: routeDistance().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      ctx.info(`Updating ZeroTier instance: name=${a.name}`);
      const base = `/zerotier set [find name=${quoted(a.name)}]`;
      const cmd = new Cmd(base)
        .opt("port", a.port)
        .opt("interfaces", a.interfaces)
        .opt("route-distance", a.route_distance)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .unset(a.unset)
        .build();
      if (cmd === base) return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update ZeroTier instance: ${result}`;
      const details = await executeMikrotikCommand(
        `/zerotier print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `ZeroTier instance updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "add_zerotier_interface",
    title: "Add ZeroTier Network Interface",
    annotations: WRITE,
    description:
      "Joins a ZeroTier 16-hex-digit network (`/zerotier interface add`) on an existing ZeroTier instance.",
    inputSchema: {
      name: interfaceName("Interface name, e.g. 'zerotier1'"),
      instance: z.string().default("zt1").describe("ZeroTier instance name"),
      network: z.string().describe("16-character hex ZeroTier network ID"),
      allow_default: z.boolean().optional().describe("Accept default route from ZeroTier"),
      allow_global: z.boolean().optional().describe("Accept global IP routes"),
      allow_managed: z.boolean().default(true).describe("Accept managed IPs and routes"),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Adding ZeroTier interface: name=${a.name}, network=${a.network}`);
      const cmd = new Cmd("/zerotier interface add")
        .set("name", a.name)
        .set("instance", a.instance)
        .set("network", a.network)
        .bool("allow-default", a.allow_default)
        .bool("allow-global", a.allow_global)
        .bool("allow-managed", a.allow_managed)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to add ZeroTier interface: ${result}`;
      const details = await executeMikrotikCommand(
        `/zerotier interface print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `ZeroTier interface added successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "update_zerotier_interface",
    title: "Update ZeroTier Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Updates a ZeroTier network interface (`/zerotier interface set [find name=...]`). Supports `unset`.",
    inputSchema: {
      name: z.string(),
      new_name: interfaceName("Optional new name").optional(),
      allow_default: z.boolean().optional(),
      allow_global: z.boolean().optional(),
      allow_managed: z.boolean().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      ctx.info(`Updating ZeroTier interface: name=${a.name}`);
      const base = `/zerotier interface set [find name=${quoted(a.name)}]`;
      const cmd = new Cmd(base)
        .opt("name", a.new_name)
        .bool("allow-default", a.allow_default)
        .bool("allow-global", a.allow_global)
        .bool("allow-managed", a.allow_managed)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .unset(a.unset)
        .build();
      if (cmd === base) return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update ZeroTier interface: ${result}`;
      const details = await executeMikrotikCommand(
        `/zerotier interface print detail where name=${quoted(a.new_name ?? a.name)}`,
        ctx,
      );
      return isEmpty(details)
        ? `ZeroTier interface '${a.name}' not found.`
        : `ZeroTier interface updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_zerotier_interface",
    title: "Remove ZeroTier Interface",
    annotations: DESTRUCTIVE,
    description: "Leaves and deletes a ZeroTier network interface (`/zerotier interface remove`).",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing ZeroTier interface: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/zerotier interface print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `ZeroTier interface '${a.name}' not found.`;
      const result = await executeMikrotikCommand(
        `/zerotier interface remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove ZeroTier interface: ${result}`;
      return `ZeroTier interface '${a.name}' removed successfully.`;
    },
  }),

  defineTool({
    name: "list_zerotier_controller",
    title: "List ZeroTier Self-Hosted Controller & Members",
    annotations: READ,
    description:
      "Lists self-hosted ZeroTier controller networks and authorized members " +
      "(`/zerotier controller print detail` and `/zerotier controller member print detail`).",
    inputSchema: {
      network_filter: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Listing ZeroTier controller");
      const filters = a.network_filter ? [`network=${quoted(a.network_filter)}`] : [];
      const ctrl = await executeMikrotikCommand("/zerotier controller print detail", ctx);
      const members = await executeMikrotikCommand(
        `/zerotier controller member print detail${whereClause(filters)}`,
        ctx,
      );
      return `ZEROTIER CONTROLLER:\n\n${isEmpty(ctrl) ? "(none)" : ctrl}\n\nMEMBERS:\n\n${isEmpty(members) ? "(none)" : members}`;
    },
  }),
];
