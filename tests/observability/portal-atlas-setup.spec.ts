/// <reference types="bun" />
// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vite-plus/test";
import { PortalAtlasSetup } from "../../ui/observability/pages/portal/portal-atlas-setup";

const projectRoot = resolve(import.meta.dirname, "../..");

function projectFile(path: string) {
  return readFileSync(resolve(projectRoot, path), "utf8");
}

test("the copied setup prompt and installation guide select the official gateway release", async () => {
  const manifest = projectFile("deployments/portal/crates/gateway/Cargo.toml");
  const release = /^version = "(\d+\.\d+\.\d+)"$/m.exec(manifest)?.[1];
  expect(release).toBeDefined();
  const image = `alimaster/mikrotik-portal-atlas:${release}`;
  const guide = projectFile("docs/content/docs/guides/proxy-portal.md");
  const readme = projectFile("deployments/portal/README.md");

  const rootElement = document.createElement("div");
  const root = createRoot(rootElement);
  const clipboard = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  try {
    await act(async () => root.render(createElement(PortalAtlasSetup)));
    const copy = rootElement.querySelector<HTMLButtonElement>('[aria-label="Copy setup prompt"]');
    expect(copy).toBeTruthy();
    await act(async () => copy?.click());
    const prompt = clipboard.mock.calls[0]?.[0];
    const link = rootElement.querySelector("a")?.href;
    expect(link).toBe(
      "https://mikrotik-mcp.usestrict.dev/docs/guides/proxy-portal#publish-the-portal",
    );
    expect(prompt).toBe(rootElement.querySelector("pre")?.textContent);
    expect(prompt).toContain(link);
    for (const text of [prompt, guide, readme]) expect(text).toContain(image);

    // Check runnable operator examples. Release notes and upstream source links are allowed.
    const commands = Array.from(
      guide.replaceAll("\r\n", "\n").matchAll(/^[ \t]*```(?:bash|sh)\n([\s\S]*?)^[ \t]*```/gm),
      ([, body]) => body,
    );
    const shellLines = commands.flatMap((command) => command.trim().split("\n"));
    expect(shellLines).toContain(`docker pull ${image}`);
    expect(shellLines).toContain("docker pull alimaster/mikrotik-portal-atlas:latest");
    for (const command of commands)
      expect(command).not.toMatch(/\b(?:git clone|docker (?:buildx )?build|cargo build)\b/);
  } finally {
    await act(async () => root.unmount());
    clipboard.mockRestore();
  }
});
