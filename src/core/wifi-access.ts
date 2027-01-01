import { z } from "zod";
import { routerOSDurationNanos } from "./routeros-time";

export const mac = z.string().regex(/^(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/);
export const legacyAnyMac = "00:00:00:00:00:00";

/** Client keys must never be copied to a group or a wildcard rule. */
export function singleWifiClient(address: unknown, mask: unknown) {
  return (
    typeof address === "string" &&
    mac.safeParse(address).success &&
    address !== legacyAnyMac &&
    !(Number.parseInt(address.slice(0, 2), 16) & 1) &&
    (mask === undefined || (typeof mask === "string" && mask.toUpperCase() === "FF:FF:FF:FF:FF:FF"))
  );
}

export const wifiDays = z
  .string()
  .regex(/^(?:sun|mon|tue|wed|thu|fri|sat)(?:,(?:sun|mon|tue|wed|thu|fri|sat))*$/)
  .describe(
    "Comma-separated weekdays, e.g. mon,tue. On Wireless or WiFi before RouterOS 7.21, also supply time.",
  );

const timeHint =
  "Use start-end within 0s..1d in whole seconds, e.g. 08:00-17:30. Wireless, CAPsMAN and pre-7.21 WiFi require weekdays, e.g. 8h-18h,mon,tue.";

/** Prevent RouterOS from carrying invalid minutes or truncating a fractional second. */
function accessClock(value: string) {
  if (value.includes(":") && !/^\d{1,2}:[0-5]?\d(?::[0-5]?\d(?:\.0+)?)?$/.test(value)) return false;
  const nanos = routerOSDurationNanos(value);
  return nanos !== null && nanos <= 86400_000_000_000n && nanos % 1_000_000_000n === 0n;
}

export const wifiAccessTime = z
  .string()
  .refine((value) => {
    const [range, ...days] = value.split(",");
    const clocks = range!.split("-");
    return (
      clocks.length === 2 &&
      clocks.every(accessClock) &&
      (!days.length || wifiDays.safeParse(days.join(",")).success)
    );
  }, timeHint)
  .describe(timeHint);

/** WiFi separated weekdays from the clock range in RouterOS 7.21. */
export function combinedWifiTime(version: { major: number; minor: number } | null | undefined) {
  return !!version && (version.major < 7 || (version.major === 7 && version.minor < 21));
}
