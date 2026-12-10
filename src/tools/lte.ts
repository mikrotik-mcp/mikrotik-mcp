/** Cellular LTE / 5G — `/interface lte` & `/interface lte apn`. */
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted, whereClause } from "../core/routeros";
import { mtuBytes, routeDistance, unsetProperties } from "../core/schema";

export const lteTools: ToolModule = [
  defineTool({
    name: "list_lte_interfaces",
    title: "List LTE / 5G Interfaces",
    annotations: READ,
    description:
      "Lists cellular LTE/5G modem interfaces (`/interface lte print detail`) — APN profile, " +
      "network-mode, band, SIM slot, and running state.",
    inputSchema: {
      name_filter: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Listing LTE interfaces");
      const filters = a.name_filter ? [`name~${quoted(a.name_filter)}`] : [];
      const result = await executeMikrotikCommand(
        `/interface lte print detail${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result) ? "No LTE interfaces found." : `LTE INTERFACES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "monitor_lte_interface",
    title: "Monitor LTE / 5G Signal & Modem Info",
    annotations: READ,
    description:
      "Reads live cellular metrics (`/interface lte monitor ... once`) — RSRP, RSRQ, SINR, RSSI, " +
      "CQI, primary/CA bands, cell-id, operator PLMN, IMEI, IMSI, and registration status.",
    inputSchema: {
      name: z.string().default("lte1").describe("LTE interface name, e.g. 'lte1'"),
    },
    async handler(a, ctx) {
      ctx.info(`Monitoring LTE interface: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/interface lte monitor [find name=${quoted(a.name)}] once`,
        ctx,
      );
      return isEmpty(result)
        ? `LTE interface '${a.name}' not found.`
        : `LTE MONITOR (${a.name}):\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_lte_interface",
    title: "Update LTE / 5G Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Updates an LTE/5G interface (`/interface lte set [find name=...]`) — APN profile, network-mode " +
      "(3g/lte/5g), band lock, PIN, allow-roaming, MTU, or disabled state. Supports `unset`.",
    inputSchema: {
      name: z.string(),
      apn_profiles: z.string().optional().describe("APN profile name"),
      network_mode: z.string().optional().describe("Comma-separated modes: gsm,3g,lte,5g"),
      band: z.string().optional().describe("Comma-separated LTE bands to lock, e.g. '3,7,20'"),
      pin: z.string().optional(),
      allow_roaming: z.boolean().optional(),
      mtu: mtuBytes().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      ctx.info(`Updating LTE interface: name=${a.name}`);
      const base = `/interface lte set [find name=${quoted(a.name)}]`;
      const cmd = new Cmd(base)
        .opt("apn-profiles", a.apn_profiles)
        .opt("network-mode", a.network_mode)
        .opt("band", a.band)
        .opt("pin", a.pin)
        .bool("allow-roaming", a.allow_roaming)
        .opt("mtu", a.mtu)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .unset(a.unset)
        .build();
      if (cmd === base) return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update LTE interface: ${result}`;
      const details = await executeMikrotikCommand(
        `/interface lte print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `LTE interface updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "list_lte_apn_profiles",
    title: "List LTE APN Profiles",
    annotations: READ,
    description: "Lists cellular APN profiles (`/interface lte apn print detail`).",
    async handler(_a, ctx) {
      ctx.info("Listing LTE APN profiles");
      const result = await executeMikrotikCommand("/interface lte apn print detail", ctx);
      return isEmpty(result) ? "No LTE APN profiles found." : `LTE APN PROFILES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "create_lte_apn_profile",
    title: "Create LTE APN Profile",
    annotations: WRITE,
    description:
      "Creates an LTE APN profile (`/interface lte apn add`) with APN name, authentication, " +
      "IP type (ipv4/ipv6/ipv4-ipv6), default route, and passthrough options.",
    inputSchema: {
      name: z.string().describe("Profile name"),
      apn: z.string().describe("Carrier APN string, e.g. 'internet'"),
      authentication: z.enum(["none", "pap", "chap"]).optional(),
      user: z.string().optional(),
      password: z.string().optional(),
      ip_type: z.enum(["auto", "ipv4", "ipv6", "ipv4-ipv6"]).optional(),
      add_default_route: z.boolean().default(true),
      default_route_distance: routeDistance().optional(),
      use_peer_dns: z.boolean().default(true),
      passthrough_interface: z.string().optional(),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Creating LTE APN profile: name=${a.name}, apn=${a.apn}`);
      const cmd = new Cmd("/interface lte apn add")
        .set("name", a.name)
        .set("apn", a.apn)
        .opt("authentication", a.authentication)
        .opt("user", a.user)
        .opt("password", a.password)
        .opt("ip-type", a.ip_type)
        .bool("add-default-route", a.add_default_route)
        .opt("default-route-distance", a.default_route_distance)
        .bool("use-peer-dns", a.use_peer_dns)
        .opt("passthrough-interface", a.passthrough_interface)
        .opt("comment", a.comment)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to create LTE APN profile: ${result}`;
      const details = await executeMikrotikCommand(
        `/interface lte apn print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `LTE APN profile created successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_lte_apn_profile",
    title: "Remove LTE APN Profile",
    annotations: DESTRUCTIVE,
    description: "Deletes an LTE APN profile (`/interface lte apn remove [find name=...]`).",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing LTE APN profile: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface lte apn print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `LTE APN profile '${a.name}' not found.`;
      const result = await executeMikrotikCommand(
        `/interface lte apn remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove LTE APN profile: ${result}`;
      return `LTE APN profile '${a.name}' removed successfully.`;
    },
  }),
];
