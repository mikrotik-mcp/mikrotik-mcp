import { chmodSync } from "node:fs";
import type { Database } from "bun:sqlite";

export type ProxyProtocol = "socks5" | "mtproxy";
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
  users: AccountCounters[];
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
  series: ({ ts: number } & ProxyMetrics)[];
  users: ({ username: string; lastActivityAt: number | null } & ProxyMetrics)[];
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
  constructor(private readonly db: Database) {
    db.run("PRAGMA busy_timeout=1000");
    db.run("PRAGMA journal_mode=WAL");
    db.exec(`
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
    `);
  }
  private source(device: string, protocol: ProxyProtocol) {
    return this.db
      .query<Source, [string, string]>("SELECT * FROM proxy_source WHERE device=? AND protocol=?")
      .get(device, protocol);
  }
  /** Multiple dashboard processes can share this DB. Only one should open device connections per interval. */
  claim(device: string, protocol: ProxyProtocol, ts: number) {
    return (
      this.db
        .query(`INSERT INTO proxy_poll VALUES(?,?,?,?)
      ON CONFLICT(device,protocol) DO UPDATE SET claim=excluded.claim,next=excluded.next
      WHERE next<=excluded.claim`)
        .run(device, protocol, ts, ts + 3 * proxyUsageInterval).changes === 1
    );
  }
  release(device: string, protocol: ProxyProtocol, ts: number) {
    this.db.run("UPDATE proxy_poll SET next=? WHERE device=? AND protocol=? AND claim=?", [
      ts + proxyUsageInterval - 1000,
      device,
      protocol,
      ts,
    ]);
  }
  failure(device: string, protocol: ProxyProtocol, ts: number) {
    this.db.run(
      `INSERT INTO proxy_source(device,protocol,lastAttempt) VALUES(?,?,?)
      ON CONFLICT(device,protocol) DO UPDATE SET lastAttempt=MAX(lastAttempt,excluded.lastAttempt)`,
      [device, protocol, ts],
    );
  }
  record(device: string, protocol: ProxyProtocol, ts: number, reading: UsageReading) {
    this.db
      .transaction(() => {
        const source = this.source(device, protocol);
        if (source?.lastSample != null && ts <= source.lastSample) return;
        const baseline = this.db
          .query<
            { username: string; up: number; down: number; connections: number },
            [string, string]
          >("SELECT username,up,down,connections FROM proxy_baseline WHERE device=? AND protocol=?")
          .all(device, protocol);
        const previous = new Map(baseline.map((row) => [row.username, row]));
        const sameSource = source?.epoch === reading.epoch;
        const restarted =
          source?.startedAt != null &&
          reading.startedAt != null &&
          Math.abs(source.startedAt - reading.startedAt) > 10_000;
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
  report(
    device: string,
    protocol: ProxyProtocol,
    days: number | "all",
    username: string | null,
    configured: boolean,
    to = Date.now(),
  ): ProxyUsageHistory {
    const source = this.source(device, protocol);
    const day = 24 * hour;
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
              to - lastSampleAt > proxyUsageInterval * 3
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
  close() {
    this.db.close();
  }
}
export async function openProxyUsageStore(path: string) {
  const { Database } = await import("bun:sqlite");
  const db = new Database(path, { create: true });
  try {
    if (path !== ":memory:") chmodSync(path, 0o600);
    return new ProxyUsageStore(db);
  } catch (error) {
    db.close();
    throw error;
  }
}
