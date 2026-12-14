/// <reference types="bun" />
/** Offline ranking comparison against a fixed set of 40 read tasks in three language forms.
 * Run with a local model installed. The benchmark never connects to a device or changes the live cache.
 */
import { strict as assert } from "node:assert";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import { defaults } from "../src/embeddings/settings";
import { MikrotikConfigSchema } from "../src/config";
import { setConfig } from "../src/core/runtime";
import { buildToolIndex, searchToolIndex } from "../src/core/tool-search";
import {
  startSemanticIndex,
  semanticReady,
  resetSemanticIndex,
  semanticRank,
  toolIndexStatus,
} from "../src/core/tool-semantic";
import { dimensions, installed, release } from "../src/embeddings/runtime";
import { moduleCatalog } from "../src/tools";
import { createContext } from "../src/core/context";
import { rankTools, semanticDocs, toolGatewayTools } from "../src/tools/tool-gateway";
import cases from "./embedding-queries.json";
import extended from "./embedding-english.json";
import validation from "./embedding-english-validation.json";

// Per-language floors prevent improvements in English from masking Persian regressions.
// Raw ranking and the permission-aware gateway have distinct denominators and cutoffs.
const floors = {
  mini: { top5: [20, 36, 40], mrr: 0.65 },
  mpnet: { top5: [18, 38, 40], mrr: 0.68 },
  bge: { top5: [24, 36, 40], mrr: 0.7 },
};
function report(values: Record<string, string | number>) {
  process.stdout.write(`${JSON.stringify(values)}\n`);
}
const profile = process.argv[2] ?? defaults.toolProfile;
if (profile !== "mini" && profile !== "mpnet" && profile !== "bge" && profile !== "english")
  throw new Error("Choose mini, mpnet, bge or english");
assert(installed(profile), `Install ${profile} in Memory → Models & indexes first.`);
setConfig(
  MikrotikConfigSchema.parse({
    devices: { lab: { host: "127.0.0.1", username: "lab" } },
    defaultDevice: "lab",
    memory: { enabled: false, engine: { toolProfile: profile } },
  }),
);
const docs = await semanticDocs();
const names = new Set(docs.map((x) => x.name));
const tools = moduleCatalog.flatMap((m) =>
  m.tools
    .filter((x) => names.has(x.name))
    .map((x) => ({
      ...x,
      module: m.slug,
      group: m.group,
      params: Object.keys(x.inputSchema ?? {}),
    })),
);
const index = buildToolIndex(tools);
assert.equal(cases.length, 40);

for (const { name } of tools) assert.equal(searchToolIndex(index, name, 1)[0]?.name, name);
const dir = mkdtempSync(join(tmpdir(), "mikrotik-benchmark-"));
process.env.MIKROTIK_TOOL_VECTORS = join(dir, "catalog.bin");
try {
  const start = performance.now();
  await startSemanticIndex(docs);
  assert(semanticReady(), "No index. Check model hashes and worker availability.");
  report({
    profile,
    exact: tools.length,
    indexSeconds: Math.round((performance.now() - start) / 1000),
  });
  const gateway = toolGatewayTools.find((x) => x.name === "find_tools")!;
  const readOnly = new Set(tools.filter((x) => x.annotations.readOnlyHint).map((x) => x.name));
  assert.equal(toolIndexStatus().done, docs.length);
  assert.equal(toolIndexStatus().dimension, dimensions(profile));
  const probe = await semanticRank(cases[0][1], 5);
  assert.equal(probe?.length, 5);
  resetSemanticIndex();
  await startSemanticIndex(docs);
  assert.deepEqual(
    await semanticRank(cases[0][1], 5),
    probe,
    "Warm catalog diverged from cold build",
  );
  const floor = profile === "english" ? null : floors[profile];
  const suites = [
    ...["fa", "en", "mixed"].map((lang, i) => ({
      lang,
      rows: cases.map((row) => [row[0], row[i + 1]]),
    })),
    { lang: "en-extended", rows: extended },
    { lang: "en-validation", rows: validation },
  ];
  const summary = [];
  for (const { lang, rows } of suites) {
    assert.equal(rows.length, 40);
    assert.equal(new Set(rows.map(([target]) => target)).size, rows.length);
    let first = 0,
      found = 0;
    const misses: string[] = [];
    const ranks = { lexical: [] as number[], hybrid: [] as number[] };
    for (const [target, query] of rows) {
      assert(readOnly.has(target), target);
      const ranked = await rankTools(index, query, 60);
      const response = await gateway.handler({ query, limit: 5 }, createContext());
      const text = typeof response === "string" ? response : response.text;
      const shown = Array.from(text.matchAll(/^\d+\. (\w+)/gm), (x) => x[1]);
      assert.equal(shown.length, 5, `Incomplete gateway results for ${target}`);
      assert.equal(new Set(shown).size, shown.length, "Repeated gateway result");
      if (shown[0] === target) first++;
      if (shown.includes(target)) found++;
      else misses.push(target);
      for (const name of shown)
        assert(readOnly.has(name), `Write suggestion for read task ${target}: ${name}`);
      assert(ranked.semantic, `Semantic fallback on ${target}`);
      ranks.lexical.push(searchToolIndex(index, query, 60).findIndex((x) => x.name === target) + 1);
      ranks.hybrid.push(ranked.hits.findIndex((x) => x.name === target) + 1);
    }
    const result = { lang, top1: first, top5: found, queries: rows.length };
    report({ ...result, mode: "find_tools", misses: misses.join(",") });
    for (const [mode, list] of Object.entries(ranks)) {
      const top5 = list.filter((r) => r > 0 && r <= 5).length;
      const mrr60 = list.reduce((n, r) => n + (r ? 1 / r : 0), 0) / list.length;
      report({ lang, mode, top5, queries: list.length, mrr60 });
      if (mode === "hybrid") summary.push({ ...result, raw: top5, mrr60 });
    }
  }
  // Keep the original three language groups comparable across releases.
  const original = summary.slice(0, 3);
  const english = summary.filter((row) => row.lang.startsWith("en"));
  const mrr = original.reduce((n, row) => n + row.mrr60, 0) / original.length;
  for (const [suite, results] of [
    ["original", original],
    ["english", english],
  ] as const) {
    report({
      suite,
      readTasks: results.reduce((n, row) => n + row.queries, 0),
      first: results.reduce((n, row) => n + row.top1, 0),
      found: results.reduce((n, row) => n + row.top5, 0),
      writeSuggestions: 0,
    });
  }
  if (floor) {
    for (const [i, row] of original.entries()) {
      assert(row.raw >= floor.top5[i], `Raw top-five regression for ${profile}/${row.lang}`);
    }
    assert(mrr >= floor.mrr, `MRR regression for ${profile}: ${mrr}`);
    for (const row of summary)
      assert(row.top5 / row.queries > 0.95, `Recall@5 must exceed 95% for ${profile}/${row.lang}`);
    for (const row of english)
      assert(row.top1 >= 32, `First-choice regression for ${profile}/${row.lang}`);
  }
} finally {
  release(profile);
  rmSync(dir, { recursive: true, force: true });
}
