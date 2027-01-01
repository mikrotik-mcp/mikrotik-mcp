/** IS-IS routing and Routing Engine Stats — `/routing isis` & `/routing stats`. */
import { cliOptions } from "./_cli-options";
import { referenceCondition } from "./_row-operation";
import { resolveInterfaceRefs } from "./_interface-refs";
import { z } from "zod";
import { isisPrintModes } from "../core/routeros-menus";
import { addVerifiedRow, addSelectors } from "./_create-rule";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted, whereClause } from "../core/routeros";
import {
  isisLevels,
  isisFamilies,
  isisRedistribute,
  unsetProperties,
  originateDefault,
} from "../core/schema";
import { redactSecrets } from "../utils";

const destination = z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()]);
const uint32 = z.int().min(0).max(4294967295);
const label = z.string().trim().min(1);
const instanceOptions = cliOptions({
  "areas-max": uint32,
  "in-filter-chain": label,
  "metric-type": z.enum(["old", "wide", "both"]),
  "l1.redistribute": isisRedistribute,
  "l1.out-filter-select": label,
  "l1.out-filter-chain": label,
  "l1.originate-default": originateDefault,
  "l1.lsp-max-size": uint32,
  "l1.lsp-max-age": uint32,
  "l1.lsp-update-interval": uint32,
  "l1.lsp-refresh-interval": uint32,
  "l2.redistribute": isisRedistribute,
  "l2.out-filter-select": label,
  "l2.out-filter-chain": label,
  "l2.originate-default": originateDefault,
  "l2.lsp-max-size": uint32,
  "l2.lsp-max-age": uint32,
  "l2.lsp-update-interval": uint32,
  "l2.lsp-refresh-interval": uint32,
});

/** RouterOS accepts explicit empty lists. Cmd.opt would silently omit them. */
function appendInstanceOptions(cmd: Cmd, args: Record<string, unknown>) {
  if (typeof args.af === "string") cmd.set("afi", args.af);
  for (const key of ["l1_redistribute", "l2_redistribute"])
    if (args[key] === "") cmd.set(instanceOptions.names.get(key)!, "");
  return instanceOptions.append(cmd, args);
}

/** RouterOS resolves unique abbreviations even if the caller intended another instance. */
export async function exactIsisInstance(ctx: ToolContext, name: string) {
  const check = new Cmd("/routing isis instance print count-only where").set("name", name);
  return (await executeMikrotikCommand(check.build(), ctx)).trim() === "1";
}
export const isisInterfaces = z
  .string()
  .regex(/^(?:\s*[^,\s][^,]*(?:,\s*[^,\s][^,]*)*)?$/)
  .refine((value) => !value.includes("\0"))
  .describe(
    "Comma-separated exact interface names, interface list names or stable IDs. An empty string selects no interfaces.",
  );

/** Keep the requested order and prevent RouterOS from expanding abbreviated interface names. */
export function resolveIsisInterfaces(ctx: ToolContext, value: string) {
  if (value === "") return { ids: "", names: "" };
  return resolveInterfaceRefs(
    ctx,
    value
      .split(",")
      .map((s) => s.trim())
      .join(","),
  );
}

const ptpOptions = cliOptions({
  "ptp.hello-multiplier": uint32,
  "ptp.l1.csnp-interval": uint32,
  "ptp.l1.psnp-interval": uint32,
  "ptp.l1.metric": uint32,
  "ptp.l2.csnp-interval": uint32,
  "ptp.l2.psnp-interval": uint32,
  "ptp.l2.metric": uint32,
});
const broadcastOptions = cliOptions({
  "bcast.l1.hello-interval-dr": uint32,
  "bcast.l1.hello-multiplier": uint32,
  "bcast.l1.priority": uint32,
  "bcast.l1.csnp-interval": uint32,
  "bcast.l1.psnp-interval": uint32,
  "bcast.l1.metric": uint32,
  "bcast.l2.hello-interval-dr": uint32,
  "bcast.l2.hello-multiplier": uint32,
  "bcast.l2.priority": uint32,
  "bcast.l2.csnp-interval": uint32,
  "bcast.l2.psnp-interval": uint32,
  "bcast.l2.metric": uint32,
});

export const routingIsisTools: ToolModule = [
  defineTool({
    name: "list_isis_instances",
    title: "List IS-IS Instances, Templates, Neighbors & LSPs",
    annotations: READ,
    description:
      "Inspects RouterOS v7 IS-IS routing instances (`/routing isis instance print detail`), " +
      "templates and adjacencies. Select one view for live interfaces, LSPs or a single table. Filter by instance, or by level on adjacencies and LSPs.",
    inputSchema: {
      view: z
        .enum(["summary", "instance", "interface-template", "interface", "neighbor", "lsp"])
        .default("summary")
        .describe("Select a single table or the combined instance, template and neighbor summary."),
      print_mode: z
        .enum(isisPrintModes)
        .optional()
        .describe(
          "RouterOS print format for each selected table. Defaults to detail except for native LSP output.",
        ),
      show_ids: z
        .boolean()
        .optional()
        .describe("Show RouterOS row IDs in detail or terse output. Incompatible with value-list."),
      instance_filter: label.optional().describe("Exact IS-IS instance name."),
      level_filter: z
        .enum(["l1", "l2"])
        .optional()
        .describe("Broadcast adjacency level-type or LSP level."),
      include_lsp: z
        .boolean()
        .default(false)
        .describe("Also print the LSP database in the summary."),
    },
    async handler(a, ctx) {
      const view = a.view ?? "summary";
      if (a.show_ids && a.print_mode === "value-list")
        return "Error: RouterOS omits row IDs in value-list. Use detail or terse with show_ids.";
      if (a.include_lsp && view !== "summary" && view !== "lsp")
        return "Error: Use include_lsp only for the summary.";
      if (a.level_filter && !["summary", "neighbor", "lsp"].includes(view))
        return "Error: Select neighbor or lsp to filter by level.";
      const parts: string[] = [];
      for (const [menu, title] of [
        ["instance", "INSTANCES"],
        ["interface-template", "INTERFACE TEMPLATES"],
        ["interface", "INTERFACES"],
        ["neighbor", "NEIGHBORS"],
        ["lsp", "LSP DATABASE"],
      ] as const) {
        if (
          view === "summary"
            ? menu === "interface" || (menu === "lsp" && !a.include_lsp)
            : view !== menu
        )
          continue;
        const filters: string[] = [];
        if (a.instance_filter)
          filters.push(
            menu === "instance"
              ? `name=${quoted(a.instance_filter)}`
              : referenceCondition("instance", a.instance_filter),
          );
        if (a.level_filter && (menu === "neighbor" || menu === "lsp"))
          filters.push(`${menu === "neighbor" ? "level-type" : "level"}=${quoted(a.level_filter)}`);
        const format = a.print_mode ?? (menu === "lsp" ? undefined : "detail");
        const cmd = new Cmd(`/routing isis ${menu} print`)
          .raw(format)
          .raw(a.show_ids ? "show-ids" : undefined)
          .raw(whereClause(filters).trim());
        const result = await executeMikrotikCommand(cmd.build(), ctx);
        if (looksLikeError(result))
          return `Error: IS-IS ${menu} unavailable. Check the RouterOS version and permissions.`;
        parts.push(
          `IS-IS ${title}:\n\n${isEmpty(result) ? (menu === "lsp" ? "(empty)" : "(none)") : result}`,
        );
      }
      return parts.join("\n\n");
    },
  }),

  defineTool({
    name: "create_isis_instance",
    title: "Create IS-IS Instance",
    annotations: WRITE,
    description:
      "Creates a RouterOS v7 IS-IS routing instance (`/routing isis instance add`) with `system_id` " +
      "and `areas` (NET/area IDs).",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      ...instanceOptions.schema,
      name: z.string(),
      system_id: z.string().describe("6-byte IS-IS system ID, e.g. '1921.6800.1001'"),
      areas: z.string().describe("Comma-separated area IDs, e.g. '49.0001'"),
      af: isisFamilies.optional(),
      l1_l2_type: z
        .enum(["l1", "l2", "l1-l2"])
        .optional()
        .describe("Unsupported on instances. Set levels on add_isis_interface_template."),
      vrf: z.string().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (a.l1_l2_type)
        return "Error: Set levels on add_isis_interface_template instead of the instance.";
      ctx.info(`Creating IS-IS instance: name=${a.name}`);
      const builder = new Cmd("/routing isis instance add")
        .set("name", a.name)
        .set("system-id", a.system_id)
        .set("areas", a.areas)
        .opt("vrf", a.vrf)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      const cmd = appendInstanceOptions(builder, a);
      if (a.copy_from) return addVerifiedRow("/routing isis instance", cmd, ctx, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to create IS-IS instance: ${result}`;
      const details = await executeMikrotikCommand(
        `/routing isis instance print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `IS-IS instance created successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "update_isis_instance",
    title: "Update IS-IS Instance",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Updates an IS-IS instance (`/routing isis instance set [find name=...]`). Supports `unset`.",
    inputSchema: {
      ...instanceOptions.schema,
      name: z.string(),
      vrf: label.optional(),
      new_name: z.string().optional(),
      system_id: z.string().optional(),
      areas: z.string().optional(),
      af: isisFamilies.optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      ctx.info(`Updating IS-IS instance: name=${a.name}`);
      const base = `/routing isis instance set [find name=${quoted(a.name)}]`;
      const builder = new Cmd(base)
        .opt("name", a.new_name)
        .opt("system-id", a.system_id)
        .opt("areas", a.areas)
        .opt("vrf", a.vrf)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      if (
        a.unset?.some(
          (k: string) => k === "af" || k === "afi" || k.replaceAll("_", "-") === "areas-max",
        )
      )
        return "Error: Set areas_max explicitly. Use empty af to clear address families.";
      const cmd = appendInstanceOptions(builder, a).unset(a.unset, instanceOptions.names).build();
      if (cmd === base) return "No updates specified.";
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update IS-IS instance: ${result}`;
      const details = await executeMikrotikCommand(
        `/routing isis instance print detail where name=${quoted(a.new_name ?? a.name)}`,
        ctx,
      );
      return isEmpty(details)
        ? `IS-IS instance '${a.name}' not found.`
        : `IS-IS instance updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_isis_instance",
    title: "Remove IS-IS Instance",
    annotations: DESTRUCTIVE,
    description: "Deletes an IS-IS instance (`/routing isis instance remove [find name=...]`).",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing IS-IS instance: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/routing isis instance print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `IS-IS instance '${a.name}' not found.`;
      const result = await executeMikrotikCommand(
        `/routing isis instance remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove IS-IS instance: ${result}`;
      return `IS-IS instance '${a.name}' removed successfully.`;
    },
  }),

  defineTool({
    name: "add_isis_interface_template",
    title: "Add IS-IS Interface Template",
    annotations: WRITE,
    description:
      "Adds an interface template to an IS-IS instance (`/routing isis interface-template add`).",
    inputSchema: {
      instance: label.describe("IS-IS instance name"),
      interfaces: isisInterfaces,
      levels: isisLevels,
      passive: z.boolean().optional(),
      ptp: z.boolean().optional(),
      ...ptpOptions.schema,
      ...broadcastOptions.schema,
      ptp_hello_3way: z.boolean().optional(),
      place_before: z
        .string()
        .regex(/^\*[0-9A-Fa-f]+$/)
        .optional()
        .describe(
          "Stable ID of a template in this instance. Unsupported on RouterOS 7.25.3 and 7.26rc4. Both always append.",
        ),
      bcast_l1_hello_interval: uint32.optional(),
      bcast_l2_hello_interval: uint32.optional(),
      hello_interval: z
        .union([
          uint32,
          z
            .string()
            .regex(/^(?:0|[1-9]\d{0,9})s?$/)
            .refine((v) => uint32.safeParse(Number(v.replace(/s$/, ""))).success),
        ])
        .optional()
        .describe("Hello interval in seconds for the selected levels or point-to-point link"),
      comment: z.string().optional(),
      copy_from: addSelectors.copy_from,
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(
        `Adding IS-IS interface template: instance=${a.instance}, interfaces=${a.interfaces}`,
      );
      const hello = a.hello_interval?.toString().replace(/s$/, "");
      const options = a.ptp ? ptpOptions : broadcastOptions;
      if (
        a.ptp
          ? broadcastOptions.supplied(a) ||
            a.bcast_l1_hello_interval !== undefined ||
            a.bcast_l2_hello_interval !== undefined
          : ptpOptions.supplied(a) || a.ptp_hello_3way === true
      )
        return "Error: Match the timer and metric options to the link type.";
      const hasParams =
        options.supplied(a) ||
        hello !== undefined ||
        a.bcast_l1_hello_interval !== undefined ||
        a.bcast_l2_hello_interval !== undefined ||
        a.ptp_hello_3way === true;
      if (a.passive && hasParams)
        return "Error: Passive IS-IS circuits do not accept link parameters.";
      if (a.copy_from && hasParams && a.ptp === undefined)
        return "Error: Specify ptp when overriding link parameters on a copy.";
      const excludedLevel = a.levels === "l1" ? "_l2_" : a.levels === "l2" ? "_l1_" : undefined;
      if (
        excludedLevel &&
        Object.entries(a).some(([key, value]) => key.includes(excludedLevel) && value !== undefined)
      )
        return "Error: An option targets a level excluded from this template.";
      if (a.place_before) {
        const check = new Cmd("/routing isis interface-template print count-only where")
          .set(".id", a.place_before)
          .raw("and")
          .set("instance", a.instance);
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
          return "Error: Expected one insertion target in this IS-IS instance.";
      }
      if (!(await exactIsisInstance(ctx, a.instance)))
        return "Error: Supply the exact IS-IS instance name.";
      const resolved = await resolveIsisInterfaces(ctx, a.interfaces);
      if (!resolved) return "Error: Supply exact IS-IS interface or list names or stable IDs.";
      const path = "/routing isis interface-template";
      const builder = new Cmd(`${path} add`)
        .set("instance", a.instance)
        .set("interfaces", resolved.ids)
        .set("levels", a.levels)
        .switch("passive", a.passive)
        .switch("ptp", a.ptp)
        .switch("ptp.hello-3way", a.ptp_hello_3way)
        .opt("ptp.hello-interval", a.ptp ? hello : undefined)
        .opt(
          "bcast.l1.hello-interval",
          !a.ptp && a.levels !== "l2" ? (a.bcast_l1_hello_interval ?? hello) : undefined,
        )
        .opt(
          "bcast.l2.hello-interval",
          !a.ptp && a.levels !== "l1" ? (a.bcast_l2_hello_interval ?? hello) : undefined,
        )
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      const cmd = options.append(builder, a);
      return addVerifiedRow(path, cmd, ctx, a, async (id) => {
        const read = new Cmd(`${path} print as-value proplist=instance,interfaces where`)
          .set(".id", id)
          .jsonResult(true);
        try {
          const rows = JSON.parse(await executeMikrotikCommand(read, ctx));
          if (
            Array.isArray(rows) &&
            rows.length === 1 &&
            rows[0]?.[".id"] === id &&
            rows[0].instance === a.instance &&
            Array.isArray(rows[0].interfaces) &&
            rows[0].interfaces.join(",") === resolved.names
          )
            return;
        } catch {
          // A failed read does not mean the add failed.
        }
        return `Error: IS-IS template ${id} added but membership is unconfirmed. Inspect before retrying.`;
      });
    },
  }),

  defineTool({
    name: "get_routing_discourse",
    title: "Read a RouterOS routing discourse",
    annotations: READ,
    description:
      "Request /routing discourse for one IPv4 or IPv6 destination or prefix, or a list of up to 64. Only use select and chain names supported by this router. Output is limited to 8192 characters.",
    inputSchema: {
      dsts: z.union([destination, z.array(destination).min(1).max(64)]),
      as_value: z
        .boolean()
        .optional()
        .describe(
          "Return JSON text and mark any truncation. An empty text means no matching route.",
        ),
      select: z.string().trim().min(1).max(128).optional(),
      chain: z.string().trim().min(1).max(128).optional(),
      raw: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const cmd = new Cmd("/routing discourse")
        .set("dsts", Array.isArray(a.dsts) ? a.dsts.join(",") : a.dsts)
        .opt("select", a.select)
        .opt("chain", a.chain);
      if (a.raw) cmd.raw("raw");
      const result = await executeMikrotikCommand(
        a.as_value ? cmd.raw("as-value").jsonResult(true) : cmd.build(),
        ctx,
        { maxMs: 10000 },
      );
      const failure =
        "Error: No routing discourse available. Verify destination, chain and selector.";
      if (looksLikeError(result) || !result.trim()) return failure;
      if (!a.as_value) return redactSecrets(result).slice(0, 8192);
      try {
        const { text } = z.object({ text: z.string() }).parse(JSON.parse(result));
        const safe = redactSecrets(text);
        return JSON.stringify({
          text: safe.slice(0, 8192),
          truncated: safe.length > 8192 || undefined,
        });
      } catch {
        return failure;
      }
    },
  }),
  // ── Routing Engine Stats — `/routing stats` ──────────────────────────────
  defineTool({
    name: "get_routing_stats",
    title: "Get Routing Engine Statistics",
    annotations: READ,
    description:
      "Reads RouterOS v7 routing engine statistics (`/routing stats origin print` and " +
      "`/routing stats process print`) — route counts per protocol origin and routing process CPU/memory.",
    async handler(_a, ctx) {
      ctx.info("Getting /routing stats");
      const origin = await executeMikrotikCommand("/routing stats origin print", ctx);
      const process = await executeMikrotikCommand("/routing stats process print", ctx);
      return [
        `ROUTING STATS BY ORIGIN:\n\n${isEmpty(origin) ? "(none)" : origin}`,
        `ROUTING PROCESS STATS:\n\n${isEmpty(process) ? "(none)" : process}`,
      ].join("\n\n");
    },
  }),
];
