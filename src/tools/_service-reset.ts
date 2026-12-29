import { z } from "zod";
import ipaddr from "ipaddr.js";
import type { ToolContext } from "../core/context";
import { Cmd, yesno, quoted } from "../core/routeros";
import { routerOSDurationNanos } from "../core/routeros-time";
import { executeMikrotikCommand } from "../core/connector";
import { serviceResetFields } from "../core/routeros-config-fields";
import { proxyKiB } from "./web-proxy";

type Values = Record<string, string | number | boolean>;
const scalar = z.union([z.number(), z.string(), z.boolean()]);
const stateSchema = z.record(z.string(), z.union([scalar, z.array(scalar)]));

/** Read every list element. RouterOS JSON can turn long durations into dates unless converted first. */
export async function readServiceState(
  ctx: ToolContext,
  menu: string,
  path: string,
  args: ReadonlySet<string>,
) {
  const read = new Cmd(`${path} print as-value`);
  const cmd = new Cmd(
    `:local state [${read.build()}]; :foreach k,v in=$state do={ :if ([:typeof $v]="time") do={ :set ($state->$k) [:tostr $v] } }; :put [:serialize to=json options=json.no-string-conversion value=$state]`,
  );
  try {
    const parts = stateSchema.parse(JSON.parse(await executeMikrotikCommand(cmd.build(), ctx)));
    if (menu === "/ip/smb") delete parts.status;
    // Unset mail overrides are absent even with print as-value.
    if (menu === "/system/watchdog")
      for (const key of ["send-email-to", "send-email-from", "send-smtp-server"])
        if (args.has(key)) parts[key] ??= "";
    const spec = serviceResetFields[menu]!;
    const allowed = [spec.values, spec.switches].join(" ").split(" ");
    if (Object.keys(parts).length !== args.size) return;
    const state: Record<string, string> = {};
    for (const key of args) {
      const value = parts[key];
      if (!allowed.includes(key) || value === undefined) return;
      if (spec.switches?.split(" ").includes(key) && typeof value !== "boolean") return;
      if (Array.isArray(value) && value.some((item) => String(item).includes(","))) return;
      state[key] =
        typeof value === "boolean"
          ? yesno(value)
          : Array.isArray(value)
            ? value.join(",")
            : String(value);
    }
    return JSON.stringify(state);
  } catch {
    // An unreadable snapshot must block reset and invalidate verification.
    return undefined;
  }
}

/** RouterOS expands unique name prefixes even for management and accounting settings. */
export async function exactServiceNames(ctx: ToolContext, menu: string, values: Partial<Values>) {
  for (const [key, paths] of [
    ["vrf", ["/ip vrf"]],
    [
      "interfaces",
      menu === "/ip/traffic-flow" ? ["/interface", "/interface list"] : ["/interface"],
    ],
    ["default-group", ["/user group"]],
    ["exclude-groups", ["/user group"]],
    ["allowed-interface-list", ["/interface list"]],
  ] as const) {
    const names = values[key];
    if (names === undefined || names === "") continue;
    for (const name of new Set(
      key === "interfaces" || key === "exclude-groups" ? String(names).split(",") : [String(names)],
    )) {
      if (key === "interfaces" && name === "all") continue;
      let matches = 0;
      for (const path of paths) {
        const find = new Cmd(`${path} find where`).raw(`name=${quoted(name)}`);
        const count = await executeMikrotikCommand(`:put [:len [${find.build()}]]`, ctx);
        if (!/^\d+$/.test(count.trim())) return `Error: Cannot verify ${key}.`;
        matches += Number(count);
      }
      if (matches !== 1) return `Error: Supply one exact existing name per entry for ${key}.`;
    }
  }
}

export function serviceResetError(menu: string, current: Record<string, string>, values: Values) {
  if (menu === "/system/resource/hardware/usb-settings" && values.authorization === undefined)
    return "Error: Specify authorization explicitly. Reset can remove the USB authorization requirement.";
  if (menu === "/system/watchdog") {
    if (
      values["watchdog-timer"] === undefined ||
      !values["watch-address"] ||
      values["auto-send-supout"] === undefined ||
      values["automatic-supout"] === undefined
    )
      return "Error: Supply watchdog-timer, watch-address, automatic-supout and auto-send-supout explicitly. Use watch-address=none to stop ping monitoring.";
    if (values["auto-send-supout"] === true && !values["send-email-to"])
      return "Error: Specify a trusted send-email-to before enabling automatic support file delivery.";
  }
  if (menu === "/user/aaa" || menu === "/ppp/aaa") {
    if (values["use-radius"] === undefined || values.accounting === undefined)
      return "Error: Specify use-radius and accounting explicitly to avoid changing authentication or accounting by omission.";
    if (
      menu === "/user/aaa" &&
      (!values["default-group"] || values["exclude-groups"] === undefined)
    )
      return "Error: Supply default-group and exclude-groups. Use an empty string only to clear the exclusions.";
  }
  if (
    menu === "/radius/incoming" &&
    (values.accept === undefined ||
      (values.accept === true && (!values.vrf || values.port === undefined)))
  )
    return "Error: Specify accept. Enabling incoming RADIUS also requires port and vrf.";
  if (menu === "/tool/mac-server" || menu === "/tool/mac-server/mac-winbox") {
    if (!values["allowed-interface-list"])
      return "Error: Supply allowed-interface-list explicitly. Reset can allow MAC access on all interfaces.";
  }
  if ("enabled" in current && values.enabled === undefined)
    return "Error: Specify enabled explicitly to avoid changing service access by omission.";
  if ((menu === "/ip/proxy" || menu === "/ip/socks") && values.enabled !== false)
    return "Error: Reset the proxy with enabled=false. Review access controls before enabling it separately.";
  if (menu === "/ip/socks" && current["auth-method"] === "password" && !values["auth-method"])
    return "Error: Specify auth-method explicitly. Reset otherwise removes password authentication.";
  if (
    (menu === "/ip/smb" || menu === "/ip/traffic-flow") &&
    values.enabled !== false &&
    values.enabled !== "no" &&
    !values.interfaces
  )
    return "Error: Supply interfaces explicitly before enabling this service.";
  if (menu === "/tool/bandwidth-server") {
    if (values.authenticate !== true)
      return "Error: Keep authenticate=true on bandwidth-server reset.";
    for (const key of ["allowed-addresses4", "allowed-addresses6"]) {
      if (current[key] && values[key] === undefined)
        return `Error: Specify ${key} explicitly to avoid losing the existing restrictions.`;
    }
  }
}

function prefixList(value: string, family: 4 | 6) {
  if (!value) return "";
  return value
    .split(",")
    .map((entry) => {
      const [address, mask] = entry.split("/");
      return `${ipaddr.parse(address!).toString()}/${mask ?? (family === 4 ? 32 : 128)}`;
    })
    .join(",");
}

/** Compare stored units and full ordered lists, including bare hosts that RouterOS renders as prefixes. */
export function serviceMatches(
  key: string,
  actual: string | undefined,
  value: string | number | boolean,
) {
  if (actual === undefined) return false;
  const requested = String(value);
  if (typeof value === "boolean") return actual === yesno(value);
  if (
    [
      "ping-timeout",
      "ping-start-after-boot",
      "interim-update",
      "active-flow-timeout",
      "inactive-flow-timeout",
      "connection-idle-timeout",
      "max-fresh-time",
    ].includes(key)
  ) {
    const duration = routerOSDurationNanos(requested);
    return duration !== null && routerOSDurationNanos(actual) === duration;
  }
  if (key === "allowed-addresses4" || key === "allowed-addresses6") {
    const family = key === "allowed-addresses4" ? 4 : 6;
    return prefixList(actual, family) === prefixList(requested, family);
  }
  if (key === "watch-address" && requested !== "none" && actual !== "none") {
    const [want, zone] = requested.split("%"),
      [got, savedZone] = actual.split("%");
    return zone === savedZone && ipaddr.parse(want!).toString() === ipaddr.parse(got!).toString();
  }
  if (key === "src-address" || key === "parent-proxy")
    return ipaddr.parse(requested).toString() === ipaddr.parse(actual).toString();
  if (key === "max-cache-size" || key === "max-cache-object-size") {
    const size = proxyKiB(requested.trim());
    if (key === "max-cache-size") {
      if (size === 0) return actual === "none";
      if (size === 4294967295) return actual === "unlimited";
    }
    return size === undefined ? requested === actual : size === proxyKiB(actual);
  }
  if (
    [
      "port",
      "max-sessions",
      "allocate-udp-ports-from",
      "max-connections",
      "sampling-interval",
      "sampling-space",
      "parent-proxy-port",
      "max-client-connections",
      "max-server-connections",
      "cache-hit-dscp",
    ].includes(key) &&
    /^\d+(,\d+)*$/.test(requested)
  )
    return actual === requested.split(",").map(Number).join(",");
  return actual === requested;
}
