import { createHash } from "node:crypto";
import { AccountError } from "./account-storage";
import { resourceDb, resourceStoreMayExist } from "./resource-store";
export function telegramResourceName(device: string, id: string) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))
    throw new AccountError(400, "Invalid connection reference.");
  return `pa-${createHash("sha256").update(device).digest("hex").slice(0, 12)}-${id}`;
}
export function telegramOwners(device: string, username?: string, activeOnly = false) {
  if (!resourceStoreMayExist()) return Promise.resolve(new Map<string, string>());
  return resourceDb((db) => {
    const rows = db
      .query<{ id: string; username: string }, [string, string | null, string | null]>(
        `SELECT id,username FROM portal_resource WHERE device=? AND protocol='mtproxy' AND legacy=0 AND (? IS NULL OR username=?) ${activeOnly ? "AND state IN ('provisioning','active','revoking')" : ""}`,
      )
      .all(device, username ?? null, username ?? null);
    return new Map(rows.map((r) => [telegramResourceName(device, r.id), r.username]));
  });
}
type Metric = {
  username: string;
  connections: number;
  activeConnections: number;
  uploadBytes: number;
  downloadBytes: number;
};
// Sum monotonically across native credentials. A deleted series contributes its final observed
// totals. A reset on one key never discards the simultaneous traffic on its owner's other keys.
export function sumTelegramCounters(
  device: string,
  uptime: number,
  rows: Metric[],
  owners: Map<string, string>,
) {
  return resourceDb((db) =>
    db
      .transaction(() => {
        const last = db
          .query<{ uptime: number | null }, [string]>(
            "SELECT max(uptime) AS uptime FROM portal_mt_sample WHERE device=?",
          )
          .get(device);
        if (last?.uptime != null && uptime < last.uptime)
          db.query("DELETE FROM portal_mt_sample WHERE device=?").run(device);
        const write =
          db.query(`INSERT INTO portal_mt_sample VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(device,native) DO UPDATE SET
    lifetimeUp=lifetimeUp+CASE WHEN excluded.uptime<uptime OR excluded.up<up THEN excluded.up ELSE excluded.up-up END,
    lifetimeDown=lifetimeDown+CASE WHEN excluded.uptime<uptime OR excluded.down<down THEN excluded.down ELSE excluded.down-down END,
    lifetimeConnections=lifetimeConnections+CASE WHEN excluded.uptime<uptime OR excluded.connections<connections THEN excluded.connections ELSE excluded.connections-connections END,
    uptime=excluded.uptime,up=excluded.up,down=excluded.down,connections=excluded.connections`);
        const active = new Map<string, number>();
        for (const row of rows) {
          const user = owners.get(row.username) ?? row.username;
          const key = owners.has(row.username) ? row.username : `account:${user}`;
          write.run(
            device,
            key,
            user,
            uptime,
            row.uploadBytes,
            row.downloadBytes,
            row.connections,
            row.uploadBytes,
            row.downloadBytes,
            row.connections,
          );
          active.set(user, (active.get(user) ?? 0) + row.activeConnections);
        }
        const totals = db
          .query<Omit<Metric, "activeConnections">, [string]>(
            "SELECT owner AS username,SUM(lifetimeUp) AS uploadBytes,SUM(lifetimeDown) AS downloadBytes,SUM(lifetimeConnections) AS connections FROM portal_mt_sample WHERE device=? GROUP BY owner",
          )
          .all(device);
        return totals.map((row) => ({ ...row, activeConnections: active.get(row.username) ?? 0 }));
      })
      .immediate(),
  );
}
