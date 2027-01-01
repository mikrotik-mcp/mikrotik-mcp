import { createHash, randomBytes } from "node:crypto";
import type { ToolContext } from "../core/context";
import { referenceCondition, ripKeyChainError } from "./_row-operation";
import { routerOSVersion, bgpFamilyField } from "../core/routeros-v6";
import { Cmd, quoted } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { routerOSDurationNanos } from "../core/routeros-time";
import { ripTemplatePassword } from "../core/schema";
import { z } from "zod";
import { counterStartText, managerQuantity, isManagerQuantity } from "../core/user-manager-fields";
import {
  resetCredentials,
  routingResetFields,
  managerResetFields,
} from "../core/routeros-config-fields";
import { bgpAsText } from "./_bgp-row";
import { bgpResetError, bgpAddressText } from "./_bgp-reset";
import { appendWifiCredentials, mac, singleWifiClient, wifiInterfaceReset } from "./_wifi-options";

type Values = Record<string, string | number | boolean>;

// Never return a reusable password digest in a preview or bring a stored password off the router.
const salt = randomBytes(32).toString("hex");

/** Compare local overrides while retaining subsecond timers and unordered authentication lists. */
function matches(key: string, value: unknown, want: Values[string]) {
  if (value === undefined)
    return (key === "passive" && want === false) || (key === "comment" && want === "");
  if (
    Array.isArray(value) &&
    want === "" &&
    ["interfaces", "networks", "source-addresses"].includes(key)
  )
    return value.length === 0;
  if (Array.isArray(value) && ["networks", "source-addresses", "transport-addresses"].includes(key))
    return (
      JSON.stringify(value.map((v) => bgpAddressText(String(v)))) ===
      JSON.stringify(String(want).split(",").map(bgpAddressText))
    );
  if (typeof want === "boolean") return value === want;
  if (Array.isArray(value)) {
    const requested =
      key === "days" ? [...new Set(String(want).split(","))] : String(want).split(",");
    if (
      key === "days" ||
      key.endsWith("authentication-types") ||
      key.endsWith("encryption") ||
      ["input.add-path", "output.add-path", "afi", "output.redistribute"].includes(key)
    )
      return JSON.stringify(value.map(String).sort()) === JSON.stringify(requested.sort());
    return JSON.stringify(value.map(String)) === JSON.stringify(requested);
  }
  if (typeof value !== "string" && typeof value !== "number") return false;
  if (String(value) === String(want)) return true;
  if (
    want === "none" &&
    ["vlan-id", "datapath.vlan-id", "bridge-horizon", "datapath.bridge-horizon"].includes(key)
  )
    return value === 0;
  if (want === "unlimited" && key.endsWith("transition-request-count")) return value === 4294967295;
  if (want === "disabled") {
    if (key.endsWith("sae-anti-clogging-threshold")) return value === 4294967295;
    if (key.endsWith("sae-max-failure-rate")) return value === 0;
  }
  if (key === "time") {
    const [range, ...days] = String(value).split(",");
    const [target, ...requested] = String(want).split(",");
    const times = range!.split("-").map(routerOSDurationNanos);
    const expected = target!.split("-").map(routerOSDurationNanos);
    return (
      times.length === expected.length &&
      times.every((n, i) => n !== null && n === expected[i]) &&
      days.sort().join(",") === [...new Set(requested)].sort().join(",")
    );
  }
  if (
    key === "radio-mac" ||
    key === "mac-address" ||
    key === "mac-address-mask" ||
    key === "interworking.hessid" ||
    key === "iw-hessid"
  )
    return String(value).toUpperCase() === String(want).toUpperCase();
  if (key === "as" || key === "remote.as") return String(value) === bgpAsText(String(want));
  if (key === "local.address" || key === "remote.address" || key === "transport")
    return bgpAddressText(String(value)) === bgpAddressText(String(want));
  if (key.endsWith("ft-mobility-domain")) return Number(value) === Number(want);
  if (
    key !== "transmit-delay" &&
    key !== "allow-signal-out-of-range" &&
    !/(?:interval|interim-update|mac-caching|lifetime|deadline|key-update|period|time)$/.test(key)
  )
    return false;
  return sameDuration(value, want);
}
function sameDuration(value: unknown, want: Values[string]) {
  const duration = routerOSDurationNanos(String(want));
  return duration !== null && routerOSDurationNanos(String(value)) === duration;
}

/** CAPsMAN reports primary frequencies in kHz and stores legacy rate masks in canonical order. */
function capsMatches(key: string, value: unknown, want: Values[string]) {
  const field = key.split(".").at(-1)!;
  if (field === "reselect-interval" || field === "reselect-time") {
    const [min, max = min] = String(want).split("..");
    const [low, high = low] = String(value).split("..");
    return sameDuration(low, min!) && sameDuration(high, max!);
  }
  if (Array.isArray(value)) {
    if (want === "") return !value.length;
    const items = String(want).split(",");
    if (field === "frequency" || field === "secondary-frequency")
      return (
        value.length === items.length &&
        items.every((s, i) =>
          field === "frequency"
            ? value[i] === Math.round(Number(s) * 1000)
            : value[i] === "disabled"
              ? s === "disabled" || Number(s) === 0
              : Number(value[i]) === Number(s),
        )
      );
    if (["basic", "supported", "ht-basic-mcs", "ht-supported-mcs"].includes(field))
      return (
        JSON.stringify(value.map(String).sort()) === JSON.stringify([...new Set(items)].sort())
      );
  }
  return matches(key, value, want);
}

/** CMR and Wi-Fi normalize the same radio controls. Keep the order of channel lists and labels. */
export function assignmentMatches(key: string, actual: unknown, expected: Values[string]) {
  if (key === "ids") return actual === String(expected).toUpperCase();
  if (key === "channel.preamble-puncturing") return actual === (expected ? "yes" : "no");
  if (key === "configuration.distance" || key === "distance")
    return actual === Math.round(Number(expected) * 1000);
  if (
    key === "channel.reselect-time" ||
    key === "channel.reselect-interval" ||
    key === "channel.secondary-frequency"
  )
    return capsMatches(key, actual, expected);
  if (Array.isArray(actual)) {
    if (expected === "") return actual.length === 0;
    const items = String(expected).split(",");
    if (key.endsWith("chains"))
      return (
        JSON.stringify(actual.map(String).sort()) === JSON.stringify([...new Set(items)].sort())
      );
    if (key === "channel.frequency")
      return (
        JSON.stringify(actual) ===
        JSON.stringify(items.map((v) => v.replace(/\d+(?:\.\d+)?/g, (n) => String(Number(n)))))
      );
  }
  if (typeof actual === "number" && String(expected).trim() !== "")
    return actual === Number(expected);
  return matches(key, actual, expected);
}

/** CAPsMAN profiles have no disabled flag and can affect multiple provisioned radios. */
export function sharedCapsProfile(menu: string) {
  return [
    "/caps-man/configuration",
    "/caps-man/security",
    "/caps-man/channel",
    "/caps-man/rates",
    "/caps-man/datapath",
  ].includes(menu);
}

/** Match a reference anywhere in the slave list, including disabled provisioning rules. */
export function capsUnused(menu: string, name: string | Cmd) {
  const field = menu.slice("/caps-man/".length);
  const value = typeof name === "string" ? quoted(name) : `[${name.build()}]`;
  const interfaces = new Cmd("/caps-man interface find where").raw(`${field}=${value}`);
  const profiles =
    field !== "configuration"
      ? new Cmd("/caps-man configuration find where").raw(`${field}=${value}`)
      : new Cmd("/caps-man provisioning find where").raw(
          `master-configuration=${value} or ${value} in slave-configurations`,
        );
  return ` and [:len [${interfaces.build()}]]=0 and [:len [${profiles.build()}]]=0`;
}

/** Keep a reset on the same routing object and refuse to omit existing scope restrictions. */
async function routingGuard(
  ctx: ToolContext,
  menu: string,
  find: Cmd,
  values: Values,
  secrets: Record<string, string | undefined>,
) {
  find.raw("and !dynamic");
  const ospf = menu.startsWith("/routing/ospf/");
  const template = menu.endsWith("/interface-template");
  const ripKeys = menu === "/routing/rip/keys";
  const requireCurrent = (field: string) => find.raw("and").set(field, values[field]!);
  if (ripKeys) {
    const from = values["valid-from"],
      till = values["valid-till"];
    if (
      !secrets.secret ||
      !ripTemplatePassword.safeParse(secrets.secret).success ||
      values["key-id"] === undefined
    )
      return "Error: Supply the current key-id and a replacement RIP secret of at most 16 bytes.";
    if (from && till && String(from) >= String(till))
      return "Error: valid-till must follow valid-from.";
    // RouterOS retains omitted validity bounds, which could invert the requested interval.
    if (!from) find.raw("and !valid-from");
    if (!till) find.raw("and !valid-till");
    requireCurrent("key-id");
    const keys = new Cmd("/routing rip keys find where")
      .set("chain", values.chain!)
      .raw("and")
      .set("key-id", values["key-id"]!);
    return ` and [:len [${keys.build()}]]=1`;
  }
  if (ospf) {
    if (secrets.ospf_auth_key || values.auth !== undefined || values["auth-id"] !== undefined) {
      if (
        !secrets.ospf_auth_key ||
        !["sha256", "sha384", "sha512"].includes(String(values.auth)) ||
        values["auth-id"] === undefined
      )
        return "Error: Supply ospf_auth_key, auth-id and auth=sha256, sha384 or sha512 together.";
    } else find.raw("and !auth");
    if (values.passive === undefined) find.raw("and !passive");
    if (!template) {
      if (values.type === "virtual-link") {
        if (
          !values["vlink-transit-area"] ||
          !z.ipv4().safeParse(values["vlink-neighbor-id"]).success ||
          values.interface !== undefined ||
          values.address !== undefined
        )
          return "Error: Supply the current virtual link neighbor ID and transit area without interface or address.";
        find.raw("and type=virtual-link");
        requireCurrent("vlink-neighbor-id");
        find
          .raw("and")
          .raw(referenceCondition("vlink-transit-area", String(values["vlink-transit-area"])));
      } else {
        if (
          !values.interface ||
          values["vlink-neighbor-id"] !== undefined ||
          values["vlink-transit-area"] !== undefined
        )
          return "Error: Supply the current interface or use type=virtual-link.";
        requireCurrent("interface");
        if (values.address === undefined) find.raw("and !address");
      }
    }
  }
  if (template) {
    const scope = ospf
      ? ["interfaces", "networks", "prefix-list"]
      : ["interfaces", "source-addresses"];
    if (!scope.some((k) => values[k])) return "Error: Specify the routing template selectors.";
    for (const k of scope) if (values[k] === undefined) find.raw(`and !${k}`);
    if (!ospf) {
      if (
        secrets.secret &&
        (!ripTemplatePassword.safeParse(secrets.secret).success ||
          values["key-chain"] !== undefined)
      )
        return "Error: Choose key-chain or a RIP password of at most 16 bytes.";
      if (values["key-chain"] === undefined) find.raw("and !key-chain");
      else {
        const error = await ripKeyChainError(ctx, values["key-chain"]);
        if (error) return error;
      }
      if (values.mode === undefined) find.raw("and !mode");
    }
  }
  if (menu === "/mpls/ldp") {
    if (!values["transport-addresses"]) return "Error: Supply LDP transport-addresses.";
    if (values.vrf === undefined) find.raw("and !vrf");
  }
  // An abbreviated name may silently match a different interface, list or VRF.
  for (const [k, paths] of [
    ["interfaces", ["/interface", "/interface list"]],
    ["vrf", ["/ip vrf"]],
  ] as const) {
    if (values[k] === undefined || (template && k === "interfaces" && values[k] === "")) continue;
    for (const entry of k === "interfaces" ? String(values[k]).split(",") : [String(values[k])]) {
      let count = 0;
      for (const path of paths) {
        const lookup = new Cmd(`${path} find where`).set("name", entry);
        const n = (await executeMikrotikCommand(`:put [:len [${lookup.build()}]]`, ctx)).trim();
        if (!/^\d+$/.test(n)) return `Error: Cannot verify ${k}.`;
        count += Number(n);
      }
      if (!entry.trim() || count !== 1) return `Error: Supply an exact existing ${k} name.`;
    }
  }
  return "";
}

/** Keep RADIUS identities fixed while the service is offline and protect account credentials. */
function managerGuard(
  menu: string,
  find: Cmd,
  values: Values,
  expected: Values,
  secrets: Record<string, string | undefined>,
) {
  const same = (field: string) => find.raw("and").set(field, values[field]!);
  switch (menu) {
    case "/user-manager/profile":
      if (
        !values["name-for-users"] ||
        values.price === undefined ||
        !values.validity ||
        !values["starts-when"] ||
        values["override-shared-users"] === undefined
      )
        return "Error: Repeat name-for-users and supply price, validity, starts-when and override-shared-users.";
      same("name-for-users");
      expected.price = Math.round(Number(values.price) * 100);
      break;
    case "/user-manager/limitation":
      if (values["reset-counters-start-time"] !== undefined)
        expected["reset-counters-start-time"] = counterStartText(
          String(values["reset-counters-start-time"]),
        );
      for (const [k, v] of Object.entries(values)) {
        if (isManagerQuantity(k)) expected[k] = managerQuantity(String(v))!.toString();
      }
      for (const side of ["rx", "tx"]) {
        if (
          Number(expected[`rate-limit-min-${side}`] ?? 0) >
          Number(expected[`rate-limit-${side}`] ?? 0)
        )
          return "Error: Supply a rate at least as large as the minimum rate.";
      }
      if (
        values["reset-counters-interval"] !== undefined &&
        routerOSDurationNanos(String(values["reset-counters-interval"])) === 0n
      )
        expected["reset-counters-interval"] = "disabled";
      break;
    case "/user-manager/profile-limitation":
      if (!values.limitation || !values.weekdays || !values["from-time"] || !values["till-time"])
        return "Error: Repeat limitation and supply weekdays, from-time and till-time.";
      find.raw("and").raw(referenceCondition("limitation", String(values.limitation)));
      break;
    case "/user-manager/attribute":
      if (
        values["vendor-id"] === undefined ||
        !values["type-id"] ||
        !values["value-type"] ||
        !values["packet-types"]
      )
        return "Error: Repeat vendor-id and type-id and specify value-type and packet-types.";
      find.raw("and default=no");
      same("type-id");
      same("vendor-id");
      expected["vendor-id"] =
        new Map([
          [0, "standard"],
          [9, "Cisco"],
          [311, "Microsoft"],
          [14988, "Mikrotik"],
        ]).get(Number(values["vendor-id"])) ?? values["vendor-id"];
      break;
    case "/user-manager/user/group":
      if (values["outer-auths"] !== undefined || values["inner-auths"] !== undefined) {
        if (!values["outer-auths"] || values["inner-auths"] === undefined)
          return "Error: Supply outer-auths and inner-auths. Use an empty inner-auths for EAP-TLS.";
      } else if (!values["allowed-auth-methods"] || values["offered-eap-methods"] === undefined)
        return "Error: Supply allowed-auth-methods and offered-eap-methods.";
      find.raw("and default=no");
      if (values.attributes === undefined) find.raw("and !attributes");
      break;
    case "/user-manager/router":
      if (!secrets.secret || !values.address || !values.protocol)
        return "Error: Repeat the address and protocol and supply a replacement shared secret via secret.";
      same("address");
      same("protocol");
      break;
    case "/user-manager/user":
      if (!secrets.secret || !values.group || values["shared-users"] === undefined)
        return "Error: Repeat group and supply shared-users and a replacement password via secret.";
      find.raw("and").raw(referenceCondition("group", String(values.group)));
      if (values.attributes === undefined) find.raw("and !attributes");
      if (values["caller-id"] === undefined) find.raw("and !caller-id");
      break;
  }
  return " and [/user-manager get enabled]=false";
}

/** Replace local overrides without silently erasing an existing credential or changing scope. */
export async function profileReset(
  ctx: ToolContext,
  menu: string,
  path: string,
  id: string,
  cmd: Cmd,
  values: Values,
  secrets: Record<string, string | undefined>,
) {
  const caps = menu.startsWith("/caps-man/");
  const shared = sharedCapsProfile(menu);
  const access = menu.endsWith("/access-list");
  const legacy = menu === "/interface/wireless/access-list";
  const connect = menu.endsWith("/connect-list");
  const group = menu.endsWith("/multi-passphrase");
  const provisioning = menu === "/caps-man/provisioning";
  const listener = menu === "/caps-man/manager/interface";
  const iface =
    menu === "/interface/wifi" ||
    menu === "/caps-man/interface" ||
    menu === "/caps-man/actual-interface-configuration";
  // Actual configuration hides profile names that can change between preview and execution.
  const source = menu === "/caps-man/actual-interface-configuration" ? "/caps-man interface" : path;
  const bgp = menu.startsWith("/routing/bgp/");
  const routing = Object.hasOwn(routingResetFields, menu);
  const manager = Object.hasOwn(managerResetFields, menu);
  const disabledRequired =
    !shared && (!manager || menu === "/user-manager/user" || menu === "/user-manager/router");
  const routeKey = menu.startsWith("/routing/ospf/")
    ? "area"
    : menu === "/routing/rip/keys"
      ? "chain"
      : menu === "/routing/rip/interface-template"
        ? "instance"
        : menu === "/mpls/ldp"
          ? "lsr-id"
          : "transport";
  const template = menu === "/routing/bgp/template";
  const { wifi_passphrase: psk, wifi_eap_password: password, tcp_md5_key: tcpKey } = secrets;
  const cmr = menu === "/cmr/wifi";
  const network = menu.endsWith("/network");
  const radio = menu.endsWith("/radio");
  const key = provisioning
    ? "radio-mac"
    : listener
      ? "interface"
      : menu === "/user-manager/profile-limitation"
        ? "profile"
        : routing
          ? routeKey
          : access
            ? "mac-address"
            : connect
              ? "interface"
              : group
                ? "group"
                : radio
                  ? "labels"
                  : network || cmr
                    ? "ssid"
                    : "name";
  const identity = values[key];
  if (shared && (typeof identity !== "string" || !identity.trim()))
    return "Error: Supply the current CAPsMAN profile name.";
  const wildcard = access && identity === undefined;
  if (
    (disabledRequired && values.disabled !== true) ||
    (!wildcard && (typeof identity !== "string" || !identity.trim()))
  )
    return manager
      ? `Error: Repeat the current ${key}${disabledRequired ? " and supply disabled=true" : ""}.`
      : `Error: Supply the current ${key} and disabled=true for a ${routing ? "routing" : bgp ? "BGP" : "WiFi"} reset.`;
  if (listener && typeof values.forbid !== "boolean")
    return "Error: Repeat the interface and specify forbid for the disabled CAPsMAN manager rule.";
  if (provisioning && (!mac.safeParse(identity).success || !values.action))
    return "Error: Repeat the current radio-mac and supply an action for the disabled provisioning rule.";
  if (connect && typeof values.connect !== "boolean")
    return "Error: Supply connect for the disabled connection rule.";
  if (group && !psk)
    return "Error: Supply a replacement wifi_passphrase for the disabled group entry.";
  if ((access || group) && psk && psk.length < 8)
    return "Error: Use at least eight characters for a client key.";
  if (password?.includes("\0")) return "Error: NUL is unsupported in a WiFi password.";
  const find = new Cmd(`${source} find where`).set(".id", id);
  if (disabledRequired) find.raw("and disabled=yes");
  if (iface) {
    find.raw("and !dynamic and !running");
    for (const field of ["radio-mac", "mac-address"]) {
      if (values[field] !== undefined && !mac.safeParse(values[field]).success)
        return `Error: Invalid ${field}.`;
    }
    for (const field of ["radio-mac", "master-interface", "mld-name"]) {
      if (values[field] !== undefined) find.raw(`and ${field}=${quoted(values[field])}`);
    }
  }
  if (listener) find.raw("and !default and !dynamic");
  if (template) find.raw("and !default");
  if (network || radio) find.raw("and managed=no");
  // Dropping a CMR label expression can change the devices receiving the network.
  if (cmr)
    find.raw(values.labels === undefined ? "and !labels" : `and labels=${quoted(values.labels)}`);
  if (menu === "/user-manager/profile-limitation")
    find.raw("and").raw(referenceCondition("profile", String(identity)));
  else if (key === "area" || menu === "/routing/rip/interface-template")
    find.raw("and").raw(referenceCondition(key === "area" ? "area" : "instance", String(identity)));
  else find.raw(wildcard ? "and !mac-address" : `and ${key}=${quoted(identity!)}`);
  if (access) {
    const mask = values["mac-address-mask"];
    const full = "FF:FF:FF:FF:FF:FF";
    if (
      (!wildcard && !mac.safeParse(identity).success) ||
      (mask !== undefined && !mac.safeParse(mask).success)
    )
      return "Error: Invalid MAC address or mask.";
    if (!legacy)
      find.raw(
        mask === undefined || String(mask).toUpperCase() === full
          ? `and (!mac-address-mask or mac-address-mask=${full})`
          : `and mac-address-mask=${quoted(mask)}`,
      );
    if (legacy ? typeof values.authentication !== "boolean" : !values.action)
      return "Error: Supply the access action or legacy authentication flag.";
    if (psk || secrets.management_protection_key || secrets.wireless_private_key) {
      if (
        !singleWifiClient(identity, mask) ||
        (legacy ? !values.authentication : values.action !== "accept") ||
        values["multi-passphrase-group"] !== undefined
      )
        return "Error: Client keys require one unicast MAC and an accept rule without a passphrase group.";
      if (menu === "/interface/wifi/access-list") find.raw("and !multi-passphrase-group");
    }
    if (
      legacy &&
      (values["private-algo"] ?? "none") !== (secrets.wireless_private_key ? "aes-ccm" : "none")
    )
      return "Error: Use private-algo=aes-ccm with wireless_private_key or none without a key.";
  }
  const credentials = resetCredentials[menu] ?? {};
  const expected: Values = { ...values };
  const family =
    bgp && values.afi !== undefined ? bgpFamilyField(await routerOSVersion(ctx.device)) : "afi";
  if (routing && expected.passive !== undefined)
    expected.passive = expected.passive === true || expected.passive === "yes";
  const preview = new Cmd(cmd.build());
  for (const [field, input] of Object.entries(credentials)) {
    const secret = field === "private-key" ? secrets[input]?.toLowerCase() : secrets[input];
    if (secret) {
      if (access || group || routing || manager) cmd.set(field, secret);
      preview.set(field, `<${input}>`);
      expected[field] = createHash("sha512").update(salt).update(secret).digest("hex");
    } else find.raw(legacy || manager ? `and ${field}=""` : `and !${field}`);
  }
  let extra = "";
  if (manager) {
    extra = managerGuard(menu, find, values, expected, secrets);
    if (extra.startsWith("Error:")) return extra;
  } else if (routing) {
    extra = await routingGuard(ctx, menu, find, values, secrets);
    if (extra.startsWith("Error:")) return extra;
  } else if (bgp) {
    const problem = await bgpResetError(ctx, menu, values);
    if (problem) return problem;
    cmd.opt("tcp-md5-key", tcpKey);
  } else if (!access && !group && !connect) {
    if (menu === "/interface/wifi") {
      const parsed = wifiInterfaceReset.safeParse(values);
      if (!parsed.success)
        return `Error: Invalid WiFi interface field ${parsed.error.issues[0]?.path.join(".")}.`;
    }
    const problem = appendWifiCredentials(
      cmd,
      values,
      psk,
      password,
      menu.endsWith("/security") ? "passphrase" : "security.passphrase",
      !caps,
    );
    if (problem) return problem;
    for (const name of [
      "aaa",
      "channel",
      "configuration",
      "datapath",
      "interworking",
      "security",
      "steering",
      "rates",
      "mld-interface",
    ]) {
      if (values[name] === undefined) continue;
      const ref =
        name === "mld-interface"
          ? "/interface wifi"
          : `${caps ? "/caps-man" : "/interface wifi"} ${name}`;
      const lookup = new Cmd(`${ref} find where`).raw(`name=${quoted(values[name])}`);
      if ((await executeMikrotikCommand(`:put [:len [${lookup.build()}]]`, ctx)).trim() !== "1")
        return `Error: Supply an exact existing WiFi ${name} profile name.`;
    }
  }
  if (provisioning || menu === "/caps-man/datapath") {
    for (const [field, target] of [
      ["master-configuration", "/caps-man configuration"],
      ["slave-configurations", "/caps-man configuration"],
      ["bridge", "/interface bridge"],
      ["interface-list", "/interface list"],
    ] as const) {
      const value = values[field];
      if (value === undefined || (field === "slave-configurations" && value === "")) continue;
      for (const name of field === "slave-configurations"
        ? String(value).split(",")
        : [String(value)]) {
        const lookup = new Cmd(`${target} find where`).raw(`name=${quoted(name)}`);
        if (
          !name.trim() ||
          (await executeMikrotikCommand(`:put [:len [${lookup.build()}]]`, ctx)).trim() !== "1"
        )
          return `Error: Supply an exact existing name for ${field}.`;
      }
    }
  }
  const unused = shared ? capsUnused(menu, identity) : extra;
  const guard = (body: string) =>
    `:if ([:len [${find.build()}]]=1${unused}) do={ ${body} } else={ :put "skipped" }`;
  // Network print as-value omits local overrides. Convert time before JSON loses subsecond precision.
  const get = new Cmd(`${source} get`).set("number", id);
  const protect = Object.keys(credentials)
    .map(
      (field) =>
        `:if ($k=${quoted(field)}) do={ :set ($state->$k) [:convert ("${salt}" . $v) from=raw to=hex transform=sha512] }`,
    )
    .join("; ");
  // Legacy client rows include empty strings for absent keys. Remove only those before hashing.
  const strip =
    legacy || manager
      ? `${Object.keys(credentials)
          .map((field) => `:if (($state->"${field}")="") do={ :set ($state->"${field}") }`)
          .join("; ")}; `
      : "";
  // User Manager quotas can exceed the exact integer range of JSON consumers.
  const numbers = menu === "/user-manager/limitation" ? ' or [:typeof $v]="num"' : "";
  const read = guard(
    `:local state [${get.build()}]; ${strip}:foreach k,v in=$state do={ :if ([:typeof $v]="time" or $k="remote.address"${numbers}) do={ :set ($state->$k) [:tostr $v] }${protect ? `; ${protect}` : ""} }; :put [:serialize to=json options=json.no-string-conversion value=$state]`,
  );
  const redacted = guard(preview.build());
  return {
    preview: redacted,
    approval: [redacted, expected],
    command: guard(cmd.build()),
    async snapshot() {
      try {
        const state = JSON.parse(await executeMikrotikCommand(read, ctx));
        if (
          state?.[".id"] !== id.toUpperCase() ||
          (disabledRequired && state.disabled !== true) ||
          (manager && state.default === true) ||
          (listener && (state.default === true || state.dynamic !== false)) ||
          (iface && (state.running !== false || state.dynamic === true)) ||
          (template && state.default === true) ||
          (routing &&
            (state.dynamic === true ||
              state.default === true ||
              (menu === "/routing/rip/keys" &&
                !matches("key-id", state["key-id"], values["key-id"]!)))) ||
          ((network || radio) && state.managed !== false) ||
          (cmr &&
            (values.labels === undefined
              ? "labels" in state
              : !matches("labels", state.labels, values.labels))) ||
          (wildcard ? state[key] !== undefined : !matches(key, state[key], identity!))
        )
          return;
        for (const field of Object.keys(credentials)) {
          if (field in state && (!(field in expected) || !/^[a-f0-9]{128}$/.test(state[field])))
            return;
        }
        return JSON.stringify(state);
      } catch {
        return undefined;
      }
    },
    verified(after: string) {
      const row = JSON.parse(after);
      if (family !== "afi") row.afi = row[family];
      if (
        menu === "/routing/bgp/connection" &&
        values["remote.address"] === undefined &&
        "remote.address" in row
      )
        return false;
      return Object.entries(expected).every(([k, v]) => {
        if (manager) {
          if (
            [
              "allowed-auth-methods",
              "offered-eap-methods",
              "outer-auths",
              "inner-auths",
              "weekdays",
              "packet-types",
            ].includes(k)
          ) {
            return (
              Array.isArray(row[k]) &&
              row[k].map(String).sort().join(",") === String(v).split(",").sort().join(",")
            );
          }
          if (k === "address")
            return (
              typeof row[k] === "string" && bgpAddressText(row[k]) === bgpAddressText(String(v))
            );
          if (
            [
              "validity",
              "uptime-limit",
              "rate-limit-burst-time-rx",
              "rate-limit-burst-time-tx",
            ].includes(k)
          )
            return sameDuration(row[k], v);
        }
        if (
          menu === "/interface/wifi/network/radio" ||
          (menu.startsWith("/interface/wifi") &&
            (k === "configuration.distance" ||
              k === "distance" ||
              k.endsWith("chains") ||
              (k === "channel.preamble-puncturing" && typeof row[k] === "string") ||
              k === "channel.reselect-time" ||
              k === "channel.reselect-interval"))
        )
          return assignmentMatches(k, row[k], v);
        return caps ? capsMatches(k, row[k], v) : matches(k, row[k], v);
      });
    },
  };
}
