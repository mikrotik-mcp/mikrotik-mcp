/**
 * Unit tests for `scripts/gen.ts` and shared `scripts/cli-pipeline.ts` helpers.
 * Prioritizes worst-case & corner-case inputs (empty/unexpected subprocess stdout,
 * conflicting flags, long labels in summary box) before happy paths.
 */
import { describe, expect, test } from "vite-plus/test";
import { extractFailureSnippet, renderSummaryBox } from "../scripts/cli-pipeline";
import {
  parseDocsSummary,
  parseFormatSummary,
  parseGenMode,
  parseSchemaSummary,
} from "../scripts/gen";

test("failure snippets strip repeated terminal formatting and keep literal brackets", () => {
  expect(extractFailureSnippet("\x1B[31m[failure]\x1B[0m \x1B[1mdetails\x1B[0m")).toBe(
    "    [failure] details",
  );
});

describe("scripts/gen.ts — worst-case & corner-case parsing", () => {
  test("parseGenMode handles empty args, unknown flags, and explicit modes", () => {
    expect(parseGenMode([])).toBe("all");
    expect(parseGenMode(["--verbose", "--unknown"])).toBe("all");
    expect(parseGenMode(["--schemas"])).toBe("schemas");
    expect(parseGenMode(["--docs"])).toBe("docs");
    expect(parseGenMode(["--schemas", "--docs"])).toBe("schemas");
  });

  test("parseSchemaSummary falls back gracefully on empty or unexpected output", () => {
    expect(parseSchemaSummary("")).toEqual({ tools: "schemas generated" });
    expect(parseSchemaSummary("no numbers here")).toEqual({ tools: "schemas generated" });
    expect(parseSchemaSummary("Generated schemas for 1197 tools into /repo/schemas")).toEqual({
      tools: "1197 tools",
    });
  });

  test("parseFormatSummary handles empty output, files-only, and full vp fmt output", () => {
    expect(parseFormatSummary("")).toBe("formatted");
    expect(parseFormatSummary("Processed on 42 files")).toBe("42 files formatted");
    expect(parseFormatSummary("Finished in 124ms on 1201 files using 14 threads.")).toBe(
      "1201 files (124ms)",
    );
    expect(parseFormatSummary("Finished in 1.4s on 192 files using 14 threads.")).toBe(
      "192 files (1.4s)",
    );
  });

  test("parseDocsSummary handles empty/partial output and full generator output", () => {
    expect(parseDocsSummary("")).toEqual({
      toolsModules: "reference docs updated",
      configPrompts: "guides updated",
    });

    const sample =
      "Generated 1197 tools across 188 modules in /repo/docs/content/docs/reference/\n" +
      "Generated 25 configuration blocks and 42 prompts.";
    expect(parseDocsSummary(sample)).toEqual({
      toolsModules: "1197 tools · 188 modules",
      configPrompts: "25 config blocks · 42 prompts",
    });
  });

  test("renderSummaryBox handles empty rows, very long values, and plain vs colorized modes", () => {
    const plain = renderSummaryBox(
      "Generation complete in 1.20s",
      "SYNCED",
      [
        { label: "JSON Schemas", value: "1197 tools · 1201 files (124ms)", tone: "coral" },
        {
          label: "Very long label that could otherwise cause negative padding in narrow boxes",
          value: "very-long-value-string",
          tone: "emphasis",
        },
      ],
      false,
    );
    expect(plain).toContain("SYNCED");
    expect(plain).toContain("1197 tools");
    expect(plain).not.toContain("\x1B[");

    const colored = renderSummaryBox("Done", "OK", [], true);
    expect(colored).toContain("\x1B[");
    expect(colored).toContain("OK");
  });
});
