import { z } from "zod";
import { defineLab, bars, label, amount, round } from "./model";
const account = z.object({
  name: label,
  rxGB: amount.nullable(),
  txGB: amount.nullable(),
  includedGB: amount.optional(),
  fixed: amount.optional(),
  perExtraGB: amount.optional(),
  gaps: z.number().int().min(0).optional(),
});
export const cost = defineLab({
  id: "estimate_network_cost",
  title: "Network cost analytics",
  group: "Operations",
  description:
    "Compare decimal GB, remaining allowance and projected bills. Specify observed hours, provider rates and billing period for projections.",
  schema: z.object({
    billing: z.enum(["Outbound", "Combined", "Larger direction"]),
    periodDays: z.number().int().min(1).max(366),
    hours: z.number().positive().max(8784),
    currency: label,
    accounts: z.array(account).min(1).max(256),
  }),
  example: {
    billing: "Outbound",
    periodDays: 30,
    hours: 240,
    currency: "EUR",
    accounts: ["West", "North", "Relay"].map((name, i) => ({
      name,
      rxGB: 700 - i * 88,
      txGB: 330 + i * 97,
      includedGB: 1000,
      fixed: 12,
      perExtraGB: 0.015,
    })),
  },
  analyze({ accounts, hours, periodDays, billing, currency }) {
    const result = accounts.map((a) => {
      const gb =
        billing === "Outbound"
          ? a.txGB
          : a.rxGB === null || a.txGB === null
            ? null
            : billing === "Combined"
              ? a.rxGB + a.txGB
              : Math.max(a.rxGB, a.txGB);
      const projected = gb === null || a.gaps ? null : (gb * periodDays * 24) / hours;
      const price =
        projected !== null &&
        a.fixed !== undefined &&
        a.includedGB !== undefined &&
        a.perExtraGB !== undefined
          ? a.fixed + Math.max(0, projected - a.includedGB) * a.perExtraGB
          : null;
      return {
        name: a.name,
        gb: gb === null ? null : round(gb),
        remaining:
          a.includedGB !== undefined && gb !== null && !a.gaps
            ? round(Math.max(0, a.includedGB - gb))
            : null,
        projected: projected === null ? null : round(projected),
        price: price === null ? null : round(price),
        gaps: a.gaps ?? 0,
      };
    });
    return {
      title: `Projected ${periodDays}-day usage`,
      note: "Linear estimate. Flight Recorder imports have no tariff. Enter rates in Edit inputs. Interfaces may carry overlapping traffic. A counter reset suppresses projections.",
      columns: [
        "Account",
        "Observed GB",
        "Quota left GB",
        "Projected GB",
        `Estimate ${currency}`,
        "Gaps",
      ],
      rows: result.map((r) => [r.name, r.gb, r.remaining, r.projected, r.price, r.gaps]),
      chart: bars(
        result.map((r) => r.name),
        result.map((r) => r.projected),
        "GB",
        "Projection",
      ),
    };
  },
});
