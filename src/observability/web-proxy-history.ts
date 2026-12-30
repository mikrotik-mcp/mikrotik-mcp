import { logger } from "../logger";
import { chmodSync } from "node:fs";
import type { Database } from "bun:sqlite";
import { createContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { parseAccountingUptimeSeconds } from "../core/openvpn-analytics";
import { parseSize, parseKeyValues } from "../core/routeros-parse";
import { getConfig } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { getSafeModeManager } from "../ssh/safe-mode";

const INTERVAL = 15_000;
const MAX_GAP = INTERVAL * 3;
const WEEK = 7 * 86400000;
export const PROXY_RANGES = { "15m": 900000, "1h": 3600000, "24h": 86400000, "7d": WEEK };
export type ProxyRange = keyof typeof PROXY_RANGES;

export interface ProxyReading {
  upload?: Record<string, number>;
  routerUptime?: number;
  ts: number;
  received: number;
  sent: number;
  requests: number;
  uptime: number;
  clients: number | null;
  servers: number | null;
}

export function proxyReading(output: string, ts: number): ProxyReading | null {
  const kv = parseKeyValues(output);
  const integer = (name: string) => (/^\d+$/.test(kv[name] ?? "") ? Number(kv[name]) : null);
  const received = parseSize(kv["received-from-servers"]);
  const sent = parseSize(kv["sent-to-clients"]);
  const requests = integer("requests");
  const uptime = parseAccountingUptimeSeconds(kv.uptime);
  if (received == null || sent == null || requests == null || uptime == null) return null;
  return {
    ts,
    received,
    sent,
    requests,
    uptime,
    clients: integer("client-connections"),
    servers: integer("server-connections"),
  };
}

// Distribute measured counter deltas over the part of each chart bucket they cover.
// Never bridge a counter reset, proxy restart, or a long sampling outage.
export function proxyReport(rows: ProxyReading[], from: number, to: number) {
  const width = (to - from) / 60;
  const buckets = Array.from({ length: 60 }, (_, i) => ({
    ts: from + (i + 0.5) * width,
    received: 0,
    sent: 0,
    ms: 0,
  }));
  let received = 0,
    sent = 0,
    requests = 0,
    coveredMs = 0;
  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1]!,
      next = rows[i]!,
      elapsed = next.ts - prev.ts;
    if (
      elapsed <= 0 ||
      elapsed > MAX_GAP ||
      next.uptime < prev.uptime ||
      next.received < prev.received ||
      next.sent < prev.sent ||
      next.requests < prev.requests
    )
      continue;
    const start = Math.max(from, prev.ts),
      end = Math.min(to, next.ts);
    if (end <= start) continue;
    const rx = next.received - prev.received,
      tx = next.sent - prev.sent;
    const fraction = (end - start) / elapsed;
    received += rx * fraction;
    sent += tx * fraction;
    requests += (next.requests - prev.requests) * fraction;
    coveredMs += end - start;
    for (
      let j = Math.floor((start - from) / width);
      j < Math.ceil((end - from) / width) && j < buckets.length;
      j++
    ) {
      const bucket = buckets[j]!;
      const ms = Math.min(end, from + (j + 1) * width) - Math.max(start, from + j * width);
      bucket.ms += ms;
      bucket.received += (rx * ms) / elapsed;
      bucket.sent += (tx * ms) / elapsed;
    }
  }
  return {
    from,
    to,
    coveredMs,
    received: Math.round(received),
    sent: Math.round(sent),
    requests: Math.round(requests),
    points: buckets.map((b) => ({
      ts: b.ts,
      rx: b.ms ? (8000 * b.received) / b.ms : null,
      tx: b.ms ? (8000 * b.sent) / b.ms : null,
    })),
  };
}

// The monitor's received and sent counters are both on the download path.
const UPLOAD_COMMAND =
  ':put [/ip proxy get src-address]; :foreach rule in=[/ip firewall mangle find where chain=output and action=mark-routing and comment~"[Pp]roxy"] do={:put ($rule . " " . [/ip firewall mangle get $rule src-address] . " " . [/ip firewall mangle get $rule bytes] . " " . [/ip firewall mangle get $rule protocol] . " " . [/ip firewall mangle get $rule passthrough] . " " . [/ip firewall mangle get $rule disabled] . " " . [/ip firewall mangle get $rule invalid])}; :put [/system resource get uptime]';

export function canReadProxyUpload(device: string) {
  try {
    for (const name of [
      "get_web_proxy",
      "get_firewall_rule_counters",
      "list_mangle_rules",
      "get_system_resources",
    ])
      assertDeviceAccess([device], name, "READ");
    return true;
  } catch {
    return false;
  }
}

export function proxyUpload(output: string) {
  const [source, ...rows] = output.trim().split(/\r?\n/);
  if (!source || !/^\d+\.\d+\.\d+\.\d+$/.test(source) || source === "0.0.0.0") return;
  const counters: Record<string, number> = {};
  for (const row of rows) {
    const m = /^(\*[\da-f]+) (\S+) (\d+) tcp false false false$/i.exec(row.trim());
    if (m && m[2]?.replace(/\/32$/, "") === source && Number.isSafeInteger(Number(m[3])))
      counters[`${source}/${m[1]}`] = Number(m[3]);
  }
  return Object.keys(counters).length ? counters : undefined;
}

type Meter = Pick<ProxyReading, "ts" | "sent" | "uptime" | "upload" | "routerUptime">;
type Baseline = Meter & { counters: string | null };
type Usage = { period: string; upload: number | null; download: number; partial: number };

function localDay(ts: number) {
  const d = new Date(ts);
  return new Date(ts - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function deltas(prev: Baseline, r: Meter) {
  const elapsed = r.ts - prev.ts;
  // Concurrent samplers can deliver a slightly older uptime after a newer one.
  const reboot =
    r.uptime * 1000 < elapsed - 5000 ||
    (r.uptime < prev.uptime && r.uptime * 1000 <= elapsed + 5000);
  if (!reboot && r.uptime < prev.uptime && r.sent < prev.sent) return [];
  let partial = reboot || elapsed > MAX_GAP || r.sent < prev.sent;
  const download = reboot || r.sent < prev.sent ? r.sent : r.sent - prev.sent;
  let upload: number | null = null;
  if (r.upload && prev.counters) {
    // Restarting the proxy alone leaves firewall counters running.
    const routerRestarted =
      reboot && r.routerUptime !== undefined && r.routerUptime * 1000 <= elapsed + 5000;
    const old: Record<string, number> = JSON.parse(prev.counters);
    if (Object.keys(old).length !== Object.keys(r.upload).length) partial = true;
    for (const [key, value] of Object.entries(r.upload)) {
      const before = routerRestarted ? 0 : old[key];
      if (before == null) {
        partial = true;
        continue;
      }
      if (value < before) partial = true;
      upload = (upload ?? 0) + (value < before ? value : value - before);
    }
  }
  const period = localDay(r.ts);
  const next = { period, upload, download, partial: Number(partial || upload === null) };
  if (partial || localDay(prev.ts) === period) return [next];
  const fraction = (new Date(r.ts).setHours(0, 0, 0, 0) - prev.ts) / elapsed;
  const first = {
    ...next,
    period: localDay(prev.ts),
    download: Math.round(download * fraction),
    upload: upload === null ? null : Math.round(upload * fraction),
  };
  next.download -= first.download;
  if (next.upload !== null) next.upload -= first.upload ?? 0;
  return [first, next];
}

export class ProxyHistory {
  constructor(private db: Database) {
    db.run("PRAGMA journal_mode=WAL");
    db.run("PRAGMA busy_timeout=5000");
    db.run(
      "CREATE TABLE IF NOT EXISTS proxy_samples(device TEXT NOT NULL, ts INTEGER NOT NULL, received INTEGER, sent INTEGER, requests INTEGER, uptime INTEGER, clients INTEGER, servers INTEGER, PRIMARY KEY(device,ts)) WITHOUT ROWID",
    );
    db.transaction(() => {
      db.run(
        "CREATE TABLE IF NOT EXISTS proxy_daily(device TEXT NOT NULL,day TEXT NOT NULL,upload INTEGER,download INTEGER NOT NULL,partial INTEGER NOT NULL,PRIMARY KEY(device,day)) WITHOUT ROWID",
      );
      db.run(
        "CREATE TABLE IF NOT EXISTS proxy_checkpoint(device TEXT PRIMARY KEY,ts INTEGER NOT NULL,sent INTEGER NOT NULL,uptime INTEGER NOT NULL,counters TEXT) WITHOUT ROWID",
      );
      // Import retained monitor readings once. Never assign a lifetime counter to a day.
      const legacy = db.query<Meter & { device: string }, []>(
        "SELECT device,ts,sent,uptime FROM proxy_samples WHERE device NOT IN (SELECT device FROM proxy_checkpoint) ORDER BY device,ts",
      );
      let last: (Meter & { device: string }) | undefined;
      const days = new Map<string, Usage>();
      const flush = () => {
        if (!last) return;
        for (const row of days.values()) this.addDay(last.device, row);
        this.checkpoint(last.device, last);
        days.clear();
      };
      for (const row of legacy.iterate()) {
        if (last?.device !== row.device) flush();
        else {
          const entries = deltas({ ...last, counters: null }, row);
          if (!entries.length) continue;
          for (const entry of entries) {
            const day = days.get(entry.period);
            if (day) day.download += entry.download;
            else days.set(entry.period, entry);
          }
        }
        last = row;
      }
      flush();
    }).immediate();
  }

  private addDay(device: string, row: Usage) {
    this.db
      .query(`INSERT INTO proxy_daily VALUES(?,?,?,?,?)
      ON CONFLICT(device,day) DO UPDATE SET
      upload=CASE WHEN excluded.upload IS NULL THEN upload ELSE coalesce(upload,0)+excluded.upload END,
      download=download+excluded.download, partial=max(partial,excluded.partial)`)
      .run(device, row.period, row.upload, row.download, row.partial);
  }
  private checkpoint(device: string, r: Meter) {
    this.db
      .query("INSERT OR REPLACE INTO proxy_checkpoint VALUES(?,?,?,?,?)")
      .run(device, r.ts, r.sent, r.uptime, r.upload ? JSON.stringify(r.upload) : null);
  }

  usage(device: string, interval: "daily" | "monthly", showUpload: boolean) {
    const rows = this.db
      .query<
        Usage,
        [number, number, string]
      >(`SELECT substr(day,1,?) AS period,CASE WHEN ? THEN sum(upload) END AS upload,
      sum(download) AS download,max(partial) AS partial FROM proxy_daily WHERE device=? GROUP BY period ORDER BY period DESC`)
      .all(interval === "daily" ? 10 : 7, Number(showUpload), device);
    return { rows, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  }

  record(device: string, r: ProxyReading) {
    this.db
      .transaction(() => {
        const previous = this.db
          .query<Baseline, [string]>(
            "SELECT ts,sent,uptime,counters FROM proxy_checkpoint WHERE device=?",
          )
          .get(device);
        if (previous && previous.ts < r.ts) {
          const entries = deltas(previous, r);
          if (!entries.length) return;
          for (const entry of entries) this.addDay(device, entry);
        }
        if (!previous || previous.ts < r.ts) this.checkpoint(device, r);
        this.db.run("INSERT OR IGNORE INTO proxy_samples VALUES(?,?,?,?,?,?,?,?)", [
          device,
          r.ts,
          r.received,
          r.sent,
          r.requests,
          r.uptime,
          r.clients,
          r.servers,
        ]);
      })
      .immediate();
  }
  report(device: string, range: ProxyRange, now = Date.now()) {
    const from = now - PROXY_RANGES[range];
    const rows = this.db
      .query<ProxyReading, [string, number, number]>(
        "SELECT ts,received,sent,requests,uptime,clients,servers FROM proxy_samples WHERE device=? AND ts BETWEEN ? AND ? ORDER BY ts",
      )
      .all(device, from - MAX_GAP, now);
    return { ...proxyReport(rows, from, now), latest: rows.at(-1) ?? null };
  }
  prune() {
    this.db.run("DELETE FROM proxy_samples WHERE ts < ?", [Date.now() - WEEK - MAX_GAP]);
  }
  close() {
    this.db.close();
  }
}

export async function openProxyHistory(path: string) {
  const { Database } = await import("bun:sqlite");
  const db = new Database(path, { create: true });
  try {
    if (path !== ":memory:") chmodSync(path, 0o600);
    return new ProxyHistory(db);
  } catch (e) {
    db.close();
    throw e;
  }
}

export function startProxySampler(history: ProxyHistory) {
  let stopped = false;
  let lastPrune = 0;
  const retry = new Map<string, number>();
  const inFlight = new Set<string>();

  async function sample(device: string) {
    inFlight.add(device);
    try {
      assertDeviceAccess([device], "monitor_web_proxy", "READ");
      const ctx = createContext(undefined, device);
      ctx.risk = "READ";
      const raw = await executeMikrotikCommand("/ip proxy monitor once", ctx);
      if (stopped) return;
      const reading = proxyReading(raw, Date.now());
      if (reading) {
        try {
          if (canReadProxyUpload(device)) {
            const output = await executeMikrotikCommand(UPLOAD_COMMAND, ctx);
            reading.upload = proxyUpload(output);
            reading.routerUptime =
              parseAccountingUptimeSeconds(output.trim().split(/\r?\n/).at(-1)) ?? undefined;
          }
        } catch {
          // A missing firewall permission or counter must not interrupt download history.
        }
        if (stopped) return;
        history.record(device, reading);
        retry.delete(device);
      } else retry.set(device, Date.now() + 60000);
    } catch {
      retry.set(device, Date.now() + 60000);
    } finally {
      inFlight.delete(device);
    }
  }

  function tick() {
    const now = Date.now();
    for (const [device, config] of Object.entries(getConfig().devices)) {
      if (
        !config.disabled &&
        !inFlight.has(device) &&
        (retry.get(device) ?? 0) <= now &&
        !getSafeModeManager(device).isActive
      ) {
        void sample(device);
      }
    }
    if (now - lastPrune > 3600000) {
      lastPrune = now;
      try {
        history.prune();
      } catch (error) {
        logger.warn(`Could not prune web proxy history: ${String(error)}`);
      }
    }
  }
  tick();
  const timer = setInterval(tick, INTERVAL);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
