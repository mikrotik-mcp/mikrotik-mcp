import { z } from "zod";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import {
  Cmd,
  quoted,
  commandUnsupported,
  looksLikeError,
  readBackUnavailable,
} from "../core/routeros";
import { isRouterOS7172, routerOSVersion, printWithRowIds } from "../core/routeros-v6";
import { hostOrNetwork, routerIdFlags, routerIdSelection, routingMatch } from "../core/schema";
import { dedicatedUnset } from "../core/routeros-config-fields";
import { addVerifiedRow, addWithDetails } from "./_create-rule";
import { interfaceNameError, rowId } from "./_row-operation";
import { ruleResolver } from "./_resolve-rule-id";
import { bgpReferenceError } from "./routing-bgp";

const unavailable = "Error: Routing menu not available on this device.";
export const policyWarnings: Record<string, string> = {
  "/routing/id":
    "Repeat id, select-dynamic-id and select-from-vrf to preserve them. Clearing a fixed ID can change the router ID used by routing protocols.",
  "/routing/table":
    "Repeat fib=true to keep installing routes into the forwarding table. An empty reset clears fib.",
  "/routing/rule":
    "Repeat every match condition. An empty reset can retain the action and table while removing all match conditions, broadening the rule. Review the rule before enabling it.",
};
export const policySelector = {
  name: z.string().min(1).describe("Current name from a fresh listing."),
  row_id: rowId
    .optional()
    .describe(
      "Stable .id required when several rows share the same name. The name must also match.",
    ),
};
type Fields = Record<string, string | number | boolean | undefined>;
type Target = { name: string; row_id?: string } | { rule_id: string };
type Path = "/routing id" | "/routing table" | "/routing rule" | "/ip route rule";

function clearable(path: string) {
  return dedicatedUnset[
    path === "/ip route rule" ? "/routing/rule" : path.replaceAll(" ", "/")
  ]!.split(" ");
}

/** Validate policy references and combinations before RouterOS can shorten or discard them. */
export async function policyError(
  ctx: ToolContext,
  path: string,
  fields: Fields,
  unset: string[] = [],
  source?: string,
) {
  const legacy = path === "/ip route rule";
  if (
    fields.name !== undefined &&
    (typeof fields.name !== "string" || !fields.name.trim() || fields.name === "main")
  )
    return "Error: Supply a nonempty name other than main.";
  if (path === "/routing table") return;
  if (path === "/routing id") {
    if (fields.id !== undefined && !z.ipv4().safeParse(fields.id).success)
      return "Error: Supply an IPv4 router ID.";
    if (fields["select-dynamic-id"] !== undefined) {
      const flags = routerIdSelection.safeParse(fields["select-dynamic-id"]);
      if (!flags.success) return "Error: Invalid select-dynamic-id flags.";
      fields["select-dynamic-id"] = flags.data;
    }
    return bgpReferenceError(ctx, { vrf: fields["select-from-vrf"] });
  }
  if (
    (legacy || isRouterOS7172(await routerOSVersion(ctx.device))) &&
    (fields.action === "mangle" ||
      ["chain", "realm", "vrf"].some((k) => fields[k] !== undefined || unset.includes(k)))
  )
    return "Error: RouterOS 6 and 7.17.2 lack mangle, chain, realm and vrf on routing rules.";
  if (legacy && (fields["min-prefix"] !== undefined || unset.includes("min-prefix")))
    return "Error: min-prefix requires RouterOS 7.";
  for (const key of ["src-address", "dst-address"]) {
    const v = fields[key];
    if (v !== undefined && !(legacy ? hostOrNetwork(4) : routingMatch).safeParse(v).success)
      return legacy
        ? "Error: Supply an IPv4 host or aligned network."
        : "Error: Supply a valid host or prefix with zero IPv6 host bits.";
  }
  if (!legacy && fields.table === "")
    return "Error: Supply an exact table name. RouterOS 7 cannot clear table with empty text.";
  if (fields.table !== undefined || fields.realm !== undefined) {
    let action = fields.action;
    if (action === undefined && source) {
      const read = new Cmd(`${path} get`)
        .set("number", rowId.parse(source))
        .set("value-name", "action");
      action = (await executeMikrotikCommand(`:put [${read.build()}]`, ctx)).trim();
      if (looksLikeError(action)) return "Error: Cannot verify the current rule action.";
    }
    if (action && action !== "lookup" && action !== "lookup-only-in-table")
      return "Error: Only lookup actions store table or realm.";
  }
  if (!legacy) {
    for (const name of new Set([
      fields.table === "local" ? undefined : fields.table,
      fields["routing-mark"],
    ])) {
      if (name === undefined) continue;
      const error = await bgpReferenceError(ctx, { "routing-table": name });
      if (error) return error;
    }
  }
  if (typeof fields.interface === "string") return interfaceNameError(ctx, fields.interface);
}

function matchPolicy(cmd: Cmd, path: string, fields: Fields, unset: string[]) {
  for (const key of unset) {
    if (fields[key] === undefined) cmd.raw("and").raw(`([:tostr $"${key}"]="")`);
  }
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || k === "copy-from" || k === "place-before") continue;
    cmd.raw("and");
    if (k === "select-dynamic-id") {
      const flags = String(v).split(",");
      const saved = routerIdFlags.filter((x) => flags.includes(x)).join(";");
      cmd.raw(`([:tostr $"select-dynamic-id"]=${quoted(saved)})`);
    } else if (k === "fib" || k === "vrf") cmd.switch(k, v === true || v === "yes");
    else if (k === "comment" && v === "") cmd.switch(k, false);
    else if (
      path === "/ip route rule" &&
      (k === "src-address" || k === "dst-address") &&
      !String(v).includes("/")
    )
      cmd.set(k, `${v}/32`);
    else if (typeof v === "boolean") cmd.bool(k, v);
    else cmd.set(k, v);
  }
}

/** A reset drops omitted overrides even when it preserves the name or lookup action. */
export async function verifyPolicy(
  ctx: ToolContext,
  path: string,
  id: string,
  fields: Fields,
  unset: string[] = clearable(path),
) {
  const check = new Cmd(`${path} print count-only where`).set(".id", id);
  matchPolicy(check, path, fields, unset);
  if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
    return "Error: Routing change unconfirmed. Inspect the selected row before retrying.";
}

function writeFields(cmd: Cmd, fields: Fields) {
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (key === "vrf" || key === "fib") cmd.switch(key, !!value);
    else if (typeof value === "boolean") cmd.bool(key, value);
    else cmd.set(key, value);
  }
  return cmd;
}

/** Preserve inherited fields on copies and check the new ID and requested insertion point. */
export async function addPolicy(
  ctx: ToolContext,
  path: Path,
  fields: Fields,
  options: { copy_from?: string; place_before?: string },
  builder?: Cmd,
) {
  const error = await policyError(ctx, path, fields, [], options.copy_from);
  if (error) return error;
  const cmd = builder ?? writeFields(new Cmd(`${path} add`), fields);
  if ((path === "/routing table" || path === "/routing id") && !options.copy_from) {
    const added = await addWithDetails(
      path,
      cmd,
      path === "/routing table" ? "Routing table" : "Routing ID",
      ctx,
      (read) => matchPolicy(read, path, fields, []),
    );
    return added.startsWith("Failed") && commandUnsupported(added) ? unavailable : added;
  }
  let before = options.place_before;
  if (before && !rowId.safeParse(before).success) {
    const id = await ruleResolver(path)(before, ctx);
    if (!id) return "Error: Insertion point missing. Refresh the table.";
    before = id;
  }
  return addVerifiedRow(
    path,
    cmd,
    ctx,
    { copy_from: options.copy_from, place_before: before },
    (id) => verifyPolicy(ctx, path, id, fields, []),
  );
}

/** Resolve one static row before editing, toggling or removing it, even with duplicate names. */
export async function changePolicy(
  ctx: ToolContext,
  path: Path,
  target: Target,
  fields?: Fields,
  clear: string[] = [],
) {
  if ("name" in target && target.name === "main")
    return "Error: The main routing entry is reserved.";
  const unset = clear.map((k) => k.replaceAll("_", "-"));
  const allowed = clearable(path);
  if (fields) {
    for (const k of allowed)
      if (fields[k] === "") {
        unset.push(k);
        delete fields[k];
      }
    if (
      new Set(unset).size !== unset.length ||
      unset.some((k) => !allowed.includes(k) || fields[k] !== undefined)
    )
      return "Error: Use distinct supported unset fields without also setting them.";
    if (!unset.length && !Object.values(fields).some((v) => v !== undefined))
      return "No updates specified.";
    const error = await policyError(
      ctx,
      path,
      fields,
      unset,
      "rule_id" in target ? target.rule_id : undefined,
    );
    if (error) return error;
  }
  let id = "rule_id" in target ? target.rule_id : target.row_id;
  if (!id && "name" in target) {
    const find = new Cmd(`${path} find where`).set("name", target.name).raw("and !dynamic");
    const result = await executeMikrotikCommand(`:put [${find.build()}]`, ctx);
    if (commandUnsupported(result)) return unavailable;
    id = rowId.safeParse(result.trim()).data;
  } else if (id) {
    const check = new Cmd(`${path} print count-only where`).set(".id", id);
    if ("name" in target) check.raw("and").set("name", target.name).raw("and !dynamic");
    else check.raw("and !default and !dynamic");
    const count = await executeMikrotikCommand(check.build(), ctx);
    if (commandUnsupported(count)) return unavailable;
    if (count.trim() !== "1")
      return "Error: Expected one editable routing entry. Refresh the list.";
  }
  if (!id)
    return "Error: Expected exactly one routing entry. Supply row_id and name for duplicates.";
  if (fields?.name !== undefined) {
    const conflict = new Cmd(`${path} print count-only where`)
      .set("name", fields.name)
      .raw(`and .id!=${rowId.parse(id)}`);
    if ((await executeMikrotikCommand(conflict.build(), ctx)).trim() !== "0")
      return "Error: Duplicate or unverified destination name.";
  }
  const cmd = new Cmd(path + (fields ? " set" : " remove")).set("numbers", id);
  if (fields) writeFields(cmd, fields).unset(unset);
  const result = await executeMikrotikCommand(cmd.build(), ctx);
  if (looksLikeError(result))
    return "Error: RouterOS rejected the routing change. Review the selected row.";
  if (!fields) {
    const count = new Cmd(`${path} print count-only where`).set(".id", id);
    return (await executeMikrotikCommand(count.build(), ctx).catch(() => "")).trim() === "0"
      ? "Routing entry removed successfully."
      : "Error: Removal unconfirmed. Refresh the list.";
  }
  if (fields.name !== undefined)
    return (
      (await verifyPolicy(ctx, path, id, fields, unset)) ?? `Routing rename verified on ${id}.`
    );
  const read = new Cmd(`${path} print detail show-ids where`).set(".id", id);
  matchPolicy(read, path, fields, unset);
  const details = await executeMikrotikCommand(await printWithRowIds(read.build(), ctx), ctx).catch(
    () => "",
  );
  if (
    readBackUnavailable(details) ||
    details.match(/^[ \t]*(\*[\dA-F]+)\s/im)?.[1]?.toUpperCase() !== id.toUpperCase()
  )
    return "Error: Routing change unconfirmed. Inspect the selected row before retrying.";
  return `Routing entry updated successfully:\n\n${details}`;
}
