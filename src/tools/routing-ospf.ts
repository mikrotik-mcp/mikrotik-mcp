/** OSPF — `/routing ospf` (instance, area, area-range, interface-template, neighbor, lsa) — RouterOS v7. */
import { prepareRename, replacementName } from "./_checked-write";
import {
  printWithRowIds,
  isRouterOS6,
  isRouterOS7172,
  routerOSVersion,
  isRouterOS725OrLater,
} from "../core/routeros-v6";
import {
  routingInterfaces,
  resolveRoutingInterfaces,
  verifyRoutingTemplate,
} from "./_interface-refs";
import {
  rowId,
  resolveSingleRowId,
  referenceCondition,
  routingReferenceError,
} from "./_row-operation";
import type { ToolContext } from "../core/context";
import {
  originateDefault,
  unsetProperties,
  ospfLinkTimer,
  ospfNetwork,
  hostOrNetwork,
  ospfNetworks,
  routerUint32,
} from "../core/schema";
import { z } from "zod";
import { addVerifiedRow, addSelectors } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  looksLikeError,
  isEmpty,
  commandUnsupported,
  Cmd,
  quoted,
  extractCreatedId,
  whereClause,
} from "../core/routeros";

const UNSUPPORTED =
  "OSPF is not available on this device (requires RouterOS v7 with the routing package).";

/** Older RouterOS builds can print only the flag legend or LSA column headings. */
function emptyOspfTable(result: string) {
  const line = result.trim();
  return (
    isEmpty(result) ||
    (!/[\r\n]/.test(line) &&
      (line.startsWith("Flags:") || /\bAREA\b.*\bTYPE\b.*\bORIGINATOR\b/.test(line)))
  );
}

export const ospfResetWarnings: Record<string, string> = {
  "/routing/ospf/area":
    "Repeat default-cost, no-summaries and nssa-translator to preserve them. On 7.17.2, omitted area-id and type revert to 0.0.0.0 and default.",
  "/routing/ospf/area/range":
    "An omitted advertise flag becomes yes, even on a previously suppressed range. Omitted cost returns to automatic.",
  "/routing/ospf/static-neighbor":
    "Omitted instance-id and poll-interval return to 0 and 2m. RouterOS 7.17.2 requires an interface suffix on the address.",
};

type OspfFields = Record<string, string | boolean | number | undefined>;

/** Use the same CLI spelling for the write and the saved-row check. */
export function ospfField(
  cmd: Cmd,
  key: string,
  value: string | boolean | number,
  legacy: boolean,
) {
  if (key === "no-summaries") {
    const suppress = value === true || value === "yes";
    return legacy ? cmd.bool("inject-summary-lsas", !suppress) : cmd.switch(key, suppress);
  }
  if (legacy && key === "nssa-translator")
    return cmd.set(
      "translator-role",
      value === "yes"
        ? "translate-always"
        : value === "no"
          ? "translate-never"
          : "translate-candidate",
    );
  if (legacy && key === "prefix")
    return cmd.set("range", String(value).includes("/") ? value : `${value}/32`);
  return typeof value === "boolean" ? cmd.bool(key, value) : cmd.set(key, value);
}

/** Check the selected OSPF row, including defaults restored by reset or unset. */
export async function verifyOspfRow(
  ctx: ToolContext,
  path: string,
  id: string,
  fields: OspfFields,
  unset: string[] = [],
  reset = false,
) {
  const legacy = await isRouterOS6(ctx);
  const early = isRouterOS7172(await routerOSVersion(ctx.device));
  const expected: OspfFields = { ...fields };
  if (reset) {
    if (path === "/routing ospf area range") expected.advertise ??= true;
    if (path === "/routing ospf static-neighbor") {
      expected["poll-interval"] ??= "2m";
      expected["instance-id"] ??= 0;
    }
    if (path === "/routing ospf area" && early) {
      expected["area-id"] ??= "0.0.0.0";
      expected.type ??= "default";
    }
  }
  const check = new Cmd(`${path} print count-only where`).set(".id", id);
  for (const key of unset) {
    if (expected[key] !== undefined) continue;
    check.raw("and");
    if (key === "nssa-translator" && early)
      check.raw(
        '((type=nssa and nssa-translator=candidate) or (type!=nssa and [:tostr $"nssa-translator"]=""))',
      );
    else check.raw(`([:tostr $"${key}"]="")`);
  }
  for (const [key, value] of Object.entries(expected)) {
    if (value === undefined || key === "copy-from") continue;
    check.raw("and");
    if (key === "comment" && value === "") check.switch(key, false);
    else ospfField(check, key, value, legacy);
  }
  if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
    return "Error: OSPF settings unconfirmed. Verify the selected row before retrying.";
}

/** RouterOS 6 has IPv4 ranges and reserves the maximum 24-bit route metric. */
export function legacyOspfRangeError(prefix: unknown, cost: unknown) {
  if (prefix !== undefined && !hostOrNetwork(4).safeParse(prefix).success)
    return "Error: RouterOS 6 requires an IPv4 host or aligned network.";
  if (Number(cost) > 16777214) return "Error: RouterOS 6 OSPF range cost must be 0..16777214.";
}

async function addOspfRow(ctx: ToolContext, path: string, fields: OspfFields, copy_from?: string) {
  const legacy = await isRouterOS6(ctx);
  const cmd = new Cmd(`${path} add`);
  for (const [key, value] of Object.entries(fields))
    if (value !== undefined) ospfField(cmd, key, value, legacy);
  return addVerifiedRow(path, cmd, ctx, { copy_from }, (id) =>
    verifyOspfRow(ctx, path, id, fields),
  );
}

async function changeOspfRow(
  path: string,
  cmd: Cmd,
  ctx: ToolContext,
  removeId?: string,
  areaName?: string,
) {
  if (removeId) {
    const check = new Cmd(`${path} print count-only where`).set(".id", removeId);
    if (areaName !== undefined) check.raw("and").set("name", areaName);
    const count = await executeMikrotikCommand(check.build(), ctx);
    if (commandUnsupported(count)) return UNSUPPORTED;
    if (count.trim() !== "1")
      return "Error: OSPF row missing or ambiguous. Refresh before removing.";
  }
  const response = await executeMikrotikCommand(
    removeId ? cmd.build() : `:put [${cmd.build()}]`,
    ctx,
  );
  if (commandUnsupported(response)) return UNSUPPORTED;
  if (looksLikeError(response))
    return `Failed to ${removeId ? "remove" : "add"} OSPF row: ${response}`;
  const id = removeId ?? extractCreatedId(response);
  if (id) {
    const check = new Cmd(`${path} print count-only where`).set(".id", id);
    const count = await executeMikrotikCommand(check.build(), ctx).catch(() => "");
    if (count.trim() === (removeId ? "0" : "1"))
      return `OSPF row ${id} ${removeId ? "removed" : "added"} successfully in ${path}.`;
  }
  return "Error: OSPF change unconfirmed. Refresh the table before retrying.";
}

export const routingOspfTools: ToolModule = [
  // ── Instances ─────────────────────────────────────────────────────────────
  defineTool({
    name: "list_ospf_instances",
    title: "List OSPF Instances",
    annotations: READ,
    description:
      "List all OSPF instances (`/routing ospf instance`) — each instance is one OSPF process with a fixed " +
      "protocol version (2=OSPFv2/IPv4, 3=OSPFv3/IPv6), router-id, redistribution list, and import/export " +
      "filter chains. Use this to verify running processes before adding areas or interface templates. " +
      "For area topology use list_ospf_areas; for per-link config use list_ospf_interface_templates; " +
      "for adjacency state use list_ospf_neighbors. Returns full detail for every instance including disabled ones.",
    async handler(_a, ctx) {
      ctx.info("Listing OSPF instances");
      const result = await executeMikrotikCommand("/routing ospf instance print detail", ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result) ? "No OSPF instances found." : `OSPF INSTANCES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_ospf_instance",
    title: "Add OSPF Instance",
    annotations: WRITE,
    description:
      "Create an OSPF instance (`/routing ospf instance add`) — the top-level OSPF process. " +
      "`version` 2 = OSPFv2 (IPv4 routing), 3 = OSPFv3 (IPv6 routing); each address family needs its own instance. " +
      "`router_id` may be an IPv4 address, 'main', or the name of a `/routing id`. " +
      "`redistribute` is a comma-separated list (connected,static,rip,bgp,…). " +
      "Requires RouterOS v7 with the routing package. " +
      "After creating an instance, add areas with add_ospf_area and bind interfaces with add_ospf_interface_template. " +
      "Returns the created instance's full detail.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      out_filter_select: z.string().trim().min(1).optional(),
      routing_table: z.string().trim().min(1).optional(),

      name: z.string().trim().min(1).describe("Unique instance name"),
      version: z.number().int().min(2).max(3).optional().describe("2 = OSPFv2, 3 = OSPFv3"),
      router_id: z.string().optional().describe("IPv4 address, 'main', or a /routing id name"),
      vrf: z.string().optional(),
      redistribute: z.string().optional().describe('Comma list, e.g. "connected,static"'),
      in_filter_chain: z.string().optional().describe("Routing filter chain for received routes"),
      out_filter_chain: z
        .string()
        .optional()
        .describe("Routing filter chain for redistributed routes"),
      originate_default: originateDefault.optional().describe("never, if-installed, or always"),
      domain_id: z.string().optional().describe("OSPF domain ID (MPLS VPN PE-CE OSPF)"),
      domain_tag: routerUint32.optional().describe("OSPF domain tag (MPLS VPN PE-CE OSPF)"),
      use_dn: z.boolean().optional().describe("Use/ignore DN bit on OSPF routes (MPLS VPN)"),
      mpls_te_area: z.string().optional().describe("Area used for MPLS traffic engineering"),
      mpls_te_address: z.string().optional().describe("Router address advertised for MPLS TE"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Adding OSPF instance: ${a.name}`);
      const legacy = await isRouterOS6(ctx);
      if (legacy && a.version !== undefined && a.version !== 2)
        return "Error: RouterOS 6 uses a separate OSPFv3 menu.";
      const cmd = new Cmd("/routing ospf instance add")
        .set("name", a.name)
        .opt("version", legacy ? undefined : (a.version ?? (a.copy_from ? undefined : 2)))
        .opt("out-filter-select", a.out_filter_select)
        .opt("routing-table", a.routing_table)
        .opt("router-id", a.router_id)
        .opt("vrf", a.vrf)
        .opt("redistribute", a.redistribute)
        .opt("in-filter-chain", a.in_filter_chain)
        .opt("out-filter-chain", a.out_filter_chain)
        .opt("originate-default", a.originate_default)
        .opt("domain-id", a.domain_id)
        .opt("domain-tag", a.domain_tag)
        .opt("mpls-te-area", a.mpls_te_area)
        .opt("mpls-te-address", a.mpls_te_address);
      if (a.use_dn !== undefined) cmd.bool("use-dn", a.use_dn);
      cmd.opt("comment", a.comment).bool("disabled", a.disabled);

      if (a.copy_from) return addVerifiedRow("/routing ospf instance", cmd, ctx, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to add OSPF instance: ${result}`;
      const details = await executeMikrotikCommand(
        `/routing ospf instance print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `OSPF instance '${a.name}' added successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "update_ospf_instance",
    title: "Update OSPF Instance",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Update an existing OSPF instance (`/routing ospf instance set`) by name — change router-id, " +
      "redistribution list, import/export filter chains, originate-default policy, comment, or disabled state. " +
      "Only supplied fields are modified; omitting a field leaves it unchanged. " +
      "`name` identifies the target instance (use list_ospf_instances to find names). " +
      "Returns the updated instance detail. To remove an instance entirely use remove_ospf_instance.",
    inputSchema: {
      new_name: replacementName,
      out_filter_select: z.string().trim().min(1).optional(),
      routing_table: z.string().trim().min(1).optional(),
      vrf: z.string().trim().min(1).optional(),
      version: z.number().int().min(2).max(3).optional(),

      unset: unsetProperties,
      name: z.string().describe("Existing OSPF instance name"),
      router_id: z.string().optional(),
      redistribute: z.string().optional(),
      in_filter_chain: z.string().optional(),
      out_filter_chain: z.string().optional(),
      originate_default: originateDefault.optional(),
      domain_id: z.string().optional().describe("OSPF domain ID (MPLS VPN PE-CE OSPF)"),
      domain_tag: routerUint32.optional().describe("OSPF domain tag (MPLS VPN PE-CE OSPF)"),
      use_dn: z.boolean().optional().describe("Use/ignore DN bit on OSPF routes (MPLS VPN)"),
      mpls_te_area: z.string().optional().describe("Area used for MPLS traffic engineering"),
      mpls_te_address: z.string().optional().describe("Router address advertised for MPLS TE"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Updating OSPF instance: ${a.name}`);
      const rename = await prepareRename("/routing ospf instance", a, ctx);
      if (typeof rename === "string") return rename;
      const base = rename?.base ?? `/routing ospf instance set [find name=${quoted(a.name)}]`;
      const cmd = new Cmd(base)
        .opt("name", a.new_name)
        .opt("out-filter-select", a.out_filter_select)
        .opt("routing-table", a.routing_table)
        .opt("vrf", a.vrf)
        .opt("version", a.version)
        .opt("router-id", a.router_id)
        .opt("redistribute", a.redistribute)
        .opt("in-filter-chain", a.in_filter_chain)
        .opt("out-filter-chain", a.out_filter_chain)
        .opt("originate-default", a.originate_default)
        .opt("domain-id", a.domain_id)
        .opt("domain-tag", a.domain_tag)
        .opt("mpls-te-area", a.mpls_te_area)
        .opt("mpls-te-address", a.mpls_te_address);
      if (a.use_dn !== undefined) cmd.bool("use-dn", a.use_dn);
      if (a.comment !== undefined) cmd.set("comment", a.comment);
      if (a.disabled !== undefined) cmd.bool("disabled", a.disabled);

      const built = cmd.unset(a.unset).build();
      if (built === base) return "No updates specified.";
      if (rename) return rename.write(built);

      const result = await executeMikrotikCommand(built, ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to update OSPF instance: ${result}`;
      const details = await executeMikrotikCommand(
        `/routing ospf instance print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `OSPF instance '${a.name}' updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_ospf_instance",
    title: "Remove OSPF Instance",
    annotations: DESTRUCTIVE,
    description:
      "Remove an OSPF instance by name (`/routing ospf instance remove`) — permanently stops the named OSPF process. " +
      "Use list_ospf_instances to find the instance name. " +
      "Remove dependent areas (remove_ospf_area), area ranges (remove_ospf_area_range), and interface templates " +
      "(remove_ospf_interface_template) first to avoid orphaned config or removal errors. " +
      "Irreversible — all OSPF adjacencies for that process will drop immediately. " +
      "For a non-destructive pause use update_ospf_instance with disabled=true.",
    inputSchema: { name: z.string().describe("OSPF instance name to remove") },
    async handler(a, ctx) {
      ctx.info(`Removing OSPF instance: ${a.name}`);
      const result = await executeMikrotikCommand(
        `/routing ospf instance remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to remove OSPF instance: ${result}`;
      return `OSPF instance '${a.name}' removed successfully.`;
    },
  }),

  // ── Areas ─────────────────────────────────────────────────────────────────
  defineTool({
    name: "list_ospf_areas",
    title: "List OSPF Areas",
    annotations: READ,
    description:
      "List all OSPF areas (`/routing ospf area`) — areas group links within an OSPF instance and control " +
      "LSA flooding scope; `type` is default (normal), stub, or nssa; area-id 0.0.0.0 is the backbone. " +
      "Use this to verify area membership before adding area ranges or interface templates. " +
      "For prefix summarisation use list_ospf_area_ranges; for adjacency health use list_ospf_neighbors. " +
      "Returns full detail for every area including its instance and type.",
    async handler(_a, ctx) {
      ctx.info("Listing OSPF areas");
      const result = await executeMikrotikCommand(
        await printWithRowIds("/routing ospf area print detail show-ids", ctx),
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result) ? "No OSPF areas found." : `OSPF AREAS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_ospf_area",
    title: "Add OSPF Area",
    annotations: WRITE,
    description:
      "Create an OSPF area (`/routing ospf area add`) within a named instance — area-id must be in IPv4 " +
      "dotted notation (backbone = '0.0.0.0'). `type` controls LSA flooding: default (normal), stub (no external " +
      "LSAs), or nssa (allow external redistribution via NSSA LSAs). `no_summaries=true` makes a totally-stubby " +
      "or totally-NSSA area by blocking summary LSAs. " +
      "Requires the instance to already exist (add_ospf_instance). " +
      "After adding an area, bind interfaces to it with add_ospf_interface_template. " +
      "Returns a success confirmation.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      nssa_translator: z.enum(["candidate", "no", "yes"]).optional(),

      name: z
        .string()
        .trim()
        .min(1)
        .describe("Area name. Prefer a unique name within this router."),
      area_id: z.ipv4().describe('Area id in IPv4 notation, e.g. "0.0.0.0" for backbone'),
      instance: z.string().describe("OSPF instance name this area belongs to"),
      type: z.enum(["default", "stub", "nssa"]).optional(),
      no_summaries: z
        .boolean()
        .optional()
        .describe("Make a totally-stubby/NSSA area (block summary LSAs)"),
      default_cost: z
        .int()
        .min(0)
        .max(4294967295)
        .optional()
        .describe("Cost of the default route an ABR injects into a stub/NSSA area"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (a.nssa_translator !== undefined && a.type !== "nssa")
        return "Error: nssa_translator requires type=nssa.";
      const error = await routingReferenceError(ctx, "OSPF", { instance: a.instance });
      if (error) return error;
      ctx.info(`Adding OSPF area: ${a.name}`);
      return addOspfRow(
        ctx,
        "/routing ospf area",
        {
          name: a.name,
          "area-id": a.area_id,
          instance: a.instance,
          type: a.type,
          "nssa-translator": a.nssa_translator,
          "default-cost": a.default_cost,
          "no-summaries": a.no_summaries,
          comment: a.comment,
          disabled: a.disabled,
        },
        a.copy_from,
      );
    },
  }),

  defineTool({
    name: "remove_ospf_area",
    title: "Remove OSPF Area",
    annotations: DESTRUCTIVE,
    description:
      "Remove an OSPF area by name (`/routing ospf area remove`) — permanently deletes the area and its " +
      "association with the instance. Use list_ospf_areas to find the area name. " +
      "Remove any area ranges (remove_ospf_area_range) and interface templates (remove_ospf_interface_template) " +
      "that reference this area first to avoid orphaned config or removal errors.",
    inputSchema: {
      name: z.string().min(1).describe("Current OSPF area name."),
      row_id: rowId
        .optional()
        .describe("Matching stable .id from list_ospf_areas. Required for repeated names."),
    },
    async handler(a, ctx) {
      const path = "/routing ospf area";
      const id = a.row_id ?? (await resolveSingleRowId(path, "name", a.name, undefined, ctx));
      if (!id)
        return "Error: Expected one OSPF area. Check the name and row_id in list_ospf_areas or whether OSPF is unsupported.";
      return changeOspfRow(path, new Cmd(`${path} remove`).set("numbers", id), ctx, id, a.name);
    },
  }),

  // ── Area ranges (summarisation) ───────────────────────────────────────────
  defineTool({
    name: "list_ospf_area_ranges",
    title: "List OSPF Area Ranges",
    annotations: READ,
    description:
      "List OSPF area summarisation ranges (`/routing ospf area range`) — aggregate prefixes that an ABR " +
      "(area border router) advertises to condense intra-area routes into fewer inter-area Type-3 LSAs. " +
      "Use this to verify summarisation config before adding or removing ranges. " +
      "For the areas themselves use list_ospf_areas. " +
      "Returns full detail including prefix, area, cost, and advertise flag.",
    async handler(_a, ctx) {
      ctx.info("Listing OSPF area ranges");
      const result = await executeMikrotikCommand(
        await printWithRowIds("/routing ospf area range print detail show-ids", ctx),
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result) ? "No OSPF area ranges found." : `OSPF AREA RANGES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_ospf_area_range",
    title: "Add OSPF Area Range",
    annotations: WRITE,
    description:
      "Add an OSPF area summarisation range (`/routing ospf area range add`) to a named area — the ABR will " +
      "aggregate matching intra-area prefixes into a single Type-3 LSA advertised to other areas. " +
      "`advertise=false` suppresses advertisement of the range. " +
      "`cost` overrides the auto-computed metric. RouterOS 6 accepts IPv4 only and cost up to 16777214. Area must already exist (add_ospf_area). " +
      "`prefix` is the aggregate prefix, e.g. '10.10.0.0/16'. " +
      "Use list_ospf_area_ranges to verify after creation. Returns a success confirmation.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      area: z.string().min(1).describe("OSPF area name"),
      prefix: ospfNetwork,
      advertise: z.boolean().optional().describe("Advertise the summary (false suppresses it)"),
      cost: z.int().min(0).max(4294967295).optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const error = await routingReferenceError(ctx, "OSPF", { area: a.area });
      if (error) return error;
      ctx.info(`Adding OSPF area range ${a.prefix} to ${a.area}`);
      if (await isRouterOS6(ctx)) {
        const issue = legacyOspfRangeError(a.prefix, a.cost);
        if (issue) return issue;
      }
      return addOspfRow(
        ctx,
        "/routing ospf area range",
        {
          area: a.area,
          prefix: a.prefix,
          advertise: a.advertise ?? (a.copy_from ? undefined : true),
          cost: a.cost,
          comment: a.comment,
          disabled: a.disabled,
        },
        a.copy_from,
      );
    },
  }),

  defineTool({
    name: "remove_ospf_area_range",
    title: "Remove OSPF Area Range",
    annotations: DESTRUCTIVE,
    description:
      "Remove an OSPF area summarisation range (`/routing ospf area range remove`) by its `.id` — " +
      "use list_ospf_area_ranges to obtain the id (e.g. '*1'). " +
      "The ABR will revert to advertising individual intra-area prefixes instead of the aggregate.",
    inputSchema: { range_id: rowId },
    async handler(a, ctx) {
      const cmd = new Cmd("/routing ospf area range remove").set("numbers", a.range_id);
      return changeOspfRow("/routing ospf area range", cmd, ctx, a.range_id);
    },
  }),

  // ── Interface templates ───────────────────────────────────────────────────
  defineTool({
    name: "list_ospf_interface_templates",
    title: "List OSPF Interface Templates",
    annotations: READ,
    description:
      "List OSPF interface templates (`/routing ospf interface-template`) — templates bind interfaces or network " +
      "prefixes to an area and set per-link OSPF parameters (cost, type, timers, authentication, passive). " +
      "Templates activate OSPF on matched links. Use read_routeros_table on /routing/ospf/interface for live settings. " +
      "Use this before adding or removing templates. " +
      "For area membership use list_ospf_areas; for active adjacencies use list_ospf_neighbors. " +
      "Returns template IDs, areas, interfaces, networks and authentication settings on RouterOS v7.",
    async handler(_a, ctx) {
      ctx.info("Listing OSPF interface templates");
      const result = await executeMikrotikCommand(
        (await isRouterOS6(ctx))
          ? "/routing ospf interface print detail"
          : "/routing ospf interface-template print detail show-ids",
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      return isEmpty(result)
        ? "No OSPF interface templates found."
        : `OSPF INTERFACE TEMPLATES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_ospf_interface_template",
    title: "Add OSPF Interface Template",
    annotations: WRITE,
    description:
      "Bind interfaces or network prefixes to an OSPF area (`/routing ospf interface-template add`). " +
      "Match links via `interfaces` (interface or interface-list name) and/or `networks` (prefix, " +
      "e.g. '10.0.0.0/24'). `type` sets the link model: broadcast (LAN), ptp (point-to-point), " +
      "ptp-unnumbered (point-to-point over an unnumbered link), ptmp, ptmp-broadcast, nbma, or " +
      "virtual-link. `passive=true` advertises the subnet without forming OSPF adjacencies " +
      "(for stub networks). `auth`/`auth_id`/`auth_key` enable per-interface authentication; `hello_interval` " +
      "e.g. '10s', `dead_interval` e.g. '40s'. " +
      "Requires the area to already exist (add_ospf_area). " +
      "Checks the new template ID. Use list_ospf_interface_templates to inspect the row.",
    inputSchema: {
      use_bfd: z.boolean().optional(),
      place_before: z
        .string()
        .regex(/^\*[0-9A-Fa-f]+$/)
        .optional(),

      area: z.string().describe("OSPF area name to attach matched interfaces to"),
      interfaces: routingInterfaces.optional(),
      networks: ospfNetworks.optional(),
      cost: z.int().min(1).max(65535).optional().describe("OSPF link cost (1 to 65535)"),
      priority: z
        .number()
        .int()
        .min(0)
        .max(255)
        .optional()
        .describe("DR election priority (0 = never DR)"),
      type: z
        .enum([
          "broadcast",
          "ptp",
          "ptp-unnumbered",
          "ptmp",
          "ptmp-broadcast",
          "nbma",
          "virtual-link",
        ])
        .optional(),
      passive: z.boolean().optional(),
      hello_interval: ospfLinkTimer.optional(),
      dead_interval: ospfLinkTimer.optional(),
      retransmit_interval: ospfLinkTimer.optional(),
      transmit_delay: ospfLinkTimer.optional(),
      instance_id: z
        .number()
        .int()
        .min(0)
        .max(255)
        .optional()
        .describe("OSPF instance-id carried in hello packets"),
      prefix_list: z
        .string()
        .optional()
        .describe("Prefix-list name filtering which connected networks are advertised"),
      vlink_neighbor_id: z
        .string()
        .optional()
        .describe("Virtual-link remote router-id (type=virtual-link)"),
      vlink_transit_area: z
        .string()
        .optional()
        .describe("Transit area the virtual-link traverses (type=virtual-link)"),
      auth: z.enum(["simple", "md5", "sha1", "sha256", "sha384", "sha512"]).optional(),
      auth_id: z
        .number()
        .int()
        .min(0)
        .max(255)
        .optional()
        .describe("Key id for keyed authentication"),
      auth_key: z.string().optional().describe("Authentication key/password"),
      comment: z.string().optional(),
      copy_from: addSelectors.copy_from,
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (
        (a.type === "virtual-link" ||
          a.vlink_neighbor_id !== undefined ||
          a.vlink_transit_area !== undefined) &&
        (await isRouterOS725OrLater(ctx))
      )
        return "Error: This RouterOS version does not support virtual links in OSPF interface templates.";
      const error = await routingReferenceError(ctx, "OSPF", {
        area: a.area,
        "vlink-transit-area": a.vlink_transit_area,
      });
      if (error) return error;
      const resolved =
        a.interfaces === undefined ? undefined : await resolveRoutingInterfaces(ctx, a.interfaces);
      if (a.interfaces !== undefined && !resolved)
        return "Error: Supply exact OSPF interface or list names or stable IDs.";
      ctx.info(`Adding OSPF interface template for area ${a.area}`);
      const cmd = new Cmd("/routing ospf interface-template add")
        .set("area", a.area)
        .bool("use-bfd", a.use_bfd)
        .opt("cost", a.cost)
        .opt("priority", a.priority)
        .opt("type", a.type)
        .opt("hello-interval", a.hello_interval)
        .opt("dead-interval", a.dead_interval)
        .opt("retransmit-interval", a.retransmit_interval)
        .opt("transmit-delay", a.transmit_delay)
        .opt("instance-id", a.instance_id)
        .opt("prefix-list", a.prefix_list)
        .opt("vlink-neighbor-id", a.vlink_neighbor_id)
        .opt("vlink-transit-area", a.vlink_transit_area)
        .opt("auth", a.auth)
        .opt("auth-id", a.auth_id)
        .opt("auth-key", a.auth_key)
        .opt("comment", a.comment);
      if (a.networks !== undefined) cmd.set("networks", a.networks);
      if (resolved) cmd.set("interfaces", resolved.ids);
      cmd.switch("passive", a.passive);
      cmd.bool("disabled", a.disabled);
      if (resolved || a.copy_from || a.place_before || a.auth_key !== undefined) {
        try {
          const path = "/routing ospf interface-template";
          return await addVerifiedRow(
            path,
            cmd,
            ctx,
            a,
            resolved
              ? (id) => verifyRoutingTemplate(ctx, path, id, "area", a.area, resolved.names)
              : undefined,
          );
        } catch {
          return "Error: Could not verify the OSPF template. Inspect the table before retrying.";
        }
      }
      return changeOspfRow("/routing ospf interface-template", cmd, ctx);
    },
  }),

  defineTool({
    name: "remove_ospf_interface_template",
    title: "Remove OSPF Interface Template",
    annotations: DESTRUCTIVE,
    description:
      "Remove an OSPF interface template (`/routing ospf interface-template remove`) by its `.id` — " +
      "use list_ospf_interface_templates to obtain the id (e.g. '*2'). " +
      "Removing a template stops OSPF on all matched interfaces; existing adjacencies will drop immediately.",
    inputSchema: { template_id: rowId },
    async handler(a, ctx) {
      const cmd = new Cmd("/routing ospf interface-template remove").set("numbers", a.template_id);
      return changeOspfRow("/routing ospf interface-template", cmd, ctx, a.template_id);
    },
  }),

  // ── Neighbors & LSAs (read-only) ──────────────────────────────────────────
  defineTool({
    name: "list_ospf_neighbors",
    title: "List OSPF Neighbors",
    annotations: READ,
    description:
      "List active OSPF adjacencies (`/routing ospf neighbor`) — shows each neighbor's router-id, address, " +
      "interface, instance, area, and adjacency state (Full/2-Way/ExStart/Exchange/Loading/…). " +
      "Read-only — the primary health check for confirming OSPF is forming Full adjacencies. " +
      "For the link-state database use list_ospf_lsa; for per-interface config use list_ospf_interface_templates. " +
      "Filter by exact instance, area, interface, router ID or state. Preserve RouterOS state casing, e.g. Full.",
    inputSchema: {
      instance_filter: z.string().min(1).optional(),
      area_filter: z.string().min(1).optional(),
      interface_filter: z.string().min(1).optional(),
      router_id: z.ipv4().optional().describe("Neighbor router-id, including for OSPFv3."),
      state_filter: z
        .string()
        .min(1)
        .optional()
        .describe("Exact RouterOS state, e.g. Full or Init."),
    },
    async handler(a, ctx) {
      ctx.info("Listing OSPF neighbors");
      if (a.interface_filter && isRouterOS7172(await routerOSVersion(ctx.device)))
        return "Error: RouterOS 7.17.2 lacks the OSPF neighbor interface field. Filter by area or router ID.";
      if (a.area_filter && (await isRouterOS6(ctx)))
        return "Error: RouterOS 6 lacks the OSPF neighbor area field. Filter by interface or router ID.";
      const filters: string[] = [];
      if (a.instance_filter) filters.push(referenceCondition("instance", a.instance_filter));
      if (a.area_filter) filters.push(referenceCondition("area", a.area_filter));
      if (a.interface_filter) filters.push(referenceCondition("interface", a.interface_filter));
      if (a.router_id) filters.push(`router-id=${quoted(a.router_id)}`);
      if (a.state_filter) filters.push(`state=${quoted(a.state_filter)}`);
      const result = await executeMikrotikCommand(
        new Cmd(`/routing ospf neighbor print detail${whereClause(filters)}`).build(),
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      return emptyOspfTable(result) ? "No OSPF neighbors found." : `OSPF NEIGHBORS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "list_ospf_lsa",
    title: "List OSPF LSAs",
    annotations: READ,
    description:
      "List the OSPF link-state database (`/routing ospf lsa`) — every LSA the router holds, by type " +
      "(Router/Network/Summary/ASBR-Summary/External/NSSA/…), area, and originating router-id. " +
      "Read-only — used to inspect topology, verify summarisation (Type-3 LSAs), confirm external " +
      "redistribution (Type-5/Type-7), and diagnose flooding or database synchronisation problems. " +
      "Filter by area, instance, LSA type, originating router ID, record ID or self-originated flag. " +
      "For adjacency state use list_ospf_neighbors; for instance/area config use list_ospf_instances.",
    inputSchema: {
      area_filter: z.string().optional().describe("Show only LSAs for this area"),
      instance_filter: z.string().min(1).optional(),
      type_filter: z
        .string()
        .min(1)
        .optional()
        .describe("Exact LSA type, e.g. router or intra-area-prefix."),
      originator: z.ipv4().optional().describe("Advertising router ID."),
      lsa_id: z.ipv4().optional().describe("LSA record id, distinct from the RouterOS row .id."),
      self_originated: z
        .boolean()
        .optional()
        .describe("True for local LSAs, false for learned LSAs."),
    },
    async handler(a, ctx) {
      ctx.info("Listing OSPF LSAs");
      if (a.self_originated !== undefined && (await isRouterOS6(ctx)))
        return "Error: RouterOS 6 lacks self-originated. Filter LSAs by originator.";
      const filters: string[] = [];
      if (a.area_filter) filters.push(referenceCondition("area", a.area_filter));
      if (a.instance_filter) filters.push(referenceCondition("instance", a.instance_filter));
      if (a.type_filter) filters.push(`type=${quoted(a.type_filter)}`);
      if (a.originator) filters.push(`originator=${quoted(a.originator)}`);
      if (a.lsa_id) filters.push(`id=${quoted(a.lsa_id)}`);
      if (a.self_originated !== undefined)
        filters.push(a.self_originated ? "self-originated" : "!self-originated");
      const result = await executeMikrotikCommand(
        new Cmd(`/routing ospf lsa print${whereClause(filters)}`).build(),
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      return emptyOspfTable(result)
        ? "OSPF link-state database is empty."
        : `OSPF LSAs:\n\n${result}`;
    },
  }),
];
