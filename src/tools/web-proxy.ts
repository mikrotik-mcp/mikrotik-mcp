/** RouterOS HTTP/HTTPS CONNECT web proxy and its ordered access policy. */
import { monitorOptions, readMonitor } from "./_monitor";
import { routerOSDurationNanos } from "../core/routeros-time";
import { isRouterOS6, legacyPrint } from "../core/routeros-v6";
import { proxyMonitorFields } from "../core/routeros-menus";
import { portNumber } from "../core/schema";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { canReadProxyUpload, readProxyUpload } from "../core/web-proxy-upload";
import { resolveDeviceName } from "../core/runtime";
import {
  READ,
  WRITE,
  WRITE_IDEMPOTENT,
  DESTRUCTIVE,
  DANGEROUS,
  defineTool,
} from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, isEmpty, looksLikeError } from "../core/routeros";
import { addSelectors, executeRuleCreate, readCreatedRule } from "./_create-rule";
import { moveRuleToPosition, ruleResolver } from "./_resolve-rule-id";

const positiveLimit = z.number().int().min(1).max(4294967295);
// RouterOS scales M/G/T by powers of 1000 KiB and silently drops partial KiB.
export function proxyKiB(value: string) {
  const match = /^(\d*)(?:\.(\d+))?(KiB|K|k|M|G|T)?$/.exec(value);
  if (!match || (!match[1] && !match[2])) return undefined;
  const exponent = match[3] === "T" ? 9 : match[3] === "G" ? 6 : match[3] === "M" ? 3 : 0;
  const decimals = (match[2] ?? "").replace(/0+$/, "");
  if (decimals.length > exponent) return undefined;
  return Number(match[1] + decimals.padEnd(exponent, "0"));
}
export function kibibytes(minimum: number) {
  return z.union([
    z.number().int().min(minimum).max(4294967295),
    z
      .string()
      .trim()
      .max(64)
      .refine((value) => {
        const kib = proxyKiB(value);
        if (kib === undefined) return false;
        return kib >= minimum && kib <= 4294967295;
      }, "Use a whole number of KiB, optionally expressed with K, M, G or T."),
  ]);
}
export const cacheSize = z
  .union([z.enum(["none", "unlimited"]), kibibytes(0)])
  .describe("Cache limit in KiB. 0 means none and 4294967295 means unlimited.");
const monitorFields = z.enum(proxyMonitorFields);
// A zero port silently removes the condition. Keep an explicit range starting at zero.
const portPattern = (multiple: boolean) =>
  z
    .union([
      z.int().min(1).max(65535),
      z.string().refine((value) => {
        const parts = value.replace(/^!/, "").split(",");
        return (
          (multiple || parts.length === 1) &&
          parts.every((part) => {
            if (/^\d+$/.test(part)) return +part > 0 && +part <= 65535;
            const range = multiple && /^(\d+)-(\d+)$/.exec(part);
            return !!range && +range[1] < +range[2] && +range[2] <= 65535;
          })
        );
      }),
    ])
    .describe(
      multiple
        ? "Use ports or ranges such as 80,8000-8100. Prefix the whole list with ! to invert. Zero alone clears the match, use unset instead."
        : "Use 1..65535 with optional ! inversion. To remove this condition use unset.",
    );
export const proxyFilters = {
  "dst-port": portPattern(true),
  "local-port": portPattern(false),
  method: z
    .string()
    .regex(/^!?(GET|HEAD|POST|PUT|CONNECT|OPTIONS|DELETE|TRACE)$/i)
    .describe("Use a documented HTTP method such as GET or !CONNECT."),
};

const scope = "/ip proxy access";
const resolveAccessId = ruleResolver(scope);

export const webProxyTools: ToolModule = [
  defineTool({
    name: "get_web_proxy",
    title: "Get Web Proxy Settings",
    annotations: READ,
    description:
      "Read RouterOS `/ip proxy` settings, including enabled, port, outgoing source and cache. " +
      "Use upload_counters=true to diagnose dashboard upload accounting with `/ip proxy get src-address`, mangle counters and router uptime in one read.",
    inputSchema: {
      upload_counters: z
        .boolean()
        .optional()
        .describe(
          "Return structuredContent with srcAddress, routerUptimeSeconds and output mark-routing rules whose comments match [Pp]roxy. " +
            "Each rule reports cumulative bytes as a decimal string. matched requires an active non-passthrough TCP rule for the dedicated source and a safe integer counter.",
        ),
    },
    async handler(a, ctx) {
      if (a.upload_counters) {
        if (!canReadProxyUpload(ctx.device ?? resolveDeviceName(), ctx.tools))
          return "Error: Proxy upload diagnostics require proxy, mangle, firewall counter and system resource read access.";
        const snapshot = await readProxyUpload(ctx);
        return snapshot
          ? { text: JSON.stringify(snapshot), structuredContent: snapshot }
          : "Error: Invalid or incomplete proxy upload snapshot.";
      }
      const result = await executeMikrotikCommand("/ip proxy print", ctx);
      return isEmpty(result) ? "Web proxy settings unavailable." : result;
    },
  }),
  defineTool({
    name: "update_web_proxy",
    title: "Update Web Proxy Settings",
    annotations: DANGEROUS,
    description:
      "Configure RouterOS `/ip proxy`. Enabling a listener does not restrict who may connect: " +
      "configure IPv4/IPv6 input firewall rules and inspect web proxy access rules first. " +
      "The outgoing src_address can select existing source-based policy routing; verify the route and NAT separately.",
    inputSchema: {
      cache_administrator: z
        .string()
        .trim()
        .optional()
        .describe("Use an empty string to clear the administrator."),
      cache_path: z.string().trim().min(1).optional(),
      max_fresh_time: z
        .string()
        .trim()
        .refine((value) => {
          const ns = routerOSDurationNanos(value);
          return ns !== null && ns % 1000000000n === 0n && ns <= 4294967295000000000n;
        }, "Use a whole number of seconds from 0 to 4294967295.")
        .optional()
        .describe("Maximum freshness in whole seconds or RouterOS duration, e.g. 1d."),
      always_from_cache: z.boolean().optional(),
      cache_on_disk: z.boolean().optional(),
      serialize_connections: z.boolean().optional(),
      parent_proxy: z.union([z.ipv4(), z.ipv6()]).optional(),
      parent_proxy_port: z.number().int().min(0).max(65535).optional(),
      cache_hit_dscp: z.number().int().min(0).max(63).optional(),
      max_cache_object_size: kibibytes(1)
        .optional()
        .describe("Largest cacheable object in KiB, from 1 to 4294967295."),
      max_client_connections: positiveLimit.optional(),
      max_server_connections: positiveLimit.optional(),

      enabled: z.boolean().optional(),
      port: z
        .union([
          portNumber(),
          z
            .string()
            .regex(/^\d+(,\d+)*$/)
            .refine(
              (value) =>
                value.split(",").every((port) => portNumber().safeParse(Number(port)).success),
              "Expected a comma-separated list of ports from 1 to 65535",
            ),
        ])
        .optional(),
      src_address: z.union([z.ipv4(), z.ipv6()]).optional(),
      anonymous: z.boolean().optional(),
      max_cache_size: cacheSize.optional(),
      confirm_firewall_ready: z
        .boolean()
        .optional()
        .describe("Required when enabling: IPv4 and IPv6 input firewall access has been verified."),
    },
    async handler(a, ctx) {
      if (a.enabled === true && !a.confirm_firewall_ready) {
        return "Refusing to enable web proxy until confirm_firewall_ready=true: verify both IPv4 and IPv6 input firewall restrictions first.";
      }
      const cmd = new Cmd("/ip proxy set")
        .bool("enabled", a.enabled)
        .opt("port", a.port)
        .opt("src-address", a.src_address)
        .bool("anonymous", a.anonymous)

        .opt("cache-path", a.cache_path)
        .opt("max-fresh-time", a.max_fresh_time)
        .bool("always-from-cache", a.always_from_cache)
        .bool("cache-on-disk", a.cache_on_disk)
        .bool("serialize-connections", a.serialize_connections)
        .opt("parent-proxy", a.parent_proxy)
        .opt("parent-proxy-port", a.parent_proxy_port)
        .opt("cache-hit-dscp", a.cache_hit_dscp)
        .opt("max-cache-object-size", a.max_cache_object_size)
        .opt("max-client-connections", a.max_client_connections)
        .opt("max-server-connections", a.max_server_connections)
        .opt("max-cache-size", a.max_cache_size);
      if (a.cache_administrator !== undefined)
        cmd.set("cache-administrator", a.cache_administrator);
      if (cmd.build() === "/ip proxy set") return "No updates specified.";
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to update web proxy: ${result}`;
      return `Web proxy update sent. Current settings:\n${await executeMikrotikCommand("/ip proxy print", ctx)}`;
    },
  }),
  defineTool({
    name: "monitor_web_proxy",
    title: "Monitor Web Proxy",
    annotations: READ,
    description:
      "Read /ip proxy monitor once or sample for up to 5s with duration. Select counters with proplist or request one JSON object using as_value.",
    inputSchema: {
      ...monitorOptions,
      proplist: z
        .array(monitorFields)
        .min(1)
        .max(monitorFields.options.length)
        .refine((fields) => new Set(fields).size === fields.length, "Choose distinct counters.")
        .optional(),
      as_value: z.boolean().default(false).describe("Serialize the RouterOS sample as JSON."),
    },
    async handler(a, ctx) {
      return readMonitor("/ip/proxy", a, ctx);
    },
  }),
  defineTool({
    name: "list_web_proxy_access_rules",
    title: "List Web Proxy Access Rules",
    annotations: READ,
    description:
      "Read ordered `/ip proxy access` rules and their `.id`s. An unmatched request is allowed by RouterOS; use firewall input rules to control source address lists.",
    async handler(_a, ctx) {
      const read = `${scope} print detail show-ids`;
      const result = await executeMikrotikCommand(
        (await isRouterOS6(ctx)) ? legacyPrint(read) : read,
        ctx,
      );
      return isEmpty(result)
        ? "No web proxy access rules (unmatched requests are allowed)."
        : result;
    },
  }),
  defineTool({
    name: "add_web_proxy_access_rule",
    title: "Add Web Proxy Access Rule",
    annotations: WRITE,
    description:
      "Add an ordered `/ip proxy access` rule. Supply action_data for redirect and url-append. Use disabled=true to stage a rule. For place_before, supply an existing `.id` or zero-based row. Use dst_address to block private targets and review client sources in the firewall.",
    inputSchema: {
      action: z.enum(["allow", "deny", "redirect", "url-append"]),
      action_data: z.string().min(1).optional(),
      dst_host: z.string().min(1).optional(),
      path: z.string().min(1).optional(),
      method: proxyFilters.method.optional(),
      dst_port: proxyFilters["dst-port"].optional(),
      local_port: proxyFilters["local-port"].optional(),
      disabled: z.boolean().optional(),
      copy_from: addSelectors.copy_from,
      src_address: z.string().optional(),
      dst_address: z.string().optional(),
      comment: z.string().optional(),
      place_before: z.string().optional(),
    },
    async handler(a, ctx) {
      if ((a.action === "redirect" || a.action === "url-append") !== (a.action_data !== undefined))
        return "Error: Redirect and url-append require action_data. Omit it for allow and deny.";
      if (a.copy_from && !(await resolveAccessId(a.copy_from, ctx)))
        return "Error: Missing source rule.";
      const cmd = new Cmd(`${scope} add`)
        .set("action", a.action)
        .opt("action-data", a.action_data)
        .opt("dst-host", a.dst_host)
        .opt("path", a.path)
        .opt("method", a.method)
        .opt("dst-port", a.dst_port)
        .opt("local-port", a.local_port)
        .bool("disabled", a.disabled)
        .opt("copy-from", a.copy_from)
        .opt("src-address", a.src_address)
        .opt("dst-address", a.dst_address)
        .opt("comment", a.comment);
      const result = await executeRuleCreate(scope, cmd, ctx, a.place_before);
      if (looksLikeError(result)) return `Failed to add web proxy access rule: ${result}`;
      return readCreatedRule(scope, result, "Web proxy access rule", ctx, a.place_before);
    },
  }),
  defineTool({
    name: "remove_web_proxy_access_rule",
    title: "Remove Web Proxy Access Rule",
    annotations: DESTRUCTIVE,
    description:
      "Remove one `/ip proxy access` rule by `.id` or zero-based row, after inspecting the ordered list.",
    inputSchema: { rule_id: z.string() },
    async handler(a, ctx) {
      const id = await resolveAccessId(a.rule_id, ctx);
      if (!id) return `Web proxy access rule '${a.rule_id}' not found.`;
      const result = await executeMikrotikCommand(`${scope} remove ${id}`, ctx);
      return looksLikeError(result)
        ? `Failed to remove web proxy access rule: ${result}`
        : `Removed web proxy access rule ${id}.`;
    },
  }),
  defineTool({
    name: "move_web_proxy_access_rule",
    title: "Move Web Proxy Access Rule",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Move one `/ip proxy access` rule before the item at a zero-based destination position; reads back the resulting order.",
    inputSchema: { rule_id: z.string(), destination: z.number().int().min(0) },
    async handler(a, ctx) {
      const id = await resolveAccessId(a.rule_id, ctx);
      if (!id) return `Web proxy access rule '${a.rule_id}' not found.`;
      const problem = await moveRuleToPosition(scope, id, a.destination, ctx);
      if (problem) return problem;
      return `Web proxy access rule ${id} moved to position ${a.destination}.`;
    },
  }),
];
