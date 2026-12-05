import { chmodSync } from "node:fs";
import type { Database } from "bun:sqlite";
import { ProxySessionStore } from "./proxy-session-store";

export type ProxyProtocol = "socks5" | "mtproxy" | "whatsapp";
// Channel counters and named accounts are independent sources. This preserves existing
// channel history and usernames such as "chat" or "media" without double-counting.
type StoredProtocol = ProxyProtocol | "whatsapp-accounts";
export const sharedWhatsAppAccount = "\u0001";
export type WhatsAppChannel = "chat" | "media";
type ChannelSignal = { activeConnections: number; backendUp: boolean | null };
export type WhatsAppLive = { sampledAt: number } & Record<WhatsAppChannel, ChannelSignal>;
export const proxyUsageInterval = 30_000;
const hour = 3_600_000;
export interface AccountCounters {
  username: string;
  uploadBytes: number;
  downloadBytes: number;
  connections: number;
  activeConnections: number;
}
export interface UsageReading {
  /** Opaque durable store ID, or identity of the configured Telemt endpoint. */
  epoch: string;
  /** Estimated Telemt process start. SOCKS counters persist across process restarts. */
  startedAt?: number;
  sampledAt?: number;
  historyMaxAgeMs?: number;
  disconnectSupported?: boolean;
  users: AccountCounters[];
  /** HAProxy counters reset with each process generation. */
  generation?: string;
  portalLeaseSeconds?: number | null;
  live?: WhatsAppLive;
}
export interface ProxyMetrics {
  bytes: number;
  uploadBytes: number | null;
  downloadBytes: number | null;
  connections: number | null;
  peakActive: number;
}
export interface ProxyUsageHistory {
  configured: boolean;
  firstSampleAt: number | null;
  lastSampleAt: number | null;
  lastAttemptAt: number | null;
  status: "waiting" | "collecting" | "unavailable" | "unconfigured";
  intervalMs: number;
  from: number;
  to: number;
  bucketMs: number;
  totals: ProxyMetrics;
  shared?: ProxyMetrics;
  knownUsers?: string[];
  series: ({ ts: number } & ProxyMetrics)[];
  users: ({ username: string; lastActivityAt: number | null } & ProxyMetrics)[];
}
export interface WhatsAppUsageHistory extends Omit<ProxyUsageHistory, "users"> {
  channels: ({ channel: WhatsAppChannel; lastActivityAt: number | null } & ProxyMetrics)[];
  live: WhatsAppLive | null;
}
interface WhatsAppSignalRow {
  generation: string;
  sampledAt: number;
  chatActive: number;
  mediaActive: number;
  chatUp: number | null;
  mediaUp: number | null;
}
interface Source {
  firstSample: number | null;
  lastSample: number | null;
  lastAttempt: number;
  epoch: string | null;
  startedAt: number | null;
}
const delta = (value: number, prev: number) => (value >= prev ? value - prev : value);
const empty = (): ProxyMetrics => ({
  bytes: 0,
  uploadBytes: 0,
  downloadBytes: 0,
  connections: 0,
  peakActive: 0,
});
const metricsSql = `SUM(up)+SUM(down) AS bytes, SUM(up) AS uploadBytes, SUM(down) AS downloadBytes,
                     SUM(connections) AS connections, MAX(peak) AS peakActive`;

export class ProxyUsageStore {
  readonly sessions: ProxySessionStore;
  constructor(
    private readonly db: Database,
    maxEvents = 100_000,
  ) {
    db.run("PRAGMA busy_timeout=1000");
    db.run("PRAGMA journal_mode=WAL");
    this.sessions = new ProxySessionStore(db, maxEvents);
    db.exec(`
      CREATE TABLE IF NOT EXISTS whatsapp_signal(
        device TEXT PRIMARY KEY, generation TEXT NOT NULL, sampledAt INTEGER NOT NULL,
        chatActive INTEGER NOT NULL, mediaActive INTEGER NOT NULL, chatUp INTEGER, mediaUp INTEGER);
      CREATE TABLE IF NOT EXISTS whatsapp_account_generation(device TEXT PRIMARY KEY, generation TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS proxy_sample_cadence(
        device TEXT, protocol TEXT, maxAgeMs INTEGER NOT NULL, PRIMARY KEY(device,protocol));
      CREATE TABLE IF NOT EXISTS proxy_presence(
        device TEXT, protocol TEXT, username TEXT, active INTEGER NOT NULL,
        PRIMARY KEY(device,protocol,username));
      CREATE TABLE IF NOT EXISTS proxy_presence_source(
        device TEXT, protocol TEXT, sampledAt INTEGER NOT NULL, disconnectSupported INTEGER NOT NULL,
        PRIMARY KEY(device,protocol));
      CREATE TABLE IF NOT EXISTS proxy_source(
        device TEXT, protocol TEXT, firstSample INTEGER, lastSample INTEGER, lastAttempt INTEGER NOT NULL,
        epoch TEXT, startedAt INTEGER, PRIMARY KEY(device,protocol));
      CREATE TABLE IF NOT EXISTS proxy_poll(device TEXT,protocol TEXT,claim INTEGER,next INTEGER,
        PRIMARY KEY(device,protocol));
      CREATE TABLE IF NOT EXISTS proxy_baseline(
        device TEXT, protocol TEXT, username TEXT, up INTEGER, down INTEGER, connections INTEGER,
        PRIMARY KEY(device,protocol,username));
      CREATE TABLE IF NOT EXISTS proxy_hour(
        device TEXT, protocol TEXT, bucket INTEGER, username TEXT, up INTEGER, down INTEGER,
        connections INTEGER, peak INTEGER, activity INTEGER, PRIMARY KEY(device,protocol,bucket,username));
      CREATE INDEX IF NOT EXISTS proxy_hour_account ON proxy_hour(device,protocol,username,bucket);
      CREATE TABLE IF NOT EXISTS whatsapp_live_baseline(
        device TEXT, username TEXT, sampledAt INTEGER NOT NULL, epoch TEXT NOT NULL, generation TEXT NOT NULL,
        up INTEGER NOT NULL, down INTEGER NOT NULL, connections INTEGER NOT NULL, PRIMARY KEY(device,username));
      -- Every collector replaces the presence timestamp before writing this sample's counters.
      -- Save one prior reading per open named account, including samples written by older versions.
      CREATE TRIGGER IF NOT EXISTS whatsapp_capture_live_baseline BEFORE INSERT ON proxy_presence_source
      WHEN NEW.protocol='whatsapp-accounts' BEGIN
        DELETE FROM whatsapp_live_baseline WHERE device=NEW.device;
        INSERT INTO whatsapp_live_baseline(device,username,sampledAt,epoch,generation,up,down,connections)
          SELECT p.device,p.username,NEW.sampledAt,s.epoch,g.generation,b.up,b.down,b.connections
          FROM proxy_presence_source previous
          JOIN proxy_source s USING(device,protocol)
          JOIN whatsapp_account_generation g USING(device)
          JOIN proxy_presence p USING(device,protocol)
          JOIN proxy_baseline b USING(device,protocol,username)
          WHERE previous.device=NEW.device AND previous.protocol=NEW.protocol
            AND NEW.sampledAt-previous.sampledAt BETWEEN 1 AND ${1.5 * proxyUsageInterval}
            AND s.lastAttempt=s.lastSample AND s.epoch IS NOT NULL
            AND p.active>0 AND p.username<>char(1);
      END;
    `);
  }
  private source(device: string, protocol: StoredProtocol) {
    return this.db
      .query<Source, [string, string]>("SELECT * FROM proxy_source WHERE device=? AND protocol=?")
      .get(device, protocol);
  }
  /** Multiple dashboard processes can share this DB. Only one should open device connections per interval. */
  claim(device: string, protocol: ProxyProtocol | `audit-${ProxyProtocol}`, ts: number) {
    return (
      this.db
        .query(`INSERT INTO proxy_poll VALUES(?,?,?,?)
      ON CONFLICT(device,protocol) DO UPDATE SET claim=excluded.claim,next=excluded.next
      WHERE next<=excluded.claim`)
        .run(device, protocol, ts, ts + 3 * proxyUsageInterval).changes === 1
    );
  }
  release(device: string, protocol: ProxyProtocol | `audit-${ProxyProtocol}`, ts: number) {
    this.db.run("UPDATE proxy_poll SET next=? WHERE device=? AND protocol=? AND claim=?", [
      ts + proxyUsageInterval - 1000,
      device,
      protocol,
      ts,
    ]);
  }
  failure(device: string, protocol: StoredProtocol, ts: number) {
    this.db.run(
      `INSERT INTO proxy_source(device,protocol,lastAttempt) VALUES(?,?,?)
      ON CONFLICT(device,protocol) DO UPDATE SET lastAttempt=MAX(lastAttempt,excluded.lastAttempt)`,
      [device, protocol, ts],
    );
  }
  record(device: string, protocol: StoredProtocol, ts: number, reading: UsageReading) {
    this.db
      .transaction(() => {
        const source = this.source(device, protocol);
        if (source?.lastSample != null && ts <= source.lastSample) return;
        if (reading.sampledAt !== undefined) {
          const last = this.presenceSource(device, protocol);
          if (last && last.sampledAt >= reading.sampledAt && source?.epoch === reading.epoch)
            return;
          if (reading.historyMaxAgeMs !== undefined && last?.maxAgeMs !== reading.historyMaxAgeMs) {
            this.db.run("INSERT OR REPLACE INTO proxy_sample_cadence VALUES(?,?,?)", [
              device,
              protocol,
              reading.historyMaxAgeMs,
            ]);
          }
          this.db.run("INSERT OR REPLACE INTO proxy_presence_source VALUES(?,?,?,?)", [
            device,
            protocol,
            reading.sampledAt,
            Number(reading.disconnectSupported === true),
          ]);
          this.db.run("DELETE FROM proxy_presence WHERE device=? AND protocol=?", [
            device,
            protocol,
          ]);
          const live = this.db.query("INSERT INTO proxy_presence VALUES(?,?,?,?)");
          for (const row of reading.users) {
            if (row.activeConnections > 0)
              live.run(device, protocol, row.username, row.activeConnections);
          }
        }
        const baseline = this.db
          .query<
            { username: string; up: number; down: number; connections: number },
            [string, string]
          >("SELECT username,up,down,connections FROM proxy_baseline WHERE device=? AND protocol=?")
          .all(device, protocol);
        const previous = new Map(baseline.map((row) => [row.username, row]));
        const sameSource = source?.epoch === reading.epoch;
        const signal = protocol === "whatsapp" ? this.whatsAppSignal(device) : null;
        if (protocol === "whatsapp") {
          if (!reading.live || !reading.generation)
            throw new Error("Missing WhatsApp process signals.");
          // A delayed or reread file must not turn a previous process into a new counter generation.
          if (sameSource && signal && reading.live.sampledAt <= signal.sampledAt) return;
          const { chat, media, sampledAt } = reading.live;
          this.db.run("INSERT OR REPLACE INTO whatsapp_signal VALUES(?,?,?,?,?,?,?)", [
            device,
            reading.generation,
            sampledAt,
            chat.activeConnections,
            media.activeConnections,
            chat.backendUp === null ? null : Number(chat.backendUp),
            media.backendUp === null ? null : Number(media.backendUp),
          ]);
        }
        let gateRestarted = false;
        if (protocol === "whatsapp-accounts" && reading.generation) {
          const last = this.db
            .query<{ generation: string }, [string]>(
              "SELECT generation FROM whatsapp_account_generation WHERE device=?",
            )
            .get(device);
          gateRestarted = !!last && last.generation !== reading.generation;
          this.db.run("INSERT OR REPLACE INTO whatsapp_account_generation VALUES(?,?)", [
            device,
            reading.generation,
          ]);
        }
        const restarted =
          gateRestarted ||
          (signal !== null && signal.generation !== reading.generation) ||
          (source?.startedAt != null &&
            reading.startedAt != null &&
            Math.abs(source.startedAt - reading.startedAt) > 10_000);
        const isBaseline = source?.lastSample == null || !sameSource;
        const bucket = Math.floor(ts / hour) * hour;
        const accumulate = this.db
          .query(`INSERT INTO proxy_hour(device,protocol,bucket,username,up,down,connections,peak,activity)
        VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(device,protocol,bucket,username) DO UPDATE SET
        up=up+excluded.up,down=down+excluded.down,connections=connections+excluded.connections,
        peak=MAX(peak,excluded.peak),activity=COALESCE(excluded.activity,activity)
        WHERE excluded.up>0 OR excluded.down>0 OR excluded.connections>0 OR excluded.peak>0`);
        const upsert = this.db
          .query(`INSERT INTO proxy_baseline(device,protocol,username,up,down,connections) VALUES(?,?,?,?,?,?)
        ON CONFLICT(device,protocol,username) DO UPDATE SET up=excluded.up,down=excluded.down,connections=excluded.connections
        WHERE up!=excluded.up OR down!=excluded.down OR connections!=excluded.connections`);
        let totalUp = 0,
          totalDown = 0,
          totalConnections = 0,
          concurrent = 0;
        for (const row of reading.users) {
          const old = restarted ? undefined : previous.get(row.username);
          const up = isBaseline ? 0 : delta(row.uploadBytes, old?.up ?? 0);
          const down = isBaseline ? 0 : delta(row.downloadBytes, old?.down ?? 0);
          const connections = isBaseline ? 0 : delta(row.connections, old?.connections ?? 0);
          const active = up || down || connections || row.activeConnections;
          accumulate.run(
            device,
            protocol,
            bucket,
            row.username,
            up,
            down,
            connections,
            row.activeConnections,
            active ? ts : null,
          );
          upsert.run(
            device,
            protocol,
            row.username,
            row.uploadBytes,
            row.downloadBytes,
            row.connections,
          );
          previous.delete(row.username);
          totalUp += up;
          totalDown += down;
          totalConnections += connections;
          concurrent += row.activeConnections;
        }
        for (const name of previous.keys())
          this.db.run("DELETE FROM proxy_baseline WHERE device=? AND protocol=? AND username=?", [
            device,
            protocol,
            name,
          ]);
        // The empty username is reserved for the simultaneous peak and actual coverage,
        // including a successful poll that observed no active or registered accounts.
        accumulate.run(
          device,
          protocol,
          bucket,
          "",
          totalUp,
          totalDown,
          totalConnections,
          concurrent,
          null,
        );
        this.db.run(
          `INSERT INTO proxy_source(device,protocol,firstSample,lastSample,lastAttempt,epoch,startedAt)
        VALUES(?,?,?,?,?,?,?) ON CONFLICT(device,protocol) DO UPDATE SET firstSample=COALESCE(firstSample,excluded.firstSample),
        lastSample=excluded.lastSample,lastAttempt=MAX(lastAttempt,excluded.lastAttempt),epoch=excluded.epoch,startedAt=excluded.startedAt`,
          [device, protocol, ts, ts, ts, reading.epoch, reading.startedAt ?? null],
        );
      })
      .immediate();
  }
  private presenceSource(device: string, protocol: StoredProtocol) {
    return this.db
      .query<
        { sampledAt: number; disconnectSupported: number; maxAgeMs: number | null },
        [string, string]
      >(
        `SELECT sampledAt,disconnectSupported,maxAgeMs FROM proxy_presence_source
          LEFT JOIN proxy_sample_cadence USING(device,protocol) WHERE device=? AND protocol=?`,
      )
      .get(device, protocol);
  }
  online(device: string, protocol: ProxyProtocol, now = Date.now()) {
    const source = protocol === "whatsapp" ? "whatsapp-accounts" : protocol;
    // Read timestamp and rows in one snapshot, including when another dashboard owns polling.
    return this.db.transaction(() => {
      const current = this.presenceSource(device, source);
      const history = this.source(device, source);
      if (
        (history?.lastSample != null && history.lastAttempt > history.lastSample) ||
        !current ||
        now - current.sampledAt > 3 * proxyUsageInterval ||
        current.sampledAt - now > 30_000
      )
        return null;
      const users =
        protocol === "whatsapp"
          ? this.db
              .query<
                { username: string; active: number; recentBytes: number | null },
                [number, string | null, string, string]
              >(
                `SELECT p.username,p.active,CASE
               WHEN b.up>=t.up AND b.down>=t.down AND b.connections>=t.connections
               THEN (b.up-t.up)+(b.down-t.down) END AS recentBytes
             FROM proxy_presence p
             LEFT JOIN proxy_baseline b USING(device,protocol,username)
             LEFT JOIN whatsapp_account_generation g USING(device)
             LEFT JOIN whatsapp_live_baseline t ON t.device=p.device AND t.username=p.username
               AND t.generation=g.generation AND t.sampledAt=? AND t.epoch=?
             WHERE p.device=? AND p.protocol=?`,
              )
              .all(current.sampledAt, history?.epoch ?? null, device, source)
          : this.db
              .query<
                { username: string; active: number; recentBytes?: number | null },
                [string, string]
              >("SELECT username,active FROM proxy_presence WHERE device=? AND protocol=?")
              .all(device, source);
      return {
        sampledAt: current.sampledAt,
        disconnectSupported: !!current.disconnectSupported,
        users: users.filter((row) => row.username !== sharedWhatsAppAccount),
        sharedActive:
          protocol === "whatsapp"
            ? (users.find((row) => row.username === sharedWhatsAppAccount)?.active ?? 0)
            : null,
      };
    })();
  }
  /** Public self-service queries must never select the shared traffic bucket or the user directory. */
  seriesForAccount(
    device: string,
    protocol: ProxyProtocol,
    username: string,
    from: number,
    to: number,
  ) {
    if (!username || username === sharedWhatsAppAccount) throw new Error("Missing named account");
    return this.namedAccountSeries(device, protocol, username, from, to);
  }
  /** Administrator aggregation excludes unowned/shared-IP traffic. */
  namedAccountSeries(
    device: string,
    protocol: ProxyProtocol,
    username: string | null,
    from: number,
    to: number,
  ) {
    const source = protocol === "whatsapp" ? "whatsapp-accounts" : protocol;
    // Empty usernames mark observed buckets and carry the relay total. Preserve
    // their timestamps without adding those bytes a second time to named users.
    const series = this.db
      .query<
        { ts: number; downloadBytes: number; uploadBytes: number; connections: number },
        (string | number)[]
      >(`SELECT (bucket / 86400000) * 86400000 ts,
      COALESCE(SUM(down) FILTER(WHERE username<>''),0) downloadBytes,
      COALESCE(SUM(up) FILTER(WHERE username<>''),0) uploadBytes,
      COALESCE(SUM(connections) FILTER(WHERE username<>''),0) connections FROM proxy_hour
      WHERE device=? AND protocol=? AND ${username === null ? "username<>?" : "username=?"} AND bucket BETWEEN ? AND ? GROUP BY ts ORDER BY ts`)
      .all(device, source, username ?? sharedWhatsAppAccount, from, to);
    return { series, available: this.source(device, source)?.lastSample != null };
  }

  accountReport(
    device: string,
    protocol: ProxyProtocol,
    days: number | "all",
    username: string | null,
    configured: boolean,
    to = Date.now(),
  ) {
    const source = protocol === "whatsapp" ? "whatsapp-accounts" : protocol;
    const knownUsers = this.db
      .query<{ username: string }, [string, string, string]>(
        "SELECT DISTINCT username FROM proxy_hour WHERE device=? AND protocol=? AND username<>'' AND username<>? ORDER BY username",
      )
      .all(device, source, sharedWhatsAppAccount)
      .map((u) => u.username);
    if (protocol !== "whatsapp")
      return { ...this.report(device, protocol, days, username, configured, to), knownUsers };
    const accounts = this.report(device, "whatsapp-accounts", days, username, configured, to);
    const shared = accounts.users.find((row) => row.username === sharedWhatsAppAccount);
    const users = accounts.users.filter((row) => row.username !== sharedWhatsAppAccount);
    // Aggregate channel history also includes coverage predating the per-account collector.
    const all =
      username === null ? this.report(device, "whatsapp", days, null, configured, to) : accounts;
    return {
      ...all,
      users,
      knownUsers,
      ...(shared && username === null
        ? {
            shared: {
              bytes: shared.bytes,
              uploadBytes: shared.uploadBytes,
              downloadBytes: shared.downloadBytes,
              connections: shared.connections,
              peakActive: shared.peakActive,
            },
          }
        : {}),
    };
  }
  report(
    device: string,
    protocol: StoredProtocol,
    days: number | "all",
    username: string | null,
    configured: boolean,
    to = Date.now(),
  ): ProxyUsageHistory {
    const source = this.source(device, protocol);
    const day = 24 * hour;
    const published = this.presenceSource(device, protocol);
    const first = source?.firstSample ?? to;
    const bucketMs =
      days === "all"
        ? Math.max(1, Math.ceil((to - first) / (365 * day))) * day
        : days <= 7
          ? hour
          : day;
    const from =
      days === "all"
        ? Math.floor(first / bucketMs) * bucketMs
        : Math.floor(to / bucketMs) * bucketMs - days * day + bucketMs;
    const lastSampleAt = source?.lastSample ?? null;
    const filter = " FROM proxy_hour WHERE device=? AND protocol=? AND bucket BETWEEN ? AND ?";
    const users = this.db
      .query<ProxyUsageHistory["users"][number], [string, string, number, number]>(
        `SELECT username, MAX(activity) AS lastActivityAt, ${metricsSql} ${filter}
       AND username<>'' GROUP BY username ORDER BY bytes DESC,username`,
      )
      .all(device, protocol, from, to);
    const observed = this.db
      .query<{ ts: number }, [number, number, string, string, number, number]>(
        `SELECT DISTINCT (bucket / ?) * ? AS ts ${filter} AND username='' ORDER BY ts`,
      )
      .all(bucketMs, bucketMs, device, protocol, from, to);
    const values = this.db
      .query<
        ProxyUsageHistory["series"][number],
        [number, number, string, string, number, number, string]
      >(
        `SELECT (bucket / ?) * ? AS ts, ${metricsSql} ${filter} AND username=? GROUP BY ts ORDER BY ts`,
      )
      .all(bucketMs, bucketMs, device, protocol, from, to, username ?? "");
    const points = new Map(values.map((row) => [row.ts, row]));
    const totals = empty();
    for (const point of values) {
      totals.bytes += point.bytes;
      totals.uploadBytes = (totals.uploadBytes ?? 0) + (point.uploadBytes ?? 0);
      totals.downloadBytes = (totals.downloadBytes ?? 0) + (point.downloadBytes ?? 0);
      totals.connections = (totals.connections ?? 0) + (point.connections ?? 0);
      totals.peakActive = Math.max(totals.peakActive, point.peakActive);
    }
    return {
      configured,
      firstSampleAt: source?.firstSample ?? null,
      lastSampleAt,
      lastAttemptAt: source?.lastAttempt ?? null,
      status: !configured
        ? "unconfigured"
        : !source
          ? "waiting"
          : lastSampleAt === null ||
              source.lastAttempt > lastSampleAt ||
              to - (published?.sampledAt ?? lastSampleAt) >
                (published?.maxAgeMs ?? proxyUsageInterval * 3)
            ? "unavailable"
            : "collecting",
      intervalMs: proxyUsageInterval,
      from,
      to,
      bucketMs,
      totals,
      series: observed.map(({ ts }) => points.get(ts) ?? { ts, ...empty() }),
      users,
    };
  }
  private whatsAppSignal(device: string) {
    return this.db
      .query<WhatsAppSignalRow, [string]>("SELECT * FROM whatsapp_signal WHERE device=?")
      .get(device);
  }
  whatsAppReport(
    device: string,
    days: number | "all",
    channel: WhatsAppChannel | null,
    configured: boolean,
    to = Date.now(),
  ): WhatsAppUsageHistory {
    const { users, ...report } = this.report(device, "whatsapp", days, channel, configured, to);
    const signal = this.whatsAppSignal(device);
    const fresh = signal && report.status === "collecting" && to - signal.sampledAt <= 90_000;
    return {
      ...report,
      status: report.status === "collecting" && !fresh ? "unavailable" : report.status,
      channels: users.flatMap(({ username, ...metrics }) =>
        username === "chat" || username === "media" ? [{ channel: username, ...metrics }] : [],
      ),
      live: fresh
        ? {
            sampledAt: signal.sampledAt,
            chat: {
              activeConnections: signal.chatActive,
              backendUp: signal.chatUp === null ? null : !!signal.chatUp,
            },
            media: {
              activeConnections: signal.mediaActive,
              backendUp: signal.mediaUp === null ? null : !!signal.mediaUp,
            },
          }
        : null,
    };
  }
  close() {
    this.db.close();
  }
}
export async function openProxyUsageStore(path: string, maxEvents?: number) {
  const { Database } = await import("bun:sqlite");
  const db = new Database(path, { create: true });
  try {
    if (path !== ":memory:") chmodSync(path, 0o600);
    return new ProxyUsageStore(db, maxEvents);
  } catch (error) {
    db.close();
    throw error;
  }
}
