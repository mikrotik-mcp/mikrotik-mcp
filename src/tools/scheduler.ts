/** Scheduler & scripts — `/system scheduler` and `/system script`. */
import { tableSummaryFields } from "../core/routeros-menus";
import { isRouterOS6, legacyPrint } from "../core/routeros-v6";
import { redactSecrets } from "../utils/redact-secrets";
import { jobScriptCondition, rowId } from "./_row-operation";
import { readScriptField } from "./_script-source";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolContext } from "../core/context";
import type { ToolModule } from "../core/registry";
import { looksLikeError, isEmpty, Cmd, quoted } from "../core/routeros";
import { routerOSDurationNanos } from "../core/routeros-time";
import { copyEventRow, eventCopySource, eventScriptsMatch } from "./_checked-write";
import { addVerifiedRow } from "./_create-rule";
import { confirmScripts, unsetProperties } from "../core/schema";

const scriptOwner = z
  .string()
  .regex(/^\P{Cc}*$/u)
  .optional()
  .describe(
    "Stored owner label. It does not authenticate a user or grant permissions. Empty clears the label.",
  );

async function scriptMatches(
  ctx: ToolContext,
  id: string,
  input: {
    name: string;
    owner?: string;
    policy?: string;
    comment?: string;
    source?: string;
    dont_require_permissions?: boolean;
    copy_from?: string;
  },
) {
  const match = new Cmd("/system script print count-only where")
    .set(".id", id)
    .raw("and")
    .set("name", input.name);
  if (input.owner !== undefined) match.raw("and").set("owner", input.owner);
  if (input.comment === "") match.raw("and !comment");
  else if (input.comment !== undefined) match.raw("and").set("comment", input.comment);
  if (input.policy !== undefined) match.raw("and").set("policy", input.policy);
  if (input.dont_require_permissions !== undefined)
    match.raw("and").bool("dont-require-permissions", input.dont_require_permissions);
  if ((await executeMikrotikCommand(match.build(), ctx)).trim() !== "1") return false;
  if (
    input.source !== undefined &&
    !(await eventScriptsMatch(ctx, "/system script", id, { source: input.source }))
  )
    return false;
  if (!input.copy_from) return true;
  const inherited = [];
  if (input.source === undefined) inherited.push("source");
  if (input.owner === undefined) inherited.push("owner");
  if (!inherited.length) return true;
  const checks = inherited.map(
    (key) => `([/system script get $src ${key}]=[/system script get $dst ${key}])`,
  );
  const source = new Cmd("/system script find where").set(".id", input.copy_from);
  const target = new Cmd("/system script find where").set(".id", id);
  const cmd = new Cmd(`:local src [${source.build()}]; :local dst [${target.build()}];`).raw(
    `:if ([:len $src]=1 && [:len $dst]=1) do={ :put (${checks.join(" && ")}) }`,
  );
  return (await executeMikrotikCommand(cmd.build(), ctx)).trim() === "true";
}

const second = 1_000_000_000n;
const day = 86400n * second;
const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
/** Reject dates RouterOS would roll forward into another maintenance window. */
export function schedulerDate(value: string) {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  const old = /^([a-z]{3})\/(\d{1,2})\/(\d{4})$/i.exec(value);
  if (!iso && !old) return;
  const year = iso ? iso[1] : old![3];
  const month = iso ? iso[2] : String(months.indexOf(old![1].toLowerCase()) + 1);
  const date = iso ? iso[3] : old![2];
  const normalized = `${year}-${month.padStart(2, "0")}-${date.padStart(2, "0")}`;
  return normalized >= "1970-01-01" &&
    normalized <= "2106-02-07" &&
    z.iso.date().safeParse(normalized).success
    ? normalized
    : undefined;
}
const scheduleFields = {
  days: z
    .string()
    .regex(
      /^(?:never|always|(?:sun|mon|tue|wed|thu|fri|sat)(?:,(?:sun|mon|tue|wed|thu|fri|sat))*)$/,
    )
    .describe(
      "Weekdays such as mon,wed,fri, or always or never. Use intervals shorter than 1d when days is set. Omit for continuous scheduling.",
    )
    .optional(),
  interval: z
    .string()
    .trim()
    .max(128)
    .refine((value) => {
      const time = routerOSDurationNanos(value);
      return time !== null && time <= 4294967295n * second && time % second === 0n;
    }, "Use 0..4294967295 whole seconds.")
    .optional()
    .describe(
      "Repeat interval in whole seconds, e.g. 5m. Zero runs once, or once each selected day.",
    ),
  start_time: z
    .string()
    .trim()
    .max(128)
    .refine((value) => {
      if (value === "startup") return true;
      if (value.includes(":") && !/^\d{1,2}:[0-5]?\d(?::[0-5]?\d)?$/.test(value)) return false;
      const time = routerOSDurationNanos(value);
      return time !== null && time < day && time % second === 0n;
    }, "Use startup or a time within one day, e.g. 12:00:00.")
    .optional()
    .describe(
      "Local wall-clock time in whole seconds, or startup. A nonzero interval delays the first startup run.",
    ),
  start_date: z
    .string()
    .trim()
    .refine(schedulerDate, "Use a calendar date from 1970-01-01 through 2106-02-07.")
    .optional()
    .describe(
      "First run date as YYYY-MM-DD or mmm/DD/YYYY, e.g. 2028-02-29 or feb/29/2028. Omit for startup.",
    ),
};
const dayConstraint =
  "Weekday scheduling requires an interval below 1d. Use 0s for one run per selected day or unset days for continuous intervals.";
const dayConflict = `Error: ${dayConstraint}`;
function multiDay(interval?: string) {
  return interval !== undefined && routerOSDurationNanos(interval)! >= day;
}

const startupConflict =
  "Error: RouterOS ignores start_date at startup. Supply a wall-clock start_time or omit start_date.";
/** A reset must specify the wall clock or startup explicitly. RouterOS can retain a previous date. */
export const schedulerReset = z
  .object({
    days: scheduleFields.days,
    interval: scheduleFields.interval.unwrap(),
    "start-time": scheduleFields.start_time.unwrap(),
    "start-date": scheduleFields.start_date,
    policy: z
      .string()
      .regex(/^[a-z-]+(?:,[a-z-]+)*$/, "Use a nonempty comma-separated scheduler policy."),
  })
  .refine((a) => !a.days || !multiDay(a.interval), dayConstraint)
  .refine(
    (a) => (a["start-time"] === "startup" ? !a["start-date"] : !!a["start-date"]),
    "Specify start-date for wall-clock times only.",
  );

async function inheritedScheduleError(
  ctx: ToolContext,
  a: {
    name: string;
    copy_from?: string;
    days?: string;
    interval?: string;
    start_date?: string;
    start_time?: string;
    unset?: string[];
  },
) {
  const condition =
    a.days && a.interval === undefined
      ? "interval<1d"
      : multiDay(a.interval) && !a.unset?.length
        ? "!days"
        : a.copy_from && !a.days && !a.interval
          ? "(!days or interval<1d)"
          : undefined;
  const checks = [
    [condition, dayConflict],
    [a.start_date && !a.start_time ? "start-time!=startup" : undefined, startupConflict],
  ] as const;
  for (const [test, error] of checks) {
    if (!test) continue;
    const check = new Cmd("/system scheduler print count-only where")
      .set(a.copy_from ? ".id" : "name", a.copy_from ?? a.name)
      .raw("and")
      .raw(test);
    const compatible = (await executeMikrotikCommand(check.build(), ctx)).trim();
    if (compatible === "0") return error;
    if (compatible !== "1") return "Error: Could not verify the current scheduling constraints.";
  }
}

const environmentSecret =
  /password|passwd|passphrase|secret|paypal[-_]?signature|token|key|credential|cookie|authorization|(?:^|[^a-z])(?:cak|ckn|pin|pwd|pass)(?:[^a-z]|$)/i;
const scriptSelection = {
  exact_name: z.string().min(1).optional().describe("Exact name instead of name_filter."),
  count_only: z.boolean().optional().describe("Return just the number of matches."),
};

function scriptWhere(a: { exact_name?: string; name_filter?: string }) {
  return a.exact_name
    ? ` where name=${quoted(a.exact_name)}`
    : a.name_filter
      ? ` where name~${quoted(a.name_filter)}`
      : "";
}

async function scriptCount(menu: string, where: string, ctx: ToolContext) {
  const cmd = new Cmd(menu).raw("print count-only").raw(where.trim());
  const raw = (await executeMikrotikCommand(cmd.build(), ctx)).trim();
  return /^\d+$/.test(raw) ? raw : "Error: Script count unavailable.";
}

/** Project metadata on the router so listings never transfer stored commands. */
async function scriptMetadata(
  ctx: ToolContext,
  menu: "/system scheduler" | "/system script",
  where: string,
  fields: string,
  ids?: boolean,
) {
  const legacy = await isRouterOS6(ctx);
  const cmd = new Cmd(`${menu} print`);
  if (legacy) cmd.raw("as-value");
  else
    cmd
      .raw(menu === "/system scheduler" ? "detail" : undefined)
      .raw(ids ? "show-ids" : undefined)
      .set("proplist", fields);
  cmd.raw(where.trim());
  return executeMikrotikCommand(
    legacy ? legacyPrint(cmd.build(), ids ? `.id,${fields}` : fields) : cmd.build(),
    ctx,
  );
}

async function typedVariable(name: string, ctx: ToolContext) {
  if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(name) || environmentSecret.test(name))
    return "Error: Choose one approved, non-sensitive variable name.";
  if (await isRouterOS6(ctx)) return "Error: Typed reads require RouterOS 7 with :serialize.";
  // The environment menu stringifies arrays. Declaring a missing global would create it.
  const key = quoted(name);
  const find = new Cmd("/system script environment find where").raw(`name=${key}`).build();
  const cmd = new Cmd(`:if ([:len [${find}]]=1) do={ :global ${key};`)
    .raw(
      `:put [:serialize to=json options=json.no-string-conversion value={"type"=[:typeof $${key}];"value"=$${key};"timestamp_ns"=[:tostr [:tonsec [:timestamp]]]}]`,
    )
    .raw('} else={:put "missing"}');
  const unavailable = "Error: Typed variable unavailable or sensitive.";
  try {
    const raw = (await executeMikrotikCommand(cmd.build(), ctx)).trim();
    if (raw === "missing") return "No script environment variables found.";
    if (raw.length > 65536 || environmentSecret.test(raw) || redactSecrets(raw) !== raw)
      return unavailable;
    const result = z
      .strictObject({
        type: z.string(),
        value: z.json(),
        timestamp_ns: z.string().regex(/^\d+$/),
      })
      .parse(JSON.parse(raw));
    if (environmentSecret.test(JSON.stringify(result))) return unavailable;
    return raw;
  } catch {
    return unavailable;
  }
}

export const schedulerTools: ToolModule = [
  defineTool({
    name: "create_scheduler",
    title: "Create Scheduler Entry",
    annotations: WRITE,
    description:
      "Creates a scheduler entry (`/system scheduler add`) — time-driven automation that runs an inline script or calls a named script at a fixed interval or date/time. " +
      "Use this to trigger recurring or one-shot tasks without an interactive session. " +
      "For storing reusable scripts by name use add_script; to reference a stored script set on_event to its name. " +
      "interval accepts RouterOS duration strings like '00:05:00' (every 5 minutes); '0' runs once or once per selected day. " +
      "start_time accepts 'startup' or a wall-clock time like '12:00:00'; start_date accepts '2026-01-01' or 'jan/01/2026'. " +
      "For copies, use an empty on_event to clear the source script or confirm a reviewed saved script name. Copies default to policy=read and return the verified ID. To suspend without deleting use disable_scheduler; to re-activate use enable_scheduler.",
    inputSchema: {
      ...scheduleFields,

      copy_from: eventCopySource,
      confirm_scripts: confirmScripts,
      name: z.string().min(1).describe("Name for the scheduler entry"),
      on_event: z
        .string()
        .describe("Script source to run on event (may contain spaces/semicolons)"),
      policy: z
        .string()
        .optional()
        .describe("Permission policy list, e.g. 'read,write,test,policy'"),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      if (a.days && multiDay(a.interval)) return dayConflict;
      if (a.start_date && a.start_time === "startup") return startupConflict;
      ctx.info(`Creating scheduler: name=${a.name}`);
      const cmd = new Cmd("/system scheduler add").set("name", a.name);
      if (!a.copy_from) cmd.set("on-event", a.on_event);
      const policy = a.copy_from ? (a.policy ?? "read") : a.policy;
      cmd
        .opt("interval", a.interval)
        .opt("start-time", a.start_time)
        .opt("start-date", a.start_date)
        .opt("days", a.days)
        .opt("policy", policy)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled);
      if (a.copy_from) {
        if (!policy || !/^[a-z-]+(?:,[a-z-]+)*$/.test(policy))
          return "Error: Use a nonempty comma-separated scheduler policy.";
        if (!a.disabled) return "Error: Copy schedules with disabled=true.";
        const problem = await inheritedScheduleError(ctx, a);
        if (problem) return problem;
        return copyEventRow(ctx, "/system scheduler", cmd, a, {
          policy,
          days: a.days,
          interval: a.interval,
          "start-date": a.start_date,
          "start-time": a.start_time,
        });
      }
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to create scheduler: ${result}`;

      const details = await executeMikrotikCommand(
        `/system scheduler print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return details.trim()
        ? `Scheduler created successfully:\n\n${details}`
        : "Scheduler creation completed but unable to verify.";
    },
  }),

  defineTool({
    name: "list_schedulers",
    title: "List Scheduler Entries",
    annotations: READ,
    description:
      "Lists all scheduler entries (`/system scheduler print`) — every time-driven task configured on the device. " +
      "Filter by exact_name or partial name_filter. Returns metadata without source, or just a count with count_only. " +
      "To retrieve full detail for a single entry use get_scheduler. " +
      "To list stored scripts (not schedulers) use list_scripts.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
      ...scriptSelection,
      show_ids: z.boolean().optional().describe("Include stable IDs for reset, copy or disable."),
    },
    async handler(a, ctx) {
      ctx.info("Listing schedulers");
      if (a.exact_name && a.name_filter !== undefined)
        return "Error: Choose exact_name or name_filter.";
      const where = scriptWhere(a);
      if (a.count_only) return scriptCount("/system scheduler", where, ctx);
      const result = await scriptMetadata(
        ctx,
        "/system scheduler",
        where,
        "name,disabled,start-date,start-time,days,interval,next-run,run-count,policy,owner,comment",
        a.show_ids,
      );
      if (looksLikeError(result)) return "Error: Scheduler list unavailable.";
      return isEmpty(result)
        ? "No schedulers found matching the criteria."
        : `SCHEDULERS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_scheduler",
    title: "Get Scheduler Entry Details",
    annotations: READ,
    description:
      "Retrieves full detail for a single scheduler entry (`/system scheduler print detail where name=...`). " +
      "Use this to inspect the on-event script, interval, next-run time, and run-count of one specific entry. " +
      "For all entries use list_schedulers. To look up stored system scripts use list_scripts.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting scheduler details: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/system scheduler print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return isEmpty(result)
        ? `Scheduler '${a.name}' not found.`
        : `SCHEDULER DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_scheduler",
    title: "Update Scheduler Entry",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing scheduler entry (`/system scheduler set [find name=...]`) in place without deleting and recreating it. " +
      "Targets the entry by its current `name`; supply `new_name` to rename it. Any combination of `on_event`, `days`, `interval`, `start_time`, `start_date`, `policy`, `comment`, or `disabled` can be updated. " +
      "To inspect the current entry first use get_scheduler. To update a stored script in `/system script` use update_script.",
    inputSchema: {
      ...scheduleFields,

      unset: z
        .array(z.literal("days"))
        .max(1)
        .optional()
        .describe("Unset days to resume continuous scheduling."),
      name: z.string().describe("Current name of the scheduler entry to update"),
      new_name: z.string().optional().describe("New name if renaming the scheduler entry"),
      on_event: z
        .string()
        .optional()
        .describe("Updated script source or script name. An empty string clears the event."),
      policy: z
        .string()
        .optional()
        .describe("Updated permission policy list, e.g. 'read,write,test,policy'"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (a.days && a.unset?.length) return "Error: Cannot set and unset days together.";
      if (a.days && multiDay(a.interval)) return dayConflict;
      if (a.start_date && a.start_time === "startup") return startupConflict;
      ctx.info(`Updating scheduler: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/system scheduler print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `Scheduler '${a.name}' not found.`;

      if (count.trim() !== "1") return "Error: Expected exactly one matching schedule.";
      // A partial change must also be compatible with the value kept on the router.
      const problem = await inheritedScheduleError(ctx, a);
      if (problem) return problem;

      const update = new Cmd(`/system scheduler set [find name=${quoted(a.name)}]`).opt(
        "name",
        a.new_name,
      );
      if (a.on_event !== undefined) update.set("on-event", a.on_event);
      const cmd = update
        .opt("interval", a.interval)
        .opt("start-time", a.start_time)
        .opt("start-date", a.start_date)
        .opt("days", a.days)
        .opt("policy", a.policy)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled)
        .unset(a.unset)
        .build();

      if (!/[=!]/.test(cmd.slice(cmd.indexOf("]")))) return "No updates specified.";

      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update scheduler: ${result}`;

      const target = a.new_name ?? a.name;
      if (a.on_event === "") {
        const check = new Cmd("/system scheduler print count-only where")
          .set("name", target)
          .raw('and on-event=""');
        if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
          return "Error: Scheduler event clear unconfirmed. Verify the row before retrying.";
      }
      const details = await executeMikrotikCommand(
        `/system scheduler print detail where name=${quoted(target)}`,
        ctx,
      );
      return details.trim()
        ? `Scheduler updated successfully:\n\n${details}`
        : `Scheduler '${target}' updated successfully.`;
    },
  }),

  defineTool({
    name: "remove_scheduler",
    title: "Remove Scheduler Entry",
    annotations: DESTRUCTIVE,
    description:
      "Permanently removes a scheduler entry (`/system scheduler remove`) by name after verifying it exists. " +
      "Use this to delete a time-driven task from the device. " +
      "To suspend without deleting use disable_scheduler. " +
      "To remove a stored script (not a scheduler) use remove_script.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing scheduler: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/system scheduler print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `Scheduler '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `/system scheduler remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove scheduler: ${result}`;
      return `Scheduler '${a.name}' removed successfully.`;
    },
  }),

  defineTool({
    name: "enable_scheduler",
    title: "Enable Scheduler Entry",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Enables a disabled scheduler entry (`/system scheduler enable`) by name, allowing it to fire again on its configured interval or schedule. " +
      "Idempotent — safe to call when already enabled. " +
      "To pause without deleting use disable_scheduler. To permanently delete use remove_scheduler.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Enabling scheduler: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/system scheduler enable [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to enable scheduler: ${result}`;
      return `Scheduler '${a.name}' enabled successfully.`;
    },
  }),

  defineTool({
    name: "disable_scheduler",
    title: "Disable Scheduler Entry",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Disables an active scheduler entry (`/system scheduler disable`) by name, preventing it from firing without removing it. " +
      "Idempotent — safe to call when already disabled. " +
      "To resume use enable_scheduler. To permanently delete use remove_scheduler.",
    inputSchema: {
      name: z.string().min(1),
      id: z
        .string()
        .regex(/^\*[0-9A-Fa-f]+$/)
        .optional()
        .describe(
          "Require the stable scheduler ID from preview_container_cleanup and verify the disabled state",
        ),
    },
    async handler(a, ctx) {
      ctx.info(`Disabling scheduler: name=${a.name}`);
      if (a.id) {
        const where = new Cmd("where").set(".id", a.id).raw("and").set("name", a.name);
        const check = new Cmd("/system scheduler print count-only").raw(where.build());
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
          return "Error: Scheduler missing or changed.";
        const disable = new Cmd("/system scheduler disable").raw(`[find ${where.build()}]`);
        if (looksLikeError(await executeMikrotikCommand(disable.build(), ctx)))
          return "Error: Scheduler disable rejected.";
        if (
          (await executeMikrotikCommand(check.raw("and disabled=yes").build(), ctx)).trim() !== "1"
        )
          return "Error: Scheduler disable unconfirmed.";
        return `Scheduler ${a.id} disabled and verified.`;
      }
      const result = await executeMikrotikCommand(
        `/system scheduler disable [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to disable scheduler: ${result}`;
      return `Scheduler '${a.name}' disabled successfully.`;
    },
  }),

  defineTool({
    name: "add_script",
    title: "Add Script to Repository",
    annotations: WRITE,
    description:
      "Stores a named script in the system script repository (`/system script add`) — reusable RouterOS code callable by name. " +
      "Use this to keep logic out of on-event fields and share it across multiple schedulers or trigger on demand. " +
      "To execute a stored script immediately use run_script. " +
      "To schedule a script to run periodically use create_scheduler (set on_event to the script name). " +
      "dont_require_permissions skips policy-permission checks of the caller. " +
      "For copy_from review the source with get_script first, then supply confirm_scripts=true and a new name. Copies keep caller checks enabled, default to policy=read and inherit the original source and owner unless replaced. Copies and explicit owner writes verify settings without returning code.",
    inputSchema: {
      name: z.string().min(1).describe("Name for the script"),
      owner: scriptOwner,
      copy_from: rowId
        .optional()
        .describe(
          "Stable source ID from list_scripts with show_ids=true. A stored script can be called immediately by existing hooks.",
        ),
      confirm_scripts: confirmScripts,
      source: z
        .string()
        .optional()
        .describe(
          "Required unless copying. Empty source can mark the script invalid. Script source code, VERBATIM (may contain spaces/semicolons/quotes — they are quoted " +
            "and escaped for the console automatically). Never HTML-escape it: pass `<`, `>`, `&` " +
            "as themselves, since `&lt;`/`&gt;`/`&amp;` are stored literally and break comparisons.",
        ),
      policy: z
        .string()
        .optional()
        .describe("Permission policy list, e.g. 'read,write,test,policy'"),
      comment: z.string().optional(),
      dont_require_permissions: z
        .boolean()
        .default(false)
        .describe("Run without checking the policy permissions of the caller"),
    },
    async handler(a, ctx) {
      ctx.info(`Adding script: name=${a.name}`);
      if (!a.copy_from && a.source === undefined)
        return "Error: Supply source or a reviewed copy_from script.";
      if (a.copy_from && (!a.confirm_scripts || a.dont_require_permissions))
        return "Error: Review the source, set confirm_scripts=true and keep caller permission checks enabled when copying.";
      const policy = a.copy_from ? (a.policy ?? "read") : a.policy;
      const cmd = new Cmd("/system script add").set("name", a.name);
      if (a.source !== undefined) cmd.raw(`source=${quoted(a.source)}`);
      if (policy !== undefined) cmd.set("policy", policy);
      if (a.owner !== undefined) cmd.set("owner", a.owner);
      cmd.opt("comment", a.comment);
      if (a.copy_from || a.owner !== undefined) {
        cmd.bool("dont-require-permissions", a.dont_require_permissions ?? false);
        const findCreated = new Cmd("/system script find where").set("name", a.name);
        return addVerifiedRow(
          "/system script",
          cmd,
          ctx,
          { copy_from: a.copy_from, findCreated },
          async (id) => {
            if (!(await scriptMatches(ctx, id, { ...a, policy })))
              return "Error: Script creation unconfirmed. Verify the stored settings before use.";
          },
        ).catch(() => "Error: Script creation unconfirmed. Check the repository before retrying.");
      }
      cmd.flag("dont-require-permissions", a.dont_require_permissions);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return `Failed to add script: ${result}`;

      const details = await executeMikrotikCommand(
        `/system script print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return details.trim()
        ? `Script added successfully:\n\n${details}`
        : "Script creation completed but unable to verify.";
    },
  }),

  defineTool({
    name: "list_scripts",
    title: "List Scripts in Repository",
    annotations: READ,
    description:
      "Lists all stored scripts in the system script repository (`/system script print`). " +
      "Optionally filters by partial name match via name_filter. " +
      "Use this to see what named scripts are available for run_script or for referencing in a scheduler's on_event. " +
      "To list scheduled tasks (not stored scripts) use list_schedulers.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial name match"),
      ...scriptSelection,
      show_ids: z
        .boolean()
        .optional()
        .describe("List stable script IDs and metadata for copy_from without script source."),
    },
    async handler(a, ctx) {
      ctx.info("Listing scripts");
      if (a.exact_name && a.name_filter !== undefined)
        return "Error: Choose exact_name or name_filter.";
      const where = scriptWhere(a);
      if (a.count_only) return scriptCount("/system script", where, ctx);
      const fields = a.show_ids
        ? tableSummaryFields["/system/script"]
        : "name,owner,policy,last-started,run-count";
      const result = await scriptMetadata(ctx, "/system script", where, fields, a.show_ids);
      if (looksLikeError(result)) return "Error: Script list unavailable.";
      return isEmpty(result) ? "No scripts found matching the criteria." : `SCRIPTS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "count_script_references",
    title: "Count Script and Scheduler References",
    annotations: READ,
    description:
      "Count stored scripts and scheduler entries referencing a pattern before retiring a resource. Search source and on-event on the router without returning their contents. Comments can match.",
    inputSchema: {
      pattern: z
        .string()
        .min(1)
        .max(256)
        .describe("RouterOS regular expression for source and on-event. Do not supply secrets."),
    },
    async handler(a, ctx) {
      const counts: string[] = [];
      for (const [menu, field] of [
        ["script", "source"],
        ["scheduler", "on-event"],
      ] as const) {
        const cmd = new Cmd(`/system ${menu} print count-only where`).raw(
          `${field}~${quoted(a.pattern)}`,
        );
        const count = (await executeMikrotikCommand(cmd.build(), ctx)).trim();
        if (!/^\d+$/.test(count))
          return { isError: true, text: `Unknown ${menu} reference count.` };
        counts.push(`${menu}: ${count}`);
      }
      return counts.join("\n");
    },
  }),
  defineTool({
    name: "check_stored_script",
    title: "Check Stored Script Syntax",
    annotations: READ,
    description:
      "Compile the source of one stored RouterOS script by exact name with :parse, without running it, returning its source or changing the repository. Use before run_script.",
    inputSchema: { name: z.string().min(1).describe("Exact stored script name") },
    async handler(a, ctx) {
      const find = new Cmd("/system script find where").set("name", a.name);
      const cmd = new Cmd(`:local ids [${find.build()}];`).raw(
        ':if ([:len $ids]!=1) do={ :put "missing" } else={ :put [:typeof [:parse [/system script get [:pick $ids 0] source]]] }',
      );
      const result = (await executeMikrotikCommand(cmd.build(), ctx)).trim();
      if (result === "code") return "Script compiled. Nothing ran.";
      return {
        isError: true,
        text:
          result === "missing"
            ? "Expected one stored script."
            : "Could not verify script syntax. Nothing ran.",
      };
    },
  }),
  defineTool({
    name: "get_script",
    title: "Get Script Details",
    annotations: READ,
    description:
      "Retrieves full detail — including the complete `source`, `policy`, `dont-require-permissions`, `run-count`, and `last-started` — for a single stored script (`/system script print detail where name=...`). " +
      "Use source_only to read plain source without print formatting. Use check_stored_script for syntax checks without exposing source. " +
      "To list all scripts use list_scripts.",
    inputSchema: {
      name: z.string().describe("Exact name of the script to inspect"),
      source_only: z
        .boolean()
        .default(false)
        .describe("Read source text only. May include sensitive script data."),
    },
    async handler(a, ctx) {
      ctx.info(`Getting script details: name=${a.name}`);
      if (a.source_only) return readScriptField("/system script", a.name, "source", ctx);
      const result = await executeMikrotikCommand(
        `/system script print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return isEmpty(result) ? `Script '${a.name}' not found.` : `SCRIPT DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_script",
    title: "Update Script in Repository",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing stored script in the system script repository (`/system script set numbers=<id>`) in place without deleting and recreating it. " +
      'Targets the script by its current `name`; supply `new_name` to rename it. Any combination of `source`, `owner`, `policy`, `comment`, or `dont_require_permissions` can be updated, with automatic RouterOS console quoting and `$` / `"` / `\\` / newline escaping. ' +
      "To inspect a script before editing use get_script; to run it on demand use run_script.",
    inputSchema: {
      unset: unsetProperties.describe(
        "Clear comment or policy. Clearing policy removes all script grants. Do not combine with replacement values for the same fields.",
      ),
      name: z.string().min(1).describe("Current name of the script to update"),
      owner: scriptOwner,
      expected_owner: scriptOwner.describe(
        "Guard an owner-only change. Supply only name, owner and expected_owner. The router checks the original ID, name and current owner before writing once.",
      ),
      new_name: z.string().min(1).optional().describe("New name if renaming the script"),
      source: z
        .string()
        .optional()
        .describe(
          "Empty source clears the code and can mark the script invalid. Updated script source code, VERBATIM (may contain spaces/semicolons/quotes/newlines — they are quoted " +
            "and escaped for the console automatically). Never HTML-escape it: pass `<`, `>`, `&` " +
            "as themselves, since `&lt;`/`&gt;`/`&amp;` are stored literally and break comparisons.",
        ),
      policy: z
        .string()
        .optional()
        .describe("Updated permission policy list, e.g. 'read,write,test,policy'"),
      comment: z.string().optional(),
      dont_require_permissions: z
        .boolean()
        .optional()
        .describe("Run without checking the policy permissions of the caller (yes/no)"),
    },
    async handler(a, ctx) {
      ctx.info(`Updating script: name=${a.name}`);
      if (
        a.expected_owner !== undefined &&
        (a.owner === undefined ||
          a.new_name !== undefined ||
          a.source !== undefined ||
          a.policy !== undefined ||
          a.comment !== undefined ||
          a.dont_require_permissions !== undefined ||
          a.unset !== undefined)
      )
        return "Error: A guarded owner change requires only name, owner and expected_owner.";
      const find = new Cmd("/system script find where").set("name", a.name);
      const id = (await executeMikrotikCommand(`:put [${find.build()}]`, ctx)).trim();
      if (!id) return `Script '${a.name}' not found.`;
      if (!rowId.safeParse(id).success) return "Error: Expected one matching script ID.";
      if (a.expected_owner !== undefined) {
        const check = find.raw("and").set(".id", id).raw("and").set("owner", a.expected_owner);
        const write = new Cmd("/system script set").set("numbers", id).set("owner", a.owner);
        const guard = new Cmd(`:if ([:len [${check.build()}]]=1) do={`)
          .raw(write.build())
          .raw('; :put "applied" } else={ :put "changed" }');
        const result = await executeMikrotikCommand(guard.build(), ctx).catch(() => "");
        if (result.trim() === "changed")
          return "Error: Script or current owner changed. No update made.";
        if (result.trim() !== "applied")
          return "Error: Owner update unconfirmed. Check RouterOS support, permissions and current owner before retrying.";
        if (!(await scriptMatches(ctx, id, { name: a.name, owner: a.owner }).catch(() => false)))
          return "Error: Owner readback failed. Inspect the script before retrying.";
        return `Script owner updated and verified on ${id}.`;
      }
      const clearPolicy = a.unset?.includes("policy");
      if (
        a.unset?.some((key: string) => key !== "policy" && key !== "comment") ||
        (clearPolicy && a.policy !== undefined) ||
        (a.unset?.includes("comment") && a.comment !== undefined)
      )
        return "Error: Only policy and comment can be cleared with unset. Omit their replacement values.";
      const cmd = new Cmd("/system script set").set("numbers", id).opt("name", a.new_name);
      if (a.source !== undefined) cmd.raw(`source=${quoted(a.source)}`);
      if (a.owner !== undefined) cmd.set("owner", a.owner);
      const policy = clearPolicy ? "" : a.policy;
      if (policy !== undefined) cmd.set("policy", policy);
      const comment = a.unset?.includes("comment") ? "" : a.comment;
      cmd.opt("comment", comment).bool("dont-require-permissions", a.dont_require_permissions);
      const write = cmd.build();
      if (write === `/system script set numbers=${id}`) return "No updates specified.";
      const result = await executeMikrotikCommand(write, ctx);
      if (looksLikeError(result)) return "Error: Failed to update script.";
      const target = a.new_name ?? a.name;
      if (
        !(await scriptMatches(ctx, id, { ...a, name: target, policy, comment }).catch(() => false))
      )
        return "Error: Script update unconfirmed. Check the repository before retrying.";
      if (a.owner !== undefined) return `Script updated and verified on ${id}.`;
      const details = await executeMikrotikCommand(
        `/system script print detail where name=${quoted(target)}`,
        ctx,
      );
      return details.trim()
        ? `Script updated successfully:\n\n${details}`
        : `Script '${target}' updated successfully.`;
    },
  }),

  defineTool({
    name: "remove_script",
    title: "Remove Script from Repository",
    annotations: DESTRUCTIVE,
    description:
      "Permanently removes a named script from the system script repository (`/system script remove`) after verifying it exists. " +
      "Use this to clean up scripts no longer needed. " +
      "Verify nothing references it via list_schedulers before removing — schedulers whose on-event names a deleted script will fail silently. " +
      "To remove a scheduler entry (not a script) use remove_scheduler.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing script: name=${a.name}`);
      const count = await executeMikrotikCommand(
        `/system script print count-only where name=${quoted(a.name)}`,
        ctx,
      );
      if (count.trim() === "0") return `Script '${a.name}' not found.`;

      const result = await executeMikrotikCommand(
        `/system script remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove script: ${result}`;
      return `Script '${a.name}' removed successfully.`;
    },
  }),

  defineTool({
    name: "run_script",
    title: "Run Script from Repository",
    annotations: WRITE,
    description:
      "Executes a named script from the system script repository immediately (`/system script run`). " +
      "Use this to trigger a stored script on demand without waiting for a scheduler. " +
      "The script must already exist in the repository — to add one use add_script; to see available scripts use list_scripts. " +
      "For recurring or time-based execution use create_scheduler. " +
      "Returns the script's console output.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Running script: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/system script run [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to run script: ${result}`;
      return `Script '${a.name}' executed.\n\n${result}`;
    },
  }),

  // ── SCRIPT ENVIRONMENT `/system script environment` ───────────────────────
  defineTool({
    name: "list_script_environment",
    title: "List Global Script Environment Variables",
    annotations: READ,
    description:
      "Lists live RouterOS global script variables (`/system script environment print detail`) — " +
      "inspect runtime state, locks, counters, or cached alert text stored in `:global` variables " +
      "by scripts and schedulers. Use format=environment for /environment print with native values. Use show_ids in detail mode for stable IDs. name_filter is only available in detail mode. If the output may contain credentials, only variable names are shown.",
    inputSchema: {
      name_filter: z.string().optional().describe("Partial variable name match"),
      ...scriptSelection,
      typed: z
        .boolean()
        .optional()
        .describe(
          "Read one approved, non-sensitive exact_name as native JSON with type, value and decimal timestamp_ns. Requires RouterOS 7 with :serialize.",
        ),
      format: z.enum(["detail", "environment"]).optional(),
      show_ids: z.boolean().optional().describe("Show stable IDs in detail mode."),
    },
    async handler(a, ctx) {
      ctx.info("Listing script environment variables");
      const compact = a.format === "environment";
      if (compact && (a.name_filter !== undefined || a.exact_name || a.count_only || a.typed))
        return "Error: Filters and scoped reads require format=detail.";
      if (a.exact_name && a.name_filter !== undefined)
        return "Error: Choose exact_name or name_filter.";
      if (a.typed) {
        if (!a.exact_name || a.count_only || a.show_ids)
          return "Error: Use typed with exact_name alone.";
        return typedVariable(a.exact_name, ctx);
      }
      const where = scriptWhere(a);
      if (a.count_only) return scriptCount("/system script environment", where, ctx);
      if (compact && a.show_ids) return "Error: show_ids requires format=detail.";
      const legacy = a.show_ids && (await isRouterOS6(ctx));
      const ids = a.show_ids ? " show-ids" : "";
      const cmd = new Cmd(
        compact ? "/environment print" : `/system script environment print detail${ids}${where}`,
      ).build();
      const result = await executeMikrotikCommand(
        legacy ? legacyPrint(cmd, ".id,name,value") : cmd,
        ctx,
      );
      if (looksLikeError(result)) return "Error: Script environment unavailable.";
      if (isEmpty(result)) return "No script environment variables found.";
      // Native strings can contain literal newlines, so line-based masking is unsafe here.
      if (environmentSecret.test(result)) {
        const names = await executeMikrotikCommand(
          legacy
            ? legacyPrint(cmd, ".id,name")
            : new Cmd(`/system script environment print terse${ids} proplist=name${where}`).build(),
          ctx,
        );
        if (looksLikeError(names) || isEmpty(names) || /\bvalue=/.test(names))
          return "Error: Unable to retrieve script variable names safely.";
        return `SCRIPT ENVIRONMENT (values omitted):\n\n${names}`;
      }
      return `SCRIPT ENVIRONMENT:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "remove_script_environment",
    title: "Remove Global Script Environment Variable",
    annotations: DESTRUCTIVE,
    description:
      "Remove one live RouterOS global variable by exact name. Use list_script_environment with show_ids to check the current stable ID. A script may recreate the variable after removal.",
    inputSchema: {
      name: z.string().min(1).describe("Exact global variable name to remove"),
      id: rowId
        .optional()
        .describe("Only remove the named variable if it still has this stable ID."),
    },
    async handler(a, ctx) {
      const path = "/system script environment";
      const find = new Cmd(`${path} find where`).set("name", a.name);
      const id = (await executeMikrotikCommand(`:put [${find.build()}]`, ctx)).trim();
      if (!id) return "Script environment variable not found.";
      if (!rowId.safeParse(id).success || (a.id && a.id.toUpperCase() !== id.toUpperCase()))
        return "Error: Expected a single matching variable. Refresh list_script_environment.";
      const remove = new Cmd(`${path} remove`).set("numbers", id);
      const result = await executeMikrotikCommand(remove.build(), ctx);
      if (looksLikeError(result)) return "Error: RouterOS rejected variable removal.";
      const check = new Cmd(`${path} print count-only where`).set(".id", id);
      if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "0")
        return "Error: Variable removal unconfirmed. Refresh list_script_environment before retrying.";
      return `Script environment variable ${id} removed successfully.`;
    },
  }),
  defineTool({
    name: "list_script_jobs",
    title: "List Running Script Jobs",
    annotations: READ,
    description:
      "List live /system script job metadata. Combine job_id, exact script name and count_only to check a match in one read without returning source or other jobs. A finished job counts as zero.",
    inputSchema: {
      job_id: rowId.optional(),
      script: z
        .string()
        .min(1)
        .max(255)
        .optional()
        .describe("Expected script name, matched exactly."),
      owner: z.string().min(1).optional(),
      count_only: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const query = new Cmd("/system script job print").raw(
        a.count_only ? "count-only" : "as-value",
      );
      const fields = "script,owner,started,policy";
      const legacy = !a.count_only && (await isRouterOS6(ctx));
      if (!legacy && !a.count_only) query.set("proplist", fields);
      if (a.job_id || a.script || a.owner)
        query
          .raw("where")
          .opt(".id", a.job_id)
          .raw(a.job_id && (a.script || a.owner) ? "and" : undefined)
          .raw(a.script ? jobScriptCondition(a.script) : undefined)
          .raw(a.script && a.owner ? "and" : undefined)
          .opt("owner", a.owner);
      if (a.count_only) {
        const count = (await executeMikrotikCommand(query.build(), ctx)).trim();
        return (a.job_id ? /^[01]$/ : /^\d+$/).test(count)
          ? count
          : "Error: Failed to count script jobs.";
      }
      const result = await executeMikrotikCommand(
        legacy
          ? legacyPrint(query.build(), `.id,${fields}`)
          : new Cmd(`:foreach row in=[${query.build()}] do={:put $row}`).build(),
        ctx,
      );
      if (looksLikeError(result)) return "Error: Failed to list script jobs.";
      return isEmpty(result) ? "No running script jobs." : result;
    },
  }),
  defineTool({
    name: "stop_script_job",
    title: "Stop One Running Script Job",
    annotations: DESTRUCTIVE,
    description:
      "Stop a running /system script job by its stable job_id from list_script_jobs. Does not remove the stored script or undo changes it already made. A scheduler may start a new job.",
    inputSchema: { job_id: z.string().regex(/^\*[0-9a-fA-F]+$/) },
    async handler(a, ctx) {
      const check = new Cmd("/system script job print count-only where")
        .set(".id", a.job_id)
        .build();
      if ((await executeMikrotikCommand(check, ctx)).trim() !== "1")
        return "Error: Script job missing or inaccessible.";
      const result = await executeMikrotikCommand(
        new Cmd("/system script job remove").raw(a.job_id).build(),
        ctx,
      );
      if (looksLikeError(result)) return "Error: Could not stop script job.";
      return (await executeMikrotikCommand(check, ctx)).trim() === "0"
        ? "Script job no longer running."
        : "Error: Could not verify that the script job stopped.";
    },
  }),
];
