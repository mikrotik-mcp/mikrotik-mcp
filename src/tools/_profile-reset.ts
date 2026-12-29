import { createHash, randomBytes } from "node:crypto";
import type { ToolContext } from "../core/context";
import { Cmd, quoted } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { routerOSDurationNanos } from "../core/routeros-time";
import { resetCredentials } from "../core/routeros-config-fields";
import { bgpResetError, bgpAddressText, bgpAsText } from "./_bgp-reset";
import { appendWifiCredentials, mac, singleWifiClient, wifiInterfaceReset } from "./_wifi-options";

type Values = Record<string, string | number | boolean>;

// Never return a reusable password digest in a preview or bring a stored password off the router.
const salt = randomBytes(32).toString("hex");

/** Compare local overrides while retaining subsecond timers and unordered authentication lists. */
function matches(key: string, value: unknown, want: Values[string]) {
  if (value === undefined) return key === "comment" && want === "";
  if (typeof want === "boolean") return value === want;
  if (Array.isArray(value)) {
    const requested = String(want).split(",");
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
  if (key === "vlan-id" && want === "none") return value === 0;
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
      days.sort().join(",") === requested.sort().join(",")
    );
  }
  if (
    key === "radio-mac" ||
    key === "mac-address" ||
    key === "mac-address-mask" ||
    key === "iw-hessid"
  )
    return String(value).toUpperCase() === String(want).toUpperCase();
  if (key === "as" || key === "remote.as") return String(value) === bgpAsText(String(want));
  if (key === "local.address" || key === "remote.address")
    return bgpAddressText(String(value)) === bgpAddressText(String(want));
  if (key.endsWith("ft-mobility-domain")) return Number(value) === Number(want);
  if (
    key !== "allow-signal-out-of-range" &&
    !/(?:interval|interim-update|mac-caching|lifetime|deadline|key-update|period|time)$/.test(key)
  )
    return false;
  const duration = routerOSDurationNanos(String(want));
  return duration !== null && routerOSDurationNanos(String(value)) === duration;
}

/** CAPsMAN profiles have no disabled flag and can affect multiple provisioned radios. */
export function sharedCapsProfile(menu: string) {
  return menu === "/caps-man/configuration" || menu === "/caps-man/security";
}

/** Match a reference anywhere in the slave list, including disabled provisioning rules. */
function capsUnused(menu: string, name: string) {
  const security = menu === "/caps-man/security";
  const field = security ? "security" : "configuration";
  const value = quoted(name);
  const interfaces = new Cmd("/caps-man interface find where").raw(`${field}=${value}`);
  const profiles = security
    ? new Cmd("/caps-man configuration find where").raw(`security=${value}`)
    : new Cmd("/caps-man provisioning find where").raw(
        `master-configuration=${value} or ${value} in slave-configurations`,
      );
  return ` and [:len [${interfaces.build()}]]=0 and [:len [${profiles.build()}]]=0`;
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
  const iface = menu === "/interface/wifi" || (caps && !shared && !access);
  // Actual configuration hides profile names that can change between preview and execution.
  const source = menu === "/caps-man/actual-interface-configuration" ? "/caps-man interface" : path;
  const bgp = menu.startsWith("/routing/bgp/");
  const template = menu === "/routing/bgp/template";
  const { wifi_passphrase: psk, wifi_eap_password: password, tcp_md5_key: tcpKey } = secrets;
  const cmr = menu === "/cmr/wifi";
  const network = menu.endsWith("/network");
  const radio = menu.endsWith("/radio");
  const key = access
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
    (!shared && values.disabled !== true) ||
    (!wildcard && (typeof identity !== "string" || !identity.trim()))
  )
    return `Error: Supply the current ${key} and disabled=true for a ${bgp ? "BGP" : "WiFi"} reset.`;
  if (connect && typeof values.connect !== "boolean")
    return "Error: Supply connect for the disabled connection rule.";
  if (group && !psk)
    return "Error: Supply a replacement wifi_passphrase for the disabled group entry.";
  if ((access || group) && psk && psk.length < 8)
    return "Error: Use at least eight characters for a client key.";
  if (password?.includes("\0")) return "Error: NUL is unsupported in a WiFi password.";
  const find = new Cmd(`${source} find where`).set(".id", id);
  if (!shared) find.raw("and disabled=yes");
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
  if (template) find.raw("and !default");
  if (network || radio) find.raw("and managed=no");
  // Dropping a CMR label expression can change the devices receiving the network.
  if (cmr)
    find.raw(values.labels === undefined ? "and !labels" : `and labels=${quoted(values.labels)}`);
  find.raw(wildcard ? "and !mac-address" : `and ${key}=${quoted(identity!)}`);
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
  const preview = new Cmd(cmd.build());
  for (const [field, input] of Object.entries(credentials)) {
    const secret = field === "private-key" ? secrets[input]?.toLowerCase() : secrets[input];
    if (secret) {
      if (access || group) cmd.set(field, secret);
      preview.set(field, `<${input}>`);
      expected[field] = createHash("sha512").update(salt).update(secret).digest("hex");
    } else find.raw(legacy ? `and ${field}=""` : `and !${field}`);
  }
  if (bgp) {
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
  const unused = shared ? capsUnused(menu, identity) : "";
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
  const strip = legacy
    ? `${Object.keys(credentials)
        .map((field) => `:if (($state->"${field}")="") do={ :set ($state->"${field}") }`)
        .join("; ")}; `
    : "";
  const read = guard(
    `:local state [${get.build()}]; ${strip}:foreach k,v in=$state do={ :if ([:typeof $v]="time" or $k="remote.address") do={ :set ($state->$k) [:tostr $v] }${protect ? `; ${protect}` : ""} }; :put [:serialize to=json options=json.no-string-conversion value=$state]`,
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
          (!shared && state.disabled !== true) ||
          (iface && (state.running !== false || state.dynamic === true)) ||
          (template && state.default === true) ||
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
      if (
        menu === "/routing/bgp/connection" &&
        values["remote.address"] === undefined &&
        "remote.address" in row
      )
        return false;
      return Object.entries(expected).every(([k, v]) => matches(k, row[k], v));
    },
  };
}
