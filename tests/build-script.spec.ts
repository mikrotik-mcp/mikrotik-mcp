/**
 * Unit tests for `scripts/build.ts` formatting, progress bar, banner, and failure snippet helpers.
 * Prioritizes worst-case & corner-case inputs (NaN, negatives, overflow, empty logs, ANSI stripping)
 * before happy paths.
 */
import { describe, expect, test } from "vite-plus/test";
import {
  buildLogoBanner,
  extractFailureSnippet,
  formatBytes,
  formatDuration,
  MCP_VIEWS,
  renderProgressBar,
} from "../scripts/build";

describe("scripts/build.ts — worst-case & corner-case handling", () => {
  test("formatDuration handles NaN, Infinity, negative, zero, and minute-scale values", () => {
    expect(formatDuration(Number.NaN)).toBe("0ms");
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe("0ms");
    expect(formatDuration(-500)).toBe("0ms");
    expect(formatDuration(0)).toBe("0ms");
    expect(formatDuration(999.4)).toBe("999ms");
    expect(formatDuration(1234)).toBe("1.23s");
    expect(formatDuration(12_345)).toBe("12.3s");
    expect(formatDuration(65_400)).toBe("1m 05.4s");
  });

  test("formatBytes handles NaN, negative, zero, B, kB, and MB", () => {
    expect(formatBytes(Number.NaN)).toBe("0 B");
    expect(formatBytes(-1024)).toBe("0 B");
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1024)).toBe("1.0 kB");
    expect(formatBytes(1024 * 1024 * 2.5)).toBe("2.50 MB");
  });

  test("renderProgressBar clamps out-of-range ratios and handles zero/negative total or tiny width", () => {
    expect(renderProgressBar(0, 0, 10, false)).toBe("[──────────]   0%");
    expect(renderProgressBar(-5, 10, 10, false)).toBe("[──────────]   0%");
    expect(renderProgressBar(999, 10, 10, false)).toBe("[━━━━━━━━━━] 100%");
    expect(renderProgressBar(5, 10, 2, false)).toContain(" 50%");
    expect(renderProgressBar(5, 10, 10, true)).toContain("50%");
  });

  test("extractFailureSnippet handles empty/whitespace output, ANSI codes, and tail truncation", () => {
    expect(extractFailureSnippet("")).toBe("(no output captured)");
    expect(extractFailureSnippet("   \n\r\n  ")).toBe("(no output captured)");

    const noisy = "\x1B[31merror: boom\x1B[0m\n\nline 2\nline 3\nline 4";
    const snippet = extractFailureSnippet(noisy, 2);
    expect(snippet).not.toContain("\x1B[");
    expect(snippet).toBe("    line 3\n    line 4");
  });

  test("buildLogoBanner renders figlet ASCII art and metadata in both plain and colorized modes", () => {
    const plain = buildLogoBanner("6.35.0", "1.3.0", false);
    expect(plain).toContain("v6.35.0");
    expect(plain).toContain("Bun 1.3.0");
    expect(plain).toContain("Build Pipeline");
    expect(plain).not.toContain("\x1B[");

    const colored = buildLogoBanner("6.35.0", "1.3.0", true);
    expect(colored).toContain("\x1B[");
    expect(colored).toContain("6.35.0");
  });

  test("MCP_VIEWS includes all core views without duplicates", () => {
    expect(MCP_VIEWS).toContain("dashboard");
    expect(MCP_VIEWS).toContain("firewall");
    expect(new Set(MCP_VIEWS).size).toBe(MCP_VIEWS.length);
  });
});
