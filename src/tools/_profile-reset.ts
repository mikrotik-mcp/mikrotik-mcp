import { createHash, randomBytes } from "node:crypto";
import type { ToolContext } from "../core/context";
import { Cmd, quoted } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { routerOSDurationNanos } from "../core/routeros-time";
import { resetCredentials } from "../core/routeros-config-fields";
import { bgpResetError, bgpAddressText, bgpAsText } from "./_bgp-reset";
import { appendWifiCredentials, mac, wifiInterfaceReset } from "./_wifi-options";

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
      key.endsWith("authentication-types") ||
      key.endsWith("encryption") ||
      ["input.add-path", "output.add-path", "afi", "output.redistribute"].includes(key)
    )
      return JSON.stringify(value.map(String).sort()) === JSON.stringify(requested.sort());
    return JSON.stringify(value.map(String)) === JSON.stringify(requested);
  }
  if (typeof value !== "string" && typeof value !== "number") return false;
  if (String(value) === String(want)) return true;
  if (key === "radio-mac" || key === "mac-address")
    return String(value).toUpperCase() === String(want).toUpperCase();
  if (key === "as" || key === "remote.as") return String(value) === bgpAsText(String(want));
  if (key === "local.address" || key === "remote.address")
    return bgpAddressText(String(value)) === bgpAddressText(String(want));
  if (key.endsWith("ft-mobility-domain")) return Number(value) === Number(want);
  if (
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
  const iface = menu === "/interface/wifi" || (caps && !shared);
  // Actual configuration hides profile names that can change between preview and execution.
  const source = menu === "/caps-man/actual-interface-configuration" ? "/caps-man interface" : path;
  const bgp = menu.startsWith("/routing/bgp/");
  const template = menu === "/routing/bgp/template";
  const { wifi_passphrase: psk, wifi_eap_password: password, tcp_md5_key: tcpKey } = secrets;
  const network = menu.endsWith("/network");
  const radio = menu.endsWith("/radio");
  const key = radio ? "labels" : network ? "ssid" : "name";
  const identity = values[key];
  if (shared && (typeof identity !== "string" || !identity.trim()))
    return "Error: Supply the current CAPsMAN profile name.";
  if ((!shared && values.disabled !== true) || typeof identity !== "string" || !identity.trim())
    return `Error: Supply the current ${key} and disabled=true for a ${bgp ? "BGP" : "WiFi"} reset.`;
  if (radio && (psk || password)) return "Error: Radio overrides do not take credentials.";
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
  find.raw(`and ${key}=${quoted(identity)}`);
  const credentials = resetCredentials[menu] ?? {};
  const expected: Values = { ...values };
  const preview = new Cmd(cmd.build());
  for (const [field, input] of Object.entries(credentials)) {
    const secret = secrets[input];
    if (secret) {
      preview.set(field, `<${input}>`);
      expected[field] = createHash("sha512").update(salt).update(secret).digest("hex");
    } else find.raw(`and !${field}`);
  }
  if (bgp) {
    const problem = await bgpResetError(ctx, menu, values);
    if (problem) return problem;
    cmd.opt("tcp-md5-key", tcpKey);
  } else {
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
  const read = guard(
    `:local state [${get.build()}]; :foreach k,v in=$state do={ :if ([:typeof $v]="time" or $k="remote.address") do={ :set ($state->$k) [:tostr $v] }${protect ? `; ${protect}` : ""} }; :put [:serialize to=json options=json.no-string-conversion value=$state]`,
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
          !matches(key, state[key], identity)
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
