import { transferStats } from "./transfer";
import type { Transfer } from "./transfer";
import { notifyIndex } from "./events";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, renameSync, statSync } from "node:fs";
import { mkdir, rm, statfs } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { getConfig } from "../core/runtime";
import { assertMemorySafe } from "../memory/knowledge";
import models from "./models.json";
import type { EngineSettings, LocalProfile, Profile } from "./settings";
import { defaults, localProfiles } from "./settings";

import { PROJECT_ROOT } from "../paths";

type Runner = {
  worker: Worker & { ref(): void; unref(): void };
  last: number;
  pending: number;
  chain: Promise<void>;
  idle?: ReturnType<typeof setTimeout>;
  reject?: (reason: Error) => void;
};
const workers = new Map<LocalProfile, Runner>();
export const settings = (): EngineSettings => getConfig()?.memory?.engine ?? defaults;
export const home = () =>
  process.env.MIKROTIK_MODELS_DIR || join(homedir(), ".mikrotik-mcp", "models");
export const folder = (key: LocalProfile) => join(home(), key, models[key].revision);
export const fingerprint = (key: Profile) =>
  key === "ollama"
    ? "ollama:nomic-embed-text"
    : key === "openai"
      ? "openai:text-embedding-3-small"
      : `${key}:${models[key].revision}:int8:v1`;
export const dimensions = (key: Profile) =>
  key === "ollama" ? 768 : key === "openai" ? 1536 : models[key].dim;

export function installed(key: LocalProfile) {
  return Object.entries(models[key].files).every(
    ([name, spec]) =>
      statSync(join(folder(key), name), { throwIfNoEntry: false })?.size === spec.size,
  );
}

export function ready(key: Profile, corpus: "memory" | "tools") {
  if (key !== "openai" && key !== "ollama") return installed(key);
  // A generation can outlive a provider change. An old vector must never authorize further egress.
  const s = settings();
  if ((corpus === "tools" ? s.toolProfile : s.profile) !== key) return false;
  return (
    key === "ollama" ||
    (!!process.env.OPENAI_API_KEY && (corpus === "tools" ? s.allowCloudTools : s.allowCloudMemory))
  );
}

const bytes = (key: LocalProfile) =>
  Object.values(models[key].files).reduce((n, f) => n + f.size, 0);
const jobs = new Map<LocalProfile, Transfer>();
let controller: AbortController | undefined;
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
      warm: workers.has(key),
      job: job ? { ...job, ...transferStats(job) } : undefined,
    };
  });
}

export function cancelInstall() {
  controller?.abort();
}

/** Stage exactly the pinned files, never a path or URL supplied by a dashboard client. */
export async function install(
  key: LocalProfile,
  action: "install" | "redownload" | "import" = "install",
) {
  const offline = action === "import";
  if (removing.has(key)) throw new Error("Removal in progress");
  if (controller) throw new Error("A model installation is in progress");
  if (!offline && !settings().downloads) throw new Error("Model downloads disabled");
  if (installed(key) && action !== "redownload") return;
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
  controller = new AbortController();
  const signal = controller.signal;
  jobs.set(key, job);
  notifyIndex();
  try {
    await mkdir(tmp, { recursive: true, mode: 0o700 });
    const fs = await statfs(tmp);
    if (
      fs.bavail * fs.bsize < job.total + 10485760 ||
      catalog().reduce((n, x) => n + (x.installed && x.key !== key ? x.bytes : 0), job.total) >
        settings().diskMB * 1048576
    )
      throw new Error("Storage limit");
    const def = models[key];
    for (const [name, spec] of Object.entries(def.files)) {
      signal.throwIfAborted();
      job.file = name;
      notifyIndex();
      const target = join(tmp, name);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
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
    if (!workers.get(key)?.pending) release(key);
    if (replace)
      await rm(previous, { recursive: true, force: true }).catch(() => {
        job.error = "Installed successfully. Could not clear the previous files.";
      });
    job.status = "complete";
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
    controller = undefined;
    notifyIndex();
    await rm(tmp, { recursive: true, force: true });
  }
}

export function release(key: LocalProfile) {
  const item = workers.get(key);
  if (!item) return;
  workers.delete(key);
  notifyIndex();
  clearTimeout(item.idle);
  item.worker.terminate();
  item.reject?.(new Error("Worker closed"));
}

export async function removeModel(key: LocalProfile) {
  if (jobs.get(key)?.status === "running") throw new Error("Cancel the installation first");
  if (removing.has(key) || workers.get(key)?.pending) throw new Error("Model busy");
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
    ramMB > 0 && process.memoryUsage().rss + bytes(key) * 4 > ramMB * 1048576;
  while (workers.size >= workerLimit || overBudget()) {
    if (!workers.size) throw new Error("Model memory budget exceeded");
    const idle = [...workers]
      .filter(([, v]) => !v.pending)
      .sort((a, b) => a[1].last - b[1].last)[0];
    if (!idle) throw new Error("Model workers busy");
    release(idle[0]);
  }
  const file = join(
    PROJECT_ROOT,
    import.meta.url.endsWith(".ts") ? "src/embedding-worker.ts" : "dist/embedding-worker.js",
  );
  const worker = new Worker(file, { smol: true }) as Runner["worker"];
  const entry = { worker, last: Date.now(), pending: 0, chain: Promise.resolve() };
  workers.set(key, entry);
  notifyIndex();
  return entry;
}

/** Serialize inference in each worker. A stalled worker cannot block the server or grow the queue indefinitely. */
export async function local(
  key: LocalProfile,
  texts: string[],
  pairs?: string[],
  pixels?: Uint8Array,
) {
  const r = workers.get(key) ?? start(key);
  if (r.pending >= 16) throw new Error("Embedding queue full");
  clearTimeout(r.idle);
  r.pending++;
  r.worker.ref();
  const task = r.chain.then(
    () =>
      new Promise<Float32Array[]>((resolve, reject) => {
        if (workers.get(key) !== r) {
          reject(new Error("Model unloaded"));
          return;
        }
        const timer = setTimeout(() => release(key), 120000);
        r.reject = (err) => {
          clearTimeout(timer);
          reject(err);
        };
        r.worker.onmessage = ({ data }) => {
          clearTimeout(timer);
          if (data.error) {
            reject(new Error("Local inference failed"));
            release(key);
          } else resolve(data.vectors);
        };
        r.worker.onerror = () => release(key);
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
    r.last = Date.now();
    if (!r.pending && workers.get(key) === r) {
      r.worker.unref();
      r.idle = setTimeout(() => release(key), settings().idleSeconds * 1000);
      r.idle.unref();
    }
  }
}

export function unit(input: number[] | Float32Array, dim: number) {
  if (input.length !== dim || !input.every(Number.isFinite)) throw new Error("Invalid embedding");
  const norm = Math.hypot(...input);
  if (!Number.isFinite(norm) || !norm) throw new Error("Invalid embedding norm");
  return Float32Array.from(input, (x) => x / norm);
}

export async function embed(key: Profile, texts: string[], corpus: "memory" | "tools") {
  if (!ready(key, corpus)) throw new Error("Model unavailable");
  if (key !== "openai" && key !== "ollama") return local(key, texts);
  const cloud = key === "openai";
  if (cloud) for (const text of texts) assertMemorySafe(text);
  const response = await fetch(
    cloud ? "https://api.openai.com/v1/embeddings" : "http://127.0.0.1:11434/api/embed",
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(settings().timeoutMs),
      headers: {
        "content-type": "application/json",
        ...(cloud ? { authorization: `Bearer ${process.env.OPENAI_API_KEY}` } : {}),
      },
      body: JSON.stringify({
        input: texts,
        model: cloud ? "text-embedding-3-small" : "nomic-embed-text",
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
