import {
  appendFileSync,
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
  return { dir, action, options, build, spawn };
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
