#!/usr/bin/env bun
/**
 * Progress-driven generator orchestrator for `gen:schemas`, `gen:docs`, and `gen`.
 *
 * Uses the shared `assets/logo.svg` branded `figlet` banner, live progress bar,
 * silent subprocess capture (eliminating `.env.development.local` and raw
 * formatter chatter), and a clean final artifact summary box.
 *
 * Usage:
 *   bun run gen            # schemas + format + docs + format
 *   bun run gen:schemas    # schemas + format only
 *   bun run gen:docs       # docs + format only
 *   bun run gen -- --verbose
 */
import { VERSION } from "../src/version";
import {
  CR,
  ProgressRenderer,
  R,
  SHOW_CURSOR,
  buildLogoBanner,
  extractFailureSnippet,
  formatDuration,
  getRuntimeVersion,
  renderSummaryBox,
  runCommand,
} from "./cli-pipeline";
import type { SummaryRow } from "./cli-pipeline";

export type GenMode = "all" | "schemas" | "docs";

export function parseGenMode(argv: readonly string[]): GenMode {
  if (argv.includes("--schemas")) return "schemas";
  if (argv.includes("--docs")) return "docs";
  return "all";
}

export function parseSchemaSummary(output: string): { tools: string } {
  const match = output.match(/Generated schemas for\s+(\d+)\s+tools/i);
  return { tools: match ? `${match[1]} tools` : "schemas generated" };
}

export function parseFormatSummary(output: string): string {
  const files = output.match(/on\s+(\d+)\s+files?/i);
  const time = output.match(/Finished in\s+([0-9.]+(?:ms|s))/i);
  if (files && time) return `${files[1]} files (${time[1]})`;
  if (files) return `${files[1]} files formatted`;
  return "formatted";
}

export function parseDocsSummary(output: string): {
  toolsModules: string;
  configPrompts: string;
} {
  const tm = output.match(/Generated\s+(\d+)\s+tools across\s+(\d+)\s+modules/i);
  const cp = output.match(/Generated\s+(\d+)\s+configuration blocks and\s+(\d+)\s+prompts/i);
  return {
    toolsModules: tm ? `${tm[1]} tools · ${tm[2]} modules` : "reference docs updated",
    configPrompts: cp ? `${cp[1]} config blocks · ${cp[2]} prompts` : "guides updated",
  };
}

const DOC_FMT_TARGETS = [
  "docs/coverage.json",
  "docs/content/docs/reference",
  "docs/content/docs/guides/config-schema.md",
  "docs/content/docs/guides/prompt-catalog.md",
];

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const mode = parseGenMode(args);
  const verbose = args.includes("--verbose") || args.includes("-v");
  const isTTY = Boolean(process.stdout.isTTY) && !process.env.CI;
  const totalStart = performance.now();

  const runSchemas = mode === "all" || mode === "schemas";
  const runDocs = mode === "all" || mode === "docs";
  const totalUnits = (runSchemas ? 2 : 0) + (runDocs ? 2 : 0);

  const pipelineTitle =
    mode === "schemas"
      ? "Schema Generator"
      : mode === "docs"
        ? "Docs Generator"
        : "Schemas & Docs Gen";

  process.stdout.write(buildLogoBanner(VERSION, getRuntimeVersion(), isTTY, pipelineTitle));

  const progress = new ProgressRenderer(totalUnits, isTTY);
  const onSigInt = () => {
    progress.cleanup();
    process.stdout.write("\n");
    process.exit(130);
  };
  process.on("SIGINT", onSigInt);

  const fail = (stageMsg: string, output: string, code: number): never => {
    progress.failStage(stageMsg);
    process.stderr.write(
      `\n  ${isTTY ? CR : ""}Generator error output:${isTTY ? R : ""}\n${extractFailureSnippet(output, 40)}\n\n`,
    );
    process.exit(code || 1);
  };

  const rows: SummaryRow[] = [];

  try {
    if (runSchemas) {
      progress.startStage("Generate JSON schemas", "schemas/tools/*.json");
      const genSchemas = await runCommand("bun", [
        "--no-env-file",
        "run",
        "--bun",
        "scripts/gen-schemas.ts",
      ]);
      if (genSchemas.code !== 0) {
        fail("schema generation failed", genSchemas.combined, genSchemas.code);
      }
      if (verbose && genSchemas.combined.trim()) process.stdout.write(`\n${genSchemas.combined}\n`);
      const schemaStats = parseSchemaSummary(genSchemas.combined);
      progress.finishStage(schemaStats.tools, 1);

      progress.startStage("Format schemas", "vp fmt --write schemas");
      const fmtSchemas = await runCommand("bunx", ["vp", "fmt", "--write", "schemas"]);
      if (fmtSchemas.code !== 0) {
        fail("schema formatting failed", fmtSchemas.combined, fmtSchemas.code);
      }
      if (verbose && fmtSchemas.combined.trim()) process.stdout.write(`\n${fmtSchemas.combined}\n`);
      const fmtSummary = parseFormatSummary(fmtSchemas.combined);
      progress.finishStage(fmtSummary, 1);

      rows.push({
        label: "JSON Schemas",
        value: `${schemaStats.tools} · ${fmtSummary}`,
        tone: "coral",
      });
    }

    if (runDocs) {
      progress.startStage("Generate reference docs", "docs/content/docs/reference/");
      const genDocs = await runCommand("bun", [
        "--no-env-file",
        "run",
        "--bun",
        "scripts/gen-tool-docs.ts",
      ]);
      if (genDocs.code !== 0) {
        fail("docs generation failed", genDocs.combined, genDocs.code);
      }
      if (verbose && genDocs.combined.trim()) process.stdout.write(`\n${genDocs.combined}\n`);
      const docStats = parseDocsSummary(genDocs.combined);
      progress.finishStage(docStats.toolsModules, 1);

      progress.startStage("Format documentation", "vp fmt --write docs/…");
      const fmtDocs = await runCommand("bunx", ["vp", "fmt", "--write", ...DOC_FMT_TARGETS]);
      if (fmtDocs.code !== 0) {
        fail("docs formatting failed", fmtDocs.combined, fmtDocs.code);
      }
      if (verbose && fmtDocs.combined.trim()) process.stdout.write(`\n${fmtDocs.combined}\n`);
      const fmtDocsSummary = parseFormatSummary(fmtDocs.combined);
      progress.finishStage(fmtDocsSummary, 1);

      rows.push(
        { label: "Reference pages", value: docStats.toolsModules, tone: "accent" },
        { label: "Config & prompts", value: docStats.configPrompts, tone: "muted" },
        { label: "Formatted docs", value: fmtDocsSummary, tone: "muted" },
      );
    }

    const elapsed = formatDuration(performance.now() - totalStart);
    rows.push({ label: "Total elapsed", value: elapsed, tone: "emphasis" });

    process.stdout.write(
      renderSummaryBox(`Generation complete in ${elapsed}`, "SYNCED", rows, isTTY),
    );
  } finally {
    progress.cleanup();
    process.off("SIGINT", onSigInt);
  }
}

if (import.meta.main) {
  main().catch((err) => {
    process.stdout.write(SHOW_CURSOR);
    console.error(err);
    process.exit(1);
  });
}
