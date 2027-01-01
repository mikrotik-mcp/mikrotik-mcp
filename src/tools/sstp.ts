/** SSTP VPN (TLS) — `/interface sstp-server` + `/interface sstp-client`. */
import { tlsVersionError, isRouterOS725OrLater } from "../core/routeros-v6";
import { SstpPfs, sstpServerMtu, pppMtu, pppMrru, pppKeepalive } from "./_interface-options";
import { addSelectors, addVpnClient } from "./_create-rule";
import { z } from "zod";
import { interfaceName, tlsVersion, portNumber, routeDistance } from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  yesno,
  whereClause,
  looksLikeError,
  isEmpty,
  splitHostPort,
  Cmd,
  quoted,
} from "../core/routeros";
import { redactSecrets } from "../utils";
import { projectedRows } from "./_projected-rows";

const clientCiphers = z
  .enum([
    "aes256-sha",
    "aes256-gcm-sha384",
    "aes256-sha,aes256-gcm-sha384",
    "aes256-gcm-sha384,aes256-sha",
  ])
  .optional();

const Pfs = z
  .union([z.boolean(), SstpPfs])
  .optional()
  .describe("Perfect Forward Secrecy. Use required to reject sessions without PFS.");

export const sstpTools: ToolModule = [
  defineTool({
    name: "get_sstp_server",
    title: "Get SSTP Server Configuration",
    annotations: READ,
    description:
      "Read the global SSTP server listener settings (`/interface sstp-server server print`) — enabled state, TLS certificate, TCP port, authentication methods, default PPP profile, TLS version, and client-certificate verification flag. " +
      "Use this to inspect the server-side VPN endpoint before making changes. " +
      "To modify these settings use `set_sstp_server`. " +
      "For outbound SSTP client tunnel interfaces use `list_sstp_clients`. " +
      "Returns the full singleton server block.",
    async handler(_a, ctx) {
      ctx.info("Getting SSTP server configuration");
      const result = await executeMikrotikCommand("/interface sstp-server server print", ctx);
      return isEmpty(result) ? "No SSTP server configuration found." : `SSTP SERVER:\n\n${result}`;
    },
  }),

  defineTool({
    name: "set_sstp_server",
    title: "Set SSTP Server Configuration",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Configure the global SSTP server listener (`/interface sstp-server server set`) — accepts/rejects incoming TLS VPN connections on this router. " +
      "Use to enable the server, bind a TLS certificate, change the TCP port, restrict authentication methods (comma-separated, e.g. `'mschap2,mschap1'`), set the default PPP profile, choose a minimum or exact TLS version, or enforce client certificate verification. " +
      "This is a singleton write that modifies the server block, not a client interface. " +
      "To read the current server config use `get_sstp_server`. " +
      "To create outbound SSTP tunnels (this router dials out) use `create_sstp_client`; for L2TP outbound use `create_l2tp_client`, for OpenVPN use `create_ovpn_client`, for PPTP use `create_pptp_client`. " +
      "Returns the updated server block on success.",
    inputSchema: {
      enabled: z.boolean().optional(),
      default_profile: z.string().optional(),
      authentication: z.string().optional().describe("Comma-separated, e.g. 'mschap2,mschap1'"),
      certificate: z.string().optional().describe("TLS certificate name"),
      port: portNumber().optional(),
      tls_version: tlsVersion.optional(),
      verify_client_certificate: z.boolean().optional(),
      pfs: Pfs,
      ciphers: z
        .array(z.enum(["aes256-sha", "aes256-gcm-sha384"]))
        .min(1)
        .max(2)
        .optional(),
      force_aes: z.boolean().optional().describe("Require clients to use AES ciphers"),
      max_mtu: sstpServerMtu.optional().describe("Maximum transmission unit"),
      max_mru: sstpServerMtu.optional().describe("Maximum receive unit"),
      mrru: pppMrru.optional(),
      keepalive_timeout: pppKeepalive.optional(),
    },
    async handler(a, ctx) {
      if (a.force_aes !== undefined && (await isRouterOS725OrLater(ctx)))
        return "Error: Use ciphers to select SSTP server suites on this version.";
      const tlsError = await tlsVersionError(ctx, a.tls_version, "vpn");
      if (tlsError) return tlsError;
      ctx.info("Configuring SSTP server");
      const cmd = new Cmd("/interface sstp-server server set")
        .bool("enabled", a.enabled)
        .opt("default-profile", a.default_profile)
        .opt("authentication", a.authentication)
        .opt("certificate", a.certificate)
        .opt("port", a.port)
        .opt("tls-version", a.tls_version)
        .bool("verify-client-certificate", a.verify_client_certificate)
        .opt("pfs", typeof a.pfs === "boolean" ? yesno(a.pfs) : a.pfs)
        .opt("ciphers", a.ciphers?.join(","))
        .bool("force-aes", a.force_aes)
        .opt("max-mtu", a.max_mtu)
        .opt("max-mru", a.max_mru)
        .opt("mrru", a.mrru)
        .opt("keepalive-timeout", a.keepalive_timeout)
        .build();

      if (cmd === "/interface sstp-server server set") return "No updates specified.";

      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to configure SSTP server: ${result}`;

      const details = await executeMikrotikCommand("/interface sstp-server server print", ctx);
      return `SSTP server configured successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "create_sstp_client",
    title: "Create SSTP Client Interface",
    annotations: WRITE,
    description:
      "Create an outbound SSTP client tunnel interface (`/interface sstp-client add`) so this router dials out to a remote SSTP server over TLS. " +
      "Use when this device must act as a VPN client, not the VPN server — for server-side settings use `set_sstp_server`. " +
      "`connect_to` is the remote server address (IP or DNS name); the TCP port is separate. " +
      "You may pass the port in `port` or inline as `host:port` in `connect_to` (it is split out " +
      "automatically — RouterOS rejects a port embedded in connect-to). SSTP defaults to 443. " +
      "For L2TP outbound tunnels use `create_l2tp_client`, for OpenVPN use `create_ovpn_client`, for PPTP use `create_pptp_client`. " +
      "Returns the verified interface ID. Omit password only for a new disabled client.",
    inputSchema: {
      copy_from: addSelectors.copy_from.describe(
        "Stable source .id. Set disabled=true. Supply a new password. Copies verify the server certificate.",
      ),
      add_sni: z.boolean().optional(),
      verify_server_address_from_certificate: z.boolean().optional(),
      proxy_port: portNumber().optional(),
      ciphers: clientCiphers,

      name: interfaceName("Name for the new SSTP client interface"),
      connect_to: z
        .string()
        .describe("Remote SSTP server address (IP or DNS name; host:port also accepted)"),
      port: portNumber().optional().describe("TCP port (default 443 if omitted)"),
      user: z.string(),
      password: z.string().min(1).optional().describe("Required for copies and enabled clients."),
      profile: z.string().optional(),
      certificate: z.string().optional().describe("Client TLS certificate name"),
      verify_server_certificate: z.boolean().optional(),
      authentication: z.string().optional().describe("Comma-separated, e.g. 'mschap2,mschap1'"),
      tls_version: tlsVersion.optional(),
      pfs: Pfs,
      add_default_route: z.boolean().optional(),
      default_route_distance: routeDistance()
        .optional()
        .describe("Distance of the auto-added default route"),
      dial_on_demand: z
        .boolean()
        .optional()
        .describe("Connect only when traffic is sent over the tunnel"),
      max_mtu: pppMtu.optional().describe("Maximum transmission unit"),
      max_mru: pppMtu.optional().describe("Maximum receive unit"),
      mrru: pppMrru.optional(),
      keepalive_timeout: pppKeepalive.optional(),
      http_proxy: z.string().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Creating SSTP client: name=${a.name}, connect_to=${a.connect_to}`);
      // RouterOS sstp-client takes the address and port as separate parameters;
      // an inline `host:port` in connect-to is rejected, so split it out. An
      // explicit `port` argument takes precedence over an inline one.
      const tlsError = await tlsVersionError(ctx, a.tls_version, "vpn");
      if (tlsError) return tlsError;
      const { host, port } = splitHostPort(a.connect_to);
      const cmd = new Cmd("/interface sstp-client add")
        .set("name", a.name)
        .set("connect-to", host)
        .opt("port", a.port ?? port)
        .set("user", a.user)
        .opt("password", a.password)
        .opt("profile", a.profile)
        .opt("certificate", a.certificate)
        .bool(
          "verify-server-certificate",
          a.verify_server_certificate ?? (a.copy_from ? true : undefined),
        )
        .opt("authentication", a.authentication)
        .opt("tls-version", a.tls_version)
        .opt("pfs", typeof a.pfs === "boolean" ? yesno(a.pfs) : a.pfs)
        .bool("add-default-route", a.add_default_route)
        .opt("default-route-distance", a.default_route_distance)
        .bool("dial-on-demand", a.dial_on_demand)
        .opt("max-mtu", a.max_mtu)
        .opt("max-mru", a.max_mru)
        .opt("mrru", a.mrru)
        .opt("keepalive-timeout", a.keepalive_timeout)
        .bool("add-sni", a.add_sni)
        .bool(
          "verify-server-address-from-certificate",
          a.verify_server_address_from_certificate ?? (a.copy_from ? true : undefined),
        )
        .opt("proxy-port", a.proxy_port)
        .opt("ciphers", a.ciphers)
        .opt("http-proxy", a.http_proxy)
        .opt("comment", a.comment)
        // `.bool` (not `.flag`) so `disabled=false` emits an explicit
        // `disabled=no` — otherwise the parameter is omitted and the new
        // interface can come up disabled, the opposite of what was asked.
        .bool("disabled", a.disabled);

      if (a.copy_from) {
        if (
          a.verify_server_certificate === false ||
          a.verify_server_address_from_certificate === false
        )
          return "Error: Verify the server certificate when copying a TLS client.";
      }
      return addVpnClient("/interface sstp-client", cmd, ctx, a);
    },
  }),

  defineTool({
    name: "update_sstp_client",
    title: "Update SSTP Client Port or Ciphers",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Update only the port or ciphers of one existing SSTP client by exact name. May reconnect the tunnel. Verify alternate access first. Preserves credentials and omitted settings.",
    inputSchema: {
      name: z.string().min(1),
      port: portNumber().optional(),
      ciphers: clientCiphers,
    },
    async handler(a, ctx) {
      if (a.port === undefined && a.ciphers === undefined) return "Error: Provide port or ciphers.";
      const read = (key: "name" | ".id", value: string) =>
        projectedRows(
          new Cmd("/interface sstp-client print"),
          [".id", "name", "port", "ciphers"],
          ctx,
          new Cmd("where").set(key, value),
        );
      const rows = await read("name", a.name);
      const id = rows?.[0]?.[".id"];
      if (rows?.length !== 1 || rows[0].name !== a.name || !id || !/^\*[0-9a-f]+$/i.test(id))
        return "Error: Cannot identify one SSTP client by name.";
      const cmd = new Cmd("/interface sstp-client set")
        .set("numbers", id)
        .opt("port", a.port)
        .opt("ciphers", a.ciphers);
      const reply = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(reply)) return "Error: RouterOS rejected the SSTP client update.";
      const after = await read(".id", id);
      const sorted = (v?: string) => v?.split(/[;,]/).sort().join(",");
      if (
        after?.length !== 1 ||
        after[0][".id"] !== id ||
        after[0].name !== a.name ||
        !after[0].port ||
        !after[0].ciphers ||
        after[0].port !== String(a.port ?? rows[0].port) ||
        sorted(after[0].ciphers) !== sorted(a.ciphers ?? rows[0].ciphers)
      )
        return "Error: SSTP update unconfirmed. Inspect get_sstp_client before retrying.";
      return JSON.stringify(after[0]);
    },
  }),
  defineTool({
    name: "list_sstp_clients",
    title: "List SSTP Client Interfaces",
    annotations: READ,
    description:
      "List all outbound SSTP client tunnel interfaces (`/interface sstp-client print`), optionally narrowed by partial name match via `name_filter`. " +
      "Use to discover existing SSTP tunnels and their connection status before creating or removing one. " +
      "Passwords are redacted in the output. " +
      "For full detail on a single client use `get_sstp_client` with the interface name. " +
      "To inspect the inbound SSTP server config use `get_sstp_server`. " +
      "Returns a summary list of all matching SSTP client entries.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing SSTP clients");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);

      const result = await executeMikrotikCommand(
        `/interface sstp-client print${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No SSTP clients found matching the criteria."
        : `SSTP CLIENTS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "get_sstp_client",
    title: "Get SSTP Client Interface Detail",
    annotations: READ,
    description:
      "Return full detail for one SSTP client interface (`/interface sstp-client print detail where name=...`) by interface name — includes status, remote server address, TLS certificate, PPP profile, and connection options; passwords are redacted. " +
      "Use when you need the complete property set for a single tunnel rather than the summary list. " +
      "Use `list_sstp_clients` first to discover valid interface names. " +
      "For the inbound server configuration use `get_sstp_server`. " +
      "Returns the full detail block for the named interface, or a not-found message.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting SSTP client details: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/interface sstp-client print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return isEmpty(result)
        ? `SSTP client '${a.name}' not found.`
        : `SSTP CLIENT DETAILS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "remove_sstp_client",
    title: "Remove SSTP Client Interface",
    annotations: DESTRUCTIVE,
    description:
      "Permanently delete an SSTP client tunnel interface (`/interface sstp-client remove [find name=...]`) by interface name. " +
      "First verifies the interface exists (count-only check), then removes it; the tunnel is torn down immediately and the action is irreversible. " +
      "Use `list_sstp_clients` to confirm the interface name before calling this tool. " +
      "For L2TP, OpenVPN, or PPTP client interfaces see their respective tool scopes (`create_l2tp_client`, `create_ovpn_client`, `create_pptp_client`). " +
      "To deactivate the interface without deleting it use `disable_sstp_client` (re-activate with `enable_sstp_client`). " +
      "Returns a confirmation message on success or a not-found message if the name does not exist.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing SSTP client: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface sstp-client print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `SSTP client '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `/interface sstp-client remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove SSTP client: ${result}`;
      return `SSTP client '${a.name}' removed successfully.`;
    },
  }),

  defineTool({
    name: "enable_sstp_client",
    title: "Enable SSTP Client Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Enables a disabled SSTP client interface (`/interface sstp-client enable [find name=...]`), " +
      "causing the router to dial out and attempt the TLS connection to the remote SSTP server. " +
      "Use to activate a tunnel that was created disabled or stopped with `disable_sstp_client`. " +
      "For L2TP/PPTP/OpenVPN tunnels use their own enable tools. " +
      "Identifies the interface by name — create one with `create_sstp_client`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Enabling SSTP client: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface sstp-client print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `SSTP client '${a.name}' not found.`;
      const result = await executeMikrotikCommand(
        `/interface sstp-client enable [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to enable SSTP client: ${result}`;
      return `SSTP client '${a.name}' enabled successfully.`;
    },
  }),

  defineTool({
    name: "disable_sstp_client",
    title: "Disable SSTP Client Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Disables an active SSTP client interface (`/interface sstp-client disable [find name=...]`), " +
      "tearing down the tunnel without removing its configuration. " +
      "Use to temporarily stop a tunnel while preserving its settings for later reuse. " +
      "To re-enable use `enable_sstp_client`; to permanently remove use `remove_sstp_client`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Disabling SSTP client: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface sstp-client print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `SSTP client '${a.name}' not found.`;
      const result = await executeMikrotikCommand(
        `/interface sstp-client disable [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to disable SSTP client: ${result}`;
      return `SSTP client '${a.name}' disabled successfully.`;
    },
  }),
];
