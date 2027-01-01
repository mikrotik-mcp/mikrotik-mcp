import ipaddr from "ipaddr.js";
import { z } from "zod";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { Cmd, looksLikeError } from "../core/routeros";
import { parseRouterosDate } from "../core/routeros-parse";
import { isRouterOS6 } from "../core/routeros-v6";
import { peerAddress, peerAddressWithVrf, validScopedIPv6 } from "../core/schema";
import { readRowValues, readSettingsValues } from "./_row-operation";

const manual = "/system/clock/manual";
const client = "/system/ntp/client";
const server = "/system/ntp/server";
export const ntpSource = "/system/ntp/client/servers";
type Values = Record<string, string | number | boolean>;
const epoch = "1970-01-01 00:00:00";
const defaults = {
  [manual]: { "time-zone": "+00:00", "dst-delta": "+00:00", "dst-start": epoch, "dst-end": epoch },
  [client]: { enabled: false, mode: "unicast", vrf: "main", servers: "" },
  [server]: {
    enabled: false,
    broadcast: false,
    multicast: false,
    manycast: false,
    "broadcast-addresses": "",
    "use-local-clock": false,
    "local-clock-stratum": 5,
    vrf: "main",
    "auth-key": "none",
  },
  [ntpSource]: {
    address: "",
    disabled: false,
    iburst: true,
    "min-poll": 6,
    "max-poll": 10,
    "auth-key": "none",
    comment: "",
  },
};
type Menu = keyof typeof defaults;
export function timeMenu(menu: string): menu is Menu {
  return Object.hasOwn(defaults, menu);
}

function offset(value: string) {
  const parts = /^([+-]?)(\d{1,2})(?::([0-5]\d))?$/.exec(value);
  if (!parts) return;
  const seconds = Number(parts[2]) * 3600 + Number(parts[3] ?? 0) * 60;
  if (seconds <= 86400) return parts[1] === "-" ? -seconds : seconds;
}

function localTime(value: string) {
  return parseRouterosDate(/^\d{2}:\d{2}(?::\d{2})?$/.test(value) ? `1970-01-01 ${value}` : value);
}

function sourceAddress(value: string) {
  const [host] = value.split(/[@%]/);
  if (!host || /[\s,;\p{Cc}]/u.test(value)) return;
  if (
    !/[@%].*[@%]/.test(value) &&
    (peerAddressWithVrf.safeParse(value).success || validScopedIPv6(value))
  )
    return ipaddr.parse(host).toString() + value.slice(host.length);
  if (!/^[\d.]+$/.test(value) && z.hostname().safeParse(value.replace(/\.$/, "")).success)
    return value;
}

/** Keep CLI lists unambiguous and disallow abbreviated VRFs that RouterOS resolves by prefix. */
export async function timeInputError(ctx: ToolContext, menu: Menu, p: Values) {
  if (menu === manual) {
    for (const [k, v] of Object.entries(p)) {
      if (k === "time-zone" || k === "dst-delta") {
        if (offset(String(v)) === undefined)
          return "Error: Use a signed offset such as +03:30 or -01:00.";
      } else if (k === "dst-start" || k === "dst-end") {
        const stamp = localTime(String(v));
        if (stamp === null || stamp < 0)
          return "Error: Supply a valid local DST date and time, e.g. 2028-03-26 02:00:00.";
        if (await isRouterOS6(ctx)) {
          const iso = new Date(stamp).toISOString();
          const month = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ")[
            Number(iso.slice(5, 7)) - 1
          ];
          p[k] = `${month}/${iso.slice(8, 10)}/${iso.slice(0, 4)} ${iso.slice(11, 19)}`;
        }
      }
    }
    return;
  }
  if (menu === ntpSource) {
    if (
      p.address !== undefined &&
      (!sourceAddress(String(p.address)) || typeof p.address !== "string")
    )
      return "Error: Supply one NTP server address or DNS name.";
    return;
  }
  const list = menu === client ? "servers" : "broadcast-addresses";
  const raw = p[list];
  if (raw !== undefined && raw !== "") {
    if (typeof raw !== "string" || !raw.trim() || /[\p{Cc}]/u.test(raw))
      return "Error: Supply a valid NTP address list.";
    // A space inside the quoted RouterOS value creates one invalid host on CHR.
    const entries = raw.trim().split(/ *, *| +/);
    const names = entries.map((v) =>
      menu === client ? sourceAddress(v) : z.ipv4().safeParse(v).data,
    );
    if (names.some((v) => !v) || new Set(names).size !== names.length)
      return menu === client
        ? "Error: Supply distinct NTP server addresses or DNS names."
        : "Error: Supply distinct IPv4 broadcast addresses.";
    p[list] = entries.join(",");
  }
  if (p.vrf !== undefined && p.vrf !== "main") {
    if (typeof p.vrf !== "string" || !p.vrf.trim()) return "Error: Supply an exact VRF name.";
    const query = new Cmd("/ip vrf print count-only where").set("name", p.vrf);
    if ((await executeMikrotikCommand(query.build(), ctx).catch(() => "")).trim() !== "1")
      return "Error: Supply an exact VRF name.";
  }
}

/** Bind approval to the static configuration, excluding live clock and sync status. */
export async function timeState(
  ctx: ToolContext,
  menu: Menu,
  id?: string,
  keys = Object.keys(defaults[menu]),
) {
  const saved =
    menu === ntpSource
      ? id &&
        (await readRowValues(
          ctx,
          "/system ntp client servers",
          new Cmd("/system ntp client servers find where").set(".id", id).raw("and !dynamic"),
          keys,
        ))
      : await readSettingsValues(
          ctx,
          menu === manual
            ? "/system clock manual"
            : menu === client
              ? "/system ntp client"
              : "/system ntp server",
          keys,
        );
  if (saved) return Object.fromEntries(keys.map((k, i) => [k, saved[i]!]));
}

function matches(k: string, v: string, actual: string) {
  if (k === "time-zone" || k === "dst-delta") {
    // RouterOS 6 reports negative offsets as unsigned 32-bit seconds.
    const seconds = offset(v);
    return (
      seconds !== undefined && (actual === String(seconds) || actual === String(seconds >>> 0))
    );
  }
  if (k === "dst-start" || k === "dst-end") return localTime(v) === parseRouterosDate(actual);
  if (k === "address" || k === "primary-ntp" || k === "secondary-ntp")
    return !!sourceAddress(v) && sourceAddress(v) === sourceAddress(actual);
  if (k === "servers" || k === "broadcast-addresses" || k === "server-dns-names") {
    if (!v || !actual) return v === actual;
    const expected = new Set(v.split(",").map(sourceAddress));
    const saved = actual.split(";").map(sourceAddress);
    return (
      !expected.has(undefined) && saved.every((value) => expected.delete(value)) && !expected.size
    );
  }
  return v === actual;
}

export async function verifyTime(
  ctx: ToolContext,
  menu: Menu,
  p: Values,
  id?: string,
  before?: string,
  after?: string,
) {
  const expected: Values = before ? { ...defaults[menu], ...p } : p;
  // Reset keeps the source address or client list unless explicitly replaced.
  const keep = menu === ntpSource ? "address" : menu === client ? "servers" : undefined;
  if (before && keep && p[keep] === undefined)
    expected[keep] = JSON.parse(before)[keep].replaceAll(";", ",");
  const keys = Object.keys(expected).filter((k) => k !== "copy-from" && k !== "place-before");
  const saved = after ? JSON.parse(after) : await timeState(ctx, menu, id, keys);
  if (!saved || !keys.length || keys.some((k) => !matches(k, String(expected[k]), saved[k])))
    return "Error: Time settings unconfirmed. Read the stored values before retrying.";
}

/** Apply only supplied settings and confirm the router stored them before claiming success. */
export async function setNtp(
  ctx: ToolContext,
  menu: typeof client | typeof server,
  input: Record<string, string | number | boolean | undefined>,
) {
  const p: Values = {};
  for (const [k, v] of Object.entries(input))
    if (v !== undefined) {
      const key = k.replaceAll("_", "-");
      if (!Object.hasOwn(defaults[menu], key) || v === "")
        return "Error: Supply nonempty NTP settings. Use a confirmed reset to clear a list.";
      p[key] = v;
    }
  if (!Object.keys(p).length) return "No updates specified.";
  const legacy = menu === client && (await isRouterOS6(ctx));
  if (legacy && (p.mode !== undefined || p.vrf !== undefined))
    return "Error: On the built-in RouterOS 6 client omit vrf and mode. The server list selects the mode.";
  const error = await timeInputError(ctx, menu, p);
  if (error) return error;
  if (legacy && typeof p.servers === "string") {
    const ips: string[] = [],
      names: string[] = [];
    for (const entry of p.servers.split(",")) {
      if (/[@%]/.test(entry) || entry === "0.0.0.0" || sourceAddress(entry) === "::")
        return "Error: Supply unscoped, nonzero server addresses on RouterOS 6.";
      (peerAddress.safeParse(entry).success ? ips : names).push(entry);
    }
    if (ips.length > 2) return "Error: RouterOS 6 accepts at most two IP addresses plus DNS names.";
    delete p.servers;
    p["primary-ntp"] = ips[0] ?? "0.0.0.0";
    p["secondary-ntp"] = ips[1] ?? "0.0.0.0";
    p["server-dns-names"] = names.join(",");
  }
  const label = menu === client ? "NTP client" : "NTP server";
  const path = menu === client ? "/system ntp client" : "/system ntp server";
  const cmd = new Cmd(`${path} set`);
  for (const [k, v] of Object.entries(p))
    if (typeof v === "boolean") cmd.bool(k, v);
    else cmd.set(k, v);
  const result = await executeMikrotikCommand(cmd.build(), ctx);
  if (looksLikeError(result)) return `Failed to set ${label}: ${result}`;
  const mismatch = await verifyTime(ctx, menu, p);
  if (mismatch) return mismatch;
  const details = await executeMikrotikCommand(`${path} print`, ctx).catch(() => "");
  const summary = `${label} updated successfully. Settings verified.`;
  return details && !looksLikeError(details) ? `${summary}\n\n${details}` : summary;
}
