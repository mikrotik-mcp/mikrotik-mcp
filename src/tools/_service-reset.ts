import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { tlsVersion } from "../core/schema";
import { AllowedMethods } from "./pppoe";
import { containerBytes } from "./_container-safety";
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

export function cmrSettings(menu: string) {
  return menu === "/cmr" || menu === "/cmr/client";
}

// CMR local-id can transfer trust to a replacement controller. Compare it on-device only.
const serviceSalt = randomBytes(32).toString("hex");
export const cmrIdentity = z
  .string()
  .regex(/^[0-9a-fA-F]{128}$/)
  .optional()
  .describe(
    "Restore a 128-hex-digit local-id from a trusted CMR backup on a disabled role. Never place it in properties. Reset preserves a readable existing identity by default.",
  );

export function cmrDigest(value: string) {
  return serviceDigest(value.toUpperCase());
}
function serviceDigest(value: string) {
  return createHash("sha512").update(serviceSalt).update(value).digest("hex");
}

/** Only a disabled role can have its pairing identity replaced or cleared. */
export function disabledCmr(path: string, command: string) {
  return `:if ([${path} get enabled]="no") do={ ${command} } else={ :put "skipped" }`;
}

/** A reset may erase an explicit local ID even when print omits it. */
function cmrProjection(path: string) {
  return `:local identity [${path} get local-id]; :set ($state->"local-id"); :if ([:typeof $identity]!="nil") do={ :if ([:len $identity]!=128) do={ :error "Invalid CMR identity" }; :set ($state->"local-id") [:convert ("${serviceSalt}" . $identity) from=raw to=hex transform=sha512] }; `;
}

const mirror = "/system/package/local-update/mirror";
const advanced = "/user-manager/advanced";
const registry = "/container/config";
const dhcpConfig = "/ip/dhcp-server/config";
const appSettings = "/app/settings";
const wiliot = "/iot/wiliot";
const appSources = ["app-store-urls", "registry-mirrors"];
const email = "/tool/e-mail";
const sms = "/tool/sms";
const romon = "/tool/romon";
const sstpServer = "/interface/sstp-server/server";
const l2tpServer = "/interface/l2tp-server/server";
const pptpServer = "/interface/pptp-server/server";
const vpnServers = [sstpServer, l2tpServer, pptpServer];
const ssh = "/ip/ssh";
const sshAccess = [
  "host-key-type",
  "password-authentication",
  "publickey-authentication-options",
  "forwarding-enabled",
];
const gps = "/system/gps";
const tr069 = "/tr069-client";
const maskSettings = [
  gps,
  tr069,
  mirror,
  advanced,
  registry,
  dhcpConfig,
  email,
  sms,
  romon,
  l2tpServer,
];

/** Never send current source lists or account secrets over the management channel. */
function protectedProjection(menu: string, path: string) {
  const hash = `[:convert ("${serviceSalt}" . $item) from=raw to=hex transform=sha512]`;
  if (menu === appSettings)
    return `:foreach key in={"app-store-urls";"registry-mirrors"} do={ :local hashes [:toarray ""]; :if ([:typeof ($state->$key)]!="array") do={ :error "Unknown sources" }; :foreach item in=($state->$key) do={ :set hashes ($hashes,${hash}) }; :set ($state->$key) $hashes }; `;
  if (menu === gps)
    return `:local list [${path} get init-string]; :if ([:typeof $list]!="array") do={ :error "Unknown GPS sequence" }; :local item [:serialize to=json options=json.no-string-conversion value=$list]; :set ($state->"init-string") ${hash}; `;
  if (menu === romon)
    return `:local list [${path} get secrets]; :if ([:typeof $list]!="array") do={ :error "Unknown RoMON secrets" }; :local item [:serialize to=json options=json.no-string-conversion value=$list]; :set ($state->"secrets") ${hash}; `;
  if (!maskSettings.includes(menu)) return "";
  return (
    (menu === sms ? ':set ($state->"last-ussd"); :set ($state->"status"); ' : "") +
    Object.keys(resetCredentials[menu]!)
      .map(
        (key) =>
          `:do { :local item [${path} get ${key}]; :if ([:typeof $item]!="str") do={ :error "Cannot verify credential" }; :set ($state->"${key}") ${hash} } on-error={ :error "Cannot verify credential" }; `,
      )
      .join("")
  );
}

const routeWarning =
  "Static routes only. Repeat the gateway or blackhole flag to retain it. Omitting both removes the next hop. The comment may persist. Check the management path before confirming.";

export const resetWarnings: Readonly<Record<string, string>> = {
  "/mpls/traffic-eng/interface":
    "Reset removes omitted reservation limits, refresh timers and flood thresholds. Confirm the interface and review available bandwidth.",
  "/mpls/traffic-eng/path":
    "Reset clears omitted hops, priorities and affinities on a shared path. Review every tunnel that references it.",
  "/mpls/traffic-eng/tunnel":
    "Repeat the primary and secondary paths, VRF and bandwidth settings to retain them. Reset can change forwarding. Configure priorities, affinities, record-route and reoptimize-interval on the path on affected RouterOS 7 builds.",
  "/routing/isis/instance":
    "Changing an IS-IS instance restarts its adjacencies. Reset can retain the system ID, areas, address families, VRF and comment while clearing filters and redistribution. Review both levels before confirming.",
  "/routing/isis/interface-template":
    "Repeat interfaces. Omitted levels and the instance can persist while link settings are cleared. Repeat ptp for point-to-point links. Review every affected interface before confirming.",
  "/ip/route": routeWarning,
  "/ipv6/route": routeWarning,
  "/routing/route":
    "Static routes only. Reset can retain the gateway or blackhole flag and comment while clearing distance, scope, preferred source, gateway checks and VRF interface. Check the management path. Use change_static_route for a targeted edit.",
  [ssh]:
    "Repeat host-key-type, host-key-size (RSA only), forwarding-enabled, password-authentication and publickey-authentication-options unchanged. Supply the current secure ciphers or an explicit AES list when moving from auto. Set strong-crypto and known-hosts-validation true and clear known-hosts-trusted-subnets with an empty string. Check known hosts and keep independent management access during the reset.",
  [gps]:
    "Disable GPS first. Repeat enabled=false, port, channel, init-channel, coordinate-format and set-system-time. Omission can enable clock updates. Pass init_string separately, using [] to clear it. 4294967295 clears init-channel. Verify modem compatibility before enabling.",
  [tr069]:
    "Keep the TR-069 client disabled with enabled=false and check-certificate=true. Supply the trusted HTTPS ACS URL, VRF, accounts, certificate, provisioning code, request port and periodic inform settings. Supply secret and connection_request_password separately. Changing the ACS URL can trigger bootstrap when enabled.",
  [wiliot]:
    "Keep Wiliot inactive and unclaimed. Specify server, scanner, advertiser, wi-fi, features and spoof-gps. Include both decimal coordinates only when spoof-gps is true. Disabling hides saved coordinates. RouterOS lists bridge but does not implement that role.",
  [sstpServer]:
    "Disable SSTP first. Specify enabled=false, authentication, default-profile, port, ciphers, PFS, a server certificate, verify-client-certificate=true and an explicit TLS version other than any.",
  [pptpServer]:
    "Legacy PPTP is insecure. Keep it disabled. Supply enabled=false, authentication and default-profile.",
  [l2tpServer]:
    "Disable L2TP first. Specify enabled=false, authentication, default-profile, both accept filters, caller-id-type, all L2TPv3 options and both session limits. Use required IPsec with a separate ipsec_secret and allow-fast-path=false.",
  [email]:
    "Supply server, port, from, vrf, user (empty for anonymous), tls=yes or starttls, tls-version of at least 1.2 and certificate-verification=yes. Pair the user with a replacement password in secret. Hostnames are reapplied with set. No test message is sent.",
  [sms]:
    "Turn off reception. Repeat the allowed-number list. Supply port, channel, receive-enabled=false, polling, sms-storage and remove-sent-sms-after-send. Supply a nonempty number list and secret. A named port is reapplied with the number list. Replace any existing SIM PIN via sim_pin. A wrong PIN can lock the SIM.",
  [romon]:
    "Disable RoMON first. Supply enabled=false, id (all zeros for automatic) and a nonempty comma-separated list in secret. Check all port overrides before enabling.",
  [dhcpConfig]:
    "Supply accounting, interim-update, store-leases-disk and secret (empty, same-as-user or a fixed RADIUS password). This changes every DHCP server.",
  [mirror]:
    "Keep the mirror disabled. Include both servers and the check interval. With IPv4, set reapplies the servers because reset can replace an address with ::. Supply a separate replacement secret for a named account.",
  [registry]:
    "Reset affects every container. Specify all three memory and swap limits. Supply a separate secret with an HTTPS registry and username. Omitted paths revert to defaults.",
  [advanced]:
    "Disable payments first. Supply paypal-allow=false, paypal-use-sandbox and replacements for any configured credentials. Check access to generated reports before enabling.",
  [appSettings]:
    "Supply auto-update=false and show-in-webfig. Preserve existing storage, network and source overrides explicitly. Check trust and per-app update overrides.",
  "/user-manager":
    "Keep User Manager disabled and supply use-profiles and require-message-auth. Check the RADIUS ports and both certificate settings before enabling.",
  "/dude":
    "Stop The Dude and back up the database before resetting. Supply enabled=false and data-directory. A different path can select a different database.",
  "/iot/modbus":
    "Supply disabled=true and disable-security-rules=false. Verify the serial port, timing and firewall rules before enabling.",
};

/** Include replacement credentials in approval and readback without returning them in the preview. */
export function protectedReset(
  menu: string,
  cmd: Cmd,
  values: Values,
  current: Record<string, string>,
  inputs: Record<string, string | undefined>,
) {
  if (menu === ssh) {
    // Changing the type can rotate the management key. Check identity again inside the write.
    const expected = { "host-key-fingerprint": current["host-key-fingerprint"]! };
    const guards = ["host-key-fingerprint", ...sshAccess];
    if (current["host-key-type"] === "rsa") guards.push("host-key-size");
    const same = guards
      .map((key) => `([/ip ssh get ${key}]=${quoted(current[key]!)})`)
      .join(" and ");
    const command = `:if (${same}) do={ ${cmd.build()} } else={ :put "skipped" }`;
    return { command, preview: command, expected };
  }
  if (menu === wiliot) {
    const command = `:if (([/iot wiliot get status]="inactive") and ([:len [/iot wiliot get owner]]=0) and ([:len [/iot wiliot get gateway-id]]=0)) do={ ${cmd.build()} } else={ :put "skipped" }`;
    return { command, preview: command, expected: {} };
  }
  if (!maskSettings.includes(menu) && !vpnServers.includes(menu)) return;
  if (menu === gps && inputs.init_string === undefined)
    return "Error: Supply init_string explicitly. Use [] to clear GPS startup commands.";
  if (menu === tr069 && (!inputs.secret || !inputs.connection_request_password))
    return "Error: Supply both the ACS secret and connection_request_password.";
  if (menu === l2tpServer && !inputs.ipsec_secret)
    return "Error: Supply a replacement ipsec_secret.";
  if (menu === email && !!values.user !== !!inputs.secret)
    return "Error: Supply the SMTP user and secret together.";
  if (menu === romon && (!inputs.secret || inputs.secret.split(",").some((s) => !s.trim())))
    return "Error: Supply a nonempty list of RoMON secrets.";
  if (menu === sms && !inputs.secret) return "Error: Supply a replacement SMS secret.";
  const preview = new Cmd(cmd.build());
  const expected: Record<string, string> = {};
  for (const [field, input] of Object.entries(resetCredentials[menu] ?? {})) {
    const value = inputs[input];
    if (value === undefined) {
      if (menu === dhcpConfig || current[field] !== serviceDigest(""))
        return `Error: Supply ${input} explicitly to avoid losing an existing credential or changing RADIUS mode.`;
    } else {
      preview.set(field, `<${input}>`);
      if (menu === gps) {
        // The allowlisted AT commands can contain commas but never semicolons.
        const sequence = value ? value.split(";") : [];
        cmd.set(field, sequence.map(quoted).join(","));
        expected[field] = serviceDigest(JSON.stringify(sequence));
        continue;
      }
      cmd.set(field, value);
    }
    expected[field] = serviceDigest(
      menu === romon ? JSON.stringify(value!.split(",")) : (value ?? ""),
    );
  }
  if (
    menu === registry &&
    (!!values.username !== !!inputs.secret || (inputs.secret && !values["registry-url"]))
  )
    return "Error: Supply a registry username and secret together with a trusted HTTPS registry-url.";
  if (
    menu === mirror &&
    (!!values.user !== !!inputs.secret ||
      (inputs.secret && ipaddr.parse(String(values["primary-server"])).range() === "unspecified"))
  )
    return "Error: Supply a mirror user and secret together with a trusted primary-server.";
  if (
    menu === advanced &&
    (!!values["web-private-username"] !== !!inputs.web_private_password ||
      !!values["paypal-user"] !== !!inputs.paypal_password ||
      !!inputs.paypal_password !== !!inputs.paypal_signature)
  )
    return "Error: Supply the private username with its password and the PayPal user with its password and signature.";
  const condition =
    menu === gps
      ? "[/system gps get enabled]=false"
      : menu === tr069
        ? '[/tr069-client get enabled]="no"'
        : vpnServers.includes(menu)
          ? `[/${menu.slice(1).replaceAll("/", " ")} get enabled]=false`
          : menu === sms
            ? "[/tool sms get receive-enabled]=false"
            : menu === romon
              ? "[/tool romon get enabled]=false"
              : menu === mirror
                ? "[/system package local-update mirror get enabled]=false"
                : menu === advanced
                  ? "[/user-manager advanced get paypal-allow]=false"
                  : undefined;
  // CHR 7.26rc4 can replace mirror IPv4 addresses with ::, SMTP names with 0.0.0.0,
  // and a repeated SMS port with none. SMS set also clears omitted sender restrictions.
  let followup: Cmd | undefined;
  if (menu === email && !ipaddr.isValid(String(values.server)))
    followup = new Cmd("/tool e-mail set").set("server", values.server!);
  if (menu === sms && values.port !== "none")
    followup = new Cmd("/tool sms set")
      .set("port", values.port!)
      .set("allowed-number", values["allowed-number"]!);
  if (
    menu === mirror &&
    ["primary-server", "secondary-server"].some((k) => ipaddr.IPv4.isValid(String(values[k])))
  )
    followup = new Cmd("/system package local-update mirror set")
      .set("primary-server", values["primary-server"]!)
      .set("secondary-server", values["secondary-server"]!);
  const guard = (c: string) => {
    const body = followup ? `${c}; ${followup.build()}` : c;
    return condition ? `:if (${condition}) do={ ${body} } else={ :put "skipped" }` : body;
  };
  return { preview: guard(preview.build()), command: guard(cmd.build()), expected };
}

const wirelessCap = "/interface/wireless/cap";
const manager = "/caps-man/manager";
export const systemDashboard = "/system/dashboard/settings";
const wifiHistory = "/interface/wifi/dashboard/settings";
const mesh = "/interface/wifi/easymesh";
const legacyDefaults: Record<string, Record<string, string>> = {
  [wirelessCap]: {
    bridge: "none",
    certificate: "none",
    interfaces: "",
    "discovery-interfaces": "",
    "caps-man-addresses": "",
    "caps-man-names": "",
    "caps-man-certificate-common-names": "",
    "lock-to-caps-man": "no",
    "static-virtual": "no",
  },
  [manager]: {
    certificate: "none",
    "ca-certificate": "none",
    "package-path": "",
    "upgrade-policy": "none",
    "require-peer-certificate": "no",
  },
};

/** WiFi omits inherited settings. The wireless package prints every default after reset. */
export function wifiControl(menu: string) {
  return (
    menu === wifiHistory ||
    menu === "/interface/wifi/cap" ||
    menu === "/interface/wifi/capsman" ||
    menu === mesh ||
    Object.hasOwn(legacyDefaults, menu)
  );
}

/** A reset must clear omitted overrides, including lists which could widen management access. */
export function serviceDefaultsMatch(menu: string, saved: Record<string, string>, values: Values) {
  return Object.entries(saved).every(
    ([key, v]) => Object.hasOwn(values, key) || legacyDefaults[menu]?.[key] === v,
  );
}

export function wifiResetWarning(menu: string) {
  if (menu === wifiHistory)
    return " Reset clears omitted Wi-Fi history limits. Reducing the limits can discard older entries.";
  const base = " Reset clears omitted WiFi overrides. Specify enabled.";
  if (menu === mesh)
    return `${
      base
    } When enabling EasyMesh include role, bridge and dpp-onboarding. Only controllers supply backhaul and client configuration profiles.`;
  if (menu === manager)
    return `${
      base
    } To enable legacy CAPsMAN specify require-peer-certificate and upgrade-policy. Certificate auto requires a CA. Check CAP access before enabling.`;
  if (menu === wirelessCap)
    return `${
      base
    } To enable legacy CAP specify wireless interfaces, discovery-interfaces and lock-to-caps-man. Use a bridge name or none.`;
  return `${
    base
  } To enable CAP supply discovery-interfaces and lock-to-caps-man. To enable CAPsMAN supply interfaces and require-peer-certificate. Review controller trust and package upgrades.`;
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
  const spec = serviceResetFields[menu]!;
  const allowed = [spec.values, spec.switches, ...Object.keys(resetCredentials[menu] ?? {})]
    .join(" ")
    .split(" ");
  // Project EasyMesh locally on RouterOS. Its status includes backhaul and DPP secrets.
  // Only the stable ID may leave the router for an SNMP community.
  const project = cmrSettings(menu)
    ? cmrProjection(path)
    : menu === mesh
      ? `:local source $state; :set state [:toarray ""]; :foreach k in={${allowed.map((k) => quoted(k)).join(";")}} do={ :if ([:typeof ($source->$k)]!="nothing") do={ :set ($state->$k) ($source->$k) } }; `
      : menu === "/snmp"
        ? ':local ids [/snmp community find where name=($state->"trap-community")]; :set ($state->"trap-community") [:tostr $ids]; :set ($state->"engine-id"); '
        : protectedProjection(menu, path);
  const cmd = new Cmd(
    `:local state [${read.build()}]; ${project}:foreach k,v in=$state do={ :if ([:typeof $v]="time") do={ :set ($state->$k) [:tostr $v] } }; :put [:serialize to=json options=json.no-string-conversion value=$state]`,
  );
  try {
    const raw: unknown = JSON.parse(await executeMikrotikCommand(cmd.build(), ctx));
    // Both dashboard menus return [] with no overrides and have no enabled flag.
    const dashboard = menu === wifiHistory || menu === systemDashboard;
    if (dashboard && spec.values!.split(" ").some((key) => !args.has(key))) return;
    const parts = stateSchema.parse(dashboard && Array.isArray(raw) && !raw.length ? {} : raw);
    if (
      menu === systemDashboard &&
      parts["uplink-interfaces"] !== undefined &&
      !z.array(z.string().min(1)).safeParse(parts["uplink-interfaces"]).success
    )
      return;
    const state: Record<string, string> = {};
    if (menu === ssh) {
      const pin = parts["host-key-fingerprint"];
      if (typeof pin !== "string" || !/^SHA256:[A-Za-z0-9+/]{43}=?$/.test(pin)) return;
      state["host-key-fingerprint"] = pin;
      delete parts["host-key-fingerprint"];
      // Ed25519 and ECDSA omit the RSA size even when reset advertises the argument.
      if (parts["host-key-type"] !== "rsa") {
        if (parts["host-key-size"] !== undefined) return;
        parts["host-key-size"] = "";
      }
    }
    if (Object.hasOwn(resetWarnings, menu)) {
      if (allowed.filter(Boolean).some((k) => !args.has(k) && k !== "gps-antenna-select")) return;
      if (menu === gps) {
        parts["init-channel"] ??= 4294967295;
        if (!args.has("gps-antenna-select") && parts["gps-antenna-select"] !== undefined) return;
      }
      if (menu === tr069) {
        if (parts.status !== "disabled") return;
        for (const key of ["status", "last-session-error", "retry-count"]) delete parts[key];
        for (const key of ["enabled", "check-certificate"]) {
          if (parts[key] !== "yes" && parts[key] !== "no") return;
          parts[key] = parts[key] === "yes";
        }
      }
      if (maskSettings.includes(menu))
        for (const key of Object.keys(resetCredentials[menu]!)) {
          const value = parts[key];
          if (typeof value !== "string" || !/^[a-f0-9]{128}$/.test(value)) return;
        }
      if (menu === appSettings) {
        for (const key of [
          "assumed-router-ip",
          "assumed-lan-bridge",
          "certificate",
          "certificate-status",
        ])
          delete parts[key];
        for (const key of ["router-ip", "lan-bridge", "media-path", "download-path"])
          parts[key] ??= "";
        for (const key of appSources) {
          const list = parts[key];
          if (
            !Array.isArray(list) ||
            list.some((x) => typeof x !== "string" || !/^[a-f0-9]{128}$/.test(x))
          )
            return;
        }
      }
      if (menu === registry) {
        for (const key of ["assumed-registry-url", "memory-current", "swap-current"])
          delete parts[key];
        parts["registry-url"] ??= "";
      }
      if (menu === email) {
        delete parts["last-status"];
        delete parts["last-address"];
      }
      if (menu === romon) delete parts["current-id"];
      if (menu === mirror) delete parts["software-id"];
      if (menu === wiliot) {
        if (parts.status !== "inactive" || parts.owner !== "" || parts["gateway-id"] !== "") return;
        for (const k of ["status", "gateway-id", "owner", "type"]) delete parts[k];
        // CHR reports millionths of a degree and hides all three fields when off.
        if (
          parts["spoof-gps"] === undefined &&
          parts.lat === undefined &&
          parts.long === undefined
        ) {
          parts["spoof-gps"] = false;
          parts.lat = parts.long = "";
        } else {
          if (parts["spoof-gps"] !== true) return;
          for (const k of ["lat", "long"]) {
            const n = parts[k];
            if (typeof n !== "number" || !Number.isSafeInteger(n)) return;
            parts[k] = n / 1000000;
          }
        }
      }
      if (menu === "/dude") {
        if (parts.status !== "stopped") return;
        delete parts.status;
      }
    }
    if (menu === l2tpServer) parts["l2tpv3-ether-interface-list"] ??= "";
    if (menu === "/ip/smb") delete parts.status;
    // Unset mail overrides are absent even with print as-value.
    if (menu === "/system/watchdog")
      for (const key of ["send-email-to", "send-email-from", "send-smtp-server"])
        if (args.has(key)) parts[key] ??= "";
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
    const cmr = cmrSettings(menu);
    if (cmr) {
      if (!args.has("local-id")) return;
      for (const key of [
        "status",
        "controller-identity",
        "controller-address",
        "pairing-status",
        "saved-addresses",
        "self-client-id",
      ])
        delete parts[key];
      const id = parts["local-id"];
      if (id !== undefined && (typeof id !== "string" || !/^[a-f0-9]{128}$/.test(id))) return;
    }
    const sparse = dashboard || cmr || (wifi && !legacyDefaults[menu]);
    if (sparse && !dashboard) {
      // WiFi and CMR omit inherited overrides, but reports enabled as an enum even with no overrides.
      if (parts.enabled !== "yes" && parts.enabled !== "no") return;
      parts.enabled = parts.enabled === "yes";
    }
    if (wifi && menu !== mesh && !dashboard) {
      for (const key of menu.endsWith("/cap")
        ? [
            "requested-certificate",
            "locked-caps-man-common-name",
            "current-caps-man-address",
            "current-caps-man-identity",
          ]
        : ["generated-ca-certificate", "generated-certificate"])
        delete parts[key];
    }
    if ((wifi || cmr) && !dashboard && !args.has("enabled")) return;
    if (sparse) {
      if (Object.keys(parts).some((k) => !args.has(k))) return;
    } else if (Object.keys(parts).length !== args.size) return;
    for (const key of args) {
      const value = parts[key];
      if (!allowed.includes(key)) return;
      if (sparse && value === undefined) continue;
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

/** Legacy set keeps omitted certificates. Reset restores both certificate fields to none. */
export function wirelessCertificateError(menu: string, values: Values) {
  if (menu === wirelessCap && values["lock-to-caps-man"] === true && values.certificate === "none")
    return "Error: Locking to CAPsMAN requires certificate=request or a certificate name.";
  if (menu !== manager) return;
  if (values["require-peer-certificate"] === true && values.certificate === "none")
    return "Error: Requiring peer certificates needs a CAPsMAN certificate.";
  if (values.certificate === "auto" && values["ca-certificate"] === "none")
    return "Error: Certificate auto requires ca-certificate=auto or an issuing CA name.";
}

/** RouterOS expands unique name prefixes even for management and accounting settings. */
export async function exactServiceNames(ctx: ToolContext, menu: string, values: Partial<Values>) {
  const wifi = wifiControl(menu);
  if (menu === "/cmr" && values["packages-directory"] !== undefined) {
    const dir = String(values["packages-directory"]);
    if (!dir.endsWith("/") || dir.length === 1)
      return "Error: Supply the full existing packages-directory with a trailing slash.";
    const check = new Cmd("/file print count-only where type=directory and").set(
      "name",
      dir.slice(0, -1),
    );
    if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
      return "Error: Select an existing packages-directory. CMR can silently fall back to RAM.";
  }
  const links =
    (wifi && menu !== wirelessCap) || menu === "/ip/traffic-flow"
      ? ["/interface", "/interface list"]
      : ["/interface"];
  for (const [key, paths] of [
    ["vrf", ["/ip vrf"]],
    ["lan-bridge", ["/interface bridge"]],
    ["hardware-port", ["/port"]],
    ["port", ["/port", menu === gps ? "/interface" : "/interface lte"]],
    ["client-certificate", ["/certificate"]],
    ["radsec-certificate", ["/certificate"]],
    ["interfaces", menu === wirelessCap ? ["/interface wireless"] : links],
    ["bridge", ["/interface bridge"]],
    ["bhaul-configuration", ["/interface wifi configuration"]],
    ["fhaul-configurations", ["/interface wifi configuration"]],
    ["trap-interfaces", ["/interface"]],
    ["discovery-interfaces", links],
    ["slaves-datapath", ["/interface wifi datapath"]],
    ["mld-datapath", ["/interface wifi datapath"]],
    ["certificate", ["/certificate"]],
    ["ca-certificate", ["/certificate"]],
    ["default-group", ["/user group"]],
    ["default-profile", ["/ppp profile"]],
    ["l2tpv3-ether-interface-list", ["/interface list"]],
    ["exclude-groups", ["/user group"]],
    ["allowed-interface-list", ["/interface list"]],
  ] as const) {
    const names = values[key];
    if (
      names === undefined ||
      (key === "port" && ((menu !== gps && menu !== sms) || names === "none")) ||
      (key === "client-certificate" && (menu !== tr069 || names === "none"))
    )
      continue;
    if (
      menu === "/user-manager" &&
      (key === "certificate" || key === "radsec-certificate") &&
      names === "none"
    )
      continue;
    if (menu === appSettings && key === "lan-bridge" && names === "none") continue;
    if (key === "bridge" && menu === wirelessCap && names === "none") continue;
    if (
      key === "certificate" &&
      (menu.endsWith("/cap")
        ? names === "none" || names === "request"
        : names === "auto" || (menu === manager && names === "none"))
    )
      continue;
    if (key === "ca-certificate" && (names === "auto" || names === "none")) continue;
    const list = [
      "interfaces",
      "trap-interfaces",
      "discovery-interfaces",
      "exclude-groups",
      "fhaul-configurations",
    ].includes(key);
    if (names === "") {
      if ((wifi || cmrSettings(menu) || Object.hasOwn(resetWarnings, menu)) && !list)
        return `Error: Supply an exact ${key} or use unset to clear the override.`;
      continue;
    }
    for (const name of new Set(list ? String(names).split(",") : [String(names)])) {
      if (!name.trim()) return `Error: Supply a complete name for ${key}.`;
      if (!wifi && (key === "interfaces" || key === "trap-interfaces") && name === "all") continue;
      let matches = 0;
      for (const path of paths) {
        const find = new Cmd(`${path} find where`).raw(`name=${quoted(name)}`);
        if (
          (menu === sstpServer && key === "certificate") ||
          (menu === tr069 && key === "client-certificate")
        )
          find.raw("and private-key=yes");
        const count = await executeMikrotikCommand(`:put [:len [${find.build()}]]`, ctx);
        if (!/^\d+$/.test(count.trim())) return `Error: Cannot verify ${key}.`;
        matches += Number(count);
        // Serial ports also exist on devices without the LTE menu.
        if (key === "port" && matches === 1) break;
      }
      if (matches !== 1) return `Error: Supply one exact existing name per entry for ${key}.`;
    }
  }
}

export function serviceResetError(menu: string, current: Record<string, string>, values: Values) {
  if (menu === ssh) {
    const size = values["host-key-size"];
    if (
      sshAccess.some((k) => current[k] !== values[k]) ||
      (current["host-key-type"] === "rsa"
        ? String(size) !== current["host-key-size"]
        : size !== undefined) ||
      !values.ciphers ||
      (current.ciphers !== "auto" && current.ciphers !== values.ciphers) ||
      values["strong-crypto"] !== true ||
      values["known-hosts-validation"] !== true ||
      values["known-hosts-trusted-subnets"] !== ""
    )
      return `Error: ${resetWarnings[menu]}`;
    return;
  }
  if (Object.hasOwn(resetWarnings, menu)) {
    if (vpnServers.includes(menu)) {
      const fields = serviceResetFields[menu]!;
      const missing = [fields.values, fields.switches]
        .join(" ")
        .split(" ")
        .some(
          (k) =>
            !["max-mtu", "max-mru", "keepalive-timeout", "mrru", "l2tpv3-circuit-id"].includes(k) &&
            (values[k] === undefined || !String(values[k]).trim()),
        );
      if (
        missing ||
        !AllowedMethods.safeParse(values.authentication).success ||
        current.enabled !== "no" ||
        values.enabled !== false ||
        (menu === sstpServer &&
          (values["verify-client-certificate"] !== true ||
            !tlsVersion.safeParse(values["tls-version"]).success ||
            values["tls-version"] === "any" ||
            ["none", "auto"].includes(String(values.certificate)))) ||
        (menu === l2tpServer &&
          (values["allow-fast-path"] !== false ||
            values["use-ipsec"] !== "required" ||
            values["l2tpv3-circuit-id"] === undefined))
      )
        return `Error: ${resetWarnings[menu]}`;
      return;
    }
    const required: Record<string, string[]> = {
      [email]: [
        "server",
        "port",
        "from",
        "user",
        "vrf",
        "tls",
        "tls-version",
        "certificate-verification",
      ],
      [sms]: [
        "port",
        "channel",
        "allowed-number",
        "receive-enabled",
        "polling",
        "sms-storage",
        "remove-sent-sms-after-send",
      ],
      [romon]: ["enabled", "id"],
      [dhcpConfig]: ["accounting", "interim-update", "store-leases-disk"],
      [mirror]: ["enabled", "primary-server", "secondary-server", "check-interval"],
      [gps]: ["enabled", "port", "channel", "init-channel", "coordinate-format", "set-system-time"],
      [tr069]: [
        "enabled",
        "acs-url",
        "vrf",
        "username",
        "periodic-inform-enabled",
        "periodic-inform-interval",
        "connection-request-username",
        "connection-request-port",
        "provisioning-code",
        "client-certificate",
        "check-certificate",
      ],
      [registry]: ["memory-high", "memory-max", "swap-max"],
      [advanced]: ["paypal-allow", "paypal-use-sandbox"],
      [appSettings]: ["auto-update", "show-in-webfig"],
      "/user-manager": ["enabled", "use-profiles", "require-message-auth"],
      "/dude": ["enabled", "data-directory"],
      "/iot/modbus": ["disabled", "disable-security-rules"],
      [wiliot]: ["server", "scanner", "advertiser", "wi-fi", "features", "spoof-gps"],
    };
    if (
      required[menu]!.some((k) => values[k] === undefined) ||
      values.enabled === true ||
      (menu === appSettings && values["auto-update"] !== false) ||
      (menu === romon && current.enabled !== "no") ||
      (menu === sms &&
        (current["receive-enabled"] !== "no" ||
          values["receive-enabled"] !== false ||
          (current["allowed-number"] && values["allowed-number"] !== current["allowed-number"]))) ||
      (menu === gps &&
        (current.enabled !== "no" ||
          (current["gps-antenna-select"] !== undefined &&
            values["gps-antenna-select"] === undefined))) ||
      (menu === tr069 && (current.enabled !== "no" || values["check-certificate"] !== true)) ||
      (menu === mirror && current.enabled !== "no") ||
      (menu === advanced &&
        (values["paypal-allow"] !== false || current["paypal-allow"] !== "no")) ||
      (menu === "/dude" && (!values["data-directory"] || current.enabled !== "no")) ||
      (menu === "/iot/modbus" &&
        (values.disabled !== true || values["disable-security-rules"] !== false))
    )
      return `Error: ${resetWarnings[menu]}`;
    if (menu === appSettings)
      for (const key of [
        "disk",
        "router-ip",
        "lan-bridge",
        "media-path",
        "download-path",
        ...appSources,
      ])
        if (current[key] && current[key] !== "none" && values[key] === undefined)
          return `Error: Supply ${key} explicitly before resetting app settings.`;
  }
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
  if (cmrSettings(menu)) {
    if (values["pairing-requirement"] === undefined)
      return "Error: Supply pairing-requirement explicitly. Reset can change how devices join.";
    if (values.enabled && values["pairing-requirement"] === "none")
      return "Error: Choose confirm or password before enabling CMR. Automatic pairing can admit unknown peers.";
    if (values.enabled)
      for (const key of ["peer-id", "controller-addresses", "vrf"])
        if (current[key] && values[key] === undefined)
          return `Error: Preserve ${key} explicitly before enabling CMR.`;
    if (
      menu === "/cmr" &&
      values["packages-cache-type"] === "directory" &&
      !values["packages-directory"]
    )
      return "Error: Specify packages-directory to avoid falling back to RAM.";
  }
  if (legacyDefaults[menu]) {
    const error = wirelessCertificateError(menu, { ...legacyDefaults[menu], ...values });
    if (error) return error;
  }
  if (wifiControl(menu) && values.enabled) {
    if (menu === mesh) {
      if (!values.role || !values.bridge || values["dpp-onboarding"] === undefined)
        return "Error: Supply role, bridge and dpp-onboarding explicitly to enable EasyMesh.";
      if (
        values.role === "agent" &&
        (values["bhaul-configuration"] !== undefined ||
          values["fhaul-configurations"] !== undefined)
      )
        return "Error: Supply EasyMesh configuration profiles only on a controller.";
      return;
    }
    if (menu === wirelessCap && !values.interfaces)
      return "Error: Specify the wireless interfaces to manage.";
    const cap = menu.endsWith("/cap");
    const scope = menu === manager ? "upgrade-policy" : cap ? "discovery-interfaces" : "interfaces";
    const trust = cap ? "lock-to-caps-man" : "require-peer-certificate";
    if (values[scope] === undefined || values[trust] === undefined)
      return `Error: Supply ${scope} and ${trust} explicitly when enabling WiFi management.`;
    if (
      menu === "/interface/wifi/cap" &&
      values[trust] &&
      (!values.certificate || values.certificate === "none")
    )
      return "Error: Locking to CAPsMAN requires certificate=request or a certificate name.";
    for (const key of cap
      ? ["certificate", "caps-man-certificate-common-names", "caps-man-names", "caps-man-addresses"]
      : ["certificate", "ca-certificate"])
      if (current[key] && current[key] !== legacyDefaults[menu]?.[key] && values[key] === undefined)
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
function normalizedAddresses(value: string, mapped = false) {
  return value
    .split(",")
    .map((entry) => {
      const [endpoint, ...vrf] = entry.split("@");
      const [host, ...zone] = endpoint!.split("%");
      if (!host || !ipaddr.IPv6.isValid(host)) return entry;
      // Legacy CAP represents IPv4 manager addresses as ::ffff:a.b.c.d.
      const address = mapped ? ipaddr.process(host) : ipaddr.parse(host);
      return [[address.toString(), ...zone].join("%"), ...vrf].join("@");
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
  if (key === "lat" || key === "long" || key === "wifi-log-bytes")
    return actual !== "" && Number(actual) === Number(value);
  if (typeof value === "boolean") return actual === yesno(value);
  if (
    (key === "mrru" && requested === "disabled") ||
    (key === "max-sessions" && requested === "unlimited")
  )
    return actual === "0" || actual === requested;
  if (appSources.includes(key))
    return actual === (requested ? requested.split(",").map(serviceDigest).join(",") : "");
  if (["memory-high", "memory-max", "swap-max"].includes(key))
    return actual === containerBytes(requested, key === "swap-max");
  if (key === "tmpdir" || key === "layer-dir")
    return actual.replace(/^\//, "") === requested.replace(/^\//, "");
  if (key === "server" && ipaddr.isValid(requested))
    return normalizedAddresses(actual) === normalizedAddresses(requested);
  if (key === "id" && z.mac().safeParse(requested).success)
    return actual.toUpperCase() === requested.toUpperCase();
  if (key === "primary-server" || key === "secondary-server")
    return normalizedAddresses(actual) === normalizedAddresses(requested);
  if ((key === "mac-caching" || key === "interim-update") && requested === "disabled")
    return actual === requested;
  if (key === "store-leases-disk") {
    if (actual === requested) return true;
    const t = routerOSDurationNanos(requested);
    if (actual === "immediately") return t === 0n;
    if (actual === "never") return t === 4294967295000000000n;
  }
  if (
    [
      "mac-caching",
      "wifi-log-time",
      "periodic-inform-interval",
      "check-interval",
      "store-leases-disk",
      "upgrade-check-interval",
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
  if (key === "trap-community" || key === "peer-id")
    return actual.toUpperCase() === requested.toUpperCase();
  if (key === "trap-interfaces" || key === "auto-labels")
    return actual.split(",").sort().join(",") === requested.split(",").sort().join(",");
  if (key === "controller-addresses" || key === "caps-man-addresses" || key === "trap-target")
    return (
      normalizedAddresses(actual, key === "caps-man-addresses") ===
      normalizedAddresses(requested, key === "caps-man-addresses")
    );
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
