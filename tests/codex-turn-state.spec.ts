import { test, vi, expect } from "vite-plus/test";
import { join } from "node:path";
import { mkdtempSync, writeFileSync, rmSync, readdirSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { handleCodexEvent } from "../src/codex-session-hook";
import { openSqliteStore } from "../src/observability/store";
import { taskLink } from "../src/observability/task-sessions";
import { buildEvent } from "../src/observability/event";
vi.mock("bun:sqlite", () => import("./_stubs/sqlite"));

test("turn capture ignores unrelated events, expires stale files, and never overwrites an explicit task summary", async () => {
  const dir = mkdtempSync(join(tmpdir(), "turn-test-"));
  const dbPath = join(dir, "test.db");
  const db = await openSqliteStore(dbPath);
  const tasks = db.tasks!;
  const fire = (turn_id: string, hook_event_name: string, fields = {}) =>
    handleCodexEvent(dir, { session_id: "chat", turn_id, hook_event_name, ...fields });
  const match = (turn: string, id: string) =>
    fire(turn, "PostToolUse", {
      tool_name: "mcp__test__find_tools",
      tool_response: { content: [{ type: "text", text: `Tool call ID: ${id}` }] },
    });
  try {
    const stale = join(dir, `${"f".repeat(64)}.turn`);
    writeFileSync(stale, "{}");
    utimesSync(stale, 1, 1);
    writeFileSync(
      join(dir, "enabled.json"),
      JSON.stringify({ dbPath, server: "test", captureUpdates: false }),
    );
    fire("", "UserPromptSubmit", { prompt: "ignore" });
    fire("none", "Stop");
    fire("none", "UserPromptSubmit", { prompt: "unrelated" });
    fire("none", "PostToolUse", { tool_name: "other" });
    fire("none", "PreToolUse");
    match("none", "invalid");
    fire("none", "Stop");
    expect(readdirSync(dir).filter((name) => name.endsWith(".turn"))).toEqual([]);
    for (const mode of ["finish", "idle", "resumed", "explicit", "archived", "open", "paused"]) {
      fire(mode, "UserPromptSubmit", { prompt: "new request" });
      fire(mode, "UserPromptSubmit", { prompt: "ignored duplicate" });
      const link = taskLink({}, undefined, "codex");
      const run = tasks.begin(link, "discovery", "find_tools")!;
      const { id } = run;
      const call = crypto.randomUUID();
      db.insert(
        buildEvent(
          {
            taskId: id,
            tool: "find_tools",
            title: "Search",
            risk: "READ",
            ts: Date.now(),
            args: {},
            durationMs: 1,
            isError: false,
            output: "",
            hasStructured: false,
          },
          call,
          { captureBody: false, maxBodyBytes: 1024 },
        ),
      );
      run.done();
      match(mode, call);
      expect(tasks.detail(id)?.task.request).toBe("new request");
      if (mode === "explicit") tasks.control(link, { action: "finish", id, summary: "operator" });
      if (mode === "finish") tasks.edit({ id, action: "finish" });
      if (mode === "paused") tasks.edit({ id, action: "pause" });
      if (["idle", "resumed", "archived"].includes(mode)) tasks.sweep(Date.now() + 301000);
      if (mode === "archived") tasks.edit({ id, action: "archive" });
      if (mode === "resumed") tasks.control(link, { action: "resume", id, request: "next" });
      fire(mode, "Stop", { last_assistant_message: "reply" });
      const saved = tasks.detail(id)!.task;
      expect(saved.summary).toBe(
        mode === "explicit" ? "operator" : ["idle", "finish", "open"].includes(mode) ? "reply" : "",
      );
    }
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
