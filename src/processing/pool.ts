import { join } from "node:path";
import { getConfig } from "../core/runtime";
import { sampleHost } from "../embeddings/capacity";
import { PROJECT_ROOT } from "../paths";
import type { Job } from "./jobs";

export function automaticWorkers({
  cores,
  total,
}: Pick<ReturnType<typeof sampleHost>, "cores" | "total">) {
  // Reserve a core for the host and budget one GiB per concurrent large report.
  return Math.max(1, Math.min(64, cores - 1, Math.floor(total / 2 ** 30)));
}

type Pending = {
  job: Job;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};
type Slot = {
  worker: Worker & { ref(): void; unref(): void };
  current?: Pending;
  timer?: ReturnType<typeof setTimeout>;
};

const slots = new Set<Slot>();
const models = new Map<Worker, () => boolean>();
const queue: Pending[] = [];
const size = () => slots.size + models.size;
export const workerLimit = () =>
  getConfig()?.dashboard?.maxWorkers || automaticWorkers(sampleHost());

export function workerStatus() {
  return {
    active: size(),
    limit: workerLimit(),
    automatic: automaticWorkers(sampleHost()),
    queued: queue.length,
  };
}

function retire(slot: Slot) {
  clearTimeout(slot.timer);
  slots.delete(slot);
  slot.worker.terminate();
}

function freeSlot() {
  const idle = [...slots].find((s) => !s.current);
  if (idle) {
    retire(idle);
    return true;
  }
  for (const release of models.values()) if (release()) return true;
  return false;
}

// Model workers retain their own memory and replica limits within this ceiling.
export function admitModelWorker() {
  while (size() >= workerLimit()) if (!freeSlot()) throw new Error("Processing workers busy");
}

export function registerModelWorker(worker: Worker, release: () => boolean) {
  models.set(worker, release);
}

export function forgetModelWorker(worker: Worker) {
  models.delete(worker);
  queueMicrotask(schedule);
}

function spawn() {
  const file = join(
    PROJECT_ROOT,
    import.meta.url.endsWith(".ts") ? "src/processing-worker.ts" : "dist/processing-worker.js",
  );
  const worker = new Worker(file, { smol: true }) as Slot["worker"];
  const slot: Slot = { worker };
  slots.add(slot);
  worker.onmessage = ({ data }) => {
    if (!slot.current) return;
    if (data.error) slot.current.reject(new Error(data.error));
    else slot.current.resolve(data.result);
    clearTimeout(slot.timer);
    slot.current = undefined;
    worker.unref();
    slot.timer = setTimeout(() => retire(slot), 30_000);
    slot.timer.unref();
    schedule();
  };
  worker.onerror = () => fail(slot, new Error("Processing worker failed"));
  worker.addEventListener("close", () => fail(slot, new Error("Processing worker exited")));
  return slot;
}

function fail(slot: Slot, error: Error) {
  if (!slots.has(slot)) return;
  retire(slot);
  slot.current?.reject(error);
  queueMicrotask(schedule);
}

function writes(job: Job) {
  return job.type === "insert" || job.type === "prune";
}

export function schedule() {
  const cap = workerLimit();
  while (size() > cap && freeSlot()) {
    /* drain busy workers on completion */
  }
  // Serialize SQLite writes. Reads can use independent WAL snapshots.
  let writing = [...slots].some((s) => s.current && writes(s.current.job));
  while (queue.length && size() <= cap) {
    const index = queue.findIndex((p) => !writing || !writes(p.job));
    if (index < 0) break;
    let slot = [...slots].find((s) => !s.current);
    if (!slot && size() >= cap && !freeSlot()) break;
    const [pending] = queue.splice(index, 1);
    try {
      slot ??= spawn();
      clearTimeout(slot.timer);
      slot.current = pending;
      slot.worker.ref();
      slot.timer = setTimeout(() => fail(slot!, new Error("Processing worker timed out")), 120_000);
      slot.worker.postMessage(pending.job);
      writing ||= writes(pending.job);
    } catch (error) {
      if (slot) retire(slot);
      pending.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }
}

export function processJob<T>(job: Job): Promise<T> {
  return new Promise((resolve, reject) => {
    if (queue.length >= 128) return reject(new Error("Processing queue full"));
    queue.push({ job, resolve: (value) => resolve(value as T), reject });
    schedule();
  });
}
