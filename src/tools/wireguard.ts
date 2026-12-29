/**
 * WireGuard interfaces and peers — `/interface wireguard` and `/interface wireguard peers`.
 *
 * Covers interface CRUD plus enable/disable, peer CRUD plus enable/disable, and a
 * pure config-text generator (`generate_wireguard_client_config`) that never
 * touches the device.
 */
import { z } from "zod";
import { routerOSDurationNanos } from "../core/routeros-time";
import { addSelectors, addVerifiedRow, copyVpnRow } from "./_create-rule";
import { isRouterOS725OrLater } from "../core/routeros-v6";
import { redactSecrets } from "../utils/redact-secrets";
import type { ToolContext } from "../core/context";
import { interfaceName, portNumber, unsetProperties } from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  unsetFragments,
  whereClause,
  quoteValue,
  looksLikeError,
  isEmpty,
  Cmd,
  quoted,
} from "../core/routeros";
import { notFoundMessage, ruleResolver } from "./_resolve-rule-id";

/**
 * Peer ids drift: removing any peer renumbers the row positions below it, and a
 * `.id` is reassigned over time. Resolve `peer_id` to a concrete `.id` right
 * before use so the write and its verification read address the same peer —
 * `set <N>` takes a bare number as a row position while `where .id=<N>` matches
 * nothing, so the unresolved form edited one peer and reported another.
 */
const resolvePeerId = ruleResolver("/interface wireguard peers");

const peerNotFound = (id: string): string =>
  notFoundMessage("WireGuard peer", id, "list_wireguard_peers");

export const wireguardMtu = z
  .union([z.int().min(0).max(65536), z.literal("auto")])
  .describe("MTU in bytes. Use auto or 0 for automatic sizing.");
export const clientMtu = z
  .int()
  .min(0)
  .max(4294967295)
  .describe(
    "MTU in generated client configuration on RouterOS 7.25+. Use a size supported by the client and path. Zero clears it.",
  );
const peerPort = z.number().int().min(0).max(65535);
// CHR truncates fractional keepalives, so a subsecond value would silently disable them.
function validKeepalive(value: string) {
  const nanos = routerOSDurationNanos(value);
  return nanos !== null && nanos <= 65_535_000_000_000n && nanos % 1_000_000_000n === 0n;
}
export const wireguardKeepalive = z
  .string()
  .trim()
  .min(1)
  .max(128, { abort: true })
  .refine(validKeepalive, "Keepalive must be a whole number of seconds from 0 to 65535.")
  .describe("Whole seconds from 0 to 65535, e.g. 25, 25s or 00:00:25. Zero disables keepalive.");

/** Even a comment or state toggle clears the generated client's port on CHR 7.26rc4. */
export async function preservePeerPort(ctx: ToolContext, id: string, set: string, legacy = set) {
  if (!(await isRouterOS725OrLater(ctx))) return legacy;
  const read = new Cmd("/interface wireguard peers get")
    .set("number", id)
    .set("value-name", "client-listen-port");
  return `:local clientPort [${read.build()}]; :if ([:typeof $clientPort]="num") do={ ${set} client-listen-port=$clientPort } else={ ${set} }`;
}

async function writeWireGuard(cmd: string, ctx: ToolContext) {
  if (!/(?:private-key|preshared-key)=/.test(cmd)) return executeMikrotikCommand(cmd, ctx);
  try {
    const reply = await executeMikrotikCommand(cmd, ctx);
    if (!looksLikeError(reply)) return reply;
  } catch {
    // Transport errors may contain the entire command.
  }
  return "failure: WireGuard key write unconfirmed. Verify state before retrying.";
}

const peerListFields = [
  "name",
  "comment",
  "interface",
  "disabled",
  "public-key",
  "allowed-address",
  "endpoint-address",
  "endpoint-port",
  "current-endpoint-address",
  "current-endpoint-port",
  "last-handshake",
  "rx",
  "tx",
];

export const wireguardTools: ToolModule = [
  // ── WireGuard Interface Management ────────────────────────────────────────
  defineTool({
    name: "create_wireguard_interface",
    title: "Create WireGuard Interface",
    annotations: WRITE,
    description:
      "Creates a WireGuard tunnel interface (`/interface wireguard`) — the local VPN endpoint" +
      " with a UDP listen port and private key. Use this to establish the server-side or site-to-site" +
      " WireGuard interface before adding remote peers with add_wireguard_peer." +
      " For IPsec tunnels use create_ipsec_peer; for L2TP use create_l2tp_client;" +
      " for OpenVPN use create_ovpn_client. Returns the created interface's detail including" +
      " its name and RouterOS-generated public key.",
    inputSchema: {
      copy_from: addSelectors.copy_from.describe(
        "Copy a stable .id with disabled=true and an unused listen_port. Omit private_key so the router generates a fresh key.",
      ),
      vrf: z.string().trim().min(1).optional(),

      name: interfaceName(
        "WireGuard interface name to create, e.g. 'wireguard-internal' (no spaces).",
      ),
      listen_port: portNumber().optional(),
      private_key: z.string().optional(),
      mtu: wireguardMtu.optional(),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Creating WireGuard interface: name=${a.name}`);
      const builder = new Cmd("/interface wireguard add")
        .set("name", a.name)
        .opt("listen-port", a.listen_port)
        .opt("private-key", a.private_key)
        .opt("vrf", a.vrf)
        .opt("mtu", a.mtu)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled);
      if (a.copy_from) {
        if (!a.disabled || !a.listen_port || a.private_key !== undefined)
          return "Error: Stage disabled with a new listen_port and omit private_key.";
        const port = new Cmd("/interface wireguard print count-only where").set(
          "listen-port",
          a.listen_port,
        );
        if ((await executeMikrotikCommand(port.build(), ctx)).trim() !== "0")
          return "Error: WireGuard listen port in use or unavailable.";
        builder.set("private-key", "");
        return copyVpnRow("/interface wireguard", builder, ctx, a.copy_from, a.name);
      }
      const cmd = builder.build();

      const result = await writeWireGuard(cmd, ctx);
      if (looksLikeError(result))
        return `Failed to create WireGuard interface: ${redactSecrets(result)}`;

      const details = await executeMikrotikCommand(
        `/interface wireguard print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return details.trim()
        ? `WireGuard interface created successfully:\n\n${redactSecrets(details)}`
        : "WireGuard interface created successfully.";
    },
  }),

  defineTool({
    name: "list_wireguard_interfaces",
    title: "List WireGuard Interfaces",
    annotations: READ,
    description:
      "`list_wireguard_interfaces` — READ / list / show / inspect all WireGuard tunnel interfaces" +
      " (`/interface wireguard print`). The go-to tool to read the current WireGuard state on a" +
      " device. Returns each interface's name, listen-port, public-key, MTU, and running/disabled" +
      " status. Filter by name substring (name_filter), disabled-only, or running-only." +
      " For one interface's full detail use get_wireguard_interface; for the peer table use" +
      " list_wireguard_peers; for interfaces AND peers in one call use get_wireguard_status.",
    inputSchema: {
      name_filter: z.string().optional(),
      disabled_only: z.boolean().default(false),
      running_only: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info("Listing WireGuard interfaces");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.disabled_only) filters.push("disabled=yes");
      if (a.running_only) filters.push("running=yes");

      const result = await executeMikrotikCommand(
        `/interface wireguard print${(await isRouterOS725OrLater(ctx)) ? " show-ids" : ""}${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No WireGuard interfaces found."
        : `WIREGUARD INTERFACES:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "get_wireguard_interface",
    title: "Get WireGuard Interface Details",
    annotations: READ,
    description:
      "`get_wireguard_interface` — READ / get / show the full detail of ONE WireGuard tunnel interface" +
      " (`/interface wireguard print detail`) looked up by name. Returns listen-port," +
      " public-key, MTU, running state, and comment. To list all interfaces use" +
      " list_wireguard_interfaces; for that interface's peers use list_wireguard_peers; for" +
      " interfaces AND peers in one call use get_wireguard_status.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting WireGuard interface details: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/interface wireguard print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return isEmpty(result)
        ? `WireGuard interface '${a.name}' not found.`
        : `WIREGUARD INTERFACE DETAILS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "get_wireguard_status",
    title: "Get WireGuard Status (Interfaces + Peers)",
    annotations: READ,
    description:
      "`get_wireguard_status` — READ the current WireGuard state on a device in ONE call: ALL tunnel" +
      " interfaces AND ALL peers together. Use this FIRST to inspect / show / check WireGuard before" +
      " changing anything (e.g. to read public keys, see which side initiates, or confirm the tunnel" +
      " is up). Interfaces report name, listen-port, public-key, MTU and running state; peers report" +
      " .id, interface, public-key, allowed-address, endpoint/current-endpoint, last-handshake time" +
      " and rx/tx bytes. Combines list_wireguard_interfaces + list_wireguard_peers; optionally filter" +
      " both to one interface with interface_filter.",
    inputSchema: {
      interface_filter: z
        .string()
        .optional()
        .describe("Limit to one interface name, e.g. 'wg-mesh'"),
    },
    async handler(a, ctx) {
      ctx.info("Reading WireGuard status (interfaces + peers)");
      const ifFilters = a.interface_filter ? [`name=${quoted(a.interface_filter)}`] : [];
      const peerFilters = a.interface_filter ? [`interface=${quoted(a.interface_filter)}`] : [];
      const interfaces = await executeMikrotikCommand(
        `/interface wireguard print${whereClause(ifFilters)}`,
        ctx,
      );
      const peers = await executeMikrotikCommand(
        `/interface wireguard peers print${whereClause(peerFilters)}`,
        ctx,
      );
      const ifBlock = isEmpty(interfaces) ? "(none)" : interfaces;
      const peerBlock = isEmpty(peers) ? "(none)" : peers;
      return `WIREGUARD INTERFACES:\n\n${redactSecrets(ifBlock)}\n\nWIREGUARD PEERS:\n\n${redactSecrets(peerBlock)}`;
    },
  }),

  defineTool({
    name: "update_wireguard_interface",
    title: "Update WireGuard Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies settings on an existing WireGuard tunnel interface (`/interface wireguard set [find name=]`)" +
      " — rename (new_name), change listen-port, rotate private-key, adjust MTU, or toggle disabled state." +
      " Only supplied fields are changed; omitted fields are left as-is." +
      " For updating remote peers use update_wireguard_peer." +
      " Returns the updated interface's detail.",
    inputSchema: {
      vrf: z.string().trim().min(1).optional(),

      unset: unsetProperties,
      name: z.string(),
      new_name: interfaceName().optional().describe("Rename the interface to this (no spaces)."),
      listen_port: portNumber().optional(),
      private_key: z.string().optional(),
      mtu: wireguardMtu.optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Updating WireGuard interface: name=${a.name}`);
      const base = `/interface wireguard set [find name=${quoted(a.name)}]`;
      const cmd = new Cmd(base)
        .opt("name", a.new_name)
        .opt("listen-port", a.listen_port)
        .opt("private-key", a.private_key)
        .opt("vrf", a.vrf)
        .opt("mtu", a.mtu)
        .raw(a.comment !== undefined ? `comment=${quoteValue(a.comment)}` : null)
        .bool("disabled", a.disabled)
        .unset(a.unset)
        .build();

      if (cmd === base) return "No updates specified.";

      const result = await writeWireGuard(cmd, ctx);
      if (looksLikeError(result))
        return `Failed to update WireGuard interface: ${redactSecrets(result)}`;

      const lookupName = a.new_name ? a.new_name : a.name;
      const details = await executeMikrotikCommand(
        `/interface wireguard print detail where name=${quoted(lookupName)}`,
        ctx,
      );
      return `WireGuard interface updated successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "remove_wireguard_interface",
    title: "Remove WireGuard Interface",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes a WireGuard tunnel interface (`/interface wireguard remove`) by name," +
      " together with every peer bound to it. Verifies existence first with count-only." +
      " For removing only a specific peer without touching the interface use remove_wireguard_peer." +
      " Reports how many peers were removed alongside the interface.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing WireGuard interface: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/interface wireguard print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `WireGuard interface '${a.name}' not found.`;

      // RouterOS does NOT cascade this: peers survive the removal of their
      // interface and are left pointing at a now-dead name, which then shows up
      // in `list_wireguard_peers` as a phantom row with a raw `*N` where the
      // interface name should be. Delete the peers FIRST — after the interface
      // is gone, `[find interface=...]` no longer matches them and the orphans
      // can only be cleaned up by internal .id.
      const peerCount = (
        await executeMikrotikCommand(
          `/interface wireguard peers print count-only where interface=${quoted(a.name)}`,
          ctx,
        )
      ).trim();
      if (peerCount !== "0" && !looksLikeError(peerCount)) {
        const peerResult = await executeMikrotikCommand(
          `/interface wireguard peers remove [find interface=${quoted(a.name)}]`,
          ctx,
        );
        if (looksLikeError(peerResult)) {
          return (
            `Failed to remove the peers bound to '${a.name}': ${peerResult}\n` +
            "The interface was NOT removed — removing it now would orphan those peers."
          );
        }
      }

      const result = await executeMikrotikCommand(
        `/interface wireguard remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result))
        return `Failed to remove WireGuard interface: ${redactSecrets(result)}`;
      const peers =
        peerCount === "0" ? "no peers were bound to it" : `${peerCount} peer(s) removed`;
      return `WireGuard interface '${a.name}' removed successfully (${peers}).`;
    },
  }),

  defineTool({
    name: "enable_wireguard_interface",
    title: "Enable WireGuard Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Enables a disabled WireGuard tunnel interface (`/interface wireguard enable`) by name," +
      " allowing it to accept and establish tunnel connections." +
      " For enabling a specific peer without affecting the interface use enable_wireguard_peer." +
      " To undo, use disable_wireguard_interface.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Enabling WireGuard interface: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/interface wireguard enable [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result))
        return `Failed to enable WireGuard interface: ${redactSecrets(result)}`;
      return `WireGuard interface '${a.name}' enabled successfully.`;
    },
  }),

  defineTool({
    name: "disable_wireguard_interface",
    title: "Disable WireGuard Interface",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Disables a WireGuard tunnel interface (`/interface wireguard disable`) by name," +
      " stopping all tunnel traffic through it without removing the interface or its peers." +
      " For disabling only a specific peer use disable_wireguard_peer." +
      " To re-enable use enable_wireguard_interface.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Disabling WireGuard interface: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/interface wireguard disable [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result))
        return `Failed to disable WireGuard interface: ${redactSecrets(result)}`;
      return `WireGuard interface '${a.name}' disabled successfully.`;
    },
  }),

  // ── WireGuard Peer Management ─────────────────────────────────────────────
  defineTool({
    name: "add_wireguard_peer",
    title: "Add WireGuard Peer",
    annotations: WRITE,
    description:
      "Adds a remote peer entry (`/interface wireguard peers add`) to an existing WireGuard interface" +
      " — associates a public key with allowed source/destination CIDRs and an optional remote endpoint." +
      " Use this for each client or remote site connecting to a WireGuard interface created with create_wireguard_interface." +
      " For IPsec peers use create_ipsec_peer." +
      " Returns the created peer's detail including its .id.\n\n" +
      "Notes:\n" +
      '  allowed_address: CIDR, comma-separated for multiple e.g. "10.0.0.2/32" or "10.0.0.0/24,192.168.0.0/24"\n' +
      '  endpoint_address: remote host IP or hostname e.g. "203.0.113.1" (omit for road-warrior clients that dial in)\n' +
      '  persistent_keepalive: seconds as string e.g. "25"',
    inputSchema: {
      copy_from: addSelectors.copy_from.describe(
        "Copy only a public-key peer without a stored private key. Supply a stable .id, disabled=true, a new name, public key, allowed addresses and a fresh preshared_key. Omit private_key. Review inherited endpoints and client settings.",
      ),
      client_allowed_address: z.string().trim().min(1).optional(),
      place_before: z
        .string()
        .regex(/^\*[0-9A-Fa-f]+$/)
        .optional(),

      interface: z.string(),
      public_key: z.string(),
      allowed_address: z
        .string()
        .describe(
          'CIDR, comma-separated for multiple e.g. "10.0.0.2/32" or "10.0.0.0/24,192.168.0.0/24"',
        ),
      endpoint_address: z
        .string()
        .optional()
        .describe('remote host IP or hostname e.g. "203.0.113.1"'),
      endpoint_port: peerPort.optional().describe("Remote port, or zero to clear."),
      preshared_key: z.string().optional(),
      persistent_keepalive: wireguardKeepalive.optional(),
      name: z.string().optional().describe("optional peer name label"),
      private_key: z
        .string()
        .optional()
        .describe("peer's private key (lets the router generate this peer's client config)"),
      responder: z
        .boolean()
        .optional()
        .describe("only respond to handshakes, never initiate (for road-warrior clients)"),
      client_address: z
        .string()
        .optional()
        .describe("client tunnel address(es) for the generated client config"),
      client_dns: z
        .string()
        .optional()
        .describe("DNS server(s) written into the generated client config"),
      client_endpoint: z
        .string()
        .optional()
        .describe("server endpoint host[:port] written into the generated client config"),
      client_keepalive: wireguardKeepalive
        .optional()
        .describe(
          "Client keepalive for the generated config. Whole seconds from 0 to 65535, e.g. 25s.",
        ),
      client_listen_port: peerPort
        .optional()
        .describe("listen-port written into the generated client config"),
      client_mtu: clientMtu.optional(),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      const publicKey = a.public_key.trim();
      if (!publicKey) return "A peer public key is required.";
      ctx.info(
        `Adding WireGuard peer: interface=${a.interface}, public_key=${publicKey.slice(0, 12)}...`,
      );
      const builder = new Cmd("/interface wireguard peers add")
        .set("interface", a.interface)
        .set("public-key", publicKey)
        .set("allowed-address", a.allowed_address)
        .opt("endpoint-address", a.endpoint_address)
        .opt("endpoint-port", a.endpoint_port)
        .opt("preshared-key", a.preshared_key)
        .opt("persistent-keepalive", a.persistent_keepalive)
        .opt("name", a.name)
        .opt("private-key", a.private_key)
        .bool("responder", a.responder)
        .opt("client-address", a.client_address)
        .opt("client-dns", a.client_dns)
        .opt("client-endpoint", a.client_endpoint)
        .opt("client-allowed-address", a.client_allowed_address)
        .opt("client-keepalive", a.client_keepalive)
        .opt("client-listen-port", a.client_listen_port)
        .opt("client-mtu", a.client_mtu)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled);
      if (a.copy_from) {
        if (
          !a.disabled ||
          !a.name?.trim() ||
          !a.interface.trim() ||
          !a.allowed_address.trim() ||
          !a.preshared_key?.trim() ||
          a.private_key !== undefined
        )
          return "Error: Stage disabled with an interface, name, allowed addresses and replacement preshared_key. Omit private_key.";
        const path = "/interface wireguard peers";
        const duplicate = new Cmd(`${path} print count-only where`)
          .set("name", a.name)
          .raw("or")
          .set("public-key", publicKey);
        if ((await executeMikrotikCommand(duplicate.build(), ctx)).trim() !== "0")
          return "Error: WireGuard peer name or public key in use or unavailable.";
        const findCreated = new Cmd(`${path} find where`)
          .set("interface", a.interface)
          .raw("and")
          .set("public-key", publicKey);
        // On 7.25.3 private-key=none on add overrides the supplied public-key.
        const source = new Cmd(`${path} print count-only where`)
          .set(".id", a.copy_from)
          .raw("and")
          .set("private-key", "");
        if ((await executeMikrotikCommand(source.build(), ctx)).trim() !== "1")
          return "Error: Select a peer without a stored private key.";
        findCreated.raw("and").set("private-key", "").raw("and disabled=yes");
        return addVerifiedRow(path, builder, ctx, {
          copy_from: a.copy_from,
          place_before: a.place_before,
          findCreated,
        }).catch(() => "Error: WireGuard peer copy unconfirmed. Verify state before retrying.");
      }
      const cmd = builder.opt("place-before", a.place_before).build();

      const result = await writeWireGuard(cmd, ctx);
      if (looksLikeError(result)) return `Failed to add WireGuard peer: ${redactSecrets(result)}`;

      const details = await executeMikrotikCommand(
        `/interface wireguard peers print detail where interface=${quoted(a.interface)} and public-key=${quoted(publicKey)}`,
        ctx,
      );
      return details.trim()
        ? `WireGuard peer added successfully:\n\n${redactSecrets(details)}`
        : "WireGuard peer added successfully.";
    },
  }),

  defineTool({
    name: "list_wireguard_peers",
    title: "List WireGuard Peers",
    annotations: READ,
    description:
      "`list_wireguard_peers` — READ / list / show / inspect all WireGuard peers" +
      " (`/interface wireguard peers print`). Use this to read which peers are configured and" +
      " whether the tunnel is up (handshake). Set key_free=true to identify peers by name and comment without requesting keys. Returns each peer's .id, interface, public-key," +
      " allowed-address, endpoint/current-endpoint, last-handshake time, and rx/tx byte counters." +
      " Filter by interface name (interface_filter) or disabled-only. For the interface table use" +
      " list_wireguard_interfaces; for one peer's full detail use get_wireguard_peer; for interfaces" +
      " AND peers in one call use get_wireguard_status. Use the .id from this output with" +
      " update_wireguard_peer, remove_wireguard_peer, enable_wireguard_peer, or disable_wireguard_peer.",
    inputSchema: {
      interface_filter: z.string().optional(),
      disabled_only: z.boolean().default(false),
      key_free: z
        .boolean()
        .optional()
        .describe(
          "Exclude keys and include responder and persistent-keepalive by peer ID. Unavailable means omitted or unsupported, never an assumed default.",
        ),
    },
    async handler(a, ctx) {
      ctx.info("Listing WireGuard peers");
      const base = a.key_free
        ? peerListFields.filter((field) => field !== "public-key")
        : peerListFields;
      const projection = a.key_free ? [...base, "persistent-keepalive", "responder"] : base;
      // as-value includes the internal item ID and does not truncate columns to the SSH terminal width.
      const fields = [".id", ...projection].map((field) => quoted(field)).join(";");
      async function list(columns: string[]) {
        const read = new Cmd("/interface wireguard peers print as-value").raw(
          `proplist=${columns.join(",")}`,
        );
        if (a.interface_filter || a.disabled_only) {
          read.raw("where");
          if (a.interface_filter) read.set("interface", a.interface_filter);
          if (a.disabled_only) read.set("disabled", "yes");
        }
        return executeMikrotikCommand(
          `:foreach peer in=[${read.build()}] do={ :foreach field in={${fields}} do={ :local value [:tostr ($peer->$field)]; :if ([:len $value]=0) do={ :put ($field . "=" . "unavailable") } else={ :put ($field . "=" . $value) } }; :put "" }`,
          ctx,
        );
      }
      // Older versions reject the entire property list when a field is unknown.
      const unsupported = /input does not match any value of value-name/i;
      let result = await list(projection).catch((error: unknown) => {
        if (!a.key_free || !unsupported.test(String(error))) throw error;
        return "input does not match any value of value-name";
      });
      if (a.key_free && unsupported.test(result)) result = await list(base);
      if (
        looksLikeError(result) ||
        (a.key_free && /(?:public|private|preshared)-key=/i.test(result))
      )
        return "Error: Unable to read WireGuard peer metadata.";
      return isEmpty(result)
        ? "No WireGuard peers found."
        : `WIREGUARD PEERS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "get_wireguard_peer",
    title: "Get WireGuard Peer Details",
    annotations: READ,
    description:
      "`get_wireguard_peer` — READ / get / show the full detail of ONE WireGuard peer" +
      " (`/interface wireguard peers print detail`) by its .id. Returns public-key, allowed-address," +
      " endpoint/current-endpoint, preshared-key presence, last-handshake time, and rx/tx bytes." +
      " To list all peers use list_wireguard_peers; for interfaces AND peers in one call use" +
      " get_wireguard_status.\n\n" +
      "Notes:\n" +
      '  peer_id: the .id from list_wireguard_peers, format "*N" or "N" e.g. "*2"',
    inputSchema: {
      peer_id: z.string().describe('"*N" or "N" from list output e.g. "*2"'),
    },
    async handler(a, ctx) {
      ctx.info(`Getting WireGuard peer details: peer_id=${a.peer_id}`);
      const id = await resolvePeerId(a.peer_id, ctx);
      if (!id) return peerNotFound(a.peer_id);
      const result = await executeMikrotikCommand(
        `/interface wireguard peers print detail where .id=${id}`,
        ctx,
      );
      return isEmpty(result)
        ? peerNotFound(a.peer_id)
        : `WIREGUARD PEER DETAILS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "update_wireguard_peer",
    title: "Update WireGuard Peer",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing WireGuard peer (`/interface wireguard peers set`) by its .id" +
      " — change allowed addresses, endpoint address/port, preshared key, keepalive interval, or disabled state." +
      " Only supplied fields are changed; omitted fields are left as-is." +
      " For updating the parent interface use update_wireguard_interface." +
      " Returns the updated peer's detail.\n\n" +
      "Notes:\n" +
      '  peer_id: the .id from list_wireguard_peers, format "*N" or "N" e.g. "*2"\n' +
      '  allowed_address: CIDR, comma-separated e.g. "10.0.0.2/32" or "10.0.0.0/24,192.168.0.0/24"\n' +
      '  persistent_keepalive: seconds as string e.g. "25"\n' +
      '  Pass "" for endpoint_address or preshared_key to clear them.',
    inputSchema: {
      client_allowed_address: z.string().trim().min(1).optional(),
      interface: z.string().trim().min(1).optional(),

      unset: unsetProperties,
      peer_id: z.string().describe('"*N" or "N" from list output e.g. "*2"'),
      public_key: z
        .string()
        .optional()
        .describe(
          "The peer's base64 public key — re-key a peer in place instead of removing and " +
            "re-adding it (which would lose the rest of its configuration).",
        ),
      allowed_address: z.string().optional(),
      endpoint_address: z.string().optional(),
      endpoint_port: peerPort.optional().describe("Remote port, or zero to clear."),
      preshared_key: z.string().optional(),
      persistent_keepalive: wireguardKeepalive.optional(),
      name: z.string().optional().describe("optional peer name label"),
      private_key: z
        .string()
        .optional()
        .describe("peer's private key (lets the router generate this peer's client config)"),
      responder: z.boolean().optional().describe("only respond to handshakes, never initiate"),
      client_address: z
        .string()
        .optional()
        .describe("client tunnel address(es) for the generated client config"),
      client_dns: z
        .string()
        .optional()
        .describe("DNS server(s) written into the generated client config"),
      client_endpoint: z
        .string()
        .optional()
        .describe("server endpoint host[:port] written into the generated client config"),
      client_keepalive: wireguardKeepalive
        .optional()
        .describe(
          "Client keepalive for the generated config. Whole seconds from 0 to 65535, e.g. 25s.",
        ),
      client_listen_port: z
        .union([peerPort, z.literal("")])
        .optional()
        .describe("Client listen port; empty string unsets it on RouterOS 7.25+"),
      client_mtu: clientMtu.optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const publicKey = a.public_key?.trim();
      if (a.public_key && !publicKey) return "A peer public key cannot contain only whitespace.";
      ctx.info(`Updating WireGuard peer: peer_id=${a.peer_id}`);
      const id = await resolvePeerId(a.peer_id, ctx);
      if (!id) return peerNotFound(a.peer_id);
      const base = `/interface wireguard peers set ${id}`;
      const cmd = new Cmd(base)
        .raw(publicKey !== undefined ? `public-key=${quoteValue(publicKey)}` : null)
        .raw(
          a.allowed_address !== undefined
            ? `allowed-address=${quoteValue(a.allowed_address)}`
            : null,
        )
        .raw(
          a.endpoint_address !== undefined
            ? a.endpoint_address === ""
              ? "!endpoint-address"
              : `endpoint-address=${quoteValue(a.endpoint_address)}`
            : null,
        )
        .opt("endpoint-port", a.endpoint_port)
        .raw(
          a.preshared_key !== undefined
            ? a.preshared_key === ""
              ? "!preshared-key"
              : `preshared-key=${quoteValue(a.preshared_key)}`
            : null,
        )
        .opt("persistent-keepalive", a.persistent_keepalive)
        .opt("name", a.name)
        .opt("private-key", a.private_key)
        .bool("responder", a.responder)
        .raw(
          a.client_address !== undefined
            ? a.client_address === ""
              ? "!client-address"
              : `client-address=${quoteValue(a.client_address)}`
            : null,
        )
        .raw(
          a.client_dns !== undefined
            ? a.client_dns === ""
              ? "!client-dns"
              : `client-dns=${quoteValue(a.client_dns)}`
            : null,
        )
        .raw(
          a.client_endpoint !== undefined
            ? a.client_endpoint === ""
              ? "!client-endpoint"
              : `client-endpoint=${quoteValue(a.client_endpoint)}`
            : null,
        )
        .opt("client-allowed-address", a.client_allowed_address)
        .opt("interface", a.interface)
        .opt("client-keepalive", a.client_keepalive)
        .raw(a.client_listen_port === "" ? "!client-listen-port" : null)
        .opt("client-listen-port", a.client_listen_port === "" ? undefined : a.client_listen_port)
        .opt("client-mtu", a.client_mtu)
        .raw(a.comment !== undefined ? `comment=${quoteValue(a.comment)}` : null)
        .bool("disabled", a.disabled)
        .unset(a.unset)
        .build();

      if (cmd === base) return "No updates specified.";

      const explicitPort =
        a.client_listen_port !== undefined ||
        unsetFragments(a.unset).includes("!client-listen-port");
      const result = await writeWireGuard(
        explicitPort ? cmd : await preservePeerPort(ctx, id, cmd),
        ctx,
      );
      if (looksLikeError(result))
        return `Failed to update WireGuard peer: ${redactSecrets(result)}`;

      const details = await executeMikrotikCommand(
        `/interface wireguard peers print detail where .id=${id}`,
        ctx,
      );
      return `WireGuard peer ${id} updated successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "remove_wireguard_peer",
    title: "Remove WireGuard Peer",
    annotations: DESTRUCTIVE,
    description:
      "Permanently removes a single WireGuard peer entry (`/interface wireguard peers remove`) by its .id." +
      " Verifies existence first with count-only. Leaves the parent WireGuard interface untouched." +
      " To remove the entire interface and all its peers use remove_wireguard_interface.\n\n" +
      "Notes:\n" +
      '  peer_id: the .id from list_wireguard_peers, format "*N" or "N" e.g. "*2"',
    inputSchema: {
      peer_id: z.string().describe('"*N" or "N" from list output e.g. "*2"'),
    },
    async handler(a, ctx) {
      ctx.info(`Removing WireGuard peer: peer_id=${a.peer_id}`);
      const id = await resolvePeerId(a.peer_id, ctx);
      if (!id) return peerNotFound(a.peer_id);

      // Capture what is about to be deleted so a drifted row position is
      // visible in the result rather than silently taking out a neighbour.
      const doomed = await executeMikrotikCommand(
        `/interface wireguard peers print detail where .id=${id}`,
        ctx,
      );
      const result = await executeMikrotikCommand(`/interface wireguard peers remove ${id}`, ctx);
      if (looksLikeError(result))
        return `Failed to remove WireGuard peer: ${redactSecrets(result)}`;
      return `WireGuard peer ${id} removed successfully. Removed entry was:\n\n${redactSecrets(doomed)}`;
    },
  }),

  defineTool({
    name: "enable_wireguard_peer",
    title: "Enable WireGuard Peer",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Enables a disabled WireGuard peer (`/interface wireguard peers enable`) by its .id," +
      " allowing traffic through that peer's tunnel without affecting the parent interface." +
      " For enabling the parent interface use enable_wireguard_interface." +
      " To undo, use disable_wireguard_peer.\n\n" +
      "Notes:\n" +
      '  peer_id: the .id from list_wireguard_peers, format "*N" or "N" e.g. "*2"',
    inputSchema: {
      peer_id: z.string().describe('"*N" or "N" from list output e.g. "*2"'),
    },
    async handler(a, ctx) {
      ctx.info(`Enabling WireGuard peer: peer_id=${a.peer_id}`);
      const id = await resolvePeerId(a.peer_id, ctx);
      if (!id) return peerNotFound(a.peer_id);
      const set = new Cmd("/interface wireguard peers set")
        .set("numbers", id)
        .bool("disabled", false);
      const result = await executeMikrotikCommand(
        await preservePeerPort(ctx, id, set.build(), `/interface wireguard peers enable ${id}`),
        ctx,
      );
      if (looksLikeError(result))
        return `Failed to enable WireGuard peer: ${redactSecrets(result)}`;
      return `WireGuard peer ${id} enabled successfully.`;
    },
  }),

  defineTool({
    name: "disable_wireguard_peer",
    title: "Disable WireGuard Peer",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Disables a WireGuard peer (`/interface wireguard peers disable`) by its .id," +
      " blocking tunnel traffic for that peer without removing it or affecting the parent interface." +
      " For disabling the parent interface use disable_wireguard_interface." +
      " To re-enable use enable_wireguard_peer.\n\n" +
      "Notes:\n" +
      '  peer_id: the .id from list_wireguard_peers, format "*N" or "N" e.g. "*2"',
    inputSchema: {
      peer_id: z.string().describe('"*N" or "N" from list output e.g. "*2"'),
    },
    async handler(a, ctx) {
      ctx.info(`Disabling WireGuard peer: peer_id=${a.peer_id}`);
      const id = await resolvePeerId(a.peer_id, ctx);
      if (!id) return peerNotFound(a.peer_id);
      const set = new Cmd("/interface wireguard peers set")
        .set("numbers", id)
        .bool("disabled", true);
      const result = await executeMikrotikCommand(
        await preservePeerPort(ctx, id, set.build(), `/interface wireguard peers disable ${id}`),
        ctx,
      );
      if (looksLikeError(result))
        return `Failed to disable WireGuard peer: ${redactSecrets(result)}`;
      return `WireGuard peer ${id} disabled successfully.`;
    },
  }),

  defineTool({
    name: "generate_wireguard_client_config",
    title: "Generate WireGuard Client Config File",
    annotations: READ,
    description:
      "Generates a standard wg0.conf client configuration file (`[Interface] + [Peer]` sections)" +
      " entirely from the provided keys and server endpoint — runs locally, never contacts the router." +
      " Use this after registering a client's public key with add_wireguard_peer to produce the config text" +
      " to distribute to that client." +
      " Returns the config text ready to save as /etc/wireguard/wg0.conf (Linux) or import into" +
      " the WireGuard app, with instructions for generating client keys and bringing the tunnel up.\n\n" +
      "Notes:\n" +
      '  allowed_ips: CIDRs routed through the tunnel by the client, default "0.0.0.0/0" (all IPv4 traffic; add ::/0 to also route IPv6)\n' +
      "  persistent_keepalive: seconds integer, default 25",
    inputSchema: {
      client_private_key: z.string(),
      client_address: z.string(),
      server_public_key: z.string(),
      server_endpoint: z.string(),
      server_port: portNumber().default(51820),
      allowed_ips: z.string().default("0.0.0.0/0"),
      dns: z.string().optional(),
      persistent_keepalive: z.number().int().min(0).max(65535).default(25),
    },
    async handler(a, ctx) {
      ctx.info("Generating WireGuard client configuration");

      const lines = [
        "[Interface]",
        `PrivateKey = ${a.client_private_key}`,
        `Address = ${a.client_address}`,
      ];

      if (a.dns) lines.push(`DNS = ${a.dns}`);

      lines.push(
        "",
        "[Peer]",
        `PublicKey = ${a.server_public_key}`,
        `Endpoint = ${a.server_endpoint}:${a.server_port}`,
        `AllowedIPs = ${a.allowed_ips}`,
      );

      if (a.persistent_keepalive > 0) lines.push(`PersistentKeepalive = ${a.persistent_keepalive}`);

      const configText = lines.join("\n");

      return (
        "WIREGUARD CLIENT CONFIGURATION\n" +
        "Save as /etc/wireguard/wg0.conf (Linux) or import into your WireGuard app:\n\n" +
        `${configText}\n\n` +
        "NEXT STEPS:\n" +
        "1. Generate the client key-pair on the client device:\n" +
        "     wg genkey | tee private.key | wg pubkey > public.key\n" +
        "2. Replace 'PrivateKey' above with the content of private.key.\n" +
        "3. Register the client's public key on the server with add_wireguard_peer,\n" +
        `   setting allowed_address to ${a.client_address.split("/")[0]}/32.\n` +
        "4. Bring the tunnel up:\n" +
        "     wg-quick up wg0"
      );
    },
  }),
];
