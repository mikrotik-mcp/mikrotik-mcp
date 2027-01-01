import { resolveRoutingInterfaces } from "./_interface-refs";
import type { ToolContext } from "../core/context";
import { isRouterOS6 } from "../core/routeros-v6";
/** IP VRF (Virtual Routing and Forwarding) — `/ip vrf`. */
import { z } from "zod";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted, whereClause } from "../core/routeros";
import { unsetProperties } from "../core/schema";

/** Resolve exact membership before RouterOS can expand a prefix to a different interface. */
async function vrfMembers(ctx: ToolContext, menu: string, value: string) {
  if (!value.trim()) return;
  if (menu === "/ip vrf") return (await resolveRoutingInterfaces(ctx, value))?.ids;
  // RouterOS 6 has no :serialize. Check each legacy name or ID without expanding partial names.
  const entries = value.split(",").map((s) => s.trim());
  for (const name of entries) {
    const selector = new Cmd("where")
      .set(/^\*[\da-f]+$/i.test(name) ? ".id" : "name", name)
      .build();
    const count = await executeMikrotikCommand(
      `:put ([:len [/interface find ${selector}]] + [:len [/interface list find ${selector}]])`,
      ctx,
    );
    if (count.trim() !== "1") return;
  }
  return entries.join(",");
}

const memberError = "Error: Supply exact interface or list names or stable IDs.";

export const ipVrfTools: ToolModule = [
  defineTool({
    name: "create_ip_vrf",
    title: "Create IP VRF",
    annotations: WRITE,
    description:
      "Creates a Virtual Routing and Forwarding instance (`/ip vrf add`) to isolate interfaces " +
      "into an independent routing table on RouterOS v7.",
    inputSchema: {
      ...addSelectors,
      name: z.string().describe("VRF name (also becomes the routing-table name)"),
      interfaces: z
        .string()
        .describe("Comma-separated interfaces assigned to this VRF, e.g. 'ether2,vlan10'"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const [menu, key] = await vrfMenu(ctx);
      const members = await vrfMembers(ctx, menu, a.interfaces);
      if (!members) return memberError;
      ctx.info(`Creating IP VRF: name=${a.name}, interfaces=${a.interfaces}`);
      const cmd = new Cmd(`${menu} add`)
        .set(key, a.name)
        .set("interfaces", members)
        .opt("comment", a.comment)
        .bool("disabled", a.copy_from ? a.disabled : a.disabled || undefined);
      if (a.place_before || a.copy_from) return addVerifiedRow(menu, cmd, ctx, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to create IP VRF: ${result}`;
      const details = await executeMikrotikCommand(
        `${menu} print detail where ${key}=${quoted(a.name)}`,
        ctx,
      );
      return `IP VRF created successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "list_ip_vrfs",
    title: "List IP VRFs",
    annotations: READ,
    description: "Lists configured IP VRF instances (`/ip vrf print detail`).",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial VRF name match"),
    },
    async handler(a, ctx) {
      const [menu, key] = await vrfMenu(ctx);
      ctx.info("Listing IP VRFs");
      const filters = a.name_filter ? [`${key}~${quoted(a.name_filter)}`] : [];
      const result = await executeMikrotikCommand(
        `${menu} print detail${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result) ? "No IP VRFs found." : `IP VRFS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_ip_vrf",
    title: "Update IP VRF",
    annotations: WRITE_IDEMPOTENT,
    description: "Updates an existing IP VRF (`/ip vrf set [find name=...]`). Supports `unset`.",
    inputSchema: {
      name: z.string().describe("Current VRF name"),
      new_name: z.string().optional(),
      interfaces: z.string().optional().describe("Updated comma-separated interface list"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      const [menu, key] = await vrfMenu(ctx);
      const members =
        a.interfaces === undefined ? undefined : await vrfMembers(ctx, menu, a.interfaces);
      if (a.interfaces !== undefined && !members) return memberError;
      ctx.info(`Updating IP VRF: name=${a.name}`);
      const base = `${menu} set [find ${key}=${quoted(a.name)}]`;
      const cmd = new Cmd(base)
        .opt(key, a.new_name)
        .opt("interfaces", members)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .unset(a.unset)
        .build();
      if (cmd === base) return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update IP VRF: ${result}`;
      const details = await executeMikrotikCommand(
        `${menu} print detail where ${key}=${quoted(a.new_name ?? a.name)}`,
        ctx,
      );
      return isEmpty(details)
        ? `IP VRF '${a.name}' not found.`
        : `IP VRF updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_ip_vrf",
    title: "Remove IP VRF",
    annotations: DESTRUCTIVE,
    description: "Permanently removes an IP VRF (`/ip vrf remove [find name=...]`).",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      const [menu, key] = await vrfMenu(ctx);
      ctx.info(`Removing IP VRF: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `${menu} print count-only where ${key}=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `IP VRF '${a.name}' not found.`;
      const result = await executeMikrotikCommand(
        `${menu} remove [find ${key}=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove IP VRF: ${result}`;
      return `IP VRF '${a.name}' removed successfully.`;
    },
  }),
];

async function vrfMenu(ctx: { device?: string }) {
  return (await isRouterOS6(ctx))
    ? (["/ip route vrf", "routing-mark"] as const)
    : (["/ip vrf", "name"] as const);
}
