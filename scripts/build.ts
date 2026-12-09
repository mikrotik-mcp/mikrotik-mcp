#!/usr/bin/env bun
/**
 * Creative, progress-driven build orchestrator for `@usex/mikrotik-mcp`.
 *
 * Replaces raw command logs with a Signal-themed live build pipeline:
 *   1. Gradient `figlet` logo + version/runtime badge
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
import { spawn } from "node:child_process";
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
import figlet from "figlet";
import gradient from "gradient-string";
import { REPORT_VIEW_TOOLS } from "../src/core/report-views";
import { PROJECT_ROOT } from "../src/paths";
import { VERSION } from "../src/version";

/* ── Brand palette (matches assets/logo.svg: #F2653D vermilion, #FF8F66 coral, #F8F7F2 cream) ── */
const ESC = "\x1B[";
const R = `${ESC}0m`;
const BOLD = `${ESC}1m`;
const DIM = `${ESC}90m`;
const ITALIC = `${ESC}3m`;
const HIDE_CURSOR = `${ESC}?25l`;
const SHOW_CURSOR = `${ESC}?25h`;
const CLEAR_LINE = `${ESC}2K\r`;

const rgb = (r: number, g: number, b: number) => `${ESC}38;2;${r};${g};${b}m`;

const CV = rgb(242, 101, 61); // #F2653D logo primary vermilion
const CS = rgb(255, 143, 102); // #FF8F66 warm coral highlight
const CT = rgb(185, 189, 183); // #B9BDB7 logo muted caption
const CG = rgb(52, 211, 153); // emerald (success check)
const CA = rgb(255, 198, 153); // warm apricot accent
const CR = rgb(248, 113, 113); // rose (error)
const CW = rgb(248, 247, 242); // #F8F7F2 logo cream white

const BRAND_GRADIENT = gradient(["#F2653D", "#FF8F66", "#FFFCF5"]);
const BAR_GRADIENT = gradient(["#D94B26", "#F2653D", "#FF8F66", "#FFFCF5"]);

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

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

/* ── Pure formatting helpers (exported for unit tests) ───────────────────── */

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0ms";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const secs = ms / 1000;
  if (secs < 60) return `${secs.toFixed(secs < 10 ? 2 : 1)}s`;
  const mins = Math.floor(secs / 60);
  const rem = (secs % 60).toFixed(1).padStart(4, "0");
  return `${mins}m ${rem}s`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} kB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

export function renderProgressBar(
  completed: number,
  total: number,
  width = 32,
  colorize = true,
): string {
  const safeTotal = Math.max(1, total);
  const ratio = Math.min(1, Math.max(0, completed / safeTotal));
  const safeWidth = Math.max(4, Math.floor(width));
  const filled = Math.round(ratio * safeWidth);
  const empty = safeWidth - filled;
  const pct = String(Math.round(ratio * 100)).padStart(3, " ");

  const filledStr = "━".repeat(filled);
  const emptyStr = "─".repeat(empty);
  const head = filled > 0 && empty > 0 ? "╸" : "";
  const adjustedEmpty = head ? "─".repeat(Math.max(0, empty - 1)) : emptyStr;

  if (!colorize) {
    return `[${filledStr}${head}${adjustedEmpty}] ${pct}%`;
  }
  const coloredFill = filled > 0 ? BAR_GRADIENT(filledStr + head) : "";
  return `${coloredFill}${DIM}${adjustedEmpty}${R} ${BOLD}${CW}${pct}%${R}`;
}

export function buildLogoBanner(version: string, runtimeVersion: string, colorize = true): string {
  let art: string;
  try {
    art = figlet.textSync("MikroTik MCP", { font: "Small" });
  } catch {
    art = "MikroTik MCP";
  }

  const lines = art.split("\n").filter((l) => l.trim().length > 0);
  const indented = lines.map((l) => `  ${l}`).join("\n");
  const styledArt = colorize ? BRAND_GRADIENT.multiline(indented) : indented;

  const badge = colorize
    ? `  ${CV}◆${R} ${BOLD}${CW}Build Pipeline${R}  ${DIM}│${R}  ${CS}v${version}${R}  ${DIM}│${R}  ${CT}Bun ${runtimeVersion}${R}  ${DIM}│${R}  ${CA}Signal Edition${R}`
    : `  * Build Pipeline | v${version} | Bun ${runtimeVersion} | Signal Edition`;

  const divider = colorize ? `  ${DIM}${"─".repeat(62)}${R}` : `  ${"-".repeat(62)}`;
  return `\n${styledArt}\n\n${badge}\n${divider}\n`;
}

const ANSI_PATTERN = new RegExp(`${ESC.replace("[", "\\[")}[0-9;]*[a-zA-Z]`, "g");

export function extractFailureSnippet(output: string, maxLines = 24): string {
  const cleaned = output
    .replace(ANSI_PATTERN, "")
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0);
  if (cleaned.length === 0) return "(no output captured)";
  const tail = cleaned.slice(-Math.max(1, maxLines));
  return tail.map((l) => `    ${l}`).join("\n");
}

/* ── Subprocess execution (silent capture, zero noise on success) ────────── */

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
  combined: string;
}

function runCommand(cmd: string, args: string[], env?: Record<string, string>): Promise<RunResult> {
  return new Promise((resolvePromise) => {
    const child = spawn(cmd, args, {
      cwd: PROJECT_ROOT,
      env: env ? { ...process.env, ...env } : process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let combined = "";

    child.stdout?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      stdout += text;
      combined += text;
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      stderr += text;
      combined += text;
    });

    child.on("error", (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      resolvePromise({
        code: 1,
        stdout,
        stderr: `${stderr}\n${msg}`,
        combined: `${combined}\n${msg}`,
      });
    });

    child.on("close", (code) => {
      resolvePromise({ code: code ?? 1, stdout, stderr, combined });
    });
  });
}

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

/* ── Live progress renderer ──────────────────────────────────────────────── */

interface StageResult {
  label: string;
  detail: string;
  ms: number;
}

class ProgressRenderer {
  private readonly isTTY: boolean;
  private readonly totalUnits: number;
  private completedUnits = 0;
  private spinnerIdx = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private currentLabel = "";
  private currentSub = "";
  private stageStart = 0;

  constructor(totalUnits: number, isTTY: boolean) {
    this.totalUnits = Math.max(1, totalUnits);
    this.isTTY = isTTY;
  }

  startStage(label: string, sub = ""): void {
    this.currentLabel = label;
    this.currentSub = sub;
    this.stageStart = performance.now();

    if (!this.isTTY) return;
    process.stdout.write(HIDE_CURSOR);
    this.drawActive();
    this.timer = setInterval(() => {
      this.spinnerIdx = (this.spinnerIdx + 1) % SPINNER.length;
      this.drawActive();
    }, 80);
  }

  updateSub(sub: string, advanceUnits = 0): void {
    this.completedUnits = Math.min(this.totalUnits, this.completedUnits + advanceUnits);
    this.currentSub = sub;
    if (this.isTTY) this.drawActive();
  }

  finishStage(detail: string, advanceUnits = 0): StageResult {
    this.stopTimer();
    this.completedUnits = Math.min(this.totalUnits, this.completedUnits + advanceUnits);
    const ms = performance.now() - this.stageStart;

    if (this.isTTY) {
      process.stdout.write(CLEAR_LINE);
    }

    const bar = renderProgressBar(this.completedUnits, this.totalUnits, 20, this.isTTY);
    const dur = formatDuration(ms).padStart(7, " ");
    const line = this.isTTY
      ? `  ${CG}✔${R} ${BOLD}${CW}${this.currentLabel.padEnd(28, " ")}${R} ${bar}  ${DIM}${dur}${R}  ${CT}${detail}${R}\n`
      : `  [OK] ${this.currentLabel.padEnd(28, " ")} ${bar}  ${dur}  ${detail}\n`;
    process.stdout.write(line);

    return { label: this.currentLabel, detail, ms };
  }

  failStage(reason: string): void {
    this.stopTimer();
    const ms = performance.now() - this.stageStart;
    if (this.isTTY) {
      process.stdout.write(CLEAR_LINE);
      process.stdout.write(SHOW_CURSOR);
    }
    const dur = formatDuration(ms).padStart(7, " ");
    const line = this.isTTY
      ? `  ${CR}✖${R} ${BOLD}${CR}${this.currentLabel.padEnd(28, " ")}${R} ${DIM}${dur}${R}  ${CR}${reason}${R}\n`
      : `  [FAIL] ${this.currentLabel.padEnd(28, " ")} ${dur}  ${reason}\n`;
    process.stdout.write(line);
  }

  cleanup(): void {
    this.stopTimer();
    if (this.isTTY) process.stdout.write(SHOW_CURSOR);
  }

  private stopTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private drawActive(): void {
    const spin = SPINNER[this.spinnerIdx] ?? "⠋";
    const elapsed = formatDuration(performance.now() - this.stageStart).padStart(7, " ");
    const bar = renderProgressBar(this.completedUnits, this.totalUnits, 20, true);
    const subText = this.currentSub ? `  ${DIM}${ITALIC}${this.currentSub}${R}` : "";
    process.stdout.write(
      `${CLEAR_LINE}  ${CV}${spin}${R} ${BOLD}${CW}${this.currentLabel.padEnd(28, " ")}${R} ${bar}  ${DIM}${elapsed}${R}${subText}`,
    );
  }
}

/* ── Artifact telemetry summary ──────────────────────────────────────────── */

function collectDistSummary(): {
  coreBytes: number;
  uiBytes: number;
  uiCount: number;
  largestUi: { name: string; bytes: number } | null;
} {
  let coreBytes = 0;
  for (const name of ["index.js", "cli.js"]) {
    const p = join(PROJECT_ROOT, "dist", name);
    if (existsSync(p)) coreBytes += statSync(p).size;
  }

  let uiBytes = 0;
  let uiCount = 0;
  let largestUi: { name: string; bytes: number } | null = null;
  if (existsSync(OUT_DIR)) {
    for (const file of readdirSync(OUT_DIR)) {
      if (!file.endsWith(".html")) continue;
      const size = statSync(join(OUT_DIR, file)).size;
      uiBytes += size;
      uiCount++;
      if (!largestUi || size > largestUi.bytes) {
        largestUi = { name: file, bytes: size };
      }
    }
  }
  return { coreBytes, uiBytes, uiCount, largestUi };
}

function printSummaryBox(totalMs: number, toolCount: string, colorize: boolean): void {
  const stats = collectDistSummary();
  const totalBytes = stats.coreBytes + stats.uiBytes;

  const w = 62;
  const hr = "─".repeat(w);

  const row = (left: string, right: string, leftVis: number, rightVis: number) => {
    const gap = Math.max(2, w - 4 - leftVis - rightVis);
    return colorize
      ? `  ${DIM}│${R}  ${left}${" ".repeat(gap)}${right}  ${DIM}│${R}`
      : `  |  ${left}${" ".repeat(gap)}${right}  |`;
  };

  const titlePlain = `Build succeeded in ${formatDuration(totalMs)}`;
  const titleStyled = colorize ? `${CG}✦${R} ${BOLD}${CW}${titlePlain}${R}` : `* ${titlePlain}`;

  const k1 = "Core bundles (index + cli)";
  const v1 = formatBytes(stats.coreBytes);
  const k2 = `UI views (${stats.uiCount} self-contained HTML)`;
  const v2 = formatBytes(stats.uiBytes);
  const k3 = "Verified MCP surface";
  const v3 = toolCount || "verified";
  const k4 = "Total shipped footprint";
  const v4 = formatBytes(totalBytes);

  const lines = [
    "",
    colorize ? `  ${DIM}┌${hr}┐${R}` : `  +${"-".repeat(w)}+`,
    row(titleStyled, colorize ? `${CG}READY${R}` : "READY", titlePlain.length + 2, 5),
    colorize ? `  ${DIM}├${hr}┤${R}` : `  +${"-".repeat(w)}+`,
    row(colorize ? `${DIM}${k1}${R}` : k1, colorize ? `${CS}${v1}${R}` : v1, k1.length, v1.length),
    row(colorize ? `${DIM}${k2}${R}` : k2, colorize ? `${CT}${v2}${R}` : v2, k2.length, v2.length),
    row(colorize ? `${DIM}${k3}${R}` : k3, colorize ? `${CV}${v3}${R}` : v3, k3.length, v3.length),
    row(
      colorize ? `${BOLD}${CW}${k4}${R}` : k4,
      colorize ? `${BOLD}${CG}${v4}${R}` : v4,
      k4.length,
      v4.length,
    ),
    colorize ? `  ${DIM}└${hr}┘${R}` : `  +${"-".repeat(w)}+`,
    "",
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
}

/* ── Main pipeline ───────────────────────────────────────────────────────── */

async function main(): Promise<void> {
  const verbose = process.argv.includes("--verbose") || process.argv.includes("-v");
  const isTTY = Boolean(process.stdout.isTTY) && !process.env.CI;
  const totalStart = performance.now();

  // Total progress units:
  //   2 (bunup core) + 1 (chmod) + 2 (verify MCP bundle) + N (MCP views) + 2 (dashboard + client-check) + 1 (inline HTML)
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

  const runtimeVersion =
    (globalThis as { Bun?: { version?: string } }).Bun?.version ?? process.versions.node;
  process.stdout.write(buildLogoBanner(VERSION, runtimeVersion, isTTY));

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
    printSummaryBox(performance.now() - totalStart, verifiedToolsLabel, isTTY);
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
