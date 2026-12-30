/** IPv6 Tunnel Interfaces — `/interface gre6`, `ipipv6`, `eoipv6`, and `6to4`. */
import { redactSecrets } from "../utils/redact-secrets";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolContext } from "../core/context";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted, whereClause } from "../core/routeros";
import { interfaceName } from "../core/schema";

import { addSelectors, addVerifiedRow } from "./_create-rule";
import type { TunnelPath } from "./_row-operation";
import { clearRowCredentials, resolveSingleRowId } from "./_row-operation";
import { cliOptions } from "./_cli-options";
import {
  Arp,
  DontFragment,
  TunnelDscp,
  bridgePortFields,
  eoipTimers,
  tunnelMtu,
  tunnelKeepalive,
} from "./_interface-options";

const eoipv6Options = cliOptions({
  ...bridgePortFields,
  arp: Arp,
  ...eoipTimers,
  "mac-address": z.mac(),
  "tunnel-id": z.number().int().min(0).max(65535).describe("Required for eoipv6 (0-65535)"),
});

export const tunnelSecret = z
  .string()
  .min(1)
  .refine((value) => !value.includes("\0"), "IPsec keys cannot contain NUL.")
  .optional()
  .describe(
    "IPsec pre-shared key for the dynamic peer. Verify the default IPsec proposal and stage changes on a disabled tunnel.",
  );
// RouterOS accepts !ipsec as a key removal. Restrict names before building the command.
export const tunnelUnset = z
  .array(z.enum(["keepalive", "comment", "ipsec-secret", "ipsec_secret"]))
  .optional()
  .describe(
    "Clear keepalive or comment. Submit ipsec-secret alone on a disabled static tunnel. Check IPsec protection before enabling.",
  );
const TunnelType = z.enum(["gre6", "ipipv6", "eoipv6", "6to4"]);

// CHR 7.25.3 accepts GRE6 DSCP writes but can return an empty value. Never replay a write.
export async function verifyTunnelDscp(
  ctx: ToolContext,
  path: string,
  target: { id: string } | { name: string },
  expected: string | number,
) {
  const selector =
    "id" in target
      ? new Cmd("where").set(".id", target.id)
      : new Cmd("where").set("name", target.name);
  const read = new Cmd(`${path} get`)
    .raw(`number=[find ${selector.build()}]`)
    .set("value-name", "dscp");
  const actual = await executeMikrotikCommand(`:put [${read.build()}]`, ctx)
    .then((v) => v.trim())
    .catch(() => "");
  if (actual === String(expected) || (expected === "inherit" && actual === "256")) return;
  return "Error: Tunnel DSCP was not confirmed. Changes may have applied. Inspect the interface before retrying.";
}

export async function tunnelMacError(
  ctx: ToolContext,
  mac: unknown,
  field: "mac_address" | "mac-address",
  checkOvpnServers = false,
) {
  if (
    typeof mac !== "string" ||
    !z.mac().safeParse(mac).success ||
    mac === "00:00:00:00:00:00" ||
    Number.parseInt(mac.slice(0, 2), 16) & 1
  )
    return `Error: Supply a distinct ${field} when copying this interface. RouterOS otherwise duplicates the source MAC.`;
  const count = new Cmd("/interface print count-only where").set("mac-address", mac);
  if ((await executeMikrotikCommand(count.build(), ctx)).trim() !== "0")
    return "Error: MAC address in use or uniqueness unconfirmed.";
  // OVPN listeners do not appear in /interface print.
  if (checkOvpnServers) {
    const servers = new Cmd("/interface ovpn-server server print count-only where").set(
      "mac-address",
      mac,
    );
    if ((await executeMikrotikCommand(servers.build(), ctx).catch(() => "")).trim() !== "0")
      return "Error: OpenVPN server MAC in use or uniqueness unconfirmed.";
  }
}

export async function copyTunnel(
  path: string,
  cmd: Cmd,
  ctx: ToolContext,
  input: {
    copy_from?: string;
    dscp?: string | number;
    mac_address?: string;
    remote_address?: string;
    disabled?: boolean;
  },
) {
  if (path === "/interface eoip" || path === "/interface eoipv6") {
    const error = await tunnelMacError(ctx, input.mac_address, "mac_address");
    if (error) return error;
  }
  // 7.25.3 silently retains the source remote-address on 6to4 add, in either argument order.
  const remote = path === "/interface 6to4" ? input.remote_address : undefined;
  let disabled = input.disabled;
  if (remote !== undefined) {
    if (remote !== "unspecified" && !z.ipv4().safeParse(remote).success)
      return "Error: Specify an IPv4 remote_address or unspecified for 6to4.";
    if (disabled === undefined) {
      const read = new Cmd("/interface 6to4 get")
        .opt("number", input.copy_from)
        .set("value-name", "disabled");
      const state = (await executeMikrotikCommand(`:put [${read.build()}]`, ctx)).trim();
      if (state !== "true" && state !== "false")
        return "Error: Could not confirm the source tunnel state.";
      disabled = state === "true";
    }
  }
  return addVerifiedRow(path, cmd, ctx, input, async (id) => {
    if (input.dscp !== undefined) {
      const issue = await verifyTunnelDscp(ctx, path, { id }, input.dscp);
      if (issue) return issue;
    }
    if (remote === undefined) return;
    const set = new Cmd("/interface 6to4 set").set("numbers", id).set("remote-address", remote);
    const check = (state: boolean) =>
      new Cmd("/interface 6to4 print count-only where")
        .set(".id", id)
        .raw("and")
        .set("remote-address", remote)
        .raw("and")
        .bool("disabled", state)
        .build();
    if (
      looksLikeError(await executeMikrotikCommand(set.build(), ctx)) ||
      (await executeMikrotikCommand(check(true), ctx)).trim() !== "1"
    )
      return `Error: 6to4 copy ${id} created. Destination unconfirmed. Inspect before enabling.`;
    if (disabled) return;
    const enable = new Cmd("/interface 6to4 enable").set("numbers", id);
    if (
      looksLikeError(await executeMikrotikCommand(enable.build(), ctx)) ||
      (await executeMikrotikCommand(check(false), ctx)).trim() !== "1"
    )
      return `Error: 6to4 copy ${id} created. Activation unconfirmed. Inspect before retrying.`;
  }).catch(() => "Error: Tunnel copy unconfirmed. Inspect the interface before retrying.");
}

/** Pin a named tunnel to its stable ID and refuse to combine key removal with activation. */
export async function clearTunnelKey(
  ctx: ToolContext,
  path: TunnelPath,
  input: { name: string; unset?: string[]; keepalive?: string; comment?: string },
) {
  if (!input.unset?.length) return;
  if (
    new Set(input.unset).size !== input.unset.length ||
    input.unset.some((k) => (k === "keepalive" || k === "comment") && input[k] !== undefined)
  )
    return "Error: Select each field once and omit its replacement value.";
  if (!input.unset.some((k) => k.replaceAll("_", "-") === "ipsec-secret")) return;
  if (
    input.unset.length !== 1 ||
    Object.entries(input).some(
      ([k, v]) => !["type", "name", "unset"].includes(k) && v !== undefined,
    )
  )
    return "Error: Clear ipsec-secret separately on a disabled tunnel.";
  const id = await resolveSingleRowId(path, "name", input.name, undefined, ctx);
  if (!id) return "Error: Expected one tunnel with the exact name.";
  const find = new Cmd(`${path} find where`)
    .set(".id", id)
    .raw("and")
    .set("name", input.name)
    .raw("and disabled=yes");
  return clearRowCredentials(ctx, path, id, ["ipsec-secret"], find);
}

// Transport errors can echo the command. Confirm public fields only and never replay a write.
export async function writeWithTunnelSecret(
  ctx: ToolContext,
  command: string,
  path: string,
  name: string,
  input: { disabled?: boolean; dscp?: number | string; allow_fast_path?: boolean },
  originalName?: string,
) {
  try {
    const ipv4 =
      path === "/interface gre" || path === "/interface ipip" || path === "/interface eoip";
    if (originalName !== undefined) {
      const count = new Cmd(`${path} print count-only where`).set("name", originalName);
      if (ipv4 && input.allow_fast_path === undefined) count.raw("and allow-fast-path=no");
      if ((await executeMikrotikCommand(count.build(), ctx)).trim() !== "1")
        return ipv4 && input.allow_fast_path === undefined
          ? "Error: Check the tunnel name. If FastPath is enabled, include allow_fast_path=false to disable it."
          : "Error: Expected one existing tunnel.";
    }
    if (looksLikeError(await executeMikrotikCommand(command, ctx)))
      return "Error: RouterOS rejected the tunnel change.";
    const check = new Cmd(`${path} print count-only where`).set("name", name);
    if (input.disabled !== undefined) check.raw("and").bool("disabled", input.disabled);
    check.raw('and ipsec-secret~"."');
    if (ipv4) check.raw("and allow-fast-path=no");
    if ((await executeMikrotikCommand(check.build(), ctx)).trim() === "1") {
      if (input.dscp !== undefined) {
        const issue = await verifyTunnelDscp(ctx, path, { name }, input.dscp);
        if (issue) return issue;
      }
      return "Tunnel change accepted. Verified the interface without reading the IPsec secret.";
    }
  } catch {
    // Discard transport details, including any echoed secret.
  }
  return "Error: Tunnel change unconfirmed. Verify state before retrying.";
}

export const ipv6TunnelTools: ToolModule = [
  defineTool({
    name: "create_ipv6_tunnel",
    title: "Create IPv6 Tunnel Interface (GRE6 / IPIPv6 / EoIPv6 / 6to4)",
    annotations: WRITE,
    description:
      "Creates an IPv6 encapsulation tunnel interface: `/interface gre6 add`, `/interface ipipv6 add`, " +
      "`/interface eoipv6 add`, or `/interface 6to4 add`. For IPv4 tunnels use create_gre_tunnel / " +
      "create_ipip_tunnel / create_eoip_tunnel. Supply a unique mac_address to copy EoIPv6. A 6to4 copy with a specified remote_address is created disabled until its destination is verified.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      type: TunnelType.describe("Tunnel type: gre6, ipipv6, eoipv6, or 6to4"),
      name: interfaceName("Tunnel interface name, e.g. 'gre6-branch'"),
      remote_address: z
        .string()
        .optional()
        .describe("Remote IPv6 (or IPv4 for 6to4) endpoint address"),
      local_address: z.string().optional().describe("Local endpoint address"),
      ...eoipv6Options.schema,
      dont_fragment: DontFragment.optional(),
      dscp: TunnelDscp.optional().describe(
        "0–63 or inherit. The tool reads this back after writing. Some GRE6 versions return no DSCP value.",
      ),
      keepalive: tunnelKeepalive.optional(),
      clamp_tcp_mss: z.boolean().optional(),
      ipsec_secret: tunnelSecret,
      mtu: tunnelMtu.optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (a.type !== "eoipv6" && eoipv6Options.supplied(a))
        return "Only eoipv6 supports tunnel_id, MAC, ARP and loop protection settings.";
      if (a.type !== "6to4" && !a.remote_address?.trim())
        return "Specify remote_address for this tunnel type.";
      if (a.type === "eoipv6" && a.tunnel_id === undefined) return "Specify tunnel_id for eoipv6.";
      ctx.info(`Creating ${a.type} tunnel: name=${a.name}`);
      const stage = a.copy_from && a.type === "6to4" && a.remote_address !== undefined;
      const builder = new Cmd(`/interface ${a.type} add`)
        .set("name", a.name)
        .opt("remote-address", stage ? undefined : a.remote_address)
        .opt("local-address", a.local_address)
        .opt("dont-fragment", a.dont_fragment)
        .opt("dscp", a.dscp)
        .opt("keepalive", a.keepalive)
        .bool("clamp-tcp-mss", a.clamp_tcp_mss)
        .opt("ipsec-secret", a.ipsec_secret)
        .opt("mtu", a.mtu)
        .opt("comment", a.comment)
        .bool("disabled", stage ? true : a.disabled);
      const cmd = eoipv6Options.append(builder, a);
      if (a.copy_from) return copyTunnel(`/interface ${a.type}`, cmd, ctx, a);
      if (a.ipsec_secret !== undefined)
        return writeWithTunnelSecret(ctx, cmd.build(), `/interface ${a.type}`, a.name, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result))
        return `Failed to create ${a.type} tunnel: ${redactSecrets(result)}`;
      const details = await executeMikrotikCommand(
        `/interface ${a.type} print detail where name=${quoted(a.name)}`,
        ctx,
      );
      if (isEmpty(details) || looksLikeError(details))
        return "Error: Tunnel creation unconfirmed. Inspect the interface before retrying.";
      if (a.dscp !== undefined) {
        const error = await verifyTunnelDscp(ctx, `/interface ${a.type}`, { name: a.name }, a.dscp);
        if (error) return error;
      }
      return `${a.type.toUpperCase()} tunnel created successfully:\n\n${redactSecrets(details)}`;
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
        if (!isEmpty(res)) sections.push(`${t.toUpperCase()} TUNNELS:\n\n${redactSecrets(res)}`);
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
      ...eoipv6Options.schema,
      dont_fragment: DontFragment.optional(),
      dscp: TunnelDscp.optional().describe(
        "0–63 or inherit. The tool reads this back after writing. Some GRE6 versions return no DSCP value.",
      ),
      keepalive: tunnelKeepalive.optional(),
      clamp_tcp_mss: z.boolean().optional(),
      ipsec_secret: tunnelSecret,
      mtu: tunnelMtu.optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: tunnelUnset,
    },
    async handler(a, ctx) {
      if (a.type !== "eoipv6" && eoipv6Options.supplied(a))
        return "Only eoipv6 supports tunnel_id, MAC, ARP and loop protection settings.";
      ctx.info(`Updating ${a.type} tunnel: name=${a.name}`);
      const path: TunnelPath = `/interface ${TunnelType.parse(a.type)}`;
      const cleared = await clearTunnelKey(ctx, path, a);
      if (cleared) return cleared;
      const base = `${path} set [find name=${quoted(a.name)}]`;
      const builder = new Cmd(base)
        .opt("name", a.new_name)
        .opt("remote-address", a.remote_address)
        .opt("local-address", a.local_address)
        .opt("dont-fragment", a.dont_fragment)
        .opt("dscp", a.dscp)
        .opt("keepalive", a.keepalive)
        .bool("clamp-tcp-mss", a.clamp_tcp_mss)
        .opt("ipsec-secret", a.ipsec_secret)
        .opt("mtu", a.mtu)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .unset(a.unset);
      const cmd = eoipv6Options.append(builder, a).build();
      if (cmd === base) return "No updates specified.";
      if (a.ipsec_secret !== undefined)
        return writeWithTunnelSecret(ctx, cmd, path, a.new_name ?? a.name, a, a.name);
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result))
        return `Failed to update ${a.type} tunnel: ${redactSecrets(result)}`;
      const details = await executeMikrotikCommand(
        `${path} print detail where name=${quoted(a.new_name ?? a.name)}`,
        ctx,
      );
      if (isEmpty(details)) return `${a.type.toUpperCase()} tunnel '${a.name}' not found.`;
      if (looksLikeError(details))
        return "Error: Tunnel update unconfirmed. Inspect the interface before retrying.";
      if (a.dscp !== undefined) {
        const error = await verifyTunnelDscp(ctx, path, { name: a.new_name ?? a.name }, a.dscp);
        if (error) return error;
      }
      return `${a.type.toUpperCase()} tunnel updated successfully:\n\n${redactSecrets(details)}`;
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
      if (looksLikeError(result))
        return `Failed to remove ${a.type} tunnel: ${redactSecrets(result)}`;
      return `${a.type.toUpperCase()} tunnel '${a.name}' removed successfully.`;
    },
  }),
];
