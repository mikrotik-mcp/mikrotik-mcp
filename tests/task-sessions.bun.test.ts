/// <reference types="bun" />
import { test, expect } from "bun:test";
import { decode } from "@toon-format/toon";
import { openSqliteStore } from "../src/observability/store";
import { idleMs, taskLink } from "../src/observability/task-sessions";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { MikrotikConfigSchema } from "../src/config";
import { getConfig, setConfig } from "../src/core/runtime";
import { configureRecorder, shutdownRecorder } from "../src/observability/recorder";
import { createServer } from "../src/server";
import { buildEvent } from "../src/observability/event";
import { cleanSessionText } from "../src/observability/session-text";

test("session text preserves whitespace around long runs of escaped JSON characters", () => {
  const value = `a "quoted" word ${'\\"'.repeat(10_000)}\\`;
  const input = JSON.stringify([value, "a b"], null, 2);
  expect(cleanSessionText(input)).toBe(input);
  expect(cleanSessionText('{ "name": "hidden", "name": "visible" }')).toBe('{"name":"visible"}');
});

test("session text preserves JSON formatting without restoring masked or shadowed keys", async () => {
  const store = await openSqliteStore(":memory:");
  try {
    const link = taskLink({}, "owner", "agent");
    const request = '  {\n  "test": "a b"\n}\n';
    const { current } = store.tasks!.control(link, { action: "start", request });
    expect(current?.request).toBe(request);
    const id = current!.id;
    const message = '{ "password": "hidden123", "password": null, "token": "hidden456" }';
    store.tasks!.control(link, { action: "progress", id, message });
    expect(store.tasks!.entries(id).at(-1)?.text).not.toContain("hidden");
  } finally {
    store.close();
  }
});

test("only the original live connection can attach a prompt to an automatic session", async () => {
  const store = await openSqliteStore(":memory:");
  try {
    const tasks = store.tasks!;
    const link = taskLink({}, "owner", "agent");
    const run = tasks.begin(link, "Tool discovery", "find_tools")!;
    run.done();
    const { id } = run;
    const request = "  بررسی ساعت\n\npassword=hidden123  ";
    const input = { action: "start", request, id } as const;
    expect(() => tasks.control(taskLink({}, "owner", "agent"), input)).toThrow();
    expect(() => tasks.control(taskLink({}, "other", "agent"), input)).toThrow();
    expect(() => tasks.control(link, { ...input, fresh: true })).toThrow();
    expect(tasks.detail(id)?.task.request).toBe("");
    expect(tasks.control(link, input).current?.id).toBe(id);
    expect(tasks.control(link, input).current?.request).not.toContain("hidden123");
    expect(tasks.entries(id)).toHaveLength(1);
    expect(() => tasks.control(link, { ...input, request: "Changed prompt" })).toThrow();
    tasks.control(link, { action: "finish", id, summary: "Done" });
    expect(() => tasks.control(link, input)).toThrow();
    expect(tasks.list().page).toHaveLength(1);
  } finally {
    store.close();
  }
});

test("questions survive idle resume and accept only one answer from the correct session", async () => {
  const store = await openSqliteStore(":memory:");
  try {
    const tasks = store.tasks!;
    const link = taskLink({}, "owner", "agent");
    const id = tasks.control(link, { action: "start", request: "Check WAN" }).current!.id;
    const message = "  کدام **مسیر**؟\n";
    const ask = { action: "question", id, message } as const;
    expect(() => tasks.control(link, { ...ask, options: [" "] })).toThrow();
    const questionId = tasks.control(link, {
      ...ask,
      options: ["WAN", "password=secret123"],
    }).questionId!;
    const other = tasks.control(link, { ...ask, message: "When?" }).questionId!;
    const answer = { action: "answer", id, message: "  ساعت ۴\n", questionId: other } as const;
    expect(tasks.list("", false, 0, "24h").live).toMatchObject([{ id, pendingCount: 2 }]);
    expect(() => tasks.control(taskLink({}, "owner", "agent"), answer)).toThrow();
    expect(() => tasks.control(link, { ...answer, questionId: undefined })).toThrow();
    tasks.control(link, answer);
    expect(() => tasks.control(link, answer)).toThrow();
    expect(tasks.entries(id).at(-1)).toMatchObject({
      text: answer.message,
      questionId: other,
      kind: "answer",
    });
    expect(JSON.stringify(tasks.entries(id))).not.toContain("secret123");
    for (let n = 0; n < 9; n++) tasks.control(link, { action: "progress", id, message: "Step" });
    tasks.sweep(Date.now() + idleMs + 1);
    expect(() => tasks.control(link, { ...answer, questionId })).toThrow();
    const next = taskLink({}, "owner", "agent");
    const resumed = tasks.control(next, { action: "resume", id });
    expect(resumed.pendingQuestions).toMatchObject([{ questionId, text: message }]);
    expect(resumed.history?.some((note) => note.kind === "question")).toBe(false);
    const second = tasks.control(next, { action: "start", request: "DNS", fresh: true }).current!
      .id;
    expect(() => tasks.control(next, { ...answer, id: second, questionId })).toThrow();
    tasks.control(next, { action: "resume", id });
    tasks.control(next, { ...answer, questionId, message: "WAN" });
    expect(tasks.control(next, { action: "status" }).pendingQuestions).toEqual([]);
    expect(tasks.list("مسیر", false, 0, "24h").live).toMatchObject([{ id, pendingCount: 0 }]);
  } finally {
    store.close();
  }
});

test("history splits the session duration at a pause and resume", async () => {
  const store = await openSqliteStore(":memory:");
  try {
    const tasks = store.tasks!;
    const link = taskLink({}, "owner", "agent");
    const id = tasks.control(link, { action: "start", request: "Inspect uptime" }).current!.id;
    tasks.control(link, { action: "pause", id });
    tasks.control(link, { action: "resume", id });
    tasks.control(link, { action: "finish", id });
    const [start, pause, resume, finish] = tasks.entries(id).map((entry) => entry.ts);
    expect(tasks.list("", false, 0, "24h").page[0]).toMatchObject({
      periods: [
        { start, end: pause },
        { start: resume, end: finish },
      ],
      clock: { elapsed: pause! - start! + (finish! - resume!), ended: finish },
    });
  } finally {
    store.close();
  }
});

test("tasks survive inactivity, respect ownership and keep concurrent events attached", async () => {
  const store = await openSqliteStore(":memory:");
  try {
    const tasks = store.tasks!;
    const a = taskLink({}, "a", "agent"),
      b = taskLink({}, "b", "agent"),
      next = taskLink({}, "a", "agent");
    const request = "عیب یابی وای فای خانه";
    const start = tasks.control(a, { action: "start", request });
    const id = start.current!.id;
    expect(tasks.control(b, { action: "prepare", request }).matches).toHaveLength(0);
    expect(() => tasks.control(b, { action: "resume", id })).toThrow();
    expect(() => tasks.control(next, { action: "resume", id })).toThrow();
    expect(() => tasks.control(b, { action: "progress", id, message: "Other owner" })).toThrow();
    expect(() => tasks.control(next, { action: "progress", id, message: "Other link" })).toThrow();
    expect(() => tasks.control(a, { action: "progress", id, message: "  " })).toThrow();
    expect(tasks.entries(id)).toHaveLength(1);
    const call = tasks.begin(a)!;
    const parallel = tasks.begin(a, undefined, "get_logs")!;
    expect(tasks.list("", false, 0, "24h").live).toMatchObject([
      { id, running: 2, executing: ["get_logs"] },
    ]);
    parallel.done();
    parallel.done();
    expect(tasks.list("", false, 100, "24h").live).toMatchObject([{ id, running: 1, recent: [] }]);
    tasks.sweep(Date.now() + idleMs + 1);
    expect(tasks.detail(id)?.task.state).toBe("open");
    call.done();
    tasks.sweep(Date.now() + idleMs + 1);
    expect(tasks.detail(id)?.task.state).toBe("idle");
    const timedOut = tasks.list("", false, 0, "24h");
    expect(timedOut.live).toEqual([]);
    expect(timedOut.page[0]).toMatchObject({
      clock: { since: null, ended: tasks.entries(id).at(-1)?.ts },
    });
    expect(tasks.control(next, { action: "start", request }).matches?.[0]?.id).toBe(id);
    expect(tasks.control(next, { action: "resume", id, request: "ادامه" }).current?.id).toBe(id);
    const second = tasks.control(next, { action: "start", request: "DNS", fresh: true }).current!;
    expect(tasks.detail(id)?.task.state).toBe("paused");
    store.insert(
      buildEvent(
        {
          taskId: call.id,
          hasStructured: false,
          tool: "get_system_clock",
          device: "home",
          title: "Clock",
          risk: "READ",
          ts: Date.now(),
          args: {},
          durationMs: 23,
          isError: false,
          output: "",
          commandCount: 1,
        },
        crypto.randomUUID(),
        { captureBody: true, maxBodyBytes: 512 },
      ),
    );
    expect(store.query({ taskId: id })[0]?.taskId).toBe(id);
    expect(store.query({ taskId: second.id })).toHaveLength(0);
    expect(tasks.list("home").stats).toMatchObject({ total: 1, commands: 1, calls: 1 });
    expect(tasks.list("home", false, 100, "24h").activity).toMatchObject({
      count: 24,
      width: 3600000,
      buckets: [{ slot: 23, calls: 1, commands: 1, errors: 0, duration: 23 }],
      tools: [{ tool: "get_system_clock", calls: 1 }],
    });
    expect(tasks.list(second.id, false, 0, "7d").activity).toMatchObject({
      width: 21600000,
      buckets: [],
      tools: [],
    });
    expect(tasks.list("", true, 0, "28d").activity?.buckets).toEqual([]);
    expect(tasks.list("ادامه").page).toHaveLength(1);
    expect(tasks.list("%").page).toHaveLength(0);
    tasks.control(next, { action: "finish", id: second.id, summary: "password=private" });
    expect(tasks.detail(second.id)?.task.summary).not.toContain("private");
    tasks.edit({ action: "archive", id: second.id });
    expect(tasks.list("", true).page).toHaveLength(1);
    tasks.edit({ action: "restore", id: second.id });
    tasks.edit({ action: "reopen", id: second.id });
    expect(tasks.detail(second.id)?.task.state).toBe("ready");
    expect(tasks.list(second.id).page).toHaveLength(1);
    const auto = tasks.begin(next, "Clock · lab")!;
    expect(tasks.detail(auto.id)?.task.request).toBe("");
    auto.done();
  } finally {
    store.close();
  }
});

test("MCP lifecycle links a real connector attempt and keeps the task text out of event bodies", async () => {
  const original = getConfig();
  const store = await openSqliteStore(":memory:");
  setConfig(
    MikrotikConfigSchema.parse({
      devices: { lab: { host: "127.0.0.1", port: 1 } },
      defaultDevice: "lab",
      disableUpdateCheck: true,
      memory: { enabled: false },
      dashboard: { enabled: true },
      mcp: { semanticSearch: false, toolSurface: "core" },
    }),
  );
  configureRecorder({ store, maxEvents: 100, capture: { captureBody: true, maxBodyBytes: 4096 } });
  const { server } = createServer();
  const client = new Client({ name: "session-test", version: "1" });
  try {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    await client.connect(ct);
    expect((await client.listTools()).tools.some((t) => t.name === "task_session")).toBe(true);
    const discovery = await client.callTool({
      name: "find_tools",
      arguments: { query: "get_system_clock", limit: 1 },
    });
    const auto = store.tasks!.list().page[0]!;
    expect(JSON.stringify(discovery.content)).toContain(`Automatic session ${auto.id}`);
    expect(JSON.stringify(store.query({ taskId: auto.id }))).not.toContain("Automatic session");
    const again = await client.callTool({
      name: "find_tools",
      arguments: { query: "get_system_clock", limit: 1 },
    });
    expect(JSON.stringify(again.content)).not.toContain("Automatic session");
    const request = "  Test the gateway clock\n\nساعت **روتر**  ";
    const start = await client.callTool({
      name: "invoke_tool",
      arguments: { name: "task_session", arguments: { action: "start", request, id: auto.id } },
    });
    expect(start.isError).not.toBe(true);
    const id = store.tasks!.list().page[0] as { id: string };
    const clock = await client.callTool({ name: "get_system_clock", arguments: {} });
    expect(clock.isError).toBe(true);
    const rows = store.query({ taskId: id.id });
    expect(id.id).toBe(auto.id);
    expect(rows).toHaveLength(3);
    expect(rows.find((e) => e.tool === "get_system_clock")?.commands?.[0]?.text).toBe(
      "/system clock print",
    );
    expect(rows.find((e) => e.tool === "get_system_clock")?.commandCount).toBe(1);
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await client.callTool({ name, arguments: args });
      expect(response.isError).not.toBe(true);
      return (response.content as { text: string }[])[0]!.text;
    };
    const rejected = await client.callTool({
      name: "invoke_tool",
      arguments: { name: "task_session", arguments: { action: "unknown", request } },
    });
    expect(rejected.isError).toBe(true);
    expect(JSON.stringify(store.query({ tool: "invoke_tool" }))).not.toContain(
      "Test the gateway clock",
    );
    expect(store.tasks!.detail(id.id)?.task.request).toBe(request);
    const message = "  بررسی **ساعت**\n\n`get_system_clock`  ";
    await call("task_session", { action: "progress", id: id.id, message });
    expect(store.tasks!.entries(id.id).at(-1)).toMatchObject({ kind: "progress", text: message });
    await call("task_session", { action: "progress", id: id.id, message: "password=hidden123" });
    expect(store.tasks!.entries(id.id).at(-1)?.text).not.toContain("hidden123");
    const { questionId } = decode(
      await call("task_session", {
        action: "question",
        id: id.id,
        message: "Which **clock**?",
        options: ["Local", "Router"],
      }),
    ) as { questionId: string };
    expect(typeof questionId).toBe("string");
    await call("task_session", { action: "answer", id: id.id, questionId, message: "Router" });
    expect(store.tasks!.entries(id.id).slice(-2)).toMatchObject([
      { kind: "question", questionId, options: ["Local", "Router"] },
      { kind: "answer", questionId, text: "Router" },
    ]);
    const query = { query: "get_system_clock", limit: 1 };
    await call("find_tools", query);
    expect(await call("find_tools", query)).toContain("Reused");
    const status = decode(await call("task_session", { action: "status" }));
    expect(status).toMatchObject({
      toolMemory: {
        found: ["get_system_clock"],
        ready: ["get_system_clock"],
        described: [],
      },
    });
    await call("describe_tool", { name: "get_system_clock" });
    expect(await call("describe_tool", { name: "get_system_clock" })).toContain(
      "Already described",
    );
    await call("describe_tool", { name: "nonexistent_tool_for_session_test" });
    await call("task_session", { action: "pause", id: id.id });
    const other = decode(
      await call("task_session", { action: "start", request: "A different topic", fresh: true }),
    ) as { current: { id: string } };
    expect(decode(await call("task_session", { action: "status" }))).toHaveProperty(
      "toolMemory.found",
      [],
    );
    expect(await call("find_tools", query)).not.toContain("Reused");
    await call("task_session", { action: "finish", id: other.current.id });
    const resumed = decode(await call("task_session", { action: "resume", id: id.id }));
    expect(resumed).toHaveProperty("toolMemory.described", ["get_system_clock"]);
    expect(resumed).toHaveProperty("toolMemory.parameters.get_system_clock");
    expect(store.tasks!.learned(id.id)).toHaveLength(1);
    expect(JSON.stringify(store.query({ tool: "task_session" }))).not.toContain(request);
    const summary = `  ## نتیجه\n\n${"**Offline**\n\n".repeat(200)}`;
    await call("task_session", { action: "finish", id: id.id, summary });
    expect(store.tasks!.detail(id.id)?.task).toMatchObject({ state: "finished", summary });
    expect(store.tasks!.entries(id.id).at(-1)).toMatchObject({ kind: "finished", text: summary });
  } finally {
    await client.close();
    await server.close();
    shutdownRecorder();
    setConfig(original);
  }
});
