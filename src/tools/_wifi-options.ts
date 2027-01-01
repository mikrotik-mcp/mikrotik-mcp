import { readRowValues } from "./_row-operation";
import { z } from "zod";
import { mac } from "../core/wifi-access";
import { dedicatedUnset, wifiInputNames } from "../core/routeros-config-fields";
import { bridgePortCostError, isRouterOS7172, routerOSVersion } from "../core/routeros-v6";
import { Cmd, quoted } from "../core/routeros";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { inspectArguments, inspectFieldNames } from "./_checked-write";
import {
  interfaceName,
  radioMtu,
  routerUint32 as uint,
  wholeSecondTimer,
  wifiSsid,
  wifiDriverOverrides,
  wifiDriverFields,
} from "../core/schema";
import { routerOSDurationNanos } from "../core/routeros-time";
import { cliOptions } from "./_cli-options";

const value = z.string().min(1);
export const wifiBeacon = z
  .string()
  .refine((v) => {
    const ns = routerOSDurationNanos(v);
    return ns !== null && ns >= 100000000n && ns <= 1000000000n && ns % 1000000n === 0n;
  }, "Use 100..1000 whole milliseconds.")
  .describe(
    "Beacon interval in whole milliseconds from 100ms to 1s. Use the same interval on every AP on one radio.",
  );
/** Country names and regional variants vary by installed driver and RouterOS build. */
export async function wifiCountries(ctx: ToolContext, radio = false) {
  const input = radio
    ? "/interface wifi radio settings set default-country="
    : "/interface wifi configuration add country=";
  return inspectFieldNames(input, ctx, /^[A-Z][A-Za-z0-9., -]+$/).catch(() => new Set<string>());
}

export const wifiTransitionTime = wholeSecondTimer("immediate", 0, 4294967294)
  .or(z.literal("unlimited"))
  .describe(
    "Use immediate, unlimited or 0..4294967294 whole seconds. The next value means unlimited.",
  );
// RouterOS silently wraps 24h and later to the following day. Windows can cross midnight.
export const wifiReselectTime = value
  .refine((v) => {
    const range = v.split("..");
    return (
      range.length <= 2 &&
      range.every((item) => {
        const n = routerOSDurationNanos(item);
        return n !== null && n % 1000000000n === 0n && n < 86400000000000n;
      })
    );
  }, "Use whole seconds within one day.")
  .describe(
    "Time or range in whole seconds within one day, e.g. 02:00..03:00. Overnight windows are allowed.",
  );
const reselectSeconds = wholeSecondTimer("1s", 1, 25920000);
export const wifiReselectInterval = z
  .string()
  .refine((value) => {
    const parts = value.split("..");
    if (parts.length > 2 || !parts.every((part) => reselectSeconds.safeParse(part).success))
      return false;
    return (
      parts.length === 1 || routerOSDurationNanos(parts[0]!)! <= routerOSDurationNanos(parts[1]!)!
    );
  }, "Supply a time or ascending min..max in whole seconds from 1 to 25920000.")
  .describe(
    "Channel reselection time or ascending range in whole seconds (1..25920000). Example 1h..2h.",
  );

/** RouterOS requires the empty URL to be quoted separately from its indicator. */
export function appendInterworkingAuth(
  cmd: Cmd,
  key: "authentication-types" | "interworking.authentication-types",
  value: string,
) {
  const pairs = [];
  for (const item of value.split(",")) {
    const match =
      /^(terms-and-conditions|online-enrollment|https-redirection|dns-redirection)(?::(.*))?$/.exec(
        item,
      );
    if (!match)
      return "Error: Expected comma-separated authentication-types entries such as online-enrollment or terms-and-conditions:https://example.org.";
    const url = match[2] === '""' ? "" : (match[2] ?? "");
    pairs.push(`${match[1]}:${quoted(url)}`);
  }
  cmd.raw(`${key}=${pairs.join(",")}`);
}

export const wifiMacCaching = wholeSecondTimer("disabled");
export const wifiInterimUpdate = wholeSecondTimer("disabled", 1);
// Legacy wireless rounds each limit up to whole bytes per second. The last seven uint32 values wrap to zero.
export const wirelessRate = z
  .int()
  .min(0)
  .max(4294967288)
  .multipleOf(8)
  .describe("0..4294967288 bits per second in steps of eight. Use 0 for no limit.");
export const wifiSignalGrace = wholeSecondTimer("always");
export const wifiSignalRange = z
  .string()
  .regex(/^-?\d{1,3}(?:\.\.-?\d{1,3})?$/)
  .refine((v) => {
    const [min, max = min] = v.split("..").map(Number);
    return min !== undefined && max !== undefined && min >= -120 && max <= 120 && min <= max;
  })
  .describe("Signal in dBm, -120..120. Use one value or an inclusive range such as -80..-45.");

export { mac, legacyAnyMac, singleWifiClient } from "../core/wifi-access";
export const confirmWifiGroup = z
  .boolean()
  .optional()
  .describe(
    "Confirm a rule for any MAC, a legacy all-zero MAC or a Wi-Fi mask matching multiple clients.",
  );

/** Check the client selector before a rule can apply to a group. */
export function wifiGroupError(address: unknown, mask: unknown, confirmed?: boolean) {
  if (address !== undefined && !mac.safeParse(address).success)
    return "Error: Supply a colon-separated client MAC.";
  if (mask !== undefined) {
    if (typeof mask !== "string" || !mac.safeParse(mask).success)
      return "Error: Supply a colon-separated MAC mask.";
    if (typeof address !== "string") return "Error: Supply a MAC address when using a mask.";
    const bytes = mask.split(":").map((part) => Number.parseInt(part, 16));
    if (address.split(":").some((part, i) => (Number.parseInt(part, 16) & ~bytes[i]!) !== 0))
      return "Error: The MAC must be zero outside the mask.";
  }
  if (!confirmed)
    return "Error: Review all clients matched by the rule and set confirm_group=true.";
}

export const wifiDistance = z
  .union([z.number(), z.string()])
  .refine((v) => /^\d+(?:\.\d{1,3})?$/.test(String(v)) && Number(v) <= 4294967.295)
  .describe("Use 0..4294967.295 km with up to three decimals (one meter).");
const distance = z
  .union([z.number().nonnegative(), z.string().regex(/^(?:dynamic|indoors|\d+(?:\.\d+)?)$/)])
  .describe(
    "Link distance in km. Wi-Fi accepts 0..4294967.295 with up to three decimals. Legacy wireless also accepts dynamic or indoors.",
  );
const power = z.number().int().min(-30).max(40);
const gain = uint.max(50);
function list(choices: string[], allowEmpty = false) {
  return (allowEmpty ? z.string() : value)
    .refine(
      (input) => (allowEmpty && !input) || input.split(",").every((item) => choices.includes(item)),
      "Invalid list value",
    )
    .describe(`Comma-separated values from ${choices.join(", ")}`);
}
export const wifiChains = list(["0", "1", "2", "3", "4", "5", "6", "7"], true).describe(
  "Comma-separated radio chain indices 0..7. An empty string stores an empty list. Use unset to inherit.",
);
const htMcs = value.regex(/^mcs-(?:[0-9]|[12][0-9]|3[01])(?:,mcs-(?:[0-9]|[12][0-9]|3[01]))*$/);
const vhtOptions = ["none", "mcs0-7", "mcs0-8", "mcs0-9"];
const vhtMcs = list(vhtOptions);
const agRatesList = ["6Mbps", "9Mbps", "12Mbps", "18Mbps", "24Mbps", "36Mbps", "48Mbps", "54Mbps"];
const bRatesList = ["1Mbps", "2Mbps", "5.5Mbps", "11Mbps"];
const agRates = list(agRatesList);
const bRates = list(bRatesList);
export const nstremeRates = {
  "rates-a/g": list(agRatesList, true),
  "rates-b": list(bRatesList, true),
  "ht-rates": list(["1", "2", "3", "4", "5", "6", "7", "8"], true),
};

// Legacy CAPsMAN exposes HT MCS 0..23. Standalone wireless has a wider range.
const capsRates = list([...bRatesList, ...agRatesList], true);
const capsHt = list(
  Array.from({ length: 24 }, (_, i) => `mcs-${i}`),
  true,
);
const capsVht = list(vhtOptions, true);
export const capsRateFields = {
  basic: capsRates,
  supported: capsRates,
  "ht-basic-mcs": capsHt,
  "ht-supported-mcs": capsHt,
  "vht-basic-mcs": capsVht,
  "vht-supported-mcs": capsVht,
};
export const capsModes = list(["a", "a-turbo", "an", "ac", "b", "g", "g-turbo", "gn"], true);
export const wifiMode = z.enum([
  "ap",
  "meshpoint",
  "station",
  "station-bridge",
  "station-pseudobridge",
]);
const legacyMode = z.enum([
  "alignment-only",
  "ap-bridge",
  "bridge",
  "nstreme-dual-slave",
  "station",
  "station-bridge",
  "station-pseudobridge",
  "station-pseudobridge-clone",
  "station-wds",
  "wds-slave",
]);
const mode = z.union([wifiMode, legacyMode]);
export const wifiBand = z.enum([
  "2ghz-ax",
  "2ghz-be",
  "2ghz-g",
  "2ghz-n",
  "5ghz-a",
  "5ghz-ac",
  "5ghz-ax",
  "5ghz-be",
  "5ghz-n",
  "60ghz-ad",
  "6ghz-ax",
  "6ghz-be",
  "s1ghz-ah",
]);
export const provisioningBands = list(wifiBand.options);
export const provisioningCapabilities = list([
  "beacon-protection",
  "channel-switch",
  "hw-protection-mode",
  "meshpoint",
  "mld-station",
  "mlo",
  "qos-classifier-dscp",
  "sniffer",
  "spectral",
]);
export const legacyBand = z.enum([
  "2ghz-b",
  "2ghz-b/g",
  "2ghz-b/g/n",
  "2ghz-g/n",
  "2ghz-onlyg",
  "2ghz-onlyn",
  "5ghz-a",
  "5ghz-a/n",
  "5ghz-a/n/ac",
  "5ghz-n/ac",
  "5ghz-onlyac",
  "5ghz-onlyn",
]);
const band = z.union([wifiBand, legacyBand]);
export const wifiWidth = z.enum([
  "1/2/4/8mhz",
  "1/2/4mhz",
  "1/2mhz",
  "1080mhz",
  "1mhz",
  "20/40/80+80mhz",
  "20/40/80/160/320mhz",
  "20/40/80/160mhz",
  "20/40/80mhz",
  "20/40mhz",
  "20/40mhz-Ce",
  "20/40mhz-eC",
  "20mhz",
  "2160mhz",
]);
const legacyWidth = z.enum([
  "10mhz",
  "20/40/80/160mhz-Ceeeeeee",
  "20/40/80/160mhz-XXXXXXXX",
  "20/40/80/160mhz-eCeeeeee",
  "20/40/80/160mhz-eeCeeeee",
  "20/40/80/160mhz-eeeCeeee",
  "20/40/80/160mhz-eeeeCeee",
  "20/40/80/160mhz-eeeeeCee",
  "20/40/80/160mhz-eeeeeeCe",
  "20/40/80/160mhz-eeeeeeeC",
  "20/40/80mhz-Ceee",
  "20/40/80mhz-XXXX",
  "20/40/80mhz-eCee",
  "20/40/80mhz-eeCe",
  "20/40/80mhz-eeeC",
  "20/40mhz-Ce",
  "20/40mhz-XX",
  "20/40mhz-eC",
  "20mhz",
  "40mhz-turbo",
  "5mhz",
]);
const width = z.union([wifiWidth, legacyWidth]);
const personal = {
  "beacon-protection": z.enum(["disabled", "enabled"]),
  "connect-group": value,
  "connect-priority": value,
  "disable-pmkid": z.boolean(),
  encryption: list(["ccmp", "ccmp-256", "gcmp", "gcmp-256"]),
  ft: z.boolean(),
  "ft-mobility-domain": uint.max(65535),
  "ft-nas-identifier": value,
  "ft-over-ds": z.boolean(),
  "ft-preserve-vlanid": z.boolean(),
  "ft-r0-key-lifetime": value,
  "ft-reassociation-deadline": value,
  "group-encryption": z.enum(["ccmp", "ccmp-256", "gcmp", "gcmp-256"]),
  "group-key-update": value,
  "management-encryption": z.enum(["cmac", "cmac-256", "gmac", "gmac-256"]),
  "management-protection": z.enum(["allowed", "required"]),
  "multi-passphrase-group": value,
  "sae-anti-clogging-threshold": z.union([uint.max(65535), z.literal("disabled")]),
  "sae-max-failure-rate": z.union([uint.max(65535), z.literal("disabled")]),
  "sae-pwe": z.enum(["both", "hash-to-element", "hunting-and-pecking"]),
  wps: z.enum(["disable", "push-button"]),
};
const certificateMode = z.enum(["verify-certificate", "verify-certificate-with-crl"]);
const commonProfile = {
  "disable-pmkid": personal["disable-pmkid"],
  "group-key-update": personal["group-key-update"],
  "management-protection": personal["management-protection"],
};
const station = cliOptions({
  "eap-username": value,
  "eap-anonymous-identity": value,
  "eap-password": value.describe(
    "Station password for PEAP or TTLS. Never put this in the name or comment.",
  ),
  "eap-certificate-mode": certificateMode,
  "eap-tls-certificate": value,
});
export const managementKey = value
  .regex(/^[^\0\r\n]+$/)
  .optional()
  .describe(
    "Legacy wireless management protection key. For profiles select allowed or required. For clients stage a disabled accept rule for one unicast MAC.",
  );
export const stationPassword = value
  .regex(/^[^\0\r\n]+$/)
  .describe("Legacy PEAP or EAP-TTLS-MSCHAPv2 station password.");
const legacyEap = cliOptions({
  "tls-mode": certificateMode,
  "tls-certificate": value,
  "supplicant-identity": value,
  "radius-eap-accounting": z.boolean(),
  "mschapv2-username": value,
  "mschapv2-password": stationPassword,
});
export const hotspotMacFormats = [
  "XX:XX:XX:XX:XX:XX",
  "XXXX:XXXX:XXXX",
  "XXXXXX:XXXXXX",
  "XX-XX-XX-XX-XX-XX",
  "XXXXXX-XXXXXX",
  "XXXXXXXXXXXX",
  "XX XX XX XX XX XX",
] as const;
export const wirelessMacFormats = [
  ...hotspotMacFormats,
  "xx:xx:xx:xx:xx:xx",
  "xxxx:xxxx:xxxx",
  "xxxxxx:xxxxxx",
  "xx-xx-xx-xx-xx-xx",
  "xxxxxx-xxxxxx",
  "xxxxxxxxxxxx",
  "xx xx xx xx xx xx",
] as const;
export const noLegacyKeys =
  'and wpa-pre-shared-key="" and static-key-0="" and static-key-1="" and static-key-2="" and static-key-3="" and static-sta-private-key=""';
export const wirelessGroupUpdate = z
  .string()
  .refine((value) => {
    const ns = routerOSDurationNanos(value);
    return ns !== null && ns % 1000000000n === 0n && ns >= 30000000000n && ns <= 86400000000000n;
  }, "Use 30..86400 whole seconds.")
  .describe("Legacy group key update interval, 30..86400 whole seconds.");
const legacyProfile = cliOptions({
  "group-ciphers": z.literal("aes-ccm"),
  "unicast-ciphers": z.literal("aes-ccm"),
  "radius-called-format": z.enum(["mac", "mac:ssid", "ssid"]),
  "radius-mac-mode": z.enum(["as-username", "as-username-and-password"]),
  "radius-mac-format": z.enum(wirelessMacFormats),
  "radius-mac-authentication": z.boolean(),
  "radius-mac-accounting": z.boolean(),
  "radius-mac-caching": wifiMacCaching,
  "interim-update": wholeSecondTimer("0s"),
});
const modernProfile = cliOptions({
  ...personal,
  disabled: z.boolean(),
  "dh-groups": list(["19", "20", "21"]),
  "owe-transition-interface": value,
  "eap-accounting": z.boolean(),
});
const sharedProfile = cliOptions(commonProfile);
const modernMethods = list(["tls", "peap", "ttls"]);
export const legacyMethods = list(["passthrough", "eap-tls", "peap", "eap-ttls-mschapv2"]);
export const wifiCredentials = {
  wifi_passphrase: z
    .string()
    .min(1)
    .max(63)
    .regex(/^[ -~]+$/)
    .optional()
    .describe(
      "Wi-Fi or CAPsMAN PSK. Set WPA2/WPA3 PSK authentication explicitly. Minimum 8 characters except for WPA3-only. Use a trusted client.",
    ),
  wifi_eap_password: z
    .string()
    .min(1)
    .max(512)
    .optional()
    .describe(
      "Wi-Fi station password. Set security.authentication-types, security.eap-username, PEAP or TTLS and certificate verification. Use a trusted client.",
    ),
};

export function appendWifiCredentials(
  cmd: Cmd,
  changes: Record<string, string | number | boolean | undefined>,
  psk?: string,
  password?: string,
  field = "security.passphrase",
  modern = true,
) {
  const prefix = field === "passphrase" ? "" : "security.";
  const auth = String(changes[`${prefix}authentication-types`] ?? "").split(",");
  if (password) {
    if (
      !modern ||
      psk ||
      !auth.every((type) => ["wpa2-eap", "wpa3-eap"].includes(type)) ||
      !String(changes[`${prefix}eap-username`] ?? "").trim() ||
      !modernMethods.safeParse(changes[`${prefix}eap-methods`]).success ||
      !String(changes[`${prefix}eap-methods`])
        .split(",")
        .some((method) => method === "peap" || method === "ttls") ||
      !["verify-certificate", "verify-certificate-with-crl"].includes(
        String(changes[`${prefix}eap-certificate-mode`]),
      )
    )
      return "Error: Use only Wi-Fi EAP authentication with a username, PEAP or TTLS and server certificate verification.";
    cmd.set(`${prefix}eap-password`, password);
  }
  if (psk) {
    if (
      field !== "private-passphrase" &&
      !auth.every(
        (type) =>
          type === "wpa2-psk" ||
          (modern && ["wpa2-psk-sha2", "wpa3-psk", "wpa3-psk-gd"].includes(type)),
      )
    )
      return "Error: Select WPA2 or WPA3 PSK authentication for this menu.";
    if (psk.length < 8 && (!modern || auth.some((type) => type.startsWith("wpa2"))))
      return "Error: This passphrase must have at least 8 characters.";
    cmd.set(field, psk);
  }
}

export const profileInputs = {
  ...modernProfile.schema,
  ...station.schema,
  ...legacyEap.schema,
  ...legacyProfile.schema,
  management_protection_key: managementKey,
  eap_methods: z
    .union([modernMethods, legacyMethods])
    .optional()
    .describe(
      "Wi-Fi station methods tls,peap,ttls or legacy passthrough,eap-tls,peap,eap-ttls-mschapv2.",
    ),
  authentication: z
    .enum([
      "wpa2-psk",
      "wpa3-psk",
      "wpa2-psk,wpa3-psk",
      "wpa2-psk-sha2",
      "wpa3-psk-gd",
      "wpa2-eap",
      "wpa3-eap",
      "wpa2-eap,wpa3-eap",
      "wpa3-eap-192",
      "owe",
    ])
    .default("wpa2-psk"),
  passphrase: z
    .string()
    .min(8)
    .max(63)
    .regex(/^[ -~]+$/)
    .optional()
    .describe("Required only for PSK authentication. Use 8–63 printable ASCII characters."),
};

export function appendProfile(
  cmd: Cmd,
  check: Cmd,
  modern: boolean,
  a: z.output<z.ZodObject<typeof profileInputs>>,
) {
  const eap = a.authentication.includes("-eap");
  if (a.authentication.includes("-psk") !== !!a.passphrase)
    return "Error: Supply a passphrase for PSK authentication only.";
  if (
    !eap &&
    (a.eap_methods ||
      a.eap_accounting !== undefined ||
      station.supplied(a) ||
      legacyEap.supplied(a))
  )
    return "Error: EAP settings require enterprise authentication.";
  if (a.eap_methods && !(modern ? modernMethods : legacyMethods).safeParse(a.eap_methods).success)
    return "Error: EAP methods do not match the selected driver.";
  if (!a.authentication.includes("-psk") && (a.multi_passphrase_group || a.wps === "push-button"))
    return "Error: A passphrase group or push-button WPS requires PSK authentication.";
  if (modern) {
    if (a.management_protection_key || legacyProfile.supplied(a) || legacyEap.supplied(a))
      return "Error: These settings require legacy wireless.";
    if (a.owe_transition_interface && a.authentication !== "owe")
      return "Error: Use OWE authentication with an OWE transition interface.";
    if (a.dh_groups && !a.authentication.includes("wpa3-psk"))
      return "Error: dh_groups requires WPA3 SAE.";
    if (
      a.eap_password &&
      (!a.eap_username ||
        (a.eap_methods && !a.eap_methods.split(",").some((x) => x === "peap" || x === "ttls")))
    )
      return "Error: A station password requires an EAP username and PEAP or TTLS.";
    if (a.eap_tls_certificate && a.eap_methods && !a.eap_methods.split(",").includes("tls"))
      return "Error: Include tls when using an EAP client certificate.";
    modernProfile.append(cmd, a);
    if (station.supplied(a) || a.eap_methods) {
      const mode = a.eap_certificate_mode ?? "verify-certificate";
      station.append(cmd, { ...a, eap_certificate_mode: mode });
      check.raw("and").set("eap-certificate-mode", mode);
    }
  } else {
    if (a.authentication !== "wpa2-psk" && a.authentication !== "wpa2-eap")
      return "Error: Legacy wireless requires WPA2 for this tool.";
    if (
      station.supplied(a) ||
      [...modernProfile.names.keys()].some(
        (k) => !sharedProfile.names.has(k) && a[k as keyof typeof a] !== undefined,
      )
    )
      return "Error: These settings require the Wi-Fi driver.";
    if (
      a.group_key_update !== undefined &&
      !wirelessGroupUpdate.safeParse(a.group_key_update).success
    )
      return `Error: ${wirelessGroupUpdate.description}`;
    const tls = a.eap_methods?.split(",").includes("eap-tls");
    if (!tls && (a.tls_mode || a.tls_certificate))
      return "Error: Legacy TLS options require eap-tls.";
    if (
      a.mschapv2_password &&
      (!a.mschapv2_username ||
        !a.eap_methods?.split(",").some((x) => x === "peap" || x === "eap-ttls-mschapv2"))
    )
      return "Error: Legacy station password requires an MSCHAPv2 username and PEAP or EAP-TTLS-MSCHAPv2.";
    if (a.management_protection_key && !a.management_protection)
      return "Error: Select allowed or required management protection with a key.";
    cmd.set("mode", "dynamic-keys").opt("management-protection-key", a.management_protection_key);
    if (a.management_protection)
      check.raw("and").set("management-protection", a.management_protection);
    if (a.management_protection_key) check.raw('and management-protection-key!=""');
    if (a.mschapv2_password) check.raw('and mschapv2-password!=""');
    sharedProfile.append(cmd, a);
    legacyProfile.append(cmd, a);
    const mode = a.tls_mode ?? "verify-certificate";
    legacyEap.append(cmd, tls ? { ...a, tls_mode: mode } : a);
    if (tls) check.raw("and").set("tls-mode", mode);
  }
  cmd
    .opt("eap-methods", a.eap_methods)
    .opt(modern ? "passphrase" : "wpa2-pre-shared-key", a.passphrase);
}
const shared = {
  arp: z.enum(["disabled", "enabled", "local-proxy-arp", "proxy-arp", "reply-only"]),
  "arp-timeout": value,
  "disable-running-check": z.boolean(),
  l2mtu: radioMtu,
  "mac-address": mac,
  "master-interface": interfaceName(
    "Parent interface for a virtual AP, required by legacy wireless",
  ),
  mtu: radioMtu,
};
const modern = cliOptions(
  {
    ...shared,
    ...wifiDriverOverrides,
    aaa: value,
    "aaa.called-format": value,
    "aaa.calling-format": value,
    "aaa.interim-update": wifiInterimUpdate,
    "aaa.mac-caching": wifiMacCaching,
    "aaa.nas-identifier": value,
    "aaa.password-format": value,
    "aaa.username-format": value,
    channel: value,
    "channel.afc": z.boolean(),
    "channel.band": band,
    "channel.deprioritize-unii-3-4": z.boolean(),
    "channel.frequency": value,
    "channel.preamble-puncturing": z.boolean(),
    "channel.reselect-interval": wifiReselectInterval,
    "channel.reselect-time": wifiReselectTime,
    "channel.secondary-frequency": value,
    "channel.skip-dfs-channels": z.enum(["10min-cac", "all", "disabled"]),
    "channel.width": width,
    configuration: value,
    "configuration.antenna-gain": gain,
    "configuration.beacon-interval": wifiBeacon,
    "configuration.chains": wifiChains,
    "configuration.country": value,
    "configuration.distance": wifiDistance,
    "configuration.dtim-period": uint.min(1).max(255),
    "configuration.hide-ssid": z.boolean(),
    "configuration.hw-protection-mode": z.enum(["cts-to-self", "none", "rts-cts"]),
    "configuration.installation": z.enum(["indoor", "outdoor"]),
    "configuration.manager": z.enum(["capsman", "capsman-or-local", "easymesh", "local"]),
    "configuration.max-clients": uint.min(1).max(1000),
    "configuration.mode": mode,
    "configuration.multicast-enhance": z.enum(["disabled", "enabled"]),
    "configuration.qos-classifier": z.enum(["dscp-high-3-bits", "priority"]),
    "configuration.ssid": wifiSsid,
    "configuration.station-roaming": z.boolean(),
    "configuration.tx-chains": wifiChains,
    "configuration.tx-power": power,
    datapath: value,
    "datapath.batman-adv": value,
    "datapath.bridge": value,
    "datapath.bridge-cost": uint.min(1).max(200000000),
    "datapath.bridge-horizon": z.union([uint, z.literal("none")]),
    "datapath.client-isolation": z.boolean(),
    "datapath.interface-list": value,
    "datapath.openflow-switch": value,
    "datapath.traffic-processing": z.enum(["on-cap", "on-capsman", "on-capsman-secure"]),
    "datapath.vlan-id": z.union([uint.min(1).max(4095), z.literal("none")]),
    interworking: value,
    "interworking.3gpp-info": value,
    "interworking.3gpp-info-raw": value,
    "interworking.authentication-types": value,
    "interworking.connection-capabilities": value,
    "interworking.domain-names": value,
    "interworking.esr": z.boolean(),
    "interworking.hessid": mac,
    "interworking.hotspot20": z.boolean(),
    "interworking.hotspot20-dgaf": z.boolean(),
    "interworking.internet": z.boolean(),
    "interworking.ipv4-availability": z.enum([
      "double-nated",
      "not-available",
      "port-restricted",
      "port-restricted-double-nated",
      "port-restricted-single-nated",
      "public",
      "single-nated",
      "unknown",
    ]),
    "interworking.ipv6-availability": z.enum(["available", "not-available", "unknown"]),
    "interworking.network-type": z.enum([
      "emergency-only",
      "personal-device",
      "private",
      "private-with-guest",
      "public-chargeable",
      "public-free",
      "test",
      "wildcard",
    ]),
    "interworking.operational-classes": value,
    "interworking.operator-names": value,
    "interworking.realms": value,
    "interworking.realms-raw": value,
    "interworking.roaming-ois": value,
    "interworking.uesa": z.boolean(),
    "interworking.venue": value,
    "interworking.venue-names": value,
    "interworking.wan-at-capacity": z.boolean(),
    "interworking.wan-downlink": uint,
    "interworking.wan-downlink-load": uint,
    "interworking.wan-measurement-duration": uint,
    "interworking.wan-status": z.enum(["down", "reserved", "test", "up"]),
    "interworking.wan-symmetric": z.boolean(),
    "interworking.wan-uplink": uint,
    "interworking.wan-uplink-load": uint,
    "mld-interface": value,
    "mld-name": value,
    "radio-mac": mac,
    security: value,
    "security.authentication-types": list([
      "wpa2-psk",
      "wpa2-psk-sha2",
      "wpa2-eap",
      "wpa3-psk",
      "wpa3-psk-gd",
      "owe",
      "wpa3-eap",
      "wpa3-eap-192",
    ]),
    "security.beacon-protection": personal["beacon-protection"],
    "security.connect-group": personal["connect-group"],
    "security.connect-priority": personal["connect-priority"],
    "security.dh-groups": list(["19", "20", "21"]),
    "security.disable-pmkid": personal["disable-pmkid"],
    "security.eap-accounting": z.boolean(),
    "security.eap-anonymous-identity": value,
    "security.eap-certificate-mode": z.enum(["verify-certificate", "verify-certificate-with-crl"]),
    "security.eap-methods": list(["tls", "peap", "ttls"]),
    "security.eap-tls-certificate": value,
    "security.eap-username": value,
    "security.encryption": personal.encryption,
    "security.ft": personal.ft,
    "security.ft-mobility-domain": personal["ft-mobility-domain"],
    "security.ft-nas-identifier": personal["ft-nas-identifier"],
    "security.ft-over-ds": personal["ft-over-ds"],
    "security.ft-preserve-vlanid": personal["ft-preserve-vlanid"],
    "security.ft-r0-key-lifetime": personal["ft-r0-key-lifetime"],
    "security.ft-reassociation-deadline": personal["ft-reassociation-deadline"],
    "security.group-encryption": personal["group-encryption"],
    "security.group-key-update": personal["group-key-update"],
    "security.management-encryption": personal["management-encryption"],
    "security.management-protection": personal["management-protection"],
    "security.multi-passphrase-group": personal["multi-passphrase-group"],
    "security.owe-transition-interface": value,
    "security.sae-anti-clogging-threshold": personal["sae-anti-clogging-threshold"],
    "security.sae-max-failure-rate": personal["sae-max-failure-rate"],
    "security.sae-pwe": personal["sae-pwe"],
    "security.wps": personal.wps,
    steering: value,
    "steering.2g-probe-delay": z.boolean(),
    "steering.neighbor-group": value,
    "steering.rrm": z.boolean(),
    "steering.transition-request-count": z.union([uint, z.literal("unlimited")]),
    "steering.transition-request-period": wholeSecondTimer("0s"),
    "steering.transition-threshold": z.int().min(-2147483648).max(2147483647),
    "steering.transition-threshold-time": wholeSecondTimer("0s"),
    "steering.transition-time": wifiTransitionTime,
    "steering.wnm": z.boolean(),
  },
  wifiInputNames,
);
const nv2Fields = {
  "nv2-cell-radius": uint.min(10).max(200),
  "nv2-downlink-ratio": uint.min(20).max(80),
  "nv2-mode": z.enum(["dynamic-downlink", "fixed-downlink", "sync-master", "sync-slave"]),
  "nv2-noise-floor-offset": z.union([uint.max(20), value.regex(/^(?:default|[0-9]|1[0-9]|20)$/)]),
  "nv2-qos": z.enum(["default", "frame-priority"]),
  "nv2-queue-count": uint.min(2).max(8),
  "nv2-security": z.literal("enabled"),
  "tdma-period-size": z.enum(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "auto"]),
};
export const nv2Options = cliOptions(nv2Fields);
const nv2Secret = value.regex(/^[^\0\r\n]+$/);
export const nv2Credentials = cliOptions({
  "nv2-preshared-key": nv2Secret.describe(
    "Shared by Nv2 peers. Use driver wireless, disabled=true and nv2_security=enabled on a physical radio.",
  ),
  "nv2-sync-secret": nv2Secret
    .refine((v) => new TextEncoder().encode(v).length <= 32, "Maximum 32 bytes")
    .describe(
      "Shared by synchronized Nv2 APs. Up to 32 bytes. Use a disabled physical wireless AP with sync-master or sync-slave.",
    ),
});
export const virtualApProtocol =
  "and (wireless-protocol=802.11 or wireless-protocol=any or wireless-protocol=unspecified)";
export const virtualApParent = `${
  virtualApProtocol
} and (mode=ap-bridge or mode=bridge or mode=station or mode=wds-slave)`;
// A legacy add can only create a virtual AP. Reject stale client inputs before Zod can strip them.
export const virtualWireless = {
  ...Object.fromEntries(
    [...nv2Options.names.keys(), ...nv2Credentials.names.keys()].map((k) => [
      k,
      z
        .never()
        .optional()
        .describe("Unavailable on virtual APs. Use update_wireless_interface on a physical radio."),
    ]),
  ),
  wireless_protocol: z.enum(["802.11", "any", "unspecified"]).optional(),
};
const legacyFields = {
  "allow-sharedkey": z
    .literal(false)
    .describe("Disable unauthenticated WEP shared-key associations on legacy wireless."),
  ...shared,
  "adaptive-noise-immunity": z.enum(["ap-and-client-mode", "client-mode", "none"]),
  "ampdu-priorities": list(["0", "1", "2", "3", "4", "5", "6", "7"]),
  "amsdu-limit": uint.max(8192),
  "amsdu-threshold": uint.max(8192),
  "antenna-gain": gain,
  "antenna-mode": z.enum(["ant-a", "ant-b", "rxa-txb", "txa-rxb"]),
  area: value,
  band,
  "basic-rates-a/g": agRates,
  "basic-rates-b": bRates,
  "bridge-mode": z.enum(["disabled", "enabled"]),
  "burst-time": value,
  "channel-width": width,
  compression: z.boolean(),
  country: value,
  "default-ap-tx-limit": uint,
  "default-authentication": z.boolean(),
  "default-client-tx-limit": uint,
  "default-forwarding": z.boolean(),
  "disconnect-timeout": value,
  distance,
  "frame-lifetime": uint,
  frequency: value,
  "frequency-mode": z.enum(["manual-txpower", "regulatory-domain", "superchannel"]),
  "frequency-offset": z
    .number()
    .int()
    .min(-2147483648)
    .max(2147483647)
    .describe("Signed converter offset in MHz"),
  "guard-interval": z.enum(["any", "long"]),
  "hide-ssid": z.boolean(),
  "ht-basic-mcs": htMcs,
  "ht-supported-mcs": htMcs,
  "hw-fragmentation-threshold": z.union([uint.min(256).max(3000), z.literal("disabled")]),
  "hw-protection-mode": z.enum(["cts-to-self", "none", "rts-cts"]),
  "hw-protection-threshold": uint.max(65535),
  "hw-retries": uint.max(15),
  installation: z.enum(["any", "indoor", "outdoor"]),
  "interworking-profile": value,
  "keepalive-frames": z.enum(["enabled", "disabled"]),
  "max-station-count": uint.min(1).max(2007),
  mode,
  "multicast-buffering": z.enum(["enabled", "disabled"]),
  "multicast-helper": z.enum(["default", "dhcp", "disabled", "full"]),
  "noise-floor-threshold": value,
  ...nv2Fields,
  "on-fail-retry-time": value,
  "preamble-mode": z.enum(["both", "long", "short"]),
  "prism-cardtype": z.enum(["100mW", "200mW", "30mW"]),
  "radio-name": value.describe("Legacy radio label advertised to peers"),
  "rate-selection": z.literal("advanced"),
  "rate-set": z.enum(["configured", "default"]),
  "rx-chains": list(["0", "1", "2", "3"]),
  "scan-list": value,
  "secondary-frequency": value,
  "security-profile": value,
  "skip-dfs-channels": z.enum(["10min-cac", "all", "disabled"]),
  ssid: wifiSsid,
  "station-bridge-clone-mac": mac,
  "station-roaming": z.enum(["disabled", "enabled"]),
  "supported-rates-a/g": agRates,
  "supported-rates-b": bRates,
  "tx-chains": list(["0", "1", "2", "3"]),
  "tx-power": power,
  "tx-power-mode": z.enum(["all-rates-fixed", "card-rates", "default", "manual-table"]),
  "update-stats-interval": value,
  "vht-basic-mcs": vhtMcs,
  "vht-supported-mcs": vhtMcs,
  "vlan-id": uint.min(1).max(4094),
  "vlan-mode": z.enum(["no-tag", "use-service-tag", "use-tag"]),
  "wds-cost-range": value,
  "wds-default-bridge": value,
  "wds-default-cost": uint.describe("Use 1..200000000. RouterOS 6 also accepts 0..4294967295."),
  "wds-ignore-ssid": z.boolean(),
  "wds-mode": z.enum(["disabled", "dynamic", "dynamic-mesh", "static", "static-mesh"]),
  "wireless-protocol": z.enum([
    "802.11",
    "any",
    "nstreme",
    "nv2",
    "nv2-nstreme",
    "nv2-nstreme-802.11",
    "unspecified",
  ]),
  "wmm-support": z.enum(["disabled", "enabled", "required"]),
  "wps-mode": z.enum(["disabled", "push-button", "push-button-5s", "push-button-virtual-only"]),
};
const legacy = cliOptions(legacyFields);

export const legacyRadioReset = z
  .strictObject({
    ...legacyFields,
    band: legacyBand,
    "channel-width": legacyWidth,
    "frequency-mode": z.literal("regulatory-domain"),
    comment: z.string(),
  })
  .partial()
  .extend({
    name: interfaceName(),
    disabled: z.literal(true),
    "allow-sharedkey": z.literal(false),
    "wps-mode": z.literal("disabled"),
    "mac-address": mac,
    mode: legacyMode,
    ssid: wifiSsid,
    "wireless-protocol": legacyFields["wireless-protocol"],
  });

// Reset takes native field names. Keep the modern driver's validators without legacy-only choices.
export const wifiInterfaceReset = z.strictObject({
  ...Object.fromEntries(
    [...modern.names].map(([input, field]) => [
      field,
      modern.schema[input as keyof typeof modern.schema],
    ]),
  ),
  name: interfaceName().optional(),
  comment: z.string().optional(),
  disabled: z.literal(true),
  "configuration.mode": wifiMode.optional(),
  "configuration.distance": wifiDistance.optional(),
  "configuration.antenna-gain": uint.max(30).optional(),
  "configuration.tx-power": uint.max(40).optional(),
  "channel.band": wifiBand.optional(),
  "channel.width": wifiWidth.optional(),
});

export const wirelessSettings = {
  ...wifiCredentials,
  ...modern.schema,
  ...legacy.schema,
  disabled: z.boolean().optional(),
  comment: z.string().optional(),
};
type Settings = z.infer<z.ZodObject<typeof wirelessSettings>>;

// The same profile fields disappear from add, set and reset on CHR 7.17.2.
const missingProfiles7172: Record<string, string[]> = {
  channel: ["afc", "deprioritize-unii-3-4", "preamble-puncturing", "reselect-time"],
  datapath: ["traffic-processing"],
  interworking: ["3gpp-info-raw", "realms-raw"],
  security: ["beacon-protection"],
  steering: [
    "2g-probe-delay",
    "transition-request-count",
    "transition-request-period",
    "transition-threshold",
    "transition-threshold-time",
    "transition-time",
  ],
};
const missingOverrides7172 = Object.entries(missingProfiles7172).flatMap(([group, fields]) =>
  fields.map((k) => `${group}.${k}`),
);
const missingWifi7172: Record<string, string[]> = {
  ...missingProfiles7172,
  configuration: [...missingOverrides7172, "hw-protection-mode", "max-clients"],
  wifi: [
    ...missingOverrides7172,
    "configuration.hw-protection-mode",
    "configuration.max-clients",
    "mld-interface",
    "mld-name",
  ],
  cap: ["mld-datapath", "mld-static"],
  provisioning: ["multi-link-mode", "supported-hw-caps"],
};

/** Match both dedicated input aliases and native CLI properties before changing a radio. */
export async function wifiVersionError(
  ctx: { device?: string },
  fields: Record<string, unknown>,
  unset: string[] = [],
  menu = "/interface/wifi",
) {
  if (Number(fields.mtu) > Number(fields.l2mtu)) return "Error: Radio MTU cannot exceed L2MTU.";
  if (menu === "/interface/wifi" || menu.startsWith("/interface/wifi/")) {
    const unavailable = missingWifi7172[menu.split("/").at(-1)!];
    const missing = menu.startsWith("/interface/wifi/network")
      ? menu
      : unavailable &&
        [...Object.keys(fields).filter((k) => fields[k] !== undefined), ...unset]
          .map((k) => modern.names.get(k.replaceAll("-", "_")) ?? k.replaceAll("_", "-"))
          .find((k) => unavailable.includes(k));
    if (missing && isRouterOS7172(await routerOSVersion(ctx.device)))
      return `Error: RouterOS 7.17.2 lacks ${missing}. No change sent.`;
  }
  const cost = fields.wds_default_cost ?? fields["wds-default-cost"];
  if (cost !== undefined) return bridgePortCostError(ctx, cost);
  const width = fields.channel_width ?? fields["channel.width"] ?? fields.width;
  const auth =
    fields.authentication ??
    fields.authentication_types ??
    fields["security.authentication-types"] ??
    fields["authentication-types"];
  const feature =
    typeof auth === "string" && auth.split(",").includes("wpa3-psk-gd")
      ? "wpa3-psk-gd"
      : width === "1080mhz"
        ? "1080mhz"
        : ["datapath_batman_adv", "datapath.batman-adv", "batman-adv", "default-country"].find(
            (key) =>
              fields[key] !== undefined ||
              unset.some((k) => k === key || k.replaceAll("-", "_") === key),
          );
  // 7.25.3 stores values above the 7.26 Interworking limits.
  let rangeError: string | undefined;
  for (const [key, max] of [
    ["wan-downlink-load", 255],
    ["wan-uplink-load", 255],
    ["wan-measurement-duration", 65535],
  ] as const) {
    const value =
      fields[key] ??
      fields[`interworking.${key}`] ??
      fields[`interworking_${key.replaceAll("-", "_")}`];
    if (value === undefined) continue;
    if ((typeof value !== "string" && typeof value !== "number") || !/^\d+$/.test(String(value)))
      return `Error: Expected a nonnegative integer for ${key}.`;
    if (Number(value) > max) rangeError = `Error: ${key} must be 0..${max} on RouterOS 7.26.`;
  }
  if (!feature && !rangeError) return;
  const version = await routerOSVersion(ctx.device);
  if (version && (version.major < 7 || (version.major === 7 && version.minor < 26)))
    return feature
      ? `Error: ${feature} requires RouterOS 7.26 or later. No changes were made.`
      : undefined;
  return rangeError;
}

const wifiUnset = new Set(dedicatedUnset["/interface/wifi"]!.split(" "));

/** Some radios expose a second CLI layout. Verify the operation and only the requested local overrides. */
export async function prepareWifiOverrides(
  ctx: ToolContext,
  path: string,
  operation: "add" | "set",
  fields: Record<string, unknown>,
  unset: string[] = [],
) {
  const profile = path === "/interface wifi configuration";
  if (!profile && path !== "/interface wifi" && path !== "/interface wifiwave2") {
    const source =
      path === "/caps-man actual-interface-configuration" ? "/caps-man interface" : path;
    const datapath = source === "/interface wifi datapath" || source === "/caps-man datapath";
    if (
      !datapath &&
      source !== "/caps-man configuration" &&
      source !== "/caps-man interface" &&
      source !== "/interface wifi network"
    )
      return;
    const key = datapath ? "openflow-switch" : "datapath.openflow-switch";
    if (fields[key] === undefined && !unset.includes(key)) return;
    // These rows lack values=config. RouterOS 6 also lacks console inspect and JSON serialization.
    return async (id: string) => {
      const find = new Cmd(`${source} find where`).set(".id", id);
      const saved = await readRowValues(ctx, source, find, [key]);
      if (saved?.[0] !== (fields[key] ?? ""))
        return "Error: OpenFlow switch unconfirmed. Check the row before retrying.";
    };
  }
  const expected = new Map<string, unknown>();
  for (const key of [
    ...Object.keys(profile ? wifiDriverFields : wifiDriverOverrides),
    "datapath.openflow-switch",
  ]) {
    const alias = key.replaceAll(/[.-]/g, "_");
    const value = fields[key] ?? fields[alias];
    if (
      value !== undefined ||
      unset.some((field) => field.replaceAll("-", "_") === alias || field === key)
    )
      expected.set(key, value);
  }
  if (!expected.size) return;
  const command = `${path.replaceAll(" ", "/")}/${operation}`;
  const available = await inspectArguments(command, ctx, true).catch(() => undefined);
  const keys = [...expected.keys()];
  const missing = keys.find((key) => !available?.has(key));
  if (missing) return `Error: Cannot verify ${missing} on ${command}. No change sent.`;
  return async (id: string) => {
    const failure =
      "Error: Wi-Fi overrides unconfirmed. Check the saved configuration before retrying.";
    const get = new Cmd(`${path} get`).set("number", id).set("values", "config");
    // Keep credentials on the device. JSON alone loses fractional seconds for native time values.
    const read = `:local state [${get.build()}]; :local seen {"checked"=true}; :foreach k in={${keys.map(quoted).join(";")}} do={ :local v ($state->$k); :if ([:typeof $v]="time") do={ :set v [:tostr $v] }; :set ($seen->$k) $v }; :put [:serialize to=json options=json.no-string-conversion value=$seen]`;
    try {
      const saved = JSON.parse(await executeMikrotikCommand(read, ctx));
      if (saved?.checked !== true) return failure;
      for (const [key, value] of expected) {
        const actual = saved[key];
        if (value === undefined) {
          if (Object.hasOwn(saved, key)) return failure;
        } else if (key.endsWith("rx-chains")) {
          if (typeof value !== "string") return failure;
          const mask = [...new Set(value.split(","))].sort().join(",");
          if (!Array.isArray(actual) || actual.map(String).sort().join(",") !== mask)
            return failure;
        } else if (key.endsWith("frame-lifetime") || key.endsWith("disconnect-timeout")) {
          if (
            typeof actual !== "string" ||
            typeof value !== "string" ||
            routerOSDurationNanos(actual) !== routerOSDurationNanos(value)
          )
            return failure;
        } else if (actual !== value) return failure;
      }
    } catch {
      return failure;
    }
  };
}

export function applyWirelessSettings(
  cmd: Cmd,
  wifi: boolean,
  a: Settings,
  unset?: string[],
): string | undefined {
  const driver = wifi ? modern : legacy;
  const other = wifi ? legacy : modern;
  for (const key of other.names.keys()) {
    if (!driver.names.has(key) && a[key as keyof Settings] !== undefined)
      return `Error: ${key} requires ${wifi ? "legacy wireless." : "the Wi-Fi driver."}`;
  }
  for (const field of unset ?? []) {
    const key = field.replaceAll("-", "_");
    const allowed = wifi
      ? wifiUnset.has(driver.names.get(key) ?? "")
      : key === "disabled" || driver.names.has(key);
    if (key !== "comment" && !allowed)
      return wifi && key === "arp_timeout"
        ? "Error: Set arp_timeout=auto to restore the default Wi-Fi ARP timeout."
        : `Error: Unsupported wireless property to unset: ${field}`;
    if (a[key as keyof Settings] !== undefined)
      return `Error: Cannot set and unset ${field} together.`;
  }
  const mode = wifi && a.mode === "ap-bridge" ? "ap" : a.mode;
  if (mode && !(wifi ? wifiMode : legacyMode).safeParse(mode).success)
    return "Error: Unsupported mode for this wireless driver.";
  if (a.band && !(wifi ? wifiBand : legacyBand).safeParse(a.band).success)
    return "Error: Unsupported band for this wireless driver.";
  if (a.channel_width && !(wifi ? wifiWidth : legacyWidth).safeParse(a.channel_width).success)
    return "Error: Unsupported channel width for this wireless driver.";
  if (wifi && a.distance !== undefined && !wifiDistance.safeParse(a.distance).success)
    return `Error: Wi-Fi distance must be in kilometers. ${wifiDistance.description}`;
  if (wifi && ((a.tx_power ?? 0) < 0 || (a.antenna_gain ?? 0) > 30))
    return "Error: Wi-Fi requires tx_power 0..40 and antenna_gain 0..30.";
  const settings = { ...a, mode };
  if (wifi && settings.interworking_authentication_types) {
    const err = appendInterworkingAuth(
      cmd,
      "interworking.authentication-types",
      settings.interworking_authentication_types,
    );
    if (err) return err;
    delete settings.interworking_authentication_types;
  }
  driver
    .append(cmd, settings)
    .bool("disabled", a.disabled)
    .opt("comment", a.comment)
    .unset(unset, driver.names);
  // Cmd.opt skips "", but RouterOS distinguishes an empty array from an inherited mask.
  if (wifi && a.chains === "") cmd.set("configuration.chains", "");
  if (wifi && a.configuration_tx_chains === "") cmd.set("configuration.tx-chains", "");
  if (a.wifi_passphrase || a.wifi_eap_password) {
    if (!wifi || !a.disabled || unset?.length)
      return "Error: Stage inline Wi-Fi credentials with disabled=true and without unset.";
    return appendWifiCredentials(
      cmd,
      {
        "security.authentication-types": a.authentication_types,
        "security.eap-username": a.security_eap_username,
        "security.eap-methods": a.security_eap_methods,
        "security.eap-certificate-mode": a.security_eap_certificate_mode,
      },
      a.wifi_passphrase,
      a.wifi_eap_password,
    );
  }
}
