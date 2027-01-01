import { addDhcpAssignments } from "./_dhcp-options";
import type { ToolContext } from "../core/context";
import {
  Cmd,
  extractCreatedId,
  quoted,
  hasConsoleError,
  looksLikeError,
  isEmpty,
  readBackUnavailable,
} from "../core/routeros";
import { rowId } from "../core/routeros-menus";
import {
  legacyPrint,
  routerOSVersion,
  missingAddressFields,
  isRouterOS6Or7172,
  isRouterOS725OrLater,
} from "../core/routeros-v6";
import { executeMikrotikCommand } from "../core/connector";
import { redactSecrets } from "../utils";
import { dhcpPrintFields } from "./_terse";
import { addVerifiedRow } from "./_create-rule";
import { copyDhcpRow } from "./_checked-write";
import ipaddr from "ipaddr.js";
import { routerOSDurationNanos } from "../core/routeros-time";
import {
  interfaceCondition,
  interfaceNameError,
  resolveSingleRowId,
  vrfNameError,
  readRowValues,
} from "./_row-operation";

const labels = {
  "/ip dhcp-client": "DHCP client",
  "/ipv6 dhcp-client": "DHCPv6 client",
  "/ip dhcp-server": "DHCP server",
  "/ipv6 dhcp-server": "DHCPv6 server",
  "/ip dhcp-relay": "IPv4 DHCP relay",
  "/ipv6 dhcp-relay": "DHCPv6 relay",
} as const;
type Menu = keyof typeof labels;

/** Limit detail and write receipts to the same public fields as the list tools. */
export async function dhcpDetails(
  menu: Menu,
  ctx: ToolContext,
  filters: { interface?: string; name?: string; id?: string },
) {
  const { id, name, interface: iface } = filters;
  const version = await routerOSVersion(ctx.device);
  const fields = await dhcpPrintFields(menu, version, ctx);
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
    print.raw(interfaceCondition(iface));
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

/** Reject unavailable flags even when their requested value is false or zero. */
export async function dhcpInputError(menu: Menu, ctx: ToolContext, input: Record<string, unknown>) {
  const version = await routerOSVersion(ctx.device);
  if (menu === "/ip dhcp-client") {
    if (
      (input.host_name !== undefined || input.client_id !== undefined) &&
      (isRouterOS6Or7172(version) || (await isRouterOS725OrLater(ctx)))
    )
      return "Error: Use dhcp_options with configured DHCP options 12 and 61 instead of host_name or client_id.";
    if (input.copy_from && !input.name && !isRouterOS6Or7172(version))
      return "Error: Supply a new name for the DHCP client copy.";
  }
  const unsupported = missingAddressFields(menu.replace(" ", "/"), version).find(
    (field) => input[field.replaceAll("-", "_")] !== undefined,
  );
  if (unsupported && version) {
    const release =
      version.major === 6 ? "6" : `${version.major}.${version.minor}.${version.patch}`;
    return `Error: RouterOS ${release} lacks ${unsupported} on ${menu}.`;
  }
  if (menu === "/ip dhcp-relay" || menu === "/ipv6 dhcp-relay")
    return relayInputError(
      ctx,
      Object.fromEntries(Object.entries(input).map(([k, v]) => [k.replaceAll("_", "-"), v])),
      Array.isArray(input.unset) ? input.unset : [],
    );
}

/** Prevent Option 82 overrides and silent prefix expansion of a relay destination. */
export async function relayInputError(
  ctx: ToolContext,
  p: Record<string, unknown>,
  unset: string[],
) {
  const clear = unset.map((k) => k.replaceAll("_", "-"));
  const id = p["relay-info-remote-id"];
  const info = p["add-relay-info"];
  if (
    (info !== undefined && clear.includes("add-relay-info")) ||
    (id !== undefined &&
      (info === false ||
        clear.includes("add-relay-info") ||
        clear.includes("relay-info-remote-id"))) ||
    (info === true && clear.includes("relay-info-remote-id"))
  )
    return "Error: Setting relay-info-remote-id enables Option 82 and clearing it disables Option 82. Supply compatible settings.";
  if (typeof p["dhcp-server"] === "string") {
    const scopes = new Set(p["dhcp-server"].split(",").map((s) => s.trim().split("%")[1]));
    for (const scope of scopes) {
      if (scope === undefined) continue;
      const error = await interfaceNameError(ctx, scope);
      if (error) return error;
    }
  }
  return vrfNameError(ctx, p["dhcp-server-vrf"]);
}

/** 7.17.2 rejects link-address on reset if the address is inactive, even on a disabled relay. */
export async function relayLinkError(ctx: ToolContext, name: string, address: string) {
  if (ipaddr.IPv6.parse(address).toString() === "::") return;
  const query = new Cmd("/ipv6 address print count-only where")
    .set("interface", name)
    .raw(
      `and !invalid and !disabled and ([:toip6 [:pick [:tostr $address] 0 [:find [:tostr $address] "/"]]]=[:toip6 ${quoted(address)}])`,
    );
  if ((await executeMikrotikCommand(query.build(), ctx)).trim() !== "1")
    return "Error: RouterOS 7.17.2 requires an active link-address on the selected interface or :: for automatic selection.";
}

function relayValue(key: string, value: string) {
  if (key === "delay-threshold") return value === "none" ? 0n : routerOSDurationNanos(value.trim());
  if (key === "dhcp-options") return value.split(",").join(";");
  if (key !== "dhcp-server" && key !== "link-address") return value;
  return value
    .split(/[,;]/)
    .map((s) => {
      const [address, scope] = s.trim().split("%");
      const host =
        address && ipaddr.IPv6.isValid(address) ? ipaddr.IPv6.parse(address).toString() : address;
      return scope === undefined ? host : `${host}%${scope}`;
    })
    .join(";");
}

/** Compare saved relay settings without depending on wrapped print output or address formatting. */
export async function verifyRelayReset(
  ctx: ToolContext,
  menu: "/ip/dhcp-relay" | "/ipv6/dhcp-relay",
  id: string,
  p: Record<string, unknown>,
) {
  const path = menu === "/ip/dhcp-relay" ? "/ip dhcp-relay" : "/ipv6 dhcp-relay";
  const expected = { ...p };
  if (p["relay-info-remote-id"] !== undefined) expected["add-relay-info"] = true;
  const keys = Object.keys(expected);
  const saved = await readRowValues(ctx, path, new Cmd(`${path} find where`).set(".id", id), keys);
  return (
    saved &&
    keys.every((key, i) => relayValue(key, saved[i]!) === relayValue(key, String(expected[key])))
  );
}

/** A unique abbreviation is accepted even by add. Check the destination by name before adding or copying. */
export async function addDhcpService(
  menu: Menu,
  ctx: ToolContext,
  cmd: Cmd,
  input: { interface: string; name?: string; copy_from?: string; disabled?: boolean },
  script?: string,
) {
  const error =
    (await dhcpInputError(menu, ctx, input)) ?? (await interfaceNameError(ctx, input.interface));
  if (error) return error;
  const assignment = await addDhcpAssignments(ctx, cmd, menu, input);
  if (assignment) return assignment;
  if (input.copy_from) {
    if (menu !== "/ip dhcp-relay" && menu !== "/ipv6 dhcp-relay")
      return copyDhcpRow(menu, cmd, ctx, input, script);
    return addVerifiedRow(menu, cmd, ctx, input, async (id) => {
      const check = new Cmd(`${menu} print count-only where`)
        .set(".id", id)
        .raw("and")
        .raw(interfaceCondition(input.interface));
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
  target: string | undefined,
  op: "renew" | "release" | "remove" | "enable" | "disable",
  numbers?: string,
) {
  const byId = menu === "/ipv6 dhcp-client" && target !== undefined && rowId.test(target);
  const id = await resolveSingleRowId(
    menu,
    menu.endsWith("dhcp-client") ? "interface" : "name",
    byId ? undefined : target,
    byId ? target : numbers,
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
