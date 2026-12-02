import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

export interface ScriptSnapshot {
  name: string;
  source: string;
  comment: string;
  policy: string;
  skipPermissions: boolean;
}
export interface ScriptVersion {
  revision: number;
  time: number;
  script: ScriptSnapshot;
}
const stores = new Map<string, Database>();
export function observeScript(
  path: string,
  device: string,
  id: string,
  script: ScriptSnapshot,
): ScriptVersion[] {
  let db = stores.get(path);
  if (!db) {
    const dir = `${path}.script-history`;
    if (path !== ":memory:") mkdirSync(dir, { recursive: true, mode: 0o700 });
    db = new Database(path === ":memory:" ? path : join(dir, "history.db"), { create: true });
    db.exec(
      "CREATE TABLE IF NOT EXISTS versions (device TEXT, script_id TEXT, revision INTEGER, time INTEGER, body TEXT, PRIMARY KEY(device,script_id,revision))",
    );
    stores.set(path, db);
  }
  const store = db;
  return store
    .transaction(() => {
      const latest = store
        .query<{ revision: number; body: string }, [string, string]>(
          "SELECT revision,body FROM versions WHERE device=? AND script_id=? ORDER BY revision DESC LIMIT 1",
        )
        .get(device, id);
      const body = JSON.stringify(script);
      if (latest?.body !== body)
        store
          .query("INSERT INTO versions VALUES (?,?,?,?,?)")
          .run(device, id, (latest?.revision ?? 0) + 1, Date.now(), body);
      return store
        .query<{ revision: number; time: number; body: string }, [string, string]>(
          "SELECT revision,time,body FROM versions WHERE device=? AND script_id=? ORDER BY revision DESC",
        )
        .all(device, id)
        .map((row) => ({ revision: row.revision, time: row.time, script: JSON.parse(row.body) }));
    })
    .immediate();
}
