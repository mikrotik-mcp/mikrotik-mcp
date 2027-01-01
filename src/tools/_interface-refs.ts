import { z } from "zod";
import { Cmd, looksLikeError, quoted } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolContext } from "../core/context";
import { missingLinkFields, routerOSVersion } from "../core/routeros-v6";
import type { LinkMenu } from "../core/routeros-v6";
import { resolveSingleRowId, rowId } from "./_row-operation";

/** Resolve each exact interface or list to its ID for writes and its name for verification. */
export async function resolveInterfaceRefs(ctx: ToolContext, value: string) {
  const wanted = value
    .split(",")
    .map((item) => (rowId.safeParse(item).success ? item.toUpperCase() : item));
  const read = new Cmd(
    `:local wanted {${wanted.map(quoted).join(";")}}; :local found [:toarray ""];`,
  )
    .raw(
      ':foreach row in=([/interface print as-value proplist=name],[/interface list print as-value proplist=name]) do={ :local id [:tostr ($row->".id")]; :local n ($row->"name");',
    )
    .raw(
      ':if (([:typeof [:find $wanted $id]]="num") || ([:typeof [:find $wanted $n]]="num")) do={ :set ($found->$id) $n } }; :put [:serialize to=json options=json.no-string-conversion value=$found]',
    );
  try {
    const found = z
      .record(rowId, z.string().regex(/^[^,]+$/))
      .parse(JSON.parse(await executeMikrotikCommand(read.build(), ctx)));
    const rows = Object.entries(found);
    const ids: string[] = [],
      names: string[] = [];
    for (const entry of wanted) {
      const matches = rows.filter(([id, name]) => id === entry || name === entry);
      if (matches.length !== 1) return;
      ids.push(matches[0]![0]);
      names.push(matches[0]![1]);
    }
    return { ids: ids.join(","), names: names.join(",") };
  } catch {
    return undefined;
  }
}

export const routingInterfaces = z
  .string()
  .regex(/^(?:\s*[^,\s][^,]*(?:,\s*[^,\s][^,]*)*)?$/)
  .refine((value) => !value.includes("\0"))
  .describe(
    "Comma-separated exact interface names, interface list names or stable IDs. An empty string selects no interfaces.",
  );

/** Keep the requested order and prevent RouterOS from expanding abbreviated interface names. */
export function resolveRoutingInterfaces(ctx: ToolContext, value: string) {
  if (value === "") return { ids: "", names: "" };
  return resolveInterfaceRefs(
    ctx,
    value
      .split(",")
      .map((s) => s.trim())
      .join(","),
  );
}

/** Confirm the saved parent and ordered interface names without reading authentication fields. */
export async function verifyRoutingTemplate(
  ctx: ToolContext,
  path: string,
  id: string,
  key: "area" | "instance",
  parent: string,
  names: string,
) {
  const read = new Cmd(`${path} print as-value proplist=${key},interfaces where`)
    .set(".id", id)
    .jsonResult(true);
  try {
    const rows = JSON.parse(await executeMikrotikCommand(read, ctx));
    if (
      Array.isArray(rows) &&
      rows.length === 1 &&
      // CHR 7.17.2 returns lowercase hex from add and uppercase from print.
      typeof rows[0]?.[".id"] === "string" &&
      rows[0][".id"].toUpperCase() === id.toUpperCase() &&
      rows[0][key] === parent &&
      Array.isArray(rows[0].interfaces) &&
      rows[0].interfaces.join(",") === names
    )
      return;
  } catch {
    // A failed read does not mean the add failed.
  }
  return `Error: Routing template ${id} added but membership is unconfirmed. Inspect before retrying.`;
}

export type BondMembers = Partial<Record<"slaves" | "primary", { ids: string; names: string }>>;

/** CHR accepts unique prefixes for both bridge and bond members, even when quoted. */
export async function linkMemberError(
  ctx: ToolContext,
  menu: LinkMenu,
  values: Record<string, unknown>,
  unset: string[] = [],
  members: BondMembers = {},
) {
  const version = await routerOSVersion(ctx.device);
  if (
    menu === "/interface/bridge/mdb" &&
    version &&
    (version.major === 6 || (version.major === 7 && version.minor < 7))
  )
    return "Error: Static bridge MDB entries require RouterOS 7.7 or later.";
  const missing = missingLinkFields(menu, version).find(
    (key) =>
      values[key] !== undefined ||
      values[key.replaceAll("-", "_")] !== undefined ||
      unset.includes(key) ||
      unset.includes(key.replaceAll("-", "_")),
  );
  if (missing) return `Error: This RouterOS version lacks ${missing} on ${menu}.`;
  const vrrp = menu === "/interface/vrrp";
  if (vrrp && Number(values.priority) === 255 && version?.major !== 6)
    return "Error: Use VRRP priority 1..254. Priority 255 requires a confirmed RouterOS 6 device.";
  const vlan = menu === "/interface/bridge/vlan";
  const refs = {
    "/interface/bridge/vlan": ["bridge", "tagged", "untagged", "mvrp-forbidden"],
    "/interface/bridge/port": ["bridge", "interface"],
    "/interface/bridge/host": ["bridge", "interface"],
    "/interface/bridge/mdb": ["bridge", "interface"],
    "/interface/bonding": ["slaves", "primary"],
    "/interface/vlan": ["interface"],
    "/interface/macvlan": ["interface"],
    "/interface/vrrp": ["interface", "group-authority", "group-master"],
  }[menu];
  for (const key of refs) {
    const value = values[key] ?? values[key.replaceAll("-", "_")];
    const vlanMembers = vlan && key !== "bridge";
    const authority = key === "group-authority" || key === "group-master";
    if (authority && (value === "self" || value === "none")) continue;
    if (
      value === undefined ||
      (key === "primary" && value === "none") ||
      (vlanMembers && value === "")
    )
      continue;
    const multiple =
      vlanMembers || key === "slaves" || (key === "interface" && menu === "/interface/bridge/mdb");
    const names = multiple && typeof value === "string" ? value.split(",") : [value];
    if (new Set(names).size !== names.length)
      return `Error: Supply each member of ${key} only once.`;
    const allowList =
      (key === "interface" && menu === "/interface/bridge/port") ||
      (vlanMembers &&
        (!version || version.major > 7 || (version.major === 7 && version.minor >= 17)));
    const ids: string[] = [],
      resolved: string[] = [];
    for (const name of names) {
      if (typeof name !== "string" || !name.trim())
        return `Error: Supply the complete interface name for ${key}.`;
      if (key === "slaves" || key === "primary") {
        const byId = rowId.safeParse(name).success;
        const id = await resolveSingleRowId(
          "/interface",
          "name",
          byId ? undefined : name,
          byId ? name : undefined,
          ctx,
        );
        if (!id) return `Error: Supply an exact existing name or ID for ${key}.`;
        const actual = byId
          ? (
              await executeMikrotikCommand(
                new Cmd(":put [/interface get").set("number", id).raw("value-name=name]").build(),
                ctx,
              )
            ).trim()
          : name;
        if (!actual || /[,;\r\n]/.test(actual) || looksLikeError(actual))
          return "Error: Cannot verify the bond member name.";
        if (ids.includes(id)) return "Error: Supply each member of slaves only once.";
        ids.push(id);
        resolved.push(actual);
        continue;
      }
      const selector = rowId.safeParse(name).success ? `.id=${name}` : `name=${quoted(name)}`;
      const cmd = allowList
        ? new Cmd(
            `:put ([:len [/interface find where ${selector}]] + [:len [/interface list find where ${selector}]])`,
          )
        : new Cmd(
            key === "bridge"
              ? "/interface bridge print count-only where"
              : authority
                ? "/interface vrrp print count-only where"
                : "/interface print count-only where",
          ).raw(selector);
      const count = await executeMikrotikCommand(cmd.build(), ctx).catch(() => "");
      if (count.trim() !== "1") return `Error: Supply an exact existing name or ID for ${key}.`;
    }
    if (key === "slaves" || key === "primary")
      members[key] = { ids: ids.join(","), names: resolved.join(",") };
  }
  if (members.primary) {
    if (members.slaves && !members.slaves.ids.split(",").includes(members.primary.ids))
      return "Error: The primary interface must be one of the bond slaves.";
    if (
      values.mode !== undefined &&
      (typeof values.mode !== "string" ||
        !["active-backup", "balance-tlb", "balance-alb"].includes(values.mode))
    )
      return "Error: A primary member requires active-backup, balance-tlb or balance-alb.";
  }
}
