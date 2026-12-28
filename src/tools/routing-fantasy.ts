/** Isolated routing lab fixtures. A Fantasy rule can populate the forwarding table. */
import { z } from "zod";
import { Cmd, looksLikeError } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { DANGEROUS, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { rowId } from "./_row-operation";
import { cliOptions } from "./_cli-options";

const menu = "/routing fantasy";
const unsigned = z.number().int().min(0).max(4294967295);
const range = z.union([
  unsigned,
  z
    .string()
    .regex(/^\d{1,10}(?:-\d{1,10})?$/)
    .refine((v) => {
      const [lo, hi = lo] = v.split("-").map(Number);
      return lo <= hi && hi <= 4294967295;
    }, "Expected a single unsigned integer or an ascending range."),
]);
const options = cliOptions({
  name: z.string().min(1),
  "dst-address": z.union([z.cidrv4(), z.cidrv6(), z.ipv4(), z.ipv6()]),
  "prefix-length": range.refine((v) => Number(String(v).split("-").at(-1)) <= 128),
  gateway: z.string().trim().min(1).describe("RouterOS gateway address or interface name."),
  scope: range,
  "target-scope": range,
  "instance-id": range,
  "dealer-id": range,
  seed: z.string(),
  count: unsigned.describe(
    "RouterOS count argument. CHR 7.25.3 can generate count + 1 routes, including one when count=0.",
  ),
  offset: unsigned,
  "priv-offs": range,
  "priv-size": range,
  "use-hold": z.boolean(),
  comment: z.string(),
});
export const routingFantasyTools: ToolModule = [
  defineTool({
    name: "manage_fantasy_routes",
    title: "Manage a RouterOS Fantasy Test Route Generator",
    annotations: DANGEROUS,
    description:
      "For isolated labs only. Generated routes may affect forwarding, consume memory and be redistributed. Read /routing/fantasy via read_routeros_table first. Add requires name, dst_address, gateway and count and starts disabled. Edit or remove disabled entries only. Enable requires expected_count from the listing. Disable withdraws generated routes. Omit confirm_target to preview locally.",
    inputSchema: {
      action: z.enum(["add", "set", "enable", "disable", "remove"]),
      id: rowId.optional(),
      disabled: z
        .boolean()
        .optional()
        .describe(
          "Add accepts true only. For set, use false alone with expected_count to enable, or true alone to disable. Other edits require a disabled rule.",
        ),
      copy_from: rowId
        .optional()
        .describe("Copy a stable source ID into a new disabled lab entry."),
      ...options.schema,
      expected_count: unsigned
        .optional()
        .describe("Current count value to verify before enabling."),
      confirm_target: z
        .string()
        .optional()
        .describe(
          "Repeat the exact target from the local preview after checking routing isolation and capacity.",
        ),
    },
    async handler(a, ctx) {
      const { action, id, expected_count: expected } = a;
      const adding = action === "add";
      const fields = options.supplied(a);
      if (a.disabled !== undefined && action !== "set" && !(adding && a.disabled))
        return "Error: Use disabled only with set or disabled=true on add.";
      const enabling = action === "enable" || a.disabled === false;
      const disabling = action === "disable" || (!adding && a.disabled === true && !fields);
      if (enabling && fields) return "Error: Enable separately from route edits.";
      if (!adding && a.copy_from) return "Error: copy_from requires add.";
      if (adding !== (id === undefined))
        return "Error: Supply one stable ID for existing rules only.";
      if (adding && (!a.name || !a.dst_address || !a.gateway || a.count === undefined))
        return "Error: Supply name, dst_address, gateway and count.";
      if (action === "set" && a.disabled === undefined && !fields)
        return "Error: Supply at least one field to update.";
      if (!adding && action !== "set" && fields) return "Error: Field changes require add or set.";
      if (enabling !== (expected !== undefined))
        return "Error: Only enable requires expected_count.";
      if (a.dst_address && a.prefix_length !== undefined) {
        const width = a.dst_address.includes(":") ? 128 : 32;
        const [lo, hi = lo] = String(a.prefix_length).split("-").map(Number);
        if (lo < Number(a.dst_address.split("/")[1] ?? width) || hi > width)
          return "Error: Generated prefix lengths must fit the destination.";
      }
      const cmd = new Cmd(`${menu} ${action}`).opt("numbers", id);
      cmd.bool("disabled", adding ? true : a.disabled).opt("copy-from", a.copy_from);
      options.append(cmd, a);
      const target = JSON.stringify([ctx.device ?? "default", cmd.build(), expected ?? null]);
      const count = expected ?? a.count;
      if (a.confirm_target === undefined)
        return `Preview only. ${count === undefined ? "" : `CHR 7.25.3 route capacity needed: ${count + 1}. `}Confirm with confirm_target: ${target}`;
      if (a.confirm_target !== target) return "Error: Confirm the exact lab and operation.";
      const check = (key: string, disabled?: boolean, total?: number) => {
        const query = new Cmd(`${menu} find where`).set(".id", key);
        if (disabled !== undefined) query.raw("and").bool("disabled", disabled);
        if (total !== undefined) query.raw("and").set("count", total);
        return `[:len [${query.build()}]]`;
      };
      if (
        a.copy_from &&
        (await executeMikrotikCommand(`:put ${check(a.copy_from)}`, ctx)).trim() !== "1"
      )
        return "Error: Source missing. Refresh the table.";
      const write = adding
        ? new Cmd(":put").raw(`[${cmd.build()}]`)
        : new Cmd(`:if (${check(id!, !disabling, expected)} = 1) do={`)
            .raw(cmd.build())
            .raw('; :put "changed" } else={ :put "skipped" }');
      const reply = (await executeMikrotikCommand(write.build(), ctx)).trim();
      if (reply === "skipped")
        return "Skipped. Rule missing or state or count changed. Read the table again.";
      if (looksLikeError(reply)) return "Error: RouterOS rejected the Fantasy change.";
      const key = rowId.safeParse(adding ? reply : id);
      if (!key.success || (!adding && reply !== "changed"))
        return "Error: Unconfirmed change. Inspect the rule before retrying.";
      const removing = action === "remove";
      const verified = await executeMikrotikCommand(
        `:put ${check(key.data, removing ? undefined : !enabling, count)}`,
        ctx,
      );
      if (verified.trim() !== (removing ? "0" : "1"))
        return "Error: State unconfirmed. Read /routing/fantasy before retrying.";
      return removing
        ? `Removed Fantasy rule ${key.data}.`
        : `Fantasy rule ${key.data} is ${enabling ? "enabled" : "disabled"}. Verify generated routes separately.`;
    },
  }),
];
