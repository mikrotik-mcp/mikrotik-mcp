import { afterEach, beforeEach, expect, test } from "bun:test";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { MikrotikConfigSchema } from "../../src/config";
import { getConfig, setConfig } from "../../src/core/runtime";
import { memoryTools } from "../../src/tools/memory";
import { toolGatewayTools } from "../../src/tools/tool-gateway";
import { configureRecorder, shutdownRecorder } from "../../src/observability/recorder";
import { openSqliteStore, exportRecordedTasks } from "../../src/observability/store";
import type { EventStore } from "../../src/observability/store";
import { auditOutput, buildEvent } from "../../src/observability/event";
import type { ToolEvent } from "../../src/observability/event";
import { closeMemoryStore, getMemoryStore } from "../../src/memory/accessor";
import { RememberSchema } from "../../src/memory/knowledge";
import { taskLink } from "../../src/observability/task-sessions";

const original = getConfig();
const capture = { captureBody: true, maxBodyBytes: 4096 };
const assessment = {
  call_id: "write",
  state: "verified",
  check_id: "after",
  check: { field: "mtu", expected: 1380 },
};
const target = { entityName: "edge", task_id: "task" };
let store: EventStore;
function add(id: string, ts: number, patch: Partial<ToolEvent> = {}) {
  const row = buildEvent(
    {
      ts,
      tool: "get_wireguard",
      title: "WireGuard",
      device: "edge",
      taskId: "task",
      risk: "READ",
      args: { interface: "private-alias", password: "secret-value" },
      output: '{"mtu":1380}',
      durationMs: 1,
      isError: false,
      hasStructured: true,
    },
    id,
    capture,
  );
  store.insert({ ...row, ...patch });
}
async function call(name: string, input: Record<string, unknown>, owner?: string) {
  const t = [...memoryTools, ...toolGatewayTools].find((tool) => tool.name === name)!;
  const result = await t.handler(
    z.object(t.inputSchema!).parse(input) as never,
    { taskOwner: owner } as never,
  );
  return JSON.parse(typeof result === "string" ? result : (result as { text: string }).text);
}
beforeEach(async () => {
  setConfig(
    MikrotikConfigSchema.parse({
      memory: { enabled: true, dbPath: ":memory:", engine: { mode: "lexical" } },
    }),
  );
  store = await openSqliteStore(":memory:");
  configureRecorder({ store, capture, maxEvents: 100 });
  (await getMemoryStore()).createEntities(
    ["edge", "other", "branch"].map((name) => ({ name, entityType: "device" })),
  );
  add("before", 10, { output: '{"mtu":1420}' });
  add("write", 20, { risk: "WRITE", tool: "set_wireguard_mtu" });
  add("after", 30);
});
afterEach(() => {
  shutdownRecorder();
  closeMemoryStore();
  setConfig(original);
});

test("task-scoped context stays on the device, handles ties and enforces access on every neighbor", async () => {
  add("foreign", 21, { device: "other" });
  add("another", 22, { taskId: "other" });
  add("aaa", 20);
  const list = await call("list_tool_calls", {
    task_id: "task",
    q: "set_wireguard",
    context_before: 2,
    context_after: 1,
  });
  expect(list.calls[0].context.before.map((e: ToolEvent) => e.id)).toEqual(["before", "aaa"]);
  expect(list.calls[0].context.after.map((e: ToolEvent) => e.id)).toEqual(["after"]);
  expect(JSON.stringify(list)).not.toContain("secret-value");
  setConfig({
    ...getConfig(),
    access: {
      enabled: true,
      devices: ["edge"],
      denyTools: ["get_wireguard"],
      tools: [],
      denyDevices: [],
    },
  });
  expect(
    (await call("get_tool_call", { call_id: "write", context_before: 2 })).context.before,
  ).toEqual([]);
  await expect(call("memory_get_evidence", { call_id: "before" })).rejects.toThrow();
  expect(
    (await call("memory_recall_operations", { entityName: "edge", query: "wireguard" })).hits,
  ).toHaveLength(1);
});

test("local lexical index pages, supports Persian, refreshes on replacement and prunes references", async () => {
  add("fa", 40, { output: "مشکل ارتباط تونل" });
  const input = { entityName: "edge", query: "تونل", window: 2 };
  const result = await call("memory_recall_operations", input);
  expect(result.hits[0].id).toBe("fa");
  expect(result.hits[0].excerpt).toContain("مشکل ارتباط تونل");
  expect(result.hits[0].excerpt).not.toContain("password");
  expect(JSON.stringify(result)).not.toContain("secret-value");
  expect(result.nextOffset).toBe(2);
  expect((await call("memory_recall_operations", { ...input, offset: 2 })).hits).toHaveLength(0);
  add("fa", 40, { output: "different" });
  expect((await call("memory_recall_operations", input)).hits).toHaveLength(0);
  expect(
    (await call("memory_recall", { entityName: "edge", query: "mtu", includeOperations: true }))
      .operations.hits,
  ).toHaveLength(3);
  expect(
    (await call("memory_prepare", { entityName: "edge", query: "mtu", includeOperations: true }))
      .incidents.cases,
  ).toHaveLength(1);
  await call("memory_record_outcome", { ...assessment, before_id: "before" });
  store.prune(3);
  expect((await call("memory_get_evidence", { call_id: "write" })).history).toHaveLength(0);
  store.clear();
  expect((await call("memory_recall_operations", input)).hits).toHaveLength(0);
});

test("an OK write needs an independent later measurement, evidence binds to the exact fact revision", async () => {
  const mem = await getMemoryStore();
  const fact = mem.remember(
    RememberSchema.parse({ entityName: "edge", content: "Tunnel MTU: 1380" }),
  );
  const link = { fact_id: fact.id, revision: fact.revision };
  add("snap", 15, { tool: "capture_config_snapshot" });
  await expect(
    call("memory_record_outcome", { call_id: "write", state: "verified" }),
  ).rejects.toThrow();
  for (const [id, patch] of Object.entries({
    failed: { isError: true },
    cut: { truncated: true },
    other: { device: "other" },
    different: { taskId: "second" },
    masked: { bodyCaptured: false },
    write2: { risk: "WRITE" },
    missing: { output: "{}" },
    mismatch: { output: '{"mtu":1420}' },
  })) {
    add(id, 45, patch as Partial<ToolEvent>);
    await expect(call("memory_record_outcome", { ...assessment, check_id: id })).rejects.toThrow();
  }
  await expect(
    call("memory_record_outcome", { ...assessment, check_id: "before" }),
  ).rejects.toThrow();
  await expect(
    call("memory_record_outcome", { ...assessment, ...link, revision: 99 }),
  ).rejects.toThrow();
  const saved = await call("memory_record_outcome", {
    ...assessment,
    ...link,
    before_id: "before",
    snapshot_id: "snap",
  });
  expect(saved.version).toBe(1);
  await expect(call("memory_record_outcome", assessment)).rejects.toThrow("Stale");
  const evidence = await call("memory_get_evidence", { call_id: "write" });
  expect(evidence.related).toHaveLength(3);
  const review = () => call("memory_review", { entityName: "edge", includeEvidence: true });
  expect((await review()).items[0].needsEvidence).toBe(false);
  await call("memory_record_outcome", {
    ...assessment,
    check_id: "mismatch",
    state: "failed",
    expectedVersion: 1,
  });
  expect((await review()).items[0].needsEvidence).toBe(true);
  mem.revise({ id: fact.id, expectedRevision: fact.revision, content: "MTU changed again" });
  expect((await review()).items[0].evidence).toHaveLength(0);
  expect(
    (await call("memory_history", { id: fact.id, includeEvidence: true }))[0].evidence[0].current,
  ).toBe(false);
  store.delete(["mismatch"]);
  expect((await call("memory_get_evidence", { call_id: "write" })).history).toHaveLength(0);
});

test("sharing is explicit, membership-bound and projects no private values", async () => {
  const mem = await getMemoryStore();
  const group = mem.setScope({
    entityName: "branch",
    scope: "group",
    members: ["edge", "other"],
    expectedRevision: 0,
    confirmSharing: true,
  });
  const request = { entityName: "other", query: "wireguard", group: "branch" };
  const share = { ...assessment, share: "group", group: "branch" };
  await expect(call("memory_record_outcome", share)).rejects.toThrow();
  await call("memory_record_outcome", { ...share, confirmSharing: true });
  const find = (args = request) => call("memory_find_similar_incidents", args);
  const result = await find();
  expect(result.measured).toEqual([{ tool: "set_wireguard_mtu", verified: 1, failed: 0 }]);
  expect(JSON.stringify(result.examples)).not.toMatch(/edge|private-alias|1380/);
  expect((await find({ ...request, query: "private-alias" })).examples).toHaveLength(0);
  mem.setScope({
    entityName: "branch",
    scope: "group",
    members: ["other"],
    expectedRevision: group.revision,
    confirmSharing: true,
  });
  expect((await find()).examples).toHaveLength(0);
  await call("memory_record_outcome", {
    ...assessment,
    share: "shared",
    confirmSharing: true,
    expectedVersion: 1,
  });
  expect((await find()).examples).toHaveLength(0);
  expect(
    (await call("memory_find_similar_incidents", { ...request, includeShared: true })).examples,
  ).toHaveLength(1);
  setConfig({
    ...getConfig(),
    access: { enabled: true, devices: ["other"], denyTools: [], tools: [], denyDevices: [] },
  });
  expect(
    (await call("memory_find_similar_incidents", { ...request, includeShared: true })).examples,
  ).toHaveLength(0);
});

test("sketch is chronological, bounded, and owner framing never crosses principals", async () => {
  const link = taskLink({}, "alice", "test");
  const task = store.tasks!.control(link, { action: "start", request: "Inspect a tunnel" });
  const taskId = task.current!.id;
  for (let i = 0; i < 20; i++)
    add(`evt${i}`, i, { taskId, isError: i === 4, output: "x".repeat(900) });
  const params = { entityName: "edge", task_id: taskId, max_chars: 1400 };
  const first = await call("memory_session_sketch", params, link.owner);
  expect(first.request).toBe("Inspect a tunnel");
  expect(first.entries[0]).toContain("evt0 ");
  expect(first.entries.at(-1)).toContain("evt19 ");
  expect(first.entries.join("")).toContain("evt4 ");
  expect(first.entries.join("").length + first.request.length).toBeLessThanOrEqual(1400);
  expect(first.omitted).toBeGreaterThan(0);
  expect((await call("memory_session_sketch", params, "bob")).request).toBe("");
  expect(
    (await call("memory_session_brief", { entityName: "edge", task_id: taskId })).sketch.selected,
  ).toBeGreaterThan(0);
});

test("ATIF uses sequential matching IDs, suppresses identifiers and bodies, and never audits its own evidence", async () => {
  add("extra", 40, { output: "10.1.1.1 token=secret", reason: "private note" });
  const out = await call("memory_export_trajectory", target);
  expect(out.schema_version).toBe("ATIF-v1.7");
  expect(out.steps).toHaveLength(4);
  expect(JSON.stringify(out)).not.toMatch(/edge|private|secret|10\.1\.1\.1|1380|extra/);
  for (const [index, step] of out.steps.entries()) {
    expect(step.step_id).toBe(index + 1);
    expect(step.tool_calls[0].tool_call_id).toBe(step.observation.results[0].source_call_id);
  }
  expect(auditOutput("memory_export_trajectory", target, JSON.stringify(out), false)).not.toContain(
    "ATIF",
  );
  add("bad", 50, { tool: "bad token" });
  await expect(call("memory_export_trajectory", target)).rejects.toThrow("Unsafe");
  shutdownRecorder();
  await expect(call("memory_session_sketch", target)).rejects.toThrow("dashboard");
});

test("read-only export handles old databases, filters by date, and preserves only safe outcome metadata", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ops-export-"));
  const path = join(dir, "events.db");
  const disk = await openSqliteStore(path);
  try {
    for (const id of ["write", "after"]) disk.insert(store.get(id)!);
    const archive = async (since = 0) => {
      const results = [];
      for await (const row of exportRecordedTasks(path, "edge", "task", since)) results.push(row);
      return results;
    };
    expect((await archive(30))[0].steps).toHaveLength(1);
    const memory = await getMemoryStore();
    disk.operations!.record(
      { ...assessment, state: "verified", share: "device", expectedVersion: 0 },
      memory,
    );
    expect((await archive())[0].steps[0].observation.results[0].content).toContain('"verified"');
    disk.insert(store.get("after")!);
    expect((await archive())[0].steps[0].observation.results[0].content).toContain('"unverified"');
    disk.clear();
    expect(await archive()).toHaveLength(0);
  } finally {
    disk.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("plain text checks require a complete line and disabled profiles never send event text to cloud providers", async () => {
  add("read", 50, { output: "mtu=1380\nup" });
  const read = { ...assessment, check_id: "read", check: { field: "$line", expected: "mtu=1380" } };
  await expect(
    call("memory_record_outcome", { ...read, check: { field: "$line", expected: "1380" } }),
  ).rejects.toThrow("disagrees");
  await call("memory_record_outcome", read);
  setConfig(
    MikrotikConfigSchema.parse({
      memory: {
        enabled: true,
        dbPath: ":memory:",
        engine: { mode: "hybrid", profile: "openai", allowCloudMemory: true },
      },
    }),
  );
  const hits = await call("memory_recall_operations", { entityName: "edge", query: "mtu" });
  expect(hits.coverage.vectors).toBe(0);
  expect(hits.coverage.fallback).toContain("local");
  expect(JSON.stringify(hits)).not.toContain("secret-value");
  expect(
    auditOutput(
      "invoke_tool",
      { name: "memory_recall", arguments: { includeOperations: true } },
      "private body",
      false,
    ),
  ).not.toContain("private body");
});

test("invisible or missing verification cannot be recovered via other memory tools", async () => {
  add("restricted", 40, { tool: "inspect_config" });
  await call("memory_record_outcome", { ...assessment, check_id: "restricted" });
  setConfig({
    ...getConfig(),
    access: {
      enabled: true,
      devices: ["edge"],
      denyTools: ["inspect_config"],
      tools: [],
      denyDevices: [],
    },
  });
  expect((await call("memory_get_evidence", { call_id: "write" })).history).toHaveLength(0);
  expect(
    JSON.stringify(await call("memory_find_similar_incidents", { ...target, query: "mtu" })),
  ).not.toContain('"verified"');
  setConfig({
    ...getConfig(),
    access: {
      enabled: true,
      devices: ["edge"],
      denyTools: ["get_tool_call"],
      tools: [],
      denyDevices: [],
    },
  });
  await expect(call("memory_session_sketch", target)).rejects.toThrow("denied");
  await expect(call("memory_export_trajectory", target)).rejects.toThrow("denied");
});

test("MCP transport preserves structured evidence, historical failures and ATIF without recursively recording results", async () => {
  const client = new Client({ name: "ops-check", version: "1" });
  const server = new McpServer({ name: "ops-test", version: "1" });
  const [left, right] = InMemoryTransport.createLinkedPair();
  for (const t of memoryTools.filter((tool) =>
    ["memory_session_sketch", "memory_export_trajectory", "memory_recall_operations"].includes(
      tool.name,
    ),
  ))
    t.register(server, { appViews: false });
  add("previous", 55, { isError: true, error: "syntax error (line 1 column 8)" });
  try {
    await server.connect(right);
    await client.connect(left);
    const sketch = await client.callTool({ name: "memory_session_sketch", arguments: target });
    expect(sketch.isError).toBeFalsy();
    expect(JSON.stringify(sketch.structuredContent)).toContain("syntax error");
    const result = await client.callTool({ name: "memory_export_trajectory", arguments: target });
    expect(result.structuredContent).toMatchObject({ schema_version: "ATIF-v1.7" });
    expect(store.query({ tool: "memory_export_trajectory" })[0].output).not.toContain("ATIF");
    const recall = await client.callTool({
      name: "memory_recall_operations",
      arguments: { ...target, query: "WireGuard" },
    });
    expect(recall.isError).toBeFalsy();
    expect(JSON.stringify(recall.structuredContent)).toContain("set_wireguard_mtu");
  } finally {
    await client.close();
    await server.close();
  }
});
