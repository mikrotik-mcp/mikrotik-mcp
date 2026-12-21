import { test, vi, expect } from "vite-plus/test";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const runtime = vi.hoisted(() => ({ run: vi.fn(), release: vi.fn() }));
vi.mock("onnxruntime-web", () => ({
  env: { wasm: {} },
  Tensor: class {
    constructor(
      public type: string,
      public data: unknown,
      public dims: number[],
    ) {}
  },
  InferenceSession: {
    create: async () => ({
      ...runtime,
      inputNames: ["input_ids", "attention_mask", "token_type_ids"],
      outputNames: ["output"],
    }),
  },
}));
vi.mock("@huggingface/tokenizers", () => ({
  Tokenizer: class {
    encode(text: string) {
      return { ids: Array.from(text, (_, i) => i + 1), token_type_ids: [] };
    }
  },
}));
vi.mock("../src/embeddings/models.json", async () => {
  const file = { size: 2, sha256: createHash("sha256").update("{}").digest("hex") };
  const def = {
    dim: 2,
    pool: "mean",
    files: {
      "tokenizer.json": file,
      "tokenizer_config.json": file,
      "text_encoder.onnx": file,
      "vision_encoder.onnx": file,
    },
  };
  return { default: { clip: def, mini: def, mpnet: def, english: def, rerank: def, bge: def } };
});
test("worker respects token limits, pools real tokens, and validates image and output dimensions", async () => {
  const dir = mkdtempSync(join(tmpdir(), "worker-"));
  for (const name of [
    "tokenizer.json",
    "tokenizer_config.json",
    "text_encoder.onnx",
    "vision_encoder.onnx",
  ])
    writeFileSync(join(dir, name), "{}");
  vi.stubGlobal("onmessage", undefined);
  vi.stubEnv("MIKROTIK_BGE_PROVIDER", "wasm");
  type Reply = { error?: string; vectors: Float32Array[] };
  const send = (profile: string, texts: string[], pixels?: Uint8Array) =>
    new Promise<Reply>((resolve) => {
      vi.stubGlobal("postMessage", resolve);
      (globalThis.onmessage as (event: MessageEvent) => void)(
        new MessageEvent("message", { data: { dir, profile, texts, pixels } }),
      );
    });
  try {
    await import("../src/embedding-worker");
    runtime.run.mockResolvedValueOnce({
      last_hidden_state: { data: [3, 4, 0, 0, 1, 0, 0, 100], dims: [2, 2, 2] },
    });
    const first = await send("mini", ["ab", "c"]);
    expect(first.vectors[0]?.[0]).toBeCloseTo(0.6);
    expect(Array.from(first.vectors[1]!)).toEqual([1, 0]);
    expect(Array.from(runtime.run.mock.calls[0]![0].attention_mask.data)).toEqual([1n, 1n, 1n, 0n]);
    runtime.run.mockResolvedValue({ output: { data: [3, 4], dims: [1, 2] } });
    for (const profile of ["clip", "mpnet", "bge", "english", "rerank"]) {
      const output = await send(profile, ["a".repeat(300)]);
      expect(runtime.run.mock.lastCall![0].input_ids.data.at(-1)).toBe(300n);
      expect(output.vectors[0]?.[0]).toBeCloseTo(profile === "rerank" ? 3 : 0.6);
    }
    expect((await send("clip", [""], new Uint8Array(1))).error).toContain("Invalid image");
    const rgb = new Uint8Array(224 * 224 * 3);
    expect((await send("mini", [""], rgb)).error).toContain("Invalid image");
    runtime.run.mockResolvedValueOnce({ image_embeds: { data: [0, 1], dims: [1, 2] } });
    expect((await send("clip", [""], rgb)).vectors[0]?.[1]).toBe(1);
    expect(runtime.run.mock.lastCall![0].pixel_values.dims).toEqual([1, 3, 224, 224]);
    runtime.run.mockResolvedValueOnce({ text_embeds: { data: [0], dims: [1, 1] } });
    expect((await send("mini", ["a"])).error).toContain("shape mismatch");
    runtime.run.mockResolvedValueOnce({ text_embeds: { data: [0, 0], dims: [1, 2] } });
    expect((await send("mini", ["a"])).error).toContain("Empty embedding");
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  }
});
