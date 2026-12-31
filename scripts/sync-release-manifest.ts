#!/usr/bin/env bun
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const version = process.argv[2];
const root = join(import.meta.dir, "..");
const packageVersion = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
if (!version || version !== packageVersion) {
  throw new Error("Release version must match the bumped package.json version.");
}

const plugin = join(root, "plugins/mikrotik-mcp");
const dockerPath = join(root, "Dockerfile");
const dockerfile = readFileSync(dockerPath, "utf8");
const imageVersion = /^(\s*org\.opencontainers\.image\.version=")[^"]*(")/m;
if (!imageVersion.test(dockerfile)) {
  throw new Error("Missing OCI image version label in Dockerfile.");
}
const updatedDockerfile = dockerfile.replace(
  imageVersion,
  (_match, start: string, end: string) => `${start}${version}${end}`,
);
for (const path of [
  join(root, "manifest.json"),
  ...["claude", "codex", "cursor"].map((client) => join(plugin, `.${client}-plugin/plugin.json`)),
]) {
  const source = readFileSync(path, "utf8");
  const updated = source.replace(
    /^(\s*"version"\s*:\s*")[^"]*(")/m,
    (_match, start: string, end: string) => `${start}${version}${end}`,
  );
  if (JSON.parse(updated).version !== version) {
    throw new Error(`Could not update the version in ${path}.`);
  }
  if (updated !== source) writeFileSync(path, updated);
}

const server = JSON.parse(readFileSync(join(plugin, ".mcp.json"), "utf8")).mcpServers.mikrotik;
// Gemini discovers extensions at the repository root. Antigravity imports the same bundle.
const { command, args, env } = server;
const extension = {
  name: "mikrotik-mcp",
  version,
  mcpServers: { mikrotik: { command, args, env, timeout: server.startup_timeout_sec * 1000 } },
};
writeFileSync(join(root, "gemini-extension.json"), `${JSON.stringify(extension, null, 2)}\n`);
const skill = "skills/mikrotik-mcp";
const references = join(skill, "references");
mkdirSync(join(root, references), { recursive: true });
copyFileSync(join(plugin, skill, "SKILL.md"), join(root, skill, "SKILL.md"));
// Publish only Markdown guides, keeping local files and symlinks out of the extension.
for (const entry of readdirSync(join(plugin, references), { withFileTypes: true })) {
  if (entry.isFile() && entry.name.endsWith(".md")) {
    copyFileSync(join(plugin, references, entry.name), join(root, references, entry.name));
  }
}
const readmePath = join(root, "README.md");
const readme = readFileSync(readmePath, "utf8");
const cursorLink = /(https:\/\/cursor\.com\/en\/install-mcp\?name=mikrotik&config=)[^)\s]+/;
if (!cursorLink.test(readme)) throw new Error("Missing Cursor install link.");
const encoded = Buffer.from(JSON.stringify(server)).toString("base64");
const updatedReadme = readme.replace(cursorLink, (_match, prefix: string) => prefix + encoded);
if (updatedReadme !== readme) writeFileSync(readmePath, updatedReadme);
if (updatedDockerfile !== dockerfile) writeFileSync(dockerPath, updatedDockerfile);
