/**
 * Shared terminal pipeline UI for MikroTik MCP scripts (`build`, `gen`, etc.).
 *
 * Uses the official `assets/logo.svg` brand palette (#F2653D vermilion,
 * #FF8F66 warm coral, #FFC699 apricot, #FFFCF5 cream, #B9BDB7 muted) with
 * `figlet` ASCII art, live animated progress bar, silent subprocess capture,
 * and a clean telemetry summary box.
 */
import { spawn } from "node:child_process";
import figlet from "figlet";
import gradient from "gradient-string";
import { PROJECT_ROOT } from "../src/paths";

/* ── Brand palette (matches assets/logo.svg) ─────────────────────────────── */
export const ESC = "\x1B[";
export const R = `${ESC}0m`;
export const BOLD = `${ESC}1m`;
export const DIM = `${ESC}90m`;
export const ITALIC = `${ESC}3m`;
export const HIDE_CURSOR = `${ESC}?25l`;
export const SHOW_CURSOR = `${ESC}?25h`;
export const CLEAR_LINE = `${ESC}2K\r`;

const rgb = (r: number, g: number, b: number) => `${ESC}38;2;${r};${g};${b}m`;

export const CV = rgb(242, 101, 61); // #F2653D logo primary vermilion
export const CS = rgb(255, 143, 102); // #FF8F66 warm coral highlight
export const CT = rgb(185, 189, 183); // #B9BDB7 logo muted caption
export const CG = rgb(52, 211, 153); // emerald (success check)
export const CA = rgb(255, 198, 153); // warm apricot accent
export const CR = rgb(248, 113, 113); // rose (error)
export const CW = rgb(248, 247, 242); // #F8F7F2 logo cream white

const BRAND_GRADIENT = gradient(["#F2653D", "#FF8F66", "#FFFCF5"]);
const BAR_GRADIENT = gradient(["#D94B26", "#F2653D", "#FF8F66", "#FFFCF5"]);
const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const ANSI_PATTERN = new RegExp(`${ESC.replaceAll("[", "\\[")}[0-9;]*[a-zA-Z]`, "g");

/* ── Pure formatting helpers ─────────────────────────────────────────────── */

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

export function buildLogoBanner(
  version: string,
  runtimeVersion: string,
  colorize = true,
  pipelineTitle = "Build Pipeline",
): string {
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
    ? `  ${CV}◆${R} ${BOLD}${CW}${pipelineTitle}${R}  ${DIM}│${R}  ${CS}v${version}${R}  ${DIM}│${R}  ${CT}Bun ${runtimeVersion}${R}  ${DIM}│${R}  ${CA}Signal Edition${R}`
    : `  * ${pipelineTitle} | v${version} | Bun ${runtimeVersion} | Signal Edition`;

  const divider = colorize ? `  ${DIM}${"─".repeat(62)}${R}` : `  ${"-".repeat(62)}`;
  return `\n${styledArt}\n\n${badge}\n${divider}\n`;
}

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

export function getRuntimeVersion(): string {
  return (globalThis as { Bun?: { version?: string } }).Bun?.version ?? process.versions.node;
}

/* ── Subprocess execution (silent capture, zero noise on success) ────────── */

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
  combined: string;
}

export function runCommand(
  cmd: string,
  args: string[],
  env?: Record<string, string>,
): Promise<RunResult> {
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

/* ── Live progress renderer ──────────────────────────────────────────────── */

export interface StageResult {
  label: string;
  detail: string;
  ms: number;
}

export class ProgressRenderer {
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

/* ── Summary box renderer ────────────────────────────────────────────────── */

export interface SummaryRow {
  label: string;
  value: string;
  tone?: "accent" | "coral" | "muted" | "emphasis";
}

export function renderSummaryBox(
  title: string,
  badge: string,
  rows: SummaryRow[],
  colorize: boolean,
): string {
  const w = 62;
  const hr = "─".repeat(w);

  const rowLine = (left: string, right: string, leftVis: number, rightVis: number) => {
    const gap = Math.max(2, w - 4 - leftVis - rightVis);
    return colorize
      ? `  ${DIM}│${R}  ${left}${" ".repeat(gap)}${right}  ${DIM}│${R}`
      : `  |  ${left}${" ".repeat(gap)}${right}  |`;
  };

  const titleStyled = colorize ? `${CG}✦${R} ${BOLD}${CW}${title}${R}` : `* ${title}`;
  const badgeStyled = colorize ? `${CG}${badge}${R}` : badge;

  const lines = [
    "",
    colorize ? `  ${DIM}┌${hr}┐${R}` : `  +${"-".repeat(w)}+`,
    rowLine(titleStyled, badgeStyled, title.length + 2, badge.length),
    colorize ? `  ${DIM}├${hr}┤${R}` : `  +${"-".repeat(w)}+`,
  ];

  for (const r of rows) {
    let left = r.label;
    let right = r.value;
    if (colorize) {
      if (r.tone === "emphasis") {
        left = `${BOLD}${CW}${r.label}${R}`;
        right = `${BOLD}${CG}${r.value}${R}`;
      } else if (r.tone === "accent") {
        left = `${DIM}${r.label}${R}`;
        right = `${CV}${r.value}${R}`;
      } else if (r.tone === "coral") {
        left = `${DIM}${r.label}${R}`;
        right = `${CS}${r.value}${R}`;
      } else {
        left = `${DIM}${r.label}${R}`;
        right = `${CT}${r.value}${R}`;
      }
    }
    lines.push(rowLine(left, right, r.label.length, r.value.length));
  }

  lines.push(colorize ? `  ${DIM}└${hr}┘${R}` : `  +${"-".repeat(w)}+`, "");
  return `${lines.join("\n")}\n`;
}
