/**
 * Usage sampler — the background job that fills {@link UsageStore}.
 *
 * On an interval (default 1 min) it walks every SSH-reachable configured device
 * and, per device:
 *   • snapshots existing Kid Control counters, with exact-host simple queues
 *     as a fallback, into `usage_samples`, and
 *   • ingests `/user-manager session` accounting records (de-duped by accounting
 *     id) into `vpn_sessions` — so the 3-month usage graphs and the forever
 *     connection heatmap keep accumulating even when nobody's watching.
 *
 * MAC-Telnet devices are skipped: a Layer-2 login is slow and serialises with
 * real tool calls, so we never sample them on a timer. Failures are swallowed
 * per device (offline routers must not stop the others).
 *
 * This module is only ever imported by the dashboard server, never by the tool/
 * registry/test graph, so it may freely pull in the device I/O layer.
 */
import { executeMikrotikCommand } from "../core/connector";
import { isIPv4 } from "node:net";
import { createContext } from "../core/context";
import { commandUnsupported, isEmpty, looksLikeError } from "../core/routeros";
import {
  parseLeadingNumber,
  parseRecords,
  parseRouterosDate,
  parseSize,
} from "../core/routeros-parse";
import { getConfig, onConfigChanged } from "../core/runtime";
import { logger } from "../logger";
import { KID_CONTROL_COUNTERS_COMMAND, parseKidControlOutput } from "../tools/connected-devices";
import type { ClientCounter, UsageStore, VpnSession } from "./usage-store";

const SERVER_TAG = "mikrotik-mcp";
/** Keep ~3 months of client snapshots; sessions are kept forever by the store. */
export const USAGE_RETENTION_MS = 93 * 24 * 60 * 60 * 1000;

/** Default sampling cadence and the bounds the Settings tab is clamped to. */
export const DEFAULT_USAGE_INTERVAL_MS = 60_000; // 1 minute
export const MIN_USAGE_INTERVAL_MS = 30_000; // never hammer the router faster than 30s
export const MAX_USAGE_INTERVAL_MS = 6 * 60 * 60_000; // 6 hours

let timer: ReturnType<typeof setInterval> | null = null;
let inFlight = false;
let currentStore: UsageStore | null = null;
let currentIntervalMs = DEFAULT_USAGE_INTERVAL_MS;

/** Clamp a requested interval into the supported range. */
function clampInterval(ms: number): number {
  if (!Number.isFinite(ms)) return DEFAULT_USAGE_INTERVAL_MS;
  return Math.max(MIN_USAGE_INTERVAL_MS, Math.min(MAX_USAGE_INTERVAL_MS, Math.round(ms)));
}

/** Bytes from a RouterOS size/number field (`"12345"` or `"1.2MiB"`). */
function bytesOf(v: string | undefined): number {
  return parseSize(v) ?? parseLeadingNumber(v) ?? 0;
}

/** Only a single host queue can be attributed to one client. */
function ipOf(target: string): string {
  const [ip, mask, extra] = target.trim().split("/");
  return isIPv4(ip ?? "") && (!mask || mask === "32") && !extra ? ip : "";
}

/** Read existing counters; never enable monitoring or create queues while sampling. */
async function sampleClients(store: UsageStore, device: string, ts: number): Promise<void> {
  const ctx = createContext(undefined, device);
  const samples = new Map<string, ClientCounter>();
  const kid = await executeMikrotikCommand(KID_CONTROL_COUNTERS_COMMAND, ctx);
  if (!looksLikeError(kid) && !commandUnsupported(kid)) {
    for (const [ip, counter] of Object.entries(parseKidControlOutput(kid))) {
      // The Clients table uses IPv4. Do not persist IPv6 aliases as extra clients.
      if (isIPv4(ip))
        samples.set(ip, {
          ip,
          rx: counter.rxBytes,
          tx: counter.txBytes,
          source: "kid-control",
        });
    }
  }
  const out = await executeMikrotikCommand("/queue simple print stats detail", ctx);
  const queues =
    isEmpty(out) || looksLikeError(out) || commandUnsupported(out) ? [] : parseRecords(out).rows;
  for (const row of queues) {
    const ip = ipOf(row.target ?? "");
    if (!ip || samples.has(ip) || !row.bytes) continue;
    // `bytes` is RouterOS's `upload/download` (tx/rx).
    const [tx, rx] = (row.bytes ?? "0/0").split("/");
    samples.set(ip, { ip, rx: bytesOf(rx), tx: bytesOf(tx), source: "queue" });
  }
  store.recordClientSamples(device, ts, [...samples.values()]);
}

/**
 * Devices known to lack the `user-manager` package. Once `/user-manager …` comes
 * back as an unsupported command, we stop probing that device so the background
 * sampler doesn't re-issue a failing command every interval — which RouterOS logs
 * as `bad command name user-manager` on the device each time. Re-probed on
 * restart (rare: installing User Manager is a deliberate, infrequent act).
 */
const noUserManager = new Set<string>();

/**
 * Incremental session cursor per device. A full `/user-manager session print`
 * scans every accounting row the router has ever kept (tens of thousands on a
 * busy User Manager): ~15 MB and ~50 s per pass, which loads the router CPU and
 * starves the shared SSH connection that portal sign-in also uses. After one
 * full read we only fetch rows that can still change: sessions that were active
 * on the last pass, plus a small window of IDs after the highest one seen
 * (RouterOS allocates new row IDs in increasing order).
 */
interface SessionCursor {
  highest: number;
  active: Set<number>;
  syncedAt: number;
}
const sessionCursors = new Map<string, SessionCursor>();
/** New rows probed past the highest known ID on each incremental pass. */
export const SESSION_PROBE_WINDOW = 64;
/** Cap chained probe rounds per pass so a burst cannot monopolise SSH. */
export const SESSION_MAX_PROBE_ROUNDS = 8;
/** Redo the full read periodically as a safety net for ID reuse or gaps. */
export const SESSION_FULL_RESYNC_MS = 6 * 60 * 60_000;

const rowId = (value: unknown): number | null =>
  typeof value === "string" && /^\*[0-9a-f]+$/i.test(value)
    ? Number.parseInt(value.slice(1), 16)
    : null;
const toId = (n: number) => `*${n.toString(16).toUpperCase()}`;

/** Field values from either the text `print detail` parser or `as-value` JSON. */
type SessionRow = Record<string, unknown>;
const text = (value: unknown): string | undefined =>
  value === undefined || value === null ? undefined : String(value);
const isEmptyObject = (value: unknown): boolean =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.keys(value).length === 0;

function toVpnSession(row: SessionRow): VpnSession | null {
  const user = text(row.user) ?? "";
  const started = parseRouterosDate(text(row.started ?? row["start-time"]));
  if (!user || started == null) return null;
  // A stable identity for de-dup: prefer the RADIUS accounting id, else a
  // composite of the fields that uniquely pin one connection.
  const sessionId =
    text(row["acct-session-id"]) ||
    `${user}|${started}|${text(row["calling-station-id"] ?? row["nas-port-id"]) ?? ""}`;
  return {
    sessionId,
    user,
    service: text(row.service),
    nas: text(row["nas-ip-address"] ?? row["nas-port-id"]),
    started,
    rx: bytesOf(text(row.download)),
    tx: bytesOf(text(row.upload)),
  };
}

/** One scan that returns the highest row ID and the active row IDs. */
const SESSION_CURSOR_COMMAND =
  ':local ids [/user-manager session find]; :local last ""; :if ([:len $ids] > 0) do={ :set last [:pick $ids ([:len $ids] - 1)] }; :put [:serialize to=json value={"last"=$last; "active"=[/user-manager session find where active=yes]} options=json.no-string-conversion]';

function parseCursor(raw: string): { highest: number; active: Set<number> } {
  const parsed: unknown = JSON.parse(raw.trim());
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error("Invalid session cursor.");
  const { last, active } = parsed as { last?: unknown; active?: unknown };
  // RouterOS `:serialize to=json` can emit `{}` for an empty array on some 7.x builds.
  const list = Array.isArray(active)
    ? active
    : active === undefined || active === null || active === "" || isEmptyObject(active)
      ? []
      : [active];
  const ids = new Set<number>();
  let maxActive = 0;
  for (const id of list) {
    const n = rowId(id);
    if (n === null) throw new Error("Invalid active session ID.");
    ids.add(n);
    if (n > maxActive) maxActive = n;
  }
  const lastId = last === "" || last === undefined || last === null ? 0 : (rowId(last) ?? -1);
  if (lastId < 0) throw new Error("Invalid highest session ID.");
  return { highest: Math.max(lastId, maxActive), active: ids };
}

/** Full read: the cursor first, so rows created during the dump are probed next pass. */
async function fullSessionSync(ctx: ReturnType<typeof createContext>) {
  const rawCursor = await executeMikrotikCommand(SESSION_CURSOR_COMMAND, ctx);
  if (commandUnsupported(rawCursor)) return null;
  // Nothing readable (empty reply or a device error): ingest nothing, keep no cursor.
  if (isEmpty(rawCursor) || looksLikeError(rawCursor)) return { cursor: null, rows: [] };
  const cursor = parseCursor(rawCursor);
  const out = await executeMikrotikCommand("/user-manager session print detail", ctx);
  if (commandUnsupported(out)) return null;
  if (isEmpty(out) || looksLikeError(out)) return { cursor, rows: [] as SessionRow[] };
  return { cursor, rows: parseRecords(out).rows as SessionRow[] };
}

/** Read a specific set of session IDs via RouterOS `get`, skipping missing IDs. */
async function fetchSessionIds(
  wanted: Set<number>,
  ctx: ReturnType<typeof createContext>,
): Promise<SessionRow[]> {
  // `print from=` returns nothing at all when any listed ID is missing, and the
  // probe window is mostly IDs that do not exist yet. Read each ID with `get`
  // and skip the missing ones. IDs are generated here, never user input.
  const ids = [...wanted].map(toId).join(",");
  const raw = await executeMikrotikCommand(
    `:local out [:toarray ""]; :foreach id in=[:toarray "${ids}"] do={ :do { :local r [/user-manager session get $id]; :set ($r->".id") $id; :set out ($out, {$r}) } on-error={} }; :put [:serialize to=json value=$out options=json.no-string-conversion]`,
    ctx,
  );
  if (commandUnsupported(raw)) throw new Error("User Manager command unsupported.");
  if (looksLikeError(raw)) throw new Error("Router rejected the incremental session read.");
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const parsed: unknown = JSON.parse(trimmed);
  if (isEmptyObject(parsed)) return [];
  const list = Array.isArray(parsed) ? parsed : [parsed];
  const rows: SessionRow[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object" || Array.isArray(item))
      throw new Error("Unexpected session row in incremental read.");
    rows.push(item as SessionRow);
  }
  return rows;
}

/** Incremental read of rows that can still change. Returns the next cursor. */
async function incrementalSessionSync(
  cursor: SessionCursor,
  ctx: ReturnType<typeof createContext>,
): Promise<{ next: Omit<SessionCursor, "syncedAt">; rows: SessionRow[] }> {
  const allRows: SessionRow[] = [];
  const active = new Set<number>();
  let highest = cursor.highest;
  let probeStart = cursor.highest + 1;

  for (let round = 0; round < SESSION_MAX_PROBE_ROUNDS; round++) {
    const wanted = new Set<number>(round === 0 ? cursor.active : []);
    const probeEnd = probeStart + SESSION_PROBE_WINDOW - 1;
    for (let n = probeStart; n <= probeEnd; n++) wanted.add(n);

    const rows = await fetchSessionIds(wanted, ctx);
    let roundHighest = highest;
    for (const row of rows) {
      const n = rowId(row[".id"]);
      if (n === null || !wanted.has(n))
        throw new Error("Unexpected session row in incremental read.");
      if (n > roundHighest) roundHighest = n;
      if (row.active === true || row.active === "true" || row.active === "yes") active.add(n);
      allRows.push(row);
    }
    highest = roundHighest;
    // If the tail of the probe window existed, more sessions may have arrived
    // since the last pass — keep advancing up to SESSION_MAX_PROBE_ROUNDS.
    if (roundHighest < probeEnd) break;
    probeStart = probeEnd + 1;
  }

  return { next: { highest, active }, rows: allRows };
}

/** Ingest User Manager accounting sessions for one device (deduped by acct id). */
async function ingestSessions(store: UsageStore, device: string): Promise<void> {
  if (noUserManager.has(device)) return; // no user-manager package here — don't spam its log
  const ctx = createContext(undefined, device);
  const now = Date.now();
  const cursor = sessionCursors.get(device);
  let rows: SessionRow[];
  if (cursor && now - cursor.syncedAt < SESSION_FULL_RESYNC_MS) {
    try {
      const result = await incrementalSessionSync(cursor, ctx);
      sessionCursors.set(device, { ...result.next, syncedAt: cursor.syncedAt });
      rows = result.rows;
    } catch (error) {
      // Lose the cursor so the next pass re-establishes it with a full read.
      sessionCursors.delete(device);
      throw error;
    }
  } else {
    const full = await fullSessionSync(ctx);
    // Package not installed → remember and never probe this device again this run.
    if (!full) {
      noUserManager.add(device);
      sessionCursors.delete(device);
      return;
    }
    if (full.cursor) sessionCursors.set(device, { ...full.cursor, syncedAt: now });
    else sessionCursors.delete(device);
    rows = full.rows;
  }
  const sessions: VpnSession[] = [];
  for (const row of rows) {
    const session = toVpnSession(row);
    if (session) sessions.push(session);
  }
  store.upsertSessions(device, sessions);
}

/** One sampling pass across every SSH device (reentrancy-guarded). */
export async function sampleUsageOnce(store: UsageStore): Promise<void> {
  if (inFlight) return;
  inFlight = true;
  const ts = Date.now();
  let phase = "sampling pass";
  try {
    const cfg = getConfig();
    await Promise.all(
      Object.entries(cfg.devices).map(async ([name, dc]) => {
        if (dc.disabled || dc.mac) return; // skip disabled and slow MAC-Telnet devices on the timer
        try {
          await sampleClients(store, name, ts);
          await ingestSessions(store, name);
        } catch (e) {
          logger.warn(`[${SERVER_TAG}] usage sample failed for '${name}': ${String(e)}`);
        }
      }),
    );
    phase = "retention cleanup";
    store.pruneSamples(ts - USAGE_RETENTION_MS);
  } catch (e) {
    // Timer callers intentionally do not await this pass. Keep storage failures
    // observable without turning a background task into an unhandled rejection.
    logger.warn(`[${SERVER_TAG}] usage ${phase} failed; next pass will retry: ${String(e)}`);
  } finally {
    inFlight = false;
  }
}

/** Start periodic sampling (one immediate pass, then every `intervalMs`). */
export function startUsageSampler(store: UsageStore, intervalMs = DEFAULT_USAGE_INTERVAL_MS): void {
  currentStore = store;
  currentIntervalMs = clampInterval(intervalMs);
  void sampleUsageOnce(store);
  timer = setInterval(() => void sampleUsageOnce(store), currentIntervalMs);
}

/** The active sampling interval in milliseconds. */
export function getUsageSamplerInterval(): number {
  return currentIntervalMs;
}

/**
 * Change the sampling cadence at runtime (restarting the timer with the new,
 * clamped interval). Returns the interval actually applied.
 */
export function setUsageSamplerInterval(intervalMs: number): number {
  currentIntervalMs = clampInterval(intervalMs);
  if (timer) clearInterval(timer);
  if (currentStore) {
    const store = currentStore;
    timer = setInterval(() => void sampleUsageOnce(store), currentIntervalMs);
  }
  return currentIntervalMs;
}

/** Stop periodic sampling. */
export function stopUsageSampler(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  currentStore = null;
}

const knownDisabled = new Map<string, boolean>();
onConfigChanged(() => {
  const devices = getConfig()?.devices ?? {};
  for (const name of Array.from(knownDisabled.keys())) {
    if (!(name in devices)) {
      knownDisabled.delete(name);
      noUserManager.delete(name);
      sessionCursors.delete(name);
    }
  }
  let reenabled = false;
  for (const [name, dc] of Object.entries(devices)) {
    const wasDisabled = knownDisabled.get(name);
    const isDisabled = !!dc.disabled;
    knownDisabled.set(name, isDisabled);
    if (!isDisabled && wasDisabled === true) {
      noUserManager.delete(name);
      sessionCursors.delete(name);
      if (!dc.mac) reenabled = true;
    }
  }
  if (reenabled && timer && currentStore) {
    void sampleUsageOnce(currentStore);
  }
});
