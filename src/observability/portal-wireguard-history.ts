import type { Database } from "bun:sqlite";

/** Named peer counters are already attributed at collection time. Only sum within the selected router. */
export function portalWireguardSeries(
  db: Database,
  device: string,
  username: string | null,
  from: number,
  to: number,
) {
  return db
    .query<{ ts: number; downloadBytes: number; uploadBytes: number }, (string | number)[]>(
      `SELECT day ts,SUM(down) downloadBytes,SUM(up) uploadBytes FROM portal_wg_usage
     WHERE device=? AND day BETWEEN ? AND ? ${username === null ? "" : "AND username=?"} GROUP BY day ORDER BY day`,
    )
    .all(device, from, to, ...(username === null ? [] : [username]));
}

export function initializeWireguardHistory(db: Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS portal_wg_interval (
    id INTEGER PRIMARY KEY, device TEXT NOT NULL, username TEXT NOT NULL,peer TEXT NOT NULL,
    ip TEXT, started INTEGER NOT NULL, lastSeen INTEGER NOT NULL, closed INTEGER NOT NULL,
    down INTEGER NOT NULL, up INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS portal_wg_open_interval ON portal_wg_interval(device,username) WHERE closed=0;
    CREATE INDEX IF NOT EXISTS portal_wg_interval_page ON portal_wg_interval(device,username,started DESC);`);
}

/** Record only contiguous observations. A new endpoint, counter baseline or observation gap starts a new interval. */
export function observeWireguardInterval(
  db: Database,
  account: { device: string; username: string; peer: string },
  sample: {
    at: number;
    active: boolean;
    ip: string | null;
    down: number;
    up: number;
    contiguous: boolean;
  },
) {
  const { device, username, peer } = account;
  const { at, active, ip, down, up } = sample;
  if (active && sample.contiguous) {
    const updated = db
      .query(`UPDATE portal_wg_interval SET lastSeen=?,down=down+?,up=up+?
      WHERE device=? AND username=? AND peer=? AND ip IS ? AND closed=0 AND lastSeen<?`)
      .run(at, down, up, device, username, peer, ip, at);
    if (updated.changes) return;
  }
  db.query(
    "UPDATE portal_wg_interval SET closed=1 WHERE device=? AND username=? AND closed=0 AND lastSeen<?",
  ).run(device, username, at);
  if (active)
    db.query(
      `INSERT OR IGNORE INTO portal_wg_interval(device,username,peer,ip,started,lastSeen,closed,down,up) VALUES(?,?,?,?,?,?,0,0,0)`,
    ).run(device, username, peer, ip, at, at);
}
