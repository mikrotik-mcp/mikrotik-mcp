/** System logging rules and actions — `/system logging`. */
import { addSelectors } from "./_create-rule";
import { ruleResolver } from "./_resolve-rule-id";
import { eventScriptError } from "./_checked-write";
import {
  confirmScripts,
  eventScriptName,
  logCount,
  logPort,
  logProtocol,
  logTarget,
  logFormat,
  syslogTime,
  syslogFacility,
  syslogSeverity,
} from "../core/schema";
import {
  isRouterOS725OrLater,
  legacyPrint,
  isRouterOS6,
  loggingVersionError,
} from "../core/routeros-v6";
import { DANGEROUS, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolModule } from "../core/registry";
import { whereClause, looksLikeError, isEmpty, Cmd, quoted } from "../core/routeros";

const ruleFilter = {
  regex: z
    .string()
    .optional()
    .describe("Message pattern. Use regex_negated=true to exclude matches."),
  regex_negated: z
    .boolean()
    .optional()
    .describe(
      "Invert the regex match on RouterOS 7.26+. Supply regex without the negation operator.",
    ),
};
function setLogRegex(cmd: Cmd, a: { regex?: string; regex_negated?: boolean }) {
  if (a.regex_negated !== undefined) {
    if (!a.regex) return "Error: Supply a nonempty regex with regex_negated.";
    cmd.raw((a.regex_negated ? "regex=!" : "regex=") + quoted(a.regex));
  } else if (a.regex !== undefined) cmd.set("regex", a.regex);
}

export const systemLoggingTools: ToolModule = [
  defineTool({
    name: "add_logging_rule",
    title: "Add System Logging Rule",
    annotations: WRITE,
    description:
      "Creates a system logging rule (`/system logging add`) that routes log messages matching specified topics to a named logging action — defines WHICH topics go WHERE." +
      ' The `topics` field accepts comma-separated RouterOS topic strings (e.g. `"info"`, `"firewall,!debug"`).' +
      " The referenced action must already exist; to define a physical log destination (memory, disk, remote syslog, email, echo or script) use `add_logging_action`." +
      " To inspect existing rules use `list_logging_rules`." +
      " Returns the created rule's detail by stable ID. A rule with empty topics matches all messages including debug.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      ...ruleFilter,
      comment: z.string().optional(),

      topics: z
        .string()
        .describe(
          'Comma-separated required topics, e.g. "info,!debug". The empty string matches every topic including debug.',
        ),
      action: z.string().optional().describe("Logging action name (default 'memory')"),
      prefix: z.string().optional().describe("Text prepended to each matching log message"),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(
        `Adding logging rule: topics=${a.topics}, action=${a.action ?? (a.copy_from ? "inherited" : "memory")}`,
      );
      const cmd = new Cmd("/system logging add")
        .set("topics", a.topics)
        .opt("action", a.action)
        .opt("comment", a.comment)
        .opt("prefix", a.prefix)
        .bool("disabled", a.disabled)
        .opt("copy-from", a.copy_from);
      const invalid = setLogRegex(cmd, a) ?? (await loggingVersionError(ctx, a));
      if (invalid) return invalid;
      if (a.copy_from && !(await ruleResolver("/system logging")(a.copy_from, ctx)))
        return "Error: Logging rule source missing. Refresh the table.";
      const id = (
        await executeMikrotikCommand(new Cmd(":put").raw(`[${cmd.build()}]`).build(), ctx).catch(
          () => "",
        )
      ).trim();
      if (looksLikeError(id)) return "Error: RouterOS rejected the logging rule.";
      const unconfirmed =
        "Error: Logging rule creation unconfirmed. Verify with list_logging_rules before retrying.";
      if (!/^\*[0-9a-fA-F]+$/.test(id)) return unconfirmed;
      const read = new Cmd("/system logging print detail show-ids where").set(".id", id).build();
      const details = await executeMikrotikCommand(
        (await isRouterOS6(ctx)) ? legacyPrint(read) : read,
        ctx,
      ).catch(() => "");
      return isEmpty(details) || looksLikeError(details)
        ? unconfirmed
        : `Logging rule added successfully: ${id}\n\n${details}`;
    },
  }),

  defineTool({
    name: "list_logging_rules",
    title: "List System Logging Rules",
    annotations: READ,
    description:
      "Lists system logging rules with stable .id values (`/system logging print as-value`), optionally filtered by partial topics match or exact action name." +
      " Returns the topic-to-action routing table — each rule shows which log topics are forwarded to which named action." +
      " To see what each action does (its physical destination) use `list_logging_actions`." +
      " Returns matching rules or a 'no rules found' message.",
    inputSchema: {
      topics_filter: z.string().optional().describe("Partial topics match"),
      action_filter: z.string().optional().describe("Exact action name"),
    },
    async handler(a, ctx) {
      ctx.info("Listing logging rules");
      const filters: string[] = [];
      if (a.topics_filter) filters.push(`topics~${quoted(a.topics_filter)}`);
      if (a.action_filter) filters.push(`action=${quoted(a.action_filter)}`);

      const result = await executeMikrotikCommand(
        `:foreach r in=[/system logging print as-value${whereClause(filters)}] do={:put (".id=" . ($r->".id") . " topics=" . ($r->"topics") . " action=" . ($r->"action") . " prefix=" . ($r->"prefix") . " regex=" . ($r->"regex") . " disabled=" . ($r->"disabled") . " comment=" . ($r->"comment"))}`,
        ctx,
      );
      return isEmpty(result)
        ? "No logging rules found matching the criteria."
        : `LOGGING RULES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "remove_logging_rule",
    title: "Remove System Logging Rule",
    annotations: DESTRUCTIVE,
    description:
      "Permanently removes a system logging rule (`/system logging remove`) by its `.id` — stops the matched topics from being routed to that action." +
      " Confirms the rule exists before deleting." +
      " `rule_id` is the `.id` value returned by `list_logging_rules` (e.g. `'*1'`)." +
      " To remove a logging action (physical destination) instead use `remove_logging_action`.",
    inputSchema: {
      expected_action: z
        .string()
        .min(1)
        .optional()
        .describe("Require the rule to still route to this exact action"),
      rule_id: z
        .string()
        .regex(/^\*[0-9A-Fa-f]+$/)
        .describe("Internal .id of the logging rule, e.g. '*1'"),
    },
    async handler(a, ctx) {
      ctx.info(`Removing logging rule: rule_id=${a.rule_id}`);
      const match = new Cmd("where").set(".id", a.rule_id);
      if (a.expected_action) match.raw("and").set("action", a.expected_action);
      const check = new Cmd("/system logging print count-only").raw(match.build()).build();
      const count = (await executeMikrotikCommand(check, ctx)).trim();
      if (count === "0") return "Error: Logging rule not found or action changed.";
      if (count !== "1") return "Error: Could not verify the selected rule.";
      const result = await executeMikrotikCommand(
        new Cmd("/system logging remove").raw(`[find ${match.build()}]`).build(),
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove logging rule: ${result}`;
      return `Logging rule '${a.rule_id}' removed successfully.`;
    },
  }),

  defineTool({
    name: "add_logging_action",
    title: "Add System Logging Action",
    annotations: WRITE,
    description:
      "Creates a system logging action (`/system logging action add`) defining a physical log destination — the named target referenced by logging rules." +
      " `target` selects the destination type: `memory` (in-RAM buffer), `disk` (file), `echo` (terminal), `remote` (remote log server), cmr, email or script. For script, supply a reviewed saved script name and confirm_scripts=true. It runs on matching messages when a rule references this action." +
      " Target-specific parameters: `remote`/`remote_port`/`bsd_syslog`/`syslog_facility`/`syslog_severity` for remote syslog;" +
      " `disk_file_name`/`disk_lines_per_file` for disk; `memory_lines` for memory; `email_to` for email." +
      " Once created, reference this action by name in `add_logging_rule`." +
      " To list existing actions use `list_logging_actions`." +
      " Returns the created action's detail.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      comment: z.string().optional(),

      remote_protocol: logProtocol.optional(),
      remote_log_format: logFormat.optional(),
      check_certificate: z.boolean().optional(),
      vrf: z.string().trim().min(1).optional(),
      email_cc: z.string().trim().min(1).optional(),
      email_start_tls: z.boolean().optional(),
      add_topics_string: z.boolean().optional(),
      cef_event_delimiter: z.string().min(1).optional(),

      name: z.string().describe("Name for the new logging action"),
      target: logTarget.describe("Where log messages are written"),
      script: eventScriptName.optional(),
      confirm_scripts: confirmScripts,
      remote: z.string().optional().describe("Remote syslog server address (target=remote)"),
      remote_port: logPort
        .optional()
        .describe("Remote log server port. Zero clears the explicit port."),
      src_address: z
        .string()
        .optional()
        .describe("Source address used when sending to remote syslog (target=remote)"),
      bsd_syslog: z.boolean().optional().describe("Use BSD-style syslog format"),
      syslog_facility: syslogFacility.optional(),
      syslog_severity: syslogSeverity.optional(),
      syslog_time_format: z
        .enum(["bsd", ...syslogTime.options])
        .optional()
        .describe("Syslog timestamp format, bsd-syslog or iso8601. Accepts bsd as an alias."),
      disk_file_name: z.string().optional().describe("File name for target=disk"),
      disk_lines_per_file: logCount.optional(),
      disk_file_count: logCount
        .optional()
        .describe("Number of files used to store log (target=disk)"),
      disk_stop_on_full: z
        .boolean()
        .optional()
        .describe("Stop saving once disk-lines-per-file is reached (target=disk)"),
      memory_lines: logCount.optional().describe("Lines kept for target=memory"),
      memory_stop_on_full: z
        .boolean()
        .optional()
        .describe("Stop saving once memory-lines is reached (target=memory)"),
      remember: z
        .boolean()
        .optional()
        .describe("Keep messages not yet displayed in console (target=memory)"),
      email_to: z.string().optional().describe("Recipient address for target=email"),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      if ((a.target === "script") !== (a.script !== undefined))
        return "Error: Supply script exactly when target=script.";
      const error =
        (await loggingVersionError(ctx, a)) ??
        (await eventScriptError(ctx, [a.script], a.confirm_scripts));
      if (error) return error;
      if (a.bsd_syslog !== undefined && a.remote_log_format !== undefined)
        return "Error: Choose one syslog format input.";
      const modern =
        (a.disabled || a.bsd_syslog !== undefined) && (await isRouterOS725OrLater(ctx));
      if (modern && a.disabled) return "Error: Disable the logging rule, not its action.";
      if (a.copy_from && !(await ruleResolver("/system logging action")(a.copy_from, ctx)))
        return "Error: Logging action source missing. Refresh the table.";
      ctx.info(`Adding logging action: name=${a.name}, target=${a.target}`);
      const cmd = new Cmd("/system logging action add")
        .set("name", a.name)
        .set("target", a.target)
        .opt("copy-from", a.copy_from)
        .opt("script", a.script)
        .opt("remote-protocol", a.remote_protocol)
        .opt(
          "remote-log-format",
          modern ? (a.bsd_syslog ? "syslog" : "default") : a.remote_log_format,
        )
        .bool("check-certificate", a.check_certificate)
        .opt("vrf", a.vrf)
        .opt("email-cc", a.email_cc)
        .bool("email-start-tls", a.email_start_tls)
        .bool("add-topics-string", a.add_topics_string)
        .opt("cef-event-delimiter", a.cef_event_delimiter)
        .opt("remote", a.remote)
        .opt("remote-port", a.remote_port)
        .opt("src-address", a.src_address)
        .bool("bsd-syslog", modern ? undefined : a.bsd_syslog)
        .opt("syslog-facility", a.syslog_facility)
        .opt("syslog-severity", a.syslog_severity)
        .opt(
          "syslog-time-format",
          a.syslog_time_format === "bsd" ? "bsd-syslog" : a.syslog_time_format,
        )
        .opt("disk-file-name", a.disk_file_name)
        .opt("disk-lines-per-file", a.disk_lines_per_file)
        .opt("disk-file-count", a.disk_file_count)
        .bool("disk-stop-on-full", a.disk_stop_on_full)
        .opt("memory-lines", a.memory_lines)
        .bool("memory-stop-on-full", a.memory_stop_on_full)
        .bool("remember", a.remember)
        .opt("comment", a.comment)
        .opt("email-to", a.email_to)
        .flag("disabled", a.disabled)
        .build();

      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to add logging action: ${result}`;
      if (a.script) {
        const check = new Cmd("/system logging action print count-only where")
          .set("name", a.name)
          .raw("and target=script and")
          .set("script", a.script);
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
          return "Error: Script action unconfirmed. Verify the saved action before retrying.";
      }

      const details = await executeMikrotikCommand(
        `/system logging action print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return details.trim()
        ? `Logging action added successfully:\n\n${details}`
        : "Logging action add completed but unable to verify.";
    },
  }),

  defineTool({
    name: "list_logging_actions",
    title: "List System Logging Actions",
    annotations: READ,
    description:
      "Lists system logging actions (`/system logging action print`), with stable .id values. Use name for exact lookup or name_filter for a partial match." +
      " Returns the named destinations available for use in logging rules — each entry shows target type (memory, disk, echo, remote, email) and its configuration." +
      " To see the topic-routing rules that reference these actions use `list_logging_rules`." +
      " Returns matching actions or a 'no actions found' message.",
    inputSchema: {
      name: z.string().min(1).optional().describe("Exact action name, e.g. memory"),
      name_filter: z.string().optional().describe("Partial name match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing logging actions");
      if (a.name && a.name_filter) return "Error: Choose name or name_filter.";
      const query = new Cmd("/system logging action print as-value");
      if (a.name) query.raw("where").set("name", a.name);
      if (a.name_filter) query.raw(`where name~${quoted(a.name_filter)}`);
      const fields = [
        ".id",
        "name",
        "target",
        "memory-lines",
        "memory-stop-on-full",
        "disk-file-name",
        "disk-file-count",
        "disk-lines-per-file",
        "disk-stop-on-full",
        "remote",
        "remote-port",
        "src-address",
        "bsd-syslog",
        "syslog-facility",
        "syslog-severity",
        "syslog-time-format",
        "email-to",
        "remote-protocol",
        "remote-log-format",
        "vrf",
      ];
      const row = fields.map((key) => `"${key}=" . ($r->"${key}")`).join(' . " " . ');
      const result = await executeMikrotikCommand(
        `:foreach r in=[${query.build()}] do={:put (${row})}`,
        ctx,
      );
      if (looksLikeError(result)) return "Error: Cannot list logging actions.";
      return isEmpty(result)
        ? "No logging actions found matching the criteria."
        : `LOGGING ACTIONS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "set_logging_memory_lines",
    title: "Change memory log retention",
    annotations: DANGEROUS,
    description:
      "Set memory-lines for one confirmed memory action from list_logging_actions. Reducing retention can discard old log entries. Verifies the name, stable ID, target and resulting capacity.",
    inputSchema: {
      id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
      name: z.string().min(1),
      memory_lines: z.number().int().min(1).max(65535),
      confirm: z.boolean(),
    },
    async handler(a, ctx) {
      if (!a.confirm) return "Error: Explicit confirmation required.";
      const match = new Cmd("where target=memory and")
        .set(".id", a.id)
        .raw("and")
        .set("name", a.name);
      const check = new Cmd("/system logging action print count-only").raw(match.build());
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return "Error: Memory action missing or changed.";
      const edit = new Cmd("/system logging action set")
        .raw(`[find ${match.build()}]`)
        .set("memory-lines", a.memory_lines);
      if (looksLikeError(await executeMikrotikCommand(edit.build(), ctx)))
        return "Error: RouterOS rejected the retention change.";
      const read = new Cmd(
        `:foreach r in=[/system logging action print as-value ${match.build()}] do={:put ($r->"memory-lines")}`,
      );
      const lines = (await executeMikrotikCommand(read.build(), ctx)).trim();
      if (lines !== String(a.memory_lines))
        return "Error: Retention change unconfirmed. Refresh list_logging_actions.";
      return `.id=${a.id} name=${a.name} target=memory memory-lines=${lines}`;
    },
  }),
  defineTool({
    name: "remove_logging_action",
    title: "Remove System Logging Action",
    annotations: DESTRUCTIVE,
    description:
      "Permanently removes a system logging action (`/system logging action remove`) by its name — deletes the physical log destination definition." +
      " Confirms the action exists before deleting." +
      " `name` is the action name from `list_logging_actions`." +
      " Warning: removing an action still referenced by active logging rules leaves those rules with an invalid target — remove or update dependent rules first using `remove_logging_rule`." +
      " To remove a logging rule (topic filter) instead use `remove_logging_rule`.",
    inputSchema: {
      name: z.string().describe("Name of the logging action to remove"),
    },
    async handler(a, ctx) {
      ctx.info(`Removing logging action: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/system logging action print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `Logging action '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `/system logging action remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove logging action: ${result}`;
      return `Logging action '${a.name}' removed successfully.`;
    },
  }),
  defineTool({
    name: "update_logging_rule",

    title: "Edit a logging rule",
    annotations: DANGEROUS,
    description:
      "Edit topics, action, prefix or regex on a single existing logging rule. Check that the selected logging action exists first. Confirm a fresh stable .id. Only supplied properties change. Clear the comment with unset.",
    inputSchema: {
      id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
      confirm: z.boolean(),
      unset: z.array(z.literal("comment")).max(1).optional(),
      topics: z
        .string()
        .optional()
        .describe(
          "Empty string matches all topics including debug. Omit to keep the current topics.",
        ),
      action: z.string().min(1).optional(),
      prefix: z.string().optional(),
      ...ruleFilter,
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (!a.confirm) return "Error: Explicit confirmation required.";
      if (a.unset?.length && a.comment !== undefined)
        return "Error: Cannot set and clear the comment together.";

      const cmd = new Cmd("/system logging set").set("numbers", a.id);
      const before = cmd.build();
      if (a.topics !== undefined) cmd.set("topics", a.topics);
      if (a.action !== undefined) cmd.set("action", a.action);
      if (a.prefix !== undefined) cmd.set("prefix", a.prefix);
      const invalid = setLogRegex(cmd, a) ?? (await loggingVersionError(ctx, a));
      if (invalid) return invalid;
      if (a.comment !== undefined) cmd.set("comment", a.comment);
      if (a.disabled !== undefined) cmd.bool("disabled", a.disabled);
      cmd.unset(a.unset);
      if (cmd.build() === before) return "Error: No changes requested.";
      const check = new Cmd("/system logging print count-only where").set(".id", a.id).build();
      if ((await executeMikrotikCommand(check, ctx)).trim() !== "1")
        return "Error: Row missing or inaccessible.";
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return "Error: RouterOS rejected the edit.";
      if ((await executeMikrotikCommand(check, ctx)).trim() !== "1")
        return "Error: Edit unconfirmed. Refresh the table before retrying.";
      return "Edit accepted. Read the row again to confirm effective values.";
    },
  }),
  defineTool({
    name: "reset_diagnostic_log_fixture",

    title: "Reset a synthetic log fixture",
    annotations: DANGEROUS,
    description:
      "Clear only a dedicated synthetic memory action marked MCP test fixture. For mcp-fixture require no attached rules. For RouterOS requiring alphanumeric names, mcpfixture must be full, stop on full and have exactly one rule restricted to the test message. Verify the count before clearing.",
    inputSchema: {
      expected_lines: z.number().int().min(1).max(100),
      confirm_fixture: z.enum(["mcp-fixture", "mcpfixture"]),
    },
    async handler(a, ctx) {
      const target = a.confirm_fixture;
      const frozen = target === "mcpfixture";
      const count = new Cmd("/log print count-only where").set("buffer", target).build();
      const action = new Cmd("/system logging action print count-only where")
        .set("name", target)
        .raw("and target=memory and default=no and")
        .set("comment", "MCP test fixture");
      // Detaching the final rule on CHR discards its buffer. Only accept a
      // full, frozen buffer with a literal test filter in this mode.
      if (frozen)
        action.raw("and memory-stop-on-full=yes and").set("memory-lines", a.expected_lines);
      const rules = new Cmd("/system logging print count-only where").set("action", target).build();
      const checks: [string, string][] = [
        [action.build(), "1"],
        [rules, frozen ? "1" : "0"],
        [count, String(a.expected_lines)],
        [
          new Cmd(count).raw("and").set("message", "MCP diagnostic test").build(),
          String(a.expected_lines),
        ],
      ];
      if (frozen)
        checks.push([
          new Cmd(rules)
            .raw("and disabled=no and")
            .set("regex", "^MCP diagnostic test$")
            .raw("and")
            .set("prefix", "")
            .build(),
          "1",
        ]);
      for (const [query, expected] of checks)
        if ((await executeMikrotikCommand(query, ctx)).trim() !== expected)
          return "Error: Expected a protected fixture with only the confirmed synthetic messages.";
      const raw = await executeMikrotikCommand(
        new Cmd("/system logging action clear").set("action", target).build(),
        ctx,
      );
      if (looksLikeError(raw) || (await executeMikrotikCommand(count, ctx)).trim() !== "0")
        return "Error: Could not verify the diagnostic fixture reset.";
      return "Verified the synthetic logging fixture is empty.";
    },
  }),
];
