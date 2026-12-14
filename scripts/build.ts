#!/usr/bin/env bun
/**
 * Creative, progress-driven build orchestrator for `@usex/mikrotik-mcp`.
 *
 * Replaces raw command logs with a branded live build pipeline:
 *   1. Gradient `figlet` logo + version/runtime badge (matching `assets/logo.svg`)
 *   2. Live animated progress bar, spinner, elapsed timer, and per-stage status
 *   3. Silent subprocess capture (only surfaces full logs on failure or `--verbose`)
 *   4. Final artifact telemetry table (bundle sizes, UI view count, total duration)
 *
 * Stages (identical to the previous build chain):
 *   1. Core bundles (`bunup`)
 *   2. CLI executable permissions (`chmod +x dist/cli.js`)
 *   3. Offline MCP bundle verification (`bun run test:built`)
 *   4. MCP App views & React observability dashboard (`vp build` + HTML inlining)
 *
 * Usage:
 *   bun run build
 *   bun run build -- --verbose
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { REPORT_VIEW_TOOLS } from "../src/core/report-views";
import { writeDashboardNotices } from "./dashboard-notices";
import { PROJECT_ROOT } from "../src/paths";
import { VERSION } from "../src/version";
import {
  CR,
  ProgressRenderer,
  R,
  SHOW_CURSOR,
  buildLogoBanner,
  extractFailureSnippet,
  formatBytes,
  formatDuration,
  getRuntimeVersion,
  renderProgressBar,
  renderSummaryBox,
  runCommand,
} from "./cli-pipeline";

export { buildLogoBanner, extractFailureSnippet, formatBytes, formatDuration, renderProgressBar };

const BUILD_DIR = join(PROJECT_ROOT, "dist", "ui-build");
const OUT_DIR = join(PROJECT_ROOT, "dist", "ui");

/** All MCP App view ids (must match `ALL_VIEWS` in `ui/vite.config.ts`). */
export const MCP_VIEWS = [
  "dashboard",
  "records",
  "interfaces",
  "firewall",
  "firewall-audit",
  "connected-devices",
  "aaa",
  ...Object.keys(REPORT_VIEW_TOOLS),
];

/* ── HTML inlining (keeps self-contained MCP App & dashboard artifacts) ──── */

function inlineHtml(htmlPath: string): string {
  const htmlDir = dirname(htmlPath);
  let html = readFileSync(htmlPath, "utf8");

  html = html.replace(
    /<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/g,
    (_m: string, src: string) => {
      const js = readFileSync(resolve(htmlDir, src), "utf8").replace(/<\/script>/gi, "<\\/script>");
      return `<script type="module">\n${js}\n</script>`;
    },
  );

  html = html.replace(
    /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"[^>]*>/g,
    (_m: string, href: string) => {
      const css = readFileSync(resolve(htmlDir, href), "utf8");
      return `<style>\n${css}\n</style>`;
    },
  );

  html = html.replace(/<link\b[^>]*\brel="modulepreload"[^>]*>/g, "");
  return html;
}

/* ── Artifact telemetry summary ──────────────────────────────────────────── */

function collectDistSummary(): {
  coreBytes: number;
  uiBytes: number;
  uiCount: number;
} {
  let coreBytes = 0;
  for (const name of ["index.js", "cli.js"]) {
    const p = join(PROJECT_ROOT, "dist", name);
    if (existsSync(p)) coreBytes += statSync(p).size;
  }

  let uiBytes = 0;
  let uiCount = 0;
  if (existsSync(OUT_DIR)) {
    for (const file of readdirSync(OUT_DIR)) {
      if (!file.endsWith(".html")) continue;
      uiBytes += statSync(join(OUT_DIR, file)).size;
      uiCount++;
    }
  }
  return { coreBytes, uiBytes, uiCount };
}

/* ── Main pipeline ───────────────────────────────────────────────────────── */

async function main(): Promise<void> {
  const verbose = process.argv.includes("--verbose") || process.argv.includes("-v");
  const isTTY = Boolean(process.stdout.isTTY) && !process.env.CI;
  const totalStart = performance.now();

  const uiTargets = [
    ...MCP_VIEWS.map((view) => ({
      config: "ui/vite.config.ts",
      label: `view:${view}`,
      env: { MCP_VIEW: view },
    })),
    {
      config: "ui/vite.observability.config.ts",
      label: "observability dashboard",
      env: undefined as Record<string, string> | undefined,
    },
    {
      config: "ui/vite.config.ts",
      label: "view:client-check",
      env: { MCP_VIEW: "client-check" },
    },
  ];
  const totalUnits = 2 + 1 + 2 + uiTargets.length + 1;

  process.stdout.write(buildLogoBanner(VERSION, getRuntimeVersion(), isTTY, "Build Pipeline"));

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
      `\n  ${isTTY ? CR : ""}Build error output:${isTTY ? R : ""}\n${extractFailureSnippet(output, 40)}\n\n`,
    );
    process.exit(code || 1);
  };

  try {
    // ── Stage 1: Core TypeScript bundles via bunup ──
    progress.startStage("Core bundles", "bunup → dist/index.js, dist/cli.js");
    const bunup = await runCommand("bunx", ["bunup"]);
    if (bunup.code !== 0) fail("bunup failed", bunup.combined, bunup.code);
    if (verbose && bunup.combined.trim()) process.stdout.write(`\n${bunup.combined}\n`);

    const indexSize = existsSync(join(PROJECT_ROOT, "dist/index.js"))
      ? formatBytes(statSync(join(PROJECT_ROOT, "dist/index.js")).size)
      : "—";
    const cliSize = existsSync(join(PROJECT_ROOT, "dist/cli.js"))
      ? formatBytes(statSync(join(PROJECT_ROOT, "dist/cli.js")).size)
      : "—";
    progress.finishStage(`index ${indexSize} · cli ${cliSize}`, 2);

    // ── Stage 2: Executable permissions on dist/cli.js ──
    progress.startStage("CLI executable", "chmod +x dist/cli.js");
    const cliPath = join(PROJECT_ROOT, "dist", "cli.js");
    if (!existsSync(cliPath)) {
      fail("dist/cli.js not found after bunup", "", 1);
    }
    chmodSync(cliPath, 0o755);
    progress.finishStage("dist/cli.js (+x)", 1);

    // ── Stage 3: Offline MCP bundle verification ──
    progress.startStage("MCP bundle gate", "verifying exports & tool surface");
    const verify = await runCommand("bun", ["run", "--bun", "scripts/check-mcp-build.ts"]);
    if (verify.code !== 0) fail("bundle verification failed", verify.combined, verify.code);
    if (verbose && verify.combined.trim()) process.stdout.write(`\n${verify.combined}\n`);

    const toolMatch = verify.combined.match(/(\d+)\s+tools/);
    const verifiedToolsLabel = toolMatch ? `${toolMatch[1]} tools verified` : "all checks passed";
    progress.finishStage(verifiedToolsLabel, 2);

    // ── Stage 4: Build MCP App views & React observability dashboard ──
    progress.startStage("UI & App views", `0/${uiTargets.length} bundles`);
    rmSync(BUILD_DIR, { recursive: true, force: true });
    mkdirSync(BUILD_DIR, { recursive: true });

    let builtIdx = 0;
    for (const target of uiTargets) {
      progress.updateSub(`${builtIdx + 1}/${uiTargets.length} ${target.label}`);
      const res = await runCommand(
        "bunx",
        ["vp", "build", "-c", target.config, "--logLevel", "error"],
        target.env,
      );
      if (res.code !== 0) fail(`vp build failed (${target.label})`, res.combined, res.code);
      if (verbose && res.combined.trim()) process.stdout.write(`\n${res.combined}\n`);
      builtIdx++;
      progress.updateSub(`${builtIdx}/${uiTargets.length} ${target.label}`, 1);
    }
    progress.finishStage(`${uiTargets.length} Vite bundles compiled`, 0);

    // ── Stage 5: Inline JS/CSS into self-contained HTML artifacts ──
    progress.startStage("Inline HTML assets", "dist/ui/*.html");
    if (!existsSync(BUILD_DIR)) {
      fail(`missing build directory ${BUILD_DIR}`, "", 1);
    }
    mkdirSync(OUT_DIR, { recursive: true });

    writeDashboardNotices(OUT_DIR);
    let inlinedCount = 0;
    for (const entry of readdirSync(BUILD_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const htmlPath = join(BUILD_DIR, entry.name, "index.html");
      if (!existsSync(htmlPath)) continue;
      const out = join(OUT_DIR, `${entry.name}.html`);
      const attribution =
        entry.name === "observability"
          ? `<!-- beUI\n${readFileSync(join(PROJECT_ROOT, "ui/observability/components/beui/LICENSE"), "utf8")}\n-->\n`
          : "";
      writeFileSync(out, attribution + inlineHtml(htmlPath));
      inlinedCount++;
    }
    rmSync(BUILD_DIR, { recursive: true, force: true });
    progress.finishStage(`${inlinedCount} self-contained views`, 1);

    // ── Final telemetry summary ──
    const stats = collectDistSummary();
    process.stdout.write(
      renderSummaryBox(
        `Build succeeded in ${formatDuration(performance.now() - totalStart)}`,
        "READY",
        [
          {
            label: "Core bundles (index + cli)",
            value: formatBytes(stats.coreBytes),
            tone: "coral",
          },
          {
            label: `UI views (${stats.uiCount} self-contained HTML)`,
            value: formatBytes(stats.uiBytes),
            tone: "muted",
          },
          { label: "Verified MCP surface", value: verifiedToolsLabel, tone: "accent" },
          {
            label: "Total shipped footprint",
            value: formatBytes(stats.coreBytes + stats.uiBytes),
            tone: "emphasis",
          },
        ],
        isTTY,
      ),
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
