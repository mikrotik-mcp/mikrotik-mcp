import { test, expect } from "vite-plus/test";
import { adherence, memoryErrors, performanceReport } from "../../src/observability/memory-metrics";
test("metrics separate incomplete phases and limit recent turns without truncating error totals", () => {
  const now = Date.now(),
    phases = [
      { start: null, end: null },
      { start: 1, end: null },
      { start: 1, end: 3 },
    ];
  const rows = Array.from({ length: 105 }, (_, i) => ({
    ts: now - i * 31000,
    tool: "memory_prepare",
    risk: "READ",
    durationMs: 5,
    phases: phases[i % 3],
    isError: true,
  }));
  const store = {
    timings: () => [
      ...rows,
      { ...rows[0], tool: "other" },
      { ...rows[0], tool: "memory_mark_lesson_followed", risk: "WRITE", isError: false },
    ],
  } as never;
  const memory = { lessons: () => ({}), turnContext: () => ({}) } as never;
  const report = performanceReport(store, memory, 1);
  expect(report.turns).toHaveLength(30);
  expect(report.recent.slice(0, 3).map((row) => row.stages?.stopped)).toEqual([
    "checks",
    "handler",
    "result",
  ]);
  expect(adherence(store, memory, 1)).toMatchObject({ write_calls: 0, prepare_calls: 105 });
  const errors = memoryErrors(store, 1, [
    { ts: now / 1000, component: "index" },
    { ts: now / 1000, component: "index" },
  ]);
  expect(errors.errors).toHaveLength(100);
  expect(errors.counts).toEqual({ memory_prepare: 105, index: 2 });
});
