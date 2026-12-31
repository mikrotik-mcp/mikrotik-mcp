import { createHash } from "node:crypto";
import type { Database } from "bun:sqlite";
import { fuseRanks } from "../core/tool-semantic";
import {
  bounded,
  dimensions,
  dot,
  fingerprint,
  installed,
  local,
  settings,
  validEmbedding,
} from "../embeddings/runtime";
import { isCustom } from "../embeddings/settings";
import { canAutoRerank } from "./indexer";
import { assertMemorySafe, memoryMatch } from "./knowledge";
import { redactAuditText } from "../observability/event";
import type { ToolEvent } from "../observability/event";

export function operationText(e: ToolEvent) {
  const title = [e.tool, e.tool.replaceAll("_", " "), e.title, e.isError ? "error" : "ok"].join(
    " ",
  );
  const text = [e.error, e.reason, e.input, e.output]
    .filter(Boolean)
    .map((s) => redactAuditText(s!))
    // A redacted credential key in the arguments must not suppress a safe result.
    .filter((field) => {
      try {
        assertMemorySafe(field);
        return true;
      } catch {
        return false;
      }
    })
    .join(" ");
  try {
    assertMemorySafe(text);
    return `${title} ${text.slice(0, 2048)}`;
  } catch {
    return title;
  }
}

export async function rankOperations(
  query: string,
  lexical: string[],
  semantic: string[],
  docs: Map<string, string>,
  stage: "before" | "after" | "off",
) {
  const { rerankLimit, candidates } = settings();
  const combine = () => fuseRanks([lexical, semantic], candidates);
  const pool = stage === "before" ? [...semantic] : combine();
  const top = pool.slice(0, rerankLimit);
  const texts = top.map((id) => docs.get(id)!);
  let reranked = false;
  if (stage !== "off" && top.length > 1 && installed("rerank") && canAutoRerank(query, texts)) {
    const scores = await bounded(
      local(
        "rerank",
        top.map(() => query),
        texts,
      ),
    ).catch(() => null);
    if (scores) {
      const ids = top
        .map((id, i) => ({ id, score: scores[i][0] }))
        .sort((a, b) => b.score - a.score)
        .map((row) => row.id);
      pool.splice(0, ids.length, ...ids);
      reranked = true;
    }
  }
  return { ids: stage === "before" ? fuseRanks([lexical, pool], candidates) : pool, reranked };
}

/** The event is the durable source. Only its bounded, re-redacted projection is indexed. */
export class OperationIndex {
  constructor(private db: Database) {
    db.run(`CREATE TABLE IF NOT EXISTS operation_index(
      seq INTEGER PRIMARY KEY,id TEXT UNIQUE NOT NULL,digest TEXT NOT NULL,model TEXT,vector BLOB);
      CREATE VIRTUAL TABLE IF NOT EXISTS operation_text USING fts5(body);
      CREATE TRIGGER IF NOT EXISTS drop_operation_text BEFORE DELETE ON operation_index BEGIN
        DELETE FROM operation_text WHERE rowid=old.rowid;
      END;`);
  }

  /** Prefer distinctive evidence within each priority tier, without starting inference. */
  novelty(events: ToolEvent[]) {
    const scores = new Map<string, number>();
    const { profile, mode } = settings();
    if (mode !== "hybrid" || isCustom(profile) || profile === "openai" || profile === "ollama")
      return scores;
    const dim = dimensions(profile);
    const center = new Float32Array(dim);
    const rows = this.db
      .query<{ id: string; vector: Uint8Array }, [string, string]>(
        `SELECT id,vector FROM operation_index WHERE model=? AND vector IS NOT NULL
       AND id IN (SELECT value FROM json_each(?))`,
      )
      .all(fingerprint(profile), JSON.stringify(events.map((e) => e.id)));
    const vectors = new Map<string, Float32Array>();
    for (const row of rows) {
      if (row.vector.byteLength !== dim * 4) continue;
      const v = new Float32Array(row.vector.slice().buffer);
      if (!validEmbedding(v, dim)) continue;
      vectors.set(row.id, v);
      for (let i = 0; i < dim; i++) center[i] += v[i];
    }
    const length = Math.sqrt(dot(center, center));
    if (length) for (const [id, v] of vectors) scores.set(id, (1 - dot(v, center) / length) / 3);
    return scores;
  }

  async search(
    events: ToolEvent[],
    query: string,
    hybrid: boolean,
    stage: "before" | "after" = "after",
  ) {
    const docs = new Map(events.map((e) => [e.id, operationText(e)]));
    const cfg = settings();
    const profile = cfg.profile;
    const useVectors =
      events.length > 0 &&
      hybrid &&
      cfg.mode === "hybrid" &&
      !isCustom(profile) &&
      profile !== "openai" &&
      profile !== "ollama" &&
      installed(profile);
    const model = useVectors ? fingerprint(profile) : "";
    const dim = useVectors ? dimensions(profile) : 0;
    const vectors = new Map<string, Float32Array>();
    const pending: { id: string; digest: string; text: string }[] = [];
    const lookup = this.db.query<
      { digest: string; model: string; vector: Uint8Array | null },
      [string]
    >("SELECT digest,model,vector FROM operation_index WHERE id=?");
    this.db
      .transaction(() => {
        for (const [id, text] of docs) {
          const digest = createHash("sha256").update(text).digest("hex");
          const row = lookup.get(id);
          if (row?.digest !== digest) {
            this.db.query("DELETE FROM operation_index WHERE id=?").run(id);
            const { lastInsertRowid, changes } = this.db
              .query("INSERT INTO operation_index(id,digest) SELECT id,? FROM events WHERE id=?")
              .run(digest, id);
            if (!changes) continue;
            this.db
              .query("INSERT INTO operation_text(rowid,body) VALUES(?,?)")
              .run(lastInsertRowid, text);
          }
          if (!useVectors) continue;
          if (row?.digest === digest && row.model === model && row.vector?.byteLength === dim * 4) {
            const vec = new Float32Array(row.vector.slice().buffer);
            if (validEmbedding(vec, dim)) {
              vectors.set(id, vec);
              continue;
            }
          }
          pending.push({ id, digest, text });
        }
      })
      .immediate();
    const match = memoryMatch(query);
    const lexical = match
      ? this.db
          .query<{ id: string }, [string, string]>(`SELECT i.id FROM operation_text f
      JOIN operation_index i ON i.rowid=f.rowid WHERE operation_text MATCH ?
      AND i.id IN (SELECT value FROM json_each(?)) ORDER BY rank, i.id`)
          .all(match, JSON.stringify([...docs.keys()]))
          .map((r) => r.id)
      : [];
    const cached = vectors.size;
    let semantic: string[] = [];
    let fallback = hybrid && !useVectors ? "local model unavailable or disabled" : undefined;
    if (useVectors) {
      try {
        const start = performance.now();
        const [needle] = await bounded(local(profile, [query]));
        if (!validEmbedding(needle, dim)) throw new Error("Invalid query vector");
        for (
          let i = 0;
          i < pending.length && performance.now() - start < cfg.timeoutMs;
          i += cfg.batchSize
        ) {
          const batch = pending.slice(i, i + cfg.batchSize);
          const results = await bounded(
            local(
              profile,
              batch.map((p) => p.text),
              undefined,
              undefined,
              "memory",
            ),
          );
          this.db.transaction(() => {
            batch.forEach(({ id, digest }, j) => {
              const vector = results[j];
              if (!validEmbedding(vector, dim)) throw new Error("Invalid event vector");
              this.db
                .query("UPDATE operation_index SET model=?,vector=? WHERE id=? AND digest=?")
                .run(
                  model,
                  new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength),
                  id,
                  digest,
                );
              vectors.set(id, vector);
            });
          })();
        }
        semantic = [...vectors]
          .map(([id, v]) => ({ id, score: dot(needle, v) }))
          .filter((r) => r.score >= cfg.minimumSimilarity)
          .sort((a, b) => b.score - a.score)
          .slice(0, cfg.candidates)
          .map((r) => r.id);
        if (vectors.size < docs.size) fallback = "partial vector coverage; repeat to resume";
      } catch {
        fallback = "local inference failed; lexical results only";
      }
    }
    const result = await rankOperations(
      query,
      lexical,
      semantic,
      docs,
      useVectors && cfg.rerank && !fallback ? stage : "off",
    );
    return {
      ...result,
      coverage: {
        indexed: docs.size,
        cached,
        vectors: vectors.size,
        model: model || undefined,
        fallback,
      },
    };
  }
}
