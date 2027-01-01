import { z } from "zod";
import { Cmd, quoted } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolContext } from "../core/context";
import { missingLinkFields, routerOSVersion } from "../core/routeros-v6";
import { rowId } from "./_row-operation";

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

/** CHR accepts unique prefixes for both bridge and bond members, even when quoted. */
export async function linkMemberError(
  ctx: ToolContext,
  menu: "/interface/bridge/port" | "/interface/bonding",
  values: Record<string, unknown>,
  unset: string[] = [],
) {
  const missing = missingLinkFields(menu, await routerOSVersion(ctx.device)).find(
    (key) =>
      values[key] !== undefined ||
      values[key.replaceAll("-", "_")] !== undefined ||
      unset.includes(key) ||
      unset.includes(key.replaceAll("-", "_")),
  );
  if (missing) return `Error: This RouterOS version lacks ${missing} on ${menu}.`;
  const refs = menu === "/interface/bridge/port" ? ["bridge", "interface"] : ["slaves", "primary"];
  for (const key of refs) {
    const value = values[key];
    if (value === undefined || (key === "primary" && value === "none")) continue;
    const names = key === "slaves" && typeof value === "string" ? value.split(",") : [value];
    if (new Set(names).size !== names.length) return "Error: Supply each bonding member only once.";
    for (const name of names) {
      if (typeof name !== "string" || !name.trim())
        return `Error: Supply the complete interface name for ${key}.`;
      const selector = rowId.safeParse(name).success ? `.id=${name}` : `name=${quoted(name)}`;
      const cmd =
        key === "interface"
          ? new Cmd(
              `:put ([:len [/interface find where ${selector}]] + [:len [/interface list find where ${selector}]])`,
            )
          : new Cmd(
              key === "bridge"
                ? "/interface bridge print count-only where"
                : "/interface print count-only where",
            ).raw(selector);
      const count = await executeMikrotikCommand(cmd.build(), ctx).catch(() => "");
      if (count.trim() !== "1") return `Error: Supply an exact existing name or ID for ${key}.`;
    }
  }
}
