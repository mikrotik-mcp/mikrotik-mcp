import type { EngineSettings, LocalProfile, Profile } from "./settings";
import { defaults, isCustom, localProfiles } from "./settings";
import { headers, providerDimension, resolveProvider } from "./providers";
import { capacity, sampleHost } from "./capacity";
import type { Transfer } from "./transfer";
import { transferStats } from "./transfer";
import { notifyIndex } from "./events";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, renameSync, statfsSync, statSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { getConfig } from "../core/runtime";
import { assertMemorySafe } from "../memory/knowledge";
import models from "./models.json";

import {
  admitModelWorker,
  workerLimit as serverWorkerLimit,
  registerModelWorker,
  forgetModelWorker,
  schedule,
} from "../processing/pool";
import { PROJECT_ROOT } from "../paths";

type Runner = {
  key: LocalProfile;
  cold: boolean;
  indexing?: "memory" | "tools";
  worker: Worker & { ref(): void; unref(): void };
  last: number;
  pending: number;
  chain: Promise<void>;
  idle?: ReturnType<typeof setTimeout>;
  reject?: (reason: Error) => void;
};
const workers = new Set<Runner>();
const matching = (key: LocalProfile) => [...workers].filter((w) => w.key === key);
const busy = (key: LocalProfile) => matching(key).some((w) => w.pending);
export const settings = (): EngineSettings => getConfig()?.memory?.engine ?? defaults;
export const home = () =>
  process.env.MIKROTIK_MODELS_DIR || join(homedir(), ".mikrotik-mcp", "models");
export const folder = (key: LocalProfile) => join(home(), key, models[key].revision);
export const fingerprint = (key: Profile) =>
  isCustom(key)
    ? key
    : key === "ollama"
      ? "ollama:nomic-embed-text"
      : key === "openai"
        ? "openai:text-embedding-3-small"
        : `${key}:${models[key].revision}:int8:v1`;
export const dimensions = (key: Profile) =>
  isCustom(key)
    ? providerDimension(key)
    : key === "ollama"
      ? 768
      : key === "openai"
        ? 1536
        : models[key].dim;

export function installed(key: LocalProfile) {
  return Object.entries(models[key].files).every(
    ([name, spec]) =>
      statSync(join(folder(key), name), { throwIfNoEntry: false })?.size === spec.size,
  );
}

export function ready(key: Profile, corpus: "memory" | "tools") {
  if (!isCustom(key) && key !== "openai" && key !== "ollama") return installed(key);
  // A generation can outlive a provider change. An old vector must never authorize further egress.
  const s = settings();
  if ((corpus === "tools" ? s.toolProfile : s.profile) !== key) return false;
  return (
    key === "ollama" ||
    ((isCustom(key) ? !!resolveProvider(key) : !!process.env.OPENAI_API_KEY) &&
      (corpus === "tools" ? s.allowCloudTools : s.allowCloudMemory))
  );
}

const bytes = (key: LocalProfile) =>
  Object.values(models[key].files).reduce((n, f) => n + f.size, 0);
const estimate = (key: LocalProfile) => 4 * bytes(key);
const loadingBytes = () => [...workers].reduce((n, w) => n + (w.cold ? estimate(w.key) : 0), 0);

export function indexResources() {
  const { idle, cores, available } = sampleHost();
  return {
    cores,
    idle,
    available,
    limit: Math.min(settings().workerLimit, serverWorkerLimit()),
    memory: [...workers].filter((w) => w.indexing === "memory").length,
    tools: [...workers].filter((w) => w.indexing === "tools").length,
  };
}

/** Both producers acquire capacity before claiming work. Dispatch synchronously
 * so the next producer sees pending workers and outstanding cold allocations. */
export async function indexWindow(
  key: Profile,
  dispatch: (width: number) => Promise<void>,
  current: () => boolean,
) {
  if (isCustom(key) || key === "openai" || key === "ollama") {
    if (current()) await dispatch(1);
    return;
  }
  while (current()) {
    const running = [...workers].filter((w) => w.pending);
    const { workerLimit, ramMB } = settings();
    const width = capacity(sampleHost(), {
      limit: Math.min(workerLimit, serverWorkerLimit()),
      ramMB,
      busy: running.length,
      warm: matching(key).filter((w) => !w.pending).length,
      loadingBytes: loadingBytes(),
      modelBytes: estimate(key),
      rss: process.memoryUsage().rss,
    });
    if (width > 0) return dispatch(width);
    await Promise.race(running.map((w) => w.chain));
  }
}

const jobs = new Map<LocalProfile, Transfer>();
const transfers = new Map<LocalProfile, { controller: AbortController; reserved: boolean }>();
const removing = new Set<LocalProfile>();

export function catalog() {
  return localProfiles.map((key) => {
    const job = jobs.get(key);
    return {
      key,
      repo: models[key].repo,
      revision: models[key].revision,
      dim: models[key].dim,
      bytes: bytes(key),
      installed: installed(key),
      present: existsSync(folder(key)),
      removing: removing.has(key),
      warm: matching(key).length > 0,
      job: job ? { ...job, ...transferStats(job) } : undefined,
    };
  });
}

export function cancelInstall(key: LocalProfile) {
  const transfer = transfers.get(key);
  if (!transfer) return false;
  transfer.controller.abort();
  return true;
}

/** Reserve the remaining staging bytes in the same turn as the free-space check.
 * The old revision stays on disk until the entire replacement verifies. */
function reserveSpace(key: LocalProfile, tmp: string, job: Transfer) {
  const fs = statfsSync(tmp);
  let required = job.total + 10 * 1024 ** 2;
  for (const [other, transfer] of transfers) {
    if (!transfer.reserved) continue;
    const active = jobs.get(other)!;
    required += active.total - active.done;
  }
  if (fs.bavail * fs.bsize < required) throw new Error("Storage limit");
  transfers.get(key)!.reserved = true;
}

/** Stage exactly the pinned files, never a path or URL supplied by a dashboard client. */
export async function install(
  key: LocalProfile,
  action: "install" | "redownload" | "import" = "install",
) {
  const offline = action === "import";
  if (removing.has(key)) throw new Error("Removal in progress");
  if (transfers.has(key)) throw new Error("A transfer for this model is in progress");
  if (!offline && !settings().downloads) throw new Error("Model downloads disabled");
  const replacing = installed(key);
  if (replacing && action !== "redownload") return;
  const dir = folder(key),
    tmp = `${dir}.${randomUUID()}`;
  const job: Transfer = {
    id: randomUUID(),
    source: offline ? "import" : action === "redownload" ? "redownload" : "download",
    startedAt: Date.now(),
    done: 0,
    total: bytes(key),
    status: "running",
  };
  const controller = new AbortController();
  const signal = controller.signal;
  transfers.set(key, { controller, reserved: false });
  jobs.set(key, job);
  notifyIndex();
  try {
    // Account for new installs before yielding. A pinned replacement doesn't
    // increase the final footprint, even if the quota was lowered meanwhile.
    const projected = catalog().reduce(
      (n, x) => n + (x.installed || x.job?.status === "running" ? x.bytes : 0),
      0,
    );
    if (!replacing && projected > settings().diskMB * 1048576) throw new Error("Storage limit");
    await mkdir(tmp, { recursive: true, mode: 0o700 });
    signal.throwIfAborted();
    reserveSpace(key, tmp, job);
    const def = models[key];
    for (const [name, spec] of Object.entries(def.files)) {
      signal.throwIfAborted();
      job.file = name;
      notifyIndex();
      const target = join(tmp, name);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      signal.throwIfAborted();
      const response = offline
        ? new Response(globalThis.Bun.file(join(home(), "imports", key, name)))
        : await fetch(`https://huggingface.co/${def.repo}/resolve/${def.revision}/${name}`, {
            signal: AbortSignal.any([signal, AbortSignal.timeout(1800000)]),
          });
      if (!response.ok || !response.body) throw new Error("Download failed");
      const hash = createHash("sha256");
      const writer = globalThis.Bun.file(target).writer();
      let size = 0;
      try {
        for await (const part of response.body) {
          signal.throwIfAborted();
          size += part.byteLength;
          if (size > spec.size) throw new Error("Invalid file length");
          hash.update(part);
          await writer.write(part);
          job.done += part.byteLength;
          notifyIndex();
        }
      } finally {
        await writer.end();
      }
      if (size !== spec.size || hash.digest("hex") !== spec.sha256)
        throw new Error("Invalid file hash");
    }
    signal.throwIfAborted();
    // Keep serving the pinned revision throughout download and verification. Do
    // both same-filesystem renames in one turn so readers never see a gap.
    const previous = `${tmp}.previous`;
    const replace = existsSync(dir);
    if (replace) renameSync(dir, previous);
    try {
      renameSync(tmp, dir);
    } catch (error) {
      if (replace) renameSync(previous, dir);
      throw error;
    }
    job.status = "complete";
    transfers.delete(key);
    if (!busy(key)) release(key);
    if (replace)
      await rm(previous, { recursive: true, force: true }).catch(() => {
        job.error = "Installed successfully. Could not clear the previous files.";
      });
  } catch (e) {
    job.status = signal.aborted ? "cancelled" : "failed";
    if (!signal.aborted) {
      const reason = e instanceof Error ? e.message : "";
      job.error =
        reason === "Storage limit"
          ? "Insufficient storage or model quota."
          : reason.startsWith("Invalid file")
            ? "File integrity check failed."
            : offline
              ? "Check the offline folder and pinned filenames."
              : "Download failed. Check connectivity and retry.";
    }
    throw e;
  } finally {
    job.finishedAt = Date.now();
    if (transfers.get(key)?.controller === controller) transfers.delete(key);
    notifyIndex();
    await rm(tmp, { recursive: true, force: true });
  }
}

export function release(key: LocalProfile) {
  for (const item of matching(key)) stop(item);
}

function stop(item: Runner) {
  if (!workers.delete(item)) return;
  notifyIndex();
  clearTimeout(item.idle);
  item.worker.terminate();
  forgetModelWorker(item.worker);
  item.reject?.(new Error("Worker closed"));
}

export async function removeModel(key: LocalProfile) {
  if (jobs.get(key)?.status === "running") throw new Error("Cancel the installation first");
  if (removing.has(key) || busy(key)) throw new Error("Model busy");
  removing.add(key);
  try {
    release(key);
    await rm(folder(key), { recursive: true, force: true });
    jobs.delete(key);
  } finally {
    removing.delete(key);
    notifyIndex();
  }
}

function start(key: LocalProfile): Runner {
  if (removing.has(key) || !installed(key)) throw new Error("Model not installed");
  const { ramMB, workerLimit } = settings();
  // Admission only. WASM activation buffers also depend on sequence length and batch size.
  const overBudget = () =>
    ramMB > 0 && process.memoryUsage().rss + loadingBytes() + estimate(key) > ramMB * 1048576;
  while (workers.size >= workerLimit || overBudget()) {
    if (!workers.size) throw new Error("Model memory budget exceeded");
    const idle = [...workers].filter((v) => !v.pending).sort((a, b) => a.last - b.last)[0];
    if (!idle) throw new Error("Model workers busy");
    stop(idle);
  }
  const file = join(
    PROJECT_ROOT,
    import.meta.url.endsWith(".ts") ? "src/embedding-worker.ts" : "dist/embedding-worker.js",
  );
  admitModelWorker();
  const worker = new Worker(file, { smol: true }) as Runner["worker"];
  const entry: Runner = {
    key,
    cold: true,
    worker,
    last: Date.now(),
    pending: 0,
    chain: Promise.resolve(),
  };
  workers.add(entry);
  registerModelWorker(worker, () => {
    if (entry.pending) return false;
    stop(entry);
    return true;
  });
  notifyIndex();
  return entry;
}

/** Serialize inference in each worker. A stalled worker cannot block the server or grow the queue indefinitely. */
export async function local(
  key: LocalProfile,
  texts: string[],
  pairs?: string[],
  pixels?: Uint8Array,
  indexing?: "memory" | "tools",
) {
  // An interactive query or reranker may need a different model while all slots
  // are occupied by replicas. Let it take the next free slot before more batches.
  if (!indexing && !matching(key).length && workers.size >= settings().workerLimit) {
    const running = [...workers].filter((w) => w.indexing);
    if (running.length && [...workers].every((w) => w.pending))
      await bounded(Promise.race(running.map((w) => w.chain)));
  }
  const existing = matching(key).sort((a, b) => a.pending - b.pending)[0];
  const r = existing && (!indexing || !existing.pending) ? existing : start(key);
  if (r.pending >= 16) throw new Error("Embedding queue full");
  clearTimeout(r.idle);
  r.pending++;
  if (indexing) {
    r.indexing = indexing;
    notifyIndex();
  }
  r.worker.ref();
  const task = r.chain.then(
    () =>
      new Promise<Float32Array[]>((resolve, reject) => {
        if (!workers.has(r)) {
          reject(new Error("Model unloaded"));
          return;
        }
        const timer = setTimeout(() => stop(r), 120000);
        r.reject = (err) => {
          clearTimeout(timer);
          reject(err);
        };
        r.worker.onmessage = ({ data }) => {
          clearTimeout(timer);
          if (data.error) {
            reject(new Error("Local inference failed"));
            stop(r);
          } else {
            r.cold = false;
            resolve(data.vectors);
          }
        };
        r.worker.onerror = () => stop(r);
        r.worker.postMessage({ profile: key, dir: folder(key), texts, pairs, pixels });
      }),
  );
  r.chain = task.then(
    () => {},
    () => {},
  );
  try {
    return await task;
  } finally {
    r.pending--;
    if (indexing) {
      r.indexing = undefined;
      notifyIndex();
    }
    r.last = Date.now();
    if (!r.pending && workers.has(r)) {
      r.worker.unref();
      // Retire surplus replicas promptly when a rebuild finishes.
      const ttl = matching(key)[0] === r ? settings().idleSeconds : 10;
      r.idle = setTimeout(() => stop(r), ttl * 1000);
      r.idle.unref();
      schedule();
    }
  }
}

export function unit(input: number[] | Float32Array, dim: number) {
  if (input.length !== dim || !input.every(Number.isFinite)) throw new Error("Invalid embedding");
  const norm = Math.hypot(...input);
  if (!Number.isFinite(norm) || !norm) throw new Error("Invalid embedding norm");
  return Float32Array.from(input, (x) => x / norm);
}

export async function embed(
  key: Profile,
  texts: string[],
  corpus: "memory" | "tools",
  indexing = false,
) {
  if (!ready(key, corpus)) throw new Error("Model unavailable");
  if (!isCustom(key) && key !== "openai" && key !== "ollama")
    return local(key, texts, undefined, undefined, indexing ? corpus : undefined);
  const custom = isCustom(key) ? resolveProvider(key) : null;
  if (isCustom(key) && !custom) throw new Error("Missing provider");
  const cloud = key !== "ollama";
  if (cloud) for (const text of texts) assertMemorySafe(text);
  const response = await fetch(
    custom
      ? `${custom.url}/embeddings`
      : cloud
        ? "https://api.openai.com/v1/embeddings"
        : "http://127.0.0.1:11434/api/embed",
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(settings().timeoutMs),
      headers: headers(custom ? custom.key : cloud ? (process.env.OPENAI_API_KEY ?? "") : ""),
      body: JSON.stringify({
        input: texts,
        ...(custom ? { encoding_format: "float" } : {}),
        model: custom ? custom.model : cloud ? "text-embedding-3-small" : "nomic-embed-text",
      }),
    },
  );
  if (!response.ok) throw new Error("Embedding service unavailable");
  const result = (await response.json()) as {
    data?: { embedding: number[]; index: number }[];
    embeddings?: number[][];
  };
  // A correct count alone does not bind each vector to its input text.
  const rows = cloud ? result.data?.sort((a, b) => a.index - b.index) : undefined;
  if (cloud && (!rows || rows.some((row, i) => row.index !== i)))
    throw new Error("Invalid embedding response indices");
  const vectors = cloud ? rows?.map((row) => row.embedding) : result.embeddings;
  if (!Array.isArray(vectors) || vectors.length !== texts.length)
    throw new Error("Incomplete embedding batch");
  return vectors.map((v) => unit(v, dimensions(key)));
}

export async function bounded<T>(task: Promise<T>, ms = settings().timeoutMs): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      task,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Embedding timeout")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Cosine ranking assumes a unit vector. Float32 normalization introduces small rounding errors. */
export function validEmbedding(
  vector: Float32Array | undefined,
  dimension: number,
): vector is Float32Array {
  return !!vector && vector.length === dimension && Math.abs(dot(vector, vector) - 1) < 0.001;
}

export function dot(a: Float32Array, b: Float32Array) {
  if (a.length !== b.length) return -1;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}
