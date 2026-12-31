import { notifyIndex } from "../embeddings/events";
import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import {
  bounded,
  dimensions,
  dot,
  embed,
  fingerprint,
  indexWindow,
  installed,
  local,
  ready,
  settings,
  validEmbedding,
} from "../embeddings/runtime";
import type { Profile } from "../embeddings/settings";
import { assertMemorySafe } from "./knowledge";

type Generation = { id: number; profile: Profile; model: string; state: string };
type Job = { id: number; revision: number; content: string; entity_name: string; kind: string };
type Vector = { id: number; revision: number; data: Uint8Array };
export type Candidate = {
  id: number;
  revision: number;
  similarity: number;
  rank: number;
  rerank?: number;
};
export type IndexAction = "rebuild" | "pause" | "resume" | "cancel" | "retry" | "rollback";
/** Keep multilingual vector order when the English cross-encoder cannot compare the whole set. */
export function canAutoRerank(query: string, candidates: string[]) {
  const latin = (text: string) =>
    /\p{Script=Latin}/u.test(text) && !/(?!\p{Script=Latin})\p{L}/u.test(text);
  return latin(query) && candidates.every(latin);
}

/** A damaged row must not break searches or prevent healthy neighbors from being indexed. */
function storedVector(bytes: Uint8Array, dim: number) {
  if (bytes.byteLength !== dim * Float32Array.BYTES_PER_ELEMENT) return;
  const vector =
    bytes.byteOffset % Float32Array.BYTES_PER_ELEMENT === 0
      ? new Float32Array(bytes.buffer, bytes.byteOffset, dim)
      : new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  return validEmbedding(vector, dim) ? vector : undefined;
}

/** A trigger makes every existing write path durable, including imports and cascades. */
function schema(db: Database) {
  db.run(`CREATE TABLE IF NOT EXISTS memory_errors(id INTEGER PRIMARY KEY,ts INTEGER NOT NULL,component TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS embedding_generations(
 id INTEGER PRIMARY KEY AUTOINCREMENT,profile TEXT NOT NULL,model TEXT NOT NULL,state TEXT NOT NULL UNIQUE);
 CREATE TABLE IF NOT EXISTS embedding_jobs(
 gen INTEGER NOT NULL REFERENCES embedding_generations(id) ON DELETE CASCADE,
 id INTEGER NOT NULL REFERENCES observations(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL,attempts INTEGER DEFAULT 0,lease TEXT,due INTEGER DEFAULT 0,queued INTEGER DEFAULT (unixepoch()*1000),PRIMARY KEY(gen,id));
 CREATE INDEX IF NOT EXISTS embedding_ready ON embedding_jobs(gen,due);
 CREATE TABLE IF NOT EXISTS memory_vectors(
 gen INTEGER NOT NULL REFERENCES embedding_generations(id) ON DELETE CASCADE,
 id INTEGER NOT NULL REFERENCES observations(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL,data BLOB NOT NULL,PRIMARY KEY(gen,id));
 CREATE TABLE IF NOT EXISTS duplicate_candidates(
 a INTEGER REFERENCES observations(id) ON DELETE CASCADE,b INTEGER REFERENCES observations(id) ON DELETE CASCADE,
 similarity REAL NOT NULL,status TEXT DEFAULT 'review',PRIMARY KEY(a,b));
 CREATE INDEX IF NOT EXISTS embedding_jobs_by_id ON embedding_jobs(id);
 CREATE INDEX IF NOT EXISTS vectors_by_id ON memory_vectors(id);
 CREATE INDEX IF NOT EXISTS duplicate_right ON duplicate_candidates(b);
 CREATE TABLE IF NOT EXISTS embedding_control(name TEXT PRIMARY KEY,value TEXT NOT NULL);`);
  for (const [event, when] of [
    ["insert", "INSERT"],
    ["update", "UPDATE OF revision,status,content"],
  ] as const) {
    db.run(`CREATE TRIGGER IF NOT EXISTS embed_${event} AFTER ${when} ON observations BEGIN
 DELETE FROM memory_vectors WHERE id=new.id;
 DELETE FROM embedding_jobs WHERE id=new.id;
 DELETE FROM duplicate_candidates WHERE a=new.id OR b=new.id;
 INSERT INTO embedding_jobs(gen,id,revision) SELECT g.id,new.id,new.revision FROM embedding_generations g WHERE new.status='active' AND g.state!='cancelled';
 END;`);
  }
}

/** A single lease owns each batch. Only a still-current revision can publish its result. */
export class MemoryIndex {
  private closed = false;
  private timer?: ReturnType<typeof setTimeout>;
  private busy = false;
  private rate = 0;
  private latency: number[] = [];
  private get paused() {
    return (
      !this.closed && !!this.db.query("SELECT 1 FROM embedding_control WHERE name='paused'").get()
    );
  }
  constructor(
    private db: Database,
    private encode: typeof embed = embed,
  ) {
    db.transaction(() => schema(db)).immediate();
  }
  private generation(state: string) {
    return this.db
      .query("SELECT * FROM embedding_generations WHERE state=?")
      .get(state) as Generation | null;
  }
  private create(profile: Profile, replace = false) {
    const model = fingerprint(profile);
    this.db
      .transaction(() => {
        if (!replace && this.generation("active")?.model === model) {
          this.db.run(
            "DELETE FROM embedding_generations WHERE state IN ('building','paused') AND model!=?",
            [model],
          );
          return;
        }
        if (
          !replace &&
          (this.generation("building")?.model === model ||
            this.generation("paused")?.model === model)
        )
          return;
        this.db.run("DELETE FROM embedding_generations WHERE state IN ('building','paused')");
        const gen = Number(
          this.db
            .query("INSERT INTO embedding_generations(profile,model,state) VALUES(?,?,'building')")
            .run(profile, model).lastInsertRowid,
        );
        this.db.run(
          "INSERT INTO embedding_jobs(gen,id,revision) SELECT ?,id,revision FROM observations WHERE status='active'",
          [gen],
        );
      })
      .immediate();
  }
  start() {
    const s = settings();
    if (this.closed || s.mode === "lexical") return;
    const hold = this.db
      .query("SELECT value FROM embedding_control WHERE name='rollback'")
      .get() as { value: string } | null;
    if (hold?.value === fingerprint(s.profile)) {
      this.wake();
      return;
    }
    if (hold) this.db.run("DELETE FROM embedding_control WHERE name='rollback'");
    if (this.generation("cancelled")?.model !== fingerprint(s.profile)) this.create(s.profile);
    this.wake();
  }
  wake(delay = 25) {
    if (this.closed || this.paused || this.busy || this.timer || settings().mode === "lexical")
      return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.drain().catch(() => this.wake(5000));
    }, delay);
    this.timer.unref();
  }
  close() {
    this.closed = true;
    clearTimeout(this.timer);
  }
  deletePrevious(id: number) {
    // A rollback or promotion can change the target while the dialog is open.
    const { changes } = this.db
      .query("DELETE FROM embedding_generations WHERE id=? AND state='previous'")
      .run(id);
    if (changes) notifyIndex();
    return changes === 1;
  }

  control(action: IndexAction) {
    this.db
      .transaction(() => {
        if (action === "pause")
          this.db.run("INSERT OR REPLACE INTO embedding_control VALUES('paused','1')");
        if (["resume", "cancel", "rebuild"].includes(action))
          this.db.run("DELETE FROM embedding_control WHERE name='paused'");
        if (action === "rebuild") {
          this.db.run("DELETE FROM embedding_control WHERE name='rollback'");
          this.db.run("DELETE FROM embedding_generations WHERE state='cancelled'");
          this.create(settings().profile, true);
        }
        if (action === "pause")
          this.db.run("UPDATE embedding_generations SET state='paused' WHERE state='building'");
        if (action === "resume")
          this.db.run("UPDATE embedding_generations SET state='building' WHERE state='paused'");
        if (action === "retry")
          this.db.run("UPDATE embedding_jobs SET due=0,attempts=0,lease=NULL WHERE attempts>=4");
        if (action === "cancel") {
          this.db.run("DELETE FROM embedding_generations WHERE state='cancelled'");
          this.db.run(
            "UPDATE embedding_generations SET state='cancelled' WHERE state IN ('building','paused')",
          );
          this.db.run(
            "DELETE FROM embedding_jobs WHERE gen IN (SELECT id FROM embedding_generations WHERE state='cancelled')",
          );
          this.db.run(
            "DELETE FROM memory_vectors WHERE gen IN (SELECT id FROM embedding_generations WHERE state='cancelled')",
          );
        }
        if (action === "rollback") {
          const prev = this.generation("previous");
          if (!prev) throw new Error("No earlier index");
          if (this.generation("building") || this.generation("paused"))
            throw new Error("Cancel the build before rollback");
          if (prev.model !== fingerprint(settings().profile))
            this.db.run("INSERT OR REPLACE INTO embedding_control VALUES('rollback',?)", [
              fingerprint(settings().profile),
            ]);
          else this.db.run("DELETE FROM embedding_control WHERE name='rollback'");
          this.db.run("UPDATE embedding_generations SET state='switching' WHERE state='active'");
          this.db.run("UPDATE embedding_generations SET state='active' WHERE state='previous'");
          this.db.run("UPDATE embedding_generations SET state='previous' WHERE state='switching'");
        }
      })
      .immediate();
    this.wake();
    notifyIndex();
  }
  private serving() {
    if (this.closed || settings().mode === "lexical") return null;
    for (const state of ["active", "building"]) {
      const gen = this.generation(state);
      if (
        gen &&
        gen.model === fingerprint(gen.profile) &&
        (this.encode !== embed || ready(gen.profile, "memory")) &&
        this.db.query("SELECT 1 FROM memory_vectors WHERE gen=? LIMIT 1").get(gen.id)
      )
        return gen;
    }
    return null;
  }
  status() {
    const generations = this.db
      .query(`SELECT g.*,
 (SELECT count(*) FROM memory_vectors v WHERE v.gen=g.id) AS "indexed",
 (SELECT count(*) FROM embedding_jobs j WHERE j.gen=g.id) pending,
 (SELECT min(queued) FROM embedding_jobs j WHERE j.gen=g.id) oldest,
 (SELECT count(*) FROM embedding_jobs j WHERE j.gen=g.id AND j.attempts>=4) failed
 FROM embedding_generations g WHERE state!='cancelled' ORDER BY id DESC`)
      .all() as (Generation & {
      indexed: number;
      pending: number;
      oldest: number | null;
      failed: number;
    })[];
    const samples = [...this.latency].sort((a, b) => a - b);
    return {
      generations,
      serving: this.serving()?.profile ?? null,
      sampledAt: Date.now(),
      paused: this.paused || !!this.generation("paused"),
      busy: this.busy,
      lastBatchPerSecond: this.rate,
      ready: ready(settings().profile, "memory"),
      p50: samples[Math.floor(samples.length * 0.5)] ?? null,
      p95: samples[Math.floor(samples.length * 0.95)] ?? null,
    };
  }
  private promote(id: number) {
    this.db
      .transaction(() => {
        if (
          this.generation("building")?.id !== id ||
          this.db.query("SELECT 1 FROM embedding_jobs WHERE gen=?").get(id)
        )
          return;
        this.db.run("DELETE FROM embedding_generations WHERE state='previous'");
        this.db.run("UPDATE embedding_generations SET state='previous' WHERE state='active'");
        this.db.run("UPDATE embedding_generations SET state='active' WHERE id=?", [id]);
      })
      .immediate();
  }
  private duplicate(
    gen: number,
    job: Pick<Job, "id" | "entity_name" | "kind">,
    v: Float32Array,
    threshold = settings().duplicateThreshold,
  ) {
    const rows = this.db
      .query(`SELECT v.id,v.data FROM memory_vectors v JOIN observations o ON o.id=v.id
 WHERE v.gen=? AND v.id<>? AND o.entity_name=? AND o.kind=? AND o.status='active' AND (o.expires_at IS NULL OR o.expires_at>?) ORDER BY v.id DESC LIMIT 300`)
      .all(gen, job.id, job.entity_name, job.kind, Date.now()) as Vector[];
    for (const row of rows) {
      const neighbor = storedVector(row.data, v.length);
      if (!neighbor) continue;
      const similarity = dot(v, neighbor);
      if (similarity >= threshold)
        this.db.run("INSERT OR IGNORE INTO duplicate_candidates(a,b,similarity) VALUES(?,?,?)", [
          Math.min(job.id, row.id),
          Math.max(job.id, row.id),
          similarity,
        ]);
    }
  }
  private scanning = false;
  /** Rescore active vectors without fetching a model or losing keep-both decisions. */
  async rescan(threshold = settings().duplicateThreshold) {
    const gen = this.serving();
    if (!gen) throw new Error("Index not found. Build a memory index first.");
    if (this.scanning) throw new Error("Duplicate review already running");
    this.scanning = true;
    try {
      let last = 0;
      const rows = this.db.query(
        `SELECT v.id,v.revision,v.data,o.entity_name,o.kind FROM memory_vectors v JOIN observations o ON o.id=v.id AND v.revision=o.revision WHERE v.gen=? AND v.id>? AND o.status='active' AND (o.expires_at IS NULL OR o.expires_at>?) ORDER BY v.id LIMIT 24`,
      );
      for (;;) {
        if (this.closed || this.serving()?.id !== gen.id)
          throw new Error("Index changed since review");
        const batch = rows.all(gen.id, last, Date.now()) as (Vector &
          Pick<Job, "entity_name" | "kind">)[];
        if (!batch.length) return;
        this.db
          .transaction(() => {
            for (const row of batch) {
              last = row.id;
              const vector = storedVector(row.data, dimensions(gen.profile));
              if (vector) this.duplicate(gen.id, row, vector, threshold);
            }
          })
          .immediate();
        await new Promise((resolve) => setImmediate(resolve));
      }
    } finally {
      this.scanning = false;
    }
  }
  /** Keep only a bounded breadcrumb. Queries, provider messages and tokens never enter this table. */
  private report(component: "index" | "search" | "reranker") {
    if (this.closed) return;
    try {
      this.db.run("INSERT INTO memory_errors(ts,component) VALUES(?,?)", [Date.now(), component]);
      this.db.run("DELETE FROM memory_errors WHERE id<=(SELECT max(id) FROM memory_errors)-500");
    } catch {
      /* Diagnostics must not interrupt lexical fallback. */
    }
  }
  errors(hours: number) {
    return this.db
      .query("SELECT ts/1000.0 ts,component FROM memory_errors WHERE ts>=? ORDER BY ts DESC")
      .all(Date.now() - hours * 3600000) as { ts: number; component: string }[];
  }
  private claim(gen: number, width: number) {
    const { batchSize } = settings();
    return this.db
      .transaction(() => {
        const now = Date.now();
        const rows = this.db
          .query(`SELECT o.id,o.revision,o.content,o.entity_name,o.kind FROM embedding_jobs j JOIN observations o ON j.id=o.id
 WHERE j.gen=? AND j.attempts<4 AND j.due<=? ORDER BY j.due,j.id LIMIT ?`)
          .all(gen, now, batchSize * width) as Job[];
        const batches: { lease: string; jobs: Job[] }[] = [];
        for (let i = 0; i < rows.length; i += batchSize) {
          const jobs = rows.slice(i, i + batchSize);
          const lease = randomUUID();
          for (const row of jobs)
            this.db.run("UPDATE embedding_jobs SET lease=?,due=? WHERE gen=? AND id=?", [
              lease,
              now + 150000,
              gen,
              row.id,
            ]);
          batches.push({ lease, jobs });
        }
        return batches;
      })
      .immediate();
  }

  private publish(gen: Generation, jobs: Job[], lease: string, rows: Float32Array[]) {
    if (rows.length !== jobs.length) throw new Error("Embedding batch size mismatch");
    return this.db
      .transaction(() => {
        let written = 0;
        for (const [i, job] of jobs.entries()) {
          const v = rows[i];
          if (!validEmbedding(v, dimensions(gen.profile))) throw new Error("Invalid vector");
          if (
            !this.db
              .query("DELETE FROM embedding_jobs WHERE gen=? AND id=? AND revision=? AND lease=?")
              .run(gen.id, job.id, job.revision, lease).changes
          )
            continue;
          this.db.run(
            "INSERT OR REPLACE INTO memory_vectors(gen,id,revision,data) VALUES(?,?,?,?)",
            [gen.id, job.id, job.revision, new Uint8Array(v.buffer, v.byteOffset, v.byteLength)],
          );
          this.duplicate(gen.id, job, v);
          written++;
        }
        return written;
      })
      .immediate();
  }

  async drain() {
    if (this.busy || this.closed || this.paused || settings().mode === "lexical") return;
    this.busy = true;
    let next = 0;
    try {
      for (const state of ["active", "building"]) {
        if (this.closed || this.paused || settings().mode === "lexical") break;
        const gen = this.generation(state);
        if (
          !gen ||
          gen.model !== fingerprint(gen.profile) ||
          (this.encode === embed && !ready(gen.profile, "memory"))
        )
          continue;
        const current = () =>
          !this.closed &&
          !this.paused &&
          settings().mode !== "lexical" &&
          this.generation(state)?.id === gen.id;
        await indexWindow(
          gen.profile,
          async (width) => {
            const batches = this.claim(gen.id, width);
            if (!batches.length) {
              if (state === "building") this.promote(gen.id);
              const due = this.db
                .query("SELECT min(due) due FROM embedding_jobs WHERE gen=? AND attempts<4")
                .get(gen.id) as { due: number | null };
              if (due.due) next = Math.min(next || 5000, Math.max(50, due.due - Date.now()));
              return;
            }
            next = 10;
            const start = performance.now();
            const results = await Promise.allSettled(
              batches.map(async ({ jobs }) => {
                const inputs = jobs.map((job) => {
                  assertMemorySafe(job.content);
                  return job.content;
                });
                return this.encode(gen.profile, inputs, "memory", true);
              }),
            );
            if (this.closed) return;
            // Duplicate detection looks at previously committed neighbors. Preserve
            // serial insertion order even when a later worker finishes first.
            let done = 0;
            for (const [i, result] of results.entries()) {
              const { jobs, lease } = batches[i];
              try {
                if (result.status === "rejected") throw result.reason;
                done += this.publish(gen, jobs, lease, result.value);
              } catch {
                this.report("index");
                this.db.run(
                  "UPDATE embedding_jobs SET lease=NULL,attempts=attempts+1,due=?+(1000 << attempts) WHERE lease=?",
                  [Date.now(), lease],
                );
              }
            }
            this.rate = Math.round((done * 10000) / Math.max(1, performance.now() - start)) / 10;
            if (state === "building") this.promote(gen.id);
          },
          current,
        );
        if (this.closed) return;
        // A rebuild can replace a generation while it waits for a slot. Its
        // wake-up was suppressed by busy, so revisit the new queue promptly.
        if (!current()) next = 10;
      }
    } finally {
      this.busy = false;
      if (!this.closed) {
        notifyIndex();
        if (next) this.wake(next);
      }
    }
  }

  /** Filter access before computing nearest neighbors and re-check revision after inference. */
  async nearest(query: string, scope: string[] | undefined, override?: boolean) {
    const gen = this.serving();
    if (!gen) return null;
    const begin = performance.now();
    try {
      assertMemorySafe(query);
      const encoded = await bounded(this.encode(gen.profile, [query], "memory"));
      const q = encoded[0],
        dim = dimensions(gen.profile);
      if (encoded.length !== 1 || !validEmbedding(q, dim))
        throw new Error("Invalid query embedding");
      // A replacement may have been promoted while inference was in flight.
      if (this.serving()?.id !== gen.id) return null;
      const where = scope ? ` AND o.entity_name IN (${scope.map(() => "?").join(",")})` : "";
      // For a single device, walk its observations by rowid instead of scanning the entire generation.
      const order = scope?.length === 1 ? "o.id" : "v.id";
      const find = this.db
        .query(`SELECT v.id,v.revision,v.data FROM memory_vectors v JOIN observations o ON v.id=o.id AND v.revision=o.revision
 WHERE v.gen=? AND v.id>? AND o.status='active' AND (o.expires_at IS NULL OR o.expires_at>?) ${where} ORDER BY ${order} LIMIT 256`);
      const hits: Candidate[] = [];
      let last = 0,
        healthy = 0,
        damaged = false;
      const { candidates, minimumSimilarity, rerank } = settings();
      while (!this.closed) {
        const rows = find.all(gen.id, last, Date.now(), ...(scope ?? [])) as Vector[];
        for (const row of rows) {
          last = row.id;
          const vector = storedVector(row.data, dim);
          if (!vector) {
            damaged = true;
            continue;
          }
          healthy++;
          const similarity = dot(q, vector);
          if (similarity >= minimumSimilarity)
            hits.push({ id: row.id, revision: row.revision, similarity, rank: 0 });
        }
        hits.sort((a, b) => b.similarity - a.similarity);
        hits.length = Math.min(hits.length, candidates);
        if (rows.length < 256) break;
        await new Promise((resolve) => setImmediate(resolve));
      }
      if (this.serving()?.id !== gen.id) return null;
      if (damaged) {
        this.report("search");
        if (!healthy) return null;
      }
      if (
        (override ?? rerank) &&
        hits.length > 1 &&
        installed("rerank") &&
        (override === true || hits[0].similarity - hits[1].similarity < 0.1)
      ) {
        const top = hits.slice(0, settings().rerankLimit);
        const texts = top.map(
          (row) =>
            (
              this.db
                .query("SELECT content FROM observations WHERE id=? AND revision=?")
                .get(row.id, row.revision) as { content: string } | null
            )?.content ?? "",
        );
        const scores =
          override === true || canAutoRerank(query, texts)
            ? await bounded(
                local(
                  "rerank",
                  top.map(() => query),
                  texts,
                ),
              ).catch(() => {
                this.report("reranker");
                return null;
              })
            : null;
        if (this.serving()?.id !== gen.id) return null;
        if (scores) {
          top.forEach((v, i) => {
            v.rerank = scores[i][0];
          });
          top.sort((a, b) => b.rerank! - a.rerank!);
          hits.splice(0, top.length, ...top);
        }
      }
      hits.forEach((v, i) => {
        v.rank = i + 1;
      });
      return { hits, model: gen.profile };
    } catch {
      this.report("search");
      return null;
    } finally {
      this.latency.push(Math.round(performance.now() - begin));
      if (this.latency.length > 100) this.latency.shift();
    }
  }
}
