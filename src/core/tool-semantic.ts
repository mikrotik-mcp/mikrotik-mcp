import { notifyIndex } from "../embeddings/events";
/** Semantic tool search warms independently of registration, authorization and execution. */
import {
  bounded,
  dimensions,
  dot,
  embed,
  fingerprint,
  indexWindow,
  ready,
  settings,
  validEmbedding,
} from "../embeddings/runtime";
import type { Profile } from "../embeddings/settings";
import { profiles } from "../embeddings/settings";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { logger } from "../logger";

export interface SemanticDoc {
  name: string;
  title: string;
  description: string;
}

type Embed = (text: string) => Float32Array;

/** The model reads about 95 words; the title and the first sentence say what a tool is for. */
export function semanticText(doc: SemanticDoc): string {
  const first = doc.description.replace(/\s+/g, " ").split(/(?<=[.!?])\s/)[0] ?? "";
  return `${doc.title}. ${first.slice(0, 220)}`;
}

interface State {
  names: string[];
  vectors: Float32Array;
  dim: number;
  profile: Profile;
  run: (texts: string[]) => Promise<Float32Array[]>;
}

let state: State | null = null;
let generation = 0;
let progress = { done: 0, total: 0, status: "idle", startedAt: 0 };
export const toolIndexStatus = () => ({
  ...progress,
  etaSeconds:
    progress.status === "building" && progress.done && progress.total > progress.done
      ? Math.ceil(
          ((Date.now() - progress.startedAt) * (progress.total - progress.done)) /
            progress.done /
            1000,
        )
      : null,
  profile: state?.profile,
  dimension: state?.dim,
});
export const semanticReady = () => state !== null;
export const multilingual = () => !!state && state.profile !== "english";

export function resetSemanticIndex() {
  generation++;
  state = null;
  progress = { done: 0, total: 0, status: "idle", startedAt: 0 };
}

/** Where the vectors are kept: `MIKROTIK_TOOL_VECTORS`, or `~/.mikrotik-mcp/tool-vectors.bin`. */
const cacheFile = (): string =>
  process.env.MIKROTIK_TOOL_VECTORS || join(homedir(), ".mikrotik-mcp", "tool-vectors.bin");

// Bind the catalog and its ordered payload together. A valid header alone cannot detect
// swapped vectors, and checking dimensions alone cannot detect a partially corrupted file.
function checksum(key: string, body: Uint8Array) {
  return createHash("sha256").update(key).update(body).digest("hex");
}

function loadCache(key: string, count: number, DIM: number): Float32Array | null {
  try {
    const file = readFileSync(cacheFile());
    const body = file.subarray(64);
    if (
      body.byteLength !== count * DIM * 4 ||
      file.subarray(0, 64).toString("utf8") !== checksum(key, body)
    )
      return null;
    return new Float32Array(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength));
  } catch {
    return null;
  }
}

function saveCache(key: string, vectors: Float32Array) {
  try {
    const path = cacheFile();
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.${crypto.randomUUID()}`;
    const body = Buffer.from(vectors.buffer, vectors.byteOffset, vectors.byteLength);
    writeFileSync(tmp, Buffer.concat([Buffer.from(checksum(key, body), "ascii"), body]), {
      mode: 0o600,
      flag: "wx",
    });
    renameSync(tmp, path);
  } catch {
    logger.debug("[tool-search] Could not persist local vectors");
  }
}

/** Only swap the current index after the entire replacement was built successfully. */
export async function startSemanticIndex(docs: SemanticDoc[], testEmbed?: Embed, force = false) {
  const id = ++generation;
  const { toolProfile, batchSize } = settings();
  // Only a known model identifier can enter the cache fingerprint.
  const profile = profiles.find((candidate) => candidate === toolProfile);
  const active = (progress = {
    total: docs.length,
    done: 0,
    status: "building",
    startedAt: Date.now(),
  });
  notifyIndex();
  if (!profile || (!testEmbed && !ready(profile, "tools"))) {
    active.status = "unavailable";
    notifyIndex();
    state = null;
    return;
  }
  const run = testEmbed
    ? async (texts: string[]) => texts.map(testEmbed)
    : (texts: string[]) => embed(profile, texts, "tools");
  try {
    const dim = dimensions(profile),
      texts = docs.map(semanticText);
    const key = createHash("sha256")
      .update(JSON.stringify([fingerprint(profile), dim, docs.map((d) => d.name), texts]))
      .digest("hex");
    const cached = force || testEmbed ? null : loadCache(key, docs.length, dim);
    const vectors = cached ?? new Float32Array(docs.length * dim);
    if (!cached) {
      const current = () => id === generation;
      for (let offset = 0; offset < texts.length && current();) {
        await indexWindow(
          profile,
          async (width) => {
            const batches: Promise<void>[] = [];
            // Keep the original batch boundaries, even as the concurrency limit changes.
            for (let slot = 0; slot < width && offset < texts.length; slot++) {
              const start = offset;
              const batch = texts.slice(start, start + batchSize);
              offset += batch.length;
              const encoded = testEmbed ? run(batch) : embed(profile, batch, "tools", true);
              batches.push(
                encoded.then((rows) => {
                  if (!current() || active.status !== "building") return;
                  if (rows.length !== batch.length) throw new Error("Incomplete embedding batch");
                  for (const [i, v] of rows.entries()) {
                    if (!validEmbedding(v, dim)) throw new Error("Invalid catalog embedding");
                    vectors.set(v, (start + i) * dim);
                  }
                  active.done += rows.length;
                  notifyIndex();
                }),
              );
            }
            await Promise.all(batches);
          },
          current,
        );
        await new Promise((resolve) => setImmediate(resolve));
      }
      if (id !== generation) return;
      if (!testEmbed) saveCache(key, vectors);
    }
    active.done = docs.length;
    active.status = "ready";
    state = { names: docs.map((d) => d.name), vectors, dim, profile, run };
  } catch {
    active.status = "failed";
  } finally {
    notifyIndex();
  }
}

export async function semanticRank(query: string, limit: number) {
  const index = state;
  if (!index) return null;
  try {
    const encoded = await bounded(index.run([query.slice(0, 600)]));
    const q = encoded[0];
    if (state !== index || encoded.length !== 1 || !validEmbedding(q, index.dim)) return null;
    const { names, vectors, dim } = index;
    return names
      .map((name, i) => ({ name, sim: dot(q, vectors.subarray(i * dim, (i + 1) * dim)) }))
      .sort((a, b) => b.sim - a.sim)
      .slice(0, limit);
  } catch {
    return null;
  }
}

/**
 * Merge two rankings by reciprocal rank: a tool that is high in both lists
 * wins over one that is first in only one. Returns names, best first.
 */
export function fuseRanks(lists: string[][], limit: number, k = 20): string[] {
  const score = new Map<string, number>();
  for (const list of lists)
    list.forEach((name, index) => score.set(name, (score.get(name) ?? 0) + 1 / (k + index)));
  return Array.from(score)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([name]) => name);
}
