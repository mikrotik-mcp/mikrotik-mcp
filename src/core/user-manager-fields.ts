import { z } from "zod";
import { scaledValue } from "./routeros-parse";
import { wholeSecondTimer, routerDateTime } from "./schema";
import { routerOSDurationNanos } from "./routeros-time";

/** RouterOS appends B in print detail, including for bit rates. A final hex B is a digit. */
export function managerQuantity(value: string) {
  return scaledValue(/^0x/i.test(value) ? value : value.replace(/B$/, ""));
}

export function isManagerQuantity(key: string) {
  return (
    /^(?:download|transfer|upload)-limit$/.test(key) ||
    /^rate-limit-(?:(?:min|burst|burst-threshold)-)?(?:rx|tx)$/.test(key)
  );
}

const quantity = (max: bigint) => {
  const hint = `Use 0..${max} whole units. RouterOS accepts 1.5M and 1.5MB as 1500000. Supply large values as text.`;
  return z
    .union([z.string(), z.int().min(0).max(Number.MAX_SAFE_INTEGER)])
    .refine((v) => {
      const n = managerQuantity(String(v));
      return n !== undefined && n <= max;
    }, hint)
    .describe(hint);
};
export const managerRate = quantity(4294967295n);
export const managerQuota = quantity(9223372036854775807n);
export const managerTime = wholeSecondTimer("0s");
export const counterInterval = z
  .enum(["disabled", "hourly", "daily", "weekly", "monthly"])
  // The top four uint32 values silently select calendar schedules.
  .or(wholeSecondTimer("0s", 0, 4294967291))
  .describe(
    "Use disabled, hourly, daily, weekly, monthly or 0..4294967291 whole seconds. Zero disables resets.",
  );

const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
/** Compare a local counter schedule without applying the MCP host's time zone. */
export function counterStartText(raw: string) {
  const date = raw.replace(
    /^([a-z]{3})\/(\d\d?)\/(\d{4})/i,
    (_, m: string, d: string, y: string) =>
      `${y}-${String(months.indexOf(m.toLowerCase()) + 1).padStart(2, "0")}-${d.padStart(2, "0")}`,
  );
  return date.length === 10 ? `${date} 00:00:00` : date.length === 16 ? `${date}:00` : date;
}
export const counterStart = z
  .string()
  .refine((v) => routerDateTime.safeParse(counterStartText(v)).success)
  .describe("Use YYYY-MM-DD or mmm/DD/YYYY, optionally followed by HH:MM or HH:MM:SS.");
export const limitationFields = {
  "rate-limit-priority": z
    .preprocess(
      (v) => (typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v),
      z.int().min(0).max(8),
    )
    .describe("Use 0 for default or priority 1..8."),
  "rate-limit-rx": managerRate,
  "rate-limit-tx": managerRate,
  "rate-limit-min-rx": managerRate,
  "rate-limit-min-tx": managerRate,
  "rate-limit-burst-rx": managerRate,
  "rate-limit-burst-tx": managerRate,
  "rate-limit-burst-threshold-rx": managerRate,
  "rate-limit-burst-threshold-tx": managerRate,
  "rate-limit-burst-time-rx": managerTime,
  "rate-limit-burst-time-tx": managerTime,
  "download-limit": managerQuota,
  "upload-limit": managerQuota,
  "transfer-limit": managerQuota,
  "uptime-limit": managerTime,
  "reset-counters-interval": counterInterval,
  "reset-counters-start-time": counterStart,
};

const direct = ["pap", "chap", "mschap1", "mschap2", "eap-tls", "eap-mschap2"];
const inner = ["ttls-pap", "ttls-chap", "ttls-mschap1", "ttls-mschap2", "peap-mschap2"];
function choices(options: string[]) {
  const hint = `Use a comma-separated list from ${options.join(", ")}.`;
  return z
    .string()
    .refine((v) => !v || v.split(",").every((x) => options.includes(x)), hint)
    .describe(hint);
}
export const groupMethods = {
  "allowed-auth-methods": choices([...direct, ...inner.map((v) => `eap-${v}`)]),
  "offered-eap-methods": choices(["tls", "ttls", "peap", "mschap2"]),
  "outer-auths": choices([...direct, "eap-ttls", "eap-peap"]),
  "inner-auths": choices(inner),
};
export const managerDays = choices([
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
]);
export const packetTypes = choices(["access-accept", "access-challenge"]);

/** Older builds require the original flags. On 7.26 reset can silently discard them. */
export function normalizeGroupMethods(
  values: Record<string, string | number | boolean>,
  legacy: boolean,
  editing: boolean,
) {
  const modern =
    values["allowed-auth-methods"] !== undefined || values["offered-eap-methods"] !== undefined;
  if (legacy)
    return modern
      ? "Error: This RouterOS version requires outer-auths and inner-auths."
      : undefined;
  if (values["outer-auths"] === undefined && values["inner-auths"] === undefined) return;
  if (modern || values["copy-from"] !== undefined)
    return "Error: Use the modern group methods for copies or omit the old inner-auths and outer-auths.";
  // Native set preserves the other half of a partial outer/inner edit.
  if (editing) return;
  const outer = groupMethods["outer-auths"].safeParse(values["outer-auths"] ?? "");
  const inside = groupMethods["inner-auths"].safeParse(values["inner-auths"] ?? "");
  if (!outer.success || !inside.success) return "Error: Invalid outer-auths or inner-auths.";
  const methods = outer.data.split(",").filter(Boolean);
  const tunnels = inside.data.split(",").filter(Boolean);
  values["allowed-auth-methods"] = [
    ...methods.filter((x) => direct.includes(x)),
    ...tunnels.map((x) => `eap-${x}`),
  ].join(",");
  values["offered-eap-methods"] = methods
    .filter((x) => x.startsWith("eap-"))
    .map((x) => x.slice(4))
    .join(",");
  delete values["outer-auths"];
  delete values["inner-auths"];
}

export const sessionLimit = z
  .union([
    z.int().min(1).max(2147483647),
    z
      .string()
      .regex(/^[1-9]\d{0,9}$/)
      .refine((v) => Number(v) <= 2147483647),
    z.literal("unlimited"),
  ])
  .describe("Use unlimited or 1 to 2147483647 simultaneous sessions.");

export const profileLimit = sessionLimit
  .or(z.literal("off"))
  .describe(
    "Use off to inherit the user limit, unlimited or 1 to 2147483647 simultaneous sessions.",
  );

const priceHint =
  "Use 0 to 42949672.95 in displayed units, with at most two decimal places and no leading zeros.";
const decimal = /^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/;
export const profilePrice = z
  .union([
    z
      .number()
      .min(0)
      .max(42949672.95)
      .refine((v) => decimal.test(String(v)), priceHint),
    z
      .string()
      .regex(decimal, priceHint)
      .refine((v) => Number(v) <= 42949672.95, priceHint),
  ])
  .describe(priceHint);

const validityHint =
  "Use unlimited or a whole number of seconds from 1 to 4294967295, e.g. 1h30m or 30d.";
export const profileValidity = z
  .string()
  .refine((value) => {
    if (value === "unlimited") return true;
    const ns = routerOSDurationNanos(value);
    // CHR truncates fractional seconds. A subsecond duration becomes unlimited.
    return ns !== null && ns > 0n && ns <= 4294967295000000000n && ns % 1000000000n === 0n;
  }, validityHint)
  .describe(validityHint);

export const profileFields = {
  price: profilePrice,
  validity: profileValidity,
  "override-shared-users": profileLimit,
};
export const userFields = { "shared-users": sessionLimit };

// Only User Manager profile print as-value and raw get use hundredths.
export function profileAmount(raw: unknown) {
  if (
    (typeof raw !== "string" && typeof raw !== "number") ||
    !/^\d{1,10}$/.test(String(raw)) ||
    Number(raw) > 4294967295
  )
    throw new Error("Invalid User Manager profile price.");
  return Number(raw) / 100;
}
