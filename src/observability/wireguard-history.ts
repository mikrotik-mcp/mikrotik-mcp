import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { executeMikrotikCommand } from "../core/connector";
import { createContext } from "../core/context";
import { getConfig } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { looksLikeError } from "../core/routeros";
import { parseRecords, parseSize } from "../core/routeros-parse";
import { readUserComment } from "../core/wireguard-portal";
import { getSafeModeManager } from "../ssh/safe-mode";

const hour = 3600000;
const day = 24 * hour;
const interval = 60000;

export async function readPeerRows(device: string, inventory = false) {
  assertDeviceAccess([device], "list_wireguard_users", "READ");
  const ctx = createContext(undefined, device);
  ctx.risk = "READ";
  const fields = `interface,public-key,comment,rx,tx${
    inventory ? ",name,allowed-address,disabled,last-handshake" : ""
  }`;
  const output = await executeMikrotikCommand(
    `:put [:serialize to=json options=json.no-string-conversion value=[/interface wireguard peers print as-value proplist=${fields}]]`,
    ctx,
    { maxMs: 10000 },
  ).catch((error: unknown) => {
    if (/bad command name serialize|syntax error|expected end of command/i.test(String(error)))
      return "";
    throw error;
  });
  let rows: Record<string, string | number | boolean>[];
  if (output.trim().startsWith("[")) rows = JSON.parse(output);
  else {
    const detail = await executeMikrotikCommand(
      `/interface wireguard peers print detail proplist=${fields}`,
      ctx,
      { maxMs: 10000 },
    );
    if (looksLikeError(detail)) throw new Error("Cannot read WireGuard peers");
    rows = parseRecords(detail).rows;
  }
  return rows.map((row) => {
    const tag = readUserComment(String(row.comment ?? ""));
    // RouterOS IDs can be reused. Keep key material out of responses and storage.
    const id = row["public-key"]
      ? createHash("sha256")
          .update(JSON.stringify([device, row.interface, row["public-key"], tag?.user ?? null]))
          .digest("hex")
      : null;
    return {
      row,
      tag,
      id,
      rx: parseSize(String(row.rx ?? "")) ?? null,
      tx: parseSize(String(row.tx ?? "")) ?? null,
    };
  });
}

type Counter = { id: string | null; rx: number | null; tx: number | null; managed: boolean };
type Point = { bucket: number; rx: number; tx: number; samples: number };

export class WireguardHistory {
  private previous = new Map<string, { at: number; peers: Map<string, Counter> }>();
  constructor(private db: Database) {
    db.run(`CREATE TABLE IF NOT EXISTS usage(device TEXT, peer TEXT, managed INTEGER, ts INTEGER, rx INTEGER, tx INTEGER, samples INTEGER, PRIMARY KEY(device,peer,ts));
      CREATE INDEX IF NOT EXISTS usage_time ON usage(ts);`);
  }
  record(device: string, at: number, peers: Counter[]) {
    const previous = this.previous.get(device);
    if (previous && previous.at >= at) return;
    const current = new Map<string, Counter>();
    this.db.transaction(() => {
      this.db.query("DELETE FROM usage WHERE ts < ?").run(Math.floor(at / day) * day - 29 * day);
      for (const p of peers) {
        if (!p.id) continue;
        current.set(p.id, p);
        const old = previous?.peers.get(p.id);
        if (
          !previous ||
          at - previous.at > 3 * interval ||
          old?.rx == null ||
          old.tx == null ||
          p.rx == null ||
          p.tx == null ||
          p.rx < old.rx ||
          p.tx < old.tx
        )
          continue;
        this.db
          .query(`INSERT INTO usage VALUES(?,?,?,?,?,?,1) ON CONFLICT(device,peer,ts)
          DO UPDATE SET rx=rx+excluded.rx,tx=tx+excluded.tx,samples=samples+1`)
          .run(
            device,
            p.id,
            Number(p.managed),
            Math.floor(at / hour) * hour,
            p.rx - old.rx,
            p.tx - old.tx,
          );
      }
    })();
    this.previous.set(device, { at, peers: current });
  }
  read(device: string, id: string, days: number, managedOnly: boolean, to = Date.now()) {
    const bucketMs = days === 1 ? hour : day;
    const from = Math.floor(to / bucketMs) * bucketMs - (days === 1 ? 23 : days - 1) * bucketMs;
    const series = this.db
      .query<Point, [number, number, string, string, number, number, number]>(
        `SELECT (ts / ?) * ? AS bucket, SUM(rx) rx,SUM(tx) tx,SUM(samples) samples FROM usage
       WHERE device=? AND peer=? AND ts BETWEEN ? AND ? AND managed>=? GROUP BY bucket ORDER BY bucket`,
      )
      .all(bucketMs, bucketMs, device, id, from, to, Number(managedOnly));
    return { from, to, bucketMs, series };
  }
  close() {
    this.db.close();
  }
}
export async function startWireguardHistory(path: string) {
  const { Database } = await import("bun:sqlite");
  const history = new WireguardHistory(new Database(path, { create: true }));
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  const tick = async () => {
    for (const [device, config] of Object.entries(getConfig().devices)) {
      if (stopped) return;
      if (config.disabled || config.mac || getSafeModeManager(device).isActive) continue;
      try {
        let managedOnly = false;
        try {
          assertDeviceAccess([device], "list_wireguard_peers", "READ");
        } catch {
          managedOnly = true;
        }
        const rows = await readPeerRows(device);
        if (stopped) return;
        history.record(
          device,
          Date.now(),
          rows
            .filter((p) => !managedOnly || p.tag)
            .map(({ id, rx, tx, tag }) => ({ id, rx, tx, managed: !!tag })),
        );
      } catch {
        /* A failed poll leaves a gap. Never substitute zero counters. */
      }
    }
    if (!stopped) timer = setTimeout(() => void tick(), interval);
  };
  void tick();
  return {
    history,
    stop() {
      stopped = true;
      clearTimeout(timer);
      history.close();
    },
  };
}
