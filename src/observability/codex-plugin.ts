import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { PROJECT_ROOT } from "../paths";

const name = "mikrotik-mcp";
const market = "mikrotik-local";
export const pluginId = `${name}@${market}`;
const version = "1.0.0";
const icon = join(PROJECT_ROOT, "assets/icon.png");
const manifest = {
  name,
  version,
  description: "Capture public Codex requests and replies for local MikroTik MCP sessions.",
  hooks: "./hooks/hooks.json",
  interface: {
    displayName: "MikroTik MCP",
    shortDescription: "Connect Codex conversations to MikroTik task sessions.",
    category: "Developer Tools",
    brandColor: "#F2653D",
    logo: "./assets/icon.png",
    composerIcon: "./assets/icon.png",
  },
};
export type PluginSettings = {
  marketplaces?: Record<string, { source?: string; source_type?: string }>;
  plugins?: Record<string, { enabled?: boolean }>;
};

export function codexExecutable() {
  const Bun = globalThis.Bun;
  if (!Bun?.which) return null;
  const cli = Bun.which("codex") ?? Bun.which(join(homedir(), ".local/bin/codex"));
  if (cli || process.platform !== "darwin") return cli;
  // launchd services don't inherit the user's interactive shell PATH.
  for (const apps of [join(homedir(), "Applications"), "/Applications"]) {
    const codex = join(apps, "ChatGPT.app/Contents/Resources/codex-cli");
    const bundled =
      Bun.which(join(codex, "CodexCLI.app/Contents/MacOS/codex")) ??
      Bun.which(join(codex, "bin/codex")) ??
      Bun.which(join(apps, "Codex.app/Contents/Resources/codex"));
    if (bundled) return bundled;
  }
  return Bun.which("/opt/homebrew/bin/codex") ?? Bun.which("/usr/local/bin/codex");
}

/** Never claim a similarly named marketplace belonging to a different source. */
export function localPlugin(dir: string, settings: PluginSettings) {
  const root = join(dir, "marketplace");
  const source = settings.marketplaces?.[market];
  const installed = settings.plugins?.[pluginId];
  const owned =
    source?.source_type === "local" &&
    !!source.source &&
    existsSync(source.source) &&
    existsSync(root) &&
    realpathSync(source.source) === realpathSync(root);
  return { root, owned, installed, conflict: !!(source || installed) && !owned };
}

export function pluginFiles(home: string) {
  const root = join(home, "plugins/cache", market, name, version);
  const path = join(root, ".codex-plugin/plugin.json");
  const valid =
    existsSync(path) &&
    existsSync(join(root, "assets/icon.png")) &&
    JSON.parse(readFileSync(path, "utf8")).interface?.displayName ===
      manifest.interface.displayName;
  return valid ? join(root, "hooks/hooks.json") : undefined;
}

/** Use the Codex installer so the plugin has a stable identity in Settings → Hooks.
 * The CLI owns its cache, config and trust decisions. No shell or router access. */
export async function registerPlugin(
  home: string,
  bin: string,
  source: ReturnType<typeof localPlugin>,
  hooks: object | null,
  atomic: (path: string, body: string | Uint8Array) => void,
) {
  const run = async (...args: string[]) => {
    const proc = globalThis.Bun.spawn([bin, "plugin", ...args], {
      env: { ...process.env, CODEX_HOME: home },
      cwd: home,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      timeout: 15000,
    });
    if ((await proc.exited) !== 0) throw new Error("Codex plugin registration failed");
  };
  if (source.conflict) throw new Error("Marketplace name already in use");
  if (!hooks) {
    if (source.installed) await run("remove", pluginId);
    return;
  }
  const { root } = source;
  const pkg = join(root, "plugins", name);
  const image = readFileSync(icon);
  for (const dir of [
    root,
    join(root, ".agents"),
    join(root, ".agents/plugins"),
    join(root, "plugins"),
    pkg,
    join(pkg, "assets"),
    join(pkg, ".codex-plugin"),
    join(pkg, "hooks"),
  ]) {
    if (!existsSync(dir)) mkdirSync(dir, { mode: 0o700 });
    if (!lstatSync(dir).isDirectory()) throw new Error("Invalid plugin directory");
  }
  const json = (path: string, data: object) => atomic(path, `${JSON.stringify(data, null, 2)}\n`);
  json(join(root, ".agents/plugins/marketplace.json"), {
    name: market,
    interface: { displayName: "MikroTik MCP" },
    plugins: [
      {
        name,
        source: { source: "local", path: `./plugins/${name}` },
        category: "Developer Tools",
        policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
      },
    ],
  });
  atomic(join(pkg, "assets/icon.png"), image);
  json(join(pkg, ".codex-plugin/plugin.json"), manifest);
  json(join(pkg, "hooks/hooks.json"), { hooks });
  if (!source.owned) await run("marketplace", "add", root);
  await run("add", pluginId, "--json");
  const file = pluginFiles(home);
  if (
    !file ||
    JSON.stringify(JSON.parse(readFileSync(file, "utf8")).hooks) !== JSON.stringify(hooks)
  )
    throw new Error("Incomplete plugin install");
}
