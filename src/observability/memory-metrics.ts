/** Dashboard rollups adapted under Apache-2.0, see third-party/memory-dashboard. Times on the wire use seconds. */
import type { MemoryInsights } from "../memory/insights";
import type { EventStore } from "./store";

const hour = 3600000;
function stages(ms: number, phases?: { start: number | null; end: number | null }) {
  if (!phases) return undefined;
  const { start, end } = phases;
  const sequence = [`checks ${start ?? ms}ms`];
  if (start !== null) sequence.push(`handler ${Math.max(0, (end ?? ms) - start)}ms`);
  if (end !== null) sequence.push(`result ${Math.max(0, ms - end)}ms`);
  return {
    stages: sequence,
    stopped: start === null ? "checks" : end === null ? "handler" : "result",
  };
}
function calls(store: EventStore | null, hours: number) {
  const since = Date.now() - hours * hour;
  return store?.timings?.(since) ?? store?.summaries?.({ since, limit: 5000 }) ?? [];
}
export function adherence(store: EventStore | null, memory: MemoryInsights, days: number) {
  const daily = new Map<string, { day: string; read: number; write: number; prepare: number }>();
  let read = 0,
    write = 0,
    prepare = 0;
  for (const { ts, tool, risk } of calls(store, days * 24)) {
    if (!tool.startsWith("memory_")) continue;
    const day = new Date(ts).toISOString().slice(0, 10);
    const bucket = daily.get(day) ?? { day, read: 0, write: 0, prepare: 0 };
    if (tool === "memory_prepare") {
      bucket.prepare++;
      prepare++;
    }
    if (risk === "READ") {
      bucket.read++;
      read++;
    } else if (tool !== "memory_mark_lesson_followed") {
      bucket.write++;
      write++;
    }
    daily.set(day, bucket);
  }
  const series = Array.from(daily.values()).sort((a, b) => a.day.localeCompare(b.day));
  const writes = series.filter((b) => b.write);
  const lessons = memory.lessons(days);
  return {
    series,
    read_calls: read,
    write_calls: write,
    prepare_calls: prepare,
    prepare_rate: writes.length ? writes.filter((b) => b.prepare).length / writes.length : 0,
    read_write_ratio: write ? read / write : 0,
    lesson_surfaces: lessons.total_surfaces,
    lesson_followed: lessons.followed,
    lesson_missed: lessons.ignored,
    lesson_followthrough: lessons.follow_rate,
  };
}
/** Use a 30-second gap for grouping a burst of MCP calls into one turn. */
export function performanceReport(store: EventStore | null, memory: MemoryInsights, hours: number) {
  const rows = calls(store, hours);
  const tools = new Map<string, { values: number[]; errors: number }>();
  const buckets = Array.from({ length: hours }, (_, hours_ago) => ({
    hours_ago,
    count: 0,
    avg_ms: 0,
  }));
  const turns: {
    first: number;
    last: number;
    tools: string[];
    total_ms: number;
    n_errors: number;
  }[] = [];
  let errors = 0;
  for (const row of rows) {
    const { ts, tool, durationMs, isError } = row;
    const agg = tools.get(tool) ?? { values: [], errors: 0 };
    agg.values.push(durationMs);
    if (isError) {
      errors++;
      agg.errors++;
    }
    tools.set(tool, agg);
    const bucket = buckets[Math.max(0, Math.min(hours - 1, Math.floor((Date.now() - ts) / hour)))];
    bucket.avg_ms = (bucket.avg_ms * bucket.count + durationMs) / (bucket.count + 1);
    bucket.count++;
    let turn = turns.at(-1);
    if (!turn || turn.first - ts > 30000) {
      if (turns.length >= 30) continue;
      turn = { first: ts, last: ts, tools: [], total_ms: 0, n_errors: 0 };
      turns.push(turn);
    }
    turn.first = ts;
    turn.tools.push(tool);
    turn.total_ms += durationMs;
    turn.n_errors += Number(isError);
  }
  const by_tool = Array.from(tools, ([name, { values, errors }]) => {
    const count = values.length;
    values.sort((a, b) => a - b);
    const pct = (p: number) => values[Math.min(count - 1, Math.floor(count * p))];
    return {
      name,
      count,
      errors,
      p50: pct(0.5),
      p95: pct(0.95),
      p99: pct(0.99),
      max: pct(1),
      avg: values.reduce((a, b) => a + b, 0) / count,
    };
  }).sort((a, b) => b.count - a.count);
  return {
    window_hours: hours,
    by_tool,
    total_calls: rows.length,
    error_count: errors,
    timeline_buckets: buckets,
    turns: turns.map(({ first, last, tools, ...rest }) => ({
      ...rest,
      first_ts: first / 1000,
      tools: tools.reverse(),
      context: memory.turnContext(first, last),
    })),
    recent: rows.slice(0, 100).map((r) => ({
      tool: r.tool,
      ts: r.ts / 1000,
      ms: r.durationMs,
      stages: stages(r.durationMs, r.phases),
      success: !r.isError,
    })),
  };
}
export function memoryErrors(
  store: EventStore | null,
  hours: number,
  breadcrumbs: { ts: number; component: string }[] = [],
) {
  const counts: Record<string, number> = {};
  const errors = [];
  for (const row of calls(store, hours)) {
    if (!row.isError || !row.tool.startsWith("memory_")) continue;
    counts[row.tool] = (counts[row.tool] ?? 0) + 1;
    if (errors.length < 100)
      errors.push({
        ts: row.ts / 1000,
        component: row.tool,
        message: "MCP call failed",
        note: "See the redacted call in Live Feed.",
      });
  }
  for (const entry of breadcrumbs) {
    counts[entry.component] = (counts[entry.component] ?? 0) + 1;
    errors.push({
      ...entry,
      message: "Local retrieval stage failed",
      note: "Check the serving profile, model files and pending jobs in Models & indexes.",
    });
  }
  return { hours, errors: errors.sort((a, b) => b.ts - a.ts).slice(0, 100), counts };
}
