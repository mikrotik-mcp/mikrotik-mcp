/**
 * Conservative source-line union for Vitest (Node) and Bun-native integration tests.
 * Vitest defines the complete TypeScript source denominator. Bun can only add a hit
 * to a source file and line already present in that denominator; its different
 * instrumentation cannot silently add or remove coverable lines.
 */
import { readFile, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";

type Hits = Map<string, Map<number, number>>;
type Metric = { covered: number; total: number; pct: number };
const root = resolve(import.meta.dir, "..");

function parseLcov(source: string): Hits {
  const files: Hits = new Map();
  let current: Map<number, number> | undefined;
  for (const line of source.split(/\r?\n/)) {
    if (line.startsWith("SF:")) {
      const raw = line.slice(3);
      const path = isAbsolute(raw) ? relative(root, raw) : raw;
      current = files.get(path) ?? new Map<number, number>();
      files.set(path, current);
    } else if (line.startsWith("DA:") && current) {
      const [lineNo, count] = line.slice(3).split(",").map(Number);
      if (!Number.isSafeInteger(lineNo) || lineNo < 1 || !Number.isSafeInteger(count) || count < 0)
        throw new Error(`Invalid LCOV source line: ${line}`);
      current.set(lineNo, (current.get(lineNo) ?? 0) + count);
    }
  }
  return files;
}

const [vitest, bun, summary] = await Promise.all([
  readFile(resolve(root, "coverage/lcov.info"), "utf8"),
  readFile(resolve(root, ".cache/bun-native-coverage/lcov.info"), "utf8"),
  readFile(resolve(root, "coverage/coverage-summary.json"), "utf8").then(
    (json) =>
      JSON.parse(json) as {
        total: Record<"lines" | "statements" | "functions" | "branches", Metric>;
      },
  ),
]);
const primary = parseLcov(vitest);
const supplemental = parseLcov(bun);
let total = 0;
let vitestCovered = 0;
let bunOnly = 0;
let fileCount = 0;
for (const [file, lines] of primary) {
  if (!/^src\/.*\.ts$/.test(file) || file.endsWith(".d.ts")) continue;
  fileCount++;
  for (const [lineNo, count] of lines) {
    total++;
    if (count > 0) vitestCovered++;
    else if ((supplemental.get(file)?.get(lineNo) ?? 0) > 0) bunOnly++;
  }
}
if (fileCount === 0 || total === 0 || supplemental.size === 0)
  throw new Error("One or both source coverage reports are empty.");
if (total !== summary.total.lines.total || vitestCovered !== summary.total.lines.covered)
  throw new Error("Vitest LCOV and JSON summary disagree; refusing to report combined coverage.");

const covered = vitestCovered + bunOnly;
const percent = (covered / total) * 100;
const unit = summary.total;
const unitPercent = unit.lines.pct;
if (!Number.isFinite(unitPercent) || Math.abs(unitPercent - (vitestCovered / total) * 100) >= 0.01)
  throw new Error("Invalid Vitest line percentage.");

// Keep the README badge specific to unit tests. Native tests contribute only to the last row.
const badge = {
  schemaVersion: 1,
  label: "unit coverage",
  message: `${unitPercent.toFixed(2)}%`,
  color: unitPercent >= 90 ? "brightgreen" : unitPercent >= 75 ? "green" : "orange",
};
const row = (label: string, metric: Metric) =>
  `| ${label} | ${metric.covered} / ${metric.total} | ${metric.pct.toFixed(2)}% |`;
const report = [
  "## Source coverage",
  "",
  "TypeScript under `src/`, excluding declaration files.",
  "",
  "| Metric | Covered / total | Coverage |",
  "| --- | ---: | ---: |",
  row("Unit lines (README)", unit.lines),
  row("Unit statements", unit.statements),
  row("Unit functions", unit.functions),
  row("Unit branches", unit.branches),
  row("Lines with Bun integration tests", { covered, total, pct: percent }),
  "",
  `Bun covered ${bunOnly} additional lines across the same ${fileCount} source files.`,
  "",
].join("\n");
await Promise.all([
  writeFile(resolve(root, "coverage/unit-lines.json"), `${JSON.stringify(badge)}\n`),
  writeFile(resolve(root, "coverage/summary.md"), report),
]);

process.stdout.write(`src line coverage: ${covered}/${total} (${percent.toFixed(3)}%)\n`);
process.stdout.write(
  `Vitest: ${vitestCovered}; additional Bun-native lines: ${bunOnly}; source files: ${fileCount}\n`,
);
process.stdout.write(
  "Only canonical Vitest source lines count; UI and declaration files are not in the denominator.\n",
);
if (process.argv.includes("--check") && percent <= 90) process.exitCode = 1;
