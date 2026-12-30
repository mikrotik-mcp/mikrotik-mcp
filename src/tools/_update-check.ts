import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { Cmd, hasConsoleError, isEmpty } from "../core/routeros";
import { z } from "zod";
import { isRouterOS6, legacyProjection, legacyRows } from "../core/routeros-v6";
import { summaryFields } from "../core/routeros-menus";
import { monitorOptions, monitorJSON, monitorTiming, hasMonitorOptions } from "./_monitor";
import { redactSecrets } from "../utils/redact-secrets";

export const ignoreMissingDescription =
  "Upgrade the main RouterOS package even when extra packages are missing. Review package compatibility first.";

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
