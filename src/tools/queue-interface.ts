/**
 * Per-interface queues — `/queue interface`.
 *
 * Each interface has one entry mapping it to a queue type (the queue applied to
 * traffic egressing that interface). Entries are fixed (one per interface), so
 * this scope is list/get plus assigning the queue type.
 */
import { unsetProperties } from "../core/schema";
import { z } from "zod";
import { queueField, queueFieldError, verifyQueue } from "./_queue-settings";
import { rowId, interfaceCondition, resolveSingleRowId } from "./_row-operation";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, READ, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { whereClause, looksLikeError, isEmpty, Cmd, quoted } from "../core/routeros";

export const queueInterfaceTools: ToolModule = [
  defineTool({
    name: "list_queue_interfaces",
    title: "List Queue Interface Assignments",
    annotations: READ,
    description:
      "List per-interface queue assignments (`/queue interface`). " +
      "Shows which queue type (e.g. 'ethernet-default', 'only-hardware-queue') is currently applied to each interface's egress traffic. " +
      "RouterOS maintains exactly one entry per interface — these entries are fixed and cannot be created or deleted, only updated. " +
      "For bandwidth-limited queues use list_simple_queues; for hierarchical queues use list_queue_trees. " +
      "Returns all matching entries filtered optionally by partial interface name (interface_filter) or partial queue-type name (queue_filter).",
    inputSchema: {
      interface_filter: z.string().optional().describe("Partial interface-name match"),
      queue_filter: z.string().optional().describe("Partial queue-type-name match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing queue interfaces");
      const filters: string[] = [];
      if (a.interface_filter) filters.push(`interface~${quoted(a.interface_filter)}`);
      if (a.queue_filter) filters.push(`queue~${quoted(a.queue_filter)}`);

      const result = await executeMikrotikCommand(
        `/queue interface print${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No queue interfaces found matching the criteria."
        : `QUEUE INTERFACES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_queue_interface",
    title: "Get Queue Interface Assignment",
    annotations: READ,
    description:
      "Get the queue-type assignment for a single interface (`/queue interface print detail`). " +
      "Use the exact interface name (e.g. 'ether1') or the '.id' from list_queue_interfaces. " +
      "For all interfaces at once use list_queue_interfaces. " +
      "Returns the full detail output for the matched entry including the interface name, queue type, and any active properties.",
    inputSchema: {
      interface_id: z.string().describe("Interface name (e.g. 'ether1') or RouterOS '.id'"),
    },
    async handler(a, ctx) {
      ctx.info(`Getting queue interface: interface_id=${a.interface_id}`);
      const cmd = new Cmd("/queue interface print detail where");
      if (rowId.safeParse(a.interface_id).success) cmd.set(".id", a.interface_id);
      else cmd.raw(interfaceCondition(a.interface_id));
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return "Error: Cannot read the interface queue.";
      return isEmpty(result)
        ? `Queue interface '${a.interface_id}' not found.`
        : `QUEUE INTERFACE DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_queue_interface",
    title: "Update Queue Interface Assignment",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Assign a queue type to a specific interface (`/queue interface set`) — controls which egress queuing discipline is applied to outbound traffic on that interface. " +
      "Use this to switch between built-in types such as 'ethernet-default' or 'only-hardware-queue', or to apply a custom queue type defined under /queue type. " +
      "This does NOT create a bandwidth-limiting queue; for that use create_simple_queue (simple rate-limit) or create_queue_tree (hierarchical/HTB shaping). " +
      "Accepts the interface name (e.g. 'ether1') or RouterOS '.id' (from list_queue_interfaces) as interface_id; " +
      "if the id begins with '*' it is matched by .id, otherwise by interface name. " +
      "Returns the updated entry detail on success.",
    inputSchema: {
      unset: unsetProperties,
      interface_id: z.string().describe("Interface name (e.g. 'ether1') or RouterOS '.id'"),
      queue: z
        .string()
        .describe("Full queue type name, stable type ID or no-queue where supported"),
    },
    async handler(a, ctx) {
      ctx.info(`Updating queue interface: interface_id=${a.interface_id}`);
      if (a.unset?.length)
        return "Error: Supply the queue directly. Use reset_routeros_properties to restore the default.";
      const byId = rowId.safeParse(a.interface_id).success;
      const id = await resolveSingleRowId(
        "/queue interface",
        "interface",
        byId ? undefined : a.interface_id,
        byId ? a.interface_id : undefined,
        ctx,
      );
      if (!id) return "Error: Expected one exact interface name or queue row ID.";
      const cmd = new Cmd("/queue interface set").set("numbers", id);
      const queue = await queueField(ctx, "/queue interface", cmd, "queue", a.queue);
      if (!queue) return queueFieldError("queue");
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return "Error: RouterOS rejected the interface queue assignment.";
      const error = await verifyQueue(ctx, "/queue interface", id, { queue });
      if (error) return error;
      const details = await executeMikrotikCommand(
        new Cmd("/queue interface print detail where").set(".id", id).build(),
        ctx,
      ).catch(() => "");
      return !details.trim() || looksLikeError(details)
        ? `Queue assignment verified on ${id}.`
        : `Queue interface updated successfully:\n\n${details}`;
    },
  }),
];
