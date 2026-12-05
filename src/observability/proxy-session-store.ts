import type { Database } from "bun:sqlite";
import { auditFreshMs } from "../core/proxy-session-audit";
import type { ProxySession, ProxySessionSnapshot } from "../core/proxy-session-audit";
import type { ProxyProtocol } from "./proxy-usage-history";
import { getIpGeo } from "./geo";

type AuditStatus = "collecting" | "unavailable" | "unsupported";
type StoredSession = Omit<ProxySession, "state"> & { state: ProxySession["state"] | "unknown" };
type Location = { city: string | null; country: string | null; countryCode: string | null };
export interface ProxySessionAuditPage {
  status: AuditStatus | "unconfigured" | "waiting";
  sampledAt: number | null;
  rows: (StoredSession & { location: Location | null; locationPending?: true })[];
  total: number;
}

export class ProxySessionStore {
  constructor(
    private readonly db: Database,
    private readonly maxEvents: number,
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS proxy_audit_source(
        device TEXT,protocol TEXT,status TEXT NOT NULL,attempt INTEGER NOT NULL,sampledAt INTEGER,
        PRIMARY KEY(device,protocol));
      CREATE TABLE IF NOT EXISTS proxy_audit_session(
        device TEXT,protocol TEXT,id TEXT,username TEXT,sourceIp TEXT NOT NULL,
        startedAt INTEGER NOT NULL,lastSeenAt INTEGER NOT NULL,endedAt INTEGER,state TEXT NOT NULL,
        uploadBytes INTEGER NOT NULL,downloadBytes INTEGER NOT NULL,seen INTEGER NOT NULL,
        PRIMARY KEY(device,protocol,id));
      CREATE INDEX IF NOT EXISTS proxy_audit_account_active ON proxy_audit_session(device,protocol,username,startedAt DESC) WHERE state='active';
      CREATE INDEX IF NOT EXISTS proxy_audit_account_page ON proxy_audit_session(device,protocol,username,startedAt DESC,id DESC);
      CREATE INDEX IF NOT EXISTS proxy_audit_page ON proxy_audit_session(device,protocol,startedAt DESC,id DESC);
      CREATE INDEX IF NOT EXISTS proxy_audit_active ON proxy_audit_session(device,protocol,seen) WHERE state='active';
    `);
  }

  failure(
    device: string,
    protocol: ProxyProtocol,
    attempt: number,
    status: "unavailable" | "unsupported",
  ) {
    this.db
      .query(`INSERT INTO proxy_audit_source VALUES(?,?,?,?,NULL)
      ON CONFLICT(device,protocol) DO UPDATE SET status=excluded.status,attempt=excluded.attempt
      WHERE excluded.attempt>=proxy_audit_source.attempt`)
      .run(device, protocol, status, attempt);
  }

  record(device: string, protocol: ProxyProtocol, attempt: number, snapshot: ProxySessionSnapshot) {
    this.db
      .transaction(() => {
        const previous = this.db
          .query<{ attempt: number; sampledAt: number | null }, [string, string]>(
            "SELECT attempt,sampledAt FROM proxy_audit_source WHERE device=? AND protocol=?",
          )
          .get(device, protocol);
        if (previous && attempt < previous.attempt) return;
        const previousSample = previous?.sampledAt;
        if (previousSample != null && snapshot.sampledAt < previousSample) {
          this.db
            .query("UPDATE proxy_audit_source SET attempt=? WHERE device=? AND protocol=?")
            .run(attempt, device, protocol);
          return;
        }
        this.db
          .query(`INSERT INTO proxy_audit_source VALUES(?,?,'collecting',?,?)
          ON CONFLICT(device,protocol) DO UPDATE SET status='collecting',
          attempt=excluded.attempt,sampledAt=excluded.sampledAt`)
          .run(device, protocol, attempt, snapshot.sampledAt);
        if (previousSample === snapshot.sampledAt) return;
        const upsert = this.db.query(`INSERT INTO proxy_audit_session
        (device,protocol,id,username,sourceIp,startedAt,lastSeenAt,endedAt,state,uploadBytes,downloadBytes,seen)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(device,protocol,id) DO UPDATE SET lastSeenAt=excluded.lastSeenAt,endedAt=excluded.endedAt,
          state=excluded.state,uploadBytes=excluded.uploadBytes,downloadBytes=excluded.downloadBytes,seen=excluded.seen
        WHERE proxy_audit_session.state IN ('active','unknown','interrupted')
          AND (proxy_audit_session.state!='interrupted' OR excluded.state='closed')
          AND proxy_audit_session.username IS excluded.username AND proxy_audit_session.sourceIp=excluded.sourceIp
          AND proxy_audit_session.startedAt=excluded.startedAt AND excluded.lastSeenAt>=proxy_audit_session.lastSeenAt
          AND excluded.uploadBytes>=proxy_audit_session.uploadBytes AND excluded.downloadBytes>=proxy_audit_session.downloadBytes`);
        for (const row of snapshot.sessions)
          upsert.run(
            device,
            protocol,
            row.id,
            row.username,
            row.sourceIp,
            row.startedAt,
            row.lastSeenAt,
            row.endedAt,
            row.state,
            row.uploadBytes,
            row.downloadBytes,
            snapshot.sampledAt,
          );
        // Disappearance alone cannot establish the close time or its final byte counts.
        this.db
          .query(`UPDATE proxy_audit_session SET state='unknown'
        WHERE device=? AND protocol=? AND state='active' AND seen<?`)
          .run(device, protocol, snapshot.sampledAt);
        this.db
          .query(`DELETE FROM proxy_audit_session WHERE rowid IN
        (SELECT rowid FROM proxy_audit_session WHERE device=? AND protocol=? AND state!='active'
        ORDER BY startedAt DESC,id DESC LIMIT -1 OFFSET ?)`)
          .run(device, protocol, this.maxEvents);
      })
      .immediate();
  }

  /** Excludes stale observations, unassigned shared IPs and every other RADIUS identity in SQL. */
  activeForAccount(device: string, protocol: ProxyProtocol, username: string, now: number) {
    return this.db
      .query<
        Pick<StoredSession, "id" | "sourceIp" | "startedAt" | "downloadBytes" | "uploadBytes">,
        [string, string, string, number, number]
      >(`SELECT s.id,s.sourceIp,s.startedAt,s.downloadBytes,s.uploadBytes
      FROM proxy_audit_session s JOIN proxy_audit_source a USING(device,protocol)
      WHERE s.device=? AND s.protocol=? AND s.username=? AND s.state='active' AND a.status='collecting'
      AND s.seen=a.sampledAt AND a.attempt>=? AND a.sampledAt>=? ORDER BY s.startedAt DESC LIMIT 256`)
      .all(device, protocol, username, now - auditFreshMs, now - auditFreshMs);
  }

  report(
    device: string,
    protocol: ProxyProtocol,
    configured: boolean,
    limit: number,
    offset: number,
    now = Date.now(),
    filter?: { username?: string; from: number },
  ): ProxySessionAuditPage {
    return this.db.transaction(() => {
      const source = this.db
        .query<
          { status: AuditStatus; attempt: number; sampledAt: number | null },
          [string, string]
        >("SELECT status,attempt,sampledAt FROM proxy_audit_source WHERE device=? AND protocol=?")
        .get(device, protocol);
      const status = !configured
        ? "unconfigured"
        : !source
          ? "waiting"
          : source.status === "collecting" &&
              (source.sampledAt === null || now - source.attempt > auditFreshMs)
            ? "unavailable"
            : source.status;
      const conditions = ["device=?", "protocol=?"];
      const args: (string | number)[] = [device, protocol];
      if (filter?.username !== undefined) {
        conditions.push("username=?");
        args.push(filter.username);
      }
      if (filter) {
        conditions.push("startedAt>=?");
        args.push(filter.from);
      }
      const where = conditions.join(" AND ");
      const total = this.db
        .query<{ count: number }, (string | number)[]>(
          `SELECT COUNT(*) AS count FROM proxy_audit_session WHERE ${where}`,
        )
        .get(...args)!.count;
      const rows = this.db
        .query<
          StoredSession,
          (string | number)[]
        >(`SELECT id,username,sourceIp,startedAt,lastSeenAt,endedAt,state,uploadBytes,downloadBytes
        FROM proxy_audit_session WHERE ${where} ORDER BY startedAt DESC,id DESC LIMIT ? OFFSET ?`)
        .all(...args, limit, offset);
      return {
        status,
        sampledAt: source?.sampledAt ?? null,
        total,
        rows: rows.map((row) => {
          const geo = getIpGeo(row.sourceIp);
          const location =
            geo.status === "resolved"
              ? {
                  city: geo.city ?? null,
                  country: geo.country ?? null,
                  countryCode: geo.countryCode ?? null,
                }
              : null;
          return {
            ...row,
            state: row.state === "active" && status !== "collecting" ? "unknown" : row.state,
            location,
            ...(geo.status === "pending" && { locationPending: true as const }),
          };
        }),
      } satisfies ProxySessionAuditPage;
    })();
  }
}
