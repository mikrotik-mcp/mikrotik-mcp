/**
 * L2/L3 tunnel interfaces — GRE, IPIP, EoIP, VXLAN.
 *
 * Covers `/interface gre`, `/interface ipip`, `/interface eoip`, and
 * `/interface vxlan`. Each tunnel type exposes the same create/list/get/remove
 * lifecycle and follows the canonical tool-module pattern (see `vlan.ts`).
 */
import { planVpn, vpnInput } from "../core/vpn-resilience";
import { routerOSVersion, vxlanVrfField, legacyVteps } from "../core/routeros-v6";
import { interfaceNameError } from "./_row-operation";
import type { ToolContext } from "../core/context";
import { cliOptions } from "./_cli-options";
import { redactSecrets } from "../utils/redact-secrets";
import { z } from "zod";
import {
  copyTunnel,
  clearTunnelKey,
  tunnelSecret,
  tunnelUnset,
  writeWithTunnelSecret,
} from "./ipv6-tunnels";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import { interfaceName, mtuBytes, portNumber, unsetProperties, vlanId } from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { whereClause, looksLikeError, isEmpty, Cmd, quoted } from "../core/routeros";

import {
  Arp,
  DontFragment,
  TunnelDscp,
  bridgePortFields,
  vxlanFdbSize,
  vxlanTtl,
  vxlanSource,
  vxlanGroup,
  vxlanUnderlayError,
  eoipOptions,
  tunnelKeepalive,
  tunnelMtu,
} from "./_interface-options";

const ipv4TunnelSecret = tunnelSecret.describe(
  'IPsec pre-shared key. New tunnels with a key disable FastPath. For existing tunnels with FastPath on, include allow_fast_path=false. To remove it, submit unset=["ipsec-secret"] separately on a disabled tunnel.',
);
const fastPathError = "Error: IPsec requires allow_fast_path=false.";

const VtepsIpVersion = z.enum(["ipv4", "ipv6"]);

const vxlanOptions = cliOptions({
  "dont-fragment": z.enum(["disabled", "enabled", "auto", "inherit"]),
  ttl: vxlanTtl,
  "max-fdb-size": vxlanFdbSize,
  learning: z.boolean(),
  checksum: z.boolean(),
  "rem-csum": z.enum(["none", "rx", "tx", "both"]),
  hw: z.boolean(),
  bridge: z.string().trim().min(1),
  "bridge-pvid": vlanId(),
  ...bridgePortFields,
});

const vxlanUnderlay = {
  local_address: vxlanSource.optional(),
  interface: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("Underlay interface for the multicast group."),
  group: vxlanGroup.optional(),
  vteps_ip_version: VtepsIpVersion.optional().describe(
    "Remote VTEPs of the other family are ignored.",
  ),
  vtep_vrf: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("VXLAN underlay VRF. Uses vrf before RouterOS 7.20."),
};

/** Translate the underlay fields before sending a create, copy or edit. */
async function appendVxlanOptions(
  cmd: Cmd,
  a: Record<string, unknown>,
  ctx: ToolContext,
  fresh: boolean,
) {
  const issue = vxlanUnderlayError(
    a.local_address,
    a.group,
    a.interface,
    a.vteps_ip_version,
    a.vtep_vrf,
    fresh,
  );
  if (issue) return issue;
  if (typeof a.interface === "string") {
    const error = await interfaceNameError(ctx, a.interface);
    if (error) return error;
  }
  if (a.vtep_vrf !== undefined || a.ttl !== undefined || a.dont_fragment === "auto") {
    const version = await routerOSVersion(ctx.device);
    if (legacyVteps(version) && (a.ttl !== undefined || a.dont_fragment === "auto"))
      return "Error: VXLAN ttl and dont-fragment=auto require RouterOS 7.18+. Older releases use inherit for fragmentation.";
    if (typeof a.vtep_vrf === "string") cmd.set(vxlanVrfField(version), a.vtep_vrf);
  }
  return vxlanOptions.append(cmd, a);
}

export const tunnelTools: ToolModule = [
  defineTool({
    name: "plan_vpn_resilience",
    title: "Plan a site-to-site VPN on filtered links",
    description:
      "Use before building or repairing a MikroTik site-to-site VPN. Offline censorship and DPI checks for both WANs, WireGuard, IPsec, SSTP and OpenVPN with DNS, MTU and external transport settings. " +
      "Use {} for unknown paths. Pass only evidence objects from the local mikrotik-mcp wan-report CLI, never reports or credentials. No probes, router changes or memory writes.",
    annotations: READ,
    noDevice: true,
    inputSchema: vpnInput,
    async handler(args) {
      return JSON.stringify(planVpn(args));
    },
  }),
  // ── GRE — `/interface gre` ────────────────────────────────────────────────
  defineTool({
    name: "create_gre_tunnel",
    title: "Create GRE Tunnel Interface",
    annotations: WRITE,
    description:
      "Creates an IPv4 GRE (Generic Routing Encapsulation) L3 tunnel interface (`/interface gre`)." +
      " Use to encapsulate routed traffic between two endpoints for site-to-site connectivity when IPsec encryption is not needed." +
      " GRE is L3-only and not bridgeable; for bridgeable L2 Ethernet-over-IP tunnels use create_eoip_tunnel;" +
      " for raw IP-in-IP with less overhead use create_ipip_tunnel; for L2 VXLAN overlays use create_vxlan_tunnel;" +
      " for VPN client interfaces use create_l2tp_client, create_pptp_client, create_sstp_client, or create_ovpn_client." +
      " Keepalive format: '<interval>,<retries>', e.g. '10s,3'." +
      " Returns the created interface detail including name, remote-address, and run-time status.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      name: interfaceName("Name for the new GRE tunnel interface, e.g. 'gre-to-hq'"),
      remote_address: z.string().describe("Remote endpoint IP address"),
      local_address: z.string().optional().describe("Local endpoint IP address"),
      keepalive: tunnelKeepalive.optional(),
      dont_fragment: DontFragment.optional().describe("Don't-fragment behavior"),
      clamp_tcp_mss: z.boolean().optional().describe("Clamp TCP MSS to the tunnel MTU"),
      allow_fast_path: z.boolean().optional().describe("Allow FastPath processing for this tunnel"),
      ipsec_secret: ipv4TunnelSecret,
      dscp: TunnelDscp.optional().describe("DSCP for encapsulated packets: 'inherit' or 0-63"),
      mtu: tunnelMtu.optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (a.ipsec_secret !== undefined && a.allow_fast_path) return fastPathError;
      ctx.info(`Creating GRE tunnel: name=${a.name}, remote_address=${a.remote_address}`);
      const cmd = new Cmd("/interface gre add")
        .set("name", a.name)
        .set("remote-address", a.remote_address)
        .opt("local-address", a.local_address)
        .opt("keepalive", a.keepalive)
        .opt("dont-fragment", a.dont_fragment)
        .bool("clamp-tcp-mss", a.clamp_tcp_mss)
        .bool("allow-fast-path", a.ipsec_secret !== undefined ? false : a.allow_fast_path)
        .opt("ipsec-secret", a.ipsec_secret)
        .opt("dscp", a.dscp)
        .opt("mtu", a.mtu)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      if (a.copy_from) return copyTunnel("/interface gre", cmd, ctx, a);
      if (a.ipsec_secret !== undefined)
        return writeWithTunnelSecret(ctx, cmd.build(), "/interface gre", a.name, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to create GRE tunnel: ${redactSecrets(result)}`;

      const details = await executeMikrotikCommand(
        `/interface gre print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return details.trim()
        ? `GRE tunnel created successfully:\n\n${redactSecrets(details)}`
        : "GRE tunnel creation completed but unable to verify.";
    },
  }),

  defineTool({
    name: "list_gre_tunnels",
    title: "List GRE Tunnel Interfaces",
    annotations: READ,
    description:
      "Lists all GRE tunnel interfaces (`/interface gre print`)." +
      " Use to inventory or audit existing GRE tunnels and their remote endpoints." +
      " Supports optional partial name filter via name_filter." +
      " For full detail on one tunnel use get_gre_tunnel; for IPIP tunnels use list_ipip_tunnels;" +
      " for EoIP tunnels use list_eoip_tunnels; for VXLAN use list_vxlan_tunnels." +
      " Returns name, remote-address, local-address, MTU, and run-time status for each interface.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing GRE tunnels");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);

      const result = await executeMikrotikCommand(
        `/interface gre print${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No GRE tunnels found matching the criteria."
        : `GRE TUNNELS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "get_gre_tunnel",
    title: "Get GRE Tunnel Interface Detail",
    annotations: READ,
    description:
      "Fetches full detail for a single GRE tunnel interface by name (`/interface gre print detail where name=...`)." +
      " Use to inspect all parameters of one tunnel — remote-address, local-address, keepalive, MTU, dont-fragment, and status." +
      " For a summary list of all GRE tunnels use list_gre_tunnels." +
      " For IPIP detail use get_ipip_tunnel; for EoIP detail use get_eoip_tunnel; for VXLAN detail use get_vxlan_tunnel." +
      " Returns the complete property set for the named interface, or a not-found message.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting GRE tunnel details: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/interface gre print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return isEmpty(result)
        ? `GRE tunnel '${a.name}' not found.`
        : `GRE TUNNEL DETAILS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "update_gre_tunnel",
    title: "Update GRE Tunnel Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing IPv4 GRE tunnel interface (`/interface gre set [find name=...]`) — " +
      "change MTU, allow-fast-path, keepalive, local/remote address, clamp-tcp-mss, dont-fragment, " +
      "dscp, ipsec-secret, comment, or disabled state without recreating the tunnel. " +
      "Only supplied fields are changed; omitted fields are left as-is. " +
      "For creating a new GRE tunnel use create_gre_tunnel; to inspect one use get_gre_tunnel. " +
      "Returns the updated GRE tunnel detail.",
    inputSchema: {
      name: z.string().describe("Current name of the GRE tunnel interface to update"),
      new_name: interfaceName("Optional new name for the GRE tunnel interface").optional(),
      remote_address: z.string().optional().describe("Remote endpoint IP address"),
      local_address: z.string().optional().describe("Local endpoint IP address"),
      keepalive: tunnelKeepalive.optional(),
      dont_fragment: DontFragment.optional().describe("Don't-fragment behavior"),
      clamp_tcp_mss: z.boolean().optional().describe("Clamp TCP MSS to the tunnel MTU"),
      allow_fast_path: z.boolean().optional().describe("Allow FastPath processing for this tunnel"),
      ipsec_secret: ipv4TunnelSecret,
      dscp: TunnelDscp.optional().describe("DSCP for encapsulated packets: 'inherit' or 0-63"),
      mtu: tunnelMtu.optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: tunnelUnset,
    },
    async handler(a, ctx) {
      const cleared = await clearTunnelKey(ctx, "/interface gre", a);
      if (cleared) return cleared;
      if (a.ipsec_secret !== undefined && a.allow_fast_path) return fastPathError;
      ctx.info(`Updating GRE tunnel: name=${a.name}`);
      const cmd = new Cmd(`/interface gre set [find name=${quoted(a.name)}]`)
        .opt("name", a.new_name)
        .opt("remote-address", a.remote_address)
        .opt("local-address", a.local_address)
        .opt("keepalive", a.keepalive)
        .opt("dont-fragment", a.dont_fragment)
        .bool("clamp-tcp-mss", a.clamp_tcp_mss)
        .bool("allow-fast-path", a.allow_fast_path)
        .opt("ipsec-secret", a.ipsec_secret)
        .opt("dscp", a.dscp)
        .opt("mtu", a.mtu)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .unset(a.unset)
        .build();

      if (cmd === `/interface gre set [find name=${quoted(a.name)}]`) {
        return "No updates specified.";
      }

      if (a.ipsec_secret !== undefined)
        return writeWithTunnelSecret(ctx, cmd, "/interface gre", a.new_name ?? a.name, a, a.name);
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update GRE tunnel: ${redactSecrets(result)}`;

      const finalName = a.new_name ?? a.name;
      const details = await executeMikrotikCommand(
        `/interface gre print detail where name=${quoted(finalName)}`,
        ctx,
      );
      return isEmpty(details)
        ? `GRE tunnel '${a.name}' not found.`
        : `GRE tunnel updated successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "remove_gre_tunnel",
    title: "Remove GRE Tunnel Interface",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes a GRE tunnel interface by name (`/interface gre remove [find name=...]`)." +
      " Verifies existence via count-only before removal and returns a not-found message if the interface does not exist." +
      " This is destructive and immediately disconnects any traffic using the tunnel." +
      " For IPIP removal use remove_ipip_tunnel; for EoIP use remove_eoip_tunnel; for VXLAN use remove_vxlan_tunnel.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing GRE tunnel: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface gre print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `GRE tunnel '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `/interface gre remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove GRE tunnel: ${redactSecrets(result)}`;
      return `GRE tunnel '${a.name}' removed successfully.`;
    },
  }),

  // ── IPIP — `/interface ipip` ──────────────────────────────────────────────
  defineTool({
    name: "create_ipip_tunnel",
    title: "Create IPIP Tunnel Interface",
    annotations: WRITE,
    description:
      "Creates an IPv4 IPIP (IP-in-IP) L3 tunnel interface (`/interface ipip`)." +
      " Use for lightweight point-to-point IP encapsulation with minimal overhead when GRE's extra header byte is undesirable." +
      " IPIP is L3-only and not bridgeable; for GRE encapsulation (with dont-fragment support) use create_gre_tunnel;" +
      " for L2 Ethernet-over-IP tunnels use create_eoip_tunnel; for VXLAN L2 overlays use create_vxlan_tunnel." +
      " Keepalive format: '<interval>,<retries>', e.g. '10s,3'." +
      " Returns the created interface detail including name, remote-address, and run-time status.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      name: interfaceName("Name for the new IPIP tunnel interface, e.g. 'ipip-to-hq'"),
      remote_address: z.string().describe("Remote endpoint IP address"),
      local_address: z.string().optional().describe("Local endpoint IP address"),
      keepalive: tunnelKeepalive.optional(),
      dont_fragment: DontFragment.optional().describe("Don't-fragment behavior"),
      clamp_tcp_mss: z.boolean().optional().describe("Clamp TCP MSS to the tunnel MTU"),
      allow_fast_path: z.boolean().optional().describe("Allow FastPath processing for this tunnel"),
      ipsec_secret: ipv4TunnelSecret,
      dscp: TunnelDscp.optional().describe("DSCP for encapsulated packets: 'inherit' or 0-63"),
      mtu: tunnelMtu.optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (a.ipsec_secret !== undefined && a.allow_fast_path) return fastPathError;
      ctx.info(`Creating IPIP tunnel: name=${a.name}, remote_address=${a.remote_address}`);
      const cmd = new Cmd("/interface ipip add")
        .set("name", a.name)
        .set("remote-address", a.remote_address)
        .opt("local-address", a.local_address)
        .opt("keepalive", a.keepalive)
        .opt("dont-fragment", a.dont_fragment)
        .bool("clamp-tcp-mss", a.clamp_tcp_mss)
        .bool("allow-fast-path", a.ipsec_secret !== undefined ? false : a.allow_fast_path)
        .opt("ipsec-secret", a.ipsec_secret)
        .opt("dscp", a.dscp)
        .opt("mtu", a.mtu)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      if (a.copy_from) return copyTunnel("/interface ipip", cmd, ctx, a);
      if (a.ipsec_secret !== undefined)
        return writeWithTunnelSecret(ctx, cmd.build(), "/interface ipip", a.name, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to create IPIP tunnel: ${redactSecrets(result)}`;

      const details = await executeMikrotikCommand(
        `/interface ipip print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return details.trim()
        ? `IPIP tunnel created successfully:\n\n${redactSecrets(details)}`
        : "IPIP tunnel creation completed but unable to verify.";
    },
  }),

  defineTool({
    name: "list_ipip_tunnels",
    title: "List IPIP Tunnel Interfaces",
    annotations: READ,
    description:
      "Lists all IPIP tunnel interfaces (`/interface ipip print`)." +
      " Use to inventory existing IPIP tunnels and their remote endpoints." +
      " Supports optional partial name filter via name_filter." +
      " For full detail on one tunnel use get_ipip_tunnel; for GRE tunnels use list_gre_tunnels;" +
      " for EoIP tunnels use list_eoip_tunnels; for VXLAN use list_vxlan_tunnels." +
      " Returns name, remote-address, local-address, MTU, and run-time status for each interface.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing IPIP tunnels");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);

      const result = await executeMikrotikCommand(
        `/interface ipip print${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No IPIP tunnels found matching the criteria."
        : `IPIP TUNNELS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "get_ipip_tunnel",
    title: "Get IPIP Tunnel Interface Detail",
    annotations: READ,
    description:
      "Fetches full detail for a single IPIP tunnel interface by name (`/interface ipip print detail where name=...`)." +
      " Use to inspect all parameters of one tunnel — remote-address, local-address, keepalive, MTU, and status." +
      " For a summary list of all IPIP tunnels use list_ipip_tunnels." +
      " For GRE detail use get_gre_tunnel; for EoIP detail use get_eoip_tunnel; for VXLAN detail use get_vxlan_tunnel." +
      " Returns the complete property set for the named interface, or a not-found message.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting IPIP tunnel details: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/interface ipip print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return isEmpty(result)
        ? `IPIP tunnel '${a.name}' not found.`
        : `IPIP TUNNEL DETAILS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "update_ipip_tunnel",
    title: "Update IPIP Tunnel Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing IPv4 IPIP tunnel interface (`/interface ipip set [find name=...]`) — " +
      "change MTU, allow-fast-path, keepalive, local/remote address, clamp-tcp-mss, dont-fragment, " +
      "dscp, ipsec-secret, comment, or disabled state without recreating the tunnel.",
    inputSchema: {
      name: z.string().describe("Current name of the IPIP tunnel interface to update"),
      new_name: interfaceName("Optional new name for the IPIP tunnel interface").optional(),
      remote_address: z.string().optional().describe("Remote endpoint IP address"),
      local_address: z.string().optional().describe("Local endpoint IP address"),
      keepalive: tunnelKeepalive.optional(),
      dont_fragment: DontFragment.optional().describe("Don't-fragment behavior"),
      clamp_tcp_mss: z.boolean().optional().describe("Clamp TCP MSS to the tunnel MTU"),
      allow_fast_path: z.boolean().optional().describe("Allow FastPath processing for this tunnel"),
      ipsec_secret: ipv4TunnelSecret,
      dscp: TunnelDscp.optional().describe("DSCP for encapsulated packets: 'inherit' or 0-63"),
      mtu: tunnelMtu.optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: tunnelUnset,
    },
    async handler(a, ctx) {
      const cleared = await clearTunnelKey(ctx, "/interface ipip", a);
      if (cleared) return cleared;
      if (a.ipsec_secret !== undefined && a.allow_fast_path) return fastPathError;
      ctx.info(`Updating IPIP tunnel: name=${a.name}`);
      const cmd = new Cmd(`/interface ipip set [find name=${quoted(a.name)}]`)
        .opt("name", a.new_name)
        .opt("remote-address", a.remote_address)
        .opt("local-address", a.local_address)
        .opt("keepalive", a.keepalive)
        .opt("dont-fragment", a.dont_fragment)
        .bool("clamp-tcp-mss", a.clamp_tcp_mss)
        .bool("allow-fast-path", a.allow_fast_path)
        .opt("ipsec-secret", a.ipsec_secret)
        .opt("dscp", a.dscp)
        .opt("mtu", a.mtu)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .unset(a.unset)
        .build();

      if (cmd === `/interface ipip set [find name=${quoted(a.name)}]`) {
        return "No updates specified.";
      }

      if (a.ipsec_secret !== undefined)
        return writeWithTunnelSecret(ctx, cmd, "/interface ipip", a.new_name ?? a.name, a, a.name);
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update IPIP tunnel: ${redactSecrets(result)}`;

      const finalName = a.new_name ?? a.name;
      const details = await executeMikrotikCommand(
        `/interface ipip print detail where name=${quoted(finalName)}`,
        ctx,
      );
      return isEmpty(details)
        ? `IPIP tunnel '${a.name}' not found.`
        : `IPIP tunnel updated successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "remove_ipip_tunnel",
    title: "Remove IPIP Tunnel Interface",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes an IPIP tunnel interface by name (`/interface ipip remove [find name=...]`)." +
      " Verifies existence via count-only before removal and returns a not-found message if the interface does not exist." +
      " This is destructive and immediately disconnects any traffic using the tunnel." +
      " For GRE removal use remove_gre_tunnel; for EoIP use remove_eoip_tunnel; for VXLAN use remove_vxlan_tunnel.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing IPIP tunnel: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface ipip print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `IPIP tunnel '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `/interface ipip remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove IPIP tunnel: ${redactSecrets(result)}`;
      return `IPIP tunnel '${a.name}' removed successfully.`;
    },
  }),

  // ── EoIP — `/interface eoip` (Ethernet over IP, L2) ───────────────────────
  defineTool({
    name: "create_eoip_tunnel",
    title: "Create EoIP Tunnel Interface",
    annotations: WRITE,
    description:
      "Creates an EoIP (Ethernet over IP) L2 tunnel interface (`/interface eoip`)." +
      " Use when you need a bridgeable L2 link between two MikroTik devices — traffic appears as raw Ethernet frames over IP." +
      " Each tunnel requires a unique tunnel_id (0-65535) that must match identically on both peers; mismatched IDs are the most common misconfiguration." +
      " EoIP is MikroTik-proprietary — both endpoints must run RouterOS." +
      " For L3-only encapsulation use create_gre_tunnel or create_ipip_tunnel; for open-standard L2 overlays use create_vxlan_tunnel." +
      " Keepalive format: '<interval>,<retries>', e.g. '10s,3'." +
      " Returns the created interface detail including name, remote-address, tunnel-id, and run-time status.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      ...eoipOptions.schema,
      name: interfaceName("Name for the new EoIP tunnel interface, e.g. 'eoip-to-hq'"),
      remote_address: z.string().describe("Remote endpoint IP address"),
      tunnel_id: z
        .number()
        .int()
        .min(0)
        .max(65535)
        .describe("Unique tunnel ID, must match on both peers"),
      local_address: z.string().optional().describe("Local endpoint IP address"),
      keepalive: tunnelKeepalive.optional(),
      dont_fragment: DontFragment.optional().describe("Don't-fragment behavior"),
      clamp_tcp_mss: z.boolean().optional().describe("Clamp TCP MSS to the tunnel MTU"),
      allow_fast_path: z.boolean().optional().describe("Allow FastPath processing for this tunnel"),
      ipsec_secret: ipv4TunnelSecret,
      dscp: TunnelDscp.optional().describe("DSCP for encapsulated packets: 'inherit' or 0-63"),
      mac_address: z
        .string()
        .optional()
        .describe("MAC address of the EoIP interface. Supply a unique address when copying."),
      arp: Arp.optional().describe("Address Resolution Protocol mode for the interface"),
      mtu: tunnelMtu.optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (a.ipsec_secret !== undefined && a.allow_fast_path) return fastPathError;
      ctx.info(
        `Creating EoIP tunnel: name=${a.name}, remote_address=${a.remote_address}, tunnel_id=${a.tunnel_id}`,
      );
      const builder = new Cmd("/interface eoip add")
        .set("name", a.name)
        .set("remote-address", a.remote_address)
        .set("tunnel-id", a.tunnel_id)
        .opt("local-address", a.local_address)
        .opt("keepalive", a.keepalive)
        .opt("dont-fragment", a.dont_fragment)
        .bool("clamp-tcp-mss", a.clamp_tcp_mss)
        .bool("allow-fast-path", a.ipsec_secret !== undefined ? false : a.allow_fast_path)
        .opt("ipsec-secret", a.ipsec_secret)
        .opt("dscp", a.dscp)
        .opt("mac-address", a.mac_address)
        .opt("arp", a.arp)
        .opt("mtu", a.mtu)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      const cmd = eoipOptions.append(builder, a);
      if (a.copy_from) return copyTunnel("/interface eoip", cmd, ctx, a);
      if (a.ipsec_secret !== undefined)
        return writeWithTunnelSecret(ctx, cmd.build(), "/interface eoip", a.name, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to create EoIP tunnel: ${redactSecrets(result)}`;

      const details = await executeMikrotikCommand(
        `/interface eoip print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return details.trim()
        ? `EoIP tunnel created successfully:\n\n${redactSecrets(details)}`
        : "EoIP tunnel creation completed but unable to verify.";
    },
  }),

  defineTool({
    name: "list_eoip_tunnels",
    title: "List EoIP Tunnel Interfaces",
    annotations: READ,
    description:
      "Lists all EoIP tunnel interfaces (`/interface eoip print`)." +
      " Use to inventory existing EoIP tunnels and check their tunnel-id assignments to detect duplicates or mismatches." +
      " Supports optional partial name filter via name_filter." +
      " For full detail on one tunnel use get_eoip_tunnel; for GRE tunnels use list_gre_tunnels;" +
      " for IPIP tunnels use list_ipip_tunnels; for VXLAN use list_vxlan_tunnels." +
      " Returns name, remote-address, tunnel-id, MTU, and run-time status for each interface.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing EoIP tunnels");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);

      const result = await executeMikrotikCommand(
        `/interface eoip print${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No EoIP tunnels found matching the criteria."
        : `EOIP TUNNELS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "get_eoip_tunnel",
    title: "Get EoIP Tunnel Interface Detail",
    annotations: READ,
    description:
      "Fetches full detail for a single EoIP tunnel interface by name (`/interface eoip print detail where name=...`)." +
      " Use to inspect the tunnel-id, remote-address, local-address, keepalive, MTU, and status of one tunnel." +
      " For a summary list of all EoIP tunnels use list_eoip_tunnels." +
      " For GRE detail use get_gre_tunnel; for IPIP detail use get_ipip_tunnel; for VXLAN detail use get_vxlan_tunnel." +
      " Returns the complete property set for the named interface, or a not-found message.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting EoIP tunnel details: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/interface eoip print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return isEmpty(result)
        ? `EoIP tunnel '${a.name}' not found.`
        : `EOIP TUNNEL DETAILS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "update_eoip_tunnel",
    title: "Update EoIP Tunnel Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing EoIP tunnel interface (`/interface eoip set [find name=...]`) — " +
      "change MTU, tunnel-id, allow-fast-path, keepalive, local/remote address, clamp-tcp-mss, " +
      "dont-fragment, dscp, ipsec-secret, mac-address, arp, comment, or disabled state.",
    inputSchema: {
      ...eoipOptions.schema,
      name: z.string().describe("Current name of the EoIP tunnel interface to update"),
      new_name: interfaceName("Optional new name for the EoIP tunnel interface").optional(),
      remote_address: z.string().optional(),
      tunnel_id: z.number().int().min(0).max(65535).optional(),
      local_address: z.string().optional(),
      keepalive: tunnelKeepalive.optional(),
      dont_fragment: DontFragment.optional(),
      clamp_tcp_mss: z.boolean().optional(),
      allow_fast_path: z.boolean().optional(),
      ipsec_secret: ipv4TunnelSecret,
      dscp: TunnelDscp.optional(),
      mac_address: z.string().optional(),
      arp: Arp.optional(),
      mtu: tunnelMtu.optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: tunnelUnset,
    },
    async handler(a, ctx) {
      const cleared = await clearTunnelKey(ctx, "/interface eoip", a);
      if (cleared) return cleared;
      if (a.ipsec_secret !== undefined && a.allow_fast_path) return fastPathError;
      ctx.info(`Updating EoIP tunnel: name=${a.name}`);
      const builder = new Cmd(`/interface eoip set [find name=${quoted(a.name)}]`)
        .opt("name", a.new_name)
        .opt("remote-address", a.remote_address)
        .opt("tunnel-id", a.tunnel_id)
        .opt("local-address", a.local_address)
        .opt("keepalive", a.keepalive)
        .opt("dont-fragment", a.dont_fragment)
        .bool("clamp-tcp-mss", a.clamp_tcp_mss)
        .bool("allow-fast-path", a.allow_fast_path)
        .opt("ipsec-secret", a.ipsec_secret)
        .opt("dscp", a.dscp)
        .opt("mac-address", a.mac_address)
        .opt("arp", a.arp)
        .opt("mtu", a.mtu)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .unset(a.unset);
      const cmd = eoipOptions.append(builder, a).build();

      if (cmd === `/interface eoip set [find name=${quoted(a.name)}]`) {
        return "No updates specified.";
      }

      if (a.ipsec_secret !== undefined)
        return writeWithTunnelSecret(ctx, cmd, "/interface eoip", a.new_name ?? a.name, a, a.name);
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update EoIP tunnel: ${redactSecrets(result)}`;

      const finalName = a.new_name ?? a.name;
      const details = await executeMikrotikCommand(
        `/interface eoip print detail where name=${quoted(finalName)}`,
        ctx,
      );
      return isEmpty(details)
        ? `EoIP tunnel '${a.name}' not found.`
        : `EoIP tunnel updated successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "remove_eoip_tunnel",
    title: "Remove EoIP Tunnel Interface",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes an EoIP tunnel interface by name (`/interface eoip remove [find name=...]`)." +
      " Verifies existence via count-only before removal and returns a not-found message if the interface does not exist." +
      " This is destructive and immediately severs the L2 bridge link using this tunnel." +
      " For GRE removal use remove_gre_tunnel; for IPIP use remove_ipip_tunnel; for VXLAN use remove_vxlan_tunnel.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing EoIP tunnel: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface eoip print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `EoIP tunnel '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `/interface eoip remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove EoIP tunnel: ${redactSecrets(result)}`;
      return `EoIP tunnel '${a.name}' removed successfully.`;
    },
  }),

  // ── VXLAN — `/interface vxlan` ────────────────────────────────────────────
  defineTool({
    name: "create_vxlan_tunnel",
    title: "Create VXLAN Tunnel Interface",
    annotations: WRITE,
    description:
      "Creates a VXLAN (Virtual Extensible LAN) L2 overlay interface (`/interface vxlan`)." +
      " Use to build scalable L2 overlays across L3 networks — the VNI (VXLAN Network Identifier) scopes the broadcast domain, suited for multi-tenant or data-centre scenarios." +
      " VXLAN is an open standard and works with non-MikroTik peers; for MikroTik-proprietary L2 tunnels use create_eoip_tunnel;" +
      " for L3-only encapsulation use create_gre_tunnel or create_ipip_tunnel." +
      " RouterOS 7.18+ defaults to UDP port 4789. Earlier versions use 8472. VNI must match on all participating VTEPs." +
      " Returns the created interface detail including name, VNI, port, and run-time status.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      ...vxlanOptions.schema,
      name: interfaceName("Name for the new VXLAN interface, e.g. 'vxlan1'"),
      vni: z.number().int().min(1).max(16777215).describe("VXLAN Network Identifier (VNI)"),
      port: portNumber()
        .optional()
        .describe("UDP port (4789 since 7.18, previously 8472, inherited on copy)"),
      ...vxlanUnderlay,
      mac_address: z.string().optional().describe("MAC address of the VXLAN interface"),
      arp: Arp.optional().describe("Address Resolution Protocol mode for the interface"),
      allow_fast_path: z
        .boolean()
        .optional()
        .describe("Allow FastPath processing for this interface"),
      mtu: mtuBytes().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Creating VXLAN tunnel: name=${a.name}, vni=${a.vni}`);
      const builder = new Cmd("/interface vxlan add")
        .set("name", a.name)
        .set("vni", a.vni)
        .opt("port", a.port)
        .opt("local-address", a.local_address)
        .opt("interface", a.interface)
        .opt("group", a.group)
        .opt("vteps-ip-version", a.vteps_ip_version)
        .opt("mac-address", a.mac_address)
        .opt("arp", a.arp)
        .bool("allow-fast-path", a.allow_fast_path)
        .opt("mtu", a.mtu)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      const cmd = await appendVxlanOptions(builder, a, ctx, !a.copy_from);
      if (typeof cmd === "string") return cmd;
      if (a.copy_from) return addVerifiedRow("/interface vxlan", cmd, ctx, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to create VXLAN tunnel: ${result}`;

      const details = await executeMikrotikCommand(
        `/interface vxlan print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return details.trim()
        ? `VXLAN tunnel created successfully:\n\n${details}`
        : "VXLAN tunnel creation completed but unable to verify.";
    },
  }),

  defineTool({
    name: "list_vxlan_tunnels",
    title: "List VXLAN Tunnel Interfaces",
    annotations: READ,
    description:
      "Lists all VXLAN interfaces (`/interface vxlan print`)." +
      " Use to inventory existing VXLAN overlays and check their VNI and UDP port assignments." +
      " Supports optional partial name filter via name_filter." +
      " For full detail on one interface use get_vxlan_tunnel; for EoIP tunnels use list_eoip_tunnels;" +
      " for GRE tunnels use list_gre_tunnels; for IPIP tunnels use list_ipip_tunnels." +
      " Returns name, VNI, port, local-address, MTU, and run-time status for each interface.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing VXLAN tunnels");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);

      const result = await executeMikrotikCommand(
        `/interface vxlan print${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No VXLAN tunnels found matching the criteria."
        : `VXLAN TUNNELS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_vxlan_tunnel",
    title: "Get VXLAN Tunnel Interface Detail",
    annotations: READ,
    description:
      "Fetches full detail for a single VXLAN interface by name (`/interface vxlan print detail where name=...`)." +
      " Use to inspect the VNI, UDP port, local-address, source interface, MTU, and status of one VXLAN interface." +
      " For a summary list of all VXLAN interfaces use list_vxlan_tunnels." +
      " For EoIP detail use get_eoip_tunnel; for GRE detail use get_gre_tunnel; for IPIP detail use get_ipip_tunnel." +
      " Returns the complete property set for the named interface, or a not-found message.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting VXLAN tunnel details: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/interface vxlan print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return isEmpty(result)
        ? `VXLAN tunnel '${a.name}' not found.`
        : `VXLAN TUNNEL DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_vxlan_tunnel",
    title: "Update VXLAN Tunnel Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing VXLAN overlay interface (`/interface vxlan set [find name=...]`) — " +
      "change VNI, port, local-address, interface, group, MTU, allow-fast-path, max-fdb-size, " +
      "mac-address, arp, comment, or disabled state.",
    inputSchema: {
      ...vxlanOptions.schema,
      name: z.string().describe("Current name of the VXLAN interface to update"),
      new_name: interfaceName("Optional new name for the VXLAN interface").optional(),
      vni: z.number().int().min(1).max(16777215).optional(),
      port: portNumber().optional(),
      ...vxlanUnderlay,
      mac_address: z.string().optional(),
      arp: Arp.optional(),
      allow_fast_path: z.boolean().optional(),
      mtu: mtuBytes().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      ctx.info(`Updating VXLAN tunnel: name=${a.name}`);
      const builder = new Cmd(`/interface vxlan set [find name=${quoted(a.name)}]`)
        .opt("name", a.new_name)
        .opt("vni", a.vni)
        .opt("port", a.port)
        .opt("local-address", a.local_address)
        .opt("interface", a.interface)
        .opt("group", a.group)
        .opt("vteps-ip-version", a.vteps_ip_version)
        .opt("mac-address", a.mac_address)
        .opt("arp", a.arp)
        .bool("allow-fast-path", a.allow_fast_path)
        .opt("mtu", a.mtu)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      const options = await appendVxlanOptions(builder, a, ctx, false);
      if (typeof options === "string") return options;
      const cmd = options.unset(a.unset).build();

      if (cmd === `/interface vxlan set [find name=${quoted(a.name)}]`) {
        return "No updates specified.";
      }

      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update VXLAN tunnel: ${result}`;

      const finalName = a.new_name ?? a.name;
      const details = await executeMikrotikCommand(
        `/interface vxlan print detail where name=${quoted(finalName)}`,
        ctx,
      );
      return isEmpty(details)
        ? `VXLAN tunnel '${a.name}' not found.`
        : `VXLAN tunnel updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_vxlan_tunnel",
    title: "Remove VXLAN Tunnel Interface",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes a VXLAN interface by name (`/interface vxlan remove [find name=...]`)." +
      " Verifies existence via count-only before removal and returns a not-found message if the interface does not exist." +
      " This is destructive and immediately severs all L2 overlay traffic using this VNI endpoint." +
      " For EoIP removal use remove_eoip_tunnel; for GRE use remove_gre_tunnel; for IPIP use remove_ipip_tunnel.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing VXLAN tunnel: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface vxlan print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `VXLAN tunnel '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `/interface vxlan remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove VXLAN tunnel: ${result}`;
      return `VXLAN tunnel '${a.name}' removed successfully.`;
    },
  }),
];
