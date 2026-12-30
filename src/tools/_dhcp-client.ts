import type { ToolContext } from "../core/context";
import {
  Cmd,
  extractCreatedId,
  hasConsoleError,
  looksLikeError,
  isEmpty,
  readBackUnavailable,
} from "../core/routeros";
import { rowId } from "../core/routeros-menus";
import { legacyPrint, routerOSVersion } from "../core/routeros-v6";
import { executeMikrotikCommand } from "../core/connector";
import { redactSecrets } from "../utils";
import { dhcpPrintFields } from "./_terse";
import { copyDhcpRow } from "./_checked-write";
import { dhcpInterfaceCondition, resolveSingleRowId } from "./_row-operation";

type ClientMenu = "/ip dhcp-client" | "/ipv6 dhcp-client";
const label = (menu: ClientMenu) => (menu === "/ip dhcp-client" ? "DHCP client" : "DHCPv6 client");

/** Limit detail and write receipts to the same public fields as the list tools. */
async function details(menu: ClientMenu, ctx: ToolContext, name?: string, id?: string) {
  const version = await routerOSVersion(ctx.device);
  const fields = dhcpPrintFields(menu, version);
  const print = new Cmd(`${menu} print detail show-ids`);
  if (version?.major !== 6) print.set("proplist", fields);
  print.raw("where");
  if (id) print.set(".id", id);
  if (name !== undefined) {
    if (id) print.raw("and");
    print.raw(dhcpInterfaceCondition(name));
  }
  const cmd = print.build();
  const raw = await executeMikrotikCommand(
    version?.major === 6 ? legacyPrint(cmd, `.id,${fields}`) : cmd,
    ctx,
  );
  if (hasConsoleError(raw)) return;
  if (id && !isEmpty(raw)) {
    const actual = raw.match(/^[ \t]*(?:\.id=)?(\*[\dA-F]+)(?=[;\s]|$)/im)?.[1];
    if (actual?.toUpperCase() !== id.toUpperCase()) return;
  }
  return redactSecrets(raw);
}

export async function getClient(menu: ClientMenu, ctx: ToolContext, target: string) {
  const byId = menu === "/ipv6 dhcp-client" && rowId.test(target);
  const result = await details(menu, ctx, byId ? undefined : target, byId ? target : undefined);
  if (result === undefined) return `Error: Could not read ${label(menu)}.`;
  return isEmpty(result)
    ? `${label(menu)} '${target}' not found.`
    : `${label(menu).toUpperCase()} DETAILS:\n\n${result}`;
}

/** A unique abbreviation is accepted even by add. Check the destination by name before adding or copying. */
export async function addClient(
  menu: ClientMenu,
  ctx: ToolContext,
  cmd: Cmd,
  input: { interface: string; copy_from?: string; disabled?: boolean; script?: string },
) {
  const exists = new Cmd("/interface print count-only where").set("name", input.interface);
  if (!input.interface.trim() || (await executeMikrotikCommand(exists.build(), ctx)).trim() !== "1")
    return "Error: Expected one existing destination interface. Use the complete name.";
  if (input.copy_from) return copyDhcpRow(menu, cmd, ctx, input, input.script);
  const result = await executeMikrotikCommand(`:put [${cmd.build()}]`, ctx);
  const client = label(menu);
  if (looksLikeError(result) || hasConsoleError(result))
    return `Failed to add ${client}. Check the script and client settings.`;
  const id = extractCreatedId(result);
  if (!id) return `Error: ${client} creation unverified. Inspect the interface before retrying.`;
  const saved = await details(menu, ctx, input.interface, id).catch(() => undefined);
  return !saved || readBackUnavailable(saved)
    ? `Error: ${client} ${id} added but read-back unverified. Do not retry creation.`
    : `${client} added successfully (.id=${id}):\n\n${saved}`;
}

/** Resolve one row once so another matching client cannot join a pending operation. */
export async function changeClient(
  menu: ClientMenu,
  ctx: ToolContext,
  target: string,
  op: "renew" | "release" | "remove",
) {
  const byId = menu === "/ipv6 dhcp-client" && rowId.test(target);
  const id = await resolveSingleRowId(
    menu,
    "interface",
    byId ? undefined : target,
    byId ? target : undefined,
    ctx,
  );
  const client = label(menu);
  if (!id) return `Error: ${client} not found or selector ambiguous.`;
  const cmd = new Cmd(`${menu} ${op}`).set("numbers", id);
  const result = await executeMikrotikCommand(cmd.build(), ctx);
  if (looksLikeError(result) || hasConsoleError(result)) return `Failed to ${op} ${client}.`;
  if (op === "remove") {
    const verify = new Cmd(`${menu} print count-only where`).set(".id", id);
    if ((await executeMikrotikCommand(verify.build(), ctx).catch(() => "")).trim() !== "0")
      return `Error: ${client} removal unverified. Inspect the client before retrying.`;
    return `${client} '${id}' removed successfully.`;
  }
  const receipt = `${client} '${id}' ${op} requested.`;
  if (menu === "/ipv6 dhcp-client") return receipt;
  const status = await details(menu, ctx, target, id).catch(() => undefined);
  return status && !readBackUnavailable(status)
    ? `${receipt}\n\n${status}`
    : `${receipt} Status unavailable. Check the client before retrying.`;
}
