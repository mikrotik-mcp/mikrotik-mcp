import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { getConfig, setConfig } from "../src/core/runtime";
import * as host from "../src/embeddings/capacity";
import models from "../src/embeddings/models.json";
import {
  embed,
  folder,
  indexResources,
  indexWindow,
  release,
  removeModel,
} from "../src/embeddings/runtime";
import { defaults } from "../src/embeddings/settings";

const { sizes } = vi.hoisted(() => ({ sizes: new Map<string, number>() }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return {
    ...fs,
    statSync: (path: string, options?: import("node:fs").StatOptions) =>
      sizes.has(path) ? { size: sizes.get(path) } : fs.statSync(path, options),
  };
});

const machines: FakeWorker[] = [];
class FakeWorker {
  constructor() {
    machines.push(this);
  }
  ref = vi.fn();
  unref = vi.fn();
  terminate = vi.fn();
  postMessage = vi.fn();
  onmessage!: (event: { data: { vectors: Float32Array[] } }) => void;
  finish() {
    this.onmessage({ data: { vectors: [new Float32Array([1])] } });
  }
}

const original = getConfig();
const abundant = { cores: 8, idle: 7, available: 8 * 2 ** 30, total: 16 * 2 ** 30 };
beforeEach(() => {
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubEnv("MIKROTIK_MODELS_DIR", "/mock-models");
  vi.spyOn(host, "sampleHost").mockReturnValue(abundant);
  for (const [file, info] of Object.entries(models.mini.files))
    sizes.set(join(folder("mini"), file), info.size);
  setConfig({
    ...original,
    memory: { ...original.memory, engine: { ...defaults, workerLimit: 2 } },
  });
});
afterEach(() => {
  release("mini");
  machines.length = 0;
  setConfig(original);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const batch = (corpus: "memory" | "tools") =>
  indexWindow(
    "mini",
    async () => {
      await embed("mini", ["row"], corpus, true);
    },
    () => true,
  );

test("two corpora can use the same local model concurrently without exceeding the shared limit", async () => {
  const memory = batch("memory");
  const tools = batch("tools");
  const waiting = batch("tools");
  await Promise.resolve();
  expect(indexResources()).toMatchObject({ memory: 1, tools: 1, limit: 2 });
  expect(machines).toHaveLength(2);
  expect(machines.every((w) => w.postMessage.mock.calls.length === 1)).toBe(true);
  await expect(removeModel("mini")).rejects.toThrow("Model busy");
  machines[1].finish();
  await tools;
  await vi.waitFor(() => expect(machines[1].postMessage).toHaveBeenCalledTimes(2));
  expect(machines).toHaveLength(2);
  machines[0].finish();
  machines[1].finish();
  await Promise.all([memory, waiting]);
  release("mini");
  expect(machines.every((w) => w.terminate.mock.calls.length === 1)).toBe(true);
  expect(indexResources()).toMatchObject({ memory: 0, tools: 0 });
});

test("resource pressure delays admission and a cancelled waiter never starts", async () => {
  const catalog = batch("tools");
  vi.mocked(host.sampleHost).mockReturnValue({ ...abundant, idle: 0 });
  let current = true;
  const dispatch = vi.fn(async () => {});
  const waiting = indexWindow("mini", dispatch, () => current);
  await Promise.resolve();
  current = false;
  machines[0].finish();
  await Promise.all([catalog, waiting]);
  expect(dispatch).not.toHaveBeenCalled();
  expect(machines).toHaveLength(1);
});

test("external providers keep one batch per window", async () => {
  const dispatch = vi.fn(async (_width: number) => {});
  for (const key of ["openai", "ollama"] as const) await indexWindow(key, dispatch, () => true);
  expect(dispatch.mock.calls).toEqual([[1], [1]]);
  expect(machines).toHaveLength(0);
});
