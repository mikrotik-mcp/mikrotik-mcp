/** RIP — `/routing rip` (instance, interface-template, static-neighbor, neighbor) — RouterOS v7. */
import {
  rowId,
  canonicalAddress,
  interfaceNameError,
  resolveSingleRowId,
  routingReferenceError,
  ripKeyChainError,
} from "./_row-operation";
import {
  routingInterfaces,
  resolveRoutingInterfaces,
  verifyRoutingTemplate,
} from "./_interface-refs";
import {
  legacyPrint,
  isRouterOS6,
  isRouterOS7172,
  routerOSVersion,
  printWithRowIds,
  ripAfi,
  isRouterOS725OrLater,
  ripRedistributionError,
} from "../core/routeros-v6";
import {
  scopedPeerAddress,
  ripSources,
  routeSources,
  ripRedistribute,
  ripTemplatePassword,
  originateDefault,
  unsetProperties,
} from "../core/schema";
import { redactSecrets } from "../utils/redact-secrets";
import { z } from "zod";
import { exactRouterOSDurationSeconds } from "../core/routeros-time";
import { ruleResolver } from "./_resolve-rule-id";
import { dedicatedUnset } from "../core/routeros-config-fields";
import { bgpReferenceError } from "./routing-bgp";
import type { ToolContext } from "../core/context";
import { addVerifiedRow, addSelectors, addWithDetails } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  looksLikeError,
  isEmpty,
  commandUnsupported,
  Cmd,
  quoted,
  readBackUnavailable,
} from "../core/routeros";

export function ripSeconds(value?: string | number) {
  if (typeof value !== "string") return value;
  return /^\d+$/.test(value) ? Number(value) : (exactRouterOSDurationSeconds(value) ?? undefined);
}
const ripTimer = (min: number) =>
  z
    .union([
      z.int().min(min).max(1800),
      z
        .string()
        .trim()
        .max(48)
        .refine((v) => {
          const n = ripSeconds(v);
          return n !== undefined && Number.isInteger(n) && n >= min && n <= 1800;
        }, "Expected a whole number of seconds within the RIP timer range."),
    ])
    .optional()
    .describe(`Whole seconds (${min}..1800) or an equivalent duration such as 1m30s.`);
const ripTimers = {
  route_timeout: ripTimer(5),
  route_gc_timeout: ripTimer(5),
  update_interval: ripTimer(1),
};

const UNSUPPORTED =
  "RIP is not available on this device (requires RouterOS v7 with the routing package).";

/** These v7 command trees omit RIP comments and the instance router-id. */
async function lacksRipComments(ctx: ToolContext) {
  return (await isRouterOS725OrLater(ctx)) || isRouterOS7172(await routerOSVersion(ctx.device));
}

const riPath = "/routing rip instance";
const ripClear = dedicatedUnset["/routing/rip/instance"]!.split(" ");
export const ripResetWarning =
  "On CHR 7.17.2, 7.25.3 and 7.26rc4, reset retains omitted timers, name, address family, VRF and disabled state. It clears omitted filter chains, route selection, redistribution, default origination and routing table. Repeat these to preserve routing policy.";
const ripSelector = {
  name: z.string().min(1).describe("Current RIP instance name."),
  instance_id: rowId
    .optional()
    .describe(
      "Stable .id from list_rip_instances. Required for repeated names. Both the ID and name must match.",
    ),
};
const ripRow = z
  .string()
  .regex(/^(?:\*[0-9a-fA-F]+|\d+)$/)
  .describe("One stable .id or zero-based row position. Prefer the .id.");
const ripOptions = {
  afi: z.enum(["ip", "ipv6"]).optional(),
  ...ripTimers,
  out_filter_select: z.string().trim().min(1).optional(),
  router_id: z.string().min(1).optional().describe("Omit on 7.17.2 and 7.25 or later."),
  vrf: z.string().trim().min(1).optional(),
  routing_table: z.string().trim().min(1).optional().describe("Exact routing table name."),
  redistribute: ripRedistribute.optional(),
  in_filter_chain: z.string().optional(),
  out_filter_chain: z.string().optional(),
  originate_default: originateDefault.optional(),
  comment: z.string().optional().describe("Omit on 7.17.2 and 7.25 or later."),
  disabled: z.boolean().optional(),
};
export const ripTimerFields = {
  "update-interval": ripTimers.update_interval,
  "route-timeout": ripTimers.route_timeout,
  "route-gc-timeout": ripTimers.route_gc_timeout,
};

type RipValues = Record<string, string | number | boolean | undefined>;

/** Repeated instance names are legal, so bind the requested name to one stable row. */
async function instanceId(ctx: ToolContext, name: string, id?: string) {
  if (!id) return resolveSingleRowId(riPath, "name", name, undefined, ctx);
  const check = new Cmd(`${riPath} print count-only where`)
    .set(".id", id)
    .raw("and")
    .set("name", name);
  if ((await executeMikrotikCommand(check.build(), ctx)).trim() === "1") return id;
}
const missingInstance =
  "Error: Expected one RIP instance. Check the name and instance_id in list_rip_instances. RIP may be unsupported on this router.";

/** Compare the stored routing policy, including cleared overrides and scoped peer addresses. */
function matchRipRow(check: Cmd, fields: RipValues, cleared: string[] = []) {
  for (const key of [
    "name",
    "afi",
    "vrf",
    "routing-table",
    "in-filter-chain",
    "out-filter-chain",
    "out-filter-select",
    "router-id",
    "comment",
    "originate-default",
    "redistribute",
    "route-timeout",
    "route-gc-timeout",
    "update-interval",
    "address",
    "instance",
  ]) {
    let value = fields[key] ?? (cleared.includes(key) ? "" : undefined);
    if (value === undefined) continue;
    if (key === "redistribute") {
      const selected = String(value).split(",");
      value = routeSources.filter((source) => selected.includes(source)).join(";");
    }
    if (key === "address") {
      const [address, scope] = String(value).split("%");
      value = canonicalAddress(address) + (scope ? `%${scope}` : "");
    }
    check.raw("and").raw(`([:tostr $"${key}"]=${quoted(value)})`);
  }
  if (typeof fields.disabled === "boolean") check.raw("and").switch("disabled", fields.disabled);
}

export async function verifyRipRow(
  ctx: ToolContext,
  path: string,
  id: string,
  fields: RipValues,
  cleared: string[] = [],
) {
  const check = new Cmd(`${path} print count-only where`).set(".id", id);
  matchRipRow(check, fields, cleared);
  if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
    return "Error: RIP row unconfirmed. Verify state before retrying.";
}

/** Build the same validated policy on add, copy and edit. */
async function writeInstance(
  ctx: ToolContext,
  a: z.infer<z.ZodObject<typeof ripOptions>> & {
    name: string;
    new_name?: string;
    copy_from?: string;
    instance_id?: string;
    unset?: string[];
  },
  creating: boolean,
) {
  if ((a.router_id !== undefined || a.comment !== undefined) && (await lacksRipComments(ctx)))
    return "Error: RIP instances do not accept router-id or comment on this version.";
  const unset = (a.unset ?? []).map((k) => k.replaceAll("_", "-"));
  const fields: Record<string, string | number | boolean> = {};
  if (creating || a.new_name) fields.name = a.new_name ?? a.name;
  for (const key of Object.keys(ripOptions) as (keyof typeof ripOptions)[]) {
    const value = a[key];
    if (value === undefined) continue;
    const field = key.replaceAll("_", "-");
    fields[field] = Object.hasOwn(ripTimerFields, field) ? ripSeconds(String(value))! : value;
  }
  if (
    new Set(unset).size !== unset.length ||
    unset.some((key) => !ripClear.includes(key) || fields[key] !== undefined)
  )
    return `Error: Unset distinct properties without assigning them. Allowed fields are ${ripClear.join(", ")}.`;
  if (!Object.keys(fields).length && !unset.length) return "No updates specified.";
  const error =
    (await ripRedistributionError(ctx, a.redistribute)) ?? (await bgpReferenceError(ctx, fields));
  if (error) return error;
  if (a.afi) fields.afi = await ripAfi(ctx, a.afi);
  const cmd = new Cmd(`${riPath} ${creating ? "add" : "set"}`);
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === "boolean") cmd.bool(key, value);
    else cmd.set(key, value);
  }
  if (creating) {
    if (a.copy_from)
      return addVerifiedRow(riPath, cmd, ctx, a, (id) => verifyRipRow(ctx, riPath, id, fields));
    const result = await addWithDetails(riPath, cmd, "RIP instance", ctx, (read) =>
      matchRipRow(read, fields),
    );
    return result.startsWith("Failed") && commandUnsupported(result) ? UNSUPPORTED : result;
  }
  const id = await instanceId(ctx, a.name, a.instance_id);
  if (!id) return missingInstance;
  const result = await executeMikrotikCommand(cmd.unset(unset).set("numbers", id).build(), ctx);
  if (commandUnsupported(result)) return UNSUPPORTED;
  if (looksLikeError(result)) return `Failed to update RIP instance: ${result}`;
  const name = a.new_name ?? a.name;
  const read = new Cmd(`${riPath} print detail show-ids where`).set(".id", id);
  matchRipRow(read, { ...fields, name }, unset);
  const details = await executeMikrotikCommand(read.build(), ctx).catch(() => "");
  if (
    readBackUnavailable(details) ||
    details.match(/^[ \t]*(\*[\dA-F]+)\s/im)?.[1]?.toUpperCase() !== id.toUpperCase()
  )
    return "Error: RIP instance update unconfirmed. Inspect the instance before retrying.";
  return `RIP instance '${name}' updated successfully:\n\n${details}`;
}

/** Resolve one row before removal and confirm that its ID disappeared. */
async function removeRip(
  ctx: ToolContext,
  path: string,
  selector: string | undefined,
  label: string,
  name?: string,
) {
  const id =
    name === undefined
      ? await ruleResolver(path)(selector!, ctx)
      : await instanceId(ctx, name, selector);
  if (!id)
    return name === undefined
      ? `Error: ${label} not found or unsupported. Refresh the list.`
      : missingInstance;
  const result = await executeMikrotikCommand(
    new Cmd(`${path} remove`).set("numbers", id).build(),
    ctx,
  );
  if (commandUnsupported(result)) return UNSUPPORTED;
  if (looksLikeError(result)) return `Failed to remove ${label}: ${result}`;
  const check = new Cmd(`${path} print count-only where`).set(".id", id);
  if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "0")
    return `Error: ${label} removal unconfirmed. Check the row before retrying.`;
  return `${label} '${id}' removed successfully.`;
}

export const routingRipTools: ToolModule = [
  // ── Instances ─────────────────────────────────────────────────────────────
  defineTool({
    name: "list_rip_instances",
    title: "List RIP Instances",
    annotations: READ,
    description:
      "List RIP process instances (`/routing rip instance`) — each instance is a RIPv2 or RIPng process with its own " +
      "address family, redistribution policy, and import/export filter chains. Use before creating or updating an instance " +
      "with add_rip_instance or update_rip_instance. For OSPF use the OSPF tools; for BGP use list_bgp_connections; " +
      "for static routes use list_routes. Returns all instance details including stable ID, VRF, redistribution " +
      "config, and enabled/disabled state. RouterOS 6 returns the global RIP configuration.",
    async handler(_a, ctx) {
      ctx.info("Listing RIP instances");
      const result = await executeMikrotikCommand(
        (await isRouterOS6(ctx))
          ? "/routing rip print"
          : "/routing rip instance print detail show-ids",
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result) ? "No RIP instances found." : `RIP INSTANCES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_rip_instance",
    title: "Add RIP Instance",
    annotations: WRITE,
    description:
      "Create a RIP process instance (`/routing rip instance add`) — the top-level RIPv2 process object that " +
      "governs route redistribution and filter chains. Required before attaching interfaces with " +
      'add_rip_interface_template. `redistribute` is a comma-separated list (e.g. "connected,static,ospf,bgp"); ' +
      "`originate_default` accepts never, if-installed, or always; `afi` selects IPv4 or IPv6. " +
      "Filter chains reference /routing filter. For OSPF use the OSPF tools; for BGP use " +
      "add_bgp_connection. Returns the created instance's detail including its name. Requires RouterOS v7 with " +
      "the routing package.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      name: z.string().trim().min(1).describe("Instance name. Prefer a unique name."),
      ...ripOptions,
    },
    async handler(a, ctx) {
      return writeInstance(ctx, a, true);
    },
  }),

  defineTool({
    name: "update_rip_instance",
    title: "Update RIP Instance",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modify an existing RIP process instance (`/routing rip instance set`) identified by its current name. Supply new_name to rename it. Use to " +
      "change redistribution policy, filter chains, address family, or enabled/disabled state without recreating the " +
      "instance. Obtain the name from list_rip_instances. For creating a new instance use add_rip_instance; for " +
      "removing one use remove_rip_instance. Returns the updated instance's detail. Requires RouterOS v7 with " +
      "the routing package.",
    inputSchema: {
      ...ripSelector,
      new_name: z.string().trim().min(1).optional(),
      ...ripOptions,
      unset: unsetProperties.describe(
        `Clear one or more overrides. Choose from ${ripClear.join(", ")}. Snake case is also accepted.`,
      ),
    },
    async handler(a, ctx) {
      return writeInstance(ctx, a, false);
    },
  }),

  defineTool({
    name: "remove_rip_instance",
    title: "Remove RIP Instance",
    annotations: DESTRUCTIVE,
    description:
      "Delete a RIP process instance (`/routing rip instance remove`) by its name, removing the process and all " +
      "associated routing state. Obtain the name from list_rip_instances. Remove associated interface templates " +
      "first with remove_rip_interface_template to avoid orphaned entries. To disable without deleting use " +
      "update_rip_instance with disabled=true. Requires RouterOS v7 with the routing package.",
    inputSchema: ripSelector,
    async handler(a, ctx) {
      return removeRip(ctx, riPath, a.instance_id, "RIP instance", a.name);
    },
  }),

  // ── Interface templates ───────────────────────────────────────────────────
  defineTool({
    name: "list_rip_interface_templates",
    title: "List RIP Interface Templates",
    annotations: READ,
    description:
      "List RIP interface templates (`/routing rip interface-template`) — records that bind one or more interfaces " +
      "to a RIP instance and set per-link options such as passive mode and authentication key-chain. Use to inspect " +
      "which interfaces participate in RIP before adding or removing templates with add_rip_interface_template or " +
      "remove_rip_interface_template. For static unicast neighbors use list_rip_static_neighbors; for discovered " +
      "active peers use list_rip_neighbors. Returns all templates with their instance, interface(s), passive, " +
      "key-chain, and enabled/disabled state. RouterOS 6 lists RIP interfaces. Use the stable ID for removal.",
    async handler(_a, ctx) {
      ctx.info("Listing RIP interface templates");
      const result = await executeMikrotikCommand(
        (await isRouterOS6(ctx))
          ? legacyPrint(
              "/routing rip interface print detail show-ids",
              ".id,interface,disabled,passive,send,receive,authentication,authentication-key-id,split-horizon,poison-reverse,comment",
            )
          : "/routing rip interface-template print detail show-ids",
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result)
        ? "No RIP interface templates found."
        : `RIP INTERFACE TEMPLATES:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "add_rip_interface_template",
    title: "Add RIP Interface Template",
    annotations: WRITE,
    description:
      "Bind interfaces to a RIP instance (`/routing rip interface-template add`) so they participate in RIP " +
      "route advertisement. The `instance` must already exist — create it first with add_rip_instance. " +
      "`passive=true` suppresses outbound RIP updates while still receiving; `key_chain` names a /routing " +
      "rip keys chain for MD5 authentication. For static unicast neighbors on non-broadcast links use " +
      "add_rip_static_neighbor instead. Returns the new template's .id. On RouterOS 6 use the default " +
      "instance and one interface or all.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      source_addresses: ripSources.optional(),
      use_bfd: z.boolean().optional(),
      cost: z.int().min(0).max(4294967295).optional(),
      password: ripTemplatePassword.optional(),

      instance: z.string().describe("RIP instance name"),
      interfaces: routingInterfaces
        .optional()
        .describe(
          "Comma-separated exact interface names, list names or stable IDs. Omit to inherit on copy. An empty string clears the list. RouterOS 6 requires one interface or all.",
        ),
      mode: z.enum(["passive", "strict"]).optional(),
      passive: z.boolean().optional(),
      split_horizon: z.boolean().optional().describe("Enable split-horizon loop prevention"),
      poison_reverse: z.boolean().optional().describe("Advertise back with infinite metric"),
      key_chain: z
        .string()
        .min(1)
        .optional()
        .describe(
          "Exact name of a chain with an enabled RIP key. On RouterOS 7 the chain takes precedence when password is also supplied.",
        ),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Adding RIP interface template for instance ${a.instance}`);
      if (a.comment !== undefined && (await lacksRipComments(ctx)))
        return "Error: RIP interface templates do not support comments on this version.";
      if (a.mode !== undefined && a.passive !== undefined) return "Error: Choose mode or passive.";
      const legacy = await isRouterOS6(ctx);
      if (legacy && a.instance !== "default")
        return "Error: RouterOS 6 has only the default instance.";
      const path = legacy ? "/routing rip interface" : "/routing rip interface-template";
      if (!legacy) {
        const error = await routingReferenceError(ctx, "RIP", { instance: a.instance });
        if (error) return error;
        if (a.key_chain !== undefined) {
          const missing = await ripKeyChainError(ctx, a.key_chain);
          if (missing) return missing;
        }
      }
      const resolved =
        legacy || a.interfaces === undefined
          ? undefined
          : await resolveRoutingInterfaces(ctx, a.interfaces);
      if (!legacy && a.interfaces !== undefined && !resolved)
        return "Error: Supply exact RIP interface or list names or stable IDs.";
      const cmd = new Cmd(`${path} add`)
        .opt("instance", legacy ? undefined : a.instance)
        .bool("use-bfd", a.use_bfd)
        .opt("cost", a.cost)
        .opt("password", a.password)
        .opt("key-chain", a.key_chain)
        .opt("comment", a.comment);
      if (legacy) {
        if (
          a.mode === "strict" ||
          a.source_addresses !== undefined ||
          a.use_bfd !== undefined ||
          a.cost !== undefined ||
          a.password !== undefined
        )
          return "Error: These RIP template options require RouterOS 7.";
        if (!a.interfaces || a.interfaces.includes(","))
          return "Error: RouterOS 6 requires one RIP interface or all.";
        if (a.interfaces !== "all") {
          const check = new Cmd("/interface print count-only where").set(
            rowId.safeParse(a.interfaces).success ? ".id" : "name",
            a.interfaces,
          );
          if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
            return "Error: Supply one exact RouterOS 6 interface name or ID.";
        }
        cmd.set("interface", a.interfaces);
        cmd.bool("passive", a.mode === "passive" ? true : a.passive);
      } else {
        if (resolved) cmd.set("interfaces", resolved.ids);
        if (a.source_addresses !== undefined) cmd.set("source-addresses", a.source_addresses);
        if (a.copy_from && a.passive === false) cmd.switch("mode", false);
        else cmd.opt("mode", a.mode ?? (a.passive ? "passive" : undefined));
      }
      if (a.split_horizon !== undefined) cmd.bool("split-horizon", a.split_horizon);
      if (a.poison_reverse !== undefined) cmd.bool("poison-reverse", a.poison_reverse);
      cmd.bool("disabled", a.disabled);

      return addVerifiedRow(
        path,
        cmd,
        ctx,
        a,
        resolved
          ? (id) => verifyRoutingTemplate(ctx, path, id, "instance", a.instance, resolved.names)
          : undefined,
      ).catch(() => "Error: Creation unconfirmed. Check the table before retrying.");
    },
  }),

  defineTool({
    name: "remove_rip_interface_template",
    title: "Remove RIP Interface Template",
    annotations: DESTRUCTIVE,
    description:
      "Remove a RIP interface template (`/routing rip interface-template remove`) by its `.id`, detaching the " +
      "bound interfaces from the RIP instance. Obtain the `.id` from list_rip_interface_templates. To re-configure " +
      "instead of removing, delete and recreate with add_rip_interface_template. Requires RouterOS v7 with the " +
      "routing package.",
    inputSchema: { template_id: ripRow },
    async handler(a, ctx) {
      const path = (await isRouterOS6(ctx))
        ? "/routing rip interface"
        : "/routing rip interface-template";
      return removeRip(ctx, path, a.template_id, "RIP interface template");
    },
  }),

  // ── Static neighbors ──────────────────────────────────────────────────────
  defineTool({
    name: "list_rip_static_neighbors",
    title: "List RIP Static Neighbors",
    annotations: READ,
    description:
      "List manually configured RIP static neighbors (`/routing rip static-neighbor`) — IPv4 or IPv6 unicast targets for " +
      "RIP updates on non-broadcast or point-to-point links where multicast does not reach. Use before adding or " +
      "removing entries with add_rip_static_neighbor or remove_rip_static_neighbor. For dynamically discovered " +
      "active peers see list_rip_neighbors; for interface participation config see list_rip_interface_templates. " +
      "Returns stable ID, address, instance and enabled state. RouterOS 6 uses /routing rip neighbor.",
    async handler(_a, ctx) {
      ctx.info("Listing RIP static neighbors");
      const result = await executeMikrotikCommand(
        (await isRouterOS6(ctx))
          ? await printWithRowIds("/routing rip neighbor print detail show-ids", ctx)
          : "/routing rip static-neighbor print detail show-ids",
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result)
        ? "No RIP static neighbors found."
        : `RIP STATIC NEIGHBORS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_rip_static_neighbor",
    title: "Add RIP Static Neighbor",
    annotations: WRITE,
    description:
      "Add a static RIP neighbor entry (`/routing rip static-neighbor add`) to unicast RIP updates to a specific " +
      "IPv4 or IPv6 address, optionally scoped with %interface. RouterOS 6 accepts only an unscoped IPv4 address. Optionally select a RIP instance by name " +
      "(obtain from list_rip_instances). For multicast-reachable peers, binding an interface with " +
      "add_rip_interface_template is sufficient. Returns a confirmation message on success.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      address: scopedPeerAddress,
      instance: z.string().optional().describe("RIP instance name"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Adding RIP static neighbor ${a.address}`);
      if (a.comment !== undefined && (await lacksRipComments(ctx)))
        return "Error: RIP static neighbors do not support comments on this version.";
      const legacy = await isRouterOS6(ctx);
      if (legacy && a.instance && a.instance !== "default")
        return "Error: RouterOS 6 has only the default instance.";
      if (legacy && !z.ipv4().safeParse(a.address).success)
        return "Error: RouterOS 6 RIP neighbors require one unscoped IPv4 address.";
      const path = legacy ? "/routing rip neighbor" : "/routing rip static-neighbor";
      if (!legacy) {
        const error = await routingReferenceError(ctx, "RIP", { instance: a.instance });
        if (error) return error;
      }
      const scope = a.address.split("%")[1];
      if (scope) {
        const issue = await interfaceNameError(ctx, scope);
        if (issue) return issue;
      }
      const cmd = new Cmd(`${path} add`)
        .set("address", a.address)
        .opt("instance", legacy ? undefined : a.instance)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);

      return addVerifiedRow(path, cmd, ctx, a, (id) =>
        verifyRipRow(ctx, path, id, { ...a, instance: legacy ? undefined : a.instance }),
      );
    },
  }),

  defineTool({
    name: "remove_rip_static_neighbor",
    title: "Remove RIP Static Neighbor",
    annotations: DESTRUCTIVE,
    description:
      "Delete a static RIP neighbor entry (`/routing rip static-neighbor remove`) by its `.id`, stopping unicast " +
      "RIP updates to that peer. Obtain the `.id` from list_rip_static_neighbors. The link itself is " +
      "unaffected. On RouterOS 6 this removes a /routing rip neighbor.",
    inputSchema: { neighbor_id: ripRow },
    async handler(a, ctx) {
      const path = (await isRouterOS6(ctx))
        ? "/routing rip neighbor"
        : "/routing rip static-neighbor";
      return removeRip(ctx, path, a.neighbor_id, "RIP static neighbor");
    },
  }),

  // ── Operational neighbors (read-only) ─────────────────────────────────────
  defineTool({
    name: "list_rip_neighbors",
    title: "List Active RIP Neighbors",
    annotations: READ,
    description:
      "List dynamically discovered RIP peers (`/routing rip neighbor`) — read-only operational state showing " +
      "which IPv4 peers this router is currently exchanging routes with, including last-update timestamps. For " +
      "manually configured unicast targets see list_rip_static_neighbors; for interface participation config see " +
      "list_rip_interface_templates. For BGP peers use list_bgp_sessions; for static routes use list_routes. " +
      "Returns peer addresses, uptime, and last-update timing. Requires RouterOS v7 with the routing package.",
    async handler(_a, ctx) {
      ctx.info("Listing RIP neighbors");
      const result = await executeMikrotikCommand("/routing rip neighbor print detail", ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result) ? "No RIP neighbors found." : `RIP NEIGHBORS:\n\n${result}`;
    },
  }),
];
