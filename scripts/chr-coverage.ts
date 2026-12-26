// Run only after the full CHR suite passes, including all limitation checks.
import { file, write } from "bun";
import { moduleCatalog } from "../src/tools/index";
import { limitations, reportDir, requiredCalls } from "../tests/chr-version";
import assert from "node:assert/strict";

const exercised = new Set<string>(await file(`${reportDir}/exercised.json`).json());
const all = new Set(moduleCatalog.flatMap(({ tools }) => tools.map((tool) => tool.name)));
for (const name of requiredCalls(all)) assert(exercised.has(name), `Missing CHR call for ${name}`);
const workflows = file(`${reportDir}/workflow-local.json`);
const local = new Set<string>(process.env.CHR_EXTENDED === "1" ? await workflows.json() : []);
for (const name of local) assert(all.has(name));
const limited = new Map<string, string>(Object.entries(limitations));
if (process.env.CHR_EXTENDED === "1") {
  const operations = await file(`${reportDir}/operations.tsv`).text();
  for (const line of operations.trim().split("\n").slice(1)) {
    const [name, mode] = line.split("\t");
    assert(all.has(name));
    if (mode === "local") local.add(name);
    if (mode === "limitation" && !limited.has(name)) limited.set(name, "See operations.tsv");
  }
}
const rows = [["module", "tool", "CHR result", "expected limitation"]];
for (const { slug, tools } of moduleCatalog) {
  for (const { name } of tools) {
    const status = exercised.has(name)
      ? "called"
      : local.has(name)
        ? "workflow-local"
        : limited.has(name)
          ? "limitation"
          : "not covered";
    rows.push([slug, name, status, exercised.has(name) ? "" : (limited.get(name) ?? "")]);
  }
}
await write(`${reportDir}/coverage.tsv`, `${rows.map((row) => row.join("\t")).join("\n")}\n`);
