/** Model files are always local. Only the installer is allowed to contact the model host. */
import { createHash } from "node:crypto";
import * as ort from "onnxruntime-web";
import { Tokenizer } from "@huggingface/tokenizers";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import models from "./embeddings/models.json";
import type { LocalProfile } from "./embeddings/settings";

ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
let tokenizer: Tokenizer;
let session: ort.InferenceSession;
let loaded = "";
interface Request {
  profile: LocalProfile;
  dir: string;
  texts: string[];
  pairs?: string[];
  pixels?: Uint8Array;
}
async function infer({ profile, dir, texts, pairs, pixels }: Request) {
  const def = models[profile];
  const model = Object.keys(def.files).find(
    (name) =>
      name.endsWith(".onnx") && (profile !== "clip" || name.includes(pixels ? "vision_" : "text_")),
  )!;
  if (loaded !== dir + model) {
    if (session) await session.release();
    loaded = "";
    const checked = (name: string) => {
      const buffer = readFileSync(join(dir, name));
      const meta = (def.files as Record<string, { size: number; sha256: string }>)[name];
      if (
        !meta ||
        buffer.length !== meta.size ||
        createHash("sha256").update(buffer).digest("hex") !== meta.sha256
      )
        throw new Error("Invalid model file");
      return buffer;
    };
    const json = (name: string) => JSON.parse(checked(name).toString());
    tokenizer = new Tokenizer(json("tokenizer.json"), json("tokenizer_config.json"));
    session = await ort.InferenceSession.create(checked(model), {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "all",
    });
    loaded = dir + model;
  }
  const inputs: Record<string, ort.Tensor> = {};
  let width = 1;
  const lengths: number[] = [];
  if (pixels) {
    if (pixels.length !== 224 * 224 * 3 || profile !== "clip") throw new Error("Invalid image");
    const values = new Float32Array(pixels.length);
    for (let i = 0; i < pixels.length; i++) {
      const c = i % 3;
      values[c * 224 * 224 + Math.floor(i / 3)] =
        (pixels[i] / 255 - [0.48145466, 0.4578275, 0.40821073][c]) /
        [0.26862954, 0.26130258, 0.27577711][c];
    }
    inputs.pixel_values = new ort.Tensor("float32", values, [1, 3, 224, 224]);
  } else {
    const max = profile === "clip" ? 77 : profile === "mini" || profile === "mpnet" ? 128 : 256;
    const tokens = texts.map((text, i) =>
      tokenizer.encode(text.slice(0, 4000), {
        text_pair: pairs?.[i]?.slice(0, 4000),
        return_token_type_ids: true,
      }),
    );
    width = Math.min(max, Math.max(...tokens.map((t) => t.ids.length)));
    for (const t of tokens) lengths.push(Math.min(width, t.ids.length));
    for (const key of session.inputNames) {
      const ids = new BigInt64Array(texts.length * width);
      for (const [i, t] of tokens.entries()) {
        for (let j = 0; j < width; j++) {
          const pos = j === width - 1 && t.ids.length > width ? t.ids.length - 1 : j;
          const n =
            key === "attention_mask"
              ? Number(j < lengths[i])
              : key === "token_type_ids"
                ? (t.token_type_ids[pos] ?? 0)
                : (t.ids[pos] ?? (profile === "english" || profile === "rerank" ? 0 : 1));
          ids[i * width + j] = BigInt(n);
        }
      }
      inputs[key] = new ort.Tensor("int64", ids, [texts.length, width]);
    }
  }
  const outputs = await session.run(inputs);
  const out =
    outputs[pixels ? "image_embeds" : "text_embeds"] ??
    outputs.logits ??
    outputs.last_hidden_state ??
    outputs[session.outputNames[0]];
  if (out.dims.at(-1) !== def.dim || out.dims[0] !== texts.length)
    throw new Error("Model output shape mismatch");
  const data = out.data as Float32Array;
  return texts.map((_, i) => {
    const v = new Float32Array(def.dim);
    const stride = out.dims.length === 3 ? width : 1;
    const count = def.pool === "mean" && stride > 1 ? lengths[i] : 1;
    for (let j = 0; j < count; j++)
      for (let d = 0; d < v.length; d++) v[d] += data[(i * stride + j) * v.length + d];
    if (profile === "rerank") return v;
    const norm = Math.hypot(...v);
    if (!Number.isFinite(norm) || !norm) throw new Error("Empty embedding");
    return v.map((x) => x / norm);
  });
}
const worker = globalThis as unknown as {
  onmessage: (e: MessageEvent<Request>) => void;
  postMessage: (v: unknown) => void;
};
worker.onmessage = ({ data }) => {
  void infer(data).then(
    (vectors) => worker.postMessage({ vectors }),
    (e) => worker.postMessage({ error: String(e).slice(0, 200) }),
  );
};
