/** MPLS & LDP & Traffic Engineering — `/mpls`. */
import { rowOperation } from "./_row-operation";
import { isRouterOS6, ldpKeyVersionError } from "../core/routeros-v6";
import { redactSecrets } from "../utils/redact-secrets";
import { z } from "zod";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted, whereClause } from "../core/routeros";
import { ldpTimers, mplsMtu, unsetProperties } from "../core/schema";

const LdpFamilies = z.enum(["ip", "ipv6", "ip,ipv6", "ipv6,ip"]);

const ldpKey = z
  .string()
  .min(1)
  .max(80)
  .refine(
    (value) => !value.includes("\0") && new TextEncoder().encode(value).length <= 80,
    "Supply an LDP key of at most 80 UTF-8 bytes without NUL.",
  )
  .describe(
    "TCP authentication key for RouterOS 7.26+. Both endpoints must match. Use a trusted client and transport.",
  );

async function ldpKeyError(
  input: Record<string, unknown>,
  _operation: string,
  ctx: { device?: string },
) {
  if (input.tcp_md5_key === undefined) return;
  return ldpKeyVersionError(ctx);
}

export const mplsTools: ToolModule = [
  // ── MPLS Interfaces — `/mpls interface` ──────────────────────────────────
  defineTool({
    name: "list_mpls_interfaces",
    title: "List MPLS Interfaces",
    annotations: READ,
    description:
      "Lists MPLS-enabled interfaces and their MPLS MTU (`/mpls interface print detail`).",
    async handler(_a, ctx) {
      ctx.info("Listing MPLS interfaces");
      const result = await executeMikrotikCommand("/mpls interface print detail", ctx);
      return isEmpty(result) ? "No MPLS interfaces configured." : `MPLS INTERFACES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_mpls_interface",
    title: "Add MPLS Interface",
    annotations: WRITE,
    description: "Enables MPLS on an interface (`/mpls interface add`) with a specified MPLS MTU.",
    inputSchema: {
      ...addSelectors,
      input: z.boolean().optional(),

      interface: z.string().describe("Interface name or 'all'"),
      mpls_mtu: mplsMtu
        .optional()
        .describe(
          "MPLS MTU in bytes, 512..65535 including labels. Defaults to 1508 or inherits the copied row.",
        ),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Adding MPLS interface: interface=${a.interface}`);
      const cmd = new Cmd("/mpls interface add")
        .set("interface", a.interface)
        .opt("mpls-mtu", a.mpls_mtu ?? (a.copy_from ? undefined : 1508))
        .bool("input", a.input)
        .opt("comment", a.comment)
        .bool("disabled", a.copy_from ? a.disabled : a.disabled || undefined);
      if (a.place_before || a.copy_from) return addVerifiedRow("/mpls interface", cmd, ctx, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to add MPLS interface: ${result}`;
      const details = await executeMikrotikCommand("/mpls interface print detail", ctx);
      return `MPLS interface added successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_mpls_interface",
    title: "Remove MPLS Interface",
    annotations: DESTRUCTIVE,
    description: "Removes an MPLS interface entry (`/mpls interface remove [find interface=...]`).",
    inputSchema: { interface: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing MPLS interface: interface=${a.interface}`);
      const count = await executeMikrotikCommand(
        `/mpls interface print count-only where interface=${quoted(a.interface)}`,
        ctx,
      );
      if (count.trim() === "0") return `MPLS interface '${a.interface}' not found.`;
      const result = await executeMikrotikCommand(
        `/mpls interface remove [find interface=${quoted(a.interface)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove MPLS interface: ${result}`;
      return `MPLS interface '${a.interface}' removed successfully.`;
    },
  }),

  // ── MPLS LDP — `/mpls ldp` ───────────────────────────────────────────────
  defineTool({
    name: "list_mpls_ldp",
    title: "List MPLS LDP Instances, Interfaces & Neighbors",
    annotations: READ,
    description:
      "Inspects MPLS LDP configuration and live neighbor state (`/mpls ldp print detail`, " +
      "`/mpls ldp interface print`, `/mpls ldp neighbor print`).",
    inputSchema: {
      include_neighbors: z.boolean().default(true),
    },
    async handler(a, ctx) {
      ctx.info("Listing MPLS LDP status");
      const instances = await executeMikrotikCommand(
        (await isRouterOS6(ctx)) ? "/mpls ldp print" : "/mpls ldp print detail",
        ctx,
      );
      const ifaces = await executeMikrotikCommand("/mpls ldp interface print detail", ctx);
      const parts = [
        `MPLS LDP INSTANCES:\n\n${isEmpty(instances) ? "(none)" : instances}`,
        `MPLS LDP INTERFACES:\n\n${isEmpty(ifaces) ? "(none)" : ifaces}`,
      ];
      if (a.include_neighbors) {
        const neighbors = await executeMikrotikCommand("/mpls ldp neighbor print detail", ctx);
        parts.push(`MPLS LDP NEIGHBORS:\n\n${isEmpty(neighbors) ? "(none)" : neighbors}`);
      }
      return redactSecrets(parts.join("\n\n"));
    },
  }),

  defineTool({
    name: "create_mpls_ldp_instance",
    title: "Create MPLS LDP Instance",
    annotations: WRITE,
    description:
      "Creates an MPLS LDP instance (`/mpls ldp add`) on RouterOS v7 with LSR ID and transport addresses.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      tcp_md5_key: ldpKey.optional(),
      distribute_for_default: z.boolean().optional(),
      loop_detect: z.boolean().optional(),
      use_explicit_null: z.boolean().optional(),
      hop_limit: z.int().min(0).max(255).optional(),
      path_vector_limit: z.int().min(0).max(255).optional(),

      lsr_id: z.string().describe("LDP Router ID (typically loopback IPv4)"),
      transport_addresses: z.string().describe("Transport IP address(es), e.g. loopback IP"),
      af: LdpFamilies.optional().describe("LDP address families (afi)"),
      vrf: z.string().optional(),
      preferred_afi: z.enum(["ip", "ipv6"]).optional(),
      preferred_path: z.enum(["ip", "ipv6"]).optional().describe("Alias for preferred_afi"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (a.preferred_path && a.preferred_afi)
        return "Error: Supply only one preferred address family.";
      const invalid = await ldpKeyError(a, "add", ctx);
      if (invalid) return `Error: ${invalid}`;
      ctx.info(`Creating MPLS LDP instance: lsr_id=${a.lsr_id}`);
      const cmd = new Cmd("/mpls ldp add")
        .set("lsr-id", a.lsr_id)
        .set("transport-addresses", a.transport_addresses)
        .opt("afi", a.af ?? (a.copy_from ? undefined : "ip"))
        .opt("vrf", a.vrf)
        .opt("preferred-afi", a.preferred_afi ?? a.preferred_path)
        .opt("tcp-md5-key", a.tcp_md5_key)
        .bool("distribute-for-default", a.distribute_for_default)
        .bool("loop-detect", a.loop_detect)
        .bool("use-explicit-null", a.use_explicit_null)
        .opt("hop-limit", a.hop_limit)
        .opt("path-vector-limit", a.path_vector_limit)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      if (a.copy_from)
        return addVerifiedRow("/mpls ldp", cmd, ctx, a).catch(
          () => "Error: Copy unconfirmed. Check the table before retrying.",
        );
      const result = await executeMikrotikCommand(cmd.build(), ctx).catch((err: unknown) => {
        if (a.tcp_md5_key !== undefined) return;
        throw err;
      });
      if (result === undefined)
        return "Error: Creation unconfirmed. Inspect LDP instances before retrying.";
      if (looksLikeError(result) && a.tcp_md5_key !== undefined)
        return "Error: RouterOS rejected LDP instance creation.";
      if (looksLikeError(result))
        return `Failed to create MPLS LDP instance: ${redactSecrets(result)}`;
      const details = await executeMikrotikCommand(
        (await isRouterOS6(ctx)) ? "/mpls ldp print" : "/mpls ldp print detail",
        ctx,
      );
      return `MPLS LDP instance created successfully:\n\n${redactSecrets(details)}`;
    },
  }),

  defineTool({
    name: "add_mpls_ldp_interface",
    title: "Add MPLS LDP Interface",
    annotations: WRITE,
    description: "Adds an interface to LDP discovery (`/mpls ldp interface add`).",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      transport_addresses: z.string().trim().min(1).optional(),
      afi: LdpFamilies.optional(),

      interface: z.string().describe("Interface name"),
      accept_dynamic_neighbors: z.boolean().optional(),
      hello_interval: ldpTimers["hello-interval"].optional(),
      hold_time: ldpTimers["hold-time"].optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Adding MPLS LDP interface: interface=${a.interface}`);
      const cmd = new Cmd("/mpls ldp interface add")
        .set("interface", a.interface)
        .bool(
          "accept-dynamic-neighbors",
          a.accept_dynamic_neighbors ?? (a.copy_from ? undefined : true),
        )
        .opt("hello-interval", a.hello_interval)
        .opt("hold-time", a.hold_time)
        .opt("transport-addresses", a.transport_addresses)
        .opt("afi", a.afi)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      if (a.copy_from) return addVerifiedRow("/mpls ldp interface", cmd, ctx, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to add MPLS LDP interface: ${result}`;
      const details = await executeMikrotikCommand("/mpls ldp interface print detail", ctx);
      return `MPLS LDP interface added successfully:\n\n${details}`;
    },
  }),

  // ── MPLS Forwarding & Bindings & Traffic Engineering ─────────────────────
  defineTool({
    name: "get_mpls_forwarding_table",
    title: "Get MPLS Forwarding Table & Label Bindings",
    annotations: READ,
    description:
      "Inspects the live MPLS label forwarding table (`/mpls forwarding-table print`), plus optional " +
      "`/mpls local-bindings print` and `/mpls remote-bindings print`.",
    inputSchema: {
      dst_address_filter: z.string().optional().describe("Partial destination prefix match"),
      include_bindings: z
        .boolean()
        .default(false)
        .describe("Also include local and remote LDP bindings"),
    },
    async handler(a, ctx) {
      ctx.info("Getting MPLS forwarding table");
      const filters = a.dst_address_filter ? [`dst-address~${quoted(a.dst_address_filter)}`] : [];
      const ft = await executeMikrotikCommand(
        `/mpls forwarding-table print detail${whereClause(filters)}`,
        ctx,
      );
      if (!a.include_bindings) {
        return isEmpty(ft) ? "MPLS forwarding table is empty." : `MPLS FORWARDING TABLE:\n\n${ft}`;
      }
      const local = await executeMikrotikCommand("/mpls ldp local-mapping print", ctx);
      const remote = await executeMikrotikCommand("/mpls ldp remote-mapping print", ctx);
      return [
        `MPLS FORWARDING TABLE:\n\n${isEmpty(ft) ? "(empty)" : ft}`,
        `MPLS LOCAL BINDINGS:\n\n${isEmpty(local) ? "(empty)" : local}`,
        `MPLS REMOTE BINDINGS:\n\n${isEmpty(remote) ? "(empty)" : remote}`,
      ].join("\n\n");
    },
  }),

  defineTool({
    name: "list_mpls_traffic_eng",
    title: "List MPLS Traffic Engineering Tunnels & Paths",
    annotations: READ,
    description:
      "Lists MPLS Traffic Engineering interfaces, tunnels, and explicit paths " +
      "(`/mpls traffic-eng interface|tunnel|tunnel-path print detail`).",
    async handler(_a, ctx) {
      ctx.info("Listing MPLS Traffic Engineering");
      const ifaces = await executeMikrotikCommand("/mpls traffic-eng interface print detail", ctx);
      const tunnels = await executeMikrotikCommand("/mpls traffic-eng tunnel print detail", ctx);
      const paths = await executeMikrotikCommand("/mpls traffic-eng path print detail", ctx);
      return [
        `MPLS TE INTERFACES:\n\n${isEmpty(ifaces) ? "(none)" : ifaces}`,
        `MPLS TE TUNNELS:\n\n${isEmpty(tunnels) ? "(none)" : tunnels}`,
        `MPLS TE PATHS:\n\n${isEmpty(paths) ? "(none)" : paths}`,
      ].join("\n\n");
    },
  }),

  defineTool({
    name: "update_mpls_settings",
    title: "Update MPLS Settings",
    annotations: WRITE_IDEMPOTENT,
    description: "Updates global MPLS settings (`/mpls settings set`).",
    inputSchema: {
      dynamic_label_range: z.string().optional().describe("e.g. '16-1048575'"),
      propagate_ttl: z.boolean().optional(),
      allow_fast_path: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      ctx.info("Updating /mpls settings");
      const menu = (await isRouterOS6(ctx)) ? "/mpls" : "/mpls settings";
      const base = `${menu} set`;
      const cmd = new Cmd(base)
        .opt("dynamic-label-range", a.dynamic_label_range)
        .bool("propagate-ttl", a.propagate_ttl)
        .bool("allow-fast-path", a.allow_fast_path)
        .unset(a.unset)
        .build();
      if (cmd === base) return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update MPLS settings: ${result}`;
      const details = await executeMikrotikCommand(`${menu} print`, ctx);
      return `MPLS settings updated successfully:\n\n${details}`;
    },
  }),
  rowOperation({
    name: "manage_ldp_mapping",
    title: "Manage ldp mapping",
    path: "/mpls ldp",
    operation: "manage",
    description:
      "Manage static local or remote LDP mappings. Creation requires dst_address and label. Remote creation also needs nexthop. Set accepts unset for vrf and for local dst-address. Refuse learned rows.",
    managedUnset: ["vrf", "dst-address"],
    fields: {
      copy_from: addSelectors.copy_from,
      dst_address: z.string().trim().min(1).optional(),
      label: z.number().int().min(16).max(1048575).optional(),
      nexthop: z.string().trim().min(1).optional(),
      vrf: z.string().trim().min(1).optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    required: ["dst_address", "label"],
    staticOnly: true,
    paths: { local: "/mpls ldp local-mapping", remote: "/mpls ldp remote-mapping" },
    validate: (a, op) => {
      if (a.direction === "remote" && Array.isArray(a.unset) && a.unset.some((k) => k !== "vrf"))
        return "Only local mappings may unset dst-address.";
      if (a.direction === "local" && a.nexthop) return "Local mappings cannot set nexthop.";
      if (a.direction === "remote" && op === "add" && !a.nexthop)
        return "Provide a remote nexthop.";
    },
  }),
  rowOperation({
    name: "set_mpls_ldp_key",
    title: "Set MPLS LDP instance authentication key",
    path: "/mpls ldp",
    operation: "set",
    description:
      "Set the TCP authentication key on one LDP instance by stable ID. This restarts the instance. Coordinate the change with peers first. Individual neighbor keys take precedence. Only row presence is verified.",
    fields: { tcp_md5_key: ldpKey },
    managedUnset: [],
    validate: ldpKeyError,
  }),
  rowOperation({
    name: "manage_ldp_neighbor",
    title: "Manage LDP neighbor",
    path: "/mpls ldp neighbor",
    operation: "manage",
    description:
      "Manage static LDP neighbors. Creation requires a transport address. Dynamic neighbors cannot be edited. Set accepts unset for send-targeted. To remove an override on RouterOS 7.26+, send only tcp-md5-key in unset on a disabled static neighbor. Check the inherited instance key before enabling. A TCP authentication key overrides the instance key. Changing it ends this session. Coordinate with the peer first.",
    managedUnset: ["send-targeted", "tcp-md5-key"],
    validate: ldpKeyError,
    fields: {
      copy_from: addSelectors.copy_from,
      tcp_md5_key: ldpKey.optional(),
      transport: z.string().trim().min(1).optional(),
      send_targeted: z.boolean().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    required: ["transport"],
    staticOnly: true,
  }),
];
