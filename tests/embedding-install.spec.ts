import { createHash } from "node:crypto";
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { cancelInstall, catalog, folder, install, removeModel } from "../src/embeddings/runtime";
import { getConfig, setConfig } from "../src/core/runtime";
import { defaults } from "../src/embeddings/settings";

vi.mock("../src/embeddings/models.json", async (original) => {
  const { default: models } = await original<{
    default: typeof import("../src/embeddings/models.json");
  }>();
  const spec = { size: 2, sha256: createHash("sha256").update("{}").digest("hex") };
  const files = { "tokenizer.json": spec, "tokenizer_config.json": spec, "mini.onnx": spec };
  return { default: { ...models, mini: { ...models.mini, dim: 2, pool: "mean", files } } };
});
const inference = vi.hoisted(() => ({
  run: vi.fn(),
  release: vi.fn(),
  inputNames: ["input_ids", "attention_mask", "token_type_ids"],
}));
vi.mock("onnxruntime-web", () => ({
  env: { wasm: {} },
  InferenceSession: { create: async () => inference },
  Tensor: class {
    constructor(
      public type: string,
      public data: BigInt64Array,
      public dims: number[],
    ) {}
  },
}));
vi.mock("@huggingface/tokenizers", () => ({
  Tokenizer: class {
    encode(text: string) {
      return { ids: Array.from(text, (c) => c.charCodeAt(0)), token_type_ids: [] };
    }
  },
}));
const original = getConfig();
const model = () => catalog().find((m) => m.key === "mini")!;
const download = vi.fn();
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "models-"));
  vi.stubEnv("MIKROTIK_MODELS_DIR", root);
  vi.stubGlobal(
    "fetch",
    download.mockImplementation(async () => new Response("{}")),
  );
  vi.stubGlobal("Bun", {
    file: (path: string) => ({
      writer: () => ({ write: (part: Uint8Array) => appendFileSync(path, part), end: () => {} }),
    }),
  });
  setConfig({ ...original, memory: { ...original.memory, engine: defaults } });
});
afterEach(async () => {
  await removeModel("mini");
  setConfig(original);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  rmSync(root, { recursive: true, force: true });
});
it("keeps the previous revision on integrity failure and cleans staging on retry", async () => {
  await install("mini");
  expect(model()).toMatchObject({
    installed: true,
    job: { done: 6, total: 6, status: "complete" },
  });
  await install("mini");
  expect(download).toHaveBeenCalledTimes(3);
  for (const body of ["[]", "too long"]) {
    download.mockResolvedValueOnce(new Response(body));
    await expect(install("mini", "redownload")).rejects.toThrow("Invalid file");
    expect(model()).toMatchObject({
      installed: true,
      job: { status: "failed", error: "File integrity check failed." },
    });
    expect(readFileSync(join(folder("mini"), "tokenizer.json"), "utf8")).toBe("{}");
  }
  await install("mini", "redownload");
  expect(readdirSync(join(root, "mini"))).toEqual([model().revision]);
  await removeModel("mini");
  expect(model().present).toBe(false);
});
it("serializes transfers per profile and cancels before publishing any file", async () => {
  const pending = install("mini");
  const duplicate = install("mini");
  const remove = removeModel("mini");
  expect(cancelInstall("mini")).toBe(true);
  await Promise.all([
    expect(duplicate).rejects.toThrow("in progress"),
    expect(remove).rejects.toThrow("Cancel"),
    expect(pending).rejects.toThrow(),
  ]);
  expect(cancelInstall("mini")).toBe(false);
  expect(model()).toMatchObject({ present: false, job: { status: "cancelled" } });
  expect(download).not.toHaveBeenCalled();
});
it("verifies model files in the worker, masks padding and normalizes pooled vectors", async () => {
  await install("mini");
  vi.stubGlobal("onmessage", undefined);
  vi.stubGlobal("postMessage", undefined);
  await import("../src/embedding-worker");
  function run() {
    return new Promise((resolve) => {
      vi.stubGlobal("postMessage", resolve);
      const receive = globalThis.onmessage as (event: MessageEvent) => void;
      receive(
        new MessageEvent("message", {
          data: { profile: "mini", dir: folder("mini"), texts: ["ab", "z"] },
        }),
      );
    });
  }
  const path = join(folder("mini"), "mini.onnx");
  writeFileSync(path, "[]");
  expect(await run()).toMatchObject({ error: expect.stringContaining("Invalid model file") });
  writeFileSync(path, "{}");
  const output = (data: number[], dims = [2, 2, 2]) =>
    inference.run.mockResolvedValueOnce({ last_hidden_state: { data, dims } });
  output([3, 0, 0, 4, 0, 2, 99, 99]);
  expect(await run()).toEqual({
    vectors: [new Float32Array([0.6, 0.8]), new Float32Array([0, 1])],
    backend: "wasm",
  });
  const [inputs] = inference.run.mock.calls[0];
  expect([...inputs.attention_mask.data]).toEqual([1n, 1n, 1n, 0n]);
  expect([...inputs.input_ids.data]).toEqual([97n, 98n, 122n, 1n]);
  output([], [2, 3]);
  expect(await run()).toMatchObject({ error: expect.stringContaining("shape mismatch") });
  output(Array.from({ length: 8 }, () => 0));
  expect(await run()).toMatchObject({ error: expect.stringContaining("Empty embedding") });
});
