import { test, vi, expect } from "vite-plus/test";
import { openSqliteStore } from "../../src/observability/store";
import { taskLink } from "../../src/observability/task-sessions";
vi.mock("bun:sqlite", () => import("../_stubs/sqlite"));
test("task transitions require ownership and a paused task before archive", async () => {
  const store = await openSqliteStore(":memory:");
  try {
    const tasks = store.tasks!,
      link = taskLink({}, "owner", "agent");
    expect(tasks.control(link, { action: "status" }).pendingQuestions).toEqual([]);
    expect(tasks.detail("unknown")).toBeNull();
    expect(() => tasks.edit({ id: "unknown", action: "finish" })).toThrow();
    for (const change of [
      { action: "resume" },
      { action: "start", request: " " },
      { action: "start", options: ["a"] },
      { action: "start", questionId: "a" },
      { action: "finish", summary: " " },
      { action: "finish" },
    ] as const)
      expect(() => tasks.control(link, change as never)).toThrow();
    const id = tasks.control(link, { action: "start", request: "Check DNS" }).current!.id;
    expect(() => tasks.edit({ id, action: "archive" })).toThrow();
    expect(() => tasks.edit({ id, action: "rename" })).toThrow();
    tasks.edit({ id, action: "rename", title: "DNS" });
    tasks.edit({ id, action: "pause" });
    expect(tasks.detail(id)?.task).toMatchObject({ title: "DNS", state: "paused" });
    tasks.edit({ id, action: "finish" });
    expect(tasks.detail(id)?.task).toMatchObject({ state: "finished" });
  } finally {
    store.close();
  }
});
test("tool discovery restores only visible schemas and bounds hints", async () => {
  const store = await openSqliteStore(":memory:");
  try {
    const tasks = store.tasks!,
      link = taskLink({}, "owner", "agent");
    const id = tasks.control(link, { action: "start", request: "Lookup" }).current!.id;
    const discovery = tasks.discovery({}, id);
    discovery.record(["hidden", "findOnly"], "find");
    discovery.record(["unknown", "large", "visible", "empty"], "describe");
    const result = tasks.toolMemory(id, {
      shape: (key: string) => (key === "hidden" ? undefined : {}),
      schema: (key: string) =>
        key === "unknown"
          ? undefined
          : key === "empty"
            ? {}
            : key === "large"
              ? { properties: { ["x".repeat(12001)]: {} } }
              : { required: ["name"], properties: { name: { type: "string" }, count: {} } },
    } as never);
    expect(result.found).toEqual(["findOnly"]);
    expect(result.parameters).toEqual({ visible: ["name:string", "count?:value"], empty: [] });
  } finally {
    store.close();
  }
});
