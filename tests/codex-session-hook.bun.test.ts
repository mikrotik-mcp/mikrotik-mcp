/// <reference types="bun" />
import { expect, spyOn, test } from "bun:test";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { handleCodexEvent } from "../src/codex-session-hook";
import { codexExecutable, pluginFiles } from "../src/observability/codex-plugin";
import { codexHooks } from "../src/observability/codex-hooks";
import { openSqliteStore } from "../src/observability/store";
import { taskLink } from "../src/observability/task-sessions";
import { buildEvent } from "../src/observability/event";

function setup() {
  const home = mkdtempSync(join(tmpdir(), "codex hook '"));
  const file = join(home, "hooks.json");
  const dir = join(home, "mikrotik-mcp-sessions");
  const config = join(home, "config.toml");
  const options = { host: "127.0.0.1", port: 8000, stdio: false, dbPath: join(home, "events.db") };
  writeFileSync(
    config,
    '[mcp_servers.MikroTik]\nurl = "http://localhost:8000/mcp"\n[hooks.state]\n[[hooks.SessionStart]]\nhooks = [{type="command", command="other"}]',
  );
  return {
    home,
    dir,
    file,
    config,
    options,
    clean: () => rmSync(home, { recursive: true, force: true }),
  };
}

test("automatic setup preserves other hooks, detects incomplete installs and respects opt-out", async () => {
  const { options, home, file, clean } = setup();
  try {
    const original = { hooks: { Stop: [{ hooks: [{ type: "command", command: "other" }] }] } };
    writeFileSync(file, JSON.stringify(original));
    expect((await codexHooks({ ...options, port: 8001 }, "auto", home, null)).state).toBe(
      "unavailable",
    );
    expect((await codexHooks(options, "auto", home, null)).state).toBe("pending");
    const first = readFileSync(file, "utf8");
    await codexHooks(options, "auto", home, null);
    expect(readFileSync(file, "utf8")).toBe(first);
    const doc = JSON.parse(first);
    expect(doc.hooks.Stop).toHaveLength(2);
    expect(doc.hooks.PostToolUse[0].matcher).toBe("^mcp__MikroTik__.*$");
    delete doc.hooks.Interrupt;
    writeFileSync(file, JSON.stringify(doc));
    expect((await codexHooks(options, "status", home, null)).state).toBe("incomplete");
    expect((await codexHooks(options, "enable", home, null)).state).toBe("pending");
    expect((await codexHooks(options, "disable", home, null)).state).toBe("disabled");
    await codexHooks(options, "auto", home, null);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(original);
    const dev = { ...options, port: 8001 };
    expect((await codexHooks(dev, "enable", home, null)).state).toBe("pending");
    const { file: installed } = JSON.parse(
      readFileSync(join(home, "mikrotik-mcp-sessions/enabled.json"), "utf8"),
    );
    writeFileSync(installed, "corrupt");
    expect((await codexHooks(options, "status", home, null)).state).toBe("incomplete");
    expect((await codexHooks(dev, "enable", home, null)).state).toBe("pending");
  } finally {
    clean();
  }
});

test("never overwrite invalid config or install on a public dashboard", async () => {
  const { options, home, file, clean } = setup();
  try {
    writeFileSync(file, "{");
    expect((await codexHooks(options, "auto", home, null)).state).toBe("error");
    expect((await codexHooks({ ...options, host: "0.0.0.0" }, "auto", home, null)).state).toBe(
      "unavailable",
    );
    expect(readFileSync(file, "utf8")).toBe("{");
  } finally {
    clean();
  }
});

test("only exact calls bind simultaneous turns, secrets are masked and explicit finish wins", async () => {
  const { options, home, dir, clean } = setup();
  const store = await openSqliteStore(options.dbPath);
  try {
    await codexHooks(options, "enable", home, null);
    const tasks = store.tasks!;
    function call() {
      const link = taskLink({}, undefined, "codex");
      const run = tasks.begin(link, "Tool discovery", "find_tools")!;
      const callId = crypto.randomUUID();
      store.insert(
        buildEvent(
          {
            taskId: run.id,
            hasStructured: false,
            tool: "find_tools",
            title: "Search",
            risk: "READ",
            ts: Date.now(),
            args: {},
            durationMs: 1,
            isError: false,
            output: "",
          },
          callId,
          { captureBody: false, maxBodyBytes: 1024 },
        ),
      );
      run.done();
      return { id: run.id, link, callId };
    }
    const fire = (turn_id: string, hook_event_name: string, fields = {}) =>
      handleCodexEvent(dir, { session_id: "chat", turn_id, hook_event_name, ...fields });
    const match = (turn: string, callId: string, task: string) =>
      fire(turn, "PostToolUse", {
        tool_name: "mcp__MikroTik__find_tools",
        tool_response: { _meta: { "mikrotik/toolCallId": callId, "mikrotik/taskSession": task } },
      });
    fire("a", "UserPromptSubmit", { prompt: "  بررسی **روتر**\n\nلطفاً  " });
    fire("b", "UserPromptSubmit", { prompt: "B password=hidden123" });
    fire("c", "UserPromptSubmit", { prompt: "Unrelated" });
    expect((await codexHooks(options, "enable", home, null)).state).toBe("listening");
    const a = call(),
      b = call();
    match("a", b.callId, a.id);
    expect(tasks.detail(b.id)?.task.request).toBe("");
    match("a", a.callId, a.id);
    match("a", a.callId, a.id);
    fire("b", "PostToolUse", {
      tool_name: "mcp__MikroTik__find_tools",
      tool_response: { content: [{ type: "text", text: `Tool call ID: ${b.callId}` }] },
    });
    fire("c", "Stop", { last_assistant_message: "Unrelated" });
    expect(tasks.entries(a.id)).toHaveLength(1);
    expect(tasks.detail(a.id)?.task.request).toBe("  بررسی **روتر**\n\nلطفاً  ");
    expect(tasks.detail(b.id)?.task.request).not.toContain("hidden123");
    tasks.control(b.link, { action: "finish", id: b.id, summary: "Explicit" });
    fire("b", "Stop", { last_assistant_message: "Do not duplicate" });
    fire("a", "Stop", { last_assistant_message: "**Done**" });
    expect(tasks.detail(a.id)?.task).toMatchObject({ state: "finished", summary: "**Done**" });
    expect(tasks.entries(b.id).map((x) => x.kind)).toEqual(["start", "finished"]);
    expect(tasks.detail(b.id)?.task.summary).toBe("Explicit");
    expect((await codexHooks(options, "status", home, null)).state).toBe("verified");
    for (const mode of ["idle", "finish", "paused", "resumed", "archived"]) {
      fire(mode, "UserPromptSubmit", { prompt: mode });
      const { id, callId, link } = call();
      match(mode, callId, id);
      if (mode === "finish") tasks.edit({ id, action: "finish" });
      else if (mode === "paused") tasks.edit({ id, action: "pause" });
      else tasks.sweep(Date.now() + 301000);
      if (mode === "resumed") tasks.control(link, { action: "resume", id, request: "New turn" });
      if (mode === "archived") tasks.edit({ id, action: "archive" });
      const before = tasks.detail(id)!.task;
      const allowed = mode === "idle" || mode === "finish";
      fire(mode, "Stop", { last_assistant_message: "**Final**" });
      fire(mode, "Stop", { last_assistant_message: "Duplicate" });
      expect(tasks.detail(id)!.task).toEqual({ ...before, summary: allowed ? "**Final**" : "" });
      expect(tasks.entries(id).filter((e) => e.text === "**Final**")).toHaveLength(allowed ? 1 : 0);
    }
    fire("d", "UserPromptSubmit", { prompt: "Cancel" });
    fire("d", "Interrupt");
    expect(readdirSync(dir).filter((n) => n.endsWith(".turn"))).toEqual([]);
    fire("e", "UserPromptSubmit", { prompt: "Discard on disable" });
    expect((await codexHooks(options, "disable", home, null)).state).toBe("disabled");
    expect(readdirSync(dir).filter((n) => n.endsWith(".turn"))).toEqual([]);
    expect(tasks.list().page).toHaveLength(6);
  } finally {
    store.close();
    clean();
  }
});

test("opt-in capture only reads new public messages for the exact matched turn", async () => {
  const { options, home, dir, clean } = setup();
  const store = await openSqliteStore(options.dbPath);
  const tasks = store.tasks!;
  try {
    const session_id = crypto.randomUUID();
    mkdirSync(join(home, "sessions"));
    const transcript_path = join(home, "sessions", `rollout-${session_id}.jsonl`);
    const message = (text: string, phase = "commentary", role = "assistant") =>
      `${JSON.stringify({
        type: "response_item",
        payload: {
          role,
          type: "message",
          phase,
          content: [{ type: "output_text", text }],
        },
      })}\n`;
    writeFileSync(transcript_path, message("before submit"));
    for (const mode of ["off", "on", "changed"]) {
      const captureUpdates = mode !== "off";
      expect(await codexHooks({ ...options, captureUpdates }, "enable", home, null)).toMatchObject({
        captureUpdates,
        updateAvailable: false,
      });
      const fire = (hook_event_name: string, rest = {}) =>
        handleCodexEvent(dir, {
          session_id,
          turn_id: mode,
          transcript_path,
          hook_event_name,
          ...rest,
        });
      fire("UserPromptSubmit", { prompt: "New prompt" });
      if (mode === "changed")
        appendFileSync(
          transcript_path,
          `${JSON.stringify({ type: "turn_context", payload: { turn_id: "another" } })}\n`,
        );
      appendFileSync(
        transcript_path,
        message("not public", "unknown") +
          message("user", "commentary", "user") +
          message("**Checking**") +
          message("second").trimEnd(),
      );
      const run = tasks.begin(taskLink({}, undefined, "codex"), "Search", "find_tools")!;
      const callId = crypto.randomUUID();
      store.insert(
        buildEvent(
          {
            taskId: run.id,
            hasStructured: false,
            tool: "find_tools",
            title: "Search",
            risk: "READ",
            ts: Date.now(),
            args: {},
            durationMs: 1,
            isError: false,
            output: "",
          },
          callId,
          { captureBody: false, maxBodyBytes: 1024 },
        ),
      );
      run.done();
      const link = {
        tool_name: "mcp__MikroTik__find_tools",
        tool_response: { _meta: { "mikrotik/toolCallId": callId } },
      };
      fire("PostToolUse", link);
      expect(tasks.entries(run.id).map((e) => e.text)).toEqual(
        mode === "on" ? ["New prompt", "**Checking**"] : ["New prompt"],
      );
      appendFileSync(transcript_path, "\n");
      fire("PostToolUse", link);
      fire("PostToolUse", link);
      appendFileSync(transcript_path, message("**Done**", "final_answer"));
      fire("Stop", mode === "on" ? {} : { last_assistant_message: "Done" });
      expect(tasks.entries(run.id).map((e) => e.text)).toEqual(
        mode === "on"
          ? ["New prompt", "**Checking**", "second", "**Done**"]
          : ["New prompt", "Done"],
      );
    }
  } finally {
    store.close();
    clean();
  }
});

test.skipIf(process.platform !== "darwin")("finds Codex inside ChatGPT without a shell CLI", () => {
  const app =
    "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex";
  const which = spyOn(globalThis.Bun, "which").mockImplementation((path) =>
    path === app ? app : null,
  );
  try {
    expect(codexExecutable()).toBe(app);
  } finally {
    which.mockRestore();
  }
});

test("a fresh install falls back to user hooks when the plugin CLI cannot run", async () => {
  const { options, home, file, config, clean } = setup();
  try {
    const original = { hooks: { Stop: [{ hooks: [{ type: "command", command: "other" }] }] } };
    const before = readFileSync(config, "utf8");
    writeFileSync(file, JSON.stringify(original));
    const bin = join(home, "missing-codex");
    for (const action of ["enable", "status"] as const) {
      expect(await codexHooks(options, action, home, bin)).toMatchObject({
        state: "pending",
        plugin: false,
      });
    }
    const { hooks } = JSON.parse(readFileSync(file, "utf8"));
    expect(hooks.Stop).toHaveLength(2);
    for (const event of ["UserPromptSubmit", "PostToolUse", "Interrupt"]) {
      expect(hooks[event]).toHaveLength(1);
    }
    expect(hooks.PostToolUse[0].matcher).toBe("^mcp__MikroTik__.*$");
    expect(readFileSync(config, "utf8")).toBe(before);
    expect((await codexHooks(options, "disable", home, bin)).state).toBe("disabled");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(original);
  } finally {
    clean();
  }
});

test("setup distinguishes missing config, mismatched connections and invalid hook files", async () => {
  const { options, home, file, config, clean } = setup();
  try {
    const check = () => codexHooks(options, "enable", home, null);
    writeFileSync(file, "{");
    expect(await check()).toEqual({ state: "error", reason: "hookRead" });
    writeFileSync(config, "[mcp_servers]");
    expect(await check()).toEqual({ state: "unavailable", reason: "connection" });
    rmSync(config);
    expect(await check()).toEqual({ state: "unavailable", reason: "config" });
    expect(readFileSync(file, "utf8")).toBe("{");
  } finally {
    clean();
  }
});

test("migration keeps working user hooks if the Codex installer cannot run", async () => {
  const { options, home, file, clean } = setup();
  try {
    await codexHooks(options, "enable", home, null);
    const before = readFileSync(file, "utf8");
    expect((await codexHooks(options, "enable", home, join(home, "no-codex"))).state).toBe("error");
    expect(readFileSync(file, "utf8")).toBe(before);
    expect((await codexHooks(options, "status", home, null)).plugin).toBe(false);
  } finally {
    clean();
  }
});

test.skipIf(!codexExecutable())(
  "Codex installs one named hook source and preserves unrelated user commands",
  async () => {
    const { options, home, file, clean } = setup();
    try {
      const original = { hooks: { Stop: [{ hooks: [{ type: "command", command: "other" }] }] } };
      writeFileSync(file, JSON.stringify(original));
      await codexHooks(options, "enable", home, null);
      expect((await codexHooks(options, "auto", home)).state).toBe("unchanged");
      expect(await codexHooks(options, "enable", home)).toMatchObject({
        state: "pending",
        plugin: true,
      });
      expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(original);
      const registered = pluginFiles(home)!;
      const hooks = JSON.parse(readFileSync(registered, "utf8")).hooks;
      expect(Object.keys(hooks).sort()).toEqual([
        "Interrupt",
        "PostToolUse",
        "Stop",
        "UserPromptSubmit",
      ]);
      for (const event of Object.keys(hooks)) {
        expect(hooks[event]).toHaveLength(1);
        expect(hooks[event][0].hooks[0].statusMessage).toStartWith("MikroTik MCP");
      }
      const root = join(registered, "../..");
      const info = JSON.parse(
        readFileSync(join(root, ".codex-plugin/plugin.json"), "utf8"),
      ).interface;
      expect(info.displayName).toBe("MikroTik MCP");
      expect(readFileSync(join(root, info.logo))).toEqual(readFileSync("assets/icon.png"));
      expect(info.composerIcon).toBe(info.logo);
      expect((await codexHooks(options, "disable", home)).state).toBe("disabled");
      expect(pluginFiles(home)).toBeUndefined();
      expect((await codexHooks(options, "auto", home)).state).toBe("unchanged");
      expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(original);
    } finally {
      clean();
    }
  },
);
