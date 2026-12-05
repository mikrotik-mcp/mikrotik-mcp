import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { constants, existsSync } from "node:fs";
import { mkdir, open as openFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { createContext } from "../core/context";
import { listProxyRadiusAccounts, setInput } from "../core/proxy-policy";
import { getConfig } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { DashboardInputError } from "./bounded-request";

export const portalProtocols = ["openvpn", "wireguard", "mtproxy", "whatsapp", "socks5"] as const;
export type PortalProtocol = (typeof portalProtocols)[number];
export type PortalRule = { enabled: boolean; defaultAllow: boolean };
export type PortalUserRule = "inherit" | "allow" | "block";
const protocolSchema = z.enum(portalProtocols);
const mutation = z.object({ protocol: protocolSchema, revision: z.number().int().nonnegative() });
export const portalPolicyEdit = z.discriminatedUnion("scope", [
  mutation
    .extend({ scope: z.literal("global"), enabled: z.boolean(), defaultAllow: z.boolean() })
    .strict(),
  mutation
    .extend({
      scope: z.literal("user"),
      username: setInput.shape.username,
      rule: z.enum(["inherit", "allow", "block"]),
    })
    .strict(),
  mutation
    .extend({
      scope: z.literal("bulk"),
      rule: z.enum(["allow", "block"]),
      inventoryRevision: z.string().regex(/^[a-f0-9]{64}$/),
      enableIfOff: z.boolean().optional(),
    })
    .strict(),
]);
export type PortalPolicyEdit = z.infer<typeof portalPolicyEdit>;

export function portalAllows(rule: PortalRule, override: PortalUserRule): boolean {
  return rule.enabled && (override === "inherit" ? rule.defaultAllow : override === "allow");
}

export async function hasEnabledPortalAccount(device: string, username: string): Promise<boolean> {
  assertDeviceAccess([device], "get_user_manager_user", "READ");
  const [account] = await portalRadiusAccounts(device, username);
  return account?.username === username && !account.globalDisabled;
}

type Key = { device: string; protocol: PortalProtocol };
type StoreRow = { adopted: number; enabled: number; default_allow: number; revision: number };
type Override = { username: string; rule: "allow" | "block" };
type Pending = { username: string; enabled: number; issue?: string | null };

const stores = new Map<string, Promise<Database>>();
async function open(path: string) {
  if (path !== ":memory:") {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const file = await openFile(
      path,
      constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.nlink !== 1 || (process.getuid && stat.uid !== process.getuid()))
        throw new Error("Invalid portal policy file.");
      if (stat.mode & 0o077) await file.chmod(0o600);
    } finally {
      await file.close();
    }
  }
  const { Database } = await import("bun:sqlite");
  const db = new Database(path, { create: true });
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS portal_principals (
      device TEXT NOT NULL, username TEXT NOT NULL, account_id TEXT NOT NULL,
      PRIMARY KEY (device, username)
    );
    CREATE TABLE IF NOT EXISTS portal_rules (
      device TEXT NOT NULL, protocol TEXT NOT NULL, enabled INTEGER NOT NULL,
      default_allow INTEGER NOT NULL, revision INTEGER NOT NULL, adopted INTEGER NOT NULL,
      PRIMARY KEY (device, protocol)
    );
    CREATE TABLE IF NOT EXISTS portal_exceptions (
      device TEXT NOT NULL, protocol TEXT NOT NULL, username TEXT NOT NULL, rule TEXT NOT NULL,
      PRIMARY KEY (device, protocol, username)
    );
    CREATE TABLE IF NOT EXISTS portal_targets (
      device TEXT NOT NULL, protocol TEXT NOT NULL, username TEXT NOT NULL, enabled INTEGER NOT NULL,
      PRIMARY KEY (device, protocol, username)
    );
    CREATE TABLE IF NOT EXISTS portal_relay_updates (
      device TEXT NOT NULL, protocol TEXT NOT NULL, username TEXT NOT NULL, enabled INTEGER NOT NULL, tried INTEGER NOT NULL DEFAULT 0, issue TEXT,
      PRIMARY KEY (device, protocol, username)
    );
  `);
  return db;
}

function policyPath() {
  const eventsPath = getConfig().dashboard.dbPath;
  return eventsPath === ":memory:" ? eventsPath : `${eventsPath}.portal-access.db`;
}
async function database() {
  const path = policyPath();
  let store = stores.get(path);
  if (!store) {
    store = open(path).catch((error: unknown) => {
      stores.delete(path);
      throw error;
    });
    stores.set(path, store);
  }
  return store;
}

/** A recycled username must not inherit another principal's VPN key, session or reports. */
export async function portalRadiusAccounts(device: string, username?: string) {
  const rows = await listProxyRadiusAccounts(createContext(undefined, device), username, true);
  const db = await database();
  return db
    .transaction(() => {
      const remember = db.query("INSERT OR IGNORE INTO portal_principals VALUES(?,?,?)");
      const find = db.query<{ account_id: string }, [string, string]>(
        "SELECT account_id FROM portal_principals WHERE device=? AND username=?",
      );
      return rows.map(({ username: name, globalDisabled, id }) => {
        if (!id) throw new DashboardInputError(502, "User Manager did not identify this account.");
        remember.run(device, name, id);
        const identityChanged = find.get(device, name)?.account_id !== id;
        return {
          username: name,
          globalDisabled: globalDisabled || identityChanged,
          ...(identityChanged ? { identityChanged: true } : {}),
        };
      });
    })
    .immediate();
}

/** Bind a private gateway credential to the previously verified User Manager principal. */
export async function portalPasskeySubject(device: string, username: string): Promise<string> {
  const db = await database();
  const principal = db
    .query<{ account_id: string }, [string, string]>(
      "SELECT account_id FROM portal_principals WHERE device=? AND username=?",
    )
    .get(device, username);
  if (!principal) throw new DashboardInputError(403, "Unknown portal principal.");
  return createHash("sha256")
    .update(JSON.stringify([device, username, principal.account_id]))
    .digest("hex");
}

function readRule(db: Database, { device, protocol }: Key) {
  const row = db
    .query<StoreRow, [string, string]>(
      "SELECT enabled, default_allow, revision, adopted FROM portal_rules WHERE device=? AND protocol=?",
    )
    .get(device, protocol);
  return {
    adopted: !!row?.adopted,
    enabled: !!row?.enabled,
    defaultAllow: !!row?.default_allow,
    revision: row?.revision ?? 0,
  };
}

export async function readPortalAccess(
  device: string,
  username: string,
): Promise<Record<PortalProtocol, boolean>> {
  const db = await database();
  const values = db
    .query<{ protocol: PortalProtocol; allowed: number }, [string, string]>(`
    SELECT r.protocol, (r.enabled AND COALESCE(e.rule='allow', r.default_allow)) AS allowed
    FROM portal_rules r LEFT JOIN portal_exceptions e ON
    e.device=r.device AND e.protocol=r.protocol AND e.username=? WHERE r.device=?
  `)
    .all(username, device);
  const permissions: Record<PortalProtocol, boolean> = {
    openvpn: false,
    wireguard: false,
    mtproxy: false,
    whatsapp: false,
    socks5: false,
  };
  for (const row of values) permissions[row.protocol] = !!row.allowed;
  return permissions;
}

export async function portalPolicySnapshot(key: Key) {
  const db = await database();
  return db.transaction(() => ({
    ...readRule(db, key),
    overrides: db
      .query<Override, [string, string]>(
        "SELECT username,rule FROM portal_exceptions WHERE device=? AND protocol=? ORDER BY username",
      )
      .all(key.device, key.protocol),
    pending: db
      .query<Pending, [string, string]>(
        "SELECT username,enabled,issue FROM portal_relay_updates WHERE device=? AND protocol=? ORDER BY tried,username",
      )
      .all(key.device, key.protocol),
  }))();
}

type Account = { username: string; globalDisabled: boolean; identityChanged?: boolean };

/** Bind a column confirmation to this device's complete directory, regardless of RouterOS row order. */
export function portalInventoryRevision(device: string, accounts: Account[]): string {
  const identities = accounts
    .map((a) => JSON.stringify([a.username, a.globalDisabled, !!a.identityChanged]))
    .toSorted();
  return createHash("sha256")
    .update(JSON.stringify([device, identities]))
    .digest("hex");
}
function enqueue(db: Database, key: Key, accounts: Account[], only?: string) {
  const { device, protocol } = key;
  const rule = readRule(db, key);
  const old = new Map(
    db
      .query<Pending, [string, string]>(
        "SELECT username,enabled FROM portal_targets WHERE device=? AND protocol=?",
      )
      .all(device, protocol)
      .map((r) => [r.username, r.enabled]),
  );
  const overrides = new Map(
    db
      .query<Override, [string, string]>(
        "SELECT username,rule FROM portal_exceptions WHERE device=? AND protocol=?",
      )
      .all(device, protocol)
      .map((r) => [r.username, r.rule]),
  );
  const names = new Map(accounts.map((a) => [a.username, !a.globalDisabled]));
  for (const username of new Set([...old.keys(), ...names.keys()])) {
    if (only && only !== username) continue;
    if (!rule.adopted && !overrides.has(username) && !old.has(username)) continue;
    const enabled = Number(
      !!names.get(username) && portalAllows(rule, overrides.get(username) ?? "inherit"),
    );
    if (old.get(username) === enabled) continue;
    db.query("INSERT OR REPLACE INTO portal_targets VALUES(?,?,?,?)").run(
      device,
      protocol,
      username,
      enabled,
    );
    if (protocol === "mtproxy" && enabled) {
      // These grants affect future requests. Neither protocol needs a new gateway credential here.
      db.query("DELETE FROM portal_relay_updates WHERE device=? AND protocol=? AND username=?").run(
        device,
        protocol,
        username,
      );
    } else {
      db.query(
        "INSERT OR REPLACE INTO portal_relay_updates(device,protocol,username,enabled) VALUES(?,?,?,?)",
      ).run(device, protocol, username, enabled);
    }
  }
}

/** Commit the portal decision and its outstanding relay writes together, so failed revocations can be retried. */
export async function commitPortalPolicy(
  device: string,
  input: PortalPolicyEdit,
  accounts: Account[],
) {
  const db = await database();
  const { protocol } = input;
  return db
    .transaction(() => {
      const current = readRule(db, { device, protocol });
      if (current.revision !== input.revision)
        throw new DashboardInputError(409, "The access policy changed. Refresh and retry.");
      let enabled = input.scope === "global" ? input.enabled : current.enabled;
      let bulkAccounts: Account[] = [];
      if (input.scope === "bulk") {
        if (portalInventoryRevision(device, accounts) !== input.inventoryRevision)
          throw new DashboardInputError(409, "The RADIUS account list changed. Refresh and retry.");
        bulkAccounts = accounts.filter(
          (a) => !a.identityChanged && (input.rule === "block" || !a.globalDisabled),
        );
        if (!bulkAccounts.length)
          throw new DashboardInputError(409, "No eligible RADIUS accounts for this change.");
        if (input.rule === "allow" && !enabled) {
          if (!input.enableIfOff)
            throw new DashboardInputError(
              409,
              "Confirm enabling this protocol before granting access.",
            );
          enabled = true;
        }
      }
      if (
        input.scope === "user" &&
        input.rule === "allow" &&
        accounts.some((account) => account.username === input.username && account.identityChanged)
      )
        throw new DashboardInputError(
          409,
          "The original RADIUS account was replaced. Use a unique username for the new account.",
        );
      if (
        input.scope === "user" &&
        !accounts.some((account) => account.username === input.username)
      )
        throw new DashboardInputError(404, "User Manager account no longer exists.");
      db.query("INSERT OR REPLACE INTO portal_rules VALUES(?,?,?,?,?,?)").run(
        device,
        protocol,
        Number(enabled),
        Number(input.scope === "global" ? input.defaultAllow : current.defaultAllow),
        current.revision + 1,
        Number(input.scope === "global" || current.adopted),
      );
      if (input.scope === "bulk") {
        const save = db.query("INSERT OR REPLACE INTO portal_exceptions VALUES(?,?,?,?)");
        for (const { username } of bulkAccounts) save.run(device, protocol, username, input.rule);
      } else if (input.scope === "user") {
        if (input.rule === "inherit")
          db.query(
            "DELETE FROM portal_exceptions WHERE device=? AND protocol=? AND username=?",
          ).run(device, protocol, input.username);
        else
          db.query("INSERT OR REPLACE INTO portal_exceptions VALUES(?,?,?,?)").run(
            device,
            protocol,
            input.username,
            input.rule,
          );
      }
      enqueue(
        db,
        { device, protocol },
        accounts,
        input.scope === "user" ? input.username : undefined,
      );
      if (input.scope === "bulk") {
        return {
          affected: bulkAccounts.length,
          skipped: accounts.length - bulkAccounts.length,
          skippedReplaced: accounts.filter((a) => a.identityChanged).length,
          skippedDisabled:
            input.rule === "allow"
              ? accounts.filter((a) => !a.identityChanged && a.globalDisabled).length
              : 0,
        };
      }
    })
    .immediate();
}

export async function discoverPortalAccounts(key: Key, accounts: Account[]) {
  const db = await database();
  db.transaction(() => enqueue(db, key, accounts)).immediate();
}

export async function managedPortalRules() {
  const db = await database();
  return db.query<Key, []>("SELECT device,protocol FROM portal_rules").all();
}

export async function confirmPortalRelayUpdate(key: Key, username: string, enabled: number) {
  const db = await database();
  db.transaction(() => {
    db.query(
      "DELETE FROM portal_relay_updates WHERE device=? AND protocol=? AND username=? AND enabled=?",
    ).run(key.device, key.protocol, username, enabled);
    // Two dashboard processes can finish relay writes in the reverse of their policy revisions.
    // Restore the newer target to the queue even if its worker has already acknowledged it.
    db.query(`INSERT OR IGNORE INTO portal_relay_updates(device,protocol,username,enabled)
      SELECT device,protocol,username,enabled FROM portal_targets
      WHERE device=? AND protocol=? AND username=? AND enabled!=?`).run(
      key.device,
      key.protocol,
      username,
      enabled,
    );
  }).immediate();
}

/** Requeue a native setting changed outside the portal, without adopting unmanaged users. */
export async function detectGatewayDrift(key: Key, observed: Map<string, boolean>) {
  const db = await database();
  db.transaction(() => {
    const targets = db
      .query<Pending, [string, string]>(
        "SELECT username,enabled FROM portal_targets WHERE device=? AND protocol=?",
      )
      .all(key.device, key.protocol);
    for (const row of targets) {
      const current = observed.get(row.username);
      if (
        current === undefined ||
        current === !!row.enabled ||
        (key.protocol === "mtproxy" && row.enabled)
      )
        continue;
      db.query(
        "INSERT OR IGNORE INTO portal_relay_updates(device,protocol,username,enabled) VALUES(?,?,?,?)",
      ).run(key.device, key.protocol, row.username, row.enabled);
    }
  }).immediate();
}

export async function delayPortalRelayUpdate(key: Key, username: string, reason: string) {
  const db = await database();
  db.query(
    "UPDATE portal_relay_updates SET tried=?,issue=? WHERE device=? AND protocol=? AND username=?",
  ).run(Date.now(), reason.slice(0, 250), key.device, key.protocol, username);
}

/** Legacy management pages remain available until a router or account adopts central policy. */
export async function nativePortalDecision(
  device: string,
  protocol: PortalProtocol,
  username: string,
): Promise<boolean | undefined> {
  const path = policyPath();
  if (!stores.has(path) && !existsSync(path)) return;
  const db = await database();
  const row = db
    .query<{ allowed: number }, [string, string, string]>(`
    SELECT (p.enabled AND COALESCE(e.rule='allow',p.default_allow)) AS allowed
    FROM portal_rules p LEFT JOIN portal_exceptions e ON e.device=p.device AND e.protocol=p.protocol AND e.username=?
    WHERE p.device=? AND p.protocol=? AND (p.adopted OR e.username IS NOT NULL)
  `)
    .get(username, device, protocol);
  return row ? !!row.allowed : undefined;
}
