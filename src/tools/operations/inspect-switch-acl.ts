import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { table, label, report } from "./read";
import { rowId } from "../_row-operation";

const input = z.object({
  table: z.enum(["acl", "policer"]),
  id: rowId.optional(),
  fields: z.array(label).min(1).max(24).optional(),
  limit: z.number().int().min(1).max(128).default(64),
});
export const inspectSwitchAcl = defineTool({
  name: "inspect_switch_acl",
  title: "Inspect hardware switch ACLs",
  description:
    "Read a bounded ACL or policer projection on supporting switch chips. This is the hardware ACL table, distinct from switch rules. Narrow by stable ID when the table exceeds limit. No raw fields or packet payloads.",
  annotations: READ,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, ctx) {
    const allowed =
      a.table === "acl"
        ? "table,src-ports,dst-ports,service-vid,customer-vid,priority,action,ip-protocol,mac-protocol,policer"
        : "name,meter-unit,yellow-rate,red-rate,yellow-action,red-action,green-counter,yellow-counter,red-counter";
    if (a.fields?.some((f) => !allowed.split(",").includes(f)))
      return "Error: Unsupported projection.";
    const path = `/interface ethernet switch acl${a.table === "policer" ? " policer" : ""}`;
    const rows = await table(
      ctx,
      path,
      a.fields?.join(",") ?? allowed,
      a.id ? { ".id": a.id } : {},
      a.limit,
    );
    return rows
      ? report(ctx, { rows })
      : "Error: Unsupported ACL table, unavailable or too many rows.";
  },
});
