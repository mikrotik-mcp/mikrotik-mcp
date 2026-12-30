/** OpenVPN (OVPN) — `/interface ovpn-server` + `/interface ovpn-client`. RouterOS 7 supports UDP + TCP. */
import { monitorHelp, monitorOptions, readMonitor, hasMonitorOptions } from "./_monitor";
import { prepareRename, replacementName } from "./_checked-write";
import { tlsVersionError, routerOSVersion, isRouterOS6, legacyPrint } from "../core/routeros-v6";
import { tunnelMacError } from "./ipv6-tunnels";
import { peerDnsOptions, ovpnMtu, pppKeepalive } from "./_interface-options";
import { cliOptions } from "./_cli-options";
import { addSelectors, copyVpnRow } from "./_create-rule";
import { z } from "zod";
import { interfaceName, tlsVersion, portNumber, unsetProperties } from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  whereClause,
  looksLikeError,
  isEmpty,
  containsRawParserError,
  Cmd,
  quoted,
} from "../core/routeros";
import { redactSecrets } from "../utils";
import {
  listOpenVpnSessions,
  disconnectOpenVpnSession,
  disconnectOpenVpnInput,
} from "../core/openvpn-sessions";
import { AnalyzeOpenVpnUsageSchema, analyzeOpenVpnUsage } from "../core/openvpn-analytics";

const serverOptions = cliOptions({
  "ipv6-prefix-len": z.int().min(1).max(128),
  "keepalive-timeout": pppKeepalive,
  "push-routes": z.string().max(1400),
  "push-routes-ipv6": z.string(),
  "reneg-sec": z.int().min(0).max(4294967295),
  "tun-server-ipv6": z.ipv6(),
  "user-auth-method": z.enum(["pap", "mschap2"]),
  vrf: z.string().trim().min(1),
});
const clientOptions = cliOptions({
  certificate: z.string().trim().min(1),
  password: z.string().max(1000),
  cipher: z.enum([
    "aes128-cbc",
    "aes128-gcm",
    "aes192-cbc",
    "aes192-gcm",
    "aes256-cbc",
    "aes256-gcm",
    "blowfish128",
    "null",
  ]),
  auth: z.enum(["sha1", "md5", "sha256", "sha384", "sha512", "null"]),
  "tls-version": tlsVersion,
  mode: z.enum(["ip", "ethernet"]),
  "mac-address": z.mac(),
  "disconnect-notify": z.boolean(),
});
const serverRoutingFields = {
  ...serverOptions.schema,
  enable_tun_ipv6: z.boolean().optional().describe("Allow IPv6 tunneling in IP (TUN) mode"),
  redirect_gateway: z
    .enum(["disabled", "def1", "ipv6", "def1,ipv6"])
    .optional()
    .describe(
      "Push default routes to clients for IPv4 (def1), IPv6, both (def1,ipv6), or neither (disabled)",
    ),
};

export const openvpnTools: ToolModule = [
  defineTool({
    name: "list_ovpn_bindings",
    title: "List static inbound OpenVPN bindings",
    annotations: READ,
    description:
      "Read static per-user /interface ovpn-server interfaces separately from listeners and dynamic sessions.",
    inputSchema: { user: z.string().min(1).optional() },
    async handler(a, ctx) {
      const cmd = new Cmd("/interface ovpn-server print detail show-ids where !dynamic");
      if (a.user) cmd.raw("and").set("user", a.user);
      const rows = await executeMikrotikCommand(
        (await isRouterOS6(ctx)) ? legacyPrint(cmd.build()) : cmd.build(),
        ctx,
      );
      if (looksLikeError(rows))
        return { isError: true, text: "Failed to list static OpenVPN bindings." };
      return isEmpty(rows) ? "No static OpenVPN bindings." : rows;
    },
  }),
  defineTool({
    name: "add_ovpn_binding",
    title: "Add a static inbound OpenVPN binding",
    annotations: WRITE,
    description:
      "Bind one named static inbound OpenVPN interface to an existing user. Checks for duplicate interface names and user bindings. Does not change listener settings.",
    inputSchema: {
      name: interfaceName("Static interface name"),
      user: z.string().trim().min(1),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      const scope = "/interface ovpn-server";
      for (const check of [
        new Cmd("/interface print count-only where").set("name", a.name),
        new Cmd(`${scope} print count-only where !dynamic and`).set("user", a.user),
      ]) {
        const count = (await executeMikrotikCommand(check.build(), ctx)).trim();
        if (count !== "0")
          return {
            isError: true,
            text: /^[1-9]\d*$/.test(count)
              ? "Duplicate interface name or static user binding."
              : "Could not verify uniqueness. No change made.",
          };
      }
      const cmd = new Cmd(`${scope} add`)
        .set("name", a.name)
        .set("user", a.user)
        .opt("comment", a.comment);
      const out = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(out)) return { isError: true, text: "OpenVPN binding rejected." };
      const verify = new Cmd(`${scope} print count-only where !dynamic and`)
        .set("name", a.name)
        .set("user", a.user);
      if ((await executeMikrotikCommand(verify.build(), ctx)).trim() !== "1")
        return {
          isError: true,
          text: "Binding creation unverified. Inspect list_ovpn_bindings before retrying.",
        };
      return `Static OpenVPN binding ${a.name} created.`;
    },
  }),
  defineTool({
    name: "analyze_ovpn_usage",
    title: "Analyze OpenVPN Usage & Session Accounting",
    annotations: READ,
    description:
      "`analyze_ovpn_usage` requires RouterOS 7 with :serialize. Compute exact OpenVPN historical and live usage, traffic (download, upload, total bytes), session durations, connection counts, client source IPs (`caller_id`), assigned internal tunnel IPs (`address`), and IP geolocation/ISP metadata (`country`, `city`, `asn_organization`, `asn`, `country_code` via local City and ASN databases) across any time window or filter set. " +
      "Automatically collects RouterOS User Manager accounting (`/user-manager session`), live OpenVPN connections (`/ppp active where service=ovpn` + `<ovpn-*>` interface byte counters), local history, and cached local City and ASN databases GeoIP/ASN lookups in a single workflow, then performs all aggregations deterministically in TypeScript: " +
      "(1) all-users grand totals, daily breakdown, and country/city/ISP distributions, (2) per-user aggregated totals, traffic shares, averages, peak sessions, unique client IPs, assigned tunnel IPs, countries/cities/ISPs, and per-source-IP traffic & duration breakdown, (3) per-user-per-day connection counts, byte/duration totals, IPs, and locations, and (4) paginated per-connection details showing exact download, upload, duration, client source IP, assigned tunnel IP, country, city, and `asn_organization`. " +
      "Supports filtering by `from`/`to` dates or timestamps, `date` (single day), `days` (lookback window, default 7), `all_time`, `user`/`users` (exact or substring), `caller_id` (client public IP), `address` (tunnel IP), `country`, `city`, `asn_organization`/`isp`/`asn`, `status` (`all`/`active`/`closed`), `terminate_cause`, `exclude_zero_traffic`, and minimum bytes/duration.",
    inputSchema: AnalyzeOpenVpnUsageSchema.shape,
    async handler(a, ctx) {
      if (await isRouterOS6(ctx))
        return {
          isError: true,
          text: "OpenVPN usage analytics requires RouterOS 7 with :serialize.",
        };
      const { report, text } = await analyzeOpenVpnUsage(a, ctx);
      return { text, structuredContent: report as unknown as Record<string, unknown> };
    },
  }),
  defineTool({
    name: "list_ovpn_sessions",
    title: "List Active OpenVPN Connections",
    annotations: READ,
    description:
      "Read currently connected OpenVPN users on an explicit router, including assigned IP, caller address, uptime, encoding and RADIUS status. Reads only /ppp active where service=ovpn; does not read secrets, historical sessions, or outbound clients. Returns structured JSON and short-lived disconnect tokens for individual sessions. A cached read is at most two seconds old; errors are not an empty list.",
    inputSchema: {},
    async handler(_a, ctx) {
      return JSON.stringify(await listOpenVpnSessions(ctx));
    },
  }),
  defineTool({
    name: "disconnect_ovpn_session",
    title: "Disconnect One OpenVPN Connection",
    annotations: DESTRUCTIVE,
    description:
      "Disconnect exactly one observed OpenVPN connection after explicit operator approval. First list_ovpn_sessions on the same explicit router, then supply its fresh disconnectToken. Rechecks internal ID, session ID, username, addresses and uptime before removal, then verifies absence. Does not disable or delete the account; clients can reconnect and PPP on-down hooks may run. Can interrupt your own management tunnel. Unknown outcomes must be reconciled by reading again, never automatically retried. Not available during Safe Mode.",
    inputSchema: disconnectOpenVpnInput.shape,
    async handler(a, ctx) {
      return JSON.stringify(await disconnectOpenVpnSession(a, ctx));
    },
  }),
  defineTool({
    name: "get_ovpn_server",
    title: "Get OpenVPN Server Configuration",
    annotations: READ,
    description:
      "`get_ovpn_server` — READ / get / show / inspect the OpenVPN (OVPN) server settings and status" +
      " (`/interface ovpn-server server print`) — the singleton inbound-server instance: whether it is" +
      " enabled/running, certificate, auth/cipher algorithms, port, protocol, netmask, mode, max_mtu," +
      " default_profile, require_client_certificate. Use set_ovpn_server to modify these settings. For" +
      " outbound OVPN tunnels to a remote server use list_ovpn_clients or get_ovpn_client. For other VPN" +
      " tunnel types use create_l2tp_client, create_pptp_client, or create_sstp_client. Returns the full" +
      " server parameter block or a not-found message.",
    async handler(_a, ctx) {
      ctx.info("Getting OpenVPN server configuration");
      const result = await executeMikrotikCommand("/interface ovpn-server server print", ctx);
      return isEmpty(result)
        ? "No OpenVPN server configuration found."
        : `OPENVPN SERVER:\n\n${result}`;
    },
  }),

  defineTool({
    name: "set_ovpn_server",
    title: "Configure OpenVPN Server",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Apply settings to a single OpenVPN server (`/interface ovpn-server server set`). On RouterOS 7.17+ exactly one listener must exist. Use update_ovpn_server to select by name. This tool" +
      " enables or disables the inbound server, sets the TLS certificate, auth algorithms" +
      " (comma-separated, e.g. 'sha256,sha1'), cipher suites (e.g. 'aes256-cbc,aes256-gcm')," +
      " TCP/UDP port, protocol (RouterOS 7 supports both tcp and udp), ip or ethernet mode," +
      " netmask, max_mtu, default_profile, enable_tun_ipv6, redirect_gateway and client certificate" +
      " requirements. To read current settings use get_ovpn_server. For outbound OVPN tunnels use" +
      " create_ovpn_client. Returns the updated server parameter block on success.",
    inputSchema: {
      enabled: z.boolean().optional(),
      ...serverRoutingFields,
      certificate: z.string().optional(),
      auth: z.string().optional().describe("Comma-separated, e.g. 'sha256,sha1'"),
      cipher: z.string().optional().describe("Comma-separated, e.g. 'aes256-cbc,aes256-gcm'"),
      netmask: z.number().int().min(0).max(32).optional(),
      mode: z.enum(["ip", "ethernet"]).optional(),
      port: portNumber().optional(),
      protocol: z.enum(["tcp", "udp"]).optional(),
      tls_version: tlsVersion.optional().describe("Accepted TLS version"),
      default_profile: z.string().optional(),
      require_client_certificate: z.boolean().optional(),
      max_mtu: ovpnMtu.optional(),
    },
    async handler(a, ctx) {
      const tlsError = await tlsVersionError(ctx, a.tls_version, "vpn");
      if (tlsError) return tlsError;
      ctx.info("Configuring OpenVPN server");

      const version = await routerOSVersion(ctx.device);
      const multi = version && (version.major > 7 || (version.major === 7 && version.minor >= 17));
      let target: string | undefined;
      if (multi) {
        const id = (
          await executeMikrotikCommand(":put [/interface ovpn-server server find]", ctx)
        ).trim();
        if (!/^\*[0-9a-f]+$/i.test(id))
          return {
            isError: true,
            text: "Expected exactly one OpenVPN server. Use add_ovpn_server or update_ovpn_server by name.",
          };
        target = id;
      }
      // Keep the requested settings identical across both toggle syntaxes.
      const params = () =>
        serverOptions
          .append(new Cmd("/interface ovpn-server server set"), a)
          .opt("numbers", target)
          .opt("certificate", a.certificate)
          .opt("auth", a.auth)
          .opt("cipher", a.cipher)
          .opt("netmask", a.netmask)
          .opt("mode", a.mode)
          .opt("port", a.port)
          .opt("protocol", a.protocol)
          .opt("tls-version", a.tls_version)
          .opt("default-profile", a.default_profile)
          .bool("require-client-certificate", a.require_client_certificate)
          .bool("enable-tun-ipv6", a.enable_tun_ipv6)
          .opt("redirect-gateway", a.redirect_gateway)
          .opt("max-mtu", a.max_mtu);

      // RouterOS 7.17 replaced this menu's legacy `enabled` property with an
      // (inverted) `disabled` one as part of multi-server support, so the old
      // `enabled=yes` is rejected as a parser error on 7.17+. Send the modern
      // `disabled` form first and fall back to `enabled` only when an older
      // device's parser rejects it.
      const single = version && !multi;
      const cmd = single
        ? params().bool("enabled", a.enabled).build()
        : params()
            .bool("disabled", a.enabled === undefined ? undefined : !a.enabled)
            .build();

      if (cmd === new Cmd("/interface ovpn-server server set").opt("numbers", target).build())
        return "No updates specified.";

      let result = await executeMikrotikCommand(cmd, ctx);
      if (!single && a.enabled !== undefined && containsRawParserError(result)) {
        const legacy = params().bool("enabled", a.enabled).build();
        result = await executeMikrotikCommand(legacy, ctx);
      }
      if (looksLikeError(result)) return `Failed to configure OpenVPN server: ${result}`;

      const details = await executeMikrotikCommand("/interface ovpn-server server print", ctx);
      return `OpenVPN server configured successfully:\n\n${details}`;
    },
  }),

  // ── Multi-server model (RouterOS 7.17+) ───────────────────────────────────
  // 7.17 turned `/interface ovpn-server server` from a single selector-less
  // entry into a list of NAMED server instances. These tools manage those named
  // instances; the legacy get_ovpn_server/set_ovpn_server above still drive the
  // selector-less form on older devices and single-server setups.

  defineTool({
    name: "add_ovpn_server",
    title: "Add Named OpenVPN Server",
    annotations: WRITE,
    description:
      "Add a named inbound OpenVPN server instance (`/interface ovpn-server server add`) — the" +
      " RouterOS 7.17+ multi-server model, where several OVPN servers can run side by side, each on" +
      " its own port/certificate/profile. Provide a unique name; port defaults to 1194. Supports" +
      " protocol (tcp/udp), ip or ethernet mode, certificate, auth/cipher algorithm lists, netmask," +
      " max_mtu, default_profile, mac_address (ethernet mode), enable_tun_ipv6, redirect_gateway" +
      " and require_client_certificate. For the legacy single-server menu on older RouterOS" +
      " use set_ovpn_server. To remove a" +
      " named server use remove_ovpn_server; to list them use list_ovpn_servers. For outbound tunnels" +
      " use create_ovpn_client. Returns the created server's detail including its name.",
    inputSchema: {
      copy_from: addSelectors.copy_from.describe(
        "Stable source .id. Set disabled=true. Supply an unused mac_address. Specify the destination port.",
      ),
      name: interfaceName("Unique name for the new OpenVPN server instance"),
      ...serverRoutingFields,
      port: portNumber()
        .optional()
        .describe(
          "Defaults to 1194 for fresh instances. Copies inherit the client port or require an explicit server port.",
        ),
      protocol: z.enum(["tcp", "udp"]).optional(),
      mode: z.enum(["ip", "ethernet"]).optional(),
      netmask: z.number().int().min(0).max(32).optional(),
      mac_address: z.string().optional().describe("Server MAC for ethernet mode"),
      certificate: z.string().optional(),
      auth: z.string().optional().describe("Comma-separated, e.g. 'sha256,sha1'"),
      cipher: z.string().optional().describe("Comma-separated, e.g. 'aes256-cbc,aes256-gcm'"),
      tls_version: tlsVersion.optional().describe("Accepted TLS version"),
      max_mtu: ovpnMtu.optional(),
      default_profile: z.string().optional(),
      require_client_certificate: z.boolean().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      const tlsError = await tlsVersionError(ctx, a.tls_version, "vpn");
      if (tlsError) return tlsError;
      ctx.info(`Adding OpenVPN server: name=${a.name}`);
      const builder = new Cmd("/interface ovpn-server server add")
        .set("name", a.name)
        .opt("port", a.port ?? (a.copy_from ? undefined : 1194))
        .opt("protocol", a.protocol)
        .opt("mode", a.mode)
        .opt("netmask", a.netmask)
        .opt("mac-address", a.mac_address)
        .opt("certificate", a.certificate)
        .opt("auth", a.auth)
        .opt("cipher", a.cipher)
        .opt("tls-version", a.tls_version)
        .opt("max-mtu", a.max_mtu)
        .opt("default-profile", a.default_profile)
        .bool("require-client-certificate", a.require_client_certificate)
        .bool("enable-tun-ipv6", a.enable_tun_ipv6)
        .opt("redirect-gateway", a.redirect_gateway)
        .opt("comment", a.comment)
        // `.bool` so `disabled=false` emits an explicit `disabled=no` rather than
        // omitting it (which can leave the new interface/server disabled).
        .bool("disabled", a.disabled);
      serverOptions.append(builder, a);

      if (a.copy_from) {
        if (!a.disabled) return "Error: Stage copies with disabled=true.";
        if (!a.port) return "Error: Specify the destination listener port.";
        const macError = await tunnelMacError(ctx, a.mac_address, "mac_address", true);
        if (macError) return macError;
        return copyVpnRow("/interface ovpn-server server", builder, ctx, a.copy_from, a.name);
      }
      const result = await executeMikrotikCommand(builder.build(), ctx);
      if (containsRawParserError(result)) {
        return (
          "Failed to add OpenVPN server: this RouterOS build does not support named OpenVPN" +
          " server instances (the multi-server model requires RouterOS 7.17+). Use set_ovpn_server" +
          ` to configure the single legacy server instead.\n\n${result}`
        );
      }
      if (looksLikeError(result)) return `Failed to add OpenVPN server: ${result}`;

      const details = await executeMikrotikCommand(
        `/interface ovpn-server server print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return details.trim()
        ? `OpenVPN server '${a.name}' added successfully:\n\n${details}`
        : "OpenVPN server creation completed but unable to verify.";
    },
  }),

  defineTool({
    name: "list_ovpn_servers",
    title: "List Named OpenVPN Servers",
    annotations: READ,
    description:
      "`list_ovpn_servers` — READ / list / show / inspect all named OpenVPN server instances" +
      " (`/interface ovpn-server server print detail`) on the RouterOS 7.17+ multi-server model," +
      " optionally filtered by partial name (name_filter). Returns each server's name, port, protocol," +
      " certificate, profile and disabled state. Pass a name_filter to fetch one server's full detail" +
      " (this doubles as get-by-name). The `.id`/name values feed update_ovpn_server," +
      " remove_ovpn_server, enable_ovpn_server and disable_ovpn_server. For the legacy single-server" +
      " menu use get_ovpn_server; for outbound tunnels use list_ovpn_clients.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing OpenVPN servers");
      if (await isRouterOS6(ctx)) {
        if (a.name_filter) return "No named OpenVPN servers on RouterOS 6.";
        const server = await executeMikrotikCommand("/interface ovpn-server server print", ctx);
        return `LEGACY OPENVPN SERVER:\n${server}`;
      }
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      const result = await executeMikrotikCommand(
        `/interface ovpn-server server print detail${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No named OpenVPN servers found (the device may use the legacy single-server menu — try get_ovpn_server)."
        : `OPENVPN SERVERS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_ovpn_server",
    title: "Update Named OpenVPN Server",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modify a named OpenVPN server instance (`/interface ovpn-server server set [find name=...]`) on" +
      " the RouterOS 7.17+ multi-server model — change port, protocol, mode, certificate, auth/cipher," +
      " netmask, max_mtu, default_profile, mac_address, enable_tun_ipv6, redirect_gateway," +
      " comment or require_client_certificate without recreating it. To toggle only the enabled" +
      " state use enable_ovpn_server / disable_ovpn_server." +
      " To create a server use add_ovpn_server; to remove one use remove_ovpn_server. For the legacy" +
      " single-server menu use set_ovpn_server. Returns the updated server's detail.",
    inputSchema: {
      new_name: replacementName,
      unset: unsetProperties,
      name: z.string().describe("Existing OpenVPN server instance name"),
      ...serverRoutingFields,
      port: portNumber().optional(),
      protocol: z.enum(["tcp", "udp"]).optional(),
      mode: z.enum(["ip", "ethernet"]).optional(),
      netmask: z.number().int().min(0).max(32).optional(),
      mac_address: z.string().optional(),
      certificate: z.string().optional(),
      auth: z.string().optional(),
      cipher: z.string().optional(),
      tls_version: tlsVersion.optional().describe("Accepted TLS version"),
      max_mtu: ovpnMtu.optional(),
      default_profile: z.string().optional(),
      require_client_certificate: z.boolean().optional(),
      disabled: z.boolean().optional(),
      comment: z.string().optional(),
    },
    async handler(a, ctx) {
      const tlsError = await tlsVersionError(ctx, a.tls_version, "vpn");
      if (tlsError) return tlsError;
      ctx.info(`Updating OpenVPN server: name=${a.name}`);
      const rename = await prepareRename("/interface ovpn-server server", a, ctx);
      if (typeof rename === "string") return rename;
      const base =
        rename?.base ?? `/interface ovpn-server server set [find name=${quoted(a.name)}]`;
      const builder = new Cmd(base)
        .opt("name", a.new_name)
        .opt("port", a.port)
        .opt("protocol", a.protocol)
        .opt("mode", a.mode)
        .opt("netmask", a.netmask)
        .opt("mac-address", a.mac_address)
        .opt("certificate", a.certificate)
        .opt("auth", a.auth)
        .opt("cipher", a.cipher)
        .opt("tls-version", a.tls_version)
        .opt("max-mtu", a.max_mtu)
        .opt("default-profile", a.default_profile)
        .bool("require-client-certificate", a.require_client_certificate)
        .bool("enable-tun-ipv6", a.enable_tun_ipv6)
        .opt("redirect-gateway", a.redirect_gateway)
        .bool("disabled", a.disabled)
        .opt("comment", a.comment)
        .unset(a.unset);
      const cmd = serverOptions.append(builder, a).build();

      if (cmd === base) return "No updates specified.";
      if (rename) return rename.write(cmd);

      const count = await executeMikrotikCommand(
        `/interface ovpn-server server print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `OpenVPN server '${a.name}' not found.`;

      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update OpenVPN server: ${result}`;

      const details = await executeMikrotikCommand(
        `/interface ovpn-server server print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `OpenVPN server '${a.name}' updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_ovpn_server",
    title: "Remove Named OpenVPN Server",
    annotations: DESTRUCTIVE,
    description:
      "Permanently delete a named OpenVPN server instance (`/interface ovpn-server server remove" +
      " [find name=...]`) on the RouterOS 7.17+ multi-server model — verifies existence with a" +
      " count-only check before deleting. Use list_ovpn_servers to confirm the name. To stop a server" +
      " without deleting it use disable_ovpn_server. This does not touch the legacy single-server menu" +
      " (use set_ovpn_server with enabled=false for that) or any OVPN clients. Returns a success or" +
      " not-found message.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing OpenVPN server: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface ovpn-server server print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `OpenVPN server '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `/interface ovpn-server server remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove OpenVPN server: ${result}`;
      return `OpenVPN server '${a.name}' removed successfully.`;
    },
  }),

  defineTool({
    name: "enable_ovpn_server",
    title: "Enable Named OpenVPN Server",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Enable a disabled named OpenVPN server instance (`/interface ovpn-server server enable" +
      " [find name=...]`) on the RouterOS 7.17+ multi-server model, so it starts accepting clients." +
      " Use list_ovpn_servers to confirm the name. To deactivate use disable_ovpn_server; to delete" +
      " use remove_ovpn_server. For the legacy single-server menu use set_ovpn_server with" +
      " enabled=true. Returns a success or error message.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Enabling OpenVPN server: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface ovpn-server server print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `OpenVPN server '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `/interface ovpn-server server enable [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to enable OpenVPN server: ${result}`;
      return `OpenVPN server '${a.name}' enabled successfully.`;
    },
  }),

  defineTool({
    name: "disable_ovpn_server",
    title: "Disable Named OpenVPN Server",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Disable an active named OpenVPN server instance (`/interface ovpn-server server disable" +
      " [find name=...]`) on the RouterOS 7.17+ multi-server model, stopping it without deleting its" +
      " configuration. Use list_ovpn_servers to confirm the name. To re-activate use" +
      " enable_ovpn_server; to delete use remove_ovpn_server. For the legacy single-server menu use" +
      " set_ovpn_server with enabled=false. Returns a success or error message.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Disabling OpenVPN server: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface ovpn-server server print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `OpenVPN server '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `/interface ovpn-server server disable [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to disable OpenVPN server: ${result}`;
      return `OpenVPN server '${a.name}' disabled successfully.`;
    },
  }),

  defineTool({
    name: "create_ovpn_client",
    title: "Create OpenVPN Client Interface",
    annotations: WRITE,
    description:
      "Create an outbound OpenVPN client tunnel (`/interface ovpn-client add`) that connects this" +
      " router to a remote OpenVPN server — use this to bring up a VPN uplink on a new interface." +
      " Provide a unique interface name and the remote server address (connect_to); port defaults to" +
      " 1194. Requires a user and supports password or certificate auth, cipher/auth algorithm overrides," +
      " ip or ethernet mode, tcp or udp protocol, and optional add_default_route. For other outbound" +
      " VPN tunnel types use create_l2tp_client, create_pptp_client, or create_sstp_client. For" +
      " inbound OVPN server configuration use set_ovpn_server. Returns the created interface detail" +
      " including its name.",
    inputSchema: {
      copy_from: addSelectors.copy_from.describe(
        "Stable source .id. Set disabled=true. Supply a new password. Supply an unused mac_address. Copies verify the server certificate.",
      ),
      name: interfaceName("Name for the new OpenVPN client interface"),
      connect_to: z.string().describe("Remote OpenVPN server address"),
      port: portNumber()
        .optional()
        .describe(
          "Defaults to 1194 for fresh instances. Copies inherit the client port or require an explicit server port.",
        ),
      user: z.string().trim().min(1),
      ...clientOptions.schema,
      ...peerDnsOptions.schema,
      protocol: z.enum(["tcp", "udp"]).optional(),
      max_mtu: ovpnMtu.optional(),
      profile: z.string().optional(),
      add_default_route: z.boolean().optional(),
      route_nopull: z.boolean().optional().describe("Ignore routes pushed by the server"),
      verify_server_certificate: z.boolean().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      const tlsError = await tlsVersionError(ctx, a.tls_version, "vpn");
      if (tlsError) return tlsError;
      ctx.info(`Creating OpenVPN client: name=${a.name}, connect_to=${a.connect_to}`);
      const builder = new Cmd("/interface ovpn-client add")
        .set("name", a.name)
        .set("connect-to", a.connect_to)
        .opt("port", a.port ?? (a.copy_from ? undefined : 1194))
        .set("user", a.user)
        .opt("protocol", a.protocol)
        .opt("max-mtu", a.max_mtu)
        .opt("profile", a.profile)
        .bool("add-default-route", a.add_default_route)
        .bool("route-nopull", a.route_nopull)
        .bool(
          "verify-server-certificate",
          a.verify_server_certificate ?? (a.copy_from ? true : undefined),
        )
        .opt("comment", a.comment)
        // `.bool` so `disabled=false` emits an explicit `disabled=no` rather than
        // omitting it (which can leave the new interface/server disabled).
        .bool("disabled", a.disabled);
      clientOptions.append(builder, a);
      peerDnsOptions.append(builder, a);

      if (a.copy_from) {
        if (!a.disabled) return "Error: Stage copies with disabled=true.";
        if (!a.user.trim() || !a.password || !a.connect_to.trim())
          return "Error: Supply the destination, user and replacement password for the copy.";
        if (a.verify_server_certificate === false)
          return "Error: Verify the server certificate when copying a TLS client.";
        const macError = await tunnelMacError(ctx, a.mac_address, "mac_address", true);
        if (macError) return macError;
        return copyVpnRow("/interface ovpn-client", builder, ctx, a.copy_from, a.name);
      }
      const result = await executeMikrotikCommand(builder.build(), ctx);
      if (looksLikeError(result))
        return `Failed to create OpenVPN client: ${redactSecrets(result)}`;

      const details = await executeMikrotikCommand(
        `/interface ovpn-client print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return details.trim()
        ? `OpenVPN client created successfully:\n\n${redactSecrets(details)}`
        : "OpenVPN client creation completed but unable to verify.";
    },
  }),

  defineTool({
    name: "list_ovpn_clients",
    title: "List OpenVPN Client Interfaces",
    annotations: READ,
    description:
      "`list_ovpn_clients` — READ / list / show / inspect / enumerate all OpenVPN (OVPN) client" +
      " interfaces (`/interface ovpn-client print`) and whether each tunnel is running/connected," +
      " optionally filtered by partial interface name (name_filter). Returns each client's name," +
      " running status, remote server (connect-to), port, mode and user. Use this to read existing OVPN" +
      " uplinks and their status before calling get_ovpn_client, enable_ovpn_client," +
      " disable_ovpn_client, or remove_ovpn_client. For inbound server settings use get_ovpn_server." +
      " For L2TP, PPTP, or SSTP tunnels use the respective tools." +
      " Returns a redacted table of all matching OVPN client interfaces.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing OpenVPN clients");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);

      const result = await executeMikrotikCommand(
        `/interface ovpn-client print${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No OpenVPN clients found matching the criteria."
        : `OPENVPN CLIENTS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "get_ovpn_client",
    title: "Get OpenVPN Client Interface Detail",
    annotations: READ,
    description:
      "`get_ovpn_client` — READ / get / show / inspect one OpenVPN (OVPN) client interface's full" +
      " detail and running status by name (`/interface ovpn-client print detail where name=...`):" +
      " running/connected state, remote server (connect-to), port, mode, user, profile, certificate," +
      " cipher and auth. Use list_ovpn_clients first to enumerate available interface names. For the" +
      " inbound OVPN server settings use get_ovpn_server. Returns the full interface detail with" +
      " secrets redacted, or a not-found message if the name does not exist.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting OpenVPN client details: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/interface ovpn-client print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return isEmpty(result)
        ? `OpenVPN client '${a.name}' not found.`
        : `OPENVPN CLIENT DETAILS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "remove_ovpn_client",
    title: "Remove OpenVPN Client Interface",
    annotations: DESTRUCTIVE,
    description:
      "Permanently delete a named OpenVPN client interface (`/interface ovpn-client remove" +
      " [find name=...]`) — verifies existence with a count-only check before deleting. Use" +
      " list_ovpn_clients to confirm the interface name. To temporarily stop the tunnel without" +
      " deleting its config use disable_ovpn_client. Does not affect the inbound OVPN server —" +
      " use set_ovpn_server with enabled=false to stop that. Returns a success or not-found message.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing OpenVPN client: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface ovpn-client print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `OpenVPN client '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `/interface ovpn-client remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove OpenVPN client: ${result}`;
      return `OpenVPN client '${a.name}' removed successfully.`;
    },
  }),

  defineTool({
    name: "enable_ovpn_client",
    title: "Enable OpenVPN Client Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Enable a previously disabled OpenVPN client interface by name (`/interface ovpn-client" +
      " enable [find name=...]`), causing it to initiate its tunnel connection. Use list_ovpn_clients" +
      " to confirm the interface name. To deactivate without removing use disable_ovpn_client; to" +
      " permanently delete use remove_ovpn_client. Does not affect the inbound OVPN server — use" +
      " set_ovpn_server with enabled=true for that. Returns a success or error message.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Enabling OpenVPN client: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/interface ovpn-client enable [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to enable OpenVPN client: ${result}`;
      return `OpenVPN client '${a.name}' enabled successfully.`;
    },
  }),

  defineTool({
    name: "disable_ovpn_client",
    title: "Disable OpenVPN Client Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Disable an active OpenVPN client interface by name (`/interface ovpn-client disable" +
      " [find name=...]`), dropping the tunnel without deleting its configuration. Use" +
      " list_ovpn_clients to confirm the interface name. To re-activate use enable_ovpn_client; to" +
      " permanently delete use remove_ovpn_client. Does not affect the inbound OVPN server — use" +
      " set_ovpn_server with enabled=false for that. Returns a success or error message.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Disabling OpenVPN client: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/interface ovpn-client disable [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to disable OpenVPN client: ${result}`;
      return `OpenVPN client '${a.name}' disabled successfully.`;
    },
  }),
  defineTool({
    name: "monitor_ovpn_client",
    title: "Monitor an OpenVPN Client",
    annotations: READ,
    description: `Read live /interface ovpn-client monitor data for a named outbound OpenVPN client, including status and negotiated connection details. Use get_ovpn_client for configuration or list_ovpn_sessions for inbound clients.${
      monitorHelp
    }`,
    inputSchema: {
      ...monitorOptions,
      name: interfaceName("Existing OpenVPN client interface name"),
    },
    async handler(a, ctx) {
      if (hasMonitorOptions(a)) return readMonitor("/interface/ovpn-client", a, ctx);
      const find = new Cmd("find").set("name", a.name).build();
      const count = new Cmd("/interface ovpn-client print count-only where")
        .set("name", a.name)
        .build();
      if ((await executeMikrotikCommand(count, ctx)).trim() !== "1")
        return "Error: Could not identify a unique OpenVPN client.";
      const cmd = new Cmd("/interface ovpn-client monitor").raw(`[${find}]`).raw("once");
      const result = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 10000 });
      if (looksLikeError(result) || isEmpty(result))
        return "Error: No OpenVPN client status available.";
      return redactSecrets(result);
    },
  }),
  defineTool({
    name: "update_ovpn_client",

    title: "Edit an existing OpenVPN client",
    annotations: DESTRUCTIVE,
    description:
      "Update one OpenVPN client by exact name. Supports credentials, certificate, TLS version, cipher, endpoint, port, protocol, MTU, PPP profile, route flags, DNS, certificate verification, disabled state, rename and comment. Only supplied settings change. Only comment can be unset. Changes may interrupt connectivity. Confirm explicitly.",
    inputSchema: {
      new_name: interfaceName(
        "Replacement interface name. Verify references before renaming.",
      ).optional(),
      disabled: z.boolean().optional(),
      name: interfaceName("Existing OpenVPN client name"),
      confirm: z.boolean(),
      unset: unsetProperties,
      comment: z.string().optional(),
      connect_to: z.string().trim().min(1).optional(),
      port: portNumber().optional(),
      protocol: z.enum(["tcp", "udp"]).optional(),
      max_mtu: ovpnMtu.optional(),
      profile: z.string().min(1).optional(),
      add_default_route: z.boolean().optional(),
      route_nopull: z.boolean().optional(),
      ...peerDnsOptions.schema,
      ...clientOptions.schema,
      user: z.string().trim().min(1).optional(),
      verify_server_certificate: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (!a.confirm) return "Error: Confirm this change first.";
      if (a.unset?.some((k: string) => k !== "comment" || a.comment !== undefined))
        return "Error: Only comment can be cleared, without also setting it.";
      const tlsError = await tlsVersionError(ctx, a.tls_version, "vpn");
      if (tlsError) return tlsError;
      const rename = await prepareRename("/interface ovpn-client", a, ctx);
      if (typeof rename === "string") return rename;
      const find = new Cmd("find").set("name", a.name).build();
      const cmd = rename
        ? new Cmd(rename.base)
        : new Cmd("/interface ovpn-client set").raw(`[${find}]`);
      const before = cmd.build();
      cmd.opt("name", a.new_name).bool("disabled", a.disabled);
      if (a.comment !== undefined) cmd.set("comment", a.comment);
      if (a.connect_to !== undefined) cmd.set("connect-to", a.connect_to);
      if (a.port !== undefined) cmd.set("port", a.port);
      if (a.protocol !== undefined) cmd.set("protocol", a.protocol);
      if (a.max_mtu !== undefined) cmd.set("max-mtu", a.max_mtu);
      if (a.profile !== undefined) cmd.set("profile", a.profile);
      if (a.add_default_route !== undefined) cmd.bool("add-default-route", a.add_default_route);
      if (a.route_nopull !== undefined) cmd.bool("route-nopull", a.route_nopull);
      cmd.opt("user", a.user);
      clientOptions.append(cmd, a);
      peerDnsOptions.append(cmd, a);
      if (a.verify_server_certificate !== undefined)
        cmd.bool("verify-server-certificate", a.verify_server_certificate);
      cmd.unset(a.unset);
      if (cmd.build() === before) return "Error: No changes requested.";
      if (rename) return rename.write(cmd.build());
      const count = new Cmd("/interface ovpn-client print count-only where")
        .set("name", a.name)
        .build();
      if ((await executeMikrotikCommand(count, ctx)).trim() !== "1")
        return "Error: Expected one existing OpenVPN client.";

      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return "Error: RouterOS rejected the OpenVPN client change.";
      return "Update accepted. Check the OpenVPN client with get_ovpn_client.";
    },
  }),
];
