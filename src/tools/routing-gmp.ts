import { addSelectors } from "./_create-rule";
import { rowOperation } from "./_row-operation";
/** GMP (Group Management Protocol: IGMP/MLD) — `/routing gmp` (RouterOS v7). */
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { READ, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  Cmd,
  looksLikeError,
  whereClause,
  isEmpty,
  commandUnsupported,
  quoted,
} from "../core/routeros";

const UNSUPPORTED =
  "GMP is not available on this device (requires RouterOS v7 with the routing/multicast package).";

export const routingGmpTools: ToolModule = [
  defineTool({
    name: "list_gmp_interfaces",
    title: "List GMP Interfaces",
    annotations: READ,
    description:
      "Read configured GMP multicast receivers from /routing gmp. This is local configuration, not downstream live membership or querier state.",
    async handler(_a, ctx) {
      ctx.info("Listing GMP interfaces");
      const result = await executeMikrotikCommand("/routing gmp print detail", ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result)
        ? "No GMP interfaces found."
        : `CONFIGURED GMP INTERFACES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "list_gmp_group_memberships",
    title: "List GMP Group Memberships",
    annotations: READ,
    description:
      "Read configured GMP multicast receivers from /routing gmp. This is local configuration, not downstream live membership or querier state.",
    inputSchema: {
      interface_filter: z.string().optional().describe("Show only memberships on this interface"),
      group_filter: z.string().optional().describe("Regex match on the multicast group address"),
    },
    async handler(a, ctx) {
      ctx.info("Listing GMP group memberships");
      const filters: string[] = [];
      if (a.interface_filter) filters.push(`interfaces=${quoted(a.interface_filter)}`);
      if (a.group_filter) filters.push(`groups~${quoted(a.group_filter)}`);
      const result = await executeMikrotikCommand(
        `/routing gmp print detail${whereClause(filters)}`,
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result)
        ? "No GMP group memberships found."
        : `CONFIGURED GMP GROUP MEMBERSHIPS:\n\n${result}`;
    },
  }),
  defineTool({
    name: "list_gmp_entries",
    title: "List configured GMP receivers",
    annotations: READ,
    description:
      "Read local multicast joins on RouterOS v7. Returns IDs for editing configured receivers. Does not report live downstream clients.",
    inputSchema: { disabled: z.boolean().optional() },
    async handler(a, ctx) {
      const cmd = new Cmd("/routing gmp print detail show-ids without-paging");
      if (a.disabled !== undefined) cmd.raw("where").bool("disabled", a.disabled);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      return looksLikeError(result)
        ? "Error: GMP listing unavailable."
        : isEmpty(result)
          ? "No GMP entries."
          : result;
    },
  }),
  rowOperation({
    name: "add_gmp_entry",
    title: "Add gmp entry",
    path: "/routing gmp",
    operation: "add",
    description:
      "Add a configured local multicast receiver. Use comma-separated groups, interfaces and optional source addresses",
    bareSwitches: ["exclude"],
    fields: {
      copy_from: addSelectors.copy_from,
      interfaces: z.string().trim().min(1),
      groups: z.string().trim().min(1),
      sources: z.string().trim().min(1).optional(),
      exclude: z.boolean().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
  }),
  rowOperation({
    name: "update_gmp_entry",
    title: "Update gmp entry",
    path: "/routing gmp",
    operation: "set",
    description:
      "Update a configured local multicast receiver. Use comma-separated groups, interfaces and optional source addresses",
    bareSwitches: ["exclude"],
    fields: {
      interfaces: z.string().trim().min(1).optional(),
      groups: z.string().trim().min(1).optional(),
      sources: z.string().trim().min(1).optional(),
      exclude: z.boolean().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
  }),
  rowOperation({
    name: "remove_gmp_entry",
    title: "Remove gmp entry",
    path: "/routing gmp",
    operation: "remove",
    description:
      "Remove a configured local multicast receiver. Use comma-separated groups, interfaces and optional source addresses",
    fields: {},
  }),
];
