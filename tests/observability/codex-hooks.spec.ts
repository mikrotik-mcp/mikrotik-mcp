import { codexExecutable, pluginId, pluginFiles } from "../../src/observability/codex-plugin";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { handleCodexEvent } from "../../src/codex-session-hook";
import { codexHooks } from "../../src/observability/codex-hooks";
import { buildEvent } from "../../src/observability/event";
import { openSqliteStore } from "../../src/observability/store";
import { taskLink } from "../../src/observability/task-sessions";

vi.mock("bun:sqlite", () => import("../_stubs/sqlite"));

let home: string;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});
function fixture() {
  home = mkdtempSync(join(tmpdir(), "codex-test-"));
  const dir = join(home, "mikrotik-mcp-sessions");
  const options = {
    host: "localhost",
    port: 8000,
    stdio: true,
    dbPath: join(home, "events.db"),
    captureUpdates: true,
  };
  const settings = {
    mcp_servers: { lab: { command: "bunx", args: ["@usex/mikrotik-mcp@latest"] } },
  };
  const build = vi.fn(async () => ({
    success: true,
    outputs: [{ text: async () => "// test hook" }],
  }));
  const spawn = vi.fn(() => ({ exited: Promise.resolve(1) }));
  vi.stubGlobal("Bun", { TOML: { parse: () => settings }, build, spawn, which: () => null });
  writeFileSync(join(home, "config.toml"), "");
  const action = (name: Parameters<typeof codexHooks>[1], bin: string | null = null) =>
    codexHooks(options, name, home, bin);
  return { dir, action, options, build, spawn, settings };
}
it("keeps a working stdio registration if the local marketplace upgrade fails", async () => {
  const { action, dir, spawn, build, options } = fixture();
  const file = join(home, "hooks.json");
  const original = { hooks: { Stop: [{ hooks: [{ type: "command", command: "other" }] }] } };
  writeFileSync(file, JSON.stringify(original));
  expect(await action("auto")).toMatchObject({ state: "pending", plugin: false });
  const installed = readFileSync(file, "utf8");
  expect(JSON.parse(installed).hooks.PostToolUse[0].matcher).toBe("^mcp__lab__.*$");
  expect(await action("enable", "test-cli")).toMatchObject({ state: "error", reason: "plugin" });
  expect(spawn).toHaveBeenCalledWith(
    ["test-cli", "plugin", "marketplace", "add", join(dir, "marketplace")],
    expect.objectContaining({ cwd: home }),
  );
  expect(readFileSync(file, "utf8")).toBe(installed);
  expect(existsSync(join(dir, "update.lock"))).toBe(false);
  build.mockRejectedValueOnce(new Error("build failed"));
  expect(await action("enable")).toMatchObject({ state: "error", reason: "bundle" });
  expect(
    await codexHooks({ ...options, dbPath: join(home, "other.db") }, "enable", home, null),
  ).toMatchObject({ state: "other" });
  expect(await action("disable")).toMatchObject({ state: "disabled" });
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(original);
  expect(await action("auto")).toMatchObject({ state: "unchanged" });
});
it("recovers from a failed hook without losing an interrupted turn or reusing its prompt", async () => {
  const { action, dir } = fixture();
  await action("enable");
  const event = {
    session_id: "chat",
    turn_id: "one",
    hook_event_name: "UserPromptSubmit",
    prompt: "check status",
  };
  handleCodexEvent(dir, event);
  const pending = () => readdirSync(dir).filter((name) => name.endsWith(".turn"));
  writeFileSync(join(dir, "failed"), String(Date.now() + 1));
  expect(await action("status")).toMatchObject({ state: "failed" });
  expect(await action("enable")).toMatchObject({ state: "listening" });
  expect(pending()).toHaveLength(1);
  handleCodexEvent(dir, { ...event, hook_event_name: "Interrupt" });
  expect(pending()).toHaveLength(0);
  writeFileSync(join(dir, "seen"), String(Date.now() - 86401000));
  expect(await action("status")).toMatchObject({ state: "stale" });
});
it("attributes public updates and the final reply only to the matching tool call", async () => {
  const { action, dir, options } = fixture();
  const store = await openSqliteStore(options.dbPath);
  try {
    await action("enable");
    const session_id = crypto.randomUUID();
    mkdirSync(join(home, "sessions"));
    const transcript_path = join(home, "sessions", `rollout-${session_id}.jsonl`);
    const write = (text: string, phase: string, turn_id = "one") =>
      appendFileSync(
        transcript_path,
        `${JSON.stringify({
          type: "response_item",
          payload: {
            role: "assistant",
            type: "message",
            phase,
            turn_id,
            content: [{ type: "output_text", text }],
          },
        })}\n`,
      );
    write("old", "commentary");
    const fire = (hook_event_name: string, fields = {}) =>
      handleCodexEvent(dir, {
        session_id,
        turn_id: "one",
        hook_event_name,
        transcript_path,
        ...fields,
      });
    fire("UserPromptSubmit", { prompt: "Check clock" });
    const tasks = store.tasks!;
    const run = tasks.begin(taskLink({}, undefined, "codex"), "Clock")!;
    const id = crypto.randomUUID();
    store.insert(
      buildEvent(
        {
          taskId: run.id,
          hasStructured: false,
          tool: "get_system_clock",
          title: "Clock",
          risk: "READ",
          ts: Date.now(),
          args: {},
          durationMs: 1,
          isError: false,
          output: "",
        },
        id,
        { captureBody: false, maxBodyBytes: 1024 },
      ),
    );
    run.done();
    write("unrelated", "commentary", "two");
    write("Reading time", "commentary");
    const match = (task: string) =>
      fire("PostToolUse", {
        tool_name: "mcp__lab__get_system_clock",
        tool_response: { _meta: { "mikrotik/toolCallId": id, "mikrotik/taskSession": task } },
      });
    match("other");
    expect(tasks.entries(run.id)).toEqual([]);
    match(run.id);
    match(run.id);
    write("Done", "final_answer");
    fire("Stop");
    expect(tasks.entries(run.id).map((e) => e.text)).toEqual([
      "Check clock",
      "Reading time",
      "Done",
    ]);
    expect(tasks.detail(run.id)?.task.state).toBe("finished");
    expect(await action("status")).toMatchObject({ state: "verified" });
  } finally {
    store.close();
  }
});
it("requires a local database and a matching http endpoint and respects inline policies", async () => {
  const { options, settings } = fixture();
  vi.stubEnv("CODEX_HOME", home);
  const http = { ...options, stdio: false };
  expect((await codexHooks({ ...http, host: "example.org" }, "status")).reason).toBe("local");
  expect((await codexHooks({ ...http, dbPath: ":memory:" }, "status")).reason).toBe("database");
  Object.assign(settings, {
    mcp_servers: {
      disabled: { enabled: false },
      "invalid name": {},
      broken: { url: "malformed" },
      remote: { url: "https://router.example" },
      other: { url: "http://localhost:8000" },
      mikrotik: { url: "http://localhost:9000" },
    },
  });
  expect((await codexHooks(http, "status")).reason).toBe("connection");
  Object.assign(settings.mcp_servers, { mikrotik: { url: "http://localhost:8000" } });
  expect((await codexHooks(http, "disable")).state).toBe("disabled");
  Object.assign(settings, { hooks: { Stop: [{ hooks: [{ command: "mikrotik-mcp-sessions" }] }] } });
  expect((await codexHooks(http, "enable")).state).toBe("blocked");
  Object.assign(settings, { hooks: {} });
  for (const hooks of [[], { Stop: [{}] }]) {
    writeFileSync(join(home, "hooks.json"), JSON.stringify({ hooks }));
    expect((await codexHooks(http, "enable")).state).toBe("blocked");
  }
  rmSync(join(home, "hooks.json"));
  mkdirSync(join(home, "hooks.json"));
  expect((await codexHooks(http, "enable")).state).toBe("blocked");
  rmSync(join(home, "config.toml"));
  expect((await codexHooks(http, "status")).reason).toBe("config");
  vi.stubGlobal("Bun", {});
  expect(codexExecutable()).toBeNull();
  vi.stubGlobal("Bun", { which: () => "/fixture" });
  expect(codexExecutable()).toBe("/fixture");
});
it("does not claim a foreign marketplace or an externally installed plugin", async () => {
  const { settings, action, spawn } = fixture();
  Object.assign(settings, { plugins: { [pluginId]: { enabled: true } } });
  expect(await action("auto")).toMatchObject({ state: "unchanged" });
  expect(await action("enable")).toMatchObject({ state: "blocked", reason: "cli" });
  expect(await action("enable", "test-cli")).toMatchObject({
    state: "blocked",
    reason: "conflict",
  });
  expect(spawn).not.toHaveBeenCalled();
});
it("validates the installed hook manifest and removes via the same CLI", async () => {
  const { dir, action, spawn, settings } = fixture();
  const root = join(dir, "marketplace");
  const dest = join(home, "plugins/cache/mikrotik-local/mikrotik-mcp/1.0.0");
  spawn.mockImplementation((...args: unknown[]) => {
    const command = args[0] as string[];
    if (command[2] === "add") {
      mkdirSync(dest, { recursive: true });
      cpSync(join(root, "plugins/mikrotik-mcp"), dest, { recursive: true });
      Object.assign(settings, {
        marketplaces: { "mikrotik-local": { source: root, source_type: "local" } },
        plugins: { [pluginId]: { enabled: true } },
      });
    }
    return { exited: Promise.resolve(0) };
  });
  expect(await action("enable", "test-cli")).toMatchObject({ state: "pending", plugin: true });
  expect(pluginFiles(home)).toBe(join(dest, "hooks/hooks.json"));
  writeFileSync(join(dest, "hooks/hooks.json"), '{"hooks":{}}');
  expect((await action("status", "test-cli")).state).toBe("incomplete");
  expect((await action("disable", "test-cli")).state).toBe("disabled");
  expect(spawn).toHaveBeenCalledWith(["test-cli", "plugin", "remove", pluginId], expect.anything());
});
it("falls back to inline hooks only on a fresh install and detects later configuration loss", async () => {
  const { settings, action } = fixture();
  expect(await action("enable", "test-cli")).toMatchObject({ plugin: false, state: "pending" });
  Object.assign(settings, { mcp_servers: undefined });
  expect((await action("status")).state).toBe("incomplete");
  expect((await action("enable")).reason).toBe("connection");
});
