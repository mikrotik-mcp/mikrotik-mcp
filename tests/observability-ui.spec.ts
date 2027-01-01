/**
 * Static checks on the observability dashboard's source.
 *
 * The dashboard ships as ONE self-contained HTML file (`dist/ui/observability.html`),
 * inlined by `scripts/build-ui.ts`. These tests can't build it — the suite is
 * offline and `bun run build:ui` is minutes long — so they guard the source-level
 * invariants that a build would otherwise fail on, or worse, silently degrade:
 *
 *   1. No `styles.css`. The 4,469-line hand-rolled stylesheet was deleted when the
 *      dashboard moved to shadcn/ui; a stray import would resurrect a dead file.
 *   2. No hardcoded colours in the React source. The dashboard now has a light
 *      theme, and a literal hex silently breaks it on one of the two themes —
 *      exactly the class of bug that a typecheck and a build both wave through.
 *   3. `index.html` declares no external stylesheet, because the inliner reads
 *      every stylesheet href off disk and would throw on a remote URL.
 */
/// <reference types="node" />
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { PROJECT_ROOT } from "../src/paths";

const UI_DIR = join(PROJECT_ROOT, "ui", "observability");

/** The dashboard's own React source — not the vendored shadcn primitives. */
const sourceFiles: [string, string][] = readdirSync(UI_DIR, { recursive: true, encoding: "utf8" })
  .filter((f) => !/^(components\/(ui|beui)|kit|vendor)\//.test(f))
  // These two existing workspaces were separate from the flat page modules.
  .filter(
    (f) => !f.startsWith("pages/network-lab/") && !f.startsWith("pages/memory/memory-explorer/"),
  )
  .filter((f: string) => f.endsWith(".tsx") || f.endsWith(".ts"))
  .map((f: string) => [f, readFileSync(join(UI_DIR, f), "utf8")]);

describe("observability dashboard", () => {
  test("has React source to check", () => {
    expect(sourceFiles.length).toBeGreaterThan(15);
  });

  test("no module imports the deleted styles.css", () => {
    for (const [name, src] of sourceFiles) {
      expect(src, `${name} imports the deleted styles.css`).not.toContain('"./styles.css"');
    }
  });

  test("tailwind.css is the single stylesheet entry, and pulls in the SVG island", () => {
    const main = readFileSync(join(UI_DIR, "main.tsx"), "utf8");
    expect(main).toContain('import "./tailwind.css"');

    const tw = readFileSync(join(UI_DIR, "tailwind.css"), "utf8");
    expect(tw).toContain('@import "tailwindcss"'); // Preflight, which shadcn assumes
    expect(tw).toContain('@import "./styles/viz.css"'); // keyframes/filters utilities can't express
  });

  test("defines both colour schemes", () => {
    const tw = readFileSync(join(UI_DIR, "tailwind.css"), "utf8");
    expect(tw).toMatch(/^:root\s*\{/m);
    expect(tw).toMatch(/^\.dark\s*\{/m);
    // `--accent` is shadcn's muted hover surface, NOT the brand colour. An earlier
    // revision aliased it to --page-accent, lighting up every hover state.
    expect(tw).not.toMatch(/--accent:\s*var\(--page-accent/);
    expect(tw).toMatch(/--brand:\s*var\(--page-accent/);
  });

  test("field wrappers keep labels and help outside the painted control", () => {
    const css = readFileSync(join(UI_DIR, "kit/kit.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    // Field and mobile sheet share typography. Sheet decoration must stay on the sheet.
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const field = rules.filter(([, selectors]) =>
      selectors!.split(",").some((selector) => selector.trim() === ".kit-field"),
    );
    expect(field.length).toBeGreaterThan(0);
    for (const [, declarations] of field) {
      expect(declarations).not.toMatch(/(?:background(?:-color)?|box-shadow|border-radius)\s*:/);
    }
  });

  test("chart series, status labels and field text remain readable on both themes", () => {
    const css = readFileSync(join(UI_DIR, "tailwind.css"), "utf8");
    const tokens = new Map<string, string>();
    for (const selector of [":root", ".dark"]) {
      const block = css.split(`${selector} {`)[1]!.split("}")[0]!;
      for (const [, name, value] of block.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
        tokens.set(name!, value!);
      }
      const rgb = (name: string): number[] => {
        const value = tokens.get(name)!;
        const alias = /^var\(--([\w-]+)\)$/.exec(value);
        if (alias) return rgb(alias[1]!);
        expect(value).toMatch(/^#[\da-f]{6}$/i);
        return value
          .slice(1)
          .match(/../g)!
          .map((c) => Number.parseInt(c, 16));
      };
      const luminance = (channels: number[]): number => {
        const [r, g, b] = channels.map((n) => {
          const v = n / 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      const names = [
        "chart-1",
        "chart-2",
        "chart-3",
        "chart-4",
        "chart-5",
        "success",
        "warning",
        "destructive",
      ];
      const inks = names.map(rgb);
      expect(new Set(inks.map(String)).size).toBe(names.length);
      const field = luminance(rgb("field-fill"));
      for (const color of ["foreground", "muted-foreground", "text-faint"]) {
        const ink = luminance(rgb(color));
        expect(
          (Math.max(ink, field) + 0.05) / (Math.min(ink, field) + 0.05),
        ).toBeGreaterThanOrEqual(4.5);
      }
      const surface = luminance(rgb("surface-3"));
      for (const ink of inks) {
        const light = luminance(ink);
        expect(
          (Math.max(light, surface) + 0.05) / (Math.min(light, surface) + 0.05),
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test("page styles use shared theme tokens for non-neutral colors", () => {
    const offenders: string[] = [];
    for (const file of readdirSync(UI_DIR, { recursive: true, encoding: "utf8" })) {
      if (!file.endsWith(".css") || file === "tailwind.css") continue;
      const css = readFileSync(join(UI_DIR, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      for (const match of css.matchAll(/#([0-9a-f]{6})(?:[0-9a-f]{2})?\b/gi)) {
        const hex = match[1]!;
        if (hex.slice(0, 2) !== hex.slice(2, 4) || hex.slice(2, 4) !== hex.slice(4))
          offenders.push(`${file} ${match[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  /**
   * Colours must come from tokens so both themes resolve them. SVG attributes and
   * inline styles can't take a utility class, so `var(--token)` is the escape
   * hatch there — a literal hex is not.
   */
  test("no hardcoded hex colours in the dashboard source", () => {
    const HEX = /["'`]#[0-9a-fA-F]{3,8}["'`]/g;
    const offenders: string[] = [];
    for (const [name, src] of sourceFiles) {
      for (const m of src.matchAll(HEX)) offenders.push(`${name}: ${m[0]}`);
    }
    expect(offenders, `use a var(--token) instead:\n${offenders.join("\n")}`).toEqual([]);
  });

  test("index.html declares no external stylesheet (the inliner reads hrefs off disk)", () => {
    const html = readFileSync(join(UI_DIR, "index.html"), "utf8");
    expect(html).not.toMatch(/<link[^>]*rel=["']?stylesheet/i);
    // Dark stays the default when no preference is stored.
    expect(html).toContain('class="dark"');
  });

  /** GSAP's ScrollTrigger queries `.reveal`; it is a behavioural hook, not styling. */
  test("the GSAP reveal hook survives", () => {
    const hooks = readFileSync(join(UI_DIR, "hooks/index.ts"), "utf8");
    expect(hooks).toContain(".reveal");
    const tw = readFileSync(join(UI_DIR, "tailwind.css"), "utf8");
    expect(tw).toContain(".js-motion .reveal");
  });

  /**
   * Every page uses the Signal UI kit (ui/observability/kit) for its controls.
   * A raw text <input> or <textarea> is allowed only with a `kit-exempt:` reason
   * on the same line or the line above (the terminal's command line, for one);
   * file and hidden inputs are always allowed.
   */
  test("pages use the kit instead of raw form controls", () => {
    const offenders: string[] = [];
    const BANNED =
      /<select\b|<datalist\b|type="(checkbox|radio|range|number|date|time|datetime-local|month|week)"/;
    const OLD_UI =
      /from "@\/components\/ui\/(select|checkbox|switch|date-time-picker|tags-input|textarea|input|calendar)"/;
    for (const [name, src] of sourceFiles) {
      const lines = src.split("\n");
      lines.forEach((line, i) => {
        const where = `${name}:${i + 1}`;
        if (BANNED.test(line) && !/PolarAngleAxis|XAxis|YAxis/.test(line))
          offenders.push(`${where} ${line.trim()}`);
        if (OLD_UI.test(line)) offenders.push(`${where} ${line.trim()}`);
        if (/<(input|textarea)\b/.test(line)) {
          const near = `${lines[i - 1] ?? ""} ${line} ${lines[i + 1] ?? ""} ${lines[i + 2] ?? ""}`;
          if (
            !/kit-exempt:/.test(`${lines[i - 1] ?? ""} ${line}`) &&
            !/type="(file|hidden)"/.test(near)
          )
            offenders.push(`${where} ${line.trim()}`);
        }
      });
    }
    expect(
      offenders,
      `use the kit (ui/observability/kit) instead:\n${offenders.join("\n")}`,
    ).toEqual([]);
  });

  /**
   * Every table opens a row menu and a row drawer, and every chart answers a
   * hover with the kit's tooltip (Kit-Data boards). A file that draws a picture,
   * not a chart, says so with a `chart-exempt:` comment.
   */
  test("tables use the row menu and drawer; charts use the kit tooltip", () => {
    const offenders: string[] = [];
    for (const [name, src] of sourceFiles) {
      // Only components draw tables; markdown.ts writes table HTML as text.
      if (!name.endsWith(".tsx")) continue;
      const table = /className="monitor-thead|<table\b|role="grid"/.test(src);
      if (table && !src.includes("<RowMenu")) offenders.push(`${name}: table without RowMenu`);
      if (table && !/<RowDrawer|<FeedInspector|RowDrawer\b/.test(src))
        offenders.push(`${name}: table without a row drawer`);
      const chart = /<svg[^>]*role="img"/.test(src) || /from "recharts"/.test(src);
      if (
        chart &&
        !/chart-exempt:/.test(src) &&
        !/LineHover|tipProps|TipTarget|ChartTooltip|<Sparkline|<Ring\b|<Donut\b/.test(src)
      )
        offenders.push(`${name}: chart without a tooltip`);
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });
});
