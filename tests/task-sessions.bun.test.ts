/// <reference types="bun" />
import { test, expect } from "bun:test";
import { openSqliteStore } from "../src/observability/store";
import { idleMs, taskLink } from "../src/observability/task-sessions";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { MikrotikConfigSchema } from "../src/config";
import { getConfig, setConfig } from "../src/core/runtime";
import { configureRecorder, shutdownRecorder } from "../src/observability/recorder";
import { createServer } from "../src/server";
import { buildEvent } from "../src/observability/event";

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
    const request = "Test the gateway clock";
    const start = await client.callTool({
      name: "task_session",
      arguments: { action: "start", request },
    });
    expect(start.isError).not.toBe(true);
    const id = store.tasks!.list().page[0] as { id: string };
    const clock = await client.callTool({ name: "get_system_clock", arguments: {} });
    expect(clock.isError).toBe(true);
    const rows = store.query({ taskId: id.id });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.commands?.[0]?.text).toBe("/system clock print");
    expect(rows[0]?.commandCount).toBe(1);
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await client.callTool({ name, arguments: args });
      expect(response.isError).not.toBe(true);
      return (response.content as { text: string }[])[0]!.text;
    };
    const query = { query: "get_system_clock", limit: 1 };
    await call("find_tools", query);
    expect(await call("find_tools", query)).toContain("Reused");
    const status = JSON.parse(await call("task_session", { action: "status" }));
    expect(status.toolMemory).toMatchObject({
      found: ["get_system_clock"],
      ready: ["get_system_clock"],
      described: [],
    });
    await call("describe_tool", { name: "get_system_clock" });
    expect(await call("describe_tool", { name: "get_system_clock" })).toContain(
      "Already described",
    );
    await call("describe_tool", { name: "nonexistent_tool_for_session_test" });
    await call("task_session", { action: "pause", id: id.id });
    const other = JSON.parse(
      await call("task_session", { action: "start", request: "A different topic", fresh: true }),
    ).current;
    expect(JSON.parse(await call("task_session", { action: "status" })).toolMemory.found).toEqual(
      [],
    );
    expect(await call("find_tools", query)).not.toContain("Reused");
    await call("task_session", { action: "finish", id: other.id });
    const resumed = JSON.parse(await call("task_session", { action: "resume", id: id.id }));
    expect(resumed.toolMemory.described).toEqual(["get_system_clock"]);
    expect(resumed.toolMemory.parameters.get_system_clock).toBeDefined();
    expect(store.tasks!.learned(id.id)).toHaveLength(1);
    expect(JSON.stringify(store.query({ tool: "task_session" }))).not.toContain(request);
    await client.callTool({
      name: "task_session",
      arguments: { action: "finish", id: id.id, summary: "Offline test" },
    });
    expect(store.tasks!.detail(id.id)?.task.state).toBe("finished");
  } finally {
    await client.close();
    await server.close();
    shutdownRecorder();
    setConfig(original);
  }
});
