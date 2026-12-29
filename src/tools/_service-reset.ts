import { z } from "zod";
import ipaddr from "ipaddr.js";
import type { ToolContext } from "../core/context";
import { Cmd, yesno, quoted } from "../core/routeros";
import { routerOSDurationNanos } from "../core/routeros-time";
import { executeMikrotikCommand } from "../core/connector";
import { serviceResetFields, resetCredentials } from "../core/routeros-config-fields";
import { proxyKiB } from "./web-proxy";
import { trustScope } from "./certificate";
import { cloudIntervalMatches, cloudResetState } from "./ip-cloud";

type Values = Record<string, string | number | boolean>;
const scalar = z.union([z.number(), z.string(), z.boolean()]);
const stateSchema = z.record(z.string(), z.union([scalar, z.array(scalar)]));

/** Both WiFi management roles store sparse overrides and accept interface lists. */
export function wifiControl(menu: string) {
  return menu === "/interface/wifi/cap" || menu === "/interface/wifi/capsman";
}

/** Read every list element. RouterOS JSON can turn long durations into dates unless converted first. */
export async function readServiceState(
  ctx: ToolContext,
  menu: string,
  path: string,
  args: ReadonlySet<string>,
) {
  if (menu === "/ip/cloud") return cloudResetState(ctx, args);
  const read = new Cmd(`${path} print as-value`);
  // Only the stable ID may leave the router. A community name can grant access.
  const project =
    menu === "/snmp"
      ? ':local ids [/snmp community find where name=($state->"trap-community")]; :set ($state->"trap-community") [:tostr $ids]; :set ($state->"engine-id"); '
      : "";
  const cmd = new Cmd(
    `:local state [${read.build()}]; ${project}:foreach k,v in=$state do={ :if ([:typeof $v]="time") do={ :set ($state->$k) [:tostr $v] } }; :put [:serialize to=json options=json.no-string-conversion value=$state]`,
  );
  try {
    const parts = stateSchema.parse(JSON.parse(await executeMikrotikCommand(cmd.build(), ctx)));
    if (menu === "/ip/smb") delete parts.status;
    // Unset mail overrides are absent even with print as-value.
    if (menu === "/system/watchdog")
      for (const key of ["send-email-to", "send-email-from", "send-smtp-server"])
        if (args.has(key)) parts[key] ??= "";
    const spec = serviceResetFields[menu]!;
    const allowed = [spec.values, spec.switches, ...Object.keys(resetCredentials[menu] ?? {})]
      .join(" ")
      .split(" ");
    if (menu === "/snmp") {
      const id = parts["trap-community"];
      if (typeof id !== "string" || !/^\*[0-9A-F]+$/i.test(id)) return;
      if (args.has("trap-interfaces")) parts["trap-interfaces"] ??= [];
    }
    if (menu === "/certificate/settings") {
      // current-defaults is advertised on reset but read-only. Only default mode reports it.
      const current = trustScope(parts["builtin-trust-store"]);
      const defaults = trustScope(parts["current-defaults"]);
      if (
        !current ||
        (current === "default" && !defaults) ||
        (parts["current-defaults"] !== undefined && !defaults)
      )
        return;
      parts["builtin-trust-store"] = current;
      if (args.has("current-defaults")) {
        allowed.push("current-defaults");
        parts["current-defaults"] = defaults ?? "";
      }
    }
    const wifi = wifiControl(menu);
    if (wifi) {
      // WiFi omits inherited overrides, but reports enabled as an enum even with no overrides.
      if (parts.enabled !== "yes" && parts.enabled !== "no") return;
      parts.enabled = parts.enabled === "yes";
      for (const key of menu === "/interface/wifi/cap"
        ? [
            "requested-certificate",
            "locked-caps-man-common-name",
            "current-caps-man-address",
            "current-caps-man-identity",
          ]
        : ["generated-ca-certificate", "generated-certificate"])
        delete parts[key];
      if (!args.has("enabled") || Object.keys(parts).some((k) => !args.has(k))) return;
    } else if (Object.keys(parts).length !== args.size) return;
    const state: Record<string, string> = {};
    for (const key of args) {
      const value = parts[key];
      if (!allowed.includes(key)) return;
      if (wifi && value === undefined) continue;
      if (value === undefined) return;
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
  const wifi = wifiControl(menu);
  const links =
    wifi || menu === "/ip/traffic-flow" ? ["/interface", "/interface list"] : ["/interface"];
  for (const [key, paths] of [
    ["vrf", ["/ip vrf"]],
    ["interfaces", links],
    ["trap-interfaces", ["/interface"]],
    ["discovery-interfaces", links],
    ["slaves-datapath", ["/interface wifi datapath"]],
    ["mld-datapath", ["/interface wifi datapath"]],
    ["certificate", ["/certificate"]],
    ["ca-certificate", ["/certificate"]],
    ["default-group", ["/user group"]],
    ["exclude-groups", ["/user group"]],
    ["allowed-interface-list", ["/interface list"]],
  ] as const) {
    const names = values[key];
    if (names === undefined) continue;
    if (
      key === "certificate" &&
      (menu === "/interface/wifi/cap" ? names === "none" || names === "request" : names === "auto")
    )
      continue;
    if (key === "ca-certificate" && (names === "auto" || names === "none")) continue;
    const list = [
      "interfaces",
      "trap-interfaces",
      "discovery-interfaces",
      "exclude-groups",
    ].includes(key);
    if (names === "") {
      if (wifi && !list) return `Error: Supply an exact ${key} or use unset to clear the override.`;
      continue;
    }
    for (const name of new Set(list ? String(names).split(",") : [String(names)])) {
      if (!name.trim()) return `Error: Supply a complete name for ${key}.`;
      if (!wifi && (key === "interfaces" || key === "trap-interfaces") && name === "all") continue;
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
  if (
    menu === "/certificate/settings" &&
    (!values["builtin-trust-store"] ||
      values["crl-use"] === undefined ||
      values["crl-download"] === undefined)
  )
    return "Error: Supply builtin-trust-store, crl-use and crl-download explicitly. Omission can change trusted authorities or disable revocation checks.";
  if (menu === "/ip/cloud") {
    if (current["back-to-home-vpn"] === "enabled")
      return "Error: Back To Home is active. Reset can revoke users. Use set_ip_cloud for individual settings.";
    if (current["back-to-home-vpn"] && !values["back-to-home-vpn"])
      return "Error: Specify back-to-home-vpn explicitly on this router.";
    if (values["ddns-enabled"] === undefined || values["update-time"] === undefined)
      return "Error: Specify ddns-enabled and update-time explicitly. Reset can delete the DNS name or change time synchronization.";
  }
  if (menu === "/system/resource/hardware/usb-settings" && values.authorization === undefined)
    return "Error: Specify authorization explicitly. Reset can remove the USB authorization requirement.";
  if (menu === "/snmp") {
    if (values.enabled !== false || values["trap-version"] === undefined)
      return "Error: Supply enabled=false and trap-version. Review community permissions before enabling SNMP separately.";
    if (current.vrf !== "main" && !values.vrf)
      return "Error: Specify vrf explicitly to avoid moving SNMP to main.";
    if (current["engine-id-suffix"] && values["engine-id-suffix"] === undefined)
      return "Error: Specify engine-id-suffix explicitly. Changing the engine ID can disrupt SNMPv3.";
    if (
      String(values["trap-generators"]).split(",").includes("interfaces") &&
      !values["trap-interfaces"]
    )
      return "Error: Supply trap-interfaces explicitly for interface notifications.";
  }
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
  if (wifiControl(menu) && values.enabled) {
    const cap = menu === "/interface/wifi/cap";
    const scope = cap ? "discovery-interfaces" : "interfaces";
    const trust = cap ? "lock-to-caps-man" : "require-peer-certificate";
    if (values[scope] === undefined || values[trust] === undefined)
      return `Error: Supply ${scope} and ${trust} explicitly when enabling WiFi management.`;
    if (cap && values[trust] && (!values.certificate || values.certificate === "none"))
      return "Error: Locking to CAPsMAN requires certificate=request or a certificate name.";
    for (const key of cap
      ? ["certificate", "caps-man-certificate-common-names", "caps-man-names", "caps-man-addresses"]
      : ["certificate", "ca-certificate"])
      if (current[key] && values[key] === undefined)
        return `Error: Specify ${key} to avoid losing the existing WiFi management settings. Reset with enabled=false to clear them.`;
  }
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

/** RouterOS compresses IPv6 addresses but retains interface zones and DNS names. */
function normalizedAddresses(value: string) {
  return value
    .split(",")
    .map((entry) => {
      const [host, ...zone] = entry.split("%");
      return host && ipaddr.IPv6.isValid(host)
        ? [ipaddr.parse(host).toString(), ...zone].join("%")
        : entry;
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
  if (key === "builtin-trust-store") return actual === trustScope(requested);
  if (key === "ddns-update-interval") return cloudIntervalMatches(actual, requested);
  if (key === "trap-community") return actual.toUpperCase() === requested.toUpperCase();
  if (key === "trap-interfaces")
    return actual.split(",").sort().join(",") === requested.split(",").sort().join(",");
  if (key === "caps-man-addresses" || key === "trap-target")
    return normalizedAddresses(actual) === normalizedAddresses(requested);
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
