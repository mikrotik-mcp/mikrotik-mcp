import { existsSync } from "node:fs";
import { getConfig } from "../core/runtime";
import { randomUUID } from "node:crypto";
import type { Database } from "bun:sqlite";
import type { PortalProtocol } from "../observability/portal-access";
import { AccountError, assertAccount, withAccountDb } from "./account-storage";

export const maxPortalLimit = (p: PortalProtocol) => (p === "mtproxy" || p === "whatsapp" ? 32 : 1);
export type ResourceState = "provisioning" | "active" | "revoking" | "revoked" | "expired";
export interface PortalResource {
  id: string;
  username: string;
  protocol: PortalProtocol;
  label: string;
  state: ResourceState;
  createdAt: number;
  expiresAt: number | null;
}
export const portalActions = [
  "login",
  "logout",
  "overview",
  "profile.open",
  "device.revoke",
  "network.renew",
  "session.revoke",
  "passkey.enroll",
  "passkey.remove",
  "resource.issue",
  "resource.limit",
  "resource.open",
  "resource.revoke",
  "quota.update",
  "capacity.update",
] as const;
export type PortalAction = (typeof portalActions)[number];
export type PortalActor = "user" | "admin" | "system";
export interface PortalActivity {
  id: string;
  username: string;
  protocol: PortalProtocol | null;
  action: PortalAction;
  actor: PortalActor;
  at: number;
  resourceId: string | null;
}
// Charged states include in-flight native writes. A timeout does not free capacity.
export const chargedStates = "('provisioning','active','revoking')";
let memoryStoreUsed = false;
export function resourceStoreMayExist() {
  const base = getConfig().dashboard.dbPath;
  return base === ":memory:" ? memoryStoreUsed : existsSync(`${base}.portal/accounts.sqlite`);
}
const initialized = new WeakSet<Database>();
export function resourceDb<T>(run: (db: Database) => T) {
  return withAccountDb((db) => {
    if (!initialized.has(db)) {
      db.transaction(() => {
        db.exec(`CREATE TABLE IF NOT EXISTS portal_resource (
        id TEXT PRIMARY KEY, device TEXT NOT NULL, username TEXT NOT NULL, protocol TEXT NOT NULL,
        label TEXT NOT NULL, state TEXT NOT NULL, createdAt INTEGER NOT NULL, expiresAt INTEGER,
        requestId TEXT NOT NULL, touched INTEGER NOT NULL, legacy INTEGER NOT NULL DEFAULT 0, identity TEXT, UNIQUE(device,username,requestId));
        CREATE INDEX IF NOT EXISTS portal_resource_owner ON portal_resource(device,username,protocol,state);
        CREATE TABLE IF NOT EXISTS portal_atlas_settings(device TEXT PRIMARY KEY, publicUrl TEXT, revision INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS portal_capacity(device TEXT NOT NULL, protocol TEXT NOT NULL, cap INTEGER NOT NULL CHECK(cap>=0),PRIMARY KEY(device,protocol));
        CREATE INDEX IF NOT EXISTS portal_resource_capacity ON portal_resource(device,protocol,state);
        CREATE TABLE IF NOT EXISTS portal_quota (device TEXT NOT NULL,protocol TEXT NOT NULL,username TEXT NOT NULL,cap INTEGER NOT NULL,PRIMARY KEY(device,protocol,username));
        CREATE TABLE IF NOT EXISTS portal_activity (device TEXT NOT NULL,id TEXT NOT NULL, username TEXT NOT NULL, protocol TEXT,action TEXT NOT NULL,actor TEXT NOT NULL,at INTEGER NOT NULL, resourceId TEXT,PRIMARY KEY(device,id));
        CREATE INDEX IF NOT EXISTS portal_activity_page ON portal_activity(device,at DESC);
        CREATE INDEX IF NOT EXISTS portal_activity_user ON portal_activity(device,username,at DESC);
        CREATE INDEX IF NOT EXISTS portal_activity_protocol ON portal_activity(device,protocol,at DESC);
        CREATE INDEX IF NOT EXISTS portal_activity_user_protocol ON portal_activity(device,username,protocol,at DESC);
        CREATE TABLE IF NOT EXISTS portal_ovpn_lock(device TEXT NOT NULL,username TEXT NOT NULL,owner TEXT NOT NULL,expires INTEGER NOT NULL,PRIMARY KEY(device,username));
        CREATE TABLE IF NOT EXISTS portal_ovpn_block(device TEXT NOT NULL,username TEXT NOT NULL,marker TEXT NOT NULL,password TEXT NOT NULL,rowId TEXT,PRIMARY KEY(device,username));
        CREATE TABLE IF NOT EXISTS portal_mt_sample (device TEXT NOT NULL,native TEXT NOT NULL,owner TEXT NOT NULL,uptime INTEGER NOT NULL, up INTEGER NOT NULL, down INTEGER NOT NULL, connections INTEGER NOT NULL, lifetimeUp INTEGER NOT NULL,lifetimeDown INTEGER NOT NULL,lifetimeConnections INTEGER NOT NULL,PRIMARY KEY(device,native));`);
        const columns = new Set(
          db
            .query<{ name: string }, []>("PRAGMA table_info(portal_resource)")
            .all()
            .map((row) => row.name),
        );
        if (!columns.has("legacy"))
          db.exec("ALTER TABLE portal_resource ADD COLUMN legacy INTEGER NOT NULL DEFAULT 0");
        if (!columns.has("identity"))
          db.exec("ALTER TABLE portal_resource ADD COLUMN identity TEXT");
      }).immediate();
      initialized.add(db);
    }
    if (getConfig().dashboard.dbPath === ":memory:") memoryStoreUsed = true;
    return run(db);
  });
}
export const resourceFields = "id,username,protocol,label,state,createdAt,expiresAt";
export function activity(
  db: Database,
  device: string,
  username: string,
  action: PortalAction,
  actor: PortalActor,
  protocol?: PortalProtocol,
  resourceId?: string,
  source?: { id: string; at: number },
) {
  if (
    source &&
    (!/^[0-9a-f]{32}$/.test(source.id) ||
      !Number.isSafeInteger(source.at) ||
      source.at <= 0 ||
      source.at > Date.now() + 300000)
  )
    throw new AccountError(400, "Invalid event reference.");
  const appended = db
    .query("INSERT OR IGNORE INTO portal_activity VALUES(?,?,?,?,?,?,?,?)")
    .run(
      device,
      source?.id ?? randomUUID(),
      username,
      protocol ?? null,
      action,
      actor,
      source?.at ?? Date.now(),
      resourceId ?? null,
    );
  if (appended.changes) {
    const cutoff = Number(appended.lastInsertRowid) - getConfig().dashboard.maxEvents;
    if (cutoff > 0) db.query("DELETE FROM portal_activity WHERE rowid<=?").run(cutoff);
  }
}
export function recordPortalActivity(
  device: string,
  username: string,
  action: PortalAction,
  actor: PortalActor = "user",
  protocol?: PortalProtocol,
  resourceId?: string,
  source?: { id: string; at: number },
) {
  assertAccount(username);
  return resourceDb((db) =>
    activity(db, device, username, action, actor, protocol, resourceId, source),
  );
}
/** Issued and in-flight native credentials share a router-wide pool for each service. */
export function portalCapacity(db: Database, device: string, protocol: PortalProtocol) {
  const cap = db
    .query<{ cap: number }, [string, string]>(
      "SELECT cap FROM portal_capacity WHERE device=? AND protocol=?",
    )
    .get(device, protocol);
  const used = db
    .query<{ n: number }, [string, string]>(
      `SELECT count(*) n FROM portal_resource WHERE device=? AND protocol=? AND state IN ${chargedStates}`,
    )
    .get(device, protocol)!.n;
  return { limit: cap?.cap ?? null, used };
}
export function setPortalCapacity(device: string, protocol: PortalProtocol, limit: number | null) {
  if (limit !== null && (!Number.isSafeInteger(limit) || limit < 0))
    throw new AccountError(400, "Capacity must be a nonnegative integer.");
  return resourceDb((db) =>
    db
      .transaction(() => {
        if (limit === null)
          db.query("DELETE FROM portal_capacity WHERE device=? AND protocol=?").run(
            device,
            protocol,
          );
        else
          db.query(
            "INSERT INTO portal_capacity(device,protocol,cap) VALUES(?,?,?) ON CONFLICT(device,protocol) DO UPDATE SET cap=excluded.cap",
          ).run(device, protocol, limit);
        activity(db, device, "", "capacity.update", "admin", protocol);
      })
      .immediate(),
  );
}
export function boundLimit(
  db: Database,
  device: string,
  username: string,
  protocol: PortalProtocol,
) {
  const query = db.query<{ cap: number }, [string, string, string]>(
    "SELECT cap FROM portal_quota WHERE device=? AND protocol=? AND username=?",
  );
  const globalLimit = query.get(device, protocol, "")?.cap ?? 1;
  return globalLimit === 0 ? 0 : (query.get(device, protocol, username)?.cap ?? globalLimit);
}
export function ownerResource(db: Database, device: string, username: string, id: string) {
  const item = db
    .query<PortalResource, [string, string, string]>(
      `SELECT ${resourceFields} FROM portal_resource WHERE device=? AND username=? AND id=?`,
    )
    .get(device, username, id);
  if (!item) throw new AccountError(404, "Connection not found.");
  return item;
}
export function setPortalQuota(
  device: string,
  protocol: PortalProtocol,
  username: string | null,
  limit: number | null,
) {
  if (username !== null) assertAccount(username);
  if (limit !== null && (!Number.isInteger(limit) || limit < 0 || limit > maxPortalLimit(protocol)))
    throw new AccountError(400, "Limit is outside the supported range for this protocol.");
  return resourceDb((db) =>
    db
      .transaction(() => {
        if (limit === null)
          db.query("DELETE FROM portal_quota WHERE device=? AND protocol=? AND username=?").run(
            device,
            protocol,
            username ?? "",
          );
        else
          db.query(
            "INSERT INTO portal_quota VALUES(?,?,?,?) ON CONFLICT(device,protocol,username) DO UPDATE SET cap=excluded.cap",
          ).run(device, protocol, username ?? "", limit);
        activity(db, device, username ?? "", "quota.update", "admin", protocol);
        return { ok: true };
      })
      .immediate(),
  );
}
export function portalLimitSummary(device: string, protocol: PortalProtocol) {
  let exists = false;
  try {
    exists = resourceStoreMayExist();
  } catch {
    exists = false;
  }
  if (!exists)
    return Promise.resolve({
      capacity: { limit: null as number | null, used: 0 },
      globalLimit: 1,
      maxLimit: maxPortalLimit(protocol),
      overrides: [] as { username: string; limit: number }[],
    });
  return resourceDb((db) =>
    db.transaction(() => {
      const overrides = db
        .query<{ username: string; limit: number }, [string, string]>(
          "SELECT username,cap AS \"limit\" FROM portal_quota WHERE device=? AND protocol=? AND username!='' ORDER BY username",
        )
        .all(device, protocol);
      return {
        capacity: portalCapacity(db, device, protocol),
        globalLimit: boundLimit(db, device, "", protocol),
        maxLimit: maxPortalLimit(protocol),
        overrides,
      };
    })(),
  );
}
export function portalOperations(
  device: string,
  protocol: PortalProtocol,
  username?: string,
  itemOffset = 0,
  activityOffset = 0,
) {
  if (username !== undefined) assertAccount(username);
  return resourceDb((db) =>
    db.transaction(() => {
      const user = username ?? null;
      const overrides = db
        .query<{ username: string; limit: number }, [string, string, string | null, string | null]>(
          "SELECT username,cap AS \"limit\" FROM portal_quota WHERE device=? AND protocol=? AND username!='' AND (? IS NULL OR username=?) ORDER BY username",
        )
        .all(device, protocol, user, user);
      const filter = `device=? AND protocol=?${user === null ? "" : " AND username=?"}`;
      const auditFilter = `device=? AND (protocol=? OR protocol IS NULL)${user === null ? "" : " AND username=?"}`;
      const args = [device, protocol, ...(user === null ? [] : [user])];
      const pageSize = 50;
      const resources = db
        .query<{ total: number; inUse: number }, string[]>(
          `SELECT COUNT(*) total,COUNT(*) FILTER(WHERE state IN ${chargedStates}) inUse FROM portal_resource WHERE ${filter}`,
        )
        .get(...args)!;
      const activityTotal = db
        .query<{ n: number }, string[]>(
          `SELECT COUNT(*) n FROM portal_activity WHERE ${auditFilter}`,
        )
        .get(...args)!.n;
      const items = db
        .query<PortalResource, (string | number)[]>(
          `SELECT ${resourceFields} FROM portal_resource WHERE ${filter} ORDER BY (state IN ${chargedStates}) DESC,createdAt DESC,id DESC LIMIT ? OFFSET ?`,
        )
        .all(...args, pageSize, itemOffset);
      const events = db
        .query<PortalActivity, (string | number)[]>(
          `SELECT id,username,protocol,action,actor,at,resourceId FROM portal_activity WHERE ${auditFilter} ORDER BY at DESC,id DESC LIMIT ? OFFSET ?`,
        )
        .all(...args, pageSize, activityOffset);
      return {
        capacity: portalCapacity(db, device, protocol),
        globalLimit: boundLimit(db, device, "", protocol),
        maxLimit: maxPortalLimit(protocol),
        overrides,
        items,
        activity: events,
        counts: { resources: resources.total, inUse: resources.inUse, activity: activityTotal },
        pageSize,
      };
    })(),
  );
}
