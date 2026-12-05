import { observeWireguardInterval } from "../observability/portal-wireguard-history";
import { isIP } from "node:net";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { createContext } from "../core/context";
import { parseAccountingUptimeSeconds } from "../core/openvpn-analytics";
import { Cmd, looksLikeError } from "../core/routeros";
import { getDevice } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { isExpired, readUserComment } from "../core/wireguard-portal";
import { getSafeModeManager } from "../ssh/safe-mode";
import { AccountError, assertAccount, withAccountDb } from "./account-storage";

const peerRow = z.object({
  ".id": z.string().regex(/^\*[0-9A-Fa-f]+$/),
  "public-key": z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
  comment: z.string().optional().default(""),
  disabled: z.boolean(),
  rx: z.coerce.number().int().nonnegative().optional(),
  tx: z.coerce.number().int().nonnegative().optional(),
  "last-handshake": z.string().optional(),
  "current-endpoint-address": z.string().optional(),
});
const queryPeers = async (device: string, peer?: string) => {
  assertDeviceAccess([device], "list_wireguard_users", "READ");
  const ctx = createContext(undefined, device);
  const fields = "public-key,comment,disabled,rx,tx,last-handshake,current-endpoint-address";
  const list = new Cmd("/interface wireguard peers print as-value").raw(`proplist=${fields}`);
  if (peer) list.raw("where").set("public-key", peer);
  const data = await executeMikrotikCommand(
    `:put [:serialize to=json options=json.no-string-conversion value=[${list.build()}]]`,
    { ...ctx, risk: "READ" },
    { maxMs: 10000 },
  );
  if (data.length > 2_000_000)
    throw new AccountError(503, "WireGuard peer inventory is unavailable.");
  return z.array(peerRow).max(4096).parse(JSON.parse(data));
};

function ownsPeer(row: z.infer<typeof peerRow>, name: string) {
  return readUserComment(row.comment)?.user === name;
}

function checkedPeer(
  rows: z.infer<typeof peerRow>[],
  key: string,
  name: string,
  checkExpiry: boolean,
) {
  const row = rows[0];
  if (rows.length !== 1 || !row || row["public-key"] !== key || !ownsPeer(row, name))
    throw new AccountError(
      409,
      "The assigned client key must match exactly one WireGuard peer tagged for this account.",
    );
  if (
    checkExpiry &&
    isExpired(readUserComment(row.comment)?.expires, new Date().toISOString().slice(0, 10))
  )
    throw new AccountError(409, "The assigned WireGuard peer has expired.");
  return row;
}

export async function assertDownloadablePeer(device: string, user: string, key: string) {
  const row = checkedPeer(await queryPeers(device, key), key, user, true);
  if (row.disabled) throw new AccountError(403, "The assigned WireGuard peer is disabled.");
}

export async function syncVerifiedPeer(
  device: string,
  name: string,
  key: string,
  enabled: boolean,
  allowMissing = false,
) {
  const target = getDevice(device);
  const allowed = () => {
    if (getDevice(device) !== target || getSafeModeManager(device).isActive)
      throw new AccountError(409, "Cannot update WireGuard during a router or Safe Mode change.");
    assertDeviceAccess(
      [device],
      enabled ? "enable_wireguard_peer" : "disable_wireguard_peer",
      "WRITE_IDEMPOTENT",
    );
  };
  const rows = await queryPeers(device, key);
  if (rows.length === 0 && !enabled && allowMissing) return; // A removed peer is already inaccessible.
  const row = checkedPeer(rows, key, name, enabled);
  if (enabled) {
    const { resourceDb, resourceStoreMayExist } = await import("./resource-store");
    if (
      resourceStoreMayExist() &&
      (await resourceDb((db) =>
        db
          .query(
            "SELECT 1 FROM portal_resource WHERE device=? AND protocol='wireguard' AND identity=? AND state IN ('revoking','revoked','expired') LIMIT 1",
          )
          .get(device, key),
      ))
    )
      throw new AccountError(409, "This WireGuard public key has been retired. Assign a new peer.");
  }
  if (row.disabled === !enabled) return;
  allowed();
  const match = new Cmd("/interface wireguard peers find where")
    .set(".id", row[".id"])
    .raw("and")
    .set("public-key", key)
    .raw("and")
    .set("comment", row.comment)
    .build();
  const result = await executeMikrotikCommand(
    `{ :local ids [${match}]; :if ([:len $ids] != 1) do={ :error "Peer changed" }; /interface wireguard peers ${enabled ? "enable" : "disable"} $ids }`,
    { ...createContext(undefined, device), risk: "WRITE_IDEMPOTENT" },
  );
  if (looksLikeError(result))
    throw new AccountError(502, "The router did not confirm the WireGuard policy change.");
  allowed();
  const fresh = await queryPeers(device, key);
  if (fresh.length !== 1 || !ownsPeer(fresh[0]!, name) || fresh[0]!.disabled !== !enabled)
    throw new AccountError(502, "WireGuard peer state could not be verified.");
}

const queues = new Map<string, Promise<void>>();
export async function withPeerChange<T>(device: string, fn: () => Promise<T>): Promise<T> {
  const previous = queues.get(device) ?? Promise.resolve();
  const result = previous.then(fn);
  const next = result.then(
    () => {},
    () => {},
  );
  queues.set(device, next);
  try {
    return await result;
  } finally {
    if (queues.get(device) === next) queues.delete(device);
  }
}

export async function syncAccountWireGuardPeer(device: string, username: string, enabled: boolean) {
  assertAccount(username);
  await withPeerChange(device, async () => {
    const row = await withAccountDb((db) =>
      db
        .query<{ peer: string }, [string, string]>(
          "SELECT peer FROM portal_vpn_profile WHERE device=? AND username=? AND protocol='wireguard'",
        )
        .get(device, username),
    );
    if (row) await syncVerifiedPeer(device, username, row.peer, enabled, !enabled);
  });
}

const dayMs = 86_400_000;
const pollMs = 30_000;

export function startAccountWireguardSampler(device: string) {
  let stopped = false;
  let busy = false;
  const tick = async () => {
    if (stopped || busy || getSafeModeManager(device).isActive) return;
    busy = true;
    try {
      const target = getDevice(device);
      const hasPeers = await withAccountDb(
        (db) =>
          !!db
            .query(
              "SELECT 1 FROM portal_vpn_profile WHERE device=? AND protocol='wireguard' LIMIT 1",
            )
            .get(device),
      );
      if (!hasPeers || stopped) return;
      const peers = await queryPeers(device);
      const byKey = new Map<string, (typeof peers)[number] | null>();
      for (const peer of peers) {
        const key = peer["public-key"];
        byKey.set(key, byKey.has(key) ? null : peer);
      }
      const at = Date.now();
      if (stopped || getDevice(device) !== target) return;
      await withAccountDb((db) =>
        db
          .transaction(() => {
            const owners = db
              .query<{ username: string; peer: string }, [string]>(
                "SELECT username,peer FROM portal_vpn_profile WHERE device=? AND protocol='wireguard'",
              )
              .all(device);
            for (const { username, peer } of owners) {
              const row = byKey.get(peer);
              if (
                !row ||
                !ownsPeer(row, username) ||
                row.rx === undefined ||
                row.tx === undefined
              ) {
                observeWireguardInterval(
                  db,
                  { device, username, peer },
                  { at, active: false, ip: null, down: 0, up: 0, contiguous: false },
                );
                db.query("DELETE FROM portal_wg_presence WHERE device=? AND username=?").run(
                  device,
                  username,
                );
                continue;
              }
              const age = parseAccountingUptimeSeconds(row["last-handshake"] ?? null);
              const ip = row["current-endpoint-address"] ?? "";
              const old = db
                .query<{ seen: number; up: number; down: number }, [string, string, string]>(
                  "SELECT seen,up,down FROM portal_wg_presence WHERE device=? AND username=? AND peer=?",
                )
                .get(device, username, peer);
              if (old && old.seen >= at) continue;
              const day = Math.floor(at / dayMs) * dayMs;
              const recent = old && at - old.seen < 3 * pollMs;
              const up = recent ? Math.max(0, row.rx - old.up) : 0;
              const down = recent ? Math.max(0, row.tx - old.down) : 0;
              db.query(`INSERT INTO portal_wg_usage VALUES(?,?,?,?,?) ON CONFLICT(device,username,day)
            DO UPDATE SET up=up+excluded.up,down=down+excluded.down`).run(
                device,
                username,
                day,
                up,
                down,
              );
              const online = !row.disabled && !!ip && age !== null && age <= 180;
              const endpoint = isIP(ip) ? ip : null;
              observeWireguardInterval(
                db,
                { device, username, peer },
                {
                  at,
                  active: online,
                  ip: endpoint,
                  down,
                  up,
                  contiguous: !!recent && row.rx >= old.up && row.tx >= old.down,
                },
              );
              db.query("INSERT OR REPLACE INTO portal_wg_presence VALUES(?,?,?,?,?,?,?,?)").run(
                device,
                username,
                peer,
                at,
                Number(online),
                endpoint,
                row.rx,
                row.tx,
              );
            }
            db.query("DELETE FROM portal_wg_interval WHERE device=? AND lastSeen<?").run(
              device,
              at - 90 * dayMs,
            );
            db.query("DELETE FROM portal_wg_usage WHERE day<?").run(
              Math.floor(at / dayMs) * dayMs - 90 * dayMs,
            );
          })
          .immediate(),
      );
    } catch {
      /* A missing observation ages out without inventing traffic. */
    } finally {
      busy = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), pollMs);
  timer.unref();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

export async function accountWireguardUsage(
  device: string,
  username: string,
  from: number,
  now: number,
) {
  assertAccount(username);
  return withAccountDb((db) => ({
    series: db
      .query<
        { ts: number; uploadBytes: number; downloadBytes: number },
        [string, string, number, number]
      >(
        "SELECT day ts,up uploadBytes,down downloadBytes FROM portal_wg_usage WHERE device=? AND username=? AND day BETWEEN ? AND ? ORDER BY day",
      )
      .all(device, username, from, now),
    presence: db
      .query<{ ip: string | null; down: number; up: number }, [string, string, number]>(
        "SELECT ip,down,up FROM portal_wg_presence WHERE device=? AND username=? AND active=1 AND seen>=?",
      )
      .get(device, username, now - 3 * pollMs),
  }));
}
