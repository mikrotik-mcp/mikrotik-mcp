/** Routing Router-ID — `/routing id` (RouterOS v7). */
import { replacementName } from "./_checked-write";
import { unsetProperties, routerIdSelection } from "../core/schema";
import { z } from "zod";
import { addPolicy, changePolicy, policySelector } from "./_routing-policy";
import { addSelectors } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, commandUnsupported, quoted } from "../core/routeros";

const UNSUPPORTED =
  "Routing Router-ID is not available on this device (requires RouterOS v7 with the routing package).";

function idFields(a: {
  id?: string;
  select_dynamic_id?: string;
  select_from_vrf?: string;
  disabled?: boolean;
  comment?: string;
}) {
  return {
    id: a.id,
    "select-from-vrf": a.select_from_vrf,
    "select-dynamic-id": a.select_dynamic_id,
    comment: a.comment,
    disabled: a.disabled,
  };
}
export const routingIdTools: ToolModule = [
  defineTool({
    name: "list_routing_ids",
    title: "List Routing ID Instances",
    annotations: READ,
    description:
      "Lists all Router-ID instances (`/routing id print detail`). Router-IDs are named 32-bit identifiers " +
      "assigned to routing processes (OSPF, BGP) to uniquely identify the router within the routing domain; " +
      "each instance can carry a fixed IPv4 address or auto-derive one from an interface/loopback. " +
      "Use `get_routing_id` to inspect a single instance by name. " +
      "For IPv4 route table entries use `list_routes`; for policy routing rules use `list_routing_rules`; " +
      "for BGP connections that reference a router-id use `list_bgp_connections`. " +
      "Returns all instance names, configured IDs, dynamic-selection settings, and enabled/disabled state. " +
      "Requires RouterOS v7 with the routing package.",
    inputSchema: {
      name_filter: z.string().optional().describe("Substring match on the instance name"),
    },
    async handler(a, ctx) {
      ctx.info("Listing routing IDs");
      const where = a.name_filter ? ` where name~${quoted(a.name_filter)}` : "";
      const result = await executeMikrotikCommand(`/routing id print detail show-ids${where}`, ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result) ? "No routing IDs found." : `ROUTING IDs:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_routing_id",
    title: "Get Routing ID Instance",
    annotations: READ,
    description:
      "Returns full detail for a named Router-ID instance (`/routing id print detail where name=...`). " +
      "Use this to inspect the configured or dynamically-selected 32-bit router identifier for a specific OSPF/BGP process. " +
      "Use `list_routing_ids` to enumerate all instances and discover names. " +
      "For IPv4 route table entries use `get_route`; for policy routing rules use `list_routing_rules`. " +
      "Returns all properties (id, select-dynamic-id, disabled, comment) of the named instance, " +
      "or a not-found message if the name does not exist.",
    inputSchema: policySelector,
    async handler(a, ctx) {
      ctx.info(`Getting routing ID: ${a.name}`);
      const query = new Cmd("/routing id print detail show-ids where").set("name", a.name);
      if (a.row_id) query.raw("and").set(".id", a.row_id);
      const result = await executeMikrotikCommand(query.build(), ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result)
        ? `Routing ID '${a.name}' not found.`
        : `ROUTING ID DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_routing_id",
    title: "Add Routing ID Instance",
    annotations: WRITE,
    description:
      "Creates a new Router-ID instance (`/routing id add`) that assigns a stable 32-bit router identifier " +
      "to a routing process (OSPF, BGP). " +
      "Either pin a fixed `id` (an IPv4 address, e.g. '10.0.0.1') or let RouterOS auto-derive it from " +
      "eligible addresses using select_dynamic_id flags and an optional exact select_from_vrf name. " +
      "For BGP connections that consume a router-id use `add_bgp_connection`; " +
      "to modify an existing instance use `update_routing_id`; " +
      "for IPv4 static routes use `add_route`; for IPv6 static routes use `add_ipv6_route`. " +
      "Requires RouterOS v7 with the routing package. " +
      "Returns the created instance's full detail.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      select_from_vrf: z.string().trim().min(1).optional(),

      name: z.string().min(1).describe("Unique instance name, referenced by OSPF/BGP"),
      id: z.ipv4().optional().describe("Fixed router-id as an IPv4 address, e.g. '10.0.0.1'"),
      select_dynamic_id: routerIdSelection.optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      return addPolicy(ctx, "/routing id", { name: a.name, ...idFields(a) }, a);
    },
  }),

  defineTool({
    name: "update_routing_id",
    title: "Update Routing ID Instance",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing Router-ID instance (`/routing id set numbers=ID`). " +
      "Supply any combination of fields to change; omitted fields are left untouched. " +
      'Pass `""` for `id` to clear the fixed router-id (RouterOS unsets it with `!id`); ' +
      'pass `""` for `select_dynamic_id` to clear election flags (`!select-dynamic-id`). ' +
      "Use `add_routing_id` to create a new instance; " +
      "use `set_routing_id_enabled` to toggle enabled state without changing other properties. " +
      "For updating IPv4 routes use `update_route`; for policy routing rules use `update_routing_rule`. " +
      "Returns the updated instance's full detail.",
    inputSchema: {
      new_name: replacementName,
      select_from_vrf: z.string().trim().min(1).optional(),
      unset: unsetProperties,
      ...policySelector,
      id: z
        .union([z.ipv4(), z.literal("")])
        .optional()
        .describe('IPv4 router-id, or "" to clear'),
      select_dynamic_id: z
        .union([routerIdSelection, z.literal("")])
        .optional()
        .describe('Election flags such as only-loopback,lowest or "" to clear'),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      return changePolicy(ctx, "/routing id", a, { name: a.new_name, ...idFields(a) }, a.unset);
    },
  }),

  defineTool({
    name: "remove_routing_id",
    title: "Remove Routing ID Instance",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes a named Router-ID instance (`/routing id remove numbers=ID`). " +
      "Removing a router-id that is actively referenced by an OSPF or BGP process will break that " +
      "process's identifier — verify dependencies before removing. " +
      "Use `list_routing_ids` to discover instance names. " +
      "To disable without deleting use `set_routing_id_enabled`. " +
      "For removing IPv4 routes use `remove_route`; for IPv6 routes use `remove_ipv6_route`. " +
      "Returns a success confirmation or an error message.",
    inputSchema: {
      ...policySelector,
    },
    async handler(a, ctx) {
      return changePolicy(ctx, "/routing id", a);
    },
  }),

  defineTool({
    name: "set_routing_id_enabled",
    title: "Enable or Disable Routing ID Instance",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Enables or disables a named Router-ID instance (`/routing id set numbers=ID disabled=yes/no`). " +
      "Disabling prevents the instance from being advertised or used by OSPF/BGP without removing it. " +
      "Use `add_routing_id` to create a new instance; " +
      "use `update_routing_id` to change the ID value or other properties; " +
      "use `remove_routing_id` for permanent deletion. " +
      "Set `enabled=true` to enable, `enabled=false` to disable. " +
      "Returns a confirmation string.",
    inputSchema: {
      ...policySelector,
      enabled: z.boolean().describe("true to enable, false to disable"),
    },
    async handler(a, ctx) {
      return changePolicy(ctx, "/routing id", a, { disabled: !a.enabled });
    },
  }),
];
