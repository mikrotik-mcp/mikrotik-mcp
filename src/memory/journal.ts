import type { Database } from "bun:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { MemoryStore } from "./store";
import { assertMemorySafe, RememberSchema, RecallSchema } from "./knowledge";
import type { RecallInput, MemoryRecall } from "./knowledge";
import { settings, local, installed, dot } from "../embeddings/runtime";

const name = z.string().trim().min(1).max(200);
const goalStates = z.enum(["pending", "in_progress", "blocked", "done", "cancelled"]);
export const Brief = z.strictObject({
  entityName: name,
  limit: z.number().int().min(1).max(30).default(8),
});
export const Prepare = RecallSchema.extend({ entityName: name });
export const GoalFilter = z.strictObject({ entityName: name, status: goalStates.optional() });
export const GoalEdit = z.strictObject({
  entityName: name,
  id: z.string().uuid(),
  expectedRevision: z.number().int().positive(),
  status: goalStates,
});
export const Follow = z.strictObject({
  surfaceId: z.string().uuid(),
  outcome: z.enum(["followed", "missed", "unrelated"]),
  note: z.string().trim().min(1).max(500),
});
const record = z.strictObject({
  type: z.enum([
    "fact",
    "keyed_fact",
    "decision",
    "lesson",
    "failure",
    "goal",
    "activity",
    "milestone",
    "constraint",
    "procedure",
    "preference",
  ]),
  content: z.string().trim().min(1).max(4000),
  source: z.string().trim().min(1).max(200).default("agent"),
  key: z.string().trim().min(1).max(120).optional(),
  importance: z.number().min(0).max(1).default(0.5),
  pinned: z.boolean().default(false),
  status: goalStates.optional(),
  parent: z.string().uuid().optional(),
  relation: z.enum(["supports", "conflicts", "causes", "derived"]).default("derived"),
});
export const Batch = z.strictObject({
  entityName: name,
  requestId: z.string().trim().min(1).max(120),
  items: z.array(record).min(1).max(50),
});
type BatchInput = z.infer<typeof Batch>;
const schema = `
CREATE TABLE IF NOT EXISTS memory_events(
 id TEXT PRIMARY KEY, entity TEXT NOT NULL REFERENCES entities(name) ON DELETE CASCADE,
 type TEXT NOT NULL,observation_id INTEGER NOT NULL REFERENCES observations(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL,ts INTEGER NOT NULL, importance REAL NOT NULL,
 parent TEXT REFERENCES memory_events(id) ON DELETE SET NULL,relation TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS journal_time ON memory_events(entity,ts);
CREATE TABLE IF NOT EXISTS memory_batches(entity TEXT REFERENCES entities(name) ON DELETE CASCADE, request_id TEXT, digest TEXT,ids TEXT,PRIMARY KEY(entity,request_id));
CREATE TABLE IF NOT EXISTS memory_goals(id TEXT PRIMARY KEY REFERENCES memory_events(id) ON DELETE CASCADE,status TEXT NOT NULL, revision INTEGER DEFAULT 1,updated INTEGER);
CREATE TABLE IF NOT EXISTS lesson_surfaces(id TEXT PRIMARY KEY,observation_id INTEGER REFERENCES observations(id) ON DELETE CASCADE,revision INTEGER,ts INTEGER,outcome TEXT,note TEXT);
CREATE TABLE IF NOT EXISTS memory_usage(id INTEGER PRIMARY KEY REFERENCES observations(id) ON DELETE CASCADE, last_used INTEGER, visits INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS memory_images(id INTEGER PRIMARY KEY REFERENCES observations(id) ON DELETE CASCADE,revision INTEGER,embedding BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS archive_log(id INTEGER PRIMARY KEY REFERENCES observations(id) ON DELETE CASCADE,revision INTEGER,ts INTEGER);
`;
type Goal = { id: string; status: string; revision: number; title: string; entity: string };
type Pair = {
  a: number;
  b: number;
  similarity: number;
  left: string;
  right: string;
  entity: string;
  leftRevision: number;
  rightRevision: number;
};

/** Journal entries link to versioned observations. The journal never duplicates the original text. */
export class Journal {
  private maintenance?: ReturnType<typeof setInterval>;
  constructor(
    private db: Database,
    private store: MemoryStore,
  ) {
    db.transaction(() => db.run(schema)).immediate();
    {
      this.maintenance = setInterval(() => {
        if (settings().autoArchive)
          try {
            this.archive();
          } catch {
            /* Retry at the next tick. */
          }
      }, 3600000);
      this.maintenance.unref();
    }
  }
  close() {
    clearInterval(this.maintenance);
  }
  batch(input: BatchInput) {
    const data = Batch.parse(input);
    const { entityName, requestId } = data;
    assertMemorySafe(entityName, requestId);
    // Reject secrets before computing a replay digest, including on duplicate IDs.
    for (const item of data.items) assertMemorySafe(item.content, item.source, item.key ?? "");
    const digest = createHash("sha256").update(JSON.stringify(data)).digest("hex");
    return this.db
      .transaction(() => {
        this.store.scope(entityName);
        const old = this.db
          .query("SELECT digest,ids FROM memory_batches WHERE entity=? AND request_id=?")
          .get(entityName, requestId) as { digest: string; ids: string } | null;
        if (old) {
          if (old.digest !== digest)
            throw new Error("Request ID already exists with different records");
          return {
            replayed: true,
            items: JSON.parse(old.ids) as { id: string; observationId: number }[],
          };
        }
        const items = data.items.map((item) => {
          if (item.type === "keyed_fact" && !item.key)
            throw new Error("Missing stable key for keyed fact");
          if (item.type !== "keyed_fact" && item.key)
            throw new Error("Only keyed facts can replace a key");
          if (item.type !== "goal" && item.status) throw new Error("Only goals have a status");
          if (
            item.parent &&
            !this.db
              .query("SELECT id FROM memory_events WHERE id=? AND entity=?")
              .get(item.parent, entityName)
          )
            throw new Error("Parent event not found for this entity");
          const kind =
            item.type === "constraint" ||
            item.type === "preference" ||
            item.type === "procedure" ||
            item.type === "lesson"
              ? item.type
              : "fact";
          const saved = this.store.remember(
            RememberSchema.parse({
              entityName,
              kind,
              content: item.content,
              key: item.key,
              pinned: item.pinned,
              source: item.source,
            }),
            true,
          );
          if (saved.kind !== kind || saved.status !== "active")
            throw new Error("Content already exists with another kind or status");
          const id = randomUUID(),
            ts = Date.now();
          this.db.run(
            "INSERT INTO memory_events(id,entity,type,observation_id,revision,ts,importance,parent,relation) VALUES(?,?,?,?,?,?,?,?,?)",
            [
              id,
              entityName,
              item.type,
              saved.id,
              saved.revision,
              ts,
              item.importance,
              item.parent ?? null,
              item.relation,
            ],
          );
          if (item.type === "goal")
            this.db.run("INSERT INTO memory_goals(id,status,updated) VALUES(?,?,?)", [
              id,
              item.status ?? "pending",
              ts,
            ]);
          return { id, observationId: saved.id, revision: saved.revision, type: item.type };
        });
        this.db.run("INSERT INTO memory_batches(entity,request_id,digest,ids) VALUES(?,?,?,?)", [
          entityName,
          requestId,
          digest,
          JSON.stringify(items),
        ]);
        return { replayed: false, items };
      })
      .immediate();
  }
  goals(input: z.infer<typeof GoalFilter>) {
    const { entityName, status } = GoalFilter.parse(input);
    this.store.scope(entityName);
    return this.db
      .query(`SELECT g.id,g.status,g.revision,g.updated,o.content AS title,e.entity FROM memory_goals g JOIN memory_events e ON g.id=e.id JOIN observations o ON e.observation_id=o.id
 WHERE e.entity=? AND o.status='active' AND (o.expires_at IS NULL OR o.expires_at>?) AND (? IS NULL OR g.status=?) ORDER BY g.updated DESC LIMIT 100`)
      .all(entityName, Date.now(), status ?? null, status ?? null) as Goal[];
  }
  update(input: z.infer<typeof GoalEdit>) {
    const { entityName, id, status, expectedRevision } = GoalEdit.parse(input);
    const changed = this.db
      .query(
        `UPDATE memory_goals SET status=?,updated=?,revision=revision+1 WHERE id=? AND revision=? AND EXISTS(SELECT 1 FROM memory_events WHERE id=? AND entity=?)`,
      )
      .run(status, Date.now(), id, expectedRevision, id, entityName).changes;
    if (!changed) throw new Error("Goal changed since review or was not found");
    this.store.logActivity("goal", entityName, { id, status });
    return { id, status, revision: expectedRevision + 1 };
  }
  brief(input: z.infer<typeof Brief>) {
    const { entityName, limit } = Brief.parse(input);
    const goals = this.goals({ entityName })
      .filter((g) => !["done", "cancelled"].includes(g.status))
      .slice(0, limit);
    const recent = this.db
      .query(`SELECT e.id,e.type,e.ts,e.parent,e.relation,e.observation_id AS observationId,e.revision,o.content,o.source FROM memory_events e JOIN observations o ON o.id=e.observation_id
 WHERE e.entity=? AND e.revision=o.revision AND o.status='active' AND (o.expires_at IS NULL OR o.expires_at>?)
 ORDER BY e.ts DESC,e.rowid DESC LIMIT ?`)
      .all(entityName, Date.now(), limit);
    return { entityName, goals, recent };
  }
  touch(result: MemoryRecall) {
    const update = this.db.query(
      "INSERT INTO memory_usage(id,last_used,visits) VALUES(?,?,1) ON CONFLICT(id) DO UPDATE SET last_used=excluded.last_used,visits=memory_usage.visits+1",
    );
    this.db
      .transaction(() => {
        for (const r of result.items) update.run(r.id, Date.now());
      })
      .immediate();
  }
  async prepare(input: RecallInput & { entityName: string }, lessonsOnly = false) {
    const data = Prepare.parse(input);
    const recall = await this.store.search(data);
    const lessons = settings().lessons
      ? recall.items
          .filter((r) => r.kind === "lesson" && r.applicability === "applicable")
          .map((row) => {
            const surfaceId = randomUUID();
            this.db.run(
              "INSERT INTO lesson_surfaces(id,observation_id,revision,ts) VALUES(?,?,?,?)",
              [surfaceId, row.id, row.revision, Date.now()],
            );
            return {
              surfaceId,
              id: row.id,
              revision: row.revision,
              content: row.content,
              source: row.source,
              entityName: row.entityName,
            };
          })
      : [];
    if (lessonsOnly) return { lessons, warnings: recall.warnings };
    return { ...this.brief({ entityName: data.entityName, limit: 8 }), recall, lessons };
  }
  follow(input: z.infer<typeof Follow>) {
    const { surfaceId, outcome, note } = Follow.parse(input);
    assertMemorySafe(note);
    if (
      !this.db
        .query("UPDATE lesson_surfaces SET outcome=?,note=? WHERE id=? AND outcome IS NULL")
        .run(outcome, note, surfaceId).changes
    )
      throw new Error("Lesson display not found or already assessed");
    return { surfaceId, outcome };
  }
  dashboard() {
    const lessons = this.db
      .query(`SELECT o.id,o.content,o.entity_name entity,count(s.id) shown,
 sum(CASE WHEN outcome='followed' THEN 1 ELSE 0 END) followed,
 sum(CASE WHEN outcome='missed' THEN 1 ELSE 0 END) missed,
 sum(CASE WHEN outcome='unrelated' THEN 1 ELSE 0 END) unrelated
 FROM observations o LEFT JOIN lesson_surfaces s ON o.id=s.observation_id AND o.revision=s.revision
 WHERE kind='lesson' AND status='active' GROUP BY o.id ORDER BY shown DESC LIMIT 100`)
      .all();
    const pairs = this.db
      .query(`SELECT d.a,d.b,d.similarity,l.content AS "left",r.content AS "right",l.entity_name entity,l.revision leftRevision,r.revision rightRevision
 FROM duplicate_candidates d JOIN observations l ON l.id=d.a JOIN observations r ON r.id=d.b
 WHERE d.status='review' AND l.status='active' AND r.status='active' AND (l.expires_at IS NULL OR l.expires_at>?) AND (r.expires_at IS NULL OR r.expires_at>?) ORDER BY d.similarity DESC LIMIT 100`)
      .all(Date.now(), Date.now()) as Pair[];
    const events = this.db
      .query(`SELECT e.id,e.type,e.ts,e.entity,e.parent,e.relation,e.observation_id AS observationId,e.revision,e.importance,
 CASE WHEN o.revision=e.revision THEN o.content END content, g.status,g.revision AS goalRevision,
 CASE WHEN o.pinned OR e.importance>=0.8 OR u.visits>=5 THEN 'durable' WHEN u.visits>=2 THEN 'episodic' ELSE 'working' END tier
 FROM memory_events e JOIN observations o ON o.id=e.observation_id LEFT JOIN memory_usage u ON u.id=o.id LEFT JOIN memory_goals g ON e.id=g.id
 ORDER BY e.ts DESC,e.rowid DESC LIMIT 100`)
      .all();
    return { lessons, pairs, events, archive: this.preview() };
  }
  resolve(input: unknown) {
    const { a, b, leftRevision, rightRevision, action } = z
      .strictObject({
        a: z.number().int(),
        b: z.number().int(),
        leftRevision: z.number().int(),
        rightRevision: z.number().int(),
        action: z.enum(["keepLeft", "keepRight", "dismiss"]),
      })
      .parse(input);
    return this.db
      .transaction(() => {
        const pair = this.db
          .query(
            `SELECT d.a FROM duplicate_candidates d JOIN observations l ON l.id=d.a JOIN observations r ON r.id=d.b WHERE d.a=? AND d.b=? AND l.entity_name=r.entity_name AND l.kind=r.kind AND l.revision=? AND r.revision=? AND d.status='review'`,
          )
          .get(a, b, leftRevision, rightRevision);
        if (!pair) throw new Error("Pair changed since review");
        if (action === "dismiss") {
          this.db.run("UPDATE duplicate_candidates SET status='dismissed' WHERE a=? AND b=?", [
            a,
            b,
          ]);
          return { dismissed: true };
        }
        const id = action === "keepLeft" ? b : a;
        const archived = this.store.revise({
          id,
          expectedRevision: id === a ? leftRevision : rightRevision,
          status: "archived",
        });
        this.store.logActivity("duplicate", archived.entityName, {
          kept: id === a ? b : a,
          archived: id,
        });
        return { archived: id, revision: archived.revision };
      })
      .immediate();
  }
  preview() {
    const days = settings().retentionDays;
    return this.db
      .query(`SELECT o.id,o.entity_name entity,o.revision,o.content FROM observations o LEFT JOIN memory_usage u ON o.id=u.id
 WHERE o.status='active' AND o.kind='fact' AND o.pinned=0 AND o.fact_key IS NULL
 AND NOT EXISTS(SELECT 1 FROM memory_events e WHERE e.observation_id=o.id AND (e.importance>=0.8 OR e.type NOT IN ('activity','failure')))
 AND EXISTS(SELECT 1 FROM memory_events e WHERE e.observation_id=o.id)
 AND max(o.updated_at,coalesce(u.last_used,0)) < ? - ?*(CASE WHEN u.visits>=5 THEN 4 WHEN u.visits>=2 THEN 2 ELSE 1 END) LIMIT 100`)
      .all(Date.now(), days * 86400000) as { id: number; revision: number }[];
  }
  archive() {
    return this.db
      .transaction(() => {
        const rows = this.preview();
        for (const r of rows) {
          const saved = this.store.revise({
            id: r.id,
            expectedRevision: r.revision,
            status: "archived",
          });
          this.db.run("INSERT OR REPLACE INTO archive_log(id,revision,ts) VALUES(?,?,?)", [
            r.id,
            saved.revision,
            Date.now(),
          ]);
        }
        return { archived: rows.length };
      })
      .immediate();
  }
  async image(input: unknown) {
    if (!settings().images || !installed("clip"))
      throw new Error("Enable images and install CLIP first");
    const data = z
      .union([
        z.strictObject({
          id: z.number().int().positive(),
          revision: z.number().int().positive(),
          rgb: z.string().length(200704),
        }),
        z.strictObject({ query: z.string().trim().min(1).max(500), entityName: name }),
      ])
      .parse(input);
    if ("rgb" in data) {
      const bytes = Buffer.from(data.rgb, "base64");
      if (bytes.length !== 224 * 224 * 3) throw new Error("Invalid image");
      const [vector] = await local("clip", [""], undefined, bytes);
      if (
        !this.db
          .query(
            "INSERT OR REPLACE INTO memory_images(id,revision,embedding) SELECT id,revision,? FROM observations WHERE id=? AND revision=? AND status='active'",
          )
          .run(new Uint8Array(vector.buffer), data.id, data.revision).changes
      )
        throw new Error("Memory changed since review");
      return { id: data.id };
    }
    const [query] = await local("clip", [data.query]);
    const rows = this.db
      .query(
        `SELECT o.id,o.content,i.embedding FROM memory_images i JOIN observations o ON o.id=i.id AND o.revision=i.revision WHERE o.entity_name=? AND o.status='active' AND (o.expires_at IS NULL OR o.expires_at>?)`,
      )
      .all(data.entityName, Date.now()) as { id: number; content: string; embedding: Uint8Array }[];
    return rows
      .map(({ id, content, embedding }) => ({
        id,
        content,
        similarity: dot(query, new Float32Array(embedding.slice().buffer)),
      }))
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, 10);
  }
}
