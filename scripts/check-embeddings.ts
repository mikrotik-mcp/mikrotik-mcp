/// <reference types="bun" />
/** Offline ranking comparison against a fixed set of 40 read tasks in three language forms.
 * Run with a local model installed. The benchmark never connects to a device or changes the live cache.
 */
import { strict as assert } from "node:assert";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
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

// Per-language floors prevent improvements in English from masking Persian regressions.
// Raw ranking and the permission-aware gateway have distinct denominators and cutoffs.
const floors = {
  mini: { top5: [20, 36, 40], mrr: 0.65, gateway: [23, 37, 40] },
  mpnet: { top5: [18, 38, 40], mrr: 0.68, gateway: [20, 38, 40] },
  bge: { top5: [24, 36, 40], mrr: 0.7, gateway: [28, 37, 40] },
};
function report(values: Record<string, string | number>) {
  process.stdout.write(`${JSON.stringify(values)}\n`);
}
const profile = process.argv[2] ?? "mini";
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
for (const [target] of cases)
  assert(tools.find((t) => t.name === target)?.annotations.readOnlyHint, target);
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
  let found = 0,
    reciprocal = 0;
  const rawTop5: number[] = [];
  const gatewayTop5: number[] = [];
  const misses: string[] = [];
  for (const [i, lang] of ["fa", "en", "mixed"].entries()) {
    const before = found;
    const ranks = { lexical: [] as number[], hybrid: [] as number[] };
    for (const row of cases) {
      const query = row[i + 1];
      const ranked = await rankTools(index, query, 60);
      const response = await gateway.handler({ query, limit: 5 }, createContext());
      const text = typeof response === "string" ? response : response.text;
      const shown = Array.from(text.matchAll(/^\d+\. (\w+)/gm), (x) => x[1]);
      assert.equal(shown.length, 5, `Incomplete gateway results for ${row[0]}`);
      assert.equal(new Set(shown).size, shown.length, "Repeated gateway result");
      if (shown.includes(row[0])) found++;
      else misses.push(`${lang}/${row[0]}`);
      for (const name of shown)
        assert(readOnly.has(name), `Write suggestion for read task ${row[0]}: ${name}`);
      assert(ranked.semantic, `Semantic fallback on ${row[0]}`);
      ranks.lexical.push(searchToolIndex(index, query, 60).findIndex((x) => x.name === row[0]) + 1);
      ranks.hybrid.push(ranked.hits.findIndex((x) => x.name === row[0]) + 1);
    }
    gatewayTop5.push(found - before);
    report({ lang, mode: "find_tools", top5: found - before, queries: cases.length });
    rawTop5.push(ranks.hybrid.filter((r) => r > 0 && r <= 5).length);
    reciprocal += ranks.hybrid.reduce((sum, r) => sum + (r ? 1 / r : 0), 0);
    for (const [mode, list] of Object.entries(ranks)) {
      const top5 = list.filter((r) => r > 0 && r <= 5).length;
      report({
        lang,
        mode,
        top5,
        queries: list.length,
        mrr60: list.reduce((n, r) => n + (r ? 1 / r : 0), 0) / list.length,
      });
    }
  }
  const mrr = reciprocal / (cases.length * 3);
  report({
    readTasks: cases.length * 3,
    found,
    writeSuggestions: 0,
    mrr60: mrr,
    misses: misses.join(","),
  });
  if (floor) {
    assert(
      rawTop5.every((value, i) => value >= floor.top5[i]),
      `Top 5 regression for ${profile}: ${rawTop5.join(",")}`,
    );
    assert(mrr >= floor.mrr, `MRR regression for ${profile}: ${mrr}`);
    assert(
      gatewayTop5.every((value, i) => value >= floor.gateway[i]),
      `find_tools regression for ${profile}: ${gatewayTop5.join(",")}`,
    );
  }
} finally {
  release(profile);
  rmSync(dir, { recursive: true, force: true });
}
