import { withoutVeyr } from "../../ui/observability/pages/feed/feed-veyr";
import { expect, test } from "vite-plus/test";
import {
  callBuckets,
  callJournal,
  mergeFeed,
  reportText,
  summarizeCalls,
} from "../../ui/observability/pages/feed/feed-analysis";
import type { ToolEvent } from "../../ui/observability/types";

function event(n: number, extra: Partial<ToolEvent> = {}): ToolEvent {
  return {
    id: String(n),
    ts: n * 60_000,
    tool: "status",
    title: "Status",
    risk: "READ",
    input: "SENSITIVE_INPUT",
    output: "SENSITIVE_OUTPUT",
    outputBytes: 0,
    hasStructured: false,
    truncated: false,
    durationMs: n,
    isError: false,
    ...extra,
  };
}
test("history loading preserves concurrent stream calls, deduplicates echoes and respects the cap", () => {
  const result = mergeFeed(
    [event(3), event(4), event(4)],
    [event(3, { output: "full" }), event(2), event(1)],
    3,
  );
  expect(result.map((r) => r.id)).toEqual(["4", "3", "2"]);
  expect(result[1].output).toBe("full");
});

test("uses the nearest rank for P95 and keeps sub-millisecond and failed calls in the summary", () => {
  const calls = Array.from({ length: 20 }, (_, i) =>
    event(20 - i, { durationMs: i, device: "home", isError: i === 4 }),
  );
  const s = summarizeCalls(calls);
  expect(s).toMatchObject({
    total: 20,
    success: 19,
    percent: 95,
    failed: 1,
    timed: 20,
    median: 9.5,
    p95: 18,
  });
  expect(s.lastFailure?.id).toBe("16");
  expect(s.slowest?.durationMs).toBe(19);
  expect(s.device).toEqual([{ name: "home", count: 20, failed: 1 }]);
});
test("empty or untimed selections do not invent latency or a success percentage", () => {
  expect(summarizeCalls([])).toMatchObject({ median: null, p95: null, percent: null });
  const s = summarizeCalls([
    event(3, { durationMs: Number.NaN }),
    event(2, { durationMs: -1 }),
    event(1, { durationMs: 0 }),
  ]);
  expect(s).toMatchObject({ median: 0, p95: 0, total: 3, timed: 1 });
});
test("clock minutes include their lower boundary and plot every retained call in All", () => {
  const calls = [event(200, { isError: true }), event(171), event(170), event(0)];
  const now = 200 * 60000 + 9000;
  const recent = callBuckets(calls, "30m", now);
  expect(recent.bins[0].ok).toBe(1);
  expect(recent.bins.at(-1)?.failed).toBe(1);
  expect(recent.bins.reduce((n, b) => n + b.ok + b.failed, 0)).toBe(2);
  const all = callBuckets(calls, "all", now);
  expect(all.bins.reduce((n, b) => n + b.ok + b.failed, 0)).toBe(4);
  expect(callBuckets(calls, "24h", now).step).toBe(15 * 60000);
});
test("report downloads contain only aggregates and never leak message bodies or create new rows from device names", () => {
  const calls = [
    event(4, {
      tool: "version",
      device: "home\ntest",
      isError: true,
      error: "SENSITIVE_ERROR",
      risk: "WRITE",
    }),
    event(3),
  ];
  const text = reportText(summarizeCalls(calls), "All loaded calls", Date.now());
  expect(text).toContain("1\t1\thome test");
  expect(text).toContain("1\t1\tversion");
  expect(text).toContain("1\t1\tWRITE");
  expect(text).not.toContain("SENSITIVE");
});

test("hides Veyr polling without suppressing the same tools from named clients", () => {
  const manual = event(1, { tool: "get_system_clock", clientSource: "other" });
  const poll = event(2, { tool: manual.tool, clientSource: "veyr" });
  const evidence = event(3, { tool: "veyr_get_observation_evidence" });
  const rows = [manual, poll, evidence];
  expect(withoutVeyr(rows)).toEqual([manual]);
  expect(rows).toHaveLength(3);
});

test("only groups legacy log probes from the same device and time window", () => {
  const log = (topics: string, ts: number, device = "home") =>
    event(ts, {
      device,
      ts,
      tool: "get_logs",
      input: JSON.stringify({ topics, limit: 500, print_as: "terse" }),
    });
  const system = log("system", 1000);
  const firewall = log("firewall", 2000);
  const other = log("system", 1500, "office");
  const later = log("system", 90000);
  const clock = event(4, { ts: 1600, device: "home", tool: "get_system_clock", input: "{}" });
  const manual = { ...clock, clientSource: "other" as const };
  expect(withoutVeyr([later, firewall, manual, clock, other, system])).toEqual([
    later,
    manual,
    other,
  ]);
  expect(withoutVeyr([system, clock, other])).toEqual([system, clock, other]);
});

test("matches concurrent legacy Veyr discovery only around a conntrack poll", () => {
  const tool = "list_firewall_connections";
  const find = event(1, {
    ts: 1000,
    device: "default",
    tool: "find_tools",
    input: JSON.stringify({ query: tool }),
  });
  const describe = event(2, {
    ts: 1100,
    device: "default",
    tool: "describe_tool",
    input: JSON.stringify({ name: tool }),
  });
  const sample = event(3, {
    ts: 1300,
    device: "home",
    tool,
    input: JSON.stringify({
      protocol_filter: "tcp",
      tcp_state: "time-wait",
      detail: true,
      show_ids: true,
      limit: 80,
    }),
  });
  const named = { ...find, clientSource: "other" as const };
  const task = { ...describe, taskId: "user" };
  const unrelated = { ...find, input: JSON.stringify({ query: "get_logs" }) };
  expect(
    withoutVeyr([sample, describe, { ...describe }, named, task, find, { ...find }, unrelated]),
  ).toEqual([sample, named, task, unrelated]);
  expect(withoutVeyr([find, describe])).toEqual([find, describe]);
  const late = { ...sample, ts: 9999 };
  expect(withoutVeyr([find, describe, late])).toEqual([find, describe, late]);
  expect(
    withoutVeyr([
      { ...find, clientSource: "veyr" },
      { ...describe, clientSource: "veyr" },
    ]),
  ).toEqual([]);
});

test("journal density follows local time and never changes range selection order", () => {
  const local = (day: number, hour: number, minute: number) =>
    new Date(2026, 11, day, hour, minute, 17).getTime();
  const calls = [
    event(4, { ts: local(19, 14, 12), device: "b" }),
    event(3, { ts: local(19, 14, 9), device: "a", isError: true }),
    event(2, { ts: local(19, 13, 57) }),
    event(1, { ts: local(18, 23, 59), device: "b" }),
  ];
  const byDay = callJournal(calls, ["a", "b"], "device");
  expect(byDay.interval).toBe("day");
  expect(byDay.groups.map((g) => g.count)).toEqual([3, 1]);
  expect(byDay.groups.flatMap((g) => g.entries.map((e) => e.event))).toEqual(calls);
  expect(byDay.lanes.map((l) => [l.label, l.count])).toEqual([
    ["a", 1],
    ["b", 2],
    ["No device", 1],
  ]);
  const byHour = callJournal(calls.slice(0, 3), [], "result");
  expect(byHour.interval).toBe("hour");
  expect(byHour.lanes.map((l) => byHour.groups[0].distribution.get(l))).toEqual([1, 1]);
  const recent = callJournal(calls.slice(0, 2), ["a", "b"], "device");
  expect(recent.interval).toBe("5 min");
  expect(recent.groups.map((g) => new Date(g.stamp).getMinutes())).toEqual([10, 5]);
});

test("tool tracks count repeated calls across devices without reordering the timeline", () => {
  const calls = [
    event(3, { device: "a", tool: "find_tools" }),
    event(2, { device: "a", tool: "get_system_clock" }),
    event(1, { device: "b", tool: "get_system_clock", isError: true }),
  ];
  const { groups, lanes, more } = callJournal(calls, [], "tool");
  expect(lanes.map((lane) => [lane.key, lane.count])).toEqual([
    ["get_system_clock", 2],
    ["find_tools", 1],
  ]);
  expect(groups[0].entries.map(({ lane }) => lane.key)).toEqual(calls.map((call) => call.tool));
  expect(groups[0].distribution.get(lanes[0])).toBe(2);
  expect(more).toEqual([]);
});

test("a less frequent tool can be highlighted independently from the overflow track", () => {
  const calls = Array.from({ length: 10 }, (_, i) => event(10 - i, { tool: `tool_${i}` }));
  const initial = callJournal(calls, [], "tool");
  expect(initial.more.map((item) => item.value)).toEqual(["tool_8", "tool_9"]);
  const selected = callJournal(calls, [], "tool", "tool_9");
  expect(selected.lanes).toHaveLength(9);
  expect(selected.lanes.at(-1)).toMatchObject({ label: "Other", count: 2 });
  expect(selected.more.map((item) => item.value)).toEqual(["tool_7", "tool_8"]);
  const entries = selected.groups.flatMap((group) => group.entries);
  expect(entries.map((entry) => entry.event)).toEqual(calls);
  expect(entries.at(-1)?.lane).toMatchObject({ key: "tool_9", count: 1 });
});

test("risk tracks separate all five levels even for calls to the same tool", () => {
  const risks = ["READ", "WRITE", "WRITE_IDEMPOTENT", "DESTRUCTIVE", "DANGEROUS"] as const;
  const calls = risks.map((risk, i) => event(10 - i, { risk }));
  const { lanes, groups } = callJournal(calls, [], "risk");
  expect(lanes.map((lane) => lane.key)).toEqual(risks);
  expect(new Set(lanes.map((lane) => lane.color)).size).toBe(risks.length);
  expect(groups.flatMap((group) => group.entries.map(({ lane }) => lane.key))).toEqual(risks);
  expect(callJournal(calls.slice(0, 1), [], "risk").lanes).toHaveLength(1);
});

test("extra devices share one track and remain individually inspectable", () => {
  const calls = Array.from({ length: 12 }, (_, i) => event(12 - i, { device: `router-${i}` }));
  const journal = callJournal(calls, [], "device");
  const sparse = callJournal(
    [calls[0], calls[10]],
    calls.map((c) => c.device!),
    "device",
  );
  expect(sparse.lanes[0].color).not.toBe(sparse.lanes[1].color);
  expect(journal.lanes.at(-1)).toMatchObject({ label: "Other", count: 4 });
  expect(journal.groups.flatMap((g) => g.entries.map((e) => e.event.id))).toEqual(
    calls.map((e) => e.id),
  );
});
