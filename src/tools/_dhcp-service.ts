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
import { addVerifiedRow } from "./_create-rule";
import { copyDhcpRow } from "./_checked-write";
import { dhcpInterfaceCondition, resolveSingleRowId } from "./_row-operation";

const labels = {
  "/ip dhcp-client": "DHCP client",
  "/ipv6 dhcp-client": "DHCPv6 client",
  "/ip dhcp-server": "DHCP server",
  "/ipv6 dhcp-server": "DHCPv6 server",
  "/ip dhcp-relay": "IPv4 DHCP relay",
  "/ipv6 dhcp-relay": "DHCPv6 relay",
} as const;
type Menu = keyof typeof labels;

export async function dhcpInterfaceError(ctx: ToolContext, name: string) {
  const exists = new Cmd("/interface print count-only where").set("name", name);
  if (!name.trim() || (await executeMikrotikCommand(exists.build(), ctx)).trim() !== "1")
    return "Error: Expected one existing destination interface. Use the complete name.";
}

/** Limit detail and write receipts to the same public fields as the list tools. */
export async function dhcpDetails(
  menu: Menu,
  ctx: ToolContext,
  filters: { interface?: string; name?: string; id?: string },
) {
  const { id, name, interface: iface } = filters;
  const version = await routerOSVersion(ctx.device);
  const fields = dhcpPrintFields(menu, version);
  const print = new Cmd(`${menu} print detail show-ids`);
  if (version?.major !== 6) print.set("proplist", fields);
  print.raw("where");
  if (id) print.set(".id", id);
  if (name !== undefined) {
    if (id) print.raw("and");
    print.set("name", name);
  }
  if (iface !== undefined) {
    if (id || name !== undefined) print.raw("and");
    print.raw(dhcpInterfaceCondition(iface));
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

export async function getDhcpService(menu: Menu, ctx: ToolContext, target: string) {
  const byId = menu === "/ipv6 dhcp-client" && rowId.test(target);
  const result = await dhcpDetails(
    menu,
    ctx,
    byId ? { id: target } : menu.endsWith("dhcp-client") ? { interface: target } : { name: target },
  );
  if (result === undefined) return `Error: Could not read ${labels[menu]}.`;
  return isEmpty(result)
    ? `${labels[menu]} '${target}' not found.`
    : `${labels[menu].toUpperCase()} DETAILS:\n\n${result}`;
}

/** A unique abbreviation is accepted even by add. Check the destination by name before adding or copying. */
export async function addDhcpService(
  menu: Menu,
  ctx: ToolContext,
  cmd: Cmd,
  input: { interface: string; name?: string; copy_from?: string; disabled?: boolean },
  script?: string,
) {
  const error = await dhcpInterfaceError(ctx, input.interface);
  if (error) return error;
  if (input.copy_from) {
    if (menu !== "/ip dhcp-relay" && menu !== "/ipv6 dhcp-relay")
      return copyDhcpRow(menu, cmd, ctx, input, script);
    return addVerifiedRow(menu, cmd, ctx, input, async (id) => {
      const check = new Cmd(`${menu} print count-only where`)
        .set(".id", id)
        .raw("and")
        .raw(dhcpInterfaceCondition(input.interface));
      if (input.name) check.raw("and").set("name", input.name);
      if (input.disabled !== undefined) check.raw("and").switch("disabled", input.disabled);
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return "Error: Relay copy unconfirmed. Verify state before retrying.";
    });
  }
  const result = await executeMikrotikCommand(`:put [${cmd.build()}]`, ctx);
  const service = labels[menu];
  if (looksLikeError(result) || hasConsoleError(result))
    return `Failed to add ${service}. Check the requested settings.`;
  const id = extractCreatedId(result);
  if (!id) return `Error: ${service} creation unverified. Inspect the interface before retrying.`;
  const saved = await dhcpDetails(menu, ctx, {
    interface: input.interface,
    name: input.name,
    id,
  }).catch(() => undefined);
  return !saved || readBackUnavailable(saved)
    ? `Error: ${service} ${id} added but read-back unverified. Do not retry creation.`
    : `${service} added successfully (.id=${id}):\n\n${saved}`;
}

/** Resolve once so another matching row cannot join a pending operation. */
export async function changeDhcpService(
  menu: Menu,
  ctx: ToolContext,
  target: string,
  op: "renew" | "release" | "remove" | "enable" | "disable",
) {
  const byId = menu === "/ipv6 dhcp-client" && rowId.test(target);
  const id = await resolveSingleRowId(
    menu,
    menu.endsWith("dhcp-client") ? "interface" : "name",
    byId ? undefined : target,
    byId ? target : undefined,
    ctx,
  );
  const service = labels[menu];
  if (!id) return `Error: ${service} not found or selector ambiguous.`;
  const cmd = new Cmd(`${menu} ${op}`).set("numbers", id);
  const result = await executeMikrotikCommand(cmd.build(), ctx);
  if (looksLikeError(result) || hasConsoleError(result)) return `Failed to ${op} ${service}.`;
  if (op === "remove") {
    const verify = new Cmd(`${menu} print count-only where`).set(".id", id);
    if ((await executeMikrotikCommand(verify.build(), ctx).catch(() => "")).trim() !== "0")
      return `Error: ${service} removal unverified. Inspect the row before retrying.`;
    return `${service} '${id}' removed successfully.`;
  }
  if (op === "enable" || op === "disable") {
    const verify = new Cmd(`${menu} print count-only where`)
      .set(".id", id)
      .raw("and")
      .switch("disabled", op === "disable");
    if ((await executeMikrotikCommand(verify.build(), ctx).catch(() => "")).trim() !== "1")
      return `Error: ${service} state unconfirmed. Verify the row before retrying.`;
    return `${service} '${id}' ${op}d successfully.`;
  }
  const receipt = `${service} '${id}' ${op} requested.`;
  if (menu === "/ipv6 dhcp-client") return receipt;
  const status = await dhcpDetails(menu, ctx, { interface: target, id }).catch(() => undefined);
  return status && !readBackUnavailable(status)
    ? `${receipt}\n\n${status}`
    : `${receipt} Status unavailable. Check the client before retrying.`;
}
