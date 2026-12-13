/// <reference types="node" />
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "vite-plus/test";

const dashboard = resolve(import.meta.dirname, "../../ui/observability");

test("dashboard scroll containers use shadcn ScrollArea instead of native overflow utilities", () => {
  const sources = readdirSync(dashboard, { recursive: true, encoding: "utf8" });
  const native: string[] = [];
  for (const file of sources) {
    // Third-party component defaults and CodeMirror's editing surface own their internal scrolling.
    if (!/\.(css|tsx)$/.test(file) || file.replaceAll("\\", "/").startsWith("components/beui/"))
      continue;
    const source = readFileSync(resolve(dashboard, file), "utf8").replace(
      /\.rsc-editor \.cm-scroller\s*\{[^}]*\}/g,
      "",
    );
    if (/\boverflow(?:-[xy]|[XY])?(?:-\b|\s*:\s*["']?)(?:auto|scroll)\b/.test(source))
      native.push(file);
  }
  expect(native).toEqual([]);
});
