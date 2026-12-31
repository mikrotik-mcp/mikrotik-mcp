import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { Cmd, hasConsoleError, isEmpty } from "../core/routeros";
import { z } from "zod";
import { isRouterOS6, legacyProjection, legacyRows } from "../core/routeros-v6";
import { packageProgressFields, summaryFields } from "../core/routeros-menus";
import { monitorOptions, monitorJSON, monitorTiming, hasMonitorOptions } from "./_monitor";
import { inspectArguments } from "./_checked-write";
import { redactSecrets } from "../utils/redact-secrets";

export const ignoreMissing = z
  .union([z.boolean(), z.literal("unset")])
  .optional()
  .describe(
    "Allow upgrading the main RouterOS package when extra packages are missing. Review compatibility first. Use unset to send !ignore-missing.",
  );

/** Preserve the distinction between omission, an explicit yes/no and RouterOS unset. */
export function packageCommand(path: string, value: z.infer<typeof ignoreMissing>) {
  const cmd = new Cmd(path);
  return value === "unset"
    ? cmd.switch("ignore-missing", false)
    : cmd.bool("ignore-missing", value);
}

const updateFields = summaryFields["/system/package/update"]!.values.split(" ");
export const checkOptions = {
  once: monitorOptions.once.describe(
    "Read one progress sample. Omit for a full check or supply duration for a bounded sample window.",
  ),
  duration: monitorOptions.duration,
  interval: monitorOptions.interval,
  freeze_frame_interval: monitorOptions.freeze_frame_interval,
  without_paging: monitorOptions.without_paging,
  as_value: monitorOptions.as_value.describe(
    "Return one JSON status object, including the last sample for a timed check.",
  ),
};
export const progressOptions = {
  ...checkOptions,
  once: monitorOptions.once.describe(
    "Take a single progress sample. Set duration instead for a bounded window. Sampling does not stop the operation.",
  ),
  as_value: monitorOptions.as_value.describe(
    "Return a JSON progress sample. Confirm the outcome separately before retrying.",
  ),
};
export const transferOptions = {
  ...progressOptions,
  proplist: z
    .array(z.enum(packageProgressFields.split(" ")))
    .min(1)
    .max(8)
    .optional()
    .describe(
      "Distinct progress columns for immediate download or install. Status is always checked. No changelog.",
    ),
};
type Progress = z.infer<z.ZodObject<typeof transferOptions>>;

/** Limit observation of a single maintenance request without resubmitting the operation. */
export function applyProgress(cmd: Cmd, a: Progress, defaultMode: "once" | "wait" = "once") {
  if (!hasMonitorOptions(a)) return;
  if (a.duration ? a.once : a.once === false || a.interval !== undefined)
    return "Error: Choose one sample or supply duration for repeated progress.";
  if (a.proplist && new Set(a.proplist).size !== a.proplist.length)
    return "Error: Choose distinct progress columns.";
  const timing = monitorTiming(a.duration, a.interval, a.freeze_frame_interval);
  if (typeof timing === "string") return timing;
  const fields = a.proplist && [...new Set([...a.proplist, "status"])];
  cmd
    .raw(!a.duration && (a.once || defaultMode === "once") ? "once" : undefined)
    .opt("duration", timing.windowMs && `${timing.windowMs}ms`)
    .opt("interval", timing.stepMs && `${timing.stepMs}ms`)
    .opt("freeze-frame-interval", timing.refreshMs && `${timing.refreshMs}ms`)
    .raw(a.without_paging ? "without-paging" : undefined)
    .raw(a.as_value ? "as-value" : undefined)
    .opt("proplist", fields?.join(","));
}

/** Wait for file operations by default and reject unsupported refresh flags before writing. */
export async function applyFileProgress(cmd: Cmd, a: Progress, path: string, ctx: ToolContext) {
  const invalid = applyProgress(cmd, a, "wait");
  if (invalid) return invalid;
  if (a.freeze_frame_interval) {
    const fields = await inspectArguments(path, ctx, true).catch(() => undefined);
    if (!fields?.has("freeze-frame-interval"))
      return "Error: freeze_frame_interval support not confirmed. No transfer started.";
  }
}

const progressError =
  /\b(?:error|failed|failure|unavailable|rejected|cancelled|canceled|could not|unable to|not enough|interrupted|denied)\b/i;

/** Check native status lines before treating the operation as accepted. */
export function rejectedProgress(text: string) {
  return text.split(/\r?\n/).some((line) => /^\s*status:/i.test(line) && progressError.test(line));
}

/** Keep failures visible even when the caller requests only version columns. */
export function progressResult(
  raw: string,
  a: Progress,
  field: "status" | "update" | "progress",
  failure: string,
  columns: string[] = [field],
  secrets: string[] = [],
) {
  if (hasConsoleError(raw) || !raw.trim()) return failure;
  const rejected = (status: string) =>
    !status.trim() ||
    progressError.test(status) ||
    secrets.some((secret) => status.includes(secret));
  if (!a.as_value) {
    const lines = raw.trim().split(/\r?\n/);
    const status = lines.filter((line) => line.trimStart().startsWith(`${field}:`));
    if (!status.length || status.some((line) => rejected(line.slice(line.indexOf(":") + 1))))
      return failure;
    const visible = lines
      .filter((line) => (a.proplist ?? columns).includes(line.split(":", 1)[0]!.trim()))
      .join("\n")
      .trim();
    return visible ? redactSecrets(visible).slice(0, 4096) : failure;
  }
  try {
    const value = z.string().parse(JSON.parse(raw)?.[field]);
    if (rejected(value)) return failure;
    const result = monitorJSON(raw, a.proplist ?? columns, failure);
    return result.length <= 4096 ? result : failure;
  } catch {
    return failure;
  }
}

export const updateOptions = {
  ...checkOptions,
  fetch_changelog: z
    .boolean()
    .optional()
    .describe(
      "Request release notes from the update server. Allow the check to finish for complete notes.",
    ),
  proplist: z
    .array(z.enum(updateFields))
    .min(1)
    .max(updateFields.length)
    .optional()
    .describe(
      "Distinct update columns on supported releases. Include status to see progress and errors. For changelog also set fetch_changelog=true.",
    ),
};

const pending = /^\s*status:\s*(?:finding out|checking)/im;
const failed = /^(?:error|failed|unavailable)/i;

/** A failed or still pending channel query cannot confirm previously cached release details. */
export function unverifiedUpdateCheck(text: string) {
  return (
    hasConsoleError(text) ||
    pending.test(text) ||
    /^\s*status:\s*(?:error|failed|unavailable)/im.test(text)
  );
}

/** Start the channel check once and poll status without repeating the network request. */
export async function checkUpdates(ctx: ToolContext) {
  let result = await executeMikrotikCommand("/system package update check-for-updates once", ctx);
  for (let i = 0; i < 16 && pending.test(result); i++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    result = await executeMikrotikCommand("/system package update print", ctx);
  }
  return result;
}

/** Preserve native progress and command-only results such as changelog until the check finishes. */
export async function readSystemCheck(
  action: "/system/check-installation" | "/system/package/update/check-for-updates",
  a: z.infer<z.ZodObject<typeof updateOptions>>,
  ctx: ToolContext,
) {
  const update = action === "/system/package/update/check-for-updates";
  if (a.once && a.duration) return "Error: Omit once=true with duration.";
  if (a.interval && !a.duration) return "Error: Supply duration for interval.";
  if (a.proplist && new Set(a.proplist).size !== a.proplist.length)
    return "Error: Choose distinct update fields.";
  if (a.proplist?.includes("changelog") && !a.fetch_changelog)
    return "Error: Set fetch_changelog=true to request changelog.";
  const timing = monitorTiming(a.duration, a.interval, a.freeze_frame_interval);
  if (typeof timing === "string") return timing;
  const { windowMs, stepMs, refreshMs } = timing;
  // Polling print would lose changelog and cannot preserve a timed series.
  if (update && !a.fetch_changelog && !hasMonitorOptions(a)) {
    const result = await checkUpdates(ctx);
    if (isEmpty(result)) return "No update information returned.";
    if (unverifiedUpdateCheck(result))
      return `Error: Update check did not complete successfully.\n${redactSecrets(result)}`;
    return `UPDATE CHECK:\n\n${redactSecrets(result)}`;
  }
  const cmd = new Cmd(
    update ? "/system package update check-for-updates" : "/system check-installation",
  )
    .raw(a.once ? "once" : undefined)
    .switch("fetch-changelog", a.fetch_changelog || undefined)
    .opt("duration", windowMs && `${windowMs}ms`)
    .opt("interval", stepMs && `${stepMs}ms`)
    .opt("freeze-frame-interval", refreshMs && `${refreshMs}ms`)
    .raw(a.without_paging ? "without-paging" : undefined)
    .raw(a.as_value ? "as-value" : undefined)
    .opt("proplist", a.proplist?.join(","));
  const legacy = a.as_value && (await isRouterOS6(ctx));
  const fields = a.proplist ?? (update ? updateFields : ["status"]);
  const failure =
    "Error: Check unavailable. Verify RouterOS version, permissions and selected options.";
  const empty =
    update && a.proplist && !a.proplist.includes("status")
      ? "Error: No selected check fields returned. Include status to see progress or errors."
      : "Error: No check result returned. Verify the device status before retrying.";
  try {
    const read = !a.as_value
      ? cmd.build()
      : legacy
        ? `:local row [${cmd.build()}]; ${legacyProjection(fields)}`
        : cmd.jsonResult(true);
    let output = await executeMikrotikCommand(read, ctx, { maxMs: 60000 });
    if (hasConsoleError(output)) return failure;
    if (isEmpty(output)) return empty;
    if (!a.as_value) {
      const body = redactSecrets(output).trim();
      const text = update ? `UPDATE CHECK:\n\n${body}` : body.slice(0, 4096);
      return /^\s*status:\s*(?:error|failed|unavailable)/im.test(body)
        ? { text, isError: true }
        : text;
    }
    if (legacy) {
      const rows = legacyRows(output, fields);
      if (rows.length !== 1) return failure;
      output = JSON.stringify(
        Object.fromEntries(Object.entries(rows[0]!).filter(([, v]) => v !== "")),
      );
    }
    const text = monitorJSON(output, fields, empty);
    if (text === empty) return empty;
    if (!update && text.length > 4096) return failure;
    const { status } = z.object({ status: z.string().optional() }).parse(JSON.parse(text));
    return status && failed.test(status) ? { text, isError: true } : text;
  } catch {
    return failure;
  }
}
