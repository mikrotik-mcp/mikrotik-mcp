/** IS-IS routing and Routing Engine Stats — `/routing isis` & `/routing stats`. */
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { DESTRUCTIVE, READ, WRITE, WRITE_IDEMPOTENT, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError, quoted } from "../core/routeros";
import { unsetProperties } from "../core/schema";
import { redactSecrets } from "../utils";

export const routingIsisTools: ToolModule = [
  defineTool({
    name: "list_isis_instances",
    title: "List IS-IS Instances, Templates, Neighbors & LSPs",
    annotations: READ,
    description:
      "Inspects RouterOS v7 IS-IS routing instances (`/routing isis instance print detail`), " +
      "interface templates, neighbors, and optionally LSP database.",
    inputSchema: {
      include_lsp: z.boolean().default(false).describe("Also print `/routing isis lsp print`"),
    },
    async handler(a, ctx) {
      ctx.info("Listing IS-IS routing status");
      const instances = await executeMikrotikCommand("/routing isis instance print detail", ctx);
      const templates = await executeMikrotikCommand(
        "/routing isis interface-template print detail",
        ctx,
      );
      const neighbors = await executeMikrotikCommand("/routing isis neighbor print detail", ctx);
      const parts = [
        `IS-IS INSTANCES:\n\n${isEmpty(instances) ? "(none)" : instances}`,
        `IS-IS INTERFACE TEMPLATES:\n\n${isEmpty(templates) ? "(none)" : templates}`,
        `IS-IS NEIGHBORS:\n\n${isEmpty(neighbors) ? "(none)" : neighbors}`,
      ];
      if (a.include_lsp) {
        const lsp = await executeMikrotikCommand("/routing isis lsp print", ctx);
        parts.push(`IS-IS LSP DATABASE:\n\n${isEmpty(lsp) ? "(empty)" : lsp}`);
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
      name: z.string(),
      system_id: z.string().describe("6-byte IS-IS system ID, e.g. '1921.6800.1001'"),
      areas: z.string().describe("Comma-separated area IDs, e.g. '49.0001'"),
      af: z.string().optional().describe("Address families, e.g. 'ip,ipv6'"),
      l1_l2_type: z
        .enum(["l1", "l2", "l1-l2"])
        .optional()
        .describe("Unsupported on instances. Set levels on add_isis_interface_template."),
      vrf: z.string().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      if (a.l1_l2_type)
        return "Error: Set levels on add_isis_interface_template instead of the instance.";
      ctx.info(`Creating IS-IS instance: name=${a.name}`);
      const cmd = new Cmd("/routing isis instance add")
        .set("name", a.name)
        .set("system-id", a.system_id)
        .set("areas", a.areas)
        .opt("afi", a.af)
        .opt("vrf", a.vrf)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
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
      name: z.string(),
      new_name: z.string().optional(),
      system_id: z.string().optional(),
      areas: z.string().optional(),
      af: z.string().optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
      unset: unsetProperties,
    },
    async handler(a, ctx) {
      ctx.info(`Updating IS-IS instance: name=${a.name}`);
      const base = `/routing isis instance set [find name=${quoted(a.name)}]`;
      const cmd = new Cmd(base)
        .opt("name", a.new_name)
        .opt("system-id", a.system_id)
        .opt("areas", a.areas)
        .opt("afi", a.af)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .unset(a.unset)
        .build();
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
      instance: z.string().describe("IS-IS instance name"),
      interfaces: z.string().describe("Comma-separated interface names"),
      levels: z.enum(["l1", "l2", "l1,l2"]).optional(),
      passive: z.boolean().default(false),
      ptp: z.boolean().optional(),
      hello_interval: z
        .union([z.number().int().positive(), z.string().regex(/^[1-9]\d*s?$/)])
        .optional()
        .describe("Hello interval in seconds for the selected levels or point-to-point link"),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(
        `Adding IS-IS interface template: instance=${a.instance}, interfaces=${a.interfaces}`,
      );
      const hello = a.hello_interval?.toString().replace(/s$/, "");
      const cmd = new Cmd("/routing isis interface-template add")
        .set("instance", a.instance)
        .set("interfaces", a.interfaces)
        .opt("levels", a.levels)
        .flag("passive", a.passive)
        .raw(a.ptp ? "ptp" : "")
        .opt("ptp.hello-interval", a.ptp ? hello : undefined)
        .opt("bcast.l1.hello-interval", !a.ptp && a.levels !== "l2" ? hello : undefined)
        .opt("bcast.l2.hello-interval", !a.ptp && a.levels !== "l1" ? hello : undefined)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to add IS-IS interface template: ${result}`;
      const details = await executeMikrotikCommand(
        "/routing isis interface-template print detail",
        ctx,
      );
      return `IS-IS interface template added successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "get_routing_discourse",
    title: "Read a RouterOS routing discourse",
    annotations: READ,
    description:
      "Request /routing discourse for a single IPv4 or IPv6 destination or prefix. Only use select and chain names supported by this router. Output is limited to 8192 characters.",
    inputSchema: {
      dsts: z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()]),
      select: z.string().trim().min(1).max(128).optional(),
      chain: z.string().trim().min(1).max(128).optional(),
      raw: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const cmd = new Cmd("/routing discourse")
        .set("dsts", a.dsts)
        .opt("select", a.select)
        .opt("chain", a.chain);
      if (a.raw) cmd.raw("raw");
      const result = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 10000 });
      if (looksLikeError(result) || !result.trim())
        return "Error: No routing discourse available. Verify destination, chain and selector.";
      return redactSecrets(result).slice(0, 8192);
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
