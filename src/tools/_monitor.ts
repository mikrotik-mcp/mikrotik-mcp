import { z } from "zod";
import { Cmd, hasConsoleError, quoted } from "../core/routeros";
import { monitorFields, trafficMonitorFields, summaryFields } from "../core/routeros-menus";
import { routerOSDurationNanos } from "../core/routeros-time";
import { isRouterOS6 } from "../core/routeros-v6";
import { measurementTime } from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolContext } from "../core/context";
import { redactSecrets } from "../utils/redact-secrets";

/** Select native reply or hop columns without exposing implicit row IDs. */
export function probeOutput(fields: string[]) {
  return {
    proplist: z
      .array(z.enum(fields))
      .min(1)
      .max(fields.length)
      .refine((keys) => new Set(keys).size === keys.length, "Choose distinct columns.")
      .optional()
      .describe(
        "Return only these reply columns. Some fields exist only on errors or successful replies.",
      ),
    without_paging: z.boolean().optional().describe("Disable console paging."),
    as_value: z
      .boolean()
      .optional()
      .describe(
        "Return inline JSON on routers with :serialize support. A single row is an object, multiple rows form an array.",
      ),
  };
}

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
      "Distinct public columns from describe_routeros_fields. Use operation=monitor-traffic for traffic rates or monitor for status.",
    ),
  as_value: z
    .boolean()
    .optional()
    .describe(
      "Return one JSON snapshot even with duration. Multiple interfaces return an array. Omit for a text sample series. Native units can differ across versions.",
    ),
};
const options = z.object(monitorOptions);

/** Keep the original one-shot tool response when the caller supplied no monitor options. */
export function hasMonitorOptions(input: Record<string, unknown>) {
  return Object.keys(monitorOptions).some((key) => input[key] !== undefined);
}

/** RouterOS parses separately quoted interface names as one list only inside parentheses. */
export function trafficTargets(names: string[]) {
  const list = names.map(quoted).join(",");
  return names.length > 1 ? `(${list})` : list;
}

/** Bound console sampling before opening a device session. */
export function monitorTiming(
  duration?: string,
  interval?: string,
  freeze_frame_interval?: string,
) {
  const times = [duration, interval, freeze_frame_interval].map((v) =>
    v === undefined ? undefined : Number(routerOSDurationNanos(v)) / 1e6,
  );
  if (times.some((v) => v !== undefined && !Number.isInteger(v)))
    return "Error: Use whole milliseconds for monitor timings.";
  const [windowMs, stepMs, refreshMs] = times;
  if (windowMs && windowMs > (stepMs ?? 1000) * 25)
    return "Error: Choose a shorter duration or a longer interval for at most 25 samples.";
  return { windowMs, stepMs, refreshMs };
}

/** Sample the requested targets and return only the selected metrics. */
export async function readMonitor(
  menu: string,
  input: z.infer<typeof options> & {
    id?: string;
    name?: string;
    interfaces?: string[];
    interface?: string;
  },
  ctx: ToolContext,
  source: "monitor" | "monitor-traffic" | { show: Cmd } = "monitor",
) {
  const operation = typeof source === "string" ? source : "show";
  const a = options.parse(input);
  const { proplist, as_value, duration, interval, freeze_frame_interval } = a;
  const canonical =
    menu === "/interface/wifiwave2"
      ? "/interface/wifi"
      : menu === "/interface/wlan"
        ? "/interface/wireless"
        : menu;
  const dashboard = summaryFields[canonical];
  const spec: (typeof monitorFields)[string] | undefined =
    operation === "show"
      ? dashboard?.operation === "show"
        ? { values: dashboard.values, singleton: true }
        : undefined
      : (operation === "monitor-traffic" ? trafficMonitorFields : monitorFields)[canonical];
  if (!spec) return "Error: Unsupported monitor menu.";
  let id = input.id;
  const interfaces = spec.selector === "interfaces" ? input.interfaces : undefined;
  const name = spec.selector && spec.selector !== "interfaces" ? input[spec.selector] : undefined;
  const allowed = spec.values.split(" ");
  if (
    proplist &&
    (new Set(proplist).size !== proplist.length || proplist.some((k) => !allowed.includes(k)))
  )
    return `Error: Choose distinct public monitor fields from describe_routeros_fields with operation=${operation}.`;
  if (duration ? a.once : a.once === false || interval !== undefined)
    return "Error: Supply duration for interval or once=false. Omit once=true with duration.";
  if (spec.singleton && id !== undefined) return "Error: This menu takes no item ID.";
  if (spec.selector === "interfaces") {
    if (!interfaces?.length || new Set(interfaces).size !== interfaces.length || id !== undefined)
      return "Error: Supply distinct interface names.";
  } else if (spec.selector && (!name?.trim() || id !== undefined))
    return "Error: Supply one exact monitor target name.";
  if (!spec.singleton && !id && !spec.selector) return "Error: A unique item ID is required.";
  const timing = monitorTiming(duration, interval, freeze_frame_interval);
  if (typeof timing === "string") return timing;
  const { windowMs, stepMs, refreshMs } = timing;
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
  // Include names internally to verify each traffic row even for a numeric-only selection.
  const columns =
    interfaces && as_value && proplist && !proplist.includes("name")
      ? ["name", ...proplist]
      : proplist;
  // Dashboard commands already carry the verified Wi-Fi interface selection.
  const cmd = (typeof source === "string" ? new Cmd(`${path} ${operation}`) : source.show)
    .raw(interfaces ? trafficTargets(interfaces) : undefined)
    .opt("numbers", id)
    .raw(duration ? undefined : "once")
    .opt("duration", windowMs && `${windowMs}ms`)
    .opt("interval", stepMs && `${stepMs}ms`)
    .opt("freeze-frame-interval", refreshMs && `${refreshMs}ms`)
    .raw(a.without_paging ? "without-paging" : undefined)
    .raw(as_value ? "as-value" : undefined)
    .opt("proplist", columns?.join(","));
  const failure =
    "Error: RouterOS returned no usable monitor sample. Check the target and advertised fields.";
  // Native JSON can truncate sub-second I/O times and turn long uptimes into dates.
  const read =
    as_value &&
    ((menu === "/disk" && operation === "monitor-traffic") ||
      (menu === "/system/dashboard" && operation === "show"))
      ? new Cmd(`:local sample [${cmd.build()}];`)
          .raw(
            ':foreach key,val in=$sample do={ :if ([:typeof $val]="time") do={ :set ($sample->$key) [:tostr $val] } };',
          )
          .raw(":put [:serialize to=json options=json.no-string-conversion value=$sample]")
          .build()
      : as_value
        ? cmd.jsonResult(true)
        : cmd.build();
  const result = await executeMikrotikCommand(read, ctx, {
    maxMs: 10000 + (windowMs ?? 0),
  }).catch(() => "");
  // A valid L3HW reading can start with "error-code: 0".
  if (!result.trim() || hasConsoleError(result)) return failure;
  if (!as_value) {
    // RouterOS repeats the row comment on each sample, even with proplist.
    const text = proplist ? result.replace(/^[ \t]*;;;[^\r\n]*(?:\r?\n)?/gm, "") : result;
    return text.trim() ? redactSecrets(text) : failure;
  }
  // An empty Wi-Fi dashboard returns [] when there are no configured interfaces.
  if (
    operation === "show" &&
    menu === "/interface/wifi/dashboard" &&
    /^\[\s*\]$/.test(result.trim())
  )
    return "[]";
  return monitorJSON(result, proplist ?? allowed, failure, interfaces);
}

/** Keep only public columns without flattening native lists, booleans or zero counters. */
export function monitorJSON(
  result: string,
  columns: string[],
  failure: string,
  targets?: string[] | "table" | "sparse-table",
) {
  const table = targets === "table" || targets === "sparse-table";
  const interfaces = table ? undefined : targets;
  try {
    const row = z.record(z.string(), z.unknown());
    const raw: unknown = JSON.parse(result);
    const many = table ? Array.isArray(raw) : interfaces && interfaces.length > 1;
    const rows = many ? z.array(row).parse(raw) : [row.parse(raw)];
    if (
      interfaces &&
      (rows.length !== interfaces.length ||
        rows.some((r, i) => {
          const target = interfaces[i]!;
          // RouterOS returns the combined view as *0 without a name.
          if (target === "aggregate") return r[".id"] !== "*0";
          return (
            r.name !== target &&
            !(/^\*[0-9a-f]+$/i.test(target) && target.toUpperCase() === r[".id"])
          );
        }))
    )
      return failure;
    const samples = rows.map((sample) =>
      Object.fromEntries(
        columns.filter((k) => Object.hasOwn(sample, k)).map((k) => [k, sample[k]]),
      ),
    );
    if (table) {
      // Ping may return only the implicit row ID when the caller selects status on a healthy reply.
      if (
        samples.length &&
        samples.every((s) => !Object.keys(s).length) &&
        !(targets === "sparse-table" && rows.every((r) => Object.hasOwn(r, ".id")))
      )
        return failure;
    } else if (samples.some((s) => !Object.keys(s).length)) return failure;
    return JSON.stringify(many ? samples : samples[0], (_, v: unknown) =>
      typeof v === "string" ? redactSecrets(v) : v,
    );
  } catch {
    return failure;
  }
}
