import { z } from "zod";

export const exportFilters = {
  path: z
    .union([z.string().min(1), z.array(z.string().min(1)).min(1)])
    .optional()
    .describe(
      "Menu paths as a list or comma-separated string. Prefix exclusions with !, e.g. /ip/firewall,!/ip/firewall/nat",
    ),
  where: z
    .array(
      z.strictObject({
        field: z.string().regex(/^(?:[a-z0-9][a-z0-9.-]*|\.id)$/),
        value: z.union([z.string(), z.number().finite(), z.boolean()]),
      }),
    )
    .min(1)
    .optional()
    .describe("Exact field matches joined with AND, e.g. list=mylist for an address list"),
};
