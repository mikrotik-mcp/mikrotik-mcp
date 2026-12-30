import { z } from "zod";

export const exportFilters = {
  path: z
    .union([z.string().min(1), z.array(z.string().min(1)).min(1)])
    .optional()
    .describe(
      "Menu paths, comma-separated or as a list. Prefix exclusions with !. Within a section use relative paths or include the full section prefix. With where, select one table.",
    ),
  where: z
    .array(
      z.strictObject({
        field: z.string().regex(/^(?:[A-Za-z0-9][A-Za-z0-9./-]*|\.id)$/),
        value: z.union([z.string(), z.number().finite(), z.boolean()]),
      }),
    )
    .min(1)
    .optional()
    .describe(
      "Exact field matches joined with AND. Select one table with section or path, e.g. /ip/firewall/address-list with list=mylist. Requires child menu inspection to exclude submenus. Root and multi-menu filters are rejected.",
    ),
};
