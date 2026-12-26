import { z } from "zod";
import {
  inventoryFields,
  settingsFields,
  removableMenus,
  moveMenus,
  monitorMenus,
  stateMenus,
} from "../../core/routeros-menus";
import { rowAddFields, rowSetFields, globalSetFields } from "../../core/routeros-config-fields";
export const pathName = z
  .string()
  .max(170)
  .regex(/^\/[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*$/);
export const operation = z.object({
  path: pathName,
  package: z.string().min(1).max(64).optional(),
  arguments: z.array(z.string().max(100)).max(500).default([]),
  enums: z.record(z.string(), z.array(z.string().max(100)).max(128)).optional(),
});
export const contract = z.object({
  tool: z.string().regex(/^[a-z0-9_]+$/),
  path: pathName,
  fields: z.array(z.string().max(100)).max(500),
  test: z.string().max(160).optional(),
});
export type Operation = z.infer<typeof operation>;
// Exact read operations only. A matching menu does not imply support for arbitrary arguments.
const reads = new Map(
  Object.entries({
    "/interface": "list_interfaces",
    "/interface/bridge/port": "list_bridge_ports",
    "/interface/bridge/vlan": "list_bridge_vlans",
    "/ip/address": "list_ip_addresses",
    "/ipv6/address": "list_ipv6_addresses",
    "/ip/service": "list_ip_services",
    "/ip/dns/static": "list_dns_static",
    "/ip/dhcp-server/lease": "list_dhcp_leases",
    "/ip/route": "list_routes",
    "/routing/bgp/session": "list_bgp_sessions",
    "/routing/ospf/neighbor": "list_ospf_neighbors",
  }),
);
export function bindings(path: string, supplied: z.infer<typeof contract>[]) {
  const pos = path.lastIndexOf("/"),
    menu = path.slice(0, pos),
    op = path.slice(pos + 1);
  const result = supplied.filter((b) => b.path === path).map((b) => ({ ...b, source: "declared" }));
  const add = (tool: string, fields: string[] = []) =>
    result.push({ path, tool, fields, source: "generic" });
  if (op === "print") {
    const tool = reads.get(menu);
    if (tool) result.push({ path, tool, source: "dedicated", fields: [] });
    if (Object.hasOwn(inventoryFields, menu))
      add("read_routeros_table", ["count-only", "proplist"]);
    if (Object.hasOwn(settingsFields, menu)) add("read_routeros_settings");
  }
  const spec =
    op === "add"
      ? rowAddFields[menu]
      : op === "set"
        ? (rowSetFields[menu] ?? globalSetFields[menu])
        : undefined;
  if (spec)
    add(
      op === "add"
        ? "add_routeros_item"
        : rowSetFields[menu]
          ? "edit_routeros_item"
          : "configure_routeros_settings",
      [spec.values, spec.switches].filter(Boolean).join(" ").split(" ").filter(Boolean),
    );
  for (const [verb, menus, tool] of [
    ["remove", removableMenus, "remove_routeros_item"],
    ["monitor", monitorMenus, "monitor_routeros_item"],
    ["move", moveMenus, "move_routeros_item"],
    ["disable", stateMenus, "set_routeros_item_enabled"],
    ["enable", stateMenus, "set_routeros_item_enabled"],
  ] as const) {
    if (op === verb && menus.some((m) => m === menu)) add(tool);
  }
  return result;
}
