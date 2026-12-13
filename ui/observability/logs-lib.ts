import type { parseLogSnapshot } from "../../src/observability/logs-routes";

export type Snapshot = ReturnType<typeof parseLogSnapshot>;
export const levels = ["critical", "error", "warning", "info", "debug", "other"] as const;
export type Level = (typeof levels)[number];
export type LogRow = Snapshot["rows"][number] & { key: string; device: string; level: Level };
export type BufferState = {
  rows: LogRow[];
  updated?: number;
  error?: string;
  gap?: boolean;
  older?: boolean;
  historyError?: string;
};

/** Keep repeated messages with distinct RouterOS IDs and discard overlapping poll results. */
export function mergeLogs(
  device: string,
  previous: BufferState | undefined,
  data: Snapshot,
  now: number,
): BufferState {
  const seen = new Set<string>();
  const rows: LogRow[] = [];
  for (const raw of data.rows.slice().reverse()) {
    const key = JSON.stringify([device, raw.id, raw.time, raw.topics, raw.message]);
    if (seen.has(key)) continue;
    seen.add(key);
    const level = levels.find((l) => raw.topics.includes(l)) ?? "other";
    rows.push({ ...raw, key, device, level });
  }
  const prior = previous?.rows[0];
  const gap =
    previous?.gap || Boolean(prior && data.total > data.rows.length && !seen.has(prior.key));
  for (const row of previous?.rows ?? []) {
    if (rows.length >= 1000) break;
    if (!seen.has(row.key)) rows.push(row);
  }
  return {
    rows,
    updated: now,
    gap,
    older: rows.length < 1000 && data.total > rows.length,
    historyError: previous?.historyError,
  };
}

/** Backfill without replacing a newer poll or pushing recent messages out of the window. */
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

/** All filters apply to the same merged set. Search text stays local and literal. */
export function matchLogs(rows: LogRow[], filters: Filters, stars: ReadonlySet<string>) {
  const q = filters.query.trim().toLowerCase();
  return rows
    .filter(
      (r) =>
        (!filters.level || r.level === filters.level) &&
        (!filters.topic || r.topics.includes(filters.topic)) &&
        (!filters.since || (r.timestamp !== null && r.timestamp >= filters.since)) &&
        (!filters.starred || stars.has(r.key)) &&
        (!q ||
          [r.device, r.message, r.time, ...r.topics].some((text) =>
            text.toLowerCase().includes(q),
          )),
    )
    .sort((a, b) => (b.timestamp ?? -Infinity) - (a.timestamp ?? -Infinity));
}

/** Poll routers independently with bounded concurrency. A slow source never starts a second request. */
export function pollLogs(
  devices: string[],
  interval: number,
  read: (device: string, signal: AbortSignal) => Promise<Snapshot>,
  receive: (device: string, result: Snapshot | Error) => void,
) {
  const controller = new AbortController();
  const pending = [...devices];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let active = 0;
  function drain() {
    while (active < 4 && pending.length && !controller.signal.aborted) {
      const device = pending.shift()!;
      active++;
      void read(device, controller.signal)
        .then(
          (result) => {
            if (!controller.signal.aborted) receive(device, result);
          },
          (err: unknown) => {
            if (!controller.signal.aborted)
              receive(device, err instanceof Error ? err : new Error("Log read failed."));
          },
        )
        .finally(() => {
          active--;
          if (controller.signal.aborted) return;
          const timer = setTimeout(() => {
            timers.delete(timer);
            pending.push(device);
            drain();
          }, interval);
          timers.add(timer);
          drain();
        });
    }
  }
  drain();
  return () => {
    controller.abort();
    timers.forEach(clearTimeout);
  };
}
