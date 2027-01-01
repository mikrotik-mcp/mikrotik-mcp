import { scaledValue } from "../core/routeros-parse";
import { nstremeRates, wifiCountries } from "./_wifi-options";
import type { ToolContext } from "../core/context";
import { Cmd } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { routerOSDurationNanos } from "../core/routeros-time";
import { readRowValues, readSettingsValues } from "./_row-operation";

export const legacyInterworking = "/interface/wireless/interworking-profiles";
export const wirelessChannels = "/interface/wireless/channels";
export const wirelessWds = "/interface/wireless/wds";
export const nstremeDual = "/interface/wireless/nstreme-dual";
const legacyRows = {
  [legacyInterworking]: "/interface wireless interworking-profiles",
  [wirelessChannels]: "/interface wireless channels",
  [wirelessWds]: "/interface wireless wds",
  [nstremeDual]: "/interface wireless nstreme-dual",
} as const;
export function legacyWirelessRow(menu: string): menu is keyof typeof legacyRows {
  return Object.hasOwn(legacyRows, menu);
}

export const wirelessAlign = "/interface/wireless/align";
export const alignDefaults = {
  "active-mode": true,
  "receive-all": false,
  "ssid-all": false,
  "audio-monitor": "00:00:00:00:00:00",
  "filter-mac": "00:00:00:00:00:00",
  "audio-min": -100,
  "audio-max": -20,
  "frame-size": 300,
  "frames-per-second": 25,
};
export const wifiRadioSettings = "/interface/wifi/radio/settings";
const provisioningMenu = "/interface/wifi/provisioning";
const wifiProfiles = {
  "/interface/wifi/channel": "/interface wifi channel",
  "/interface/wifi/aaa": "/interface wifi aaa",
  "/interface/wifi/datapath": "/interface wifi datapath",
  "/interface/wifi/interworking": "/interface wifi interworking",
  "/interface/wifi/steering": "/interface wifi steering",
  [provisioningMenu]: "/interface wifi provisioning",
} as const;
export function wifiProfileMenu(menu: string): menu is keyof typeof wifiProfiles {
  return Object.hasOwn(wifiProfiles, menu);
}
export const wifiProfileResets = Object.fromEntries(
  Object.keys(wifiProfiles).map((menu) => [
    menu,
    menu === provisioningMenu
      ? {
          required: ["action", "disabled"],
          warning:
            "Select a disabled rule. Specify disabled=true and action. Omitted matchers and configuration references are cleared. Name formats can persist. Review the matching radios before enabling.",
        }
      : {
          required: ["disabled"],
          warning:
            "Select a disabled profile and specify disabled=true. Omitted overrides are cleared but the name and comment can persist. Check references before enabling.",
        },
  ]),
);

/** Match the actual bridge, interface list and provisioning profiles before RouterOS expands prefixes. */
export async function wifiReferenceError(
  ctx: ToolContext,
  menu: string,
  p: Record<string, unknown>,
  row?: string,
) {
  if (menu === wirelessWds || menu === nstremeDual) {
    if ((p.mtu === undefined) !== (p.l2mtu === undefined)) {
      const path = legacyRows[menu],
        source = row ?? p["copy-from"];
      if (source !== undefined && typeof source !== "string")
        return "Error: Supply a stable source ID.";
      const sizes = source
        ? await readRowValues(ctx, path, new Cmd(`${path} find where`).set(".id", source), [
            "mtu",
            "l2mtu",
          ])
        : ["1500", menu === wirelessWds ? "1600" : "1500"];
      if (!sizes?.every((size) => /^\d+$/.test(size)))
        return "Error: Cannot verify the radio MTU limits. Specify mtu and l2mtu together.";
      if (Number(p.mtu ?? sizes[0]) > Number(p.l2mtu ?? sizes[1]))
        return "Error: Radio MTU cannot exceed L2MTU.";
    }
    if (p["rx-radio"] !== undefined && p["rx-radio"] === p["tx-radio"])
      return "Error: Supply distinct receive and transmit radios.";
    for (const key of menu === wirelessWds ? ["master-interface"] : ["rx-radio", "tx-radio"]) {
      const radio = p[key];
      if (radio === undefined) continue;
      if (typeof radio !== "string" || !radio.trim())
        return `Error: Supply a wireless interface name for ${key}.`;
      const find = new Cmd("/interface wireless print count-only where").set("name", radio);
      if (menu === nstremeDual) find.raw("and mode=nstreme-dual-slave");
      if ((await executeMikrotikCommand(find.build(), ctx)).trim() !== "1")
        return `Error: Supply one exact existing ${menu === nstremeDual ? "nstreme-dual-slave" : "wireless"} interface name for ${key}.`;
    }
    return;
  }
  if (
    menu === wifiRadioSettings &&
    (p["external-antenna"] !== undefined || p["wifi-band"] !== undefined)
  ) {
    // CHR advertises both settings in completion but rejects even external-antenna=no.
    const board = await executeMikrotikCommand(":put [/system resource get board-name]", ctx);
    if (/^CHR\b/i.test(board.trim()))
      return "Error: CHR has no switchable Wi-Fi band or external antenna. Omit wifi-band and external-antenna.";
  }
  const flow = p["openflow-switch"] ?? p["datapath.openflow-switch"] ?? p.datapath_openflow_switch;
  if (flow !== undefined) {
    const error =
      "Error: Supply an exact existing name for openflow-switch. Check the OpenFlow package.";
    if (typeof flow !== "string" || !flow.trim()) return error;
    const find = new Cmd("/openflow print count-only where").set("name", flow);
    if ((await executeMikrotikCommand(find.build(), ctx).catch(() => "")).trim() !== "1")
      return error;
  }
  if (menu.startsWith("/caps-man/") || menu === "/interface/wifiwave2") return;
  const country = p["configuration.country"] ?? p.country ?? p["default-country"];
  if (country !== undefined) {
    const countries = await wifiCountries(ctx, menu === wifiRadioSettings);
    if (typeof country !== "string" || !countries.has(country))
      return "Error: Choose an exact country from list_wifi_countries.";
  }
  const provisioning = menu === provisioningMenu;
  const prefix = menu === "/interface/wifi/datapath" ? "" : "datapath.";
  const refs = provisioning
    ? ([
        ["master-configuration", "/interface wifi configuration"],
        ["slave-configurations", "/interface wifi configuration"],
      ] as const)
    : ([
        ["bridge", "/interface bridge"],
        ["interface-list", "/interface list"],
      ] as const);
  for (const [key, path] of refs) {
    const field = provisioning ? key : `${prefix}${key}`;
    const value = p[field] ?? p[field.replaceAll(/[.-]/g, "_")];
    if (
      value === undefined ||
      (key === "bridge" && value === "none") ||
      (key === "slave-configurations" && value === "")
    )
      continue;
    if (typeof value !== "string") return `Error: Supply a complete name for ${key}.`;
    for (const name of new Set(key === "slave-configurations" ? value.split(",") : [value])) {
      const find = new Cmd(`${path} print count-only where`).set("name", name);
      if (!name.trim() || (await executeMikrotikCommand(find.build(), ctx)).trim() !== "1")
        return `Error: Supply one exact existing name per entry for ${key}.`;
    }
  }
}

function profileValue(key: string, text: string) {
  if (key === "authentication-types")
    return text
      .split(/[,;]/)
      .map((pair) => pair.replace(/:(?:"")?$/, ""))
      .join(";");
  if (
    [
      "frequency",
      "secondary-frequency",
      "operational-classes",
      "domain-names",
      "roaming-ois",
      "venue-names",
      "operator-names",
      "realms",
      "realms-raw",
      "3gpp-info",
      "connection-capabilities",
      "neighbor-group",
      "supported-bands",
      "supported-hw-caps",
      "address-ranges",
      "slave-configurations",
    ].includes(key)
  )
    return text.replaceAll(",", ";");
  if (key === "transition-request-count" && text === "unlimited") return "4294967295";
  if (key === "transition-time" && text === "immediate") return 0n;
  if (key === "reselect-interval" || key === "reselect-time") {
    const [low, high = low] = text.split("..");
    return `${routerOSDurationNanos(low!)}..${routerOSDurationNanos(high!)}`;
  }
  if (
    [
      "transition-request-period",
      "transition-threshold-time",
      "transition-time",
      "mac-caching",
      "interim-update",
    ].includes(key)
  )
    return routerOSDurationNanos(text) ?? text;
  if (["radio-mac", "hessid", "audio-monitor", "filter-mac"].includes(key))
    return text.toUpperCase();
  if (key === "preamble-puncturing")
    return text === "true" ? "yes" : text === "false" ? "no" : text;
  return text;
}

/** Check the disabled profile and the requested overrides without exposing values in errors. */
export async function verifyWifiProfile(
  ctx: ToolContext,
  menu: keyof typeof wifiProfiles,
  id: string,
  p: Record<string, unknown>,
) {
  const path = wifiProfiles[menu],
    keys = Object.keys(p);
  const find = new Cmd(`${path} find where`).set(".id", id).raw("and disabled=yes");
  const saved = await readRowValues(ctx, path, find, keys);
  return matchesProfile(keys, saved, p);
}

function matchesProfile(keys: string[], saved: string[] | undefined, p: Record<string, unknown>) {
  return (
    saved &&
    keys.every((key, i) => profileValue(key, saved[i]!) === profileValue(key, String(p[key])))
  );
}

/** RouterOS returns channel values in kHz and rate sets in device order. */
function wirelessMatch(key: string, value: string, saved: string) {
  if (key === "frequency" || key === "width")
    return String(scaledValue(value.replace(/^\./, "0."), 1000n)) === saved;
  if (["framer-limit", "rx-frequency", "tx-frequency"].includes(key))
    return String(scaledValue(value)) === saved;
  if (Object.hasOwn(nstremeRates, key))
    return [...new Set(value.split(","))].sort().join(";") === saved.split(";").sort().join(";");
  if (key === "arp-timeout") {
    const duration = (v: string) => (v === "auto" ? 0n : routerOSDurationNanos(v));
    return duration(value) !== null && duration(value) === duration(saved);
  }
  if (key === "remote-mac" || key === "wds-address")
    return value.toUpperCase() === saved.toUpperCase();
  return profileValue(key, value) === profileValue(key, saved);
}

/** Verify legacy overrides on the original row or the global alignment settings. */
export async function verifyLegacyWireless(
  ctx: ToolContext,
  p: Record<string, unknown>,
  menu?: keyof typeof legacyRows,
  id?: string,
) {
  const keys = Object.keys(p).filter((k) => k !== "copy-from" && k !== "place-before");
  const path = menu && legacyRows[menu];
  const saved =
    path && id
      ? await readRowValues(ctx, path, new Cmd(`${path} find where`).set(".id", id), keys)
      : await readSettingsValues(ctx, "/interface wireless align", keys);
  if (!saved || !keys.every((key, i) => wirelessMatch(key, String(p[key]), saved[i]!)))
    return "Error: Wireless settings unconfirmed. Read the saved values before retrying.";
}

/** Empty radio overrides print no lines. Read them by key so the default state can be previewed. */
export async function wifiRadioState(ctx: ToolContext, keys: string[]) {
  const row = await readSettingsValues(ctx, "/interface wifi radio settings", keys);
  if (row) return JSON.stringify(Object.fromEntries(keys.map((key, i) => [key, row[i]])));
}
