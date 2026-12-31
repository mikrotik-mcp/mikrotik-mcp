/** Switch chip ports — `/interface ethernet switch port`. */
import { crsPortControls } from "../core/schema";
import { applySwitchUpdate, switchRouting } from "./_switch-update";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, READ, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { whereClause, looksLikeError, isEmpty, Cmd, quoted } from "../core/routeros";

const VlanMode = z.enum(["disabled", "fallback", "check", "secure"]);
const VlanHeader = z.enum(["leave-as-is", "always-strip", "add-if-missing"]);

export const switchPortTools: ToolModule = [
  defineTool({
    name: "list_switch_ports",
    title: "List Switch Chip Ports",
    annotations: READ,
    description:
      "List all switch chip ports (`/interface ethernet switch port print`) — the hardware-level " +
      "per-port VLAN configuration entries on RouterOS switch chips. " +
      "Use this to discover port names and their current vlan-mode, vlan-header, and " +
      "default-vlan-id (PVID) settings before updating them. " +
      "For a single port's full detail use get_switch_port; to change settings use update_switch_port. " +
      "Optional filters narrow results by partial port name or owning switch (e.g. 'switch1'). " +
      "Returns all matching port rows including VLAN mode, tag-header treatment, and PVID.",
    inputSchema: {
      show_ids: z.boolean().optional().describe("Include stable RouterOS row IDs"),
      name_filter: z.string().optional().describe("Partial port-name match"),
      switch_filter: z.string().optional().describe("Filter by owning switch, e.g. 'switch1'"),
    },
    async handler(a, ctx) {
      ctx.info("Listing switch ports");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.switch_filter) filters.push(`switch=${quoted(a.switch_filter)}`);

      const result = await executeMikrotikCommand(
        `/interface ethernet switch port print${a.show_ids ? " show-ids" : ""}${whereClause(filters)}`,
        ctx,
      );
      if (looksLikeError(result)) return "Error: RouterOS rejected the switch query.";
      return isEmpty(result)
        ? "No switch ports found matching the criteria."
        : `SWITCH PORTS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_switch_port",
    title: "Get Switch Chip Port Details",
    annotations: READ,
    description:
      "Retrieve detailed settings for a single switch chip port (`/interface ethernet switch port print detail`) " +
      "by port name (e.g. 'ether1') or RouterOS '.id' from list_switch_ports. " +
      "Use this when you need the full attribute set of one port before updating it; " +
      "for all ports use list_switch_ports; to change settings use update_switch_port. " +
      "Returns a detailed view of vlan-mode, vlan-header, default-vlan-id, and force-vlan-id for the matched port.",
    inputSchema: {
      port_id: z.string().describe("Port name (e.g. 'ether1') or RouterOS '.id'"),
    },
    async handler(a, ctx) {
      ctx.info(`Getting switch port details: port_id=${a.port_id}`);
      let result = await executeMikrotikCommand(
        `/interface ethernet switch port print detail where .id=${quoted(a.port_id)}`,
        ctx,
      );
      if (isEmpty(result)) {
        result = await executeMikrotikCommand(
          `/interface ethernet switch port print detail where name=${quoted(a.port_id)}`,
          ctx,
        );
      }
      if (looksLikeError(result)) return "Error: RouterOS rejected the switch query.";
      return isEmpty(result)
        ? `Switch port '${a.port_id}' not found.`
        : `SWITCH PORT DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_switch_port",
    title: "Update Switch Chip Port VLAN Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Set VLAN settings, Prestera storm control or hardware routing on a switch port (`/interface ethernet switch port set`) — " +
      "controls how the port handles 802.1Q VLAN tags at the chip level (PVID, enforcement mode, tag treatment). " +
      "To inspect current settings first use get_switch_port or list_switch_ports. " +
      "port_id accepts a port name (e.g. 'ether1') or the '.id' returned by list_switch_ports. " +
      "Review VLAN and isolation changes over an independent management link. Port-specific CRS settings are read before and after the write.\n\n" +
      "Notes:\n" +
      "    vlan_mode: 'disabled' (ignore VLAN table), 'fallback', 'check', or\n" +
      "        'secure' (strict VLAN table enforcement).\n" +
      "    vlan_header: how the egress VLAN tag is handled — 'leave-as-is',\n" +
      "        'always-strip', or 'add-if-missing'.\n" +
      "    default_vlan_id: PVID for untagged ingress ('auto' or 0 to 4095).",
    inputSchema: {
      ...switchRouting,
      ...crsPortControls,
      storm_rate: z
        .int()
        .min(0)
        .max(100)
        .optional()
        .describe(
          "Prestera storm limit as a percentage of link speed. Some 10 Gbps ports enforce limits incorrectly at lower speeds.",
        ),
      limit_broadcasts: z.boolean().optional(),
      limit_unknown_unicasts: z.boolean().optional(),
      limit_unknown_multicasts: z
        .boolean()
        .optional()
        .describe(
          "On 98DX224S, 98DX226S, 98DX2528 and 98DX3236 this limits all multicast traffic.",
        ),
      unset: z
        .array(z.enum(["ingress-rate", "ingress_rate", "egress-rate", "egress_rate"]))
        .optional(),
      port_id: z.string().describe("Port name (e.g. 'ether1') or RouterOS '.id'"),
      ingress_rate: z.string().trim().min(1).optional(),
      egress_rate: z.string().trim().min(1).optional(),
      default_vlan_id: z
        .union([
          z.literal("auto"),
          z.number().int().min(0).max(4095),
          z
            .string()
            .regex(/^\d{1,4}$/)
            .refine((v) => Number(v) <= 4095),
        ])
        .optional()
        .describe("Switch PVID, auto or 0 to 4095"),
      vlan_mode: VlanMode.optional(),
      vlan_header: VlanHeader.optional(),
      force_vlan_id: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Updating switch port: port_id=${a.port_id}`);
      const path = "/interface ethernet switch port";
      const base = `${path} set`;
      const cmd = new Cmd(base)
        .opt("default-vlan-id", a.default_vlan_id)
        .opt("ingress-rate", a.ingress_rate)
        .opt("egress-rate", a.egress_rate)
        .opt("vlan-mode", a.vlan_mode)
        .opt("vlan-header", a.vlan_header)
        .bool("force-vlan-id", a.force_vlan_id);

      const requested = {
        "l3-hw-offloading": a.l3_hw_offloading,
        "storm-rate": a.storm_rate,
        "limit-broadcasts": a.limit_broadcasts,
        "limit-unknown-unicasts": a.limit_unknown_unicasts,
        "limit-unknown-multicasts": a.limit_unknown_multicasts,
      };
      return applySwitchUpdate(ctx, path, a.port_id, cmd, requested, a);
    },
  }),
];
