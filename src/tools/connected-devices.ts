/**
 * Connected device management — a unified view of who is on the network and the
 * controls to manage them, built on top of several RouterOS tables:
 *
 *   - `/ip dhcp-server lease`  — the canonical IP ↔ MAC ↔ host map + status,
 *     plus `make-static` (pin the IP) and `set address=` (change it).
 *   - `/ip arp`                — interface + reachability for each MAC.
 *   - `/queue simple` stats    — per-device download/upload (when a queue exists).
 *
 * "Block / allow" is enforced by MAC (so it survives the device changing IP)
 * via tagged `/ip firewall filter` drop rules — found/removed by the same
 * `mcp-blocked:<mac>` comment, the idempotent-tagged-rule pattern used by the
 * port-forward and port-knock wizards.
 *
 * The OPERATIONS below are exported as plain functions taking a {@link ToolContext}
 * so both the MCP tools here AND the observability dashboard's REST endpoints
 * share one implementation (no behaviour drift).
 */
import { resolveSingleRowId, rowId } from "./_row-operation";
import { z } from "zod";
import { isIP } from "node:net";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import type { ToolContext } from "../core/context";
import {
  hasConsoleError,
  isEmpty,
  looksLikeError,
  quoteValue,
  Cmd,
  quoted,
} from "../core/routeros";
import { isYes } from "../utils/yes";
import { parseRecords, parseLeadingNumber, parseSize } from "../core/routeros-parse";
import { uiViewUri } from "../core/ui-meta";

/** Comment tag on the firewall drop rules a block installs (keyed by MAC). */
export const BLOCK_TAG = "mcp-blocked";

/** Normalise a MAC to RouterOS's uppercase, colon-separated form. */
function normalizeMac(mac: string): string {
  return mac.trim().toUpperCase().replace(/-/g, ":");
}

/** A merged connected-device record. */
export interface Device {
  mac: string;
  ip: string;
  host: string;
  iface: string;
  server: string;
  status: string;
  static: boolean;
  blocked: boolean;
  lastSeen: string;
  comment: string;
}

/** Live download/upload sample for one device (bits-per-second + cumulative bytes). */
export interface DeviceTraffic {
  ip: string;
  source: "queue" | "none";
  rxBitsPerSec: number;
  txBitsPerSec: number;
  rxBytes: number;
  txBytes: number;
  /** Configured max download rate (e.g. "10M"), "" when unlimited/unset. */
  downloadLimit: string;
  /** Configured max upload rate (e.g. "2M"), "" when unlimited/unset. */
  uploadLimit: string;
}

/** Where the per-host traffic figures came from. */
export type TrafficSource = "accounting" | "kid-control" | "none";

/** Live rates (bits/sec) + cumulative bytes for one host, normalised across sources. */
export interface HostTraffic {
  rxRate: number | null;
  txRate: number | null;
  rxBytes: number;
  txBytes: number;
}

/**
 * Bulk traffic snapshot for the Clients page, covering EVERY LAN host (not just
 * those with a queue). Two sources are used depending on RouterOS version:
 *
 *   - **v6:** `/ip accounting` — per-host-pair byte counters, read by snapshot.
 *   - **v7:** Kid Control — accounting was removed in v7; `/ip kid-control`
 *     exposes per-device rate + byte counters once a monitor entry exists.
 *
 * Both are normalised to `hosts` (rates in bits/sec + cumulative bytes), so the
 * frontend has one code path. `limits` still comes from `/queue simple` — the
 * only place rate limits live — so the limits editor keeps working.
 */
export interface BulkTrafficPayload {
  ts: number;
  source: TrafficSource;
  /** Diagnostic shown to the user when `source` is `none`. */
  note?: string;
  hosts: Record<string, HostTraffic>;
  limits: Record<string, { download: string; upload: string }>;
}

/** Resolved traffic source per device (`""` = default). Process-lifetime cache. */
const resolvedSource = new Map<string, TrafficSource>();

/** First line of a device error, for a compact note. */
const firstLine = (s: string): string => s.trim().split("\n")[0]!.trim();

/**
 * Check existing accounting configuration without enabling it from a read request.
 */
async function checkAccounting(ctx: ToolContext): Promise<string | null> {
  const out = await executeMikrotikCommand("/ip accounting print", ctx);
  if (looksLikeError(out)) return firstLine(out);
  return /\benabled\s*[:=]\s*yes\b/.test(out) ? null : "Accounting is not enabled";
}

/**
 * Check whether Kid Control can be read. Never create parental-control profiles
 * as a side effect of opening the dashboard; an empty table is diagnosed below.
 */
async function checkKidControl(ctx: ToolContext): Promise<string | null> {
  const count = await executeMikrotikCommand("/ip kid-control device print count-only", ctx);
  return looksLikeError(count) ? firstLine(count) : null;
}

/**
 * Decide (once per device, then cache) which per-host traffic source works:
 * `/ip accounting` on v6, else Kid Control on v7. Returns the source and, when
 * `none`, a note explaining why both were unavailable.
 */
async function resolveSource(ctx: ToolContext): Promise<{ source: TrafficSource; note?: string }> {
  const key = ctx.device ?? "";
  const cached = resolvedSource.get(key);
  if (cached) return { source: cached };

  const accErr = await checkAccounting(ctx);
  if (!accErr) {
    resolvedSource.set(key, "accounting");
    return { source: "accounting" };
  }
  const kidErr = await checkKidControl(ctx);
  if (!kidErr) {
    resolvedSource.set(key, "kid-control");
    return { source: "kid-control" };
  }
  // Don't cache "none" — the router may just be transiently unreachable.
  return {
    source: "none",
    note: `No per-host traffic source. /ip accounting (v6): ${accErr}. Kid Control (v7): ${kidErr}.`,
  };
}

/** Result of a device mutation, shared by the tools (text) and dashboard (JSON). */
export interface OpResult {
  ok: boolean;
  message: string;
}

// ── data layer (shared by the tools and the dashboard) ───────────────────────

/** Fetch + merge the DHCP lease and ARP tables into one device list (by MAC). */
export async function fetchDevices(ctx: ToolContext): Promise<Device[]> {
  const leaseOut = await executeMikrotikCommand("/ip dhcp-server lease print detail", ctx);
  const arpOut = await executeMikrotikCommand("/ip arp print detail", ctx);
  const leases = looksLikeError(leaseOut) ? [] : parseRecords(leaseOut).rows;
  const arp = looksLikeError(arpOut) ? [] : parseRecords(arpOut).rows;

  const arpByMac = new Map<string, Record<string, string>>();
  for (const r of arp) {
    const m = (r["mac-address"] ?? "").toUpperCase();
    // A gateway/proxy may have several IPs. Prefer a reachable entry over a stale alias.
    if (m && (!arpByMac.has(m) || r.status === "reachable")) arpByMac.set(m, r);
  }

  const byMac = new Map<string, Device>();
  const yes = isYes;
  for (const l of leases) {
    const mac = (l["mac-address"] ?? "").toUpperCase();
    if (!mac) continue;
    const a = arpByMac.get(mac);
    byMac.set(mac, {
      mac,
      ip: l.address ?? l["active-address"] ?? a?.address ?? "",
      host: l["host-name"] ?? l.comment ?? "",
      iface: a?.interface ?? l.server ?? "",
      server: l.server ?? "",
      status: l.status ?? (a ? "arp-only" : ""),
      static: !(yes(l.dynamic) || (l.flags ?? "").includes("D")),
      blocked: yes(l["block-access"]),
      lastSeen: l["last-seen"] ?? "",
      comment: l.comment ?? "",
    });
  }
  for (const [mac, a] of arpByMac) {
    if (byMac.has(mac)) continue;
    byMac.set(mac, {
      mac,
      ip: a.address ?? "",
      host: "",
      iface: a.interface ?? "",
      server: "",
      status:
        a.status || (yes(a.complete) || (a.flags ?? "").includes("C") ? "arp-only" : "incomplete"),
      static: !(yes(a.dynamic) || (a.flags ?? "").includes("D")),
      blocked: false,
      lastSeen: "",
      comment: a.comment ?? "",
    });
  }
  return [...byMac.values()].sort((x, y) => x.ip.localeCompare(y.ip, undefined, { numeric: true }));
}

const QUEUE_ADDRESS = /^[0-9a-f.:]+(?:\/\d{1,3})?$/i;

/**
 * A `where` test that is true only for a queue whose target is exactly this
 * address. Null when the text is not an address.
 *
 * `~` is a regular expression, so `target~"10.0.0.1"` is also true for
 * 10.0.0.10, 10.0.0.100 and 110.0.0.1: a limit set for one device changed the
 * queues of the others. The pattern is anchored, and each dot is a literal dot.
 * A host address also matches with its /32 (or /128) written out. A target
 * list is matched item by item.
 */
export function queueTarget(ip: string): string | null {
  const address = ip.trim();
  if (!QUEUE_ADDRESS.test(address)) return null;
  const host = address.includes("/") ? "" : address.includes(":") ? "(/128)?" : "(/32)?";
  return `target~${quoted(`(^|[,;])${address.replaceAll(".", "[.]")}${host}($|[,;])`)}`;
}

/** Sample a device's live download/upload from a matching `/queue simple` entry. */
export async function sampleDeviceTraffic(ctx: ToolContext, ip: string): Promise<DeviceTraffic> {
  const target = queueTarget(ip);
  const q = target
    ? await executeMikrotikCommand(`/queue simple print stats detail where ${target}`, ctx)
    : "";
  if (isEmpty(q) || looksLikeError(q)) {
    return {
      ip,
      source: "none",
      rxBitsPerSec: 0,
      txBitsPerSec: 0,
      rxBytes: 0,
      txBytes: 0,
      downloadLimit: "",
      uploadLimit: "",
    };
  }
  const row = parseRecords(q).rows[0] ?? {};
  const [up, down] = (row.rate ?? "0/0").split("/");
  const [upB, downB] = (row.bytes ?? "0/0").split("/");
  // `max-limit` is RouterOS's `upload/download` (tx/rx); "0" means unlimited.
  const [upLim, downLim] = (row["max-limit"] ?? "0/0").split("/");
  const limit = (v: string | undefined): string => (v && v !== "0" ? v : "");
  return {
    ip,
    source: "queue",
    txBitsPerSec: parseLeadingNumber(up) ?? 0,
    rxBitsPerSec: parseLeadingNumber(down) ?? 0,
    txBytes: parseLeadingNumber(upB) ?? 0,
    rxBytes: parseLeadingNumber(downB) ?? 0,
    downloadLimit: limit(downLim),
    uploadLimit: limit(upLim),
  };
}

/** Per-IP rate limits from `/queue simple` — the only place limits are stored. */
async function readQueueLimits(ctx: ToolContext): Promise<BulkTrafficPayload["limits"]> {
  const limits: BulkTrafficPayload["limits"] = {};
  const out = await executeMikrotikCommand("/queue simple print detail", ctx);
  if (isEmpty(out) || looksLikeError(out)) return limits;
  const val = (v: string | undefined): string => (v && v !== "0" ? v : "");
  for (const row of parseRecords(out).rows) {
    const ip = (row.target ?? "").split("/")[0]?.trim();
    if (!ip) continue;
    // RouterOS `max-limit` is `upload/download` (tx/rx).
    const [upLim, downLim] = (row["max-limit"] ?? "0/0").split("/");
    limits[ip] = { download: val(downLim), upload: val(upLim) };
  }
  return limits;
}

/** Parse a RouterOS number that may carry a k/M/G/T suffix (e.g. `1.5M`, `512000`). */
export function parseMagnitude(v: string | undefined): number {
  const m = (v ?? "").trim().match(/^(-?\d+(?:\.\d+)?)\s*([kMGT])?/i);
  if (!m) return 0;
  const u = (m[2] ?? "").toLowerCase();
  const factor = u === "k" ? 1e3 : u === "m" ? 1e6 : u === "g" ? 1e9 : u === "t" ? 1e12 : 1;
  return Number(m[1]) * factor;
}

/** Accounting per-device state: cumulative bytes + last snapshot time, per device. */
const acctState = new Map<
  string,
  { lastTs: number; cum: Map<string, { rx: number; tx: number }> }
>();

/**
 * Fold `/ip accounting` snapshot rows (src → dst → bytes) into per-host byte
 * DELTAS. A row is traffic from one address to another, so for any host, bytes
 * where it is the destination are its download and bytes where it is the source
 * are its upload — a LAN↔LAN transfer counting as upload for the sender and
 * download for the receiver. Pure, so `tests/accounting-traffic.spec.ts` pins it.
 */
export function aggregateHostTraffic(
  rows: Record<string, string>[],
): Record<string, { rxBytes: number; txBytes: number }> {
  const hosts: Record<string, { rxBytes: number; txBytes: number }> = {};
  const bump = (ip: string, key: "rxBytes" | "txBytes", b: number): void => {
    if (!ip) return;
    (hosts[ip] ??= { rxBytes: 0, txBytes: 0 })[key] += b;
  };
  for (const row of rows) {
    const bytes = parseLeadingNumber(row.bytes) ?? 0;
    if (bytes <= 0) continue;
    bump((row["dst-address"] ?? "").trim(), "rxBytes", bytes); // TO host = download
    bump((row["src-address"] ?? "").trim(), "txBytes", bytes); // FROM host = upload
  }
  return hosts;
}

/**
 * v6: snapshot `/ip accounting`, turn per-host byte deltas into rates.
 *
 * `snapshot take` freezes the live per-host-pair counters and resets them, so
 * each snapshot is the traffic since the previous take. The rate is that delta
 * over the elapsed wall-clock, and cumulative bytes are accumulated per host in
 * `acctState` (accounting has no device-lifetime total of its own).
 */
async function sampleAccounting(
  ctx: ToolContext,
  ts: number,
): Promise<Record<string, HostTraffic>> {
  const key = ctx.device ?? "";
  await executeMikrotikCommand("/ip accounting snapshot take", ctx);
  const out = await executeMikrotikCommand("/ip accounting snapshot print", ctx);
  if (looksLikeError(out)) throw new Error(firstLine(out));

  const deltas = aggregateHostTraffic(parseRecords(out).rows);
  const st = acctState.get(key) ?? { lastTs: 0, cum: new Map() };
  const dtSec = st.lastTs ? Math.max(0.1, (ts - st.lastTs) / 1000) : 0;
  const hosts: Record<string, HostTraffic> = {};
  for (const [ip, d] of Object.entries(deltas)) {
    const c = st.cum.get(ip) ?? { rx: 0, tx: 0 };
    c.rx += d.rxBytes;
    c.tx += d.txBytes;
    st.cum.set(ip, c);
    hosts[ip] = {
      rxRate: dtSec ? (d.rxBytes / dtSec) * 8 : 0,
      txRate: dtSec ? (d.txBytes / dtSec) * 8 : 0,
      rxBytes: c.rx,
      txBytes: c.tx,
    };
  }
  st.lastTs = ts;
  acctState.set(key, st);
  return hosts;
}

/**
 * Parse `/ip kid-control device print detail` rows into per-IP traffic.
 *
 * Kid Control already exposes instantaneous `rate-down`/`rate-up` (bits/sec) and
 * cumulative `bytes-down`/`bytes-up` per device, so no delta math is needed:
 * down = the device's download (rx), up = its upload (tx). Each address is an
 * alias for the same DEVICE-wide counter, not a separate additive IP counter.
 */
export function parseKidDevices(rows: Record<string, string>[]): Record<string, HostTraffic> {
  const hosts: Record<string, HostTraffic> = {};
  const number = (value: string | undefined, bytes = false): number | null => {
    if (bytes) {
      const parsed = parseSize(value);
      if (parsed != null && Number.isFinite(parsed) && parsed >= 0) return parsed;
    }
    if (!/^\d+(?:\.\d+)?\s*(?:[kMGT](?:bps)?|bps)?$/i.test(value ?? "")) return null;
    const parsed = parseMagnitude(value);
    return Number.isFinite(parsed) ? parsed : null;
  };
  for (const row of rows) {
    const addresses = (row["ip-address"] ?? "")
      .split(/[,;]/)
      .map((ip) => ip.trim())
      .filter((ip) => isIP(ip));
    const rxBytes = number(row["bytes-down"], true);
    const txBytes = number(row["bytes-up"], true);
    if (rxBytes == null || txBytes == null) continue;
    const traffic = {
      rxRate: number(row["rate-down"]),
      txRate: number(row["rate-up"]),
      rxBytes,
      txBytes,
    };
    for (const ip of addresses) hosts[ip] = traffic;
  }
  return hosts;
}

/**
 * Read raw integers, not rounded `44.5GiB` display values. Static read-only script:
 * stats is one snapshot; resolve addresses by its internal ID, never a print ordinal.
 * No names/activity are emitted. :tostr keeps a dual-stack address array on one line.
 */
export const KID_CONTROL_COUNTERS_COMMAND =
  ":foreach sample in=[/ip kid-control device print stats as-value] do={ " +
  ':put ("0 ip-address=" . [:tostr [/ip kid-control device get ($sample->".id") ip-address]] . ' +
  '" rate-down=" . ($sample->"rate-down") . " rate-up=" . ($sample->"rate-up") . ' +
  '" bytes-down=" . ($sample->"bytes-down") . " bytes-up=" . ($sample->"bytes-up")) }';

/** Join wrapped address lists before the generic whitespace-delimited KV parser. */
export function parseKidControlOutput(output: string): Record<string, HostTraffic> {
  const unwrapped = output.replace(
    /(ip-address=)([\da-fA-F:.]+(?:,\s*[\da-fA-F:.]+)*)/g,
    (_match, key: string, value: string) => `${key}${value.replace(/\s+/g, "")}`,
  );
  return parseKidDevices(parseRecords(unwrapped).rows);
}

/** v7: read Kid Control's per-device counters. */
async function sampleKidControl(ctx: ToolContext): Promise<Record<string, HostTraffic>> {
  const out = await executeMikrotikCommand(KID_CONTROL_COUNTERS_COMMAND, ctx);
  if (looksLikeError(out)) throw new Error(firstLine(out));
  if (isEmpty(out)) return {};
  return parseKidControlOutput(out);
}

/**
 * Bulk-sample per-host traffic for the Clients page, from whichever source the
 * RouterOS version provides (`/ip accounting` on v6, Kid Control on v7). Rate
 * limits always come from `/queue simple`. Returns `source: "none"` with a note
 * when neither is available.
 */
export async function sampleAllTraffic(ctx: ToolContext): Promise<BulkTrafficPayload> {
  const ts = Date.now();
  const limits = await readQueueLimits(ctx);
  const { source, note } = await resolveSource(ctx);
  if (source === "none") return { ts, source, note, hosts: {}, limits };

  try {
    const hosts =
      source === "accounting" ? await sampleAccounting(ctx, ts) : await sampleKidControl(ctx);
    return {
      ts,
      source,
      hosts,
      limits,
      note: Object.keys(hosts).length
        ? undefined
        : "No per-device counters were returned. Monitoring may be inactive or no clients have been observed. Router configuration was not changed.",
    };
  } catch (e) {
    resolvedSource.delete(ctx.device ?? "");
    // A read failure after the source resolved: report it but keep limits.
    return {
      ts,
      source: "none",
      note: e instanceof Error ? e.message : String(e),
      hosts: {},
      limits,
    };
  }
}

/**
 * Set (or clear) a device's download/upload rate limits by managing a
 * `/queue simple` targeting its IP. RouterOS `max-limit` is `upload/download`
 * (tx/rx); a blank or "0" rate means unlimited. Updates the existing queue if
 * one already targets the IP, otherwise creates one (which also enables the
 * per-device traffic counter the Clients chart reads). Rates are RouterOS rate
 * strings, e.g. "10M", "512k", "0"/"" for unlimited.
 */
export async function setDeviceLimits(
  ctx: ToolContext,
  ip: string,
  opts: { download?: string; upload?: string; name?: string },
): Promise<OpResult> {
  // An empty string is the dashboard's "no limit". Undefined is "not given".
  const rate = (v: string | undefined): string | undefined => {
    if (v === undefined) return undefined;
    const t = v.trim();
    return t === "" ? "0" : t;
  };
  let down = rate(opts.download);
  let up = rate(opts.upload);

  const target = queueTarget(ip);
  if (!target) return { ok: false, message: `'${ip}' is not an IP address. Nothing was changed.` };

  const existing = await executeMikrotikCommand(
    `/queue simple print count-only where ${target}`,
    ctx,
  );
  const have = (parseLeadingNumber(existing.trim()) ?? 0) > 0;

  if (!have) {
    // A new queue has no limit to keep: a side that is not given is unlimited.
    down ??= "0";
    up ??= "0";
    if (down === "0" && up === "0")
      return { ok: true, message: `No rate limit set for ${ip} (left unlimited).` };
  } else if (down === undefined && up === undefined) {
    return { ok: true, message: `No limit was given for ${ip}. Its limits were not changed.` };
  } else if (down === undefined || up === undefined) {
    // `max-limit` holds both sides, so the side that was not given is read and written back.
    const current = await executeMikrotikCommand(`/queue simple print detail where ${target}`, ctx);
    const kept = current.match(/max-limit=([^\s/]+)\/(\S+)/);
    if (looksLikeError(current) || !kept)
      return {
        ok: false,
        message: `Could not read the current limits of ${ip}, so nothing was changed. Give both download_limit and upload_limit.`,
      };
    up ??= kept[1]!;
    down ??= kept[2]!;
  }
  const maxLimit = `${up}/${down}`;

  const cmd = have
    ? new Cmd(`/queue simple set [find ${target}]`).set("max-limit", maxLimit).build()
    : new Cmd("/queue simple add")
        .set("name", opts.name?.trim() || `client-${ip}`)
        .set("target", ip.trim())
        .set("max-limit", maxLimit)
        .build();
  const out = await executeMikrotikCommand(cmd, ctx);
  if (looksLikeError(out)) return { ok: false, message: `Failed to set limits: ${out}` };

  const human = (r: string): string => (r === "0" ? "unlimited" : r);
  return {
    ok: true,
    message: `Limits for ${ip} set — ↓ ${human(down)} / ↑ ${human(up)}.`,
  };
}

/** Count firewall drop rules currently blocking a MAC. */
async function blockRuleCount(mac: string, ctx: ToolContext): Promise<number> {
  const out = await executeMikrotikCommand(
    `/ip firewall filter print count-only where comment=${quoted(`${BLOCK_TAG}: ${mac}`)}`,
    ctx,
  );
  return parseLeadingNumber(out.trim()) ?? 0;
}

export async function blockDevice(
  ctx: ToolContext,
  macRaw: string,
  comment?: string,
): Promise<OpResult> {
  const mac = normalizeMac(macRaw);
  if ((await blockRuleCount(mac, ctx)) > 0) {
    return { ok: true, message: `Device ${mac} is already blocked.` };
  }
  const label = `${BLOCK_TAG}: ${mac}${comment ? ` (${comment})` : ""}`;
  const rules = (await executeMikrotikCommand("/ip firewall filter print count-only", ctx)).trim();
  if (!/^\d+$/.test(rules)) return { ok: false, message: "Cannot verify firewall rule count." };
  for (const chain of ["forward", "input"]) {
    const cmd = new Cmd("/ip firewall filter add")
      .set("chain", chain)
      .set("src-mac-address", mac)
      .set("action", "drop")
      .set("comment", label)
      .opt("place-before", rules === "0" && chain === "forward" ? undefined : 0)
      .build();
    const out = await executeMikrotikCommand(cmd, ctx);
    if (looksLikeError(out))
      return { ok: false, message: `Failed to add ${chain} block rule: ${out}` };
  }
  await executeMikrotikCommand(
    `/ip dhcp-server lease set [find mac-address=${quoted(mac)}] block-access=yes`,
    ctx,
  );
  return {
    ok: true,
    message: `Device ${mac} BLOCKED (forward + input drop rules installed). Reverse with allow_device.`,
  };
}

export async function allowDevice(ctx: ToolContext, macRaw: string): Promise<OpResult> {
  const mac = normalizeMac(macRaw);
  const hadRules = (await blockRuleCount(mac, ctx)) > 0;
  if (hadRules) {
    const out = await executeMikrotikCommand(
      `/ip firewall filter remove [find comment=${quoted(`${BLOCK_TAG}: ${mac}`)}]`,
      ctx,
    );
    if (looksLikeError(out)) return { ok: false, message: `Failed to remove block rules: ${out}` };
  }
  await executeMikrotikCommand(
    `/ip dhcp-server lease set [find mac-address=${quoted(mac)}] block-access=no`,
    ctx,
  );
  return {
    ok: true,
    message: hadRules
      ? `Device ${mac} ALLOWED (block rules removed, access restored).`
      : `Device ${mac} was not blocked (cleared block-access anyway).`,
  };
}

const leaseSelector = {
  numbers: rowId.optional(),
  mac: z.string().trim().min(1).optional().describe("Device MAC address"),
};

/** One MAC can hold leases on several servers. Keep both writes on the selected row. */
async function reserveDeviceAddress(
  ctx: ToolContext,
  macRaw?: string,
  numbers?: string,
  ip?: string,
): Promise<OpResult> {
  const menu = "/ip dhcp-server lease";
  const mac = macRaw === undefined ? undefined : normalizeMac(macRaw);
  const id = await resolveSingleRowId(menu, "mac-address", mac, numbers, ctx);
  if (!id)
    return {
      ok: false,
      message:
        "Failed to select one DHCP lease. Supply a unique MAC or one stable lease ID (numbers).",
    };
  const get = new Cmd(`${menu} get`).set("number", id).set("value-name", "dynamic");
  const dynamic = (await executeMikrotikCommand(`:put [${get.build()}]`, ctx)).trim();
  const verify = new Cmd(`${menu} print count-only where`).set(".id", id).raw("and !dynamic");
  if (mac) verify.raw("and").set("mac-address", mac);
  if (dynamic === "true") {
    const pin = new Cmd(`${menu} make-static`).set("numbers", id);
    const result = await executeMikrotikCommand(pin.build(), ctx).catch(() => undefined);
    if (
      result === undefined ||
      looksLikeError(result) ||
      hasConsoleError(result) ||
      (await executeMikrotikCommand(verify.build(), ctx).catch(() => "")).trim() !== "1"
    )
      return {
        ok: false,
        message: `Failed to pin lease ${id} or verify conversion. Check it before retrying.`,
      };
  } else if (dynamic !== "false") {
    return { ok: false, message: `Failed to determine the state of lease ${id}. No changes made.` };
  }
  if (!ip) return { ok: true, message: `Device ${mac ?? id} IP is pinned (static lease ${id}).` };
  const cmd = new Cmd(`${menu} set`).set("numbers", id).set("address", ip);
  const out = await executeMikrotikCommand(cmd.build(), ctx).catch(() => undefined);
  verify.raw("and").set("address", ip);
  if (
    out === undefined ||
    looksLikeError(out) ||
    hasConsoleError(out) ||
    (await executeMikrotikCommand(verify.build(), ctx).catch(() => "")).trim() !== "1"
  )
    return {
      ok: false,
      message: `Failed to verify the reserved IP for lease ${id}. The lease is already static. Check its address before retrying.`,
    };
  return { ok: true, message: `Device ${mac ?? id} reserved IP set to ${ip}.` };
}

/** Keep the current assignment without rewriting an existing reservation. */
export function makeDeviceStatic(
  ctx: ToolContext,
  macRaw?: string,
  numbers?: string,
): Promise<OpResult> {
  return reserveDeviceAddress(ctx, macRaw, numbers);
}

/** Validate the address before a dynamic lease can be converted. */
export async function setDeviceIp(
  ctx: ToolContext,
  macRaw: string | undefined,
  ip: string,
  numbers?: string,
): Promise<OpResult> {
  if (isIP(ip) !== 4)
    return { ok: false, message: "Failed to set device IP. Supply an IPv4 address." };
  return reserveDeviceAddress(ctx, macRaw, numbers, ip);
}

export async function setDeviceLabel(
  ctx: ToolContext,
  macRaw: string,
  label: string,
): Promise<OpResult> {
  const mac = normalizeMac(macRaw);
  const count = await executeMikrotikCommand(
    `/ip dhcp-server lease print count-only where mac-address=${quoted(mac)}`,
    ctx,
  );
  if (count.trim() === "0") return { ok: false, message: `No DHCP lease found for ${mac}.` };
  const out = await executeMikrotikCommand(
    `/ip dhcp-server lease set [find mac-address=${quoted(mac)}] comment=${quoteValue(label)}`,
    ctx,
  );
  if (looksLikeError(out)) return { ok: false, message: `Failed to label device: ${out}` };
  return { ok: true, message: `Device ${mac} labelled '${label}'.` };
}

export async function removeDeviceLease(
  ctx: ToolContext,
  macRaw?: string,
  numbers?: string,
): Promise<OpResult> {
  const mac = macRaw === undefined ? undefined : normalizeMac(macRaw);
  const id = await resolveSingleRowId("/ip dhcp-server lease", "mac-address", mac, numbers, ctx);
  if (!id)
    return {
      ok: false,
      message:
        "Failed to identify exactly one DHCP lease. Supply one MAC or one stable .id. No changes made.",
    };
  const out = await executeMikrotikCommand(
    new Cmd("/ip dhcp-server lease remove").set("numbers", id).build(),
    ctx,
  );
  if (looksLikeError(out)) return { ok: false, message: `Failed to remove lease: ${out}` };
  return { ok: true, message: `DHCP lease for ${mac ?? id} removed.` };
}

/** The `structuredContent` payload the connected-devices MCP App view renders. */
export function devicesView(devices: Device[]): Record<string, unknown> {
  return {
    __mikrotikView: "connected-devices",
    devices,
    counts: {
      total: devices.length,
      blocked: devices.filter((d) => d.blocked).length,
      static: devices.filter((d) => d.static).length,
    },
    generatedAt: new Date().toISOString(),
  };
}

// ── MCP tools (thin wrappers over the operations above) ──────────────────────

const DEVICE_UI = {
  resourceUri: uiViewUri("connected-devices"),
  visibility: ["model", "app"] as ("model" | "app")[],
};

export const connectedDeviceTools: ToolModule = [
  defineTool({
    name: "list_connected_devices",
    title: "List Connected Devices",
    annotations: READ,
    ui: { ...DEVICE_UI },
    description:
      "Show every device on the network as a unified table — merges `/ip dhcp-server lease` (IP, MAC, " +
      "host-name, status), `/ip arp` (interface, reachability) and lease flags. For each device returns " +
      "its IP, MAC, hostname, interface, lease status (bound/waiting), whether its IP is STATIC (pinned), " +
      "whether it is BLOCKED, last-seen activity and comment/label. In an MCP App host this renders an " +
      "interactive table with per-device Download/Upload charts and one-click block/allow + make-static. " +
      "Use make_device_static to pin a device's IP, block_device/allow_device to deny/permit network " +
      "access, set_device_ip to change the reserved IP, set_device_label to name it, and get_device_traffic " +
      "for live ↓/↑ rate. Filter with status_filter, name_filter (host/comment), static_only or blocked_only.",
    inputSchema: {
      name_filter: z.string().optional().describe("Match host-name or comment (substring)"),
      status_filter: z.string().optional().describe('e.g. "bound", "waiting", "arp-only"'),
      static_only: z.boolean().default(false).describe("Only devices with a pinned/static IP"),
      blocked_only: z.boolean().default(false).describe("Only blocked devices"),
    },
    async handler(a, ctx) {
      ctx.info("Listing connected devices");
      let devices = await fetchDevices(ctx);
      if (a.status_filter) devices = devices.filter((d) => d.status.includes(a.status_filter));
      if (a.static_only) devices = devices.filter((d) => d.static);
      if (a.blocked_only) devices = devices.filter((d) => d.blocked);
      if (a.name_filter) {
        const q = a.name_filter.toLowerCase();
        devices = devices.filter(
          (d) => d.host.toLowerCase().includes(q) || d.comment.toLowerCase().includes(q),
        );
      }
      if (devices.length === 0) return "No connected devices found matching the criteria.";

      const lines = devices.map((d) =>
        `${d.ip.padEnd(15)} ${d.mac}  ${d.status.padEnd(8)} ${
          d.static ? "static" : "dynamic"
        }${d.blocked ? " [BLOCKED]" : ""}  ${d.host || d.comment || ""}`.trimEnd(),
      );
      return {
        text: `CONNECTED DEVICES (${devices.length}):\n\n${lines.join("\n")}`,
        structuredContent: devicesView(devices),
      };
    },
  }),

  defineTool({
    name: "get_connected_device",
    title: "Get Connected Device Detail",
    annotations: READ,
    description:
      "Full detail for one device by MAC (preferred) or IP — its DHCP lease record (`/ip dhcp-server lease " +
      "print detail`) plus its ARP entry (interface, reachability). Use list_connected_devices to find the " +
      "MAC/IP; use get_device_traffic for live throughput.",
    inputSchema: {
      mac: z.string().optional().describe("Device MAC address"),
      ip: z.string().optional().describe("Device IP address (used if mac is omitted)"),
    },
    async handler(a, ctx) {
      if (!a.mac && !a.ip) return "Provide a device mac or ip.";
      const where = a.mac
        ? `mac-address=${quoted(normalizeMac(a.mac))}`
        : `address=${quoted(a.ip)}`;
      ctx.info(`Getting device detail: ${where}`);
      const lease = await executeMikrotikCommand(
        `/ip dhcp-server lease print detail where ${where}`,
        ctx,
      );
      const arp = await executeMikrotikCommand(`/ip arp print detail where ${where}`, ctx);
      if (isEmpty(lease) && isEmpty(arp)) return "Device not found in the DHCP lease or ARP table.";
      return `DEVICE DETAIL:\n\nLEASE:\n${isEmpty(lease) ? "(no lease)" : lease}\n\nARP:\n${
        isEmpty(arp) ? "(no arp entry)" : arp
      }`;
    },
  }),

  defineTool({
    name: "get_device_traffic",
    title: "Get Device Live Traffic (Download/Upload)",
    annotations: READ,
    // App-only: the connected-devices view polls this for its ↓/↑ chart. Kept
    // out of the model's surface so a chat call can't render a stale widget.
    ui: { resourceUri: uiViewUri("connected-devices"), visibility: ["app"] },
    description:
      "Live download/upload throughput for one device, sampled for the connected-devices charts. Reads a " +
      "matching `/queue simple` entry's stats (rate + cumulative bytes) when one targets the device's IP; " +
      "otherwise reports source='none' (create_simple_queue with target=<ip> to enable tracking). Returns " +
      "rx/tx bits-per-second and cumulative bytes so the MCP App can plot the ↓/↑ chart over time.",
    inputSchema: { ip: z.string().describe("Device IP address") },
    async handler(a, ctx) {
      ctx.info(`Sampling device traffic: ${a.ip}`);
      const t = await sampleDeviceTraffic(ctx, a.ip);
      const text =
        t.source === "none"
          ? `No per-device counter for ${a.ip}. Create a simple queue (create_simple_queue target=${a.ip}) to track its traffic.`
          : `DEVICE TRAFFIC ${a.ip}: ↓ ${(t.rxBitsPerSec / 1e6).toFixed(2)} Mbps / ↑ ${(t.txBitsPerSec / 1e6).toFixed(2)} Mbps`;
      return {
        text,
        structuredContent: { __mikrotikView: "device-traffic", ...t, ts: new Date().toISOString() },
      };
    },
  }),

  defineTool({
    name: "make_device_static",
    title: "Pin a Device's IP (Make Lease Static)",
    annotations: WRITE,
    ui: { ...DEVICE_UI },
    description:
      "Pin a device's current IP so it always gets the same address (`/ip dhcp-server lease make-static`) — " +
      "converts its dynamic DHCP lease to a static reservation bound to its MAC. Use this to 'fix' a device's " +
      "IP. Supply a unique MAC or one stable lease ID (numbers) from list_dhcp_leases. Existing reservations are left unchanged.",
    inputSchema: leaseSelector,
    async handler(a, ctx) {
      const r = await makeDeviceStatic(ctx, a.mac, a.numbers);
      if (!r.ok) return r.message;
      return { text: r.message, structuredContent: devicesView(await fetchDevices(ctx)) };
    },
  }),

  defineTool({
    name: "set_device_ip",
    title: "Set a Device's Reserved IP",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Change the IP reserved for a device (`/ip dhcp-server lease set address=`). If the device's lease is " +
      "still dynamic it is made static first. Supply a unique MAC or one stable lease ID (numbers) from list_dhcp_leases. The new IP " +
      "must be within the DHCP server's network. Use make_device_static to pin the current IP without " +
      "changing it.",
    inputSchema: {
      ...leaseSelector,
      ip: z.ipv4().describe("New reserved IP address"),
    },
    async handler(a, ctx) {
      return (await setDeviceIp(ctx, a.mac, a.ip, a.numbers)).message;
    },
  }),

  defineTool({
    name: "set_device_label",
    title: "Label a Device",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Set a friendly label/comment on a device's DHCP lease (`/ip dhcp-server lease set comment=`) so it is " +
      'easy to recognise in list_connected_devices (e.g. "Ali phone", "Living-room TV"). Identify by MAC.',
    inputSchema: {
      mac: z.string().describe("Device MAC address"),
      label: z.string().describe('Friendly name, e.g. "Ali phone". Pass "" to clear.'),
    },
    async handler(a, ctx) {
      return (await setDeviceLabel(ctx, a.mac, a.label)).message;
    },
  }),

  defineTool({
    name: "set_device_limits",
    title: "Set a Device's Download/Upload Rate Limits",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Throttle (or unthrottle) a device's bandwidth by managing a `/queue simple` targeting its IP " +
      "— sets the max download and upload rate. RouterOS rate strings: e.g. `10M`, `512k`; pass `0` " +
      "for unlimited. A side you leave out keeps its current limit (a new queue starts unlimited). Updates the device's existing simple queue if there is " +
      "one, otherwise creates it (which also enables the per-device traffic counter the Connected " +
      "Devices charts read). Identify the device by IP (the queue target).",
    inputSchema: {
      ip: z.string().describe("Device IP address (the queue target)"),
      download_limit: z
        .string()
        .optional()
        .describe(
          'Max download rate, e.g. "10M". "0" = unlimited. Leave out to keep the current limit.',
        ),
      upload_limit: z
        .string()
        .optional()
        .describe(
          'Max upload rate, e.g. "2M". "0" = unlimited. Leave out to keep the current limit.',
        ),
      name: z.string().optional().describe("Optional name for a newly created queue"),
    },
    async handler(a, ctx) {
      return (
        await setDeviceLimits(ctx, a.ip, {
          download: a.download_limit,
          upload: a.upload_limit,
          name: a.name,
        })
      ).message;
    },
  }),

  defineTool({
    name: "block_device",
    title: "Block a Device (Deny Network Access)",
    annotations: WRITE,
    ui: { ...DEVICE_UI },
    description:
      "Deny a device all network access by its MAC — installs tagged `/ip firewall filter` drop rules in the " +
      "forward chain (traffic through the router) and the input chain (access to the router itself), and sets " +
      "its DHCP lease block-access=yes. Blocking by MAC survives the device changing IP. Idempotent. Reverse " +
      "with allow_device. Identify by MAC.",
    inputSchema: {
      mac: z.string().describe("Device MAC address to block"),
      comment: z.string().optional().describe("Optional reason, appended to the rule label"),
    },
    async handler(a, ctx) {
      const r = await blockDevice(ctx, a.mac, a.comment);
      if (!r.ok) return r.message;
      return { text: r.message, structuredContent: devicesView(await fetchDevices(ctx)) };
    },
  }),

  defineTool({
    name: "allow_device",
    title: "Allow a Device (Restore Network Access)",
    annotations: DESTRUCTIVE,
    ui: { ...DEVICE_UI },
    description:
      "Restore network access for a previously blocked device — removes the tagged `mcp-blocked` drop rules " +
      "for its MAC from `/ip firewall filter` and clears its DHCP lease block-access. Reverses block_device. " +
      "Identify by MAC.",
    inputSchema: { mac: z.string().describe("Device MAC address to unblock") },
    async handler(a, ctx) {
      const r = await allowDevice(ctx, a.mac);
      if (!r.ok) return r.message;
      return { text: r.message, structuredContent: devicesView(await fetchDevices(ctx)) };
    },
  }),

  defineTool({
    name: "remove_device_lease",
    title: "Remove a Device's DHCP Lease",
    annotations: DESTRUCTIVE,
    description:
      "Delete a device's DHCP lease (`/ip dhcp-server lease remove`) — forgets a static reservation or clears " +
      "a stale dynamic lease. Does NOT block the device (use block_device for that). Supply exactly one MAC or stable lease ID (numbers). " +
      "Verifies the lease exists first.",
    inputSchema: leaseSelector,
    async handler(a, ctx) {
      return (await removeDeviceLease(ctx, a.mac, a.numbers)).message;
    },
  }),
];
