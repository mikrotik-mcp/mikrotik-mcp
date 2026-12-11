/** IPv6 Tunnel Interfaces — `/interface gre6`, `ipipv6`, `eoipv6`, and `6to4`. */
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted, whereClause } from "../core/routeros";
import { interfaceName, mtuBytes, unsetProperties } from "../core/schema";

const TunnelType = z.enum(["gre6", "ipipv6", "eoipv6", "6to4"]);

export const ipv6TunnelTools: ToolModule = [
  defineTool({
    name: "create_ipv6_tunnel",
    title: "Create IPv6 Tunnel Interface (GRE6 / IPIPv6 / EoIPv6 / 6to4)",
    annotations: WRITE,
    description:
      "Creates an IPv6 encapsulation tunnel interface: `/interface gre6 add`, `/interface ipipv6 add`, " +
      "`/interface eoipv6 add`, or `/interface 6to4 add`. For IPv4 tunnels use create_gre_tunnel / " +
      "create_ipip_tunnel / create_eoip_tunnel.",
    inputSchema: {
      type: TunnelType.describe("Tunnel type: gre6, ipipv6, eoipv6, or 6to4"),
      name: interfaceName("Tunnel interface name, e.g. 'gre6-branch'"),
      remote_address: z
        .string()
        .optional()
        .describe("Remote IPv6 (or IPv4 for 6to4) endpoint address"),
      local_address: z.string().optional().describe("Local endpoint address"),
      tunnel_id: z
        .number()
        .int()
        .min(0)
        .max(65535)
        .optional()
        .describe("Required for eoipv6 (0-65535)"),
      keepalive: z.string().optional(),
      clamp_tcp_mss: z.boolean().optional(),
      ipsec_secret: z.string().optional(),
      mtu: mtuBytes().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Creating ${a.type} tunnel: name=${a.name}`);
      const cmd = new Cmd(`/interface ${a.type} add`)
        .set("name", a.name)
        .opt("remote-address", a.remote_address)
        .opt("local-address", a.local_address)
        .opt("tunnel-id", a.type === "eoipv6" ? a.tunnel_id : undefined)
        .opt("keepalive", a.keepalive)
        .bool("clamp-tcp-mss", a.clamp_tcp_mss)
        .opt("ipsec-secret", a.ipsec_secret)
        .opt("mtu", a.mtu)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to create ${a.type} tunnel: ${result}`;
      const details = await executeMikrotikCommand(
        `/interface ${a.type} print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `${a.type.toUpperCase()} tunnel created successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "list_ipv6_tunnels",
    title: "List IPv6 Tunnel Interfaces",
    annotations: READ,
    description:
      "Lists IPv6 tunnel interfaces (`/interface gre6|ipipv6|eoipv6|6to4 print detail`). " +
      "Pass `type` to inspect a specific protocol or omit to inspect all four.",
    inputSchema: {
      type: TunnelType.optional().describe("Optional tunnel type; omit to list all four types"),
      name_filter: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Listing IPv6 tunnels: type=${a.type ?? "all"}`);
      const types: Array<z.infer<typeof TunnelType>> = a.type
        ? [a.type]
        : ["gre6", "ipipv6", "eoipv6", "6to4"];
      const filters = a.name_filter ? [`name~${quoted(a.name_filter)}`] : [];
      const sections: string[] = [];
      for (const t of types) {
        const res = await executeMikrotikCommand(
          `/interface ${t} print detail${whereClause(filters)}`,
          ctx,
        );
        if (!isEmpty(res)) sections.push(`${t.toUpperCase()} TUNNELS:\n\n${res}`);
      }
      return sections.length ? sections.join("\n\n") : "No IPv6 tunnel interfaces found.";
    },
  }),

  defineTool({
    name: "update_ipv6_tunnel",
    title: "Update IPv6 Tunnel Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing `gre6`, `ipipv6`, `eoipv6`, or `6to4` tunnel (`/interface <type> set`). Supports `unset`.",
    inputSchema: {
      type: TunnelType,
      name: z.string(),
      new_name: interfaceName("Optional new name").optional(),
      remote_address: z.string().optional(),
      local_address: z.string().optional(),
      tunnel_id: z.number().int().min(0).max(65535).optional(),
      keepalive: z.string().optional(),
      clamp_tcp_mss: z.boolean().optional(),
      ipsec_secret: z.string().optional(),
      mtu: mtuBytes().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      ctx.info(`Updating ${a.type} tunnel: name=${a.name}`);
      const base = `/interface ${a.type} set [find name=${quoted(a.name)}]`;
      const cmd = new Cmd(base)
        .opt("name", a.new_name)
        .opt("remote-address", a.remote_address)
        .opt("local-address", a.local_address)
        .opt("tunnel-id", a.type === "eoipv6" ? a.tunnel_id : undefined)
        .opt("keepalive", a.keepalive)
        .bool("clamp-tcp-mss", a.clamp_tcp_mss)
        .opt("ipsec-secret", a.ipsec_secret)
        .opt("mtu", a.mtu)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .unset(a.unset)
        .build();
      if (cmd === base) return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update ${a.type} tunnel: ${result}`;
      const details = await executeMikrotikCommand(
        `/interface ${a.type} print detail where name=${quoted(a.new_name ?? a.name)}`,
        ctx,
      );
      return isEmpty(details)
        ? `${a.type.toUpperCase()} tunnel '${a.name}' not found.`
        : `${a.type.toUpperCase()} tunnel updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_ipv6_tunnel",
    title: "Remove IPv6 Tunnel Interface",
    annotations: DESTRUCTIVE,
    description: "Deletes a `gre6`, `ipipv6`, `eoipv6`, or `6to4` tunnel interface.",
    inputSchema: {
      type: TunnelType,
      name: z.string(),
    },
    async handler(a, ctx) {
      ctx.info(`Removing ${a.type} tunnel: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface ${a.type} print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `${a.type.toUpperCase()} tunnel '${a.name}' not found.`;
      const result = await executeMikrotikCommand(
        `/interface ${a.type} remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove ${a.type} tunnel: ${result}`;
      return `${a.type.toUpperCase()} tunnel '${a.name}' removed successfully.`;
    },
  }),
];
