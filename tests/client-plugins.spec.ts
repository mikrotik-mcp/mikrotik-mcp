/// <reference types="bun" />
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, test, vi } from "vite-plus/test";
import { installCommands } from "../docs/lib/install-commands";
import {
  DEFAULT_BACKUP_DIR,
  DEFAULT_CONFIG_HISTORY_DIR,
  DEFAULT_DASHBOARD_DB,
  DEFAULT_FEEDBACK_DB,
  DEFAULT_FLOWS_DB,
  DEFAULT_MEMORY_DB,
  DEFAULT_SNAPSHOT_DB,
  getConfigSource,
  loadConfig,
} from "../src/config";
import { atomicWrite } from "../src/config-write";

const root = join(import.meta.dirname, "..");
const name = "mikrotik-mcp";
const plugin = `plugins/${name}`;
const skill = `skills/${name}`;
const read = (file: string) => readFileSync(join(root, file), "utf8");
const json = (file: string) => JSON.parse(read(file));
const pkg = json("package.json");

describe("client plugins", () => {
  test("Gemini and Antigravity install the same Bun server and RouterOS skill", () => {
    const { command, args, env, startup_timeout_sec } = json(`${plugin}/.mcp.json`).mcpServers
      .mikrotik;
    expect(json("gemini-extension.json")).toEqual({
      name,
      version: pkg.version,
      mcpServers: { mikrotik: { command, args, env, timeout: startup_timeout_sec * 1000 } },
    });
    expect(read(`${skill}/SKILL.md`)).toBe(read(`${plugin}/${skill}/SKILL.md`));
  });

  test("each client can open the same permission guides from its installed skill", () => {
    const entry = read(`${skill}/SKILL.md`);
    const refs = `${skill}/references`;
    const guides = readdirSync(join(root, plugin, refs)).sort();
    expect(guides).toEqual([
      "credentials.md",
      "data-storage.md",
      "network-access.md",
      "permissions.md",
      "safety.md",
    ]);
    expect(readdirSync(join(root, refs)).sort()).toEqual(guides);
    const readme = read("README.md");
    for (const file of guides) {
      expect(entry).toContain(`](references/${file})`);
      expect(readme).toContain(`](${refs}/${file})`);
      expect(read(`${refs}/${file}`)).toBe(read(`${plugin}/${refs}/${file}`));
    }
  });

  test("the skill declares its permissions without granting tools in frontmatter", () => {
    const entry = read(`${skill}/SKILL.md`);
    const [, metadata, body] = entry.split(/^---$/m);
    expect(metadata).not.toContain("allowed-tools:");
    const map = body?.match(/```yaml\npermissions:\n([\s\S]+?)\n```/)?.[1];
    expect(map).toBeDefined();
    const sections = [...map!.matchAll(/^ {2}(\w+):/gm)].map(([, key]) => key);
    expect(sections).toEqual(
      expect.arrayContaining(["shell", "filesystem", "network", "secrets", "router"]),
    );
    const { args } = json(`${plugin}/.mcp.json`).mcpServers.mikrotik;
    expect(map).toContain(args[args.indexOf("--dashboard-host") + 1]);
  });

  test("the guides cover the plugin environment and configured storage defaults", () => {
    const refs = `${skill}/references`;
    const settings = json(`${plugin}/.mcp.json`).mcpServers.mikrotik;
    const credentials = read(`${refs}/credentials.md`);
    for (const key of [...settings.env_vars, ...Object.keys(settings.env)]) {
      expect(credentials).toContain(`\`${key}\``);
    }
    const storage = read(`${refs}/data-storage.md`);
    for (const path of [
      DEFAULT_DASHBOARD_DB,
      DEFAULT_MEMORY_DB,
      DEFAULT_SNAPSHOT_DB,
      DEFAULT_FLOWS_DB,
      DEFAULT_FEEDBACK_DB,
      DEFAULT_CONFIG_HISTORY_DIR,
      DEFAULT_BACKUP_DIR,
    ]) {
      expect(storage).toContain(`~/.mikrotik-mcp/${basename(path)}`);
    }
  });

  test("the homepage offers the same installation commands as the README", () => {
    const readme = read("README.md");
    for (const command of Object.values(installCommands)) {
      expect(readme).toContain(`\n${command}\n`);
    }
    const url = pkg.repository.url.replace(/\.git$/, "");
    expect(installCommands["Gemini CLI"]).toBe(`gemini extensions install ${url}`);
    expect(installCommands["Antigravity CLI"]).toBe(`agy plugin install ${url}`);
  });

  test("first launch needs no router, file or embedding model and reuses dashboard edits", ({
    onTestFinished,
  }) => {
    const home = mkdtempSync(join(tmpdir(), "mikrotik-plugin-"));
    onTestFinished(() => {
      vi.unstubAllEnvs();
      rmSync(home, { recursive: true, force: true });
    });
    for (const key of Object.keys(process.env)) {
      if (key.startsWith("MIKROTIK_")) vi.stubEnv(key, undefined);
    }
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    const args = json(`${plugin}/.mcp.json`).mcpServers.mikrotik.args;
    const initial = loadConfig(args.slice(args.indexOf("serve")));
    expect(initial.devices).toEqual({});
    expect(initial.dashboard).toMatchObject({ enabled: true, host: "127.0.0.1", port: 9090 });
    expect(initial.memory.engine?.mode).toBe("lexical");
    const path = join(home, ".mikrotik-mcp", "plugin.json");
    expect(getConfigSource()).toEqual({ path, fromFile: false });
    atomicWrite(path, JSON.stringify({ devices: { saved: { host: "192.0.2.1" } } }));
    expect(loadConfig(["--plugin"]).defaultDevice).toBe("saved");
    expect(getConfigSource()).toEqual({ path, fromFile: true });
    const existing = join(home, "devices.json");
    atomicWrite(
      existing,
      JSON.stringify({
        devices: { other: {} },
        memory: { engine: { mode: "hybrid" } },
        dashboard: { enabled: false, host: "0.0.0.0", port: 9092 },
        mcp: { transport: "streamable-http" },
      }),
    );
    vi.stubEnv("MIKROTIK_CONFIG_FILE", existing);
    expect(loadConfig(["--plugin"])).toMatchObject({
      defaultDevice: "other",
      memory: { engine: { mode: "hybrid" } },
      dashboard: { enabled: true, host: "127.0.0.1", port: 9092 },
      mcp: { transport: "stdio" },
    });
    vi.stubEnv("MIKROTIK_CONFIG_FILE", undefined);
    expect(loadConfig([]).dashboard.enabled).toBe(false);
    expect(getConfigSource().fromFile).toBe(false);
  });

  test.each(["codex", "claude", "cursor"])(
    "%s resolves the packaged server and skill",
    (client) => {
      const dir = `.${client}-plugin`;
      const marketplace = json(`${client === "codex" ? ".agents/plugins" : dir}/marketplace.json`);
      const [entry] = marketplace.plugins;
      expect(marketplace.name).toBe(name);
      expect(entry.name).toBe(name);
      if (client === "codex") {
        expect(entry.source).toEqual({ source: "local", path: `./${plugin}` });
        expect(entry.policy.installation).toBe("AVAILABLE");
      } else {
        expect(entry.source).toBe(client === "claude" ? `./${plugin}` : plugin);
      }

      const manifest = json(`${plugin}/${dir}/plugin.json`);
      if (client === "cursor") {
        expect(marketplace.owner).not.toHaveProperty("url");
        expect(manifest.author).not.toHaveProperty("url");
      }
      expect(manifest).toMatchObject({ name, version: pkg.version, license: pkg.license });
      if (client !== "claude") {
        expect(manifest.skills).toBe("./skills/");
        expect(manifest.mcpServers).toBe("./.mcp.json");
        const icon = client === "codex" ? manifest.interface.logo : manifest.logo;
        expect(readFileSync(join(root, plugin, icon))).toEqual(
          readFileSync(join(root, "assets/icon.png")),
        );
      }
      expect(read(`${plugin}/skills/${name}/SKILL.md`)).toContain(`name: ${name}\n`);
    },
  );

  test("the Cursor link and plugin both request the latest server release", () => {
    const { mikrotik } = json(`${plugin}/.mcp.json`).mcpServers;
    expect(mikrotik).toEqual({
      command: "bun",
      startup_timeout_sec: 300,
      args: [
        "x",
        "--bun",
        "--package",
        `${pkg.name}@latest`,
        name,
        "serve",
        "--transport",
        "stdio",
        "--plugin",
        "--dashboard",
        "--dashboard-host",
        "127.0.0.1",
      ],
      env_vars: ["MIKROTIK_CONFIG_FILE", "MIKROTIK_DASHBOARD__PORT"],
      env: { BUN_OPTIONS: "--no-env-file" },
    });
    const link = read("README.md").match(
      /https:\/\/cursor\.com\/en\/install-mcp\?name=mikrotik&config=([^)]+)/,
    );
    expect(JSON.parse(Buffer.from(link![1], "base64").toString())).toEqual(mikrotik);
  });
});
