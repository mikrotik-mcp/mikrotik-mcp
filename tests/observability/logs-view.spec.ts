import { buildPattern } from "../../ui/observability/lib/find-pattern";
import { afterEach, expect, test, vi } from "vite-plus/test";
import {
  activity,
  historyStep,
  logRange,
  matchesEntry,
  appendEarlier,
  mergeLogs,
  matchLogs,
  followLogs,
} from "../../ui/observability/pages/logs/logs-lib";
import type { Snapshot, BufferState } from "../../ui/observability/pages/logs/logs-lib";

const sample = (id: number, topics = ["system", "info"]) => ({
  id: `*${id}`,
  topics,
  message: "Uplink [wan] lost",
  time: "2026-12-14 08:00:00",
  timestamp: 1000 + id,
});
const batch = (start: number, size: number): Snapshot => ({
  rows: Array.from({ length: size }, (_, i) => sample(start + i)),
  total: start + size,
});
const filters = { topic: "", level: "", query: "", since: 0, starred: false };
afterEach(() => {
  vi.useRealTimers();
});

test("overlap, duplicate messages and reused IDs on different routers stay distinct", () => {
  const initial = mergeLogs("east", undefined, batch(0, 2), 1);
  const merged = mergeLogs("east", initial, batch(1, 2), 2);
  expect(merged.rows.map((r) => r.id)).toEqual(["*2", "*1", "*0"]);
  expect(merged.gap).toBeFalsy();
  const other = mergeLogs("west", undefined, batch(0, 2), 2);
  const rotated = mergeLogs(
    "east",
    merged,
    { total: 1, rows: [{ ...sample(0), time: "2026-12-14 08:01:00" }] },
    3,
  );
  expect(new Set([...rotated.rows, ...other.rows].map((r) => r.key)).size).toBe(6);
});
test("signals a missed window and bounds each source even under sustained traffic", () => {
  let state: BufferState | undefined;
  for (let i = 0; i < 7; i++) state = mergeLogs("west", state, batch(i * 250, 200), i);
  expect(state?.rows).toHaveLength(1000);
  expect(state?.gap).toBe(true);
  expect(state?.rows[0]?.id).toBe("*1699");
});
test("combines literal search, router, severity, topic, time and stars before exporting", () => {
  const a = mergeLogs("east", undefined, batch(0, 2), 1);
  const b = mergeLogs(
    "west",
    undefined,
    { total: 1, rows: [sample(2, ["system", "error", "critical"])] },
    2,
  );
  const all = [...a.rows, ...b.rows];
  const starred = new Set([b.rows[0]!.key]);
  expect(matchLogs(all, filters, starred).map((r) => r.id)).toEqual(["*2", "*1", "*0"]);
  const input = {
    query: " [WAN] ",
    topic: "system",
    level: "critical",
    starred: true,
    since: 1002,
  };
  expect(matchLogs(all, input, starred)).toEqual(b.rows);
  expect(matchLogs(all, { ...input, since: 1003 }, starred)).toEqual([]);
  expect(matchLogs(all, { ...input, level: "error" }, starred)).toEqual([]);
  expect(matchLogs(all, { ...input, topic: "ssh" }, starred)).toEqual([]);
  expect(matchLogs(all, { ...input, query: "west" }, new Set())).toEqual([]);
  expect(matchLogs(all, { ...filters, query: "west" }, starred)).toEqual(b.rows);
});

test("live deltas preserve history and do not imply a gap", () => {
  const page = mergeLogs("east", undefined, batch(50, 200), 1);
  const delta = mergeLogs("east", page, batch(250, 1), 2, true);
  expect(delta.gap).toBeFalsy();
  expect(delta.older).toBe(true);
  expect(delta.rows).toHaveLength(201);
});
test("only previously unseen append entries signal an arrival, including on a full buffer", () => {
  const snapshot = mergeLogs("edge", undefined, batch(1, 1000), 10);
  expect(snapshot.arrivals).toBeUndefined();
  const live = mergeLogs("edge", snapshot, batch(1000, 3), 11, true);
  expect(live.arrivals?.map((row) => row.id)).toEqual(["*1002", "*1001"]);
  expect(live.rows).toHaveLength(1000);
  expect(live.arrivals?.[0]).toBe(live.rows[0]);
  expect(appendEarlier("edge", live, batch(0, 1)).arrivals).toBe(live.arrivals);
  expect(mergeLogs("edge", live, batch(1000, 3), 12, true).arrivals).toHaveLength(0);
  expect(mergeLogs("edge", live, batch(1002, 3), 13).arrivals).toBeUndefined();
});

test("a healthy socket never polls, failures back off, and pause cancels retries", async () => {
  vi.useFakeTimers();
  const connect = vi.fn(() => ({ close: vi.fn() }) as unknown as WebSocket),
    receive = vi.fn();
  const stop = followLogs(connect, receive);
  await vi.advanceTimersByTimeAsync(60000);
  expect(connect).toHaveBeenCalledOnce();
  const socket = connect.mock.results[0].value;
  socket.onmessage({ data: JSON.stringify({ type: "snapshot", ...batch(0, 1) }) });
  socket.onclose({ code: 1006 });
  await vi.advanceTimersByTimeAsync(1100);
  expect(connect).toHaveBeenCalledTimes(2);
  const second = connect.mock.results[1].value;
  second.onclose({ code: 1006 });
  stop();
  await vi.advanceTimersByTimeAsync(60000);
  expect(connect).toHaveBeenCalledTimes(2);
  expect(receive).toHaveBeenCalledTimes(3);
});
test("revoked streams clear local data without retry", () => {
  vi.useFakeTimers();
  const socket = {} as WebSocket,
    receive = vi.fn();
  followLogs(() => socket, receive);
  socket.onclose?.({ code: 1008 } as CloseEvent);
  expect(receive).toHaveBeenCalledWith(expect.objectContaining({ clear: true }));
  expect(vi.getTimerCount()).toBe(0);
});

test("earlier pages extend search without disturbing the live head or duplicating the boundary", () => {
  const recent = mergeLogs("east", undefined, batch(200, 200), 10);
  expect(recent.older).toBe(true);
  const live = mergeLogs("east", recent, batch(205, 200), 11);
  const older = appendEarlier("east", live, batch(1, 200));
  expect(older.rows).toHaveLength(404);
  expect(older.rows[0]!.id).toBe("*404");
  expect(older.updated).toBe(11);
  const first = appendEarlier("east", older, batch(0, 1));
  expect(first.older).toBe(false);
  expect(first.rows.at(-1)!.id).toBe("*0");
  expect(mergeLogs("east", first, batch(206, 200), 12).rows).toHaveLength(406);
});
test("terminal search counts matching rows across fields, skipping zero-width regexes", () => {
  const [row] = mergeLogs("east", undefined, batch(0, 1), 0).rows;
  for (const [query, expected] of [
    ["Upl.nk", true],
    ["uplink", false],
    ["ea", false],
    ["system", true],
    ["(?=Uplink)", false],
  ] as const) {
    const pattern = buildPattern(query, { matchCase: true, words: true, regex: true });
    expect(pattern instanceof RegExp && matchesEntry(row, pattern)).toBe(expected);
  }
});
test("five-minute timeline aligns to wall time and separates warning and error counts", () => {
  const [row] = mergeLogs("east", undefined, batch(0, 1), 0).rows;
  const bins = activity(
    [
      row,
      { ...row, level: "critical", timestamp: 300001 },
      { ...row, level: "warning", timestamp: 299999 },
      { ...row, timestamp: null },
      { ...row, timestamp: 18000000 },
    ],
    300005,
  );
  expect(bins).toHaveLength(60);
  expect(bins[59]).toMatchObject({ time: 300000, error: 1, total: 1 });
  expect(bins[58].warning).toBe(1);
  expect(bins.reduce((n, bin) => n + bin.total, 0)).toBe(2);
});

test("the full-buffer scale keeps the oldest boundary and aligns all router lanes", () => {
  const [row] = mergeLogs("east", undefined, batch(0, 1), 0).rows;
  const end = 59000349;
  const step = historyStep([row, { ...row, timestamp: null }], end);
  const left = activity([row], end, step);
  const right = activity([{ ...row, timestamp: end }], end, step);
  expect(left[0].total).toBe(1);
  expect(right[59].total).toBe(1);
  expect(left.map((b) => b.time)).toEqual(right.map((b) => b.time));
});
test("dragging either direction selects the same whole intervals including the final bin", () => {
  expect(logRange(10000, 25000, 5000)).toEqual({ start: 10000, end: 30000 });
  expect(logRange(25000, 10000, 5000)).toEqual({ start: 10000, end: 30000 });
  expect(logRange(25000, 25000, 5000)).toEqual({ start: 25000, end: 30000 });
});

test("a server pause retains the buffer without scheduling reconnects", async () => {
  vi.useFakeTimers();
  const socket = {} as WebSocket;
  const connect = vi.fn(() => socket);
  const receive = vi.fn();
  const paused = vi.fn();
  followLogs(connect, receive, paused);
  socket.onclose?.({ code: 4001 } as CloseEvent);
  await vi.advanceTimersByTimeAsync(60000);
  expect(paused).toHaveBeenCalledOnce();
  expect(receive).not.toHaveBeenCalled();
  expect(connect).toHaveBeenCalledOnce();
});
