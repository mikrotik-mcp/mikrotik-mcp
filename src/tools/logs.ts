/**
 * System logs — `/log`.
 *
 * Reading, filtering, searching, and exporting RouterOS log entries, plus a
 * few convenience views (by severity, by topic, security, system events) that
 * all funnel through the shared `runGetLogs` query builder.
 */
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { READ, DESTRUCTIVE, defineTool, WRITE } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { isRouterOS6 } from "../core/routeros-v6";
import { logLevels } from "../core/routeros-menus";
import { Cmd, isEmpty, quoted, logSince } from "../core/routeros";
import { tailLines, orMatch } from "../utils";
import type { ToolContext } from "../core/context";

/** A RouterOS time value. It is written bare into a filter expression, so it is checked here. */
const TIME_FILTER = z
  .string()
  .regex(/^\d+(?:[wdhms](?:\d+[wdhms])*)?$/, "Use a RouterOS time such as 30m, 1h or 1d12h.");

const bufferInput = {
  buffer: z.string().min(1).optional().describe("Exact RouterOS log buffer name, such as memory."),
  action: z
    .string()
    .min(1)
    .optional()
    .describe("Compatibility alias for buffer. Supply only one name."),
};

interface GetLogsOptions {
  count_only?: boolean;
  topics?: string;
  action?: string;
  time_filter?: string;
  message_filter?: string;
  prefix_filter?: string;
  limit?: number;
  buffer?: string;
  follow?: boolean;
  follow_only?: boolean;
  follow_seconds?: number;
  with_extra_info?: boolean;
  print_as?: "value" | "detail" | "terse";
}

/** Shared log query used directly by `get_logs` and the convenience views. */
async function runGetLogs(o: GetLogsOptions, ctx: ToolContext): Promise<string> {
  const printAs = o.count_only ? "count-only" : (o.print_as ?? "value");
  if (o.buffer && o.action && o.buffer !== o.action) return "Error: Choose one log buffer.";
  const buffer = o.buffer ?? o.action;
  if (o.follow && o.follow_only) return "Error: Select follow or follow_only, not both.";
  const following = o.follow || o.follow_only;
  if (o.count_only && following) return "Error: count_only cannot follow a live stream.";
  if (!following && o.follow_seconds !== undefined)
    return "Error: follow_seconds requires follow or follow_only.";
  if (o.count_only && o.with_extra_info) return "Error: count_only cannot include extra fields.";
  ctx.info("Reading RouterOS logs");

  // `value` is sent as a plain `/log print`: one line for each entry (time, topics,
  // message). RouterOS's own `print value` puts every entry side by side in
  // columns, hundreds of kilobytes wide, and no line of it is one entry.
  const cmd = new Cmd("/log print")
    .raw(printAs === "value" ? undefined : printAs)
    // Detail includes extra-info already. with-extra-info overrides detail on RouterOS 7.25.
    .raw(o.with_extra_info && printAs !== "detail" ? "with-extra-info" : undefined)
    .raw(o.follow_only ? "follow-only" : o.follow ? "follow" : undefined);

  const filters: string[] = [];

  if (o.topics) {
    // Handle multiple topics separated by comma
    const topicList = o.topics.split(",").map((t) => t.trim());
    const topicFilter = topicList.map((t) => `topics~${quoted(t)}`).join(" or ");
    if (topicList.length > 1) filters.push(`(${topicFilter})`);
    else filters.push(topicFilter);
  }

  if (buffer) filters.push(`buffer=${quoted(buffer)}`);
  if (o.message_filter) filters.push(`message~${quoted(o.message_filter)}`);
  if (o.prefix_filter) filters.push(`message~${quoted(`^${o.prefix_filter}`)}`);
  if (o.time_filter) filters.push(logSince(o.time_filter));

  if (filters.length) cmd.raw(`where ${filters.join(" and ")}`);
  const result = following
    ? await executeMikrotikCommand(cmd.build(), ctx, {
        follow: true,
        maxMs: (o.follow_seconds ?? 5) * 1000,
      })
    : await executeMikrotikCommand(cmd.build(), ctx);
  if (o.count_only)
    return /^\d+$/.test(result.trim()) ? result.trim() : "Error: Invalid log count.";
  if (isEmpty(result)) return "No log entries found matching the criteria.";
  const limited = o.limit ? lastEntries(result, o.limit, printAs === "detail") : result;
  return `LOG ENTRIES:\n\n${limited}`;
}

/**
 * The last `count` log entries. An entry is one line, or in `detail` form one
 * block of lines up to the next blank line. Counting plain lines returned blank
 * lines and cut `detail` entries in half.
 */
export function lastEntries(output: string, count: number, detail: boolean): string {
  const lines = output.replace(/\r/g, "").split("\n");
  if (!detail)
    return lines
      .filter((line) => line.trim() !== "")
      .slice(-count)
      .join("\n");
  const entries: string[][] = [[]];
  for (const line of lines) {
    const current = entries.at(-1)!;
    if (!line.trim()) {
      if (current.length) entries.push([]);
      continue;
    }
    // Adjacent detail records may lack a blank separator. Require a full
    // header so a time field inside a message does not split the record.
    if (
      current.length &&
      /^\s*time=(?:\d{4}-\d{2}-\d{2} )?\d{2}:\d{2}:\d{2}(?:\.\d+)?\s+topics=\S/.test(line)
    )
      entries.push([line]);
    else current.push(line);
  }
  return entries
    .filter((entry) => entry.length > 0)
    .slice(-count)
    .map((entry) => entry.join("\n"))
    .join("\n\n");
}

// CHR dsv.wrap-strings does not double embedded quotes. Quote the free-text
// cell explicitly and prefix formula-like messages before writing on the router.
const csvMessages = String.raw`:foreach i,row in=$rows do={ :local msg [:tostr ($row->"message")]; :if ($msg~"^[ \t\r\n]*[=+@-]") do={ :set msg ("'" . $msg) }; :local out ""; :local pos [:find $msg "\""]; :while ([:typeof $pos]="num") do={ :set out ($out . [:pick $msg 0 $pos] . "\"\""); :set msg [:pick $msg ($pos + 1) [:len $msg]]; :set pos [:find $msg "\""] }; :set ($rows->$i->"message") ("\"" . $out . $msg . "\"") }`;

async function exportCsv(filename: string, where: string, ctx: ToolContext): Promise<string> {
  if (await isRouterOS6(ctx)) return "Error: CSV log export requires RouterOS 7 with :serialize.";
  const file = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  const match = new Cmd("/file find where").set("name", file).build();
  const read = new Cmd("/log print as-value").raw(where || undefined).build();
  const exportRows = new Cmd(
    ':serialize to=dsv delimiter="," value=$rows order=("time","topics","message") options=dsv.remap',
  )
    .set("file-name", file)
    .build();
  const cmd = new Cmd(
    `:do { :if ([:len [${match}]]>0) do={ :put "exists" } else={ :local rows [${read}]; :if ([:len $rows]=0) do={ :put "empty" } else={ ${csvMessages}; ${exportRows}; :put "saved" } } }`,
  );
  const reply = await executeMikrotikCommand(cmd.build(), ctx).catch(() => "");
  if (reply.trim() === "exists") return "Error: CSV file already exists. Choose a new filename.";
  if (reply.trim() === "empty") return "No log entries matched. No CSV file created.";
  return reply.trim() === "saved"
    ? `Logs exported to file: ${file}`
    : "Error: CSV export unconfirmed. Check file storage and RouterOS support for :serialize.";
}

export const logTools: ToolModule = [
  defineTool({
    name: "get_logs",
    title: "Fetch System Log Entries",
    annotations: READ,
    description:
      "Fetch RouterOS log entries (`/log print`) with any combination of topic, severity, message," +
      " prefix, time, and buffer filters — the general-purpose log reader for arbitrary filter" +
      " combinations. For a single severity level use `get_logs_by_severity`; for a single" +
      " named facility use `get_logs_by_topic`; for full-text message search use `search_logs`;" +
      " for security-keyword presets spanning multiple topics use `get_security_logs`; for" +
      " login/reboot/config events use `get_system_events`. `print_as`: `value` (default) and `terse` give one line for each entry" +
      " (time, topics, message); `detail` gives each entry as key=value lines." +
      " `limit` keeps the N most recent ENTRIES." +
      " `time_filter` is a RouterOS duration string (e.g. `1h`, `30m`, `2d`);" +
      " `topics` accepts comma-separated RouterOS topic names (e.g. `system,firewall`).",
    inputSchema: {
      count_only: z
        .boolean()
        .optional()
        .describe("Count all matches on the router without transferring messages. Ignores limit."),
      topics: z.string().optional(),
      ...bufferInput,
      time_filter: TIME_FILTER.optional(),
      message_filter: z
        .string()
        .optional()
        .describe(
          'RouterOS regex combined with topics using AND. For certificate events ending in a specific issuer use topics="certificate" and message_filter="TLS.*issuer=Example CA$". Adapt the topic and message format to your device.',
        ),
      prefix_filter: z.string().optional(),
      limit: z.number().int().min(1).optional(),
      follow: z
        .boolean()
        .default(false)
        .describe("Read history and then new entries on a bounded SSH channel."),
      follow_only: z
        .boolean()
        .optional()
        .describe("Read only entries arriving during the SSH sample."),
      follow_seconds: z
        .number()
        .int()
        .min(1)
        .max(30)
        .optional()
        .describe("Sampling time for follow or follow_only. Defaults to 5 seconds."),
      with_extra_info: z
        .boolean()
        .optional()
        .describe(
          "Include additional fields such as login source addresses. Already included in detail.",
        ),
      print_as: z.enum(["value", "detail", "terse"]).default("value"),
    },
    async handler(a, ctx) {
      return runGetLogs(a, ctx);
    },
  }),

  defineTool({
    name: "get_logs_by_severity",
    title: "Fetch Log Entries by Severity",
    annotations: READ,
    description:
      'Fetch RouterOS log entries (`/log print where topics~"<level>"`) filtered by severity' +
      " level — maps each choice to the corresponding RouterOS topic(s):" +
      " debug→debug, info→info, warning→warning, error→error,critical, critical→critical." +
      " Use when you know the severity but not a specific topic or message keyword." +
      " For combined topic+message filtering use `get_logs`; for a named facility use" +
      " `get_logs_by_topic`; for security keywords across multiple topics use `get_security_logs`." +
      " Returns matching log lines; `limit` caps to the N most recent lines;" +
      " `time_filter` is a RouterOS duration string (e.g. `1h`, `30m`).",
    inputSchema: {
      severity: z.enum(["debug", "info", "warning", "error", "critical"]),
      time_filter: TIME_FILTER.optional(),
      limit: z.number().int().min(1).optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Getting logs by severity: severity=${a.severity}`);

      // Map severity to topics
      const severityTopics: Record<string, string> = {
        debug: "debug",
        info: "info",
        warning: "warning",
        error: "error,critical",
        critical: "critical",
      };

      const topics = severityTopics[a.severity];

      return runGetLogs({ topics, time_filter: a.time_filter, limit: a.limit }, ctx);
    },
  }),

  defineTool({
    name: "get_logs_by_topic",
    title: "Fetch Log Entries by Topic",
    annotations: READ,
    description:
      'Fetch RouterOS log entries (`/log print where topics~"<topic>"`) for a single named' +
      " RouterOS topic/facility (e.g. `system`, `dhcp`, `firewall`, `interface`, `wireless`)." +
      " Use when you need all entries for one facility regardless of severity or message content." +
      " For multiple topics or message filtering use `get_logs`; for severity-level filtering use" +
      " `get_logs_by_severity`; for security-keyword presets use `get_security_logs`." +
      " Returns matching log lines; `limit` caps to the N most recent lines;" +
      " `time_filter` is a RouterOS duration string (e.g. `1h`).",
    inputSchema: {
      topic: z.string(),
      time_filter: TIME_FILTER.optional(),
      limit: z.number().int().min(1).optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Getting logs by topic: topic=${a.topic}`);
      return runGetLogs({ topics: a.topic, time_filter: a.time_filter, limit: a.limit }, ctx);
    },
  }),

  defineTool({
    name: "search_logs",
    title: "Search Log Messages by Keyword",
    annotations: READ,
    description:
      'Search RouterOS log entries (`/log print where message~"<term>"`) for lines containing' +
      " a keyword or substring — case-insensitive full-text search across all log message bodies." +
      " Use when you have a string to match in the log body (e.g. an IP address, MAC address," +
      " username, or error text). For topic-scoped reads use `get_logs_by_topic`; for" +
      " severity-scoped reads use `get_logs_by_severity`; for security-keyword presets use" +
      " `get_security_logs`. Returns matching log lines; `limit` caps to the N most recent" +
      " matches; `time_filter` is a RouterOS duration string (e.g. `1h`).",
    inputSchema: {
      search_term: z.string(),
      time_filter: TIME_FILTER.optional(),
      case_sensitive: z.boolean().default(false),
      limit: z.number().int().min(1).optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Searching logs for: term=${a.search_term}`);

      // MikroTik uses ~ for partial match (case-insensitive by default); the
      // case_sensitive flag does not change the filter we build here.
      const message_filter = a.search_term;

      return runGetLogs({ message_filter, time_filter: a.time_filter, limit: a.limit }, ctx);
    },
  }),

  defineTool({
    name: "get_system_events",
    title: "Fetch System Event Log Entries",
    annotations: READ,
    description:
      'Fetch RouterOS log entries (`/log print where topics~"system"`) for system-level events,' +
      " optionally narrowed by `event_type` (login, logout, reboot, config-change, backup," +
      " restore, upgrade) which maps to a `message~` keyword filter. Use for auditing" +
      " administrative actions such as logins and configuration changes." +
      " For security events spanning multiple topics (firewall, error, warning) use" +
      " `get_security_logs`; for arbitrary message keyword searches use `search_logs`;" +
      " for full filter control use `get_logs`. Returns matching system-topic log lines;" +
      " `limit` caps to the N most recent lines; `time_filter` is a RouterOS duration" +
      " string (e.g. `1h`).",
    inputSchema: {
      event_type: z.string().optional(),
      time_filter: TIME_FILTER.optional(),
      limit: z.number().int().min(1).optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Getting system events: type=${a.event_type}`);

      // Build filter based on event type
      const topics = "system";
      let message_filter: string | undefined;

      if (a.event_type) {
        const eventPatterns: Record<string, string> = {
          login: "logged in",
          logout: "logged out",
          reboot: "reboot",
          "config-change": "config changed",
          backup: "backup",
          restore: "restore",
          upgrade: "upgrade",
        };

        const key = a.event_type.toLowerCase();
        message_filter = key in eventPatterns ? eventPatterns[key] : a.event_type;
      }

      return runGetLogs(
        { topics, message_filter, time_filter: a.time_filter, limit: a.limit },
        ctx,
      );
    },
  }),

  defineTool({
    name: "get_security_logs",
    title: "Fetch Security-Related Log Entries",
    annotations: READ,
    description:
      'Fetch RouterOS log entries (`/log print where (topics~"system" or topics~"firewall"' +
      ' or topics~"warning" or topics~"error") and message~"(login|logout|failed|denied' +
      '|blocked|attack|invalid|unauthorized)"`) — a preset multi-topic security keyword search.' +
      " Use to investigate login failures, blocked connections, and potential attacks without" +
      " manually specifying individual filters. For single-topic reads use `get_logs_by_topic`;" +
      " for system admin events only use `get_system_events`; for arbitrary keyword searches use" +
      " `search_logs`; for full filter control use `get_logs`. Returns matching entries;" +
      " `limit` caps to the N most recent lines; `time_filter` is a RouterOS duration string" +
      " (e.g. `1h`).",
    inputSchema: {
      time_filter: TIME_FILTER.optional(),
      limit: z.number().int().min(1).optional(),
    },
    async handler(a, ctx) {
      ctx.info("Getting security logs");

      // Security-related topics and keywords. RouterOS `where` clauses require
      // double-quoted strings (single quotes are a syntax error), and matching
      // several topics needs an OR of separate `topics~"…"` terms rather than a
      // single comma-joined regex.
      const securityTopics = ["system", "firewall", "warning", "error"];
      const securityKeywords = "(login|logout|failed|denied|blocked|attack|invalid|unauthorized)";

      let cmd = `/log print where ${orMatch("topics", securityTopics)} and message~${quoted(securityKeywords)}`;

      if (a.time_filter) cmd += ` and ${logSince(a.time_filter)}`;

      const result = await executeMikrotikCommand(cmd, ctx);
      if (isEmpty(result)) return "No security-related log entries found.";
      const limited = a.limit ? tailLines(result, a.limit) : result;
      return `SECURITY LOG ENTRIES:\n\n${limited}`;
    },
  }),

  defineTool({
    name: "write_log_message",
    title: "Write a RouterOS log message",
    annotations: WRITE,
    description:
      "Submit a single message through /log info, warning, error or debug with the script topic. Logging rules determine storage and forwarding. Do not include secrets. Each call writes a new event.",
    inputSchema: {
      level: z.enum(logLevels),
      message: z
        .string()
        .min(1)
        .max(1024)
        .refine(
          (value) => value.trim() !== "" && !/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value),
          "Provide a single nonempty line of text.",
        ),
    },
    async handler({ level, message }, ctx) {
      const cmd = new Cmd(`/log ${z.enum(logLevels).parse(level)}`).set("message", message);
      const reply = await executeMikrotikCommand(cmd.build(), ctx).catch(() => undefined);
      return reply?.trim() === ""
        ? `RouterOS accepted the script,${level} message. Logging rules determine retention.`
        : "Error: Log write unconfirmed. Check the log before retrying.";
    },
  }),

  defineTool({
    name: "clear_logs",
    title: "Check Router Log Clearing Limitation",
    annotations: DESTRUCTIVE,
    description:
      "Compatibility endpoint. Reports the current log count and returns an error because clearing the entire log buffer is unsupported. Does not delete entries. Use export_logs to preserve logs or get_logs to read them.",
    async handler(_a, ctx) {
      const count = (await executeMikrotikCommand("/log print count-only", ctx)).trim();
      if (!/^\d+$/.test(count)) return "Error: Cannot verify log count. No logs were cleared.";
      return `Error: Clearing the entire log buffer is unsupported. No logs were cleared. Current entries: ${count}.`;
    },
  }),

  defineTool({
    name: "get_log_statistics",
    title: "Get Log Entry Statistics",
    annotations: READ,
    description:
      "Summarize RouterOS log volume by running `/log print count-only` — reports total entry" +
      " count, per-topic counts for info/warning/error/system/dhcp/firewall/interface, entries" +
      " in the last hour, and entries in the last 24 hours. Use to get a quick activity overview" +
      " without retrieving all log lines. For reading actual log content use `get_logs`;" +
      " for exporting entries to a device file use `export_logs`." +
      " Returns a formatted statistics block with totals per topic and recency counts.",
    async handler(_a, ctx) {
      ctx.info("Getting log statistics");

      // Get total count
      const totalCount = await executeMikrotikCommand("/log print count-only", ctx);

      const stats = [`Total log entries: ${totalCount.trim()}`];

      // Get counts by common topics
      const topics = ["info", "warning", "error", "system", "dhcp", "firewall", "interface"];
      for (const topic of topics) {
        const count = await executeMikrotikCommand(
          `/log print count-only where topics~${quoted(topic)}`,
          ctx,
        );
        const c = count.trim();
        if (/^\d+$/.test(c) && Number.parseInt(c, 10) > 0) {
          stats.push(`${topic.charAt(0).toUpperCase()}${topic.slice(1)}: ${c}`);
        }
      }

      // Get recent entries count (last hour)
      const recentCount = await executeMikrotikCommand(
        `/log print count-only where ${logSince("1h")}`,
        ctx,
      );
      stats.push(`\nEntries in last hour: ${recentCount.trim()}`);

      // Get today's entries
      const todayCount = await executeMikrotikCommand(
        `/log print count-only where ${logSince("1d")}`,
        ctx,
      );
      stats.push(`Entries in last 24 hours: ${todayCount.trim()}`);

      return `LOG STATISTICS:\n\n${stats.join("\n")}`;
    },
  }),

  defineTool({
    name: "export_logs",
    title: "Export Log Entries to a Device File",
    annotations: WRITE,
    description:
      "Export RouterOS log entries to a file on the device filesystem (`/log print file=<name>`)" +
      " with optional topic and time filters. Use when you need a persistent log file on the" +
      " router for later retrieval (e.g. via FTP or SCP). For reading log entries directly" +
      " to the MCP client use `get_logs`; for a quick count summary use `get_log_statistics`." +
      " `filename` defaults to `logs_export_<unix-timestamp>`; `time_filter` is a RouterOS" +
      " duration string (e.g. `1h`); `topics` accepts a single RouterOS topic name." +
      " Plain text uses .txt and supports append and with_extra_info. CSV requires RouterOS 7 with :serialize and writes time, topics and message to a new .csv file. Formula-like messages receive a leading apostrophe.",
    inputSchema: {
      filename: z.string().optional(),
      topics: z.string().optional(),
      time_filter: TIME_FILTER.optional(),
      format: z.enum(["plain", "csv"]).default("plain"),
      buffer: bufferInput.buffer,
      append: z.boolean().optional().describe("Append plain text to an explicitly named file."),
      with_extra_info: z
        .boolean()
        .optional()
        .describe("Include RouterOS extra fields in plain text."),
    },
    async handler(a, ctx) {
      const filename = a.filename || `logs_export_${Math.floor(Date.now() / 1000)}`;

      ctx.info(`Exporting logs to file: ${filename}`);

      if (a.append && !a.filename) return "Error: Specify a filename to append logs.";
      if (a.format === "csv" && (a.append || a.with_extra_info))
        return "Error: append and with_extra_info require plain output.";
      const filters: string[] = [];
      if (a.buffer) filters.push(`buffer=${quoted(a.buffer)}`);
      if (a.topics) filters.push(`topics~${quoted(a.topics)}`);
      if (a.time_filter) filters.push(logSince(a.time_filter));
      const where = filters.length ? `where ${filters.join(" and ")}` : "";
      if (a.format === "csv") return exportCsv(filename, where, ctx);
      const cmd = new Cmd("/log print")
        .set("file", filename)
        .raw(a.append ? "append" : undefined)
        .raw(a.with_extra_info ? "with-extra-info" : undefined)
        .raw(where || undefined);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      const file = filename.endsWith(".txt") ? filename : `${filename}.txt`;
      return result.trim() === ""
        ? `Logs exported to file: ${file}`
        : "Error: Log export unconfirmed. Check file storage and permissions.";
    },
  }),

  defineTool({
    name: "monitor_logs",
    title: "Fetch Log Entries Within a Recent Time Window",
    annotations: READ,
    description:
      "Fetch RouterOS log entries (`/log print where <entry is newer than duration>`)" +
      " recorded within the last N seconds (1–60, capped at 60) — a snapshot of recent activity" +
      " rather than a true streaming tail (non-interactive SSH exec cannot block on `follow`)." +
      " Use to observe what was logged during a short recent window without a full `get_logs`" +
      " query. For persistent reads with broader filter options use `get_logs`; for full-text" +
      " message search use `search_logs`. Optional `topics` and `buffer` filters narrow results." +
      " Returns up to 100 of the most recent matching log lines.",
    inputSchema: {
      topics: z.string().optional(),
      ...bufferInput,
      duration: z.number().int().min(1).default(10),
    },
    async handler(a, ctx) {
      ctx.info(`Monitoring logs for ${a.duration} seconds`);

      // Limit duration for safety
      let duration = a.duration;
      if (duration > 60) duration = 60;

      // A non-interactive SSH session can't truly stream, so instead of the
      // blocking `follow-only` we read the entries logged within the last
      // `duration` seconds. RouterOS `print` has no `limit=`, so the output is
      // capped client-side via tailLines().
      const filters: string[] = [];
      if (a.topics) filters.push(`topics~${quoted(a.topics)}`);
      if (a.buffer && a.action && a.buffer !== a.action) return "Error: Choose one log buffer.";
      const buffer = a.buffer ?? a.action;
      if (buffer) filters.push(`buffer=${quoted(buffer)}`);
      filters.push(logSince(`${duration}s`));

      const cmd = `/log print where ${filters.join(" and ")}`;
      const result = await executeMikrotikCommand(cmd, ctx);
      if (isEmpty(result)) {
        return `LOG MONITOR (last ${duration} seconds):\n\nNo log entries in this window.`;
      }

      return `LOG MONITOR (last ${duration} seconds):\n\n${tailLines(result, 100)}`;
    },
  }),
];
