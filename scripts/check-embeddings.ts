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
import { startSemanticIndex, semanticReady } from "../src/core/tool-semantic";
import { installed, release } from "../src/embeddings/runtime";
import { moduleCatalog } from "../src/tools";
import { createContext } from "../src/core/context";
import { rankTools, semanticDocs, toolGatewayTools } from "../src/tools/tool-gateway";
import cases from "./embedding-queries.json";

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
  let found = 0;
  for (const [i, lang] of ["fa", "en", "mixed"].entries()) {
    const ranks = { lexical: [] as number[], hybrid: [] as number[] };
    for (const row of cases) {
      const query = row[i + 1];
      const ranked = await rankTools(index, query, 60);
      const response = await gateway.handler({ query, limit: 5 }, createContext());
      const text = typeof response === "string" ? response : response.text;
      const shown = Array.from(text.matchAll(/^\d+\. (\w+)/gm), (x) => x[1]);
      if (shown.includes(row[0])) found++;
      for (const name of shown)
        assert(readOnly.has(name), `Write suggestion for read task ${row[0]}: ${name}`);
      assert(ranked.semantic, `Semantic fallback on ${row[0]}`);
      ranks.lexical.push(searchToolIndex(index, query, 60).findIndex((x) => x.name === row[0]) + 1);
      ranks.hybrid.push(ranked.hits.findIndex((x) => x.name === row[0]) + 1);
    }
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
  report({ readTasks: cases.length * 3, found, writeSuggestions: 0 });
} finally {
  release(profile);
  rmSync(dir, { recursive: true, force: true });
}
