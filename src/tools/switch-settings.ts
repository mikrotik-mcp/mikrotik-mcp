/** Switch chip settings — `/interface ethernet switch`. */
import { crsChipControls, switchMirrorPorts } from "../core/schema";
import {
  applySwitchUpdate,
  getSwitchDetail,
  switchRouting,
  confirmMirroring,
} from "./_switch-update";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, READ, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { whereClause, looksLikeError, isEmpty, Cmd, quoted } from "../core/routeros";

export const switchSettingsTools: ToolModule = [
  defineTool({
    name: "list_switches",
    title: "List Hardware Switch Chips",
    annotations: READ,
    description:
      "Lists hardware switch chips (`/interface ethernet switch`). " +
      "Use to discover switch chip names and types present on the device before targeting a chip with get_switch or update_switch. " +
      "Accepts optional `name_filter` and `type_filter` for partial-match filtering. " +
      "Returns chip name, type, and mirror/flow-control configuration for each matching entry; returns an empty message if none match.",
    inputSchema: {
      show_ids: z.boolean().optional().describe("Include stable RouterOS row IDs"),
      name_filter: z.string().optional().describe("Partial switch-name match"),
      type_filter: z.string().optional().describe("Partial switch-type match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing switches");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.type_filter) filters.push(`type~${quoted(a.type_filter)}`);

      const result = await executeMikrotikCommand(
        `/interface ethernet switch print${a.show_ids ? " show-ids" : ""}${whereClause(filters)}`,
        ctx,
      );
      if (looksLikeError(result)) return "Error: RouterOS rejected the switch query.";
      return isEmpty(result)
        ? "No switches found matching the criteria."
        : `SWITCHES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_switch",
    title: "Get Hardware Switch Chip Details",
    annotations: READ,
    description:
      "Fetches full detail for a single hardware switch chip (`/interface ethernet switch print detail`). " +
      "Check cpu-flow-control, mirror-source, mirror-target and mirror-egress-target here. Inspect mirror-ingress and mirror-egress with get_switch_port. " +
      "Use an exact chip name or a stable RouterOS `.id` from list_switches. " +
      "Returns detailed settings when the selector matches exactly one chip.",
    inputSchema: {
      switch_id: z.string().describe("Switch name (e.g. 'switch1') or RouterOS '.id'"),
    },
    async handler(a, ctx) {
      ctx.info(`Getting switch details: switch_id=${a.switch_id}`);
      return getSwitchDetail(ctx, "/interface ethernet switch", a.switch_id);
    },
  }),

  defineTool({
    name: "update_switch",
    title: "Update Hardware Switch Chip Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies settings on a hardware switch chip (`/interface ethernet switch set`) — " +
      "use to configure port mirroring (SPAN), CPU flow control or Prestera hardware routing. QoS offloading is always enabled on current supported chips. " +
      "`switch_id` accepts the chip name (e.g. 'switch1') or the RouterOS `.id` returned by list_switches.\n\n" +
      "cpu_flow_control: pauses CPU-bound traffic when the CPU port is congested.\n" +
      "mirror_source / mirror_target: span a port's traffic to a monitor port or 'cpu' (chip-dependent availability).\n" +
      "For per-port direction flags use update_switch_port. Clear a chip source or destination with 'none'. Review the target and confirm_mirroring before assigning a port.\n\n" +
      "Review VLAN and isolation changes over an independent management link. Chip-specific settings are read before and after the write.",
    inputSchema: {
      ...switchRouting,
      ...crsChipControls,
      ...switchMirrorPorts,
      confirm_mirroring: confirmMirroring,
      unset: z.array(z.enum(["cpu-flow-control", "cpu_flow_control"])).optional(),
      switch_id: z.string().describe("Switch name (e.g. 'switch1') or RouterOS '.id'"),
      name: z.string().optional().describe("Rename the switch"),
      cpu_flow_control: z.boolean().optional(),
      mirror_egress: z
        .string()
        .optional()
        .describe(
          "Rejected legacy argument. Use update_switch_port with port_id and a boolean mirror_egress.",
        ),
      switch_all_ports: z
        .boolean()
        .optional()
        .describe("Switch all ports together (RB450G/RB435G/RB850Gx2 only)"),
    },
    async handler(a, ctx) {
      if (a.mirror_egress !== undefined)
        return "Error: Use update_switch_port with port_id and boolean mirror_egress. Select the destination separately with mirror_egress_target on supported chips.";
      ctx.info(`Updating switch: switch_id=${a.switch_id}`);
      const path = "/interface ethernet switch";
      const base = `${path} set`;
      const cmd = new Cmd(base)
        .opt("name", a.name)
        .bool("cpu-flow-control", a.cpu_flow_control)
        .bool("switch-all-ports", a.switch_all_ports);

      const requested = { "l3-hw-offloading": a.l3_hw_offloading };
      return applySwitchUpdate(ctx, path, a.switch_id, cmd, requested, a);
    },
  }),
];
