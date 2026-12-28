import { z } from "zod";
import { parseKeyValues, parseRouterosDate } from "../core/routeros-parse";
import { routerOSDurationSeconds } from "../core/routeros-time";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolContext } from "../core/context";

function dateMs(value: string) {
  const iso = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso)
    return parseRouterosDate(`${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`);
  return /^[a-z]{3}\/\d{1,2}\/\d{4}$/i.test(value) ? parseRouterosDate(value) : null;
}

function clockSeconds(value: string) {
  if (/^\d+$/.test(value)) return Number(value);
  const local = value.match(/^(\d{1,2}):(\d{1,2})(?::(\d{1,2})(\.\d+)?)?$/);
  if (local)
    return routerOSDurationSeconds(
      `${local[1]}:${local[2].padStart(2, "0")}:${(local[3] ?? "0").padStart(2, "0")}${local[4] ?? ""}`,
    );
  return routerOSDurationSeconds(value);
}

export const clockDate = z
  .string()
  .trim()
  .max(12)
  .refine((v) => {
    const date = dateMs(v);
    return date !== null && date >= 0 && date <= Date.UTC(2038, 0, 19);
  }, "Use a real calendar date from 1970-01-01 through 2038-01-19.")
  .describe(
    "Local YYYY-MM-DD or legacy mmm/DD/YYYY. RouterOS ignores instants after 2038-01-19 03:14:07 UTC.",
  );
export const clockTime = z
  .string()
  .trim()
  .max(32)
  .refine((v) => {
    const seconds = clockSeconds(v);
    return seconds !== null && seconds >= 0 && seconds < 86400;
  }, "Expected a local time within one day.")
  .describe("Local HH:MM:SS, e.g. 13:45:00.");
export const clockZone = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .describe("Case-sensitive time zone, e.g. Europe/Riga or manual.");

export async function clockDateError(date: string, ctx: ToolContext) {
  const build = parseRouterosDate(
    (await executeMikrotikCommand(":put [/system resource get build-time]", ctx)).trim(),
  );
  if (build === null) return "Error: Cannot verify the installed RouterOS build time.";
  // The target uses local time, while build-time is independent of the selected zone.
  if (dateMs(date)! + 86400000 + 12 * 3600000 <= build)
    return "Error: Date precedes the installed RouterOS build.";
}

export function clockMatches(
  raw: string,
  expected: {
    date?: string;
    time?: string;
    time_zone_name?: string;
    time_zone_autodetect?: boolean;
  },
  elapsedMs: number,
) {
  const values = parseKeyValues(raw);
  if (expected.time_zone_name !== undefined && values["time-zone-name"] !== expected.time_zone_name)
    return false;
  if (
    expected.time_zone_autodetect !== undefined &&
    values["time-zone-autodetect"] !== (expected.time_zone_autodetect ? "yes" : "no")
  )
    return false;
  if (expected.date && dateMs(values.date ?? "") !== dateMs(expected.date)) return false;
  if (expected.time) {
    const actual = clockSeconds(values.time ?? "");
    const target = clockSeconds(expected.time);
    if (
      actual === null ||
      target === null ||
      (actual - target + 86400) % 86400 > Math.ceil(elapsedMs / 1000) + 1
    )
      return false;
  }
  return true;
}
