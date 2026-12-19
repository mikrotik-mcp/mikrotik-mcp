import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { PROJECT_ROOT } from "../paths";
import type { PluginSettings } from "./codex-plugin";
import { codexExecutable, localPlugin, pluginFiles, registerPlugin } from "./codex-plugin";

type Group = {
  matcher?: string;
  hooks: { type: string; command?: string; timeout?: number; statusMessage?: string }[];
};
type Connection = { enabled?: boolean; url?: string; command?: string; args?: string[] };
type Settings = PluginSettings & {
  features?: { hooks?: boolean; codex_hooks?: boolean };
  hooks?: Record<string, unknown>;
  mcp_servers?: Record<string, Connection>;
};
type Options = {
  dbPath: string;
  host: string;
  port: number;
  stdio: boolean;
  captureUpdates?: boolean;
};
const labels: Record<string, string> = {
  UserPromptSubmit: "Receive new request",
  PostToolUse: "Link MikroTik tool call",
  Stop: "Save final response",
  Interrupt: "Discard interrupted turn",
};
const events = Object.keys(labels);
const local = ["127.0.0.1", "::1", "localhost", "[::1]"];
const folder = "mikrotik-mcp-sessions";
const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");

function atomic(path: string, body: string | Uint8Array) {
  const temp = `${path}.${randomUUID()}`;
  try {
    writeFileSync(temp, body, { mode: 0o600, flag: "wx" });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

/** Only a local Codex installation pointing at this MCP is eligible for automatic setup. */
function connection(settings: Settings, opts: Options) {
  return Object.entries(settings.mcp_servers ?? {}).find(([name, server]) => {
    if (server.enabled === false || !/^[\w-]+$/.test(name)) return false;
    if (server.url) {
      if (!URL.canParse(server.url)) return false;
      const url = new URL(server.url);
      return (
        !opts.stdio &&
        local.includes(url.hostname) &&
        Number(url.port) === opts.port &&
        /mikrotik/i.test(name)
      );
    }
    return (
      opts.stdio &&
      [server.command, ...(server.args ?? [])].some(
        (s) => s && /(?:^|[\\/])mikrotik-mcp(?:@[^\\/]+|\.cmd)?$/i.test(s),
      )
    );
  })?.[0];
}

async function script() {
  const source = join(PROJECT_ROOT, "src/codex-session-hook.ts");
  if (!existsSync(source))
    return readFileSync(join(PROJECT_ROOT, "dist/codex-session-hook.js"), "utf8");
  const result = await globalThis.Bun.build({
    entrypoints: [source],
    target: "bun",
    format: "esm",
  });
  if (!result.success || !result.outputs[0]) throw new Error("Unable to bundle the Codex hook");
  return result.outputs[0].text();
}

function quote(path: string) {
  if (process.platform === "win32") {
    if (/["%\r\n!]/.test(path)) throw new Error("Unsupported hook path");
    return `"${path}"`;
  }
  return `'${path.replaceAll("'", "'\\''")}'`;
}

function hookPath(dir: string, code: string) {
  const hash = createHash("sha256").update(code).digest("hex").slice(0, 20);
  return join(dir, `capture-${hash}.js`);
}

function hookCommand(file: string) {
  return `${quote(process.execPath)} --no-install --no-env-file --cwd=${quote(dirname(file))} ${quote(file)}`;
}

/** Reconcile only the four owned groups. Never edit Codex trust or override disabled hooks. */
export async function codexHooks(
  opts: Options,
  action: "auto" | "status" | "enable" | "disable",
  home = process.env.CODEX_HOME || join(homedir(), ".codex"),
  bin: string | null = codexExecutable(),
): Promise<{
  state: string;
  seen?: number;
  matched?: number;
  plugin?: boolean;
  canUpgrade?: boolean;
  captureUpdates?: boolean;
  updateAvailable?: boolean;
  reason?: string;
}> {
  const dir = join(resolve(home), folder);
  const target = join(home, "hooks.json");
  const config = join(dir, "enabled.json");
  const disabled = join(dir, "disabled");
  const settingsPath = join(home, "config.toml");
  if (!local.includes(opts.host)) return { state: "unavailable", reason: "local" };
  if (opts.dbPath === ":memory:") return { state: "unavailable", reason: "database" };
  if (!existsSync(settingsPath)) return { state: "unavailable", reason: "config" };
  let stage = "configRead";
  try {
    const settingsText = readFileSync(settingsPath, "utf8");
    const settings = globalThis.Bun.TOML.parse(settingsText) as Settings;
    stage = "hookRead";
    const dbPath = resolve(opts.dbPath);
    const previous = JSON.parse(read(config) || "null");
    const source = localPlugin(dir, settings);
    const plugin = !!previous?.plugin;
    if (action === "auto" && (source.conflict || source.installed)) return { state: "unchanged" };
    if (previous && previous.dbPath !== dbPath) return { state: "other" };
    const prior = previous ?? JSON.parse(read(disabled) || "null");
    // A dev dashboard may share its events database with the configured server.
    const { port, stdio } = prior?.dbPath === dbPath && prior.port != null ? prior : opts;
    const server = connection(settings, { ...opts, port, stdio });
    if (!previous && !server) return { state: "unavailable", reason: "connection" };
    if (action === "auto" && (previous || existsSync(disabled))) return { state: "unchanged" };
    if (
      action !== "disable" &&
      ((settings.features?.hooks ?? settings.features?.codex_hooks) === false ||
        events.some((key) => {
          const inline = settings.hooks?.[key];
          return (
            Array.isArray(inline) &&
            inline.some((g: Group) => g.hooks?.some((h) => h.command?.includes(folder)))
          );
        }))
    )
      return { state: "blocked" };
    if (existsSync(target) && !lstatSync(target).isFile()) return { state: "blocked" };
    const before = read(target);
    const doc = JSON.parse(before || '{"hooks":{}}') as { hooks: Record<string, Group[]> };
    if (!doc.hooks || typeof doc.hooks !== "object" || Array.isArray(doc.hooks))
      return { state: "blocked" };
    const groups = doc.hooks;
    for (const key of events) {
      if (
        groups[key] &&
        (!Array.isArray(groups[key]) || groups[key].some((g) => !Array.isArray(g.hooks)))
      )
        return { state: "blocked" };
    }
    const owned = (g: Group) =>
      previous &&
      g.hooks.length === 1 &&
      g.hooks[0]?.type === "command" &&
      g.hooks[0].command === previous.command;
    const stamp = (key: string) => Number(read(join(dir, key))) || 0;
    if (action === "status") {
      if (!previous) return { state: "disabled" };
      const file =
        plugin && source.owned && source.installed?.enabled ? pluginFiles(home) : undefined;
      const registered = plugin ? file && JSON.parse(read(file) || "{}").hooks : groups;
      const defined = events.every((key) =>
        registered?.[key]?.some(
          (g: Group) =>
            owned(g) &&
            g.matcher === (key === "PostToolUse" ? `^mcp__${previous.server}__.*$` : undefined),
        ),
      );
      const seen = stamp("seen"),
        matched = stamp("matched"),
        failed = stamp("failed");
      const valid =
        defined &&
        server === previous.server &&
        existsSync(previous.file) &&
        previous.file === hookPath(dir, read(previous.file)) &&
        previous.command === hookCommand(previous.file);
      const state = !valid
        ? "incomplete"
        : failed > Math.max(seen, matched)
          ? "failed"
          : seen && Date.now() - seen > 86400000
            ? "stale"
            : matched
              ? "verified"
              : seen
                ? "listening"
                : "pending";
      return {
        state,
        seen,
        matched,
        plugin,
        canUpgrade: !plugin && !!bin && !source.conflict,
        captureUpdates: previous.captureUpdates === true,
        updateAvailable: previous.revision !== 2,
      };
    }
    if ((plugin || source.installed) && !bin) return { state: "blocked", reason: "cli" };
    if (bin && source.conflict) return { state: "blocked", reason: "conflict" };
    if (action === "disable" && !previous) return { state: "disabled" };
    if (action !== "disable" && !server) return { state: "unavailable", reason: "connection" };
    stage = "write";
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!lstatSync(dir).isDirectory()) return { state: "blocked" };
    const lock = join(dir, "update.lock");
    writeFileSync(lock, "", { flag: "wx", mode: 0o600 });
    try {
      stage = "bundle";
      const code = action === "disable" ? "" : await script();
      stage = "write";
      const file = hookPath(dir, code);
      const command = hookCommand(file);
      if (code && read(file) !== code) atomic(file, code);
      const next: Record<string, Group[]> = {};
      let changed = false;
      for (const key of events) {
        const kept = (groups[key] ?? []).filter((g) => !owned(g));
        if (kept.length !== (groups[key]?.length ?? 0)) {
          changed = true;
          if (kept.length) groups[key] = kept;
          else delete groups[key];
        }
        if (!code) continue;
        const group = {
          ...(key === "PostToolUse" ? { matcher: `^mcp__${server}__.*$` } : {}),
          hooks: [
            {
              type: "command",
              command,
              timeout: key === "Interrupt" ? 2 : 5,
              statusMessage: `MikroTik MCP · ${labels[key]}`,
            },
          ],
        };
        next[key] = [group];
      }
      // Verify the new source before retiring any existing user hook.
      let usePlugin = !!bin;
      if (bin && (code || plugin)) {
        stage = "plugin";
        try {
          await registerPlugin(home, bin, source, code ? next : null, atomic);
        } catch (error) {
          // A CLI on PATH may lack plugin support. Never duplicate a partial install
          // or replace existing hooks during a failed upgrade or removal.
          if (previous || !code || source.installed) throw error;
          const current = globalThis.Bun.TOML.parse(readFileSync(settingsPath, "utf8")) as Settings;
          const latest = localPlugin(dir, current);
          if (
            latest.installed ||
            latest.conflict ||
            pluginFiles(home) ||
            !isDeepStrictEqual(current.features, settings.features) ||
            !isDeepStrictEqual(current.hooks, settings.hooks) ||
            !isDeepStrictEqual(current.mcp_servers, settings.mcp_servers)
          )
            throw error;
          usePlugin = false;
        }
        stage = "write";
      }
      if (code && !usePlugin) {
        for (const key of events) groups[key] = [...(groups[key] ?? []), ...next[key]];
        changed = true;
      }
      if (changed) {
        if (read(target) !== before) throw new Error("Hook configuration changed");
        if (before && !existsSync(join(dir, "hooks.original.json")))
          atomic(join(dir, "hooks.original.json"), before);
        atomic(target, `${JSON.stringify(doc, null, 2)}\n`);
      }
      if (!code) {
        atomic(disabled, JSON.stringify({ dbPath, port, stdio }));
        rmSync(config, { force: true });
      } else {
        const captureUpdates = opts.captureUpdates ?? previous?.captureUpdates === true;
        atomic(
          config,
          JSON.stringify({
            server,
            command,
            file,
            dbPath,
            port,
            stdio,
            plugin: usePlugin,
            revision: 2,
            captureUpdates,
          }),
        );
        rmSync(disabled, { force: true });
      }
      // Repairing this registration must not discard an in-flight turn or its evidence.
      if (!code || previous?.server !== server || previous.command !== command) {
        for (const name of readdirSync(dir)) {
          if (/^(?:seen|matched|failed|[a-f0-9]{64}\.turn)$/.test(name))
            rmSync(join(dir, name), { force: true });
        }
      } else {
        rmSync(join(dir, "failed"), { force: true });
        if (plugin !== usePlugin) {
          rmSync(join(dir, "seen"), { force: true });
          rmSync(join(dir, "matched"), { force: true });
        }
      }
    } finally {
      rmSync(lock, { force: true });
    }
    return codexHooks(opts, "status", home, bin);
  } catch {
    return { state: "error", reason: stage };
  }
}
