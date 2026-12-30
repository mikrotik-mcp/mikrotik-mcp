import { z } from "zod";
import { vlanId } from "../core/schema";
import { containerColumns } from "./_container-safety";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { Cmd, hasConsoleError, isEmpty, whereClause, quoted, quoteValue } from "../core/routeros";
import { nativePrintModes, routePrintModes, bridgePortPrintModes } from "../core/routeros-menus";
import { redactSecrets } from "../utils";
import { redactContainerText } from "../utils/container-redaction";

const inventoryLabels = {
  "/interface": "interfaces",
  "/interface bridge": "bridges",
  "/interface bridge port": "bridge ports",
  "/interface bridge vlan": "bridge VLANs",
  "/interface bridge host": "bridge hosts",
  "/interface bridge mdb": "bridge multicast database",
  "/interface vlan": "VLAN interfaces",
  "/ip address": "IP addresses",
  "/ipv6 address": "IPv6 addresses",
  "/ip route": "routes",
  "/ipv6 route": "IPv6 routes",
} as const;

export const bridgePrintInput = {
  print_mode: z
    .enum(nativePrintModes)
    .optional()
    .describe("Native layout. Terse is limited to 100 rows and 16 KiB."),
  show_ids: z
    .boolean()
    .optional()
    .describe("Include RouterOS IDs except in value-list, which omits them."),
  disabled_only: z.boolean().optional(),
};

export const bridgeMemberInput = {
  ...bridgePrintInput,
  bridge_filter: z.string().optional().describe("Exact bridge name"),
  dynamic_only: z.boolean().optional(),
};

export const bridgeForwardingInput = {
  ...bridgeMemberInput,
  vid_filter: vlanId("Exact VLAN ID in the forwarding table").optional(),
  interface_filter: z.string().min(1).optional().describe("Exact interface property"),
  on_interface_filter: z.string().min(1).optional().describe("Exact on-interface property"),
};

/** Match the configured and learned ports separately so a lookup cannot widen its scope. */
export function bridgeMemberFilters(
  a: Omit<z.infer<z.ZodObject<typeof bridgeForwardingInput>>, "print_mode">,
) {
  const filters: string[] = [];
  if (a.bridge_filter) filters.push(`bridge=${quoted(a.bridge_filter)}`);
  if (a.interface_filter) filters.push(`interface=${quoted(a.interface_filter)}`);
  if (a.on_interface_filter) filters.push(`on-interface=${quoted(a.on_interface_filter)}`);
  if (a.vid_filter !== undefined) filters.push(`vid=${quoteValue(a.vid_filter)}`);
  if (a.dynamic_only) filters.push("dynamic=yes");
  if (a.disabled_only) filters.push("disabled=yes");
  return filters;
}

export const addressPrintInput = {
  print_mode: z
    .enum(nativePrintModes)
    .optional()
    .describe("Native layout. Terse is limited to 100 rows and 16 KiB."),
  show_ids: z
    .boolean()
    .optional()
    .describe("Include RouterOS IDs. Defaults to true except in value-list, which omits IDs."),
  exact_address: z
    .string()
    .min(1)
    .optional()
    .describe("Exact address and prefix. Omit address_filter."),
};

export const routePrintInput = {
  print_mode: z
    .enum(routePrintModes)
    .optional()
    .describe(
      "Native layout. Omit detail and terse flags. Terse is limited to 100 rows and 16 KiB.",
    ),
  exact_dst: z.string().min(1).optional().describe("Exact destination prefix. Omit dst_filter."),
  exact_gateway: z
    .string()
    .min(1)
    .optional()
    .describe("Exact next hop or interface. Omit gateway_filter."),
  distance_filter: z
    .number()
    .int()
    .min(0)
    .max(255)
    .optional()
    .describe("Exact route distance, including 0 for connected routes."),
};

/** Preserve address IDs by default and keep bounded terse output on the console path. */
export async function printInventory(
  menu: keyof typeof inventoryLabels,
  filters: string[],
  options: {
    print_mode?: (typeof bridgePortPrintModes)[number];
    show_ids?: boolean;
    detail?: boolean;
    terse?: boolean;
  },
  ctx: ToolContext,
) {
  if (options.print_mode && (options.terse || options.detail))
    return "Error: Choose print_mode or the legacy detail and terse flags.";
  const mdb = menu === "/interface bridge mdb";
  const layout =
    options.print_mode ?? (options.terse ? "terse" : options.detail || mdb ? "detail" : undefined);
  const ids = options.show_ids ?? (menu.endsWith(" address") && layout !== "value-list");
  if (layout === "value-list" && ids)
    return "Error: RouterOS omits IDs in value-list. Choose brief, detail or terse with show_ids.";
  const where = whereClause(filters);
  if (layout === "terse") return tersePrint(menu, where, ctx, ids);
  const cmd = new Cmd(`${menu} print`)
    .raw(layout)
    .raw(ids ? "show-ids" : undefined)
    .raw(where.trim());
  const output = await executeMikrotikCommand(cmd.build(), ctx);
  const label = inventoryLabels[menu];
  if (hasConsoleError(output)) return `Error: Failed to list ${label}.`;
  if (mdb && isEmpty(output)) return "No bridge multicast database entries found.";
  return isEmpty(output)
    ? `No ${label} found matching the criteria.`
    : `${label.toUpperCase()}:\n\n${redactSecrets(output)}`;
}

export const terse = z
  .boolean()
  .optional()
  .describe("Return redacted native terse layout for the first 100 matches, capped at 16 KiB.");
export async function tersePrint(
  menu: keyof typeof inventoryLabels | "/container" | "/system health",
  where: string,
  ctx: ToolContext,
  showIds = false,
) {
  // Use the console so REST cannot normalize field names or quoting.
  const columns = menu === "/container" ? ` proplist=${containerColumns(ctx)}` : "";
  const cmd = `:do { :local ids [${menu} find${where}]; :if ([:len $ids]>0) do={ ${menu} print terse without-paging${showIds ? " show-ids" : ""} from=[:pick $ids 0 100]${columns} }; :if ([:len $ids]>100) do={:put "# more rows omitted"} }`;
  const raw = await executeMikrotikCommand(cmd, ctx, { maxMs: 10000 });
  if (hasConsoleError(raw)) return "Error: Terse inventory read failed.";
  const clean = redactSecrets(menu === "/container" ? redactContainerText(raw) : raw);
  const bytes = Buffer.from(clean);
  return bytes.length > 16384
    ? `${bytes.subarray(0, 16340).toString()}\n# truncated`
    : clean || "No matching items.";
}
