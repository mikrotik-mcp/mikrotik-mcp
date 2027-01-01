/**
 * System management — `/system`.
 *
 * Identity, resources, health, clock, NTP, packages, history, and the two
 * high-blast-radius lifecycle tools (reboot / shutdown), which require an
 * explicit `confirm=true` guard before they touch the device.
 */
import { systemIdentity, systemSettingsMatch } from "./_system-settings";
import { setNtp } from "./_time-settings";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { backupDir } from "../backups/vault";
import { addSelectors } from "./_create-rule";
import { inspectArguments } from "./_checked-write";
import {
  checkOptions,
  progressOptions,
  applyProgress,
  applyFileProgress,
  progressResult,
  rejectedProgress,
  updateOptions,
  readSystemCheck,
  ignoreMissing,
  packageCommand,
} from "./_update-check";
import { hasMonitorOptions } from "./_monitor";
import { isRouterOS6, x86Health, legacyProjection, legacyRows } from "../core/routeros-v6";
import {
  privateSampleOptions,
  privateSample,
  progressFileCommand,
  progressLogError,
} from "./_diagnostic-file";
import { terse, tersePrint } from "./_terse";
import { z } from "zod";
import {
  dataPath,
  netinstallExtras,
  netinstallCachePackages,
  netinstallBoot,
} from "../core/schema";
import { waitForFile } from "../core/file-print";
import { redactSecrets } from "../utils";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE, READ, defineTool, DANGEROUS } from "../core/registry";
import type { ToolModule } from "../core/registry";
import type { ToolContext } from "../core/context";
import {
  commandUnsupported,
  looksLikeError,
  isEmpty,
  Cmd,
  quoted,
  emptyActionResult,
} from "../core/routeros";

import { clockDate, clockTime, clockZone, clockDateError, clockMatches } from "./_clock";
import { projectedRows } from "./_projected-rows";

const historyTime = z
  .string()
  .regex(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/)
  .refine((value) => z.iso.datetime({ local: true }).safeParse(value.replace(" ", "T")).success)
  .optional()
  .describe("Inclusive router-local time, YYYY-MM-DD HH:mm:ss.");
const historyInput = {
  detail: z.boolean().optional(),
  action_filter: z.string().min(1).max(128).optional().describe("Exact RouterOS action."),
  since: historyTime,
  until: historyTime,
  limit: z.number().int().min(1).max(100).optional(),
};

const powerResetMenu = z.enum([
  "/system/resource/hardware/usb-power-reset",
  "/system/resource/hardware/power-reset",
  "/system/routerboard/usb/power-reset",
]);

const resourceCounts = {
  dns_entries: "/ip dns cache",
  ipv6_allocations: "/ipv6 pool used",
  ppp_sessions: "/ppp active",
  user_sessions: "/user active",
  scripts: "/system script",
  environment: "/system script environment",
};
const resourceValues = {
  resources: [
    "/system resource",
    "free-memory",
    "total-memory",
    "free-hdd-space",
    "total-hdd-space",
  ],
  dns: ["/ip dns", "cache-used", "cache-size"],
  database: ["/user-manager database", "db-size", "free-disk-space"],
};
const resourceSections = z.enum([
  ...Object.keys(resourceCounts),
  ...Object.keys(resourceValues),
  "processes",
  "proxy",
]);

const diagnostics = z.enum([
  "/disk/scan",
  "/system/check-installation",
  "/system/check-disk",
  "/system/sup-output",
  "/system/license/output",
  "/routing/nexthop/dump-dot",
]);

/** Support snapshots can keep the router busy after a short observation window ends. */
async function createSupportFile(
  filename: string,
  a: z.infer<z.ZodObject<typeof checkOptions>> & {
    append?: boolean;
    output_width?: number;
    unset_output_width?: boolean;
  },
  ctx: ToolContext,
) {
  const path = filename.endsWith(".rif") ? filename : `${filename}.rif`;
  const cmd = new Cmd("/system sup-output").set("name", path).opt("output-width", a.output_width);
  if (a.unset_output_width) cmd.switch("output-width", false);
  const invalid = await applyFileProgress(cmd, a, "/system/sup-output", ctx);
  if (invalid) return invalid;
  const count = async (check: Cmd) => (await executeMikrotikCommand(check.build(), ctx)).trim();
  const parent = path.slice(0, path.lastIndexOf("/") + 1);
  if (parent) {
    const dir = new Cmd("/file print count-only where")
      .set("name", parent.slice(0, -1))
      .raw("and (type=directory or type=disk)");
    if ((await count(dir)) !== "1") return "Error: Expected an existing support file directory.";
  }
  const file = new Cmd("/file print count-only where").set("name", path);
  if ((await count(file)) !== "0") return "Error: Support filename unavailable.";
  // Even with append RouterOS can replace a RIF. Recheck the name at the write.
  cmd.raw(a.append ? "append" : undefined);
  const request = a.as_value ? cmd.jsonResult(true) : cmd.build();
  const guarded = a.append
    ? `:if ([:len [${new Cmd("/file find where").set("name", path).build()}]]=0) do={ ${request} } else={ :put "guard" }`
    : request;
  const uncertain = "Error: Support file unconfirmed. Verify files before retrying.";
  try {
    const raw = (
      await executeMikrotikCommand(guarded, ctx, {
        maxMs: 60000,
      })
    ).trim();
    if (looksLikeError(raw)) return uncertain;
    const samples = a.as_value
      ? [z.int().min(0).max(100).parse(JSON.parse(raw)?.created)]
      : raw
          .split(/[\r\n]+/)
          .map((line) => Number(/^created:\s*(\d{1,3})%$/.exec(line.trim())?.[1]));
    const created = samples.at(-1);
    if (created === undefined || samples.some((n) => !Number.isInteger(n) || n > 100))
      return uncertain;
    if (created < 100) {
      if (!a.once && !a.duration) return uncertain;
      return a.as_value
        ? JSON.stringify({ created, verified: false })
        : `${samples.map((n) => `created: ${n}%`).join("\n")}\nFile not verified. Check files before retrying.`;
    }
    file.raw("and size>0 and type!=directory and type!=disk");
    if (!(await waitForFile(() => count(file)))) return uncertain;
    return a.as_value
      ? JSON.stringify({ created, verified: true, filename: path })
      : `Support file present at ${path}. Keep the file private.`;
  } catch {
    return uncertain;
  }
}

export const systemTools: ToolModule = [
  defineTool({
    name: "get_system_identity",
    title: "Get System Identity",
    annotations: READ,
    description:
      "Read the system identity (hostname) (`/system identity print`). " +
      "Use to confirm the name the router announces to neighbors, Winbox, and SSH prompts. " +
      "Returns the current `name` field. To change it use `set_system_identity`.",
    async handler(_a, ctx) {
      ctx.info("Getting system identity");
      const result = await executeMikrotikCommand("/system identity print", ctx);
      return isEmpty(result) ? "No system identity found." : `SYSTEM IDENTITY:\n\n${result}`;
    },
  }),

  defineTool({
    name: "set_system_identity",
    title: "Set System Identity",
    annotations: WRITE,
    description:
      "Set the system hostname (`/system identity set`) — the name shown in neighbor discovery, " +
      "Winbox title bar, and SSH prompts. " +
      "To read the current value use `get_system_identity`. " +
      "Returns the updated identity after the change.",
    inputSchema: {
      name: systemIdentity,
    },
    async handler(a, ctx) {
      ctx.info("Setting system identity");
      const cmd = new Cmd("/system identity set").set("name", a.name).build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to set system identity: ${result}`;

      return (await systemSettingsMatch(ctx, "/system/identity", { name: a.name }))
        ? `System identity updated successfully. Verified name: ${a.name}`
        : "Error: Identity unconfirmed. Read the name before retrying.";
    },
  }),

  defineTool({
    name: "get_system_resources",
    title: "Get System Resources",
    annotations: READ,
    description:
      "Return system resource counters (`/system resource print`) — CPU load and count, " +
      "free/total memory, uptime, board name, RouterOS version, and architecture. " +
      "Use to assess load or confirm firmware version. " +
      "For hardware sensor readings (voltage, temperature) use `get_system_health`; " +
      "for hardware model and serial number use `get_routerboard`.",
    async handler(_a, ctx) {
      ctx.info("Getting system resources");
      const result = await executeMikrotikCommand("/system resource print", ctx);
      return isEmpty(result) ? "No system resources found." : `SYSTEM RESOURCES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "diagnose_resource_usage",
    title: "Inspect memory and storage counters",
    annotations: READ,
    description:
      "Select RouterOS memory, storage, routing process, DNS cache, proxy and User Manager database counters. PPP and user sessions, IPv6 allocations, scripts and environment entries are count-only. Missing counters are unavailable. Use get_system_resources for totals.",
    inputSchema: {
      sections: z
        .array(resourceSections)
        .min(1)
        .max(resourceSections.options.length)
        .describe("Only query the requested sections"),
    },
    async handler({ sections }, ctx) {
      const result: Record<string, unknown> = {};
      for (const section of new Set<string>(sections)) {
        const countMenu = resourceCounts[section as keyof typeof resourceCounts];
        const values = resourceValues[section as keyof typeof resourceValues];
        if (countMenu) {
          const raw = (
            await executeMikrotikCommand(
              new Cmd(countMenu).raw("print count-only").build(),
              ctx,
            ).catch(() => "")
          ).trim();
          result[section] = /^\d+$/.test(raw) ? Number(raw) : "unavailable";
        } else if (values) {
          const [menu, ...fields] = values;
          const counters: Record<string, string> = {};
          for (const key of fields) {
            const cmd = new Cmd(`:put [${menu} get ${key}]`);
            const raw = (await executeMikrotikCommand(cmd.build(), ctx).catch(() => "")).trim();
            counters[key] = /^\d+(?:\.\d+)?(?:[KMGT]i?B|B)?$/i.test(raw) ? raw : "unavailable";
          }
          result[section] = counters;
        } else {
          const process = section === "processes";
          const fields = process
            ? ["pid", "private-mem-blocks", "shared-mem-blocks", "pss", "rss", "vms"]
            : [
                "requests",
                "hits",
                "cache-used",
                "total-ram-used",
                "client-connections",
                "server-connections",
              ];
          const rows = await projectedRows(
            new Cmd(process ? "/routing stats process print" : "/ip proxy monitor once"),
            fields,
            ctx,
          );
          result[section] =
            rows?.map((row) =>
              Object.fromEntries(fields.map((key) => [key, row[key] || "unavailable"])),
            ) ?? "unavailable";
        }
      }
      return JSON.stringify(result);
    },
  }),
  defineTool({
    name: "get_system_cpu",
    title: "Get Per-Core CPU Load",
    annotations: READ,
    description:
      "Return per-core CPU utilization breakdown (`/system resource cpu print`) — load, IRQ, " +
      "and disk percentage for each individual CPU core. " +
      "Use to detect single-core bottlenecks (for example single-threaded OpenVPN or PPPoE " +
      "processing) when aggregate CPU load in `get_system_resources` looks low.",
    async handler(_a, ctx) {
      ctx.info("Getting per-core CPU load");
      const result = await executeMikrotikCommand("/system resource cpu print", ctx);
      return isEmpty(result) ? "No per-core CPU information found." : `SYSTEM CPU:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_system_health",
    title: "Get System Health Sensors",
    annotations: READ,
    description:
      "Read hardware health sensor values (`/system health print`) — PSU voltage, " +
      "CPU/board temperature, and fan speed. " +
      "Not all models expose sensors; returns a 'no sensors available' message for those. " +
      "On x86 omit terse. For individual x86 sensors use read_routeros_settings with menu=/system/health. " +
      "For CPU load and memory usage use `get_system_resources`; " +
      "for board model and serial number use `get_routerboard`.",
    inputSchema: { terse },
    async handler(a, ctx) {
      if (a.terse && (await x86Health(ctx.device)))
        return "Error: x86 health does not support terse. Omit terse or use read_routeros_settings with menu=/system/health and get_all=true.";
      if (a.terse) return tersePrint("/system health", "", ctx);
      ctx.info("Getting system health");
      const result = await executeMikrotikCommand("/system health print", ctx);
      return isEmpty(result)
        ? "No system health sensors available on this device."
        : `SYSTEM HEALTH:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_routerboard",
    title: "Get RouterBOARD Hardware Info",
    annotations: READ,
    description:
      "Return RouterBOARD hardware details (`/system routerboard print`) — model name, " +
      "serial number, current firmware version, and available upgrade firmware. " +
      "Use to identify physical hardware or confirm firmware state. " +
      "For RouterOS version and resource usage use `get_system_resources`; " +
      "for sensor readings use `get_system_health`.",
    async handler(_a, ctx) {
      ctx.info("Getting RouterBOARD information");
      const result = await executeMikrotikCommand("/system routerboard print", ctx);
      return isEmpty(result) ? "No RouterBOARD information found." : `ROUTERBOARD:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_system_clock",
    title: "Get System Clock",
    annotations: READ,
    description:
      "Read the current system date, time, and time-zone (`/system clock print`). " +
      "Use to verify clock accuracy before troubleshooting logs or certificate validity. " +
      "To adjust the clock use `set_system_clock`; " +
      "for NTP synchronization status use `get_ntp_client`.",
    async handler(_a, ctx) {
      ctx.info("Getting system clock");
      const result = await executeMikrotikCommand("/system clock print", ctx);
      return isEmpty(result) ? "No system clock information found." : `SYSTEM CLOCK:\n\n${result}`;
    },
  }),

  defineTool({
    name: "set_system_clock",
    title: "Set System Clock",
    annotations: WRITE,
    description:
      "Set local time zone, date and time in that order. Separate commands avoid an incorrect offset across daylight saving changes. Disable time_zone_autodetect to keep a manually chosen zone. Check NTP and cloud time settings if the clock changes again. Earlier steps can remain applied on failure.",
    inputSchema: {
      time_zone_name: clockZone.optional(),
      date: clockDate.optional(),
      time: clockTime.optional(),
      time_zone_autodetect: z
        .boolean()
        .optional()
        .describe("Detect the time zone from the public IP"),
    },
    async handler(a, ctx) {
      if (!a.time_zone_name && !a.date && !a.time && a.time_zone_autodetect === undefined)
        return "No clock settings specified.";
      if (a.date) {
        const problem = await clockDateError(a.date, ctx);
        if (problem) return problem;
      }
      const commands: Cmd[] = [];
      if (a.time_zone_name || a.time_zone_autodetect !== undefined)
        commands.push(
          new Cmd("/system clock set")
            .opt("time-zone-name", a.time_zone_name)
            .bool("time-zone-autodetect", a.time_zone_autodetect),
        );
      if (a.date) commands.push(new Cmd("/system clock set").set("date", a.date));
      if (a.time) commands.push(new Cmd("/system clock set").set("time", a.time));
      const failure =
        "Failed to set system clock. Changes may be partial. Check get_system_clock before retrying.";
      let sent = 0;
      try {
        for (const command of commands) {
          sent = performance.now();
          const reply = await executeMikrotikCommand(command.build(), ctx);
          if (looksLikeError(reply)) return failure;
        }
        const details = await executeMikrotikCommand("/system clock print", ctx);
        if (looksLikeError(details) || !clockMatches(details, a, performance.now() - sent))
          return failure;
        return `System clock updated successfully:\n\n${details}`;
      } catch {
        return failure;
      }
    },
  }),

  defineTool({
    name: "get_ntp_client",
    title: "Get NTP Client Configuration",
    annotations: READ,
    description:
      "Read NTP client settings and synchronization status (`/system ntp client print`) — " +
      "enabled state, server list, and last sync result. " +
      "Use to verify whether the router clock is synchronizing automatically. " +
      "To enable NTP or change servers use `set_ntp_client`; " +
      "to read the resulting system time use `get_system_clock`.",
    async handler(_a, ctx) {
      ctx.info("Getting NTP client configuration");
      const result = await executeMikrotikCommand("/system ntp client print", ctx);
      return isEmpty(result) ? "No NTP client information found." : `NTP CLIENT:\n\n${result}`;
    },
  }),

  defineTool({
    name: "set_ntp_client",
    title: "Set NTP Client Configuration",
    annotations: WRITE,
    description:
      "Configure the NTP client (`/system ntp client set`) — enable or disable it " +
      "and optionally replace static servers (e.g. `'0.pool.ntp.org,1.pool.ntp.org'`). A replacement removes omitted sources and their per-server settings. " +
      "To read current NTP status use `get_ntp_client`; " +
      "to set the clock manually instead use `set_system_clock`. " +
      "Returns the updated NTP client configuration after the change.",
    inputSchema: {
      enabled: z.boolean().optional().describe("Enable or disable the NTP client"),
      servers: z
        .string()
        .min(1)
        .optional()
        .describe(
          "Full static NTP server list separated by commas or spaces. Omit to keep existing rows. Built-in RouterOS 6 accepts two IP addresses plus DNS names. Omit mode and vrf there.",
        ),
      mode: z
        .enum(["unicast", "broadcast", "multicast", "manycast"])
        .optional()
        .describe("NTP client operating mode"),
      vrf: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe("VRF the NTP client operates in (e.g. 'main')"),
    },
    async handler(a, ctx) {
      ctx.info("Setting NTP client configuration");
      return setNtp(ctx, "/system/ntp/client", a);
    },
  }),

  defineTool({
    name: "get_installed_packages",
    title: "List Installed Packages",
    annotations: READ,
    description:
      "List all RouterOS software packages installed on the device (`/system package print`) " +
      "including name, version, and enabled state. " +
      "Use to confirm which feature packages (e.g. `routing`, `security`, `wireless`) are present. " +
      "To check for newer versions available on the update channel use `check_for_updates`.",
    async handler(_a, ctx) {
      ctx.info("Getting installed packages");
      const result = await executeMikrotikCommand("/system package print", ctx);
      return isEmpty(result) ? "No installed packages found." : `INSTALLED PACKAGES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "check_for_updates",
    title: "Check for RouterOS Updates",
    annotations: READ,
    description:
      "Query the configured RouterOS update channel without downloading packages. By default wait for the result. Set once=true to see the initial status or duration to sample progress. Only a completed check can confirm the latest version. Use get_installed_packages for the installed inventory.",
    inputSchema: updateOptions,
    async handler(a, ctx) {
      ctx.info("Checking for updates");
      return readSystemCheck("/system/package/update/check-for-updates", a, ctx);
    },
  }),

  defineTool({
    name: "get_system_history",
    title: "Get System Change History",
    annotations: READ,
    description:
      "Read the system change history log (`/system history print`) — a record of recent " +
      "configuration actions applied to the device, including undo/redo entries. " +
      "Use detail, action_filter, since, until or limit for scoped JSON on RouterOS 7 with :serialize. Returns up to 25 matches by default. Scheduler names come from explicit attribution only. Undo and redo bodies are never returned.",
    inputSchema: historyInput,
    async handler(input, ctx) {
      ctx.info("Getting system history");
      const a = z.object(historyInput).parse(input);
      if (a.detail || a.action_filter || a.since || a.until || a.limit) {
        if (a.since && a.until && a.since > a.until) return "Error: since must not exceed until.";
        const filters = [];
        if (a.action_filter) filters.push(`action=${quoted(a.action_filter)}`);
        if (a.since) filters.push(`time>=${quoted(a.since)}`);
        if (a.until) filters.push(`time<=${quoted(a.until)}`);
        const read = new Cmd("/system history print as-value");
        if (filters.length) read.raw("where").raw(filters.join(" and "));
        const limit = a.limit ?? 25;
        // A scheduler trace can include /action:N. Never export the trace or command text.
        const cmd = new Cmd(':local rows [:toarray ""];')
          .raw(`:foreach r in=[:pick [${read.build()}] 0 ${limit}] do={`)
          .raw(':local origin [:tostr ($r->"trace")]; :local job [:tostr ($r->"scheduler")];')
          .raw(
            ':if ([:len $job]=0 && [:pick $origin 0 10]="scheduler:") do={ :set job [:pick $origin 10 [:len $origin]]; :local slash [:find $job "/"]; :if ([:typeof $slash]="num") do={:set job [:pick $job 0 $slash]} };',
          )
          .raw(
            ':set ($rows->[:len $rows]) {"action"=[:tostr ($r->"action")];"by"=[:tostr ($r->"by")];"time"=[:tostr ($r->"time")];"policy"=[:tostr ($r->"policy")];',
          )
          .raw('"owner"=[:tostr ($r->"owner")];"target"=[:tostr ($r->"target")];"scheduler"=$job;')
          .raw('"has_undo"=([:len ($r->"undo")]>0);"has_redo"=([:len ($r->"redo")]>0)} };')
          .raw(":put [:serialize to=json options=json.no-string-conversion value=$rows]");
        const field = z
          .string()
          .nullish()
          .transform((v) => (v?.trim() ? v : "unavailable"));
        const row = z.object({
          action: z.string().min(1),
          by: field,
          time: field,
          policy: field,
          owner: field,
          target: field,
          scheduler: field,
          has_undo: z.boolean(),
          has_redo: z.boolean(),
        });
        try {
          const raw = await executeMikrotikCommand(cmd.build(), ctx);
          const rows = z.array(row).max(limit).parse(JSON.parse(raw));
          return rows.length ? JSON.stringify(rows) : "No system history found.";
        } catch {
          return "Error: History metadata unavailable. Check read permission and RouterOS 7 JSON support.";
        }
      }
      const result = await executeMikrotikCommand("/system history print", ctx);
      return isEmpty(result) ? "No system history found." : `SYSTEM HISTORY:\n\n${result}`;
    },
  }),

  defineTool({
    name: "reboot_system",
    title: "Reboot System",
    annotations: DANGEROUS,
    description:
      "Send a reboot command to the device (`/system reboot`). " +
      "This is a high-blast-radius action: all connections drop and the device is offline for " +
      "1-2 minutes while it restarts. " +
      "Must pass `confirm=true` or the command is rejected without touching the device. " +
      "For a permanent power-off use `shutdown_system`.",
    inputSchema: {
      confirm: z.boolean().describe("Must be true to actually reboot the device"),
    },
    async handler(a, ctx) {
      if (!a.confirm) return "Reboot not confirmed. Pass confirm=true to reboot.";
      ctx.info("Rebooting system");
      await executeMikrotikCommand("/system reboot", ctx);
      return "Reboot command sent. The device is rebooting and the connection will drop.";
    },
  }),

  defineTool({
    name: "shutdown_system",
    title: "Shutdown System",
    annotations: DANGEROUS,
    description:
      "Power off the device (`/system shutdown`). " +
      "This is a high-blast-radius action: all connections drop and the device remains offline " +
      "until physically powered on again. " +
      "Must pass `confirm=true` or the command is rejected without touching the device. " +
      "For a temporary restart use `reboot_system`.",
    inputSchema: {
      confirm: z.boolean().describe("Must be true to actually shut down the device"),
    },
    async handler(a, ctx) {
      if (!a.confirm) return "Shutdown not confirmed. Pass confirm=true to shutdown.";
      ctx.info("Shutting down system");
      await executeMikrotikCommand("/system shutdown", ctx);
      return "Shutdown command sent.";
    },
  }),
  defineTool({
    name: "schedule_routeros_package",

    title: "Schedule or cancel one RouterOS package change",
    annotations: DANGEROUS,
    description:
      "Schedule enable, disable or uninstall on one named RouterOS package. Use unschedule to cancel a pending action. Read get_installed_packages first. This tool never calls apply-changes and never reboots the router. A later reboot can apply scheduled changes.",
    inputSchema: {
      name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/),
      action: z.enum(["enable", "disable", "uninstall", "unschedule"]),
      confirm_target: z
        .string()
        .describe("Repeat the action and package name separated by a space."),
    },
    async handler(a, ctx) {
      if (a.confirm_target !== `${a.action} ${a.name}`)
        return "Error: Confirm both package and action.";
      const count = new Cmd("/system package print count-only where").set("name", a.name);
      if ((await executeMikrotikCommand(count.build(), ctx)).trim() !== "1")
        return "Error: Expected a single package.";
      const find = new Cmd("find").set("name", a.name).build();
      const cmd = new Cmd(`/system package ${a.action}`).raw(`[${find}]`);
      if (looksLikeError(await executeMikrotikCommand(cmd.build(), ctx)))
        return "Error: RouterOS rejected this package change.";
      const check = new Cmd("/system package print detail").raw("where").set("name", a.name);
      const result = await executeMikrotikCommand(check.build(), ctx);
      if (isEmpty(result) || looksLikeError(result))
        return "Error: Scheduling unconfirmed. Inspect the package list before retrying.";
      return `Package request accepted. No reboot requested. Check the scheduled field before proceeding.\n${result}`;
    },
  }),
  defineTool({
    name: "apply_routeros_package_changes",

    title: "Apply pending RouterOS package changes and reboot",
    annotations: DANGEROUS,
    description:
      "Apply pending package changes and REBOOT. Read get_installed_packages first. Confirm the full set of package names scheduled for changes, the target router, a maintenance window and a recovery path. An SSH disconnect is not proof of success. Recheck installed packages after reconnecting.",
    inputSchema: {
      packages: z
        .array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/))
        .min(1)
        .max(128),
      confirm_reboot: z.literal(true),
      ignore_missing: ignoreMissing,
    },
    async handler(a, ctx) {
      if (a.confirm_reboot !== true) return "Error: Confirm the reboot explicitly.";
      const read = new Cmd(
        ":foreach item in=[/system package find] do={ :if ([:len [/system package get $item scheduled]]>0) do={ :put [/system package get $item name] } }",
      );
      const raw = await executeMikrotikCommand(read.build(), ctx);
      if (looksLikeError(raw) || isEmpty(raw)) return "Error: Unable to confirm pending packages.";
      const names = raw
        .trim()
        .split(/\r?\n/)
        .map((x) => x.trim())
        .sort();
      const expected = [...(a.packages as string[])].sort();
      if (
        new Set(expected).size !== expected.length ||
        names.length !== expected.length ||
        names.some((name, i) => name !== expected[i])
      )
        return "Error: Pending package list differs. Review installed packages again.";
      const result = await executeMikrotikCommand(
        packageCommand("/system package apply-changes", a.ignore_missing).build(),
        ctx,
      );
      if (looksLikeError(result))
        return "Error: Applying package changes failed. Check router status.";
      return "Package application and reboot requested. Reconnect and verify installed versions and enabled state.";
    },
  }),
  defineTool({
    name: "cycle_usb_bus_power",

    title: "Power-cycle one hardware bus",
    annotations: DANGEROUS,
    description:
      "Reset power to one selected bus on supported hardware. All attached storage and modems on the bus can lose power. Verify an independent management route and unmount disks first. Select the supported menu explicitly. No fallback or automatic retry.",
    inputSchema: {
      menu: powerResetMenu,
      bus: z.number().int().min(0).max(255),
      slot: z
        .number()
        .int()
        .min(0)
        .max(255)
        .optional()
        .describe("USB slot on the selected bus, only for hardware/usb-power-reset."),
      seconds: z.number().int().min(1).max(10),
      confirm_target: z
        .string()
        .describe("Repeat full menu path, bus, optional slot and seconds separated by spaces."),
      disks_safe: z.literal(true),
    },
    async handler(a, ctx) {
      if (
        !a.disks_safe ||
        (a.slot !== undefined && a.menu !== "/system/resource/hardware/usb-power-reset") ||
        a.confirm_target !==
          [a.menu, a.bus, a.slot, a.seconds].filter((v) => v !== undefined).join(" ")
      )
        return "Error: Confirm bus, applicable slot, duration and safe storage state.";
      const path = `/${powerResetMenu.parse(a.menu).slice(1).replaceAll("/", " ")}`;
      const cmd = new Cmd(path)
        .set("bus", a.bus)
        .opt("slot", a.slot)
        .set("duration", `${a.seconds}s`);
      const result = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 20000 });
      if (looksLikeError(result)) return "Error: Bus power request rejected. Verify board and bus.";
      return "Power cycle requested. Recheck attached devices before retrying.";
    },
  }),
  defineTool({
    name: "apply_routeros_history_step",

    title: "Review or apply one RouterOS history step",
    annotations: DANGEROUS,
    description:
      "Undo or redo one step in the current RouterOS history. Review get_system_history first, avoid concurrent changes and keep an independent recovery route. Omit approval to obtain an action, device and history fingerprint. Repeat it only after review. History may be session-specific. Never retries or loops.",
    inputSchema: {
      action: z.enum(["undo", "redo"]),
      approval: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    },
    async handler(a, ctx) {
      const action = z.enum(["undo", "redo"]).parse(a.action);
      // History flags cannot be selected with proplist. Project on-device so
      // the undo and redo command bodies never cross the SSH boundary.
      const query = new Cmd(':local rows [:toarray ""];')
        .raw(":foreach item in=[/system history print as-value] do={")
        .raw(':set ($rows->[:len $rows]) {".id"=($item->".id");"action"=($item->"action");')
        .raw('"by"=($item->"by");"time"=($item->"time");')
        .raw('"undoable"=(($item->"undoable")=true);"redoable"=(($item->"redoable")=true)} };')
        .raw(":put [:serialize to=json value=$rows]")
        .build();
      const raw = await executeMikrotikCommand(query, ctx);
      if (looksLikeError(raw)) return "Error: Cannot verify history.";
      try {
        const rows = z
          .array(
            z.object({
              action: z.string().min(1),
              undoable: z.boolean().optional(),
              redoable: z.boolean().optional(),
            }),
          )
          .min(1)
          .parse(JSON.parse(raw));
        if (!rows.some((row) => (action === "undo" ? row.undoable : row.redoable)))
          return "Error: No eligible history step.";
      } catch {
        return "Error: Cannot verify history flags.";
      }
      const bytes = new TextEncoder().encode(JSON.stringify([ctx.device, action, raw]));
      const fingerprint = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      const approval = Array.from(fingerprint, (b) => b.toString(16).padStart(2, "0")).join("");
      if (a.approval === undefined)
        return JSON.stringify({
          action,
          approval,
          preview: true,
          warning: "Review get_system_history and stop concurrent writes first.",
        });
      if (a.approval !== approval) return "Error: Action, device or history changed. Review again.";
      const result = await executeMikrotikCommand(
        new Cmd(action === "undo" ? "/undo" : "/redo").build(),
        ctx,
      );
      if (looksLikeError(result)) return "Error: History operation rejected.";
      return "One history step requested. Inspect current state before further changes.";
    },
  }),
  defineTool({
    name: "run_routeros_health_check",

    title: "Request an installation, disk or routing diagnostic",
    annotations: DANGEROUS,
    description:
      "Rescan local storage, check installation or disk, request a nexthop graph, or create one local support file. On supported non-CHR hardware, /system/license/output writes a private support.txt in a new directory under the MCP host backup folder. Keep it private. Disk checking can disrupt service. Confirm maintenance access. Diagnostic files can contain private information. Never uploads files. Installation and sup-output wait for completion by default. Sampling may return before completion. Check the router before retrying.",
    inputSchema: {
      action: diagnostics,
      ...checkOptions,
      as_value: checkOptions.as_value.describe(
        "Return installation status, support file progress and verification, or the empty result of a disk scan or supported nexthop dump as JSON.",
      ),
      filename: dataPath
        .refine(
          (path) =>
            path.endsWith(".rif") || (path.length <= 236 && !path.split("/").at(-1)?.includes(".")),
        )
        .optional()
        .describe(
          "New support file in an existing router directory. The .rif suffix is optional. Defaults to supout.rif.",
        ),
      append: z
        .boolean()
        .optional()
        .describe(
          "Send the native sup-output append flag only for a new filename. RouterOS can replace an existing report. Add a space and append to confirm_target.",
        ),
      confirm_target: z
        .string()
        .describe(
          "For license output repeat device name, a space and /system/license/output. Otherwise repeat the action path and applicable filename as supplied, or supout.rif for the default support file, separated by a space.",
        ),
      output_width: z
        .number()
        .int()
        .min(80)
        .max(999)
        .optional()
        .describe("Command output width for sup-output, 80 to 999 columns."),
      unset_output_width: z
        .boolean()
        .optional()
        .describe("Send !output-width for sup-output. Omit output_width."),
      maintenance_window: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const action = diagnostics.parse(a.action);
      const support = action === "/system/sup-output";
      if (a.append !== undefined && !support)
        return "Error: append applies only to /system/sup-output.";
      if (a.unset_output_width !== undefined && !support)
        return "Error: unset_output_width applies only to /system/sup-output.";
      if (a.unset_output_width && a.output_width !== undefined)
        return "Error: Supply output_width or unset_output_width, not both.";
      const emptyResult = action === "/routing/nexthop/dump-dot" || action === "/disk/scan";
      if (
        action !== "/system/check-installation" &&
        !support &&
        hasMonitorOptions(emptyResult ? { ...a, as_value: undefined } : a)
      )
        return "Error: Sampling options apply only to /system/check-installation and /system/sup-output.";
      if (action === "/system/license/output") {
        const target = `${ctx.device ?? "default"} ${action}`;
        if (a.confirm_target !== target || a.filename !== undefined || a.output_width !== undefined)
          return "Error: Confirm the device and license action without a filename or width.";
        let directory: string | undefined;
        try {
          const probe = new Cmd(
            "/console inspect request=child path=system,license,output as-value",
          ).jsonResult(true);
          const raw = await executeMikrotikCommand(probe, ctx);
          const data: unknown = JSON.parse(raw);
          const self = z.object({
            name: z.literal("output"),
            type: z.literal("self"),
            "node-type": z.literal("cmd"),
          });
          if (!(Array.isArray(data) ? data : [data]).some((row) => self.safeParse(row).success))
            return "Error: License output unavailable. This command requires a supported non-CHR device.";
          if (ctx.transport === "mac-telnet")
            return "Error: Use SSH for private license information.";
          const text = await executeMikrotikCommand(new Cmd("/system license output").build(), ctx);
          if (!text.trim() || commandUnsupported(text) || looksLikeError(text))
            return "Error: No usable license support output.";
          // Keep support data outside the flat namespace of restorable backups.
          const root = backupDir();
          mkdirSync(root, { recursive: true, mode: 0o700 });
          directory = mkdtempSync(join(root, "license-"));
          const path = join(directory, "support.txt");
          writeFileSync(path, text, { flag: "wx", mode: 0o600 });
          return `Private license support file saved on the MCP host at ${path}. Review locally and remove when finished.`;
        } catch {
          if (directory) rmSync(directory, { recursive: true, force: true });
          return "Error: Unable to capture private license output. Verify device support and local storage.";
        }
      }
      if (support) {
        const filename = a.filename ?? "supout.rif";
        if (a.confirm_target !== `${action} ${filename}${a.append ? " append" : ""}`)
          return "Error: Confirm the support filename.";
        return createSupportFile(filename, a, ctx);
      }
      if (a.output_width !== undefined || a.filename !== undefined || a.confirm_target !== action)
        return "Error: Confirm the diagnostic and any file name.";
      if (action === "/system/check-installation") return readSystemCheck(action, a, ctx);
      if (action === "/system/check-disk" && !a.maintenance_window)
        return "Error: Verify the maintenance window.";
      const cmd = new Cmd(`/${action.slice(1).replaceAll("/", " ")}`);
      const raw = await executeMikrotikCommand(
        a.as_value ? cmd.raw("as-value").jsonResult(true) : cmd.build(),
        ctx,
        { maxMs: 60000 },
      );
      if (looksLikeError(raw))
        return "Error: Diagnostic rejected. Check permissions and package support.";
      if (a.as_value) return emptyActionResult(raw);
      return raw.trim()
        ? redactSecrets(raw).slice(0, 4096)
        : "Request submitted. Inspect status separately.";
    },
  }),
  defineTool({
    name: "manage_chr_license",

    title: "Renew a CHR license or initialize a cloned free CHR ID",
    annotations: DANGEROUS,
    description:
      "Verify the current CHR system ID first. Generate a new ID only for a newly cloned free instance before any trial or paid license. Renewal sends the supplied account credentials to MikroTik from the router. Use only a trusted client and router. Confirm the intended license level and entitlement.",
    inputSchema: {
      system_id: z.string().regex(/^[A-Za-z0-9+/-]{4,64}$/),
      request: z.discriminatedUnion("action", [
        z.strictObject({
          action: z.literal("generate-new-id"),
          never_licensed_clone: z.literal(true),
        }),
        z.strictObject({
          action: z.literal("renew"),
          ...progressOptions,
          ...privateSampleOptions,
          account: z.string().trim().min(1).max(254),
          password: z.string().min(1).max(512),
          level: z.enum(["p1", "p10", "p-unlimited"]),
        }),
      ]),
      confirm_target: z
        .string()
        .describe(
          "Repeat action, current system ID and requested level for renewal separated by spaces.",
        ),
    },
    async handler(a, ctx) {
      const r = a.request;
      const init = r.action === "generate-new-id";
      if (
        a.confirm_target !==
        [r.action, a.system_id, init ? undefined : r.level].filter(Boolean).join(" ")
      )
        return "Error: Confirm action and license target.";
      const cmd = init
        ? new Cmd("/system license generate-new-id")
        : new Cmd("/system license renew")
            .set("account", r.account)
            .set("password", r.password)
            .set("level", r.level);
      if (!init) {
        const invalid =
          progressLogError(r) ??
          (r.progress_file
            ? await applyFileProgress(
                cmd,
                { ...r, as_value: undefined },
                "/system/license/renew",
                ctx,
              )
            : applyProgress(cmd, r));
        if (invalid) return invalid;
      }
      try {
        const legacy = !init && (await isRouterOS6(ctx));
        const fields = ["system-id", "level"];
        const read = legacy
          ? new Cmd(":local row [/system license print as-value];")
              .raw(legacyProjection(fields))
              .build()
          : new Cmd("/system license print as-value").jsonResult(true);
        const raw = await executeMikrotikCommand(read, ctx);
        const status = z
          .object({ "system-id": z.string(), level: z.string().min(1) })
          .parse(legacy ? legacyRows(raw, fields)[0] : JSON.parse(raw));
        if (status["system-id"] !== a.system_id) return "Error: CHR ID changed or unavailable.";
        if (init && (status.level.toLowerCase() !== "free" || !r.never_licensed_clone))
          return "Error: Only a new free CHR clone is eligible.";
        if (!init && r.progress_file)
          return privateSample(
            progressFileCommand(cmd, r.progress_file, r.append),
            ctx,
            r.progress_file,
            "renew",
            r.as_value,
          );
        const json = !init && r.as_value;
        const result = await executeMikrotikCommand(
          !json
            ? cmd.build()
            : legacy
              ? new Cmd(`:local row [${cmd.build()}];`).raw(legacyProjection(["status"])).build()
              : cmd.jsonResult(true),
          ctx,
          { maxMs: 60000 },
        );
        const failure =
          "Error: License request rejected or unconfirmed. Verify account status before retrying.";
        if (looksLikeError(result) || rejectedProgress(result)) return failure;
        if (!init && hasMonitorOptions(r)) {
          const output =
            legacy && json ? JSON.stringify(legacyRows(result, ["status"])[0]) : result;
          return progressResult(output, r, "status", failure, ["status"], [r.account, r.password]);
        }
        return "Request submitted. Inspect get_license and the account before any retry.";
      } catch {
        return "Error: CHR request unconfirmed. Verify license and account status before retrying.";
      }
    },
  }),
  defineTool({
    name: "request_routeros_installation",

    title: "Review a downgrade, Netinstall cache or selected installation",
    annotations: DANGEROUS,
    description:
      "Download selected Netinstall packages to cache for an architecture (omit version to use the update channel unless using copy_from with a verified cache ID), request installation on one verified Netinstall client with no automatic reboot by default, or request a local downgrade and reboot using verified uploaded packages. Installation can erase the target. Require explicit physical recovery and backups for installation or downgrade. Confirm the selected device and target version. A timeout or reboot prompt does not prove success.",
    inputSchema: {
      version: z
        .string()
        .regex(/^7\.\d{1,3}(?:\.\d{1,3})?$/)
        .optional()
        .describe("Required for installation and downgrade. Only cache may omit version."),
      request: z.discriminatedUnion("action", [
        z.strictObject({
          action: z.literal("cache"),
          copy_from: addSelectors.copy_from.describe(
            "Stable cache row .id. Supply the target version, arch and packages explicitly. Only requests a download, never an install.",
          ),
          packages: netinstallCachePackages,
          as_value: z
            .boolean()
            .optional()
            .describe(
              "Request structured cache results. Only public IDs, paths and status are returned.",
            ),
          arch: z.enum(["arm", "arm64", "mipsbe", "mmips", "ppc", "smips", "tile", "x86"]),
        }),
        z.strictObject({
          action: z.literal("install"),
          auto_reboot: netinstallBoot
            .optional()
            .describe(
              "After successful installation. Defaults to none. Explicit reboot or shutdown requires matching confirmation.",
            ),
          extra_packages: netinstallExtras,
          id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
          mac: z.string().regex(/^(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/),
          backup_verified: z.literal(true),
          physical_recovery: z.literal(true),
          confirm_erase: z.literal(true),
        }),
        z.strictObject({
          action: z.literal("downgrade"),
          packages: z
            .array(z.string().regex(/^[A-Za-z0-9_.-]+\.npk$/))
            .min(1)
            .max(64),
          backup_verified: z.literal(true),
          physical_recovery: z.literal(true),
          confirm_reboot: z.literal(true),
        }),
      ]),
      confirm_target: z
        .string()
        .describe(
          "Repeat action and version (latest for cache without version), then architecture for cache, ID and MAC for install, or reboot for downgrade. For cache and install append any selected package names joined by commas in input order. For a cache copy append copy-from=*ID as a final part. For install with reboot or shutdown append auto-reboot=reboot or auto-reboot=shutdown. Separate parts with spaces.",
        ),
    },
    async handler(a, ctx) {
      const r = a.request;
      if (r.action !== "cache" && !a.version)
        return "Error: An explicit version is required for installation or downgrade.";
      const packages = (
        r.action === "cache" ? r.packages : r.action === "install" ? r.extra_packages : undefined
      )?.join(",");
      const source = r.action === "cache" ? r.copy_from : undefined;
      if (source && (!a.version || !packages))
        return "Error: Cache copies require explicit version and packages.";
      const target = [
        r.action,
        a.version ?? "latest",
        r.action === "cache" ? r.arch : r.action === "install" ? `${r.id} ${r.mac}` : "reboot",
        ...(packages ? [packages] : []),
        ...(source ? [`copy-from=${source}`] : []),
        ...(r.action === "install" && r.auto_reboot && r.auto_reboot !== "none"
          ? [`auto-reboot=${r.auto_reboot}`]
          : []),
      ].join(" ");
      if (a.confirm_target !== target) return "Error: Confirm the exact installation target.";
      let cmd: Cmd;
      if (r.action === "cache") {
        if (source) {
          const fields = await inspectArguments("/tool/netinstall/cache/add", ctx, true).catch(
            () => undefined,
          );
          if (!fields?.has("copy-from"))
            return "Error: Cannot confirm cache copy support on this router.";
          const check = new Cmd("/tool netinstall cache print count-only where").set(".id", source);
          if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
            return "Error: Missing or inaccessible cache source. Refresh the table.";
        }
        cmd = new Cmd("/tool netinstall cache add")
          .opt("copy-from", source)
          .set("arch", r.arch)
          .opt("version", a.version)
          .opt("packages", packages)
          .raw(r.as_value ? "as-value" : undefined);
      } else if (r.action === "install") {
        if (!r.backup_verified || !r.physical_recovery || !r.confirm_erase)
          return "Error: Verify recovery and erase consent.";
        const check = new Cmd("/tool netinstall devices print count-only where")
          .set(".id", r.id)
          .raw("and")
          .set("mac-address", r.mac);
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
          return "Error: Device ID and MAC do not match.";
        cmd = new Cmd("/tool netinstall devices install")
          .set("numbers", r.id)
          .set("version", a.version!)
          .opt("extra-packages", packages)
          .set("auto-reboot", r.auto_reboot ?? "none");
      } else {
        if (!r.backup_verified || !r.physical_recovery || !r.confirm_reboot)
          return "Error: Verify backups, recovery and reboot.";
        const read = new Cmd(
          '/file print as-value proplist=name where name~"[.]npk\\$"',
        ).jsonResult(true);
        const raw = await executeMikrotikCommand(read, ctx);
        try {
          const rows = z
            .array(z.object({ name: z.string().min(1) }))
            .min(1)
            .max(64)
            .parse(JSON.parse(raw));
          const expected = new Set<string>(r.packages);
          const valid = (s: string) =>
            s.includes(`-${a.version}-`) || s.endsWith(`-${a.version}.npk`);
          if (
            expected.size !== r.packages.length ||
            expected.size !== rows.length ||
            new Set(rows.map((x) => x.name)).size !== rows.length ||
            !rows.some((x) => x.name.startsWith("routeros-")) ||
            rows.some((x) => !expected.has(x.name) || !valid(x.name))
          )
            return "Error: Package inventory or version mismatch.";
        } catch {
          return "Error: Cannot verify uploaded packages.";
        }
        cmd = new Cmd("/system package downgrade");
      }
      const structured = r.action === "cache" && r.as_value;
      const raw = await executeMikrotikCommand(
        structured ? cmd.jsonResult(true) : cmd.build(),
        ctx,
        { maxMs: 30000 },
      ).catch(() => undefined);
      if (raw === undefined) return "Error: Request unconfirmed. Inspect state before retrying.";
      if (looksLikeError(raw)) return "Error: Request rejected. Inspect state before retrying.";
      if (r.action === "cache") {
        if (!structured)
          return "Cache request sent. Check /tool/netinstall/cache for download status.";
        const entry = z.object({
          ".id": z
            .string()
            .regex(/^\*[0-9a-f]+$/i)
            .optional(),
          path: z.string().max(512).optional(),
          status: z.string().max(256).optional(),
        });
        try {
          const result = JSON.parse(raw);
          const rows = z
            .array(entry)
            .min(1)
            .max(64)
            .parse(Array.isArray(result) ? result : [result]);
          if (rows.every((row) => Object.keys(row).length)) return JSON.stringify({ cache: rows });
        } catch {
          /* The request may have been accepted even without a result. */
        }
        return "Error: Cache response unconfirmed. Check /tool/netinstall/cache before retrying.";
      }
      return "Request sent. Verify console prompts, boot state and installed version independently. Do not retry automatically.";
    },
  }),
];
