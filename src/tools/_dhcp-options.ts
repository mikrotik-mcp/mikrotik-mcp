import type { ToolContext } from "../core/context";
import { Cmd, quoted } from "../core/routeros";
import { rowId } from "../core/routeros-menus";
import { executeMikrotikCommand } from "../core/connector";

const v4 = "/ip dhcp-server option";
const v6 = "/ipv6 dhcp-server option";
const network = { "dhcp-option": [v4], "dhcp-option-set": [`${v4} sets`] };
const binding = { "dhcp-option": [v6, `${v6} sets`] };
const menus: Readonly<Record<string, Record<string, string[]>>> = {
  "/ip/dhcp-server/option/sets": { options: [v4] },
  "/ipv6/dhcp-server/option/sets": { options: [v6] },
  "/ip/dhcp-server": { "dhcp-option-set": network["dhcp-option-set"] },
  "/ip/dhcp-server/network": network,
  "/ip/dhcp-server/lease": network,
  "/ipv6/dhcp-server": binding,
  "/ipv6/dhcp-server/binding": binding,
  "/ip/dhcp-client": { "dhcp-options": ["/ip dhcp-client option"] },
  "/ipv6/dhcp-client": { "dhcp-options": ["/ipv6 dhcp-client option"] },
  "/ipv6/dhcp-relay": { "dhcp-options": ["/ipv6 dhcp-relay option"] },
};

export const dhcpOptionHint =
  "Use complete option names or stable IDs in order. An empty list clears the assignment.";
export const dhcpSetHint =
  "Use one exact option set name or stable ID. Use none to clear unless a set has that name.";

export function dhcpAssignment(menu: string, key: string) {
  const fields = menus[menu];
  return fields && Object.hasOwn(fields, key) ? fields[key] : undefined;
}

/** Resolve every reference in one request. A DHCPv6 option and a set may share a name. */
export async function resolveDhcpAssignment(
  ctx: ToolContext,
  paths: string[],
  key: string,
  value: unknown,
) {
  const single = key === "dhcp-option-set";
  const items = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value === ""
        ? []
        : value.split(",").map((s) => s.trim())
      : null;
  if (
    !items ||
    (single && items.length !== 1) ||
    items.some((s) => typeof s !== "string" || !s.trim() || /[,\r\n\0]/.test(s))
  )
    return;
  if (!items.length) return { ids: "", names: "" };
  const read = new Cmd(`:foreach wanted in={${items.map(quoted).join(";")}} do={`);
  for (const path of paths) {
    const find = new Cmd(`${path} find where`);
    const get = new Cmd(`${path} get`).raw("number=$ref").set("value-name", "name");
    read
      .raw(
        `:local found; :if ([:pick $wanted 0 1]="*") do={ :set found [${find.build()} .id=$wanted] } else={ :set found [${find.build()} ([:tostr $"name"]=$wanted)] };`,
      )
      .raw(`:foreach ref in=$found do={ :put ([:tostr $ref] . "|" . [${get.build()}]) };`);
  }
  const reply = await executeMikrotikCommand(read.raw(':put "end" }').build(), ctx).catch(() => "");
  if (single && value === "none")
    return reply.trim() === "end" ? { ids: "none", names: "none" } : undefined;
  const lines = reply.trim().split(/\r?\n/);
  if (lines.length !== 2 * items.length) return;
  const ids: string[] = [],
    names: string[] = [];
  for (const [i, wanted] of items.entries()) {
    const pair = /^(\*[\da-f]+)\|([^,\r\n]+)$/i.exec(lines[i * 2]!);
    if (!pair || lines[i * 2 + 1] !== "end") return;
    const [, id, name] = pair;
    if (rowId.test(wanted) ? wanted.toUpperCase() !== id!.toUpperCase() : wanted !== name) return;
    ids.push(id!);
    names.push(name!);
  }
  if (key === "options" && new Set(ids).size !== ids.length) return;
  return { ids: ids.join(","), names: names.join(",") };
}

/** Dedicated tools use snake case. Only explicitly supplied assignments override router defaults. */
export async function addDhcpAssignments(
  ctx: ToolContext,
  cmd: Cmd,
  menu: string,
  input: Record<string, unknown>,
) {
  for (const [key, paths] of Object.entries(menus[menu.replaceAll(" ", "/")] ?? {})) {
    const value = input[key.replaceAll("-", "_")];
    if (value === undefined) continue;
    const resolved = await resolveDhcpAssignment(ctx, paths, key, value);
    if (!resolved)
      return `Error: Cannot resolve ${key}. ${key === "dhcp-option-set" ? dhcpSetHint : dhcpOptionHint}`;
    cmd.set(key, resolved.ids);
  }
}

/** Older releases compare comma-separated option references as a single name. */
export function dhcpAssignmentCondition(
  menu: string,
  field: string,
  value: string,
  operator: string,
) {
  if (!dhcpAssignment(menu, field)) return;
  const ref = `$"${field}"`;
  if (field === "dhcp-option-set") {
    if (operator === "=" || operator === "!=")
      return `([:tostr ${ref}]${operator}${quoted(value === "none" ? "" : value)})`;
    return;
  }
  if (operator === "contains")
    return `([:typeof [:find [:toarray ${ref}] ${quoted(value)}]]="num")`;
  if (operator === "=" || operator === "!=")
    return `([:tostr [:toarray ${ref}]]${operator}${quoted(
      value
        .split(",")
        .map((s) => s.trim())
        .join(";"),
    )})`;
}
