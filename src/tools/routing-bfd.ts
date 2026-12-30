/** Bidirectional Forwarding Detection — `/routing bfd` (RouterOS v7). */
import { isRouterOS6 } from "../core/routeros-v6";
import { rowId } from "./_row-operation";
import { bfdAddresses, bfdInterval, unsetProperties } from "../core/schema";
import { z } from "zod";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  yesno,
  whereClause,
  looksLikeError,
  isEmpty,
  commandUnsupported,
  Cmd,
  quoteValue,
} from "../core/routeros";

const UNSUPPORTED =
  "BFD is not available on this device (requires RouterOS v7 with the routing package).";

export const routingBfdTools: ToolModule = [
  // ── Configuration ─────────────────────────────────────────────────────────
  defineTool({
    name: "list_bfd_configurations",
    title: "List BFD Configurations",
    annotations: READ,
    description:
      "Lists all BFD timer-profile entries (`/routing bfd configuration`) — each entry binds min-rx/min-tx " +
      "intervals and a detection multiplier to one or more interfaces in a VRF, controlling how fast BFD detects " +
      "a link failure so routing protocols (OSPF/BGP) can tear down sessions far faster than their own hold timers. " +
      "Requires RouterOS v7 with the routing package. To see live BFD neighbor state use `list_bfd_sessions`. " +
      "Returns all entries with stable .id values on RouterOS 7.",
    async handler(_a, ctx) {
      const legacy = await isRouterOS6(ctx);
      const menu = legacy ? "/routing bfd interface" : "/routing bfd configuration";
      ctx.info("Listing BFD configurations");
      const result = await executeMikrotikCommand(
        `${menu} print detail${legacy ? "" : " show-ids"}`,
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result) ? "No BFD configurations found." : `BFD CONFIGURATIONS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_bfd_configuration",
    title: "Add BFD Configuration",
    annotations: WRITE,
    description:
      "Creates a BFD timer-profile entry (`/routing bfd configuration add`) that binds sub-second " +
      "failure-detection parameters to interface, address or VRF matches. `interfaces` names the " +
      "interface or interface-list where BFD runs; `min_rx`/`min_tx` set the desired minimum receive/transmit " +
      'intervals (e.g. "200ms"); `multiplier` tells the neighbor how many missed packets declare this session down ' +
      "(detection time ≈ interval × multiplier). To view existing configurations use `list_bfd_configurations`; " +
      "to see live session state use `list_bfd_sessions`. Returns the new entry's `.id`.",
    inputSchema: {
      ...addSelectors,
      match_all: z
        .boolean()
        .optional()
        .describe(
          "Explicitly match all BFD sessions on RouterOS 7. Use without selectors or copy_from.",
        ),
      address_list: z.string().trim().min(1).optional(),
      addresses: bfdAddresses.optional(),
      keyring: z
        .string()
        .trim()
        .min(1)
        .describe("Keyring name on builds supporting BFD authentication (7.26 manual)")
        .optional(),

      interfaces: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe("Interface or interface-list name BFD runs on"),
      vrf: z.string().trim().min(1).optional().describe("Match only this VRF. Omit for all VRFs."),
      min_rx: bfdInterval.optional(),
      min_tx: bfdInterval.optional(),
      multiplier: z
        .number()
        .int()
        .min(1)
        .max(255)
        .optional()
        .describe("Detection multiplier, e.g. 5"),
      forbid_bfd: z.boolean().optional().describe("Forbid BFD on the matched interfaces"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const legacy = await isRouterOS6(ctx);
      if (legacy && (a.addresses || a.address_list || a.keyring))
        return "Error: BFD address selectors and keyrings require RouterOS 7.";
      const menu = legacy ? "/routing bfd interface" : "/routing bfd configuration";
      const scoped = a.interfaces || a.addresses || a.address_list || (!legacy && a.vrf);
      if (a.match_all && (legacy || a.copy_from || scoped))
        return "Error: match_all requires a new RouterOS 7 entry without selectors.";
      if (!a.copy_from && !scoped && !a.match_all)
        return "Error: Specify interfaces, addresses, address_list, vrf or match_all=true for BFD.";
      ctx.info("Adding BFD configuration");
      const cmd = new Cmd(`${menu} add`)
        .opt(legacy ? "interface" : "interfaces", a.interfaces)
        .opt("address-list", a.address_list)
        .opt("addresses", a.addresses)
        .opt("keyring", a.keyring)
        .opt("vrf", a.vrf)
        .opt("min-rx", a.min_rx)
        .opt("min-tx", a.min_tx)
        .opt("multiplier", a.multiplier)
        .bool("forbid-bfd", a.forbid_bfd)
        .opt("comment", a.comment)
        .bool("disabled", a.copy_from ? a.disabled : a.disabled || undefined);
      if (!legacy || a.place_before || a.copy_from) return addVerifiedRow(menu, cmd, ctx, a);

      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to add BFD configuration: ${result}`;
      const t = result.trim();
      return t ? `BFD configuration added (id ${t}).` : "BFD configuration added successfully.";
    },
  }),

  defineTool({
    name: "update_bfd_configuration",
    title: "Update BFD Configuration",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Updates an existing BFD timer-profile entry (`/routing bfd configuration set`) by its `.id` " +
      "(obtain from `list_bfd_configurations`). Adjusts `interfaces`, `vrf`, `min_rx`/`min_tx` intervals " +
      '(e.g. "200ms"), `multiplier`, `comment`, or `disabled` state. To toggle enabled state only use ' +
      "`set_bfd_configuration_enabled`. Returns the updated entry's full detail.",
    inputSchema: {
      address_list: z.string().trim().min(1).optional(),
      addresses: bfdAddresses.optional(),
      keyring: z
        .string()
        .trim()
        .min(1)
        .describe("Keyring name on builds supporting BFD authentication (7.26 manual)")
        .optional(),

      unset: unsetProperties,
      config_id: rowId,
      interfaces: z.string().trim().min(1).optional(),
      vrf: z.string().trim().min(1).optional(),
      min_rx: bfdInterval.optional(),
      min_tx: bfdInterval.optional(),
      multiplier: z.number().int().min(1).max(255).optional(),
      forbid_bfd: z.boolean().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const legacy = await isRouterOS6(ctx);
      if (legacy && (a.addresses || a.address_list || a.keyring))
        return "Error: BFD address selectors and keyrings require RouterOS 7.";
      const menu = legacy ? "/routing bfd interface" : "/routing bfd configuration";
      ctx.info(`Updating BFD configuration ${a.config_id}`);
      const base = `${menu} set ${quoteValue(a.config_id)}`;
      const cmd = new Cmd(base)
        .opt(legacy ? "interface" : "interfaces", a.interfaces)
        .opt("address-list", a.address_list)
        .opt("addresses", a.addresses)
        .opt("keyring", a.keyring)
        .opt("vrf", a.vrf)
        .opt("min-rx", a.min_rx)
        .opt("min-tx", a.min_tx)
        .opt("multiplier", a.multiplier)
        .bool("forbid-bfd", a.forbid_bfd);
      if (a.comment !== undefined) cmd.set("comment", a.comment);
      if (a.disabled !== undefined) cmd.bool("disabled", a.disabled);

      const built = cmd.unset(a.unset).build();
      if (built === base) return "No updates specified.";

      const result = await executeMikrotikCommand(built, ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to update BFD configuration: ${result}`;
      const details = await executeMikrotikCommand(
        `${menu} print detail where .id=${quoteValue(a.config_id)}`,
        ctx,
      );
      return `BFD configuration updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_bfd_configuration",
    title: "Remove BFD Configuration",
    annotations: DESTRUCTIVE,
    description:
      "Permanently removes a BFD timer-profile entry (`/routing bfd configuration remove`) by its `.id` " +
      "(obtain from `list_bfd_configurations`). Any BFD sessions driven by this configuration will stop. " +
      "To suspend BFD without deleting the configuration use `set_bfd_configuration_enabled`.",
    inputSchema: {
      config_id: rowId,
    },
    async handler(a, ctx) {
      const legacy = await isRouterOS6(ctx);
      const menu = legacy ? "/routing bfd interface" : "/routing bfd configuration";
      ctx.info(`Removing BFD configuration ${a.config_id}`);
      const result = await executeMikrotikCommand(`${menu} remove ${quoteValue(a.config_id)}`, ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to remove BFD configuration: ${result}`;
      return `BFD configuration '${a.config_id}' removed successfully.`;
    },
  }),

  defineTool({
    name: "set_bfd_configuration_enabled",
    title: "Enable or Disable BFD Configuration",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Enables or disables a BFD configuration entry (`/routing bfd configuration set ... disabled=yes/no`) " +
      "by its `.id` (obtain from `list_bfd_configurations`). Use this to suspend BFD on specific interfaces " +
      "without removing the configuration. To change timer parameters use `update_bfd_configuration`; " +
      "to delete the entry permanently use `remove_bfd_configuration`.",
    inputSchema: {
      config_id: rowId,
      enabled: z.boolean(),
    },
    async handler(a, ctx) {
      const legacy = await isRouterOS6(ctx);
      const menu = legacy ? "/routing bfd interface" : "/routing bfd configuration";
      ctx.info(`Setting BFD configuration ${a.config_id} enabled=${a.enabled}`);
      const result = await executeMikrotikCommand(
        `${menu} set ${quoteValue(a.config_id)} disabled=${yesno(!a.enabled)}`,
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to update BFD configuration: ${result}`;
      return `BFD configuration '${a.config_id}' ${a.enabled ? "enabled" : "disabled"}.`;
    },
  }),

  // ── Sessions (read-only) ──────────────────────────────────────────────────
  defineTool({
    name: "list_bfd_sessions",
    title: "List BFD Sessions",
    annotations: READ,
    description:
      "Lists live BFD neighbor sessions (`/routing bfd session print detail`) — shows each peer's state " +
      "(up/down), local/remote discriminators, and negotiated rx/tx intervals. Read-only runtime state; " +
      "use it to verify BFD is actually up before relying on fast failover for OSPF/BGP. Filter to only " +
      "up sessions with `up_only=true`. To manage the timer-profile entries that drive these sessions use " +
      "`list_bfd_configurations`.",
    inputSchema: {
      up_only: z.boolean().default(false).describe("Show only sessions currently up"),
    },
    async handler(a, ctx) {
      ctx.info("Listing BFD sessions");
      const filters: string[] = [];
      if (a.up_only) filters.push("status=up");
      const result = await executeMikrotikCommand(
        `${(await isRouterOS6(ctx)) ? "/routing bfd neighbor" : "/routing bfd session"} print detail${whereClause(filters)}`,
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result) ? "No BFD sessions found." : `BFD SESSIONS:\n\n${result}`;
    },
  }),
];
