/** MACVLAN interfaces and Detect Internet — `/interface macvlan` & `/interface detect-internet`. */
import { listField, detectInterval, detectionMatches } from "./_interface-list";
import { linkMemberError } from "./_interface-refs";
import { Arp, bridgePortFields } from "./_interface-options";
import { cliOptions } from "./_cli-options";
import { z } from "zod";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted, whereClause } from "../core/routeros";
import { adapterMac, interfaceName, mtuBytes, unsetProperties } from "../core/schema";

const MacvlanMode = z.enum(["bridge", "private"]);

const macvlanOptions = cliOptions({
  ...bridgePortFields,
  arp: Arp,
});

export const macvlanTools: ToolModule = [
  // ── MACVLAN — `/interface macvlan` ───────────────────────────────────────
  defineTool({
    name: "create_macvlan_interface",
    title: "Create MACVLAN Interface",
    annotations: WRITE,
    description:
      "Creates a virtual MACVLAN interface (`/interface macvlan add`) on RouterOS v7 — gives " +
      "a parent Ethernet/bridge interface an additional independent MAC address (useful for " +
      "multi-WAN DHCP clients on a single physical port or container isolation).",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      ...macvlanOptions.schema,
      name: interfaceName("MACVLAN interface name, e.g. 'macvlan1'"),
      interface: z.string().describe("Parent physical or bridge interface"),
      mode: MacvlanMode.optional().describe(
        "New interfaces use private for isolation. RouterOS defaults to bridge. Copies inherit the source mode.",
      ),
      mac_address: adapterMac
        .optional()
        .describe("Explicit MAC address (auto-generated if omitted)"),
      mtu: mtuBytes().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const problem = await linkMemberError(ctx, "/interface/macvlan", a);
      if (problem) return problem;
      ctx.info(`Creating MACVLAN interface: name=${a.name}, parent=${a.interface}`);
      const builder = new Cmd("/interface macvlan add")
        .set("name", a.name)
        .set("interface", a.interface)
        .opt("mode", a.mode ?? (a.copy_from ? undefined : "private"))
        .opt("mac-address", a.mac_address)
        .opt("mtu", a.mtu)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      const cmd = macvlanOptions.append(builder, a);
      if (a.copy_from) return addVerifiedRow("/interface macvlan", cmd, ctx, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to create MACVLAN interface: ${result}`;
      const details = await executeMikrotikCommand(
        `/interface macvlan print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `MACVLAN interface created successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "list_macvlan_interfaces",
    title: "List MACVLAN Interfaces",
    annotations: READ,
    description: "Lists MACVLAN interfaces (`/interface macvlan print detail`).",
    inputSchema: {
      name_filter: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Listing MACVLAN interfaces");
      const filters = a.name_filter ? [`name~${quoted(a.name_filter)}`] : [];
      const result = await executeMikrotikCommand(
        `/interface macvlan print detail${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result) ? "No MACVLAN interfaces found." : `MACVLAN INTERFACES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_macvlan_interface",
    title: "Update MACVLAN Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Updates a MACVLAN interface (`/interface macvlan set [find name=...]`). Supports `unset`.",
    inputSchema: {
      ...macvlanOptions.schema,
      name: z.string(),
      new_name: interfaceName("Optional new name").optional(),
      interface: z.string().optional(),
      mode: MacvlanMode.optional(),
      mac_address: adapterMac.optional(),
      mtu: mtuBytes().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      const problem = await linkMemberError(ctx, "/interface/macvlan", a, a.unset);
      if (problem) return problem;
      ctx.info(`Updating MACVLAN interface: name=${a.name}`);
      const base = `/interface macvlan set [find name=${quoted(a.name)}]`;
      const builder = new Cmd(base)
        .opt("name", a.new_name)
        .opt("interface", a.interface)
        .opt("mode", a.mode)
        .opt("mac-address", a.mac_address)
        .opt("mtu", a.mtu)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .unset(a.unset);
      const cmd = macvlanOptions.append(builder, a).build();
      if (cmd === base) return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update MACVLAN interface: ${result}`;
      const details = await executeMikrotikCommand(
        `/interface macvlan print detail where name=${quoted(a.new_name ?? a.name)}`,
        ctx,
      );
      return isEmpty(details)
        ? `MACVLAN interface '${a.name}' not found.`
        : `MACVLAN interface updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_macvlan_interface",
    title: "Remove MACVLAN Interface",
    annotations: DESTRUCTIVE,
    description: "Deletes a MACVLAN interface (`/interface macvlan remove`).",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing MACVLAN interface: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface macvlan print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `MACVLAN interface '${a.name}' not found.`;
      const result = await executeMikrotikCommand(
        `/interface macvlan remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove MACVLAN interface: ${result}`;
      return `MACVLAN interface '${a.name}' removed successfully.`;
    },
  }),

  // ── Detect Internet — `/interface detect-internet` ───────────────────────
  defineTool({
    name: "get_detect_internet",
    title: "Get Detect-Internet Settings & State",
    annotations: READ,
    description:
      "Reads `/interface detect-internet print` configuration (detect/lan/wan/internet interface lists) " +
      "and live per-interface state (`/interface detect-internet state print`).",
    async handler(_a, ctx) {
      ctx.info("Getting /interface detect-internet settings and state");
      const settings = await executeMikrotikCommand("/interface detect-internet print", ctx);
      const state = await executeMikrotikCommand("/interface detect-internet state print", ctx);
      return `DETECT INTERNET SETTINGS:\n\n${isEmpty(settings) ? "(none)" : settings}\n\nDETECTED STATES:\n\n${isEmpty(state) ? "(none)" : state}`;
    },
  }),

  defineTool({
    name: "update_detect_internet",
    title: "Update Detect-Internet Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Configures `/interface detect-internet set` — set `detect_interface_list`, `lan_interface_list`, " +
      "`wan_interface_list`, or `internet_interface_list` by full name or ID (none disables). request_interval sets the cloud check interval.",
    inputSchema: {
      request_interval: detectInterval.optional(),
      detect_interface_list: z
        .string()
        .min(1)
        .optional()
        .describe("Interface list to probe, or 'none'"),
      lan_interface_list: z.string().min(1).optional(),
      wan_interface_list: z.string().min(1).optional(),
      internet_interface_list: z.string().min(1).optional(),
    },
    async handler(a, ctx) {
      ctx.info("Updating /interface detect-internet settings");
      const cmd = new Cmd("/interface detect-internet set");
      const read = "/interface detect-internet print";
      if (
        a.request_interval !== undefined &&
        !/^[ \t]*request-interval:/m.test(await executeMikrotikCommand(read, ctx))
      )
        return "Error: Cannot verify request-interval support on this router.";
      const expected: Record<string, string> = {};
      for (const field of [
        "request_interval",
        "detect_interface_list",
        "lan_interface_list",
        "wan_interface_list",
        "internet_interface_list",
      ] as const) {
        const value = a[field];
        if (value === undefined) continue;
        const key = field.replaceAll("_", "-");
        const name = await listField(ctx, cmd, key, value);
        if (!name)
          return "Error: Supply an exact interface list name or stable ID and a supported interval.";
        expected[key] = name;
      }
      if (!Object.keys(expected).length) return "No updates specified.";
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return "Error: RouterOS rejected the Detect Internet settings.";
      const details = await executeMikrotikCommand(read, ctx).catch(() => "");
      if (!detectionMatches(details, expected))
        return "Error: Detect Internet settings unconfirmed. Verify state before retrying.";
      return `Detect-internet settings updated successfully:\n\n${details}`;
    },
  }),
];
