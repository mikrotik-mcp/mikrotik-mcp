import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { pathName, operation, bindings, contract } from "./coverage";
const snapshot = z.object({
  id: z.string().min(1).max(100),
  complete: z.boolean().default(false),
  operations: z.array(operation).max(2000),
});
const diff = (a: string[] = [], b: string[] = []) => a.filter((v) => !b.includes(v));
const input = z.object({
  before: snapshot,
  after: snapshot,
  package_filter: z
    .array(z.string().min(1).max(64))
    .min(1)
    .max(32)
    .optional()
    .describe("Select operations attributed to a package in either supplied inventory"),
  bindings: z.array(contract).max(500).default([]),
  menus: z.array(pathName).max(40).optional(),
});
export const diffRouterosCapabilities = defineTool({
  name: "diff_routeros_capabilities",
  title: "Compare RouterOS capability snapshots",
  description:
    "Compare two supplied command inventories with argument and enum differences. Include complete=true on both only for exhaustive inventories. Otherwise absent commands are unobserved. Optional explicit tool/test bindings supplement generic policy matches.",
  annotations: READ,
  noDevice: true,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, _ctx) {
    const left = new Map(a.before.operations.map((o) => [o.path, o])),
      right = new Map(a.after.operations.map((o) => [o.path, o]));
    if (left.size !== a.before.operations.length || right.size !== a.after.operations.length)
      return "Error: Duplicate command path.";
    const complete = a.before.complete && a.after.complete;
    const changes = [];
    for (const path of new Set([...left.keys(), ...right.keys()])) {
      if (a.menus && !a.menus.some((m) => path.startsWith(`${m}/`))) continue;
      const old = left.get(path),
        next = right.get(path);
      if (
        a.package_filter &&
        ![old?.package, next?.package].some((pkg) => pkg && a.package_filter!.includes(pkg))
      )
        continue;
      const added = diff(next?.arguments, old?.arguments),
        missing = diff(old?.arguments, next?.arguments);
      const enums = Array.from(
        new Set([...Object.keys(old?.enums ?? {}), ...Object.keys(next?.enums ?? {})]),
      ).flatMap((field) => {
        const b = old?.enums?.[field] ?? [],
          c = next?.enums?.[field] ?? [];
        const plus = diff(c, b),
          minus = diff(b, c);
        return plus.length || minus.length ? [{ field, added: plus, missing: minus }] : [];
      });
      if (
        !old ||
        !next ||
        old.package !== next.package ||
        added.length ||
        missing.length ||
        enums.length
      )
        changes.push({
          path,
          package_before: old?.package,
          package_after: next?.package,
          status: !old
            ? "newly observed"
            : !next
              ? complete
                ? "removed"
                : "unobserved"
              : "changed",
          added,
          missing,
          enums,
          bindings: bindings(path, a.bindings).map(({ tool, test }) => ({ tool, test })),
        });
    }
    return JSON.stringify({ before: a.before.id, after: a.after.id, complete, changes });
  },
});
