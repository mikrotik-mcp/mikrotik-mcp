/** Isolated routing lab fixtures. A Fantasy rule can populate the forwarding table. */
import { z } from "zod";
import { Cmd, looksLikeError } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { DANGEROUS, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { rowId } from "./_row-operation";
import { cliOptions } from "./_cli-options";
import { inspectArguments } from "./_checked-write";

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
const destination = z.union([z.cidrv4(), z.cidrv6(), z.ipv4(), z.ipv6()]);
function fitsDestination(address: string, prefix: string | number) {
  const width = address.includes(":") ? 128 : 32;
  const [lo, hi = lo] = String(prefix).split("-").map(Number);
  return lo >= Number(address.split("/")[1] ?? width) && hi <= width;
}
const options = cliOptions({
  name: z.string().min(1),
  "dst-address": destination,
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
  offset: unsigned.describe(
    "Route sequence offset. CHR 7.26rc4 accepts this input but omits it from readback. The change may apply without verification.",
  ),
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
      "For isolated labs only. Generated routes may affect forwarding, consume memory and be redistributed. Read /routing/fantasy via read_routeros_table first. Add requires name, dst_address, gateway and count and starts disabled. Edit, reset or remove disabled entries only. Reset keeps the rule disabled and can retain omitted settings. Check the saved fields before enabling. CHR 7.26rc4 does not return offset. Enable requires expected_count from the listing. Changing one of dst_address and prefix_length checks the other on the device. Disable withdraws generated routes. Omit confirm_target to preview locally.",
    inputSchema: {
      action: z.enum(["add", "set", "reset", "enable", "disable", "remove"]),
      id: rowId.optional(),
      disabled: z
        .boolean()
        .optional()
        .describe(
          "Add and reset force true. For set, use false alone with expected_count to enable, or true alone to disable. Other edits require a disabled rule.",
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
      const resetting = action === "reset";
      const fields = options.supplied(a);
      if (a.disabled !== undefined && action !== "set" && !((adding || resetting) && a.disabled))
        return "Error: Use disabled only with set or disabled=true on add or reset.";
      const enabling = action === "enable" || a.disabled === false;
      const disabling =
        action === "disable" || (action === "set" && a.disabled === true && !fields);
      if (enabling && fields) return "Error: Enable separately from route edits.";
      if (!adding && a.copy_from) return "Error: copy_from requires add.";
      if (adding !== (id === undefined))
        return "Error: Supply one stable ID for existing rules only.";
      if (adding && (!a.name || !a.dst_address || !a.gateway || a.count === undefined))
        return "Error: Supply name, dst_address, gateway and count.";
      if (action === "set" && a.disabled === undefined && !fields)
        return "Error: Supply at least one field to update.";
      if (!adding && !resetting && action !== "set" && fields)
        return "Error: Field changes require add, set or reset.";
      if (enabling !== (expected !== undefined))
        return "Error: Only enable requires expected_count.";
      const invalidPrefix = "Error: Generated prefix lengths must fit the destination.";
      if (
        a.dst_address &&
        a.prefix_length !== undefined &&
        !fitsDestination(a.dst_address, a.prefix_length)
      )
        return invalidPrefix;
      const cmd = new Cmd(`${menu} ${action}`).opt("numbers", id);
      cmd.bool("disabled", adding || resetting ? true : a.disabled).opt("copy-from", a.copy_from);
      options.append(cmd, a);
      if (a.seed === "") cmd.set("seed", "");
      const target = JSON.stringify([ctx.device ?? "default", cmd.build(), expected ?? null]);
      const count = expected ?? a.count;
      if (a.confirm_target === undefined)
        return `Preview only. ${count === undefined ? "" : `CHR 7.25.3 route capacity needed: ${count + 1}. `}Confirm with confirm_target: ${target}`;
      if (a.confirm_target !== target) return "Error: Confirm the exact lab and operation.";
      const input: Record<string, unknown> = a;
      const supplied = [...options.names].filter(([key]) => input[key] !== undefined);
      if (resetting) {
        const supported = await inspectArguments("/routing/fantasy/reset", ctx, true);
        if (
          !["numbers", "disabled", ...supplied.map(([, field]) => field)].every((field) =>
            supported?.has(field),
          )
        )
          return "Error: Could not confirm Fantasy reset arguments. No changes made.";
      }
      let retainedAddress: string | undefined;
      let retainedPrefix: string | undefined;
      const check = (key: string, disabled?: boolean, total?: number, verify = false) => {
        const query = new Cmd(`${menu} find where`).set(".id", key);
        if (disabled !== undefined) query.raw("and").bool("disabled", disabled);
        if (total !== undefined) query.raw("and").set("count", total);
        if (retainedAddress) query.raw("and").set("dst-address", retainedAddress);
        if (retainedPrefix === "") query.raw("and !prefix-length");
        else if (retainedPrefix) query.raw("and").set("prefix-length", retainedPrefix);
        if (verify)
          for (const [key, field] of supplied) {
            if (field === "count") continue;
            const value = input[key];
            if (field === "comment" && value === "") query.raw("and !comment");
            else if (typeof value === "boolean") query.raw("and").bool(field, value);
            else if (typeof value === "string" || typeof value === "number")
              query.raw("and").set(field, value);
          }
        return `[:len [${query.build()}]]`;
      };
      if (
        a.copy_from &&
        (await executeMikrotikCommand(`:put ${check(a.copy_from)}`, ctx)).trim() !== "1"
      )
        return "Error: Source missing. Refresh the table.";
      // CHR accepts IPv4 destinations with stale IPv6 prefix ranges, even on reset.
      const source = id ?? a.copy_from;
      if (
        source &&
        (enabling || (a.dst_address === undefined) !== (a.prefix_length === undefined))
      ) {
        const query = new Cmd(":local rule [")
          .raw(menu)
          .raw("get")
          .set("number", source)
          .raw(
            ']; :put ([:tostr ($rule->"dst-address")] . "|" . [:tostr ($rule->"prefix-length")])',
          );
        const parts = (await executeMikrotikCommand(query.build(), ctx)).trim().split("|");
        const [address = "", prefix] = parts;
        if (
          parts.length !== 2 ||
          !destination.safeParse(a.dst_address ?? address).success ||
          prefix === undefined ||
          (a.prefix_length === undefined && prefix !== "" && !range.safeParse(prefix).success)
        )
          return "Error: Could not verify the saved destination and prefix length. No changes made.";
        const effective = a.prefix_length ?? prefix;
        if (effective !== "" && !fitsDestination(a.dst_address ?? address, effective))
          return invalidPrefix;
        if (a.dst_address === undefined) retainedAddress = address;
        if (a.prefix_length === undefined) retainedPrefix = prefix;
      }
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
        `:put ${check(key.data, removing ? undefined : !enabling, count, true)}`,
        ctx,
      );
      if (verified.trim() !== (removing ? "0" : "1"))
        return `Error: State unconfirmed for ${key.data}.${a.offset !== undefined ? " RouterOS may omit offset from readback." : ""} Changes may have applied. Read /routing/fantasy before retrying.`;
      return removing
        ? `Removed Fantasy rule ${key.data}.`
        : `Fantasy rule ${key.data} is ${enabling ? "enabled" : "disabled"}.${resetting ? " Omitted settings can remain unchanged." : ""} Verify generated routes separately.`;
    },
  }),
];
