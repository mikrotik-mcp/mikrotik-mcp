import { z } from "zod";
import { Cmd, hasConsoleError } from "../core/routeros";
import { monitorFields } from "../core/routeros-menus";
import { routerOSDurationNanos } from "../core/routeros-time";
import { isRouterOS6 } from "../core/routeros-v6";
import { measurementTime } from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolContext } from "../core/context";
import { redactSecrets } from "../utils/redact-secrets";

export const monitorHelp =
  " Read once by default, or supply duration for up to 5s of text samples. Use proplist to select columns and as_value for one JSON object.";

export const monitorOptions = {
  once: z
    .boolean()
    .optional()
    .describe(
      "Single snapshot by default. For repeated sampling omit once or use false and supply duration.",
    ),
  duration: measurementTime(20, 5000).describe(
    "Read samples for 20ms through 5s. At most 25 intervals.",
  ),
  interval: measurementTime(20, 5000).describe(
    "Sampling interval from 20ms to 5s with duration. Defaults to 1s.",
  ),
  freeze_frame_interval: measurementTime(20, 30000).describe("Display refresh from 20ms to 30s."),
  without_paging: z.boolean().optional().describe("Disable paging in the RouterOS console."),
  proplist: z
    .array(z.string().regex(/^[a-z0-9.-]{1,64}$/))
    .min(1)
    .max(66)
    .optional()
    .describe(
      "Distinct public columns for this monitor. Discover them with describe_routeros_fields and operation=monitor.",
    ),
  as_value: z
    .boolean()
    .optional()
    .describe(
      "Return one RouterOS JSON object even with duration. Omit for a text sample series. Native units can differ across versions.",
    ),
};
const options = z.object(monitorOptions);

/** Keep the original one-shot tool response when the caller supplied no monitor options. */
export function hasMonitorOptions(input: Record<string, unknown>) {
  return Object.keys(monitorOptions).some((key) => input[key] !== undefined);
}

/** Sample one verified target and return only the selected metrics. */
export async function readMonitor(
  menu: string,
  input: z.infer<typeof options> & { id?: string; name?: string; interface?: string },
  ctx: ToolContext,
) {
  const a = options.parse(input);
  const { proplist, as_value, duration, interval, freeze_frame_interval } = a;
  const canonical =
    menu === "/interface/wifiwave2"
      ? "/interface/wifi"
      : menu === "/interface/wlan"
        ? "/interface/wireless"
        : menu;
  const spec = monitorFields[canonical];
  if (!spec) return "Error: Unsupported monitor menu.";
  let id = input.id;
  const name = spec.selector && input[spec.selector];
  const allowed = spec.values.split(" ");
  if (
    proplist &&
    (new Set(proplist).size !== proplist.length || proplist.some((k) => !allowed.includes(k)))
  )
    return "Error: Choose distinct public monitor fields from describe_routeros_fields with operation=monitor.";
  if (duration ? a.once : a.once === false || interval !== undefined)
    return "Error: Supply duration for interval or once=false. Omit once=true with duration.";
  if (spec.singleton && id !== undefined) return "Error: This menu takes no item ID.";
  if (spec.selector && (!name?.trim() || id !== undefined))
    return "Error: Supply one exact monitor target name.";
  if (!spec.singleton && !id && !name) return "Error: A unique item ID is required.";
  const times = [duration, interval, freeze_frame_interval].map((v) =>
    v === undefined ? undefined : Number(routerOSDurationNanos(v)) / 1e6,
  );
  if (times.some((v) => v !== undefined && !Number.isInteger(v)))
    return "Error: Use whole milliseconds for monitor timings.";
  const [windowMs, stepMs, refreshMs] = times;
  if (windowMs && windowMs > (stepMs ?? 1000) * 25)
    return "Error: Choose a shorter duration or a longer interval for at most 25 samples.";
  if (
    (duration || freeze_frame_interval || as_value || proplist || a.without_paging) &&
    (await isRouterOS6(ctx))
  )
    return "Error: Monitor options require RouterOS 7. Use a single plain monitor sample on RouterOS 6.";
  const path = `/${menu.slice(1).replaceAll("/", " ")}`;
  if (name) {
    const find = new Cmd(`${path} find where`).set("name", name);
    id = (await executeMikrotikCommand(`:put [${find.build()}]`, ctx)).trim();
    if (!/^\*[0-9a-f]+$/i.test(id))
      return "Error: Expected one monitor target with the exact name.";
  } else if (id) {
    const count = new Cmd(`${path} print count-only where`).set(".id", id);
    if ((await executeMikrotikCommand(count.build(), ctx)).trim() !== "1")
      return "Error: A unique item ID is required.";
  }
  const cmd = new Cmd(`${path} monitor`)
    .opt("numbers", id)
    .raw(duration ? undefined : "once")
    .opt("duration", windowMs && `${windowMs}ms`)
    .opt("interval", stepMs && `${stepMs}ms`)
    .opt("freeze-frame-interval", refreshMs && `${refreshMs}ms`)
    .raw(a.without_paging ? "without-paging" : undefined)
    .raw(as_value ? "as-value" : undefined)
    .opt("proplist", proplist?.join(","));
  const failure =
    "Error: RouterOS returned no usable monitor sample. Check the target and advertised fields.";
  const result = await executeMikrotikCommand(as_value ? cmd.jsonResult(true) : cmd.build(), ctx, {
    maxMs: 10000 + (windowMs ?? 0),
  }).catch(() => "");
  // A valid L3HW reading can start with "error-code: 0".
  if (!result.trim() || hasConsoleError(result)) return failure;
  if (!as_value) {
    // RouterOS repeats the row comment on each sample, even with proplist.
    const text = proplist ? result.replace(/^[ \t]*;;;[^\r\n]*(?:\r?\n)?/gm, "") : result;
    return text.trim() ? redactSecrets(text) : failure;
  }
  // RouterOS can include .id and other implicit fields even with proplist.
  try {
    const sample = z.record(z.string(), z.unknown()).parse(JSON.parse(result));
    const values = (proplist ?? allowed)
      .filter((k) => Object.hasOwn(sample, k))
      .map((k) => [k, sample[k]]);
    return values.length
      ? JSON.stringify(Object.fromEntries(values), (_, v: unknown) =>
          typeof v === "string" ? redactSecrets(v) : v,
        )
      : failure;
  } catch {
    return failure;
  }
}
