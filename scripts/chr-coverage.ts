// Run only after the full CHR suite passes, including all limitation checks.
import { file, write } from "bun";
import { moduleCatalog } from "../src/tools/index";
import { limitations, reportDir, requiredCalls } from "../tests/chr-version";
import assert from "node:assert/strict";

const exercised = new Set<string>(await file(`${reportDir}/exercised.json`).json());
const all = new Set(moduleCatalog.flatMap(({ tools }) => tools.map((tool) => tool.name)));
for (const name of requiredCalls(all)) assert(exercised.has(name), `Missing CHR call for ${name}`);
const limited = new Map<string, string>(Object.entries(limitations));
const rows = [["module", "tool", "CHR result", "expected limitation"]];
for (const { slug, tools } of moduleCatalog) {
  for (const { name } of tools) {
    const status = exercised.has(name)
      ? "called"
      : limited.has(name)
        ? "limitation"
        : "not covered";
    rows.push([slug, name, status, limited.get(name) ?? ""]);
  }
}
await write(`${reportDir}/coverage.tsv`, `${rows.map((row) => row.join("\t")).join("\n")}\n`);
