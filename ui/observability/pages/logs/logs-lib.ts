import { findMatches } from "../../lib/find-pattern";
import type { parseLogSnapshot } from "../../../../src/observability/logs-routes";

export type Snapshot = ReturnType<typeof parseLogSnapshot>;
export const levels = ["critical", "error", "warning", "info", "debug", "other"] as const;
export type Level = (typeof levels)[number];
export type LogRow = Snapshot["rows"][number] & { key: string; device: string; level: Level };
export type BufferState = {
  rows: LogRow[];
  /** Identity stays stable across backfills, searches and other routers’ updates. */
  arrivals?: LogRow[];
  updated?: number;
  error?: string;
  gap?: boolean;
  older?: boolean;
  historyError?: string;
};

/** Keep repeated messages with distinct RouterOS IDs and discard overlapping history and live results. */
export function mergeLogs(
  device: string,
  previous: BufferState | undefined,
  data: Snapshot,
  now: number,
  append = false,
): BufferState {
  const seen = new Set<string>();
  const rows: LogRow[] = [];
  for (const raw of data.rows.slice().reverse()) {
    const key = JSON.stringify([device, raw.id, raw.time, raw.topics, raw.message.trimEnd()]);
    if (seen.has(key)) continue;
    seen.add(key);
    const level = levels.find((l) => raw.topics.includes(l)) ?? "other";
    rows.push({ ...raw, key, device, level });
  }
  const priorKeys = append && new Set(previous?.rows.map((row) => row.key));
  const arrivals = priorKeys ? rows.filter((row) => !priorKeys.has(row.key)) : undefined;
  const prior = previous?.rows[0];
  const gap =
    previous?.gap ||
    Boolean(!append && prior && data.total > data.rows.length && !seen.has(prior.key));
  for (const row of previous?.rows ?? []) {
    if (rows.length >= 1000) break;
    if (!seen.has(row.key)) rows.push(row);
  }
  return {
    rows,
    updated: now,
    arrivals,
    gap,
    older: rows.length < 1000 && data.total > rows.length,
    historyError: previous?.historyError,
  };
}

/** Backfill without replacing a newer event or pushing recent messages out of the window. */
export function appendEarlier(device: string, previous: BufferState, data: Snapshot): BufferState {
  const page = mergeLogs(device, undefined, data, 0);
  const seen = new Set(previous.rows.map((r) => r.key));
  const older = page.rows.filter((r) => !seen.has(r.key));
  const rows = [...previous.rows, ...older].slice(0, 1000);
  return {
    ...previous,
    rows,
    older: rows.length < 1000 && older.length > 0 && data.total > data.rows.length,
    historyError: undefined,
  };
}

export interface Filters {
  query: string;
  level: string;
  topic: string;
  since: number;
  starred: boolean;
}

/** All filters apply to the same merged set. Search text stays in the browser. */
export function matchLogs(rows: LogRow[], filters: Filters, stars: ReadonlySet<string>) {
  const q = filters.query.trim().toLowerCase();
  return rows
    .filter(
      (r) =>
        (!filters.level || r.level === filters.level) &&
        (!filters.topic || r.topics.includes(filters.topic)) &&
        (!filters.since || (r.timestamp !== null && r.timestamp >= filters.since)) &&
        (!filters.starred || stars.has(r.key)) &&
        (!q || matchesEntry(r, q)),
    )
    .sort((a, b) => (b.timestamp ?? -Infinity) - (a.timestamp ?? -Infinity));
}

type FeedEvent =
  | ({ type: "snapshot" | "append" } & Snapshot)
  | { type: "error"; message: string; clear: boolean };

/** Reopen only after a disconnect. A healthy feed has no timer or HTTP fallback. */
export function followLogs(
  connect: () => WebSocket,
  receive: (event: FeedEvent) => void,
  onPaused?: () => void,
) {
  let closed = false;
  let socket: WebSocket;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let delay = 1000;
  function start() {
    socket = connect();
    socket.onmessage = (event) => {
      if (closed) return;
      let frame: FeedEvent;
      try {
        frame = JSON.parse(event.data);
      } catch {
        socket.close();
        return;
      }
      if (frame.type === "snapshot" || frame.type === "append") {
        delay = 1000;
        receive(frame);
      }
    };
    socket.onclose = ({ code }) => {
      if (closed) return;
      if (code === 4001) {
        closed = true;
        onPaused?.();
        return;
      }
      const clear = code === 1008;
      const unsupported = code === 1003;
      receive({
        type: "error",
        clear,
        message: clear
          ? "Access lost. Reload routers."
          : unsupported
            ? "Live logs require SSH."
            : `Disconnected. Retrying in ${delay / 1000}s.`,
      });
      if (clear || unsupported) return;
      retry = setTimeout(start, delay);
      delay = Math.min(30000, delay * 2);
    };
  }
  start();
  return () => {
    closed = true;
    clearTimeout(retry);
    socket.close();
  };
}

/** Count entries, even if the same pattern occurs in multiple fields. */
export function matchesEntry(row: LogRow, pattern: RegExp | string) {
  return [row.device, row.time, ...row.topics, row.message].some((text) =>
    typeof pattern === "string"
      ? text.toLowerCase().includes(pattern)
      : findMatches(text, pattern, 1).length > 0,
  );
}

/** Shared bucket boundaries align every router on the same axis. */
export function activity(rows: LogRow[], end: number, step = 5000) {
  const last = Math.floor(end / step) * step;
  const bins = Array.from({ length: 60 }, (_, i) => ({
    time: last - (59 - i) * step,
    normal: 0,
    warning: 0,
    error: 0,
    total: 0,
  }));
  for (const row of rows) {
    if (row.timestamp === null) continue;
    const bin = bins[59 + Math.floor((row.timestamp - last) / step)];
    if (!bin) continue;
    bin.total++;
    if (row.level === "warning") bin.warning++;
    else if (row.level === "error" || row.level === "critical") bin.error++;
    else bin.normal++;
  }
  return bins;
}

export type LogRange = { start: number; end: number };

/** Choose a common bucket width that includes the oldest known event, even at a boundary. */
export function historyStep(rows: LogRow[], end: number) {
  let oldest = end;
  for (const row of rows) if (row.timestamp !== null) oldest = Math.min(oldest, row.timestamp);
  return Math.max(1000, Math.ceil((end - oldest) / 59000) * 1000);
}

/** Convert the user's inclusive gesture to a half-open interval of absolute timestamps. */
export function logRange(a: number, b: number, step: number): LogRange {
  return { start: Math.min(a, b), end: Math.max(a, b) + step };
}
