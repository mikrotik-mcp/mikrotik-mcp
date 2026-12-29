import { z } from "zod";
import { routerOSDurationNanos } from "./routeros-time";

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
