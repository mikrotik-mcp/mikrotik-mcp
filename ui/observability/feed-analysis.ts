import type { Legend } from "./memory-explorer/journal";
import type { ToolEvent } from "./types";

export type FeedWindow = "30m" | "24h" | "all";
export type Breakdown = "tool" | "device" | "risk";
const minute = 60_000;
export const ranges: Record<FeedWindow, number> = {
  "30m": 30 * minute,
  "24h": 1440 * minute,
  all: Infinity,
};

/** A slow history response must not erase calls that arrived through the stream while it loaded. */
export function mergeFeed(incoming: ToolEvent[], history: ToolEvent[], cap: number) {
  const calls = new Map(history.map((e) => [e.id, e]));
  for (const e of incoming) if (!calls.has(e.id)) calls.set(e.id, e);
  return [...calls.values()].sort((a, b) => b.ts - a.ts).slice(0, cap);
}

function breakdown(events: ToolEvent[], key: Breakdown) {
  const entries = new Map<string, { name: string; count: number; failed: number }>();
  for (const event of events) {
    const name = event[key] ?? "";
    const row = entries.get(name) ?? { name, count: 0, failed: 0 };
    row.count++;
    if (event.isError) row.failed++;
    entries.set(name, row);
  }
  return [...entries.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** Aggregate only metadata. A missing duration is excluded, while a sub-millisecond call still counts. */
export function summarizeCalls(events: ToolEvent[]) {
  const timed = events
    .filter((e) => Number.isFinite(e.durationMs) && e.durationMs >= 0)
    .sort((a, b) => a.durationMs - b.durationMs);
  const mid = Math.floor(timed.length / 2);
  const median =
    timed.length === 0
      ? null
      : timed.length % 2
        ? timed[mid].durationMs
        : (timed[mid - 1].durationMs + timed[mid].durationMs) / 2;
  const lastFailure = events.find((e) => e.isError);
  const failed = events.reduce((sum, e) => sum + Number(e.isError), 0);
  const total = events.length;
  return {
    total,
    failed,
    success: total - failed,
    percent: total ? (100 * (total - failed)) / total : null,
    median,
    p95: timed[Math.ceil(timed.length * 0.95) - 1]?.durationMs ?? null,
    timed: timed.length,
    latest: events[0],
    lastFailure,
    slowest: timed.at(-1),
    earliest: events.at(-1),
    tool: breakdown(events, "tool"),
    device: breakdown(events, "device"),
    risk: breakdown(events, "risk"),
  };
}
export type FeedSummary = ReturnType<typeof summarizeCalls>;

/** Align the 30-minute view to clock minutes. Keep longer histories legible without smoothing out individual failures. */
export function callBuckets(events: ToolEvent[], range: FeedWindow, now: number) {
  const end = (Math.floor(now / minute) + 1) * minute;
  const count = range === "30m" ? 30 : 96;
  const span = range === "all" ? end - (events.at(-1)?.ts ?? end) : ranges[range];
  const step = Math.max(1, Math.ceil(span / (count * minute))) * minute;
  const start = end - step * count;
  const bins = Array.from({ length: count }, (_, i) => ({
    at: start + i * step,
    ok: 0,
    failed: 0,
  }));
  for (const event of events) {
    const bin = bins[Math.floor((event.ts - start) / step)];
    if (bin) bin[event.isError ? "failed" : "ok"]++;
  }
  return { bins, step, start, end };
}

/** Export aggregate metadata only, never raw arguments, response bodies, errors or search terms. */
export function reportText(s: FeedSummary, scope: string, at: number) {
  const time = (ts: number) => new Date(ts).toISOString();
  const latency = (value: number | null) => (value === null ? "—" : `${value.toFixed(2)} ms`);
  return [
    "MikroTik MCP · Live Feed",
    time(at),
    scope,
    ...(s.earliest && s.latest ? [`${time(s.earliest.ts)} – ${time(s.latest.ts)}`] : []),
    "",
    `Calls  ${s.total}`,
    `Successful  ${s.success}`,
    `Failed  ${s.failed}`,
    `Success rate  ${s.percent === null ? "—" : `${s.percent.toFixed(2)}%`}`,
    `Timed calls  ${s.timed}`,
    `Median  ${latency(s.median)}`,
    `P95  ${latency(s.p95)}`,
    `Max  ${latency(s.slowest?.durationMs ?? null)}`,
    ...(["tool", "device", "risk"] as const).flatMap((key) => [
      "",
      `Calls\tFailed\t${key}`,
      ...s[key].map(
        (r) => `${r.count}\t${r.failed}\t${(r.name || "No device").replace(/[\r\n\t]/g, " ")}`,
      ),
    ]),
  ].join("\n");
}

export type CallTrack = "device" | "result";
const midnight = (ts: number) => new Date(ts).setHours(0, 0, 0, 0);
const bucket = (ts: number, minutes: number) =>
  ts - (new Date(ts).getMinutes() % minutes) * minute - (ts % minute);

/** Group only rendered calls so every density target is reachable and range selection stays in order. */
export function callJournal(rows: ToolEvent[], devices: string[], track: CallTrack) {
  const first = rows[0]?.ts ?? 0,
    last = rows.at(-1)?.ts ?? 0;
  const interval: "day" | "hour" | "5 min" =
    midnight(first) !== midnight(last)
      ? "day"
      : bucket(first, 60) !== bucket(last, 60)
        ? "hour"
        : "5 min";
  const names = new Set(rows.flatMap(({ device }) => (device ? [device] : [])));
  // Keep the dashboard's device order even as calls arrive. Reserve one lane for overflow.
  const ordered = [...new Set([...devices, ...Array.from(names).sort()])];
  const named = ordered.filter((d) => names.has(d)).slice(0, 8);
  const colors = new Set<number>();
  const lanes: Legend[] =
    track === "result"
      ? [
          { key: "ok", label: "OK", color: "var(--success)", count: 0 },
          { key: "error", label: "Failed", color: "var(--destructive)", count: 0 },
        ]
      : named.map((d) => {
          let color = ordered.indexOf(d) % 10;
          while (colors.has(color)) color = (color + 1) % 10;
          colors.add(color);
          return { key: d, label: d, color: `var(--entity-${color + 1})`, count: 0 };
        });
  const other = {
    key: "",
    label: names.size > named.length ? "Other" : "No device",
    color: "var(--muted-foreground)",
    count: 0,
  };
  const groups: {
    stamp: number;
    count: number;
    distribution: Map<Legend, number>;
    entries: { event: ToolEvent; lane: Legend }[];
  }[] = [];
  for (const event of rows) {
    const stamp =
      interval === "day" ? midnight(event.ts) : bucket(event.ts, interval === "hour" ? 60 : 5);
    if (groups.at(-1)?.stamp !== stamp)
      groups.push({ stamp, count: 0, distribution: new Map(), entries: [] });
    const group = groups.at(-1)!;
    const lane =
      track === "result"
        ? lanes[event.isError ? 1 : 0]
        : (lanes[named.indexOf(event.device ?? "")] ?? other);
    lane.count++;
    group.count++;
    group.distribution.set(lane, (group.distribution.get(lane) ?? 0) + 1);
    group.entries.push({ event, lane });
  }
  if (other.count) lanes.push(other);
  return { groups, interval, lanes: lanes.filter((lane) => lane.count) };
}
