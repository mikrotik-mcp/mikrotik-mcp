import type { Database } from "bun:sqlite";
import { z } from "zod";

export class RelationError extends Error {}

const name = z.string().trim().min(1).max(200);
const instant = z
  .union([z.number().int().min(0).max(8640000000000000), z.iso.datetime({ offset: true })])
  .describe("Unix milliseconds or ISO 8601 with timezone");
const edge = { from: name, relationType: name, to: name };
const provenance = {
  changeRef: name.optional().describe("Ticket, commit or configuration change ID"),
  reason: z.string().trim().min(1).max(1000).optional(),
};
export const NewRelation = z.strictObject({
  ...edge,
  ...provenance,
  validFrom: instant.optional(),
});
export const Retire = z.strictObject({
  ...edge,
  ...provenance,
  effectiveAt: instant.optional().describe("End of validity, defaults to now"),
  expectedId: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Version ID from memory_relation_history for stale edit protection"),
});
export const Replace = Retire.extend({
  newTo: name.describe("Existing replacement target entity"),
});
const page = {
  entityName: name.optional(),
  relationType: name.optional(),
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(500).optional(),
};
export const History = z.strictObject({ ...page, from: name.optional(), to: name.optional() });
export const GraphAt = z.strictObject({ ...page, at: instant });
export const GraphDiff = z.strictObject({ ...page, before: instant, after: instant });

type Key = Pick<z.infer<typeof NewRelation>, "from" | "to" | "relationType">;
export type RelationVersion = Key & {
  id: number;
  createdAt: number;
  validFrom: number;
  validTo: number | null;
  changeRef: string | null;
  reason: string | null;
  closedAt: number | null;
  endChangeRef: string | null;
  endReason: string | null;
};

/** Valid time is supplied by the operator. Recorded time is always the host clock. */
export function timestamp(value: string | number, now = Date.now()) {
  const t = typeof value === "string" ? Date.parse(value) : value;
  if (!Number.isSafeInteger(t) || t < 0 || t > now)
    throw new RelationError("Use a valid time between the Unix epoch and now.");
  return t;
}

/** Keep all existing graph consumers on the active table, including scoped recall and insights. */
export function migrateRelations(db: Database) {
  if (!db.query("SELECT 1 FROM pragma_table_info('relations') WHERE name='valid_from'").get()) {
    db.run("ALTER TABLE relations ADD COLUMN valid_from INTEGER");
    db.run("ALTER TABLE relations ADD COLUMN change_ref TEXT");
    db.run("ALTER TABLE relations ADD COLUMN reason TEXT");
    db.run("UPDATE relations SET valid_from=created_at");
  }
  db.run(`CREATE TABLE IF NOT EXISTS relation_history (
    id INTEGER PRIMARY KEY, from_entity TEXT NOT NULL REFERENCES entities(name) ON DELETE CASCADE,
    to_entity TEXT NOT NULL REFERENCES entities(name) ON DELETE CASCADE, relation_type TEXT NOT NULL,
    created_at INTEGER NOT NULL, valid_from INTEGER NOT NULL, change_ref TEXT, reason TEXT,
    valid_to INTEGER NOT NULL CHECK(valid_to >= valid_from),closed_at INTEGER NOT NULL,
    end_change_ref TEXT,end_reason TEXT)`);
  db.run(
    "CREATE INDEX IF NOT EXISTS idx_history_from ON relation_history(from_entity,relation_type,to_entity,valid_to)",
  );
  db.run("CREATE INDEX IF NOT EXISTS idx_history_to ON relation_history(to_entity,valid_to)");
  db.run(`CREATE VIEW IF NOT EXISTS relation_versions AS
    SELECT id,from_entity AS "from",to_entity AS "to",relation_type AS relationType,created_at AS createdAt,
    coalesce(valid_from,created_at) AS validFrom,change_ref AS changeRef,reason,
    NULL AS validTo,NULL AS closedAt,NULL AS endChangeRef,NULL AS endReason FROM relations
    UNION ALL SELECT id,from_entity,to_entity,relation_type,created_at,valid_from,change_ref,reason,
      valid_to,closed_at,end_change_ref,end_reason FROM relation_history`);
}

const keyArgs = (r: Key) => [r.from, r.to, r.relationType];
const activeKey = "from_entity=? AND to_entity=? AND relation_type=?";
const validAt = "validFrom<=? AND (validTo IS NULL OR validTo>?)";

/** Changes to the active graph, its history and the activity log commit together. */
export class Dependencies {
  constructor(
    private db: Database,
    private log: (action: string, subject: string, detail: unknown) => void,
  ) {}

  private insert(r: z.infer<typeof NewRelation>, now: number) {
    const start = timestamp(r.validFrom ?? now, now);
    if (
      this.db
        .query(`SELECT 1 FROM relation_history WHERE ${activeKey} AND valid_to>? LIMIT 1`)
        .get(...keyArgs(r), start)
    )
      throw new RelationError("Start overlaps a previous version of this relation.");
    const result = this.db
      .query(`INSERT OR IGNORE INTO relations
      (from_entity,to_entity,relation_type,created_at,valid_from,change_ref,reason)
      SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM entities WHERE name=?) AND EXISTS(SELECT 1 FROM entities WHERE name=?)`)
      .run(...keyArgs(r), now, start, r.changeRef ?? null, r.reason ?? null, r.from, r.to);
    return result.changes ? Number(result.lastInsertRowid) : null;
  }

  create(rows: z.infer<typeof NewRelation>[]) {
    return this.db
      .transaction(() => {
        const now = Date.now();
        const created = rows
          .filter((r) => this.insert(r, now) !== null)
          .map(({ from, to, relationType }) => ({ from, to, relationType, createdAt: now }));
        if (created.length)
          this.log(
            "create_relation",
            created.map((r) => `${r.from} -[${r.relationType}]-> ${r.to}`).join(", "),
            { count: created.length },
          );
        return created;
      })
      .immediate();
  }

  change(input: z.infer<typeof Retire> | z.infer<typeof Replace>) {
    const r: z.infer<typeof Retire> & { newTo?: string } =
      "newTo" in input ? Replace.parse(input) : Retire.parse(input);
    return this.db
      .transaction(() => {
        const now = Date.now(),
          end = timestamp(r.effectiveAt ?? now, now);
        const old = this.db
          .query(
            `SELECT id,coalesce(valid_from,created_at) AS start FROM relations WHERE ${activeKey}`,
          )
          .get(...keyArgs(r)) as { id: number; start: number } | null;
        if (!old || (r.expectedId !== undefined && r.expectedId !== old.id))
          throw new RelationError("Active relation changed since last read. Refresh history.");
        if (end < old.start) throw new RelationError("End precedes the start of this relation.");
        this.db
          .query(`INSERT INTO relation_history
        SELECT id,from_entity,to_entity,relation_type,created_at,coalesce(valid_from,created_at),change_ref,reason,?,?,?,?
        FROM relations WHERE id=?`)
          .run(end, now, r.changeRef ?? null, r.reason ?? null, old.id);
        this.db.query("DELETE FROM relations WHERE id=?").run(old.id);
        let newId = null;
        if (r.newTo !== undefined) {
          if (r.newTo === r.to) throw new RelationError("Choose a different target.");
          newId = this.insert({ ...r, to: r.newTo, validFrom: end }, now);
          if (newId === null)
            throw new RelationError("Replacement target not found or relation already exists.");
        }
        const result = { retiredId: old.id, newId, effectiveAt: end, recordedAt: now };
        this.log(newId ? "replace_relation" : "retire_relation", r.from, { ...r, ...result });
        return result;
      })
      .immediate();
  }

  private read(q: z.infer<typeof History>, filter = "1", values: number[] = []) {
    const conditions = [filter],
      args: (string | number)[] = [...values];
    if (q.entityName) {
      conditions.push('("from"=? OR "to"=?)');
      args.push(q.entityName, q.entityName);
    }
    for (const field of ["from", "to", "relationType"] as const) {
      if (q[field]) {
        conditions.push(`"${field}"=?`);
        args.push(q[field]);
      }
    }
    const limit = q.limit ?? 100,
      offset = q.offset ?? 0;
    const rows = this.db
      .query(`SELECT * FROM relation_versions WHERE ${conditions.join(" AND ")}
      ORDER BY validFrom DESC,id DESC LIMIT ? OFFSET ?`)
      .all(...args, limit + 1, offset) as RelationVersion[];
    return {
      relations: rows.slice(0, limit),
      nextOffset: rows.length > limit ? offset + limit : null,
    };
  }

  /** Complete, ordered target sets for comparison; never compare a truncated page. */
  targets(from: string, relationType: string, at: number) {
    const rows = this.db
      .query(
        `SELECT "to" AS target FROM relation_versions WHERE "from"=? AND relationType=? AND ${validAt} ORDER BY "to" LIMIT 501`,
      )
      .all(from, relationType, at, at) as { target: string }[];
    if (rows.length > 500) throw new RelationError("Too many targets for a complete comparison.");
    return rows.map((r) => r.target);
  }

  history(input: z.infer<typeof History>) {
    return this.read(History.parse(input));
  }

  /** Only endpoints are projected. Current observation text must not leak into a past graph. */
  snapshot(input: z.infer<typeof GraphAt>) {
    const q = GraphAt.parse(input),
      at = timestamp(q.at);
    const result = this.read(q, validAt, [at, at]);
    return {
      ...result,
      at,
      entities: [...new Set(result.relations.flatMap((r) => [r.from, r.to]))],
    };
  }

  diff(input: z.infer<typeof GraphDiff>) {
    const q = GraphDiff.parse(input),
      before = timestamp(q.before),
      after = timestamp(q.after);
    if (before > after) throw new RelationError("Before must not follow after.");
    const { relations, nextOffset } = this.read(q, `(${validAt}) <> (${validAt})`, [
      before,
      before,
      after,
      after,
    ]);
    return {
      before,
      after,
      added: relations.filter((r) => r.validFrom > before),
      removed: relations.filter((r) => r.validFrom <= before),
      nextOffset,
    };
  }
}
