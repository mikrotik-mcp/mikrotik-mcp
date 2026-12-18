import { semanticDocs } from "../src/tools/tool-gateway";
import { semanticText } from "../src/core/tool-semantic";
import { folder, dot } from "../src/embeddings/runtime";
import cases from "./embedding-queries.json";
import { MikrotikConfigSchema } from "../src/config";
import { setConfig } from "../src/core/runtime";
setConfig(
  MikrotikConfigSchema.parse({
    devices: { lab: { host: "127.0.0.1", username: "lab" } },
    defaultDevice: "lab",
  }),
);
delete process.env.MIKROTIK_BGE_PROVIDER;
const docs = await semanticDocs();
const batches = Array.from({ length: 4 }, (_, i) =>
  docs.slice(i * 320, i * 320 + 8).map(semanticText),
);
const queries = cases[0].slice(1);
const results: Float32Array[][] = [];
for (const provider of [undefined, "cpu", ...(process.platform === "darwin" ? ["coreml"] : [])]) {
  const w = new Worker(new URL("../src/embedding-worker.ts", import.meta.url), { smol: true });
  const rows: Float32Array[] = [];
  try {
    const start = performance.now();
    for (const texts of [...batches, ...queries.map((q) => [q])]) {
      const data = await new Promise<{ vectors: Float32Array[]; backend: string }>(
        (resolve, reject) => {
          w.onmessage = (e) => (e.data.error ? reject(new Error(e.data.error)) : resolve(e.data));
          w.onerror = reject;
          w.postMessage({ profile: "bge", dir: folder("bge"), texts, provider });
        },
      );
      if (data.backend !== (provider ?? "wasm")) throw new Error("Backend unavailable");
      rows.push(...data.vectors);
      report(data.backend, rows.length, Math.round(performance.now() - start));
    }
    results.push(rows);
    const ref = results[0];
    const rank = (v: Float32Array[], q: number) =>
      v
        .slice(0, 32)
        .map((row, i) => ({ i, s: dot(row, v[q]) }))
        .sort((a, b) => b.s - a.s)
        .slice(0, 5)
        .map((x) => x.i);
    report(
      JSON.stringify({
        provider: provider ?? "wasm",
        exact: rows.filter((r, i) => Buffer.from(r.buffer).equals(Buffer.from(ref[i].buffer)))
          .length,
        minCos: Math.min(...rows.map((r, i) => dot(r, ref[i]))),
        top5: queries.map(
          (_, i) => JSON.stringify(rank(rows, 32 + i)) === JSON.stringify(rank(ref, 32 + i)),
        ),
      }),
    );
  } catch (error) {
    if (!provider) throw error;
    console.warn(provider, "unavailable", String(error));
  } finally {
    w.terminate();
  }
}

function report(...values: (string | number)[]) {
  process.stdout.write(`${values.join(" ")}\n`);
}
