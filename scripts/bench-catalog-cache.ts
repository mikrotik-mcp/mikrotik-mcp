import { semanticDocs } from "../src/tools/tool-gateway";
import {
  startSemanticIndex,
  toolIndexStatus,
  resetSemanticIndex,
  semanticRank,
} from "../src/core/tool-semantic";
import { release, indexResources } from "../src/embeddings/runtime";
import { MikrotikConfigSchema } from "../src/config";
import { setConfig } from "../src/core/runtime";
import { mkdtempSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { strict as assert } from "node:assert";
import cases from "./embedding-queries.json";
function configure(workerLimit: number) {
  setConfig(
    MikrotikConfigSchema.parse({
      devices: { lab: { host: "127.0.0.1", username: "lab" } },
      defaultDevice: "lab",
      memory: { engine: { toolProfile: "bge", workerLimit, batchSize: 8 } },
    }),
  );
}
configure(2);
const all = await semanticDocs();
// Keep real catalog batches intact and include the expected result for each query.
const starts = [
  ...new Set(cases.map(([name]) => Math.floor(all.findIndex((d) => d.name === name) / 8) * 8)),
]
  .filter((start) => start >= 0)
  .slice(0, 8);
const docs = starts.flatMap((start) => all.slice(start, start + 8));
const queries = cases
  .filter(([name]) => docs.some((d) => d.name === name))
  .flatMap(([name, ...texts]) => texts.map((text) => ({ name, text })));
assert(queries.length >= 24);

const dir = mkdtempSync(join(tmpdir(), "bge-catalog-"));
const cache = (process.env.MIKROTIK_TOOL_VECTORS = join(dir, "test.bin"));
async function measure(name: string, input = docs, force = false) {
  resetSemanticIndex();
  const start = performance.now();
  let workers = 0;
  const timer = setInterval(() => (workers = Math.max(workers, indexResources().tools)), 150);
  try {
    await startSemanticIndex(input, undefined, force);
  } finally {
    clearInterval(timer);
  }
  assert.equal(toolIndexStatus().status, "ready");
  report(
    name,
    input.length,
    workers,
    toolIndexStatus().reused,
    (performance.now() - start).toFixed(2),
  );
  return readFileSync(cache);
}
async function ranks() {
  const list = [];
  let hits = 0;
  for (const { text, name } of queries) {
    const result = await semanticRank(text, 5);
    assert.equal(result?.length, 5);
    if (result?.some((d) => d.name === name)) hits++;
    list.push(result);
  }
  report("Recall@5", hits, queries.length);
  return list;
}
try {
  const before = await measure("two workers", docs, true);
  const reference = await ranks();
  release("bge");
  configure(4);
  const after = await measure("adaptive", docs, true);
  assert(before.equals(after));
  assert.deepEqual(await ranks(), reference);
  assert(before.equals(await measure("warm")));
  unlinkSync(cache);
  assert(before.equals(await measure("resume")));
  const changed = docs.map((d, i) => (i ? d : { ...d, title: `${d.title} test` }));
  const incremental = await measure("one change", changed);
  assert(incremental.equals(await measure("changed full", changed, true)));
  report("Exact vectors and multilingual top five verified");
} finally {
  release("bge");
  rmSync(dir, { recursive: true, force: true });
}

function report(...values: (string | number)[]) {
  process.stdout.write(`${values.join(" ")}\n`);
}
