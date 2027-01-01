/** BGP — `/routing bgp` (connections, templates, sessions, advertisements) — RouterOS v7. */
import { projectedRows } from "./_projected-rows";
import { bgpOutputFile, bgpFileError, checkBgpOutput } from "./_bgp-output";
import { verifyBgpRow } from "./_bgp-row";
import { rowId, resolveSingleRowId, clearRowCredentials } from "./_row-operation";
import { prepareRename, replacementName } from "./_checked-write";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import {
  isRouterOS6,
  routerOSVersion,
  isRouterOS7172,
  missingBgp7172,
  bgpFamilyField,
  printWithRowIds,
} from "../core/routeros-v6";
import {
  DANGEROUS,
  WRITE_IDEMPOTENT,
  WRITE,
  READ,
  DESTRUCTIVE,
  defineTool,
} from "../core/registry";
import {
  bgpRouteLimit,
  missingEvpnFields,
  evpnBundleFields,
  bgpAs,
  bgpConfederationAs,
  bgpAllowAs,
  bgpHoldTime,
  bgpKeepaliveTime,
  bgpFamilies,
  bgpRedistribute,
  bgpInputAffinity,
  bgpOutputAffinity,
  nexthopChoice,
  originateDefault,
  portNumber,
  unsetProperties,
} from "../core/schema";
import { cliOptions } from "./_cli-options";
import { redactSecrets } from "../utils/redact-secrets";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolContext } from "../core/context";
import type { ToolModule } from "../core/registry";
import {
  yesno,
  whereClause,
  looksLikeError,
  isEmpty,
  commandUnsupported,
  Cmd,
  quoted,
} from "../core/routeros";

/** Without a peer address RouterOS discovers a neighbor on the exact local interface. */
export async function unnumberedBgpError(ctx: ToolContext, local?: string, source?: string) {
  if (!local?.trim())
    return "Error: Supply remote_address or an exact local interface for unnumbered BGP.";
  const query = new Cmd("/interface print count-only where").raw(`name=${quoted(local)}`);
  if ((await executeMikrotikCommand(query.build(), ctx)).trim() !== "1")
    return "Error: Unnumbered BGP requires an exact local interface name.";
  if (source) {
    const copy = new Cmd("/routing bgp connection print count-only where")
      .set(".id", source)
      .raw("and !remote.address");
    if ((await executeMikrotikCommand(copy.build(), ctx)).trim() !== "1")
      return "Error: An unnumbered copy requires a source without a remote address.";
  }
}

async function addBgpRow(
  path: "/routing bgp connection" | "/routing bgp template",
  cmd: Cmd,
  ctx: ToolContext,
  { copy_from: source, save_to: file }: { copy_from?: string; save_to?: string },
  unnumbered?: string,
) {
  try {
    if (source) {
      const read = new Cmd(`${path} get`).set("number", source).set("value-name", "save-to");
      if (
        (await executeMikrotikCommand(`:put ([:len [${read.build()}]] = 0)`, ctx)).trim() !== "true"
      )
        return "Error: Cannot copy a BGP source with save-to configured.";
    }
    if (file) {
      const problem = await bgpFileError(ctx, file);
      if (problem) return problem;
    }
    return await addVerifiedRow(path, cmd, ctx, { copy_from: source }, async (id) => {
      if (unnumbered) {
        const check = new Cmd(`${path} print count-only where`)
          .set(".id", id)
          .raw(`and !remote.address and local.address=${quoted(unnumbered)}`);
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
          return "Error: Unnumbered BGP creation unconfirmed. Verify the local interface and remote address.";
      }
      if (file) return checkBgpOutput(ctx, path, id, file);
    });
  } catch {
    return "Error: Could not verify the BGP row. Check the table before retrying.";
  }
}

/** RouterOS can expand abbreviated names for policy references. Require exact existing names. */
export async function bgpReferenceError(
  ctx: ToolContext,
  values: Record<string, unknown>,
  template?: string,
) {
  const refs = {
    instance: "/routing bgp instance",
    "import.router-id": "/routing id",
    bridge: "/interface bridge",
    "interface-list": "/interface list",
    templates: "/routing bgp template",
    "routing-table": "/routing table",
    vrf: "/ip vrf",
  };
  for (const [k, path] of Object.entries(refs)) {
    const value = values[k];
    if (value === undefined || (k === "import.router-id" && z.ipv4().safeParse(value).success))
      continue;
    if (typeof value !== "string") return `Error: Supply an exact existing name for ${k}.`;
    const names = k === "templates" ? value.split(",") : [value];
    if (
      new Set(names).size !== names.length ||
      (template !== undefined && k === "templates" && names.includes(template))
    )
      return "Error: Do not repeat templates or reference the template itself.";
    for (const name of names) {
      const query = new Cmd(`${path} print count-only where`).raw(`name=${quoted(name)}`);
      const count = name.trim() && (await executeMikrotikCommand(query.build(), ctx)).trim();
      if (commandUnsupported(count)) return `Error: ${path} is not available on this device.`;
      if (count !== "1") return `Error: Supply an exact existing name for ${k}.`;
    }
  }
}

/** Evaluate the resulting bundle before editing, copying or activating a row. */
export async function evpnError(
  ctx: ToolContext,
  changes: Record<string, string | number | boolean>,
  source?: string,
  unset: string[] = [],
) {
  const reference = await bgpReferenceError(ctx, changes);
  if (reference) return reference;
  if (changes.disabled === true || unset.includes("vni")) return;
  const fields = ["vni", ...evpnBundleFields];
  let prior: Record<string, string> | undefined;
  if (source) {
    if (
      changes.disabled !== false &&
      !changes["copy-from"] &&
      !fields.some((key) => changes[key] !== undefined || unset.includes(key))
    )
      return;
    const rows = await projectedRows(
      new Cmd("/routing bgp evpn print"),
      [".id", "disabled", ...fields],
      ctx,
      new Cmd("where").set(".id", source),
    );
    prior = rows?.[0];
    if (rows?.length !== 1 || !prior || prior[".id"]?.toUpperCase() !== source.toUpperCase())
      return "Error: Could not verify the EVPN row. No change sent.";
    if (changes.disabled === undefined && (prior.disabled === "true" || prior.disabled === "yes"))
      return;
  }
  const next = { ...prior, ...changes };
  for (const key of unset) delete next[key];
  const missing = missingEvpnFields(next);
  if (missing.length)
    return `Error: Supply ${missing.join(", ")} for the EVPN bundle or stage it disabled.`;
}

async function bgpSettings(ctx: ToolContext, a: Record<string, unknown>, template = false) {
  const version = await routerOSVersion(ctx.device);
  const legacy = version?.major === 6;
  const modern = version
    ? version.major > 7 || (version.major === 7 && version.minor >= 20)
    : a.instance !== undefined;
  const family = bgpFamilyField(version);
  if (isRouterOS7172(version)) {
    const unset = Array.isArray(a.unset) ? a.unset : [];
    const key = missingBgp7172["/routing/bgp/connection"].find(
      (field) =>
        a[field.replaceAll(/[.-]/g, "_")] !== undefined ||
        unset.some((k) => k.replaceAll("_", "-") === field.replaceAll(".", "-")),
    );
    if (key) return `Error: RouterOS 7.17.2 lacks ${key}.`;
  }
  if (!legacy) {
    const problem = await bgpReferenceError(
      ctx,
      {
        instance: a.instance,
        templates: a.templates,
        "routing-table": a.routing_table,
        vrf: a.vrf,
      },
      template && typeof a.name === "string" ? a.name : undefined,
    );
    if (problem) return problem;
  }
  return { legacy, modern, family };
}

const UNSUPPORTED =
  "BGP is not available on this device (requires RouterOS v7 with the routing package).";

export const bgpTcpKey = z
  .string()
  .min(1)
  .max(80)
  .refine(
    (key) => !key.includes("\0") && Buffer.byteLength(key) <= 80,
    "Expected a TCP MD5 key of at most 80 bytes without NUL.",
  );
const listName = z.string().trim().min(1);
const addPath = z.enum(["ip", "ipv6", "ip,ipv6", "ipv6,ip"]);
const role = z.enum([
  "ibgp",
  "ibgp-rr",
  "ebgp",
  "ebgp-provider",
  "ebgp-rs",
  "ebgp-rs-client",
  "ebgp-customer",
  "ebgp-peer",
]);
const policyOptions = {
  "save-to": bgpOutputFile,
  "cisco-vpls-nlri-len-fmt": z.enum(["auto-bits", "auto-bytes", "bits", "bytes"]),
  "input.accept-communities": listName,
  "input.accept-ext-communities": listName,
  "input.accept-large-communities": listName,
  "input.add-path": addPath,
  "input.affinity": bgpInputAffinity,
  "input.attr-error-handling": z.enum(["default", "revised"]),
  "input.filter-communities": listName,
  "input.filter-ext-communities": listName,
  "input.filter-large-communities": listName,
  "input.filter-nlri": listName,
  "input.filter-unknown": listName,
  "output.add-path": addPath,
  "output.affinity": bgpOutputAffinity,
  "output.default-prepend": z.number().int().min(0).max(255),
  "output.filter-select": listName,
  "output.network-blackhole": z.boolean(),
  "output.no-early-cut": z.boolean(),
};
const connectionOptions = cliOptions({
  "local.ttl": z.number().int().min(1).max(255),
  "remote.allowed-as": listName,
  ...policyOptions,
});
const connectionNames = new Map(connectionOptions.names);
for (const key of [
  "local.role",
  "local.address",
  "local.port",
  "remote.address",
  "remote.as",
  "remote.port",
  "remote.ttl",
  "input.filter",
  "input.accept-nlri",
  "input.allow-as",
  "input.ignore-as-path-len",
  "input.limit-process-routes-ipv4",
  "input.limit-process-routes-ipv6",
  "output.network",
  "output.default-originate",
  "output.redistribute",
  "output.as-override",
  "output.keep-sent-attributes",
  "output.no-client-to-client-reflection",
  "output.remove-private-as",
])
  connectionNames.set(key.replaceAll(/[.-]/g, "_"), key);
connectionNames.set("address_families", "afi").set("output_filter", "output.filter-chain");

const earlyConnectionNames = new Map(connectionNames)
  .set("address_families", "address-families")
  .set("afi", "address-families");

const templateOptions = cliOptions({
  ...policyOptions,
  "input.accept-nlri": listName,
  "input.allow-as": bgpAllowAs,
  "input.limit-process-routes-ipv4": bgpRouteLimit,
  "input.limit-process-routes-ipv6": bgpRouteLimit,
  "output.as-override": z.boolean(),
  "output.keep-sent-attributes": z.boolean(),
  "output.no-client-to-client-reflection": z.boolean(),
  "output.remove-private-as": z.boolean(),
  templates: listName,
  vrf: listName,
});

export const routingBgpTools: ToolModule = [
  defineTool({
    name: "list_bgp_instances",
    title: "List BGP Instances",
    annotations: READ,
    description:
      "Read stable row IDs, BGP instances and their best-path selection settings, including RouterOS 7.25+ always-compare-med. Use before changing an instance.",
    async handler(_a, ctx) {
      const result = await executeMikrotikCommand(
        await printWithRowIds("/routing bgp instance print detail show-ids", ctx),
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result) ? "No BGP instances found." : `BGP INSTANCES:\n\n${result}`;
    },
  }),
  defineTool({
    name: "update_bgp_instance_med_comparison",
    title: "Set BGP Instance MED Comparison",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Set RouterOS 7.25+ always-compare-med on one named BGP instance. This changes best-path selection and can reroute traffic; inspect list_bgp_instances and obtain operator approval first.",
    inputSchema: {
      name: z.string().min(1).describe("Exact BGP instance name"),
      row_id: rowId
        .optional()
        .describe("Stable ID from list_bgp_instances. Required for repeated names."),
      always_compare_med: z.boolean(),
      confirm_routing_change: z
        .literal(true)
        .describe("Operator approved the best-path behavior change"),
    },
    async handler(a, ctx) {
      const version = await routerOSVersion(ctx.device);
      if (version && (version.major < 7 || (version.major === 7 && version.minor < 25)))
        return "Error: always-compare-med requires RouterOS 7.25 or later.";
      const path = "/routing bgp instance";
      const find = new Cmd(`${path} find where`).set("name", a.name);
      if (a.row_id) find.raw("and").set(".id", a.row_id);
      const id = (await executeMikrotikCommand(`:put [${find.build()}]`, ctx)).trim();
      if (commandUnsupported(id)) return UNSUPPORTED;
      if (!rowId.safeParse(id).success || (a.row_id && a.row_id.toUpperCase() !== id.toUpperCase()))
        return "Error: BGP instance not found or ambiguous. Refresh list_bgp_instances and supply the matching name and row_id.";
      const cmd = new Cmd(`${path} set`)
        .set("numbers", id)
        .bool("always-compare-med", a.always_compare_med);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to update BGP instance: ${result}`;
      return (
        (await verifyBgpRow(ctx, path, id, {
          name: a.name,
          "always-compare-med": a.always_compare_med,
        })) ?? `BGP instance ${id} MED comparison updated and verified.`
      );
    },
  }),
  // ── Connections ───────────────────────────────────────────────────────────
  defineTool({
    name: "list_bgp_connections",
    title: "List BGP Connections",
    annotations: READ,
    description:
      "Lists configured BGP peer connections (`/routing bgp connection`) — the static configuration of each peer " +
      "or listener, including local/remote AS, addresses, and role. For runtime peering state (established/idle, " +
      "uptime, prefix counts) use `list_bgp_sessions`. For shared configuration objects inherited by connections " +
      "use `list_bgp_templates`. Optionally filters by connection name substring. Returns all matching connection " +
      "entries. Requires RouterOS v7 with the routing package.",
    inputSchema: {
      name_filter: z.string().optional().describe("Substring match on connection name"),
    },
    async handler(a, ctx) {
      ctx.info("Listing BGP connections");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      const result = await executeMikrotikCommand(
        `${(await isRouterOS6(ctx)) ? "/routing bgp peer" : "/routing bgp connection"} print detail${whereClause(filters)}`,
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result)
        ? "No BGP connections found."
        : `BGP CONNECTIONS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "get_bgp_connection",
    title: "Get BGP Connection Details",
    annotations: READ,
    description:
      "Fetches full configuration detail for a single BGP connection by name " +
      '(`/routing bgp connection print detail where name="<name>"`). Use this to inspect one peer\'s full ' +
      "settings; to browse all connections use `list_bgp_connections`. For runtime session status (established, " +
      "uptime, prefix counts) use `list_bgp_sessions`. Returns the complete connection record or a not-found message.",
    inputSchema: { name: z.string().describe("BGP connection name") },
    async handler(a, ctx) {
      ctx.info(`Getting BGP connection: ${a.name}`);
      const result = await executeMikrotikCommand(
        `${(await isRouterOS6(ctx)) ? "/routing bgp peer" : "/routing bgp connection"} print detail where name=${quoted(a.name)}`,
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result)
        ? `BGP connection '${a.name}' not found.`
        : `BGP CONNECTION:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "add_bgp_connection",
    title: "Add BGP Connection",
    annotations: WRITE,
    description:
      "Creates a BGP peer connection (`/routing bgp connection add`) — the per-peer configuration that " +
      "initiates or accepts a BGP session. Supply `remote_address` for a peer or prefix. For unnumbered BGP omit it and set `local_address` to the exact interface name. Since 7.20 supply `name`, `instance` and `local_role` for " +
      "the local side. `local_role` values: `ebgp`, `ibgp`, `ebgp-customer`, `ebgp-provider`, `ibgp-rr`, " +
      '`ebgp-peer`. For `address_families` pass a comma-separated list, e.g. `"ip"` or `"ip,ipv6,l2vpn"`. ' +
      'For `hold_time`/`keepalive_time` use RouterOS duration strings, e.g. `"3m"` or `"180s"`. ' +
      "`input_filter`/`output_filter` reference `/routing filter` chain names. Common settings (AS, filters, timers) " +
      "can be factored into a template referenced via `templates`; to create templates use `add_bgp_template`. " +
      "To modify an existing connection use `update_bgp_connection`. Returns the created connection's full detail. " +
      "Requires RouterOS v7 with the routing package.",
    inputSchema: {
      ...connectionOptions.schema,
      instance: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe("Explicit BGP instance (required for a new connection since RouterOS 7.20)"),
      input_limit_process_routes_ipv4: bgpRouteLimit.optional(),
      input_limit_process_routes_ipv6: bgpRouteLimit.optional(),
      remote_ttl: z.number().int().min(1).max(255).optional(),
      output_remove_private_as: z.boolean().optional(),

      name: z.string().describe("Unique connection name"),
      remote_address: z
        .string()
        .min(1)
        .optional()
        .describe(
          "Peer IP or prefix (remote.address). Omit for unnumbered BGP with a local interface. Required on RouterOS v6.",
        ),
      remote_as: bgpConfederationAs.optional(),
      remote_port: portNumber().optional().describe("Peer TCP port (remote.port)"),
      as: bgpAs.optional(),
      local_role: role
        .optional()
        .describe("local.role: ebgp, ibgp, ebgp-customer, ebgp-provider, ibgp-rr, ebgp-peer, …"),
      local_address: z
        .string()
        .optional()
        .describe(
          "Local source address or exact interface name for unnumbered BGP (local.address)",
        ),
      local_port: portNumber().optional().describe("Local TCP port (local.port)"),
      router_id: z.string().optional().describe("Override router-id for this connection"),
      cluster_id: z.string().optional().describe("Route-reflector cluster ID (cluster-id)"),
      templates: z.string().optional().describe("Template name(s) to inherit settings from"),
      address_families: bgpFamilies.optional().describe('Comma list, e.g. "ip" or "ip,ipv6,l2vpn"'),
      hold_time: bgpHoldTime.optional(),
      keepalive_time: bgpKeepaliveTime.optional(),
      multihop: z.boolean().optional().describe("Allow non-directly-connected peers"),
      nexthop_choice: nexthopChoice.optional().describe("default, force-self, or propagate"),
      use_bfd: z.boolean().optional().describe("Use BFD for fast failure detection (use-bfd)"),
      tcp_md5_key: bgpTcpKey.optional().describe("TCP MD5 authentication key (tcp-md5-key)"),
      connect: z.boolean().optional().describe("Actively initiate the TCP session (connect)"),
      listen: z.boolean().optional().describe("Accept incoming TCP session (listen)"),
      input_filter: z
        .string()
        .optional()
        .describe("Routing filter chain for inbound routes (input.filter)"),
      input_accept_nlri: z
        .string()
        .optional()
        .describe("Address list of accepted NLRI prefixes (input.accept-nlri)"),
      input_allow_as: bgpAllowAs
        .optional()
        .describe("Number of times own AS may appear in AS-path (input.allow-as)"),
      input_ignore_as_path_len: z
        .boolean()
        .optional()
        .describe("Ignore AS-path length in best-path selection (input.ignore-as-path-len)"),
      output_filter: z
        .string()
        .optional()
        .describe("Routing filter chain for outbound routes (output.filter-chain)"),
      output_network: z
        .string()
        .optional()
        .describe("Address list of networks to originate/advertise (output.network)"),
      output_default_originate: originateDefault
        .optional()
        .describe(
          "Advertise a default route: never, if-installed, or always (output.default-originate)",
        ),
      output_redistribute: bgpRedistribute
        .optional()
        .describe(
          "Comma list of route sources to redistribute, e.g. connected,static (output.redistribute)",
        ),
      output_as_override: z
        .boolean()
        .optional()
        .describe("Replace peer AS in AS-path with local AS (output.as-override)"),
      output_keep_sent_attributes: z
        .boolean()
        .optional()
        .describe("Retain sent path attributes for inspection (output.keep-sent-attributes)"),
      output_no_client_to_client_reflection: z
        .boolean()
        .optional()
        .describe(
          "Disable route-reflector client-to-client reflection (output.no-client-to-client-reflection)",
        ),
      routing_table: z.string().optional().describe("RIB to install learned routes into"),
      vrf: z.string().optional(),
      comment: z.string().optional(),
      copy_from: addSelectors.copy_from,
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Adding BGP connection: ${a.name}`);
      if (a.remote_address === undefined && !a.local_address?.trim())
        return "Error: Supply remote_address or an exact local interface for unnumbered BGP.";
      const settings = await bgpSettings(ctx, a);
      if (typeof settings === "string") return settings;
      const { legacy, modern, family } = settings;
      if (
        legacy &&
        (a.copy_from !== undefined ||
          connectionOptions.supplied(a) ||
          [
            a.instance,
            a.remote_ttl,
            a.input_limit_process_routes_ipv4,
            a.input_limit_process_routes_ipv6,
            a.output_remove_private_as,
          ].some((v) => v !== undefined))
      )
        return "Error: These settings require RouterOS v7.";
      if (
        modern &&
        (a.router_id !== undefined ||
          a.cluster_id !== undefined ||
          a.input_ignore_as_path_len !== undefined)
      )
        return "Error: Configure router ID, cluster ID and AS path selection on the BGP instance.";
      if (modern && (!a.instance || !a.local_role?.trim()))
        return "Error: RouterOS 7.20+ requires instance and local_role.";
      if (a.remote_address === undefined) {
        if (legacy) return "Error: RouterOS v6 BGP peers require remote_address.";
        const problem = await unnumberedBgpError(ctx, a.local_address, a.copy_from);
        if (problem) return problem;
      }
      const builder = new Cmd(legacy ? "/routing bgp peer add" : "/routing bgp connection add")
        .set("name", a.name)
        .opt(legacy ? "remote-address" : "remote.address", a.remote_address)
        .opt(legacy ? "remote-as" : "remote.as", a.remote_as)
        .opt(legacy ? "remote-port" : "remote.port", a.remote_port)
        .opt("instance", a.instance)
        .opt("input.limit-process-routes-ipv4", a.input_limit_process_routes_ipv4)
        .opt("input.limit-process-routes-ipv6", a.input_limit_process_routes_ipv6)
        .opt("remote.ttl", a.remote_ttl)
        .bool("output.remove-private-as", a.output_remove_private_as)
        .opt("as", a.as)
        .opt("local.role", a.local_role)
        .opt(legacy ? "update-source" : "local.address", a.local_address)
        .opt("local.port", a.local_port)
        .opt("router-id", a.router_id)
        .opt("cluster-id", a.cluster_id)
        .opt("templates", a.templates)
        .opt(family, a.address_families)
        .opt("hold-time", a.hold_time)
        .opt("keepalive-time", a.keepalive_time)
        .bool("multihop", a.multihop)
        .opt("nexthop-choice", a.nexthop_choice)
        .bool("use-bfd", a.use_bfd)
        .opt("tcp-md5-key", a.tcp_md5_key)
        .bool("connect", a.connect)
        .bool("listen", a.listen)
        .opt(legacy ? "in-filter" : "input.filter", a.input_filter)
        .opt("input.accept-nlri", a.input_accept_nlri)
        .opt("input.allow-as", a.input_allow_as)
        .bool("input.ignore-as-path-len", a.input_ignore_as_path_len)
        .opt(legacy ? "out-filter" : "output.filter-chain", a.output_filter)
        .opt("output.network", a.output_network)
        .opt("output.default-originate", a.output_default_originate)
        .opt("output.redistribute", a.output_redistribute)
        .bool("output.as-override", a.output_as_override)
        .bool("output.keep-sent-attributes", a.output_keep_sent_attributes)
        .bool("output.no-client-to-client-reflection", a.output_no_client_to_client_reflection)
        .opt("routing-table", a.routing_table)
        .opt("vrf", a.vrf)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      const cmd = connectionOptions.append(builder, a);
      if (a.copy_from || a.save_to || a.remote_address === undefined)
        return addBgpRow(
          "/routing bgp connection",
          cmd,
          ctx,
          a,
          a.remote_address === undefined ? a.local_address : undefined,
        );

      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to add BGP connection: ${redactSecrets(result)}`;
      const details = await executeMikrotikCommand(
        `${(await isRouterOS6(ctx)) ? "/routing bgp peer" : "/routing bgp connection"} print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `BGP connection '${a.name}' added successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "update_bgp_connection",
    title: "Update BGP Connection",
    annotations: WRITE_IDEMPOTENT,
    description:
      'Modifies settings of an existing BGP connection by name (`/routing bgp connection set [find name="<name>"]`). ' +
      "Only supplied fields are changed; omitted fields are left unchanged. To enable or disable a connection " +
      "without touching other settings use `set_bgp_connection_enabled`. To delete a connection use " +
      '`remove_bgp_connection`. To clear the TCP key on v7, supply only name and unset=["tcp-md5-key"] on a disabled static connection. The tool verifies removal without returning credentials.',
    inputSchema: {
      new_name: replacementName,
      ...connectionOptions.schema,
      templates: z.string().optional(),
      vrf: z.string().optional(),

      instance: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe("Explicit BGP instance (required for a new connection since RouterOS 7.20)"),
      input_limit_process_routes_ipv4: bgpRouteLimit.optional(),
      input_limit_process_routes_ipv6: bgpRouteLimit.optional(),
      remote_ttl: z.number().int().min(1).max(255).optional(),
      output_remove_private_as: z.boolean().optional(),

      unset: unsetProperties,
      name: z.string().describe("Existing BGP connection name"),
      remote_address: z.string().optional(),
      remote_as: bgpConfederationAs.optional(),
      remote_port: portNumber().optional(),
      as: bgpAs.optional(),
      local_role: role.optional(),
      local_address: z.string().optional(),
      local_port: portNumber().optional(),
      router_id: z.string().optional(),
      cluster_id: z.string().optional(),
      address_families: bgpFamilies.optional(),
      hold_time: bgpHoldTime.optional(),
      keepalive_time: bgpKeepaliveTime.optional(),
      multihop: z.boolean().optional(),
      nexthop_choice: nexthopChoice.optional(),
      use_bfd: z.boolean().optional(),
      tcp_md5_key: bgpTcpKey.optional(),
      connect: z.boolean().optional(),
      listen: z.boolean().optional(),
      input_filter: z.string().optional(),
      input_accept_nlri: z.string().optional(),
      input_allow_as: bgpAllowAs.optional(),
      input_ignore_as_path_len: z.boolean().optional(),
      output_filter: z.string().optional(),
      output_network: z.string().optional(),
      output_default_originate: originateDefault.optional(),
      output_redistribute: bgpRedistribute.optional(),
      output_as_override: z.boolean().optional(),
      output_keep_sent_attributes: z.boolean().optional(),
      output_no_client_to_client_reflection: z.boolean().optional(),
      routing_table: z.string().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Updating BGP connection: ${a.name}`);
      const settings = await bgpSettings(ctx, a);
      if (typeof settings === "string") return settings;
      const { legacy, modern, family } = settings;
      // Even !tcp clears the key on RouterOS 7.25.3 and 7.26rc4.
      if (
        !legacy &&
        a.unset?.some((key: string) => "tcp-md5-key".startsWith(key.replaceAll("_", "-")))
      ) {
        if (a.unset[0]?.replaceAll("_", "-") !== "tcp-md5-key")
          return "Error: Use the complete tcp-md5-key field name.";
        if (
          a.unset.length !== 1 ||
          Object.entries(a).some(([k, v]) => k !== "name" && k !== "unset" && v !== undefined)
        )
          return "Error: Clear tcp-md5-key separately on a disabled BGP connection.";
        const path = "/routing bgp connection";
        const id = await resolveSingleRowId(path, "name", a.name, undefined, ctx);
        if (!id) return "Error: Expected one BGP connection with the exact name.";
        const find = new Cmd(`${path} find where`)
          .set(".id", id)
          .raw("and")
          .set("name", a.name)
          .raw("and disabled=yes and !dynamic");
        return clearRowCredentials(ctx, path, id, ["tcp-md5-key"], find);
      }
      if (
        legacy &&
        (connectionOptions.supplied(a) ||
          [
            a.instance,
            a.remote_ttl,
            a.input_limit_process_routes_ipv4,
            a.input_limit_process_routes_ipv6,
            a.output_remove_private_as,
          ].some((v) => v !== undefined))
      )
        return "Error: These settings require RouterOS v7.";
      if (
        modern &&
        (a.router_id !== undefined ||
          a.cluster_id !== undefined ||
          a.input_ignore_as_path_len !== undefined)
      )
        return "Error: Configure router ID, cluster ID and AS path selection on the BGP instance.";
      const clearOutput = a.unset?.includes("save_to") || a.unset?.includes("save-to");
      if (clearOutput && (legacy || a.save_to))
        return "Error: Clear save-to separately on RouterOS v7.";
      if (a.save_to) {
        const issue = await bgpFileError(ctx, a.save_to);
        if (issue) return issue;
      }
      const verifyOutput = !!a.save_to || clearOutput;
      const rename = await prepareRename(
        legacy ? "/routing bgp peer" : "/routing bgp connection",
        verifyOutput ? { ...a, new_name: a.new_name ?? a.name } : a,
        ctx,
      );
      if (typeof rename === "string") return rename;
      const base =
        rename?.base ??
        `${legacy ? "/routing bgp peer" : "/routing bgp connection"} set [find name=${quoted(a.name)}]`;
      const cmd = new Cmd(base)
        .opt("name", a.new_name)
        .opt(legacy ? "remote-address" : "remote.address", a.remote_address)
        .opt(legacy ? "remote-as" : "remote.as", a.remote_as)
        .opt(legacy ? "remote-port" : "remote.port", a.remote_port)
        .opt("templates", a.templates)
        .opt("vrf", a.vrf)
        .opt("instance", a.instance)
        .opt("input.limit-process-routes-ipv4", a.input_limit_process_routes_ipv4)
        .opt("input.limit-process-routes-ipv6", a.input_limit_process_routes_ipv6)
        .opt("remote.ttl", a.remote_ttl)
        .bool("output.remove-private-as", a.output_remove_private_as)
        .opt("as", a.as)
        .opt("local.role", a.local_role)
        .opt(legacy ? "update-source" : "local.address", a.local_address)
        .opt("local.port", a.local_port)
        .opt("router-id", a.router_id)
        .opt("cluster-id", a.cluster_id)
        .opt(family, a.address_families)
        .opt("hold-time", a.hold_time)
        .opt("keepalive-time", a.keepalive_time)
        .opt("nexthop-choice", a.nexthop_choice)
        .opt("tcp-md5-key", a.tcp_md5_key)
        .opt(legacy ? "in-filter" : "input.filter", a.input_filter)
        .opt("input.accept-nlri", a.input_accept_nlri)
        .opt("input.allow-as", a.input_allow_as)
        .opt(legacy ? "out-filter" : "output.filter-chain", a.output_filter)
        .opt("output.network", a.output_network)
        .opt("output.default-originate", a.output_default_originate)
        .opt("output.redistribute", a.output_redistribute)
        .opt("routing-table", a.routing_table);
      if (a.multihop !== undefined) cmd.bool("multihop", a.multihop);
      if (a.use_bfd !== undefined) cmd.bool("use-bfd", a.use_bfd);
      if (a.connect !== undefined) cmd.bool("connect", a.connect);
      if (a.listen !== undefined) cmd.bool("listen", a.listen);
      if (a.input_ignore_as_path_len !== undefined)
        cmd.bool("input.ignore-as-path-len", a.input_ignore_as_path_len);
      if (a.output_as_override !== undefined) cmd.bool("output.as-override", a.output_as_override);
      if (a.output_keep_sent_attributes !== undefined)
        cmd.bool("output.keep-sent-attributes", a.output_keep_sent_attributes);
      if (a.output_no_client_to_client_reflection !== undefined)
        cmd.bool("output.no-client-to-client-reflection", a.output_no_client_to_client_reflection);
      if (a.comment !== undefined) cmd.set("comment", a.comment);
      if (a.disabled !== undefined) cmd.bool("disabled", a.disabled);

      const built = connectionOptions
        .append(cmd, a)
        .unset(
          a.unset,
          legacy ? undefined : family === "afi" ? connectionNames : earlyConnectionNames,
        )
        .build();
      if (built === base) return "No updates specified.";
      if (rename)
        return rename.write(
          built,
          verifyOutput
            ? async (id) => !(await checkBgpOutput(ctx, "/routing bgp connection", id, a.save_to))
            : undefined,
          "BGP save-to",
        );

      const result = await executeMikrotikCommand(built, ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result))
        return `Failed to update BGP connection: ${redactSecrets(result)}`;
      const details = await executeMikrotikCommand(
        `${(await isRouterOS6(ctx)) ? "/routing bgp peer" : "/routing bgp connection"} print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `BGP connection '${a.name}' updated successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "remove_bgp_connection",
    title: "Remove BGP Connection",
    annotations: DESTRUCTIVE,
    description:
      'Permanently deletes a BGP peer connection by name (`/routing bgp connection remove [find name="<name>"]`), ' +
      "tearing down the peering and removing all its configuration. To only suspend a connection without deleting it " +
      "use `set_bgp_connection_enabled`. To remove a shared settings object use `remove_bgp_template`. " +
      "The `name` is the connection name visible in `list_bgp_connections`.",
    inputSchema: { name: z.string().describe("BGP connection name to remove") },
    async handler(a, ctx) {
      ctx.info(`Removing BGP connection: ${a.name}`);
      const result = await executeMikrotikCommand(
        `${(await isRouterOS6(ctx)) ? "/routing bgp peer" : "/routing bgp connection"} remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to remove BGP connection: ${result}`;
      return `BGP connection '${a.name}' removed successfully.`;
    },
  }),

  defineTool({
    name: "set_bgp_connection_enabled",
    title: "Enable or Disable BGP Connection",
    annotations: WRITE_IDEMPOTENT,
    description:
      'Enables or disables a BGP connection by name (`/routing bgp connection set [find name="<name>"] ' +
      "disabled=yes/no`). Pass `enabled=true` to bring a peer up, `enabled=false` to suspend it without deleting " +
      "its configuration. To change other connection settings use `update_bgp_connection`. To permanently delete " +
      "the connection use `remove_bgp_connection`.",
    inputSchema: {
      name: z.string().describe("BGP connection name"),
      enabled: z.boolean(),
    },
    async handler(a, ctx) {
      ctx.info(`Setting BGP connection ${a.name} enabled=${a.enabled}`);
      const result = await executeMikrotikCommand(
        `${(await isRouterOS6(ctx)) ? "/routing bgp peer" : "/routing bgp connection"} set [find name=${quoted(a.name)}] disabled=${yesno(!a.enabled)}`,
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to update BGP connection: ${result}`;
      return `BGP connection '${a.name}' ${a.enabled ? "enabled" : "disabled"}.`;
    },
  }),

  // ── Templates ─────────────────────────────────────────────────────────────
  defineTool({
    name: "list_bgp_templates",
    title: "List BGP Templates",
    annotations: READ,
    description:
      "Lists BGP template objects (`/routing bgp template print detail`). Templates hold shared peer settings — " +
      "AS number, address-families, route filters, timers — that individual connections inherit via their `templates` " +
      "field, avoiding repetition across many peers. For per-peer connection configuration use `list_bgp_connections`. " +
      "For runtime session state use `list_bgp_sessions`. Returns all defined templates. Requires RouterOS v7 " +
      "with the routing package.",
    async handler(_a, ctx) {
      ctx.info("Listing BGP templates");
      const result = await executeMikrotikCommand("/routing bgp template print detail", ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result) ? "No BGP templates found." : `BGP TEMPLATES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_bgp_template",
    title: "Add BGP Template",
    annotations: WRITE,
    description:
      "Creates a BGP template (`/routing bgp template add`) to hold shared peer settings (AS, AFI, " +
      "route filters, routing table) that multiple connections can inherit via their `templates` field, avoiding " +
      'repetition across many peers. For `address_families` pass a comma-separated list, e.g. `"ip,ipv6"`. ' +
      "`input_filter`/`output_filter` reference `/routing filter` chain names. To create a peer that references " +
      "this template use `add_bgp_connection`. To remove a template use `remove_bgp_template`. Returns success " +
      "confirmation; verify with `list_bgp_templates`. Requires RouterOS v7 with the routing package.",
    inputSchema: {
      ...templateOptions.schema,
      name: z.string().describe("Template name"),
      as: bgpAs.optional(),
      router_id: z
        .string()
        .optional()
        .describe("Before 7.20 only. On 7.20+ set router-id on the instance."),
      cluster_id: z
        .string()
        .optional()
        .describe("Before 7.20 only. On 7.20+ set cluster-id on the instance."),
      address_families: bgpFamilies.optional().describe('RouterOS afi, e.g. "ip,ipv6"'),
      hold_time: bgpHoldTime.optional(),
      keepalive_time: bgpKeepaliveTime.optional(),
      multihop: z.boolean().optional().describe("Allow non-directly-connected peers"),
      nexthop_choice: nexthopChoice.optional().describe("default, force-self, or propagate"),
      use_bfd: z.boolean().optional().describe("Use BFD for fast failure detection (use-bfd)"),
      input_filter: z.string().optional(),
      output_filter: z.string().optional().describe("Routing filter chain for output.filter-chain"),
      output_network: z
        .string()
        .optional()
        .describe("Address list of networks to originate/advertise (output.network)"),
      output_default_originate: originateDefault
        .optional()
        .describe(
          "Advertise a default route: never, if-installed, or always (output.default-originate)",
        ),
      output_redistribute: bgpRedistribute
        .optional()
        .describe(
          "Comma list of route sources to redistribute, e.g. connected,static (output.redistribute)",
        ),
      routing_table: z.string().optional(),
      comment: z.string().optional(),
      copy_from: addSelectors.copy_from,
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Adding BGP template: ${a.name}`);
      const settings = await bgpSettings(ctx, a, true);
      if (typeof settings === "string") return settings;
      const { legacy, modern, family } = settings;
      if (legacy) return UNSUPPORTED;
      if (modern && (a.router_id !== undefined || a.cluster_id !== undefined))
        return "Error: Configure router ID and cluster ID on the BGP instance.";
      const builder = new Cmd("/routing bgp template add")
        .set("name", a.name)
        .opt("as", a.as)
        .opt("router-id", a.router_id)
        .opt("cluster-id", a.cluster_id)
        .opt(family, a.address_families)
        .opt("hold-time", a.hold_time)
        .opt("keepalive-time", a.keepalive_time)
        .bool("multihop", a.multihop)
        .opt("nexthop-choice", a.nexthop_choice)
        .bool("use-bfd", a.use_bfd)
        .opt("input.filter", a.input_filter)
        .opt("output.filter-chain", a.output_filter)
        .opt("output.network", a.output_network)
        .opt("output.default-originate", a.output_default_originate)
        .opt("output.redistribute", a.output_redistribute)
        .opt("routing-table", a.routing_table)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      const cmd = templateOptions.append(builder, a);
      if (a.copy_from || a.save_to) return addBgpRow("/routing bgp template", cmd, ctx, a);

      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to add BGP template: ${result}`;
      return `BGP template '${a.name}' added successfully.`;
    },
  }),

  defineTool({
    name: "remove_bgp_template",
    title: "Remove BGP Template",
    annotations: DESTRUCTIVE,
    description:
      'Permanently deletes a BGP template by name (`/routing bgp template remove [find name="<name>"]`). ' +
      "Connections that referenced this template lose the inherited settings — review with `list_bgp_connections` " +
      "before removing. To remove a peer connection instead use `remove_bgp_connection`. The `name` is the template " +
      "name visible in `list_bgp_templates`.",
    inputSchema: { name: z.string().describe("BGP template name to remove") },
    async handler(a, ctx) {
      ctx.info(`Removing BGP template: ${a.name}`);
      const result = await executeMikrotikCommand(
        `/routing bgp template remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to remove BGP template: ${result}`;
      return `BGP template '${a.name}' removed successfully.`;
    },
  }),

  // ── Sessions & advertisements (read-only) ─────────────────────────────────
  defineTool({
    name: "list_bgp_sessions",
    title: "List BGP Sessions",
    annotations: READ,
    description:
      "Lists runtime BGP session state (`/routing bgp session print detail`) — negotiated peering status " +
      "(established/idle/active/…), remote AS, uptime, and received/advertised prefix counts. This is the live " +
      "operational view, not configuration; to view or change peer configuration use `list_bgp_connections`. " +
      "Pass `established_only=true` to filter to established (fully up) sessions only. For prefixes being sent to a peer use " +
      "`list_bgp_advertisements`. On RouterOS v7 use show_ids=true to select a session for manage_bgp_session. RouterOS v6 lists peer status.",
    inputSchema: {
      established_only: z.boolean().default(false).describe("Show only established sessions"),
      show_ids: z.boolean().optional().describe("Include stable session IDs on RouterOS v7"),
    },
    async handler(a, ctx) {
      ctx.info("Listing BGP sessions");
      const legacy = await isRouterOS6(ctx);
      if (legacy && a.show_ids) return "Error: BGP session IDs require RouterOS v7.";
      const cmd = new Cmd(
        legacy ? "/routing bgp peer print status" : "/routing bgp session print detail",
      )
        .raw(a.show_ids ? "show-ids" : undefined)
        .raw(a.established_only ? "where established=yes" : undefined);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to list BGP sessions: ${redactSecrets(result)}`;
      return isEmpty(result)
        ? "No BGP sessions found."
        : `BGP SESSIONS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "list_bgp_advertisements",
    title: "List BGP Advertisements",
    annotations: READ,
    description:
      "Lists prefixes currently being advertised to BGP peers (`/routing bgp advertisements print`) after output " +
      "filters are applied — use this to verify exactly what routes this router is sending to a given peer. " +
      "Read-only operational data; to see session status (prefix counts, uptime) use `list_bgp_sessions`. " +
      "Filter by peer name substring with `peer_filter`. Returns advertisement entries per peer, or a not-found message. " +
      "Use detail on RouterOS v7 for sent attributes. RouterOS v6 supports summary output.",
    inputSchema: {
      detail: z.boolean().optional().describe("Include sent path attributes on RouterOS v7"),
      peer_filter: z.string().optional().describe("Substring match on the peer name"),
    },
    async handler(a, ctx) {
      ctx.info("Listing BGP advertisements");
      if (a.detail && (await isRouterOS6(ctx)))
        return "Error: BGP advertisement detail requires RouterOS v7.";
      const cmd = new Cmd("/routing bgp advertisements print").raw(a.detail ? "detail" : undefined);
      if (a.peer_filter)
        cmd.raw(`where ([:typeof [:find [:tostr $peer] ${quoted(a.peer_filter)}]]="num")`);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result))
        return `Failed to list BGP advertisements: ${redactSecrets(result)}`;
      // RouterOS v6 keeps the column header when no prefixes match.
      return isEmpty(result) || /^PEER\s+PREFIX\b[^\r\n]*$/.test(result.trim())
        ? "No BGP advertisements found."
        : `BGP ADVERTISEMENTS:\n\n${result}`;
    },
  }),
  defineTool({
    name: "manage_bgp_session",

    title: "Request one BGP session operation",
    annotations: DANGEROUS,
    description:
      "Clear one session flag, request a route refresh, resend one address family, or save already retained advertisements to a new local PCAP. Refresh and resend can affect route processing. Export requires output.keep-sent-attributes and does not change it. Verify the session immediately before use. Omit confirm_target to preview.",
    inputSchema: {
      id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
      action: z.enum(["clear", "refresh", "resend", "dump-saved-advertisements"]),
      afi: z.enum(["ip", "ipv6", "l2vpn", "vpnv4"]).optional(),
      flag: z
        .enum([
          "input-last-notification",
          "limit-exceeded",
          "output-last-notification",
          "refused-cap-opt",
          "stopped",
        ])
        .optional(),
      save_to: bgpOutputFile.optional(),
      confirm_target: z
        .string()
        .optional()
        .describe("Repeat action, ID and argument separated by spaces."),
    },
    async handler(a, ctx) {
      const action = z
        .enum(["clear", "refresh", "resend", "dump-saved-advertisements"])
        .parse(a.action);
      const arg =
        action === "clear" ? a.flag : action === "dump-saved-advertisements" ? a.save_to : a.afi;
      if (!arg || [a.afi, a.flag, a.save_to].filter(Boolean).length !== 1)
        return "Error: Supply exactly one matching flag, afi or save_to.";
      const target = [action, a.id, arg].join(" ");
      if (a.confirm_target !== undefined && a.confirm_target !== target)
        return "Error: Verify the action, session and argument.";
      const check = new Cmd("/routing bgp session print count-only where").set(".id", a.id);
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return "Error: Refresh BGP sessions.";
      if (!a.confirm_target) return `Preview only. Confirm ${target} after reviewing the session.`;
      if (a.save_to) {
        const issue = await bgpFileError(ctx, a.save_to);
        if (issue) return issue;
      }
      const cmd = new Cmd(`/routing bgp session ${action}`)
        .set("numbers", a.id)
        .opt("flag", a.flag)
        .opt(
          a.afi && isRouterOS7172(await routerOSVersion(ctx.device)) ? "address-family" : "afi",
          a.afi,
        )
        .opt("save-to", a.save_to);
      const result = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 30000 });
      if (looksLikeError(result)) return "Error: RouterOS rejected the BGP session operation.";
      return "Request accepted. Verify session status or file before retrying.";
    },
  }),
];
