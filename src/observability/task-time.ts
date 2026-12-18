export type TaskPeriod = { start: number; end: number | null };
export type TaskClock = { elapsed: number; since: number | null; ended: number | null };

/** Start at creation even for implicit sessions, which have no start entry.
 * Only a resume opens another interval. Marking a task ready does not run its clock. */
export function taskTime(created: number, changes: readonly { kind: string; ts: number }[]) {
  const periods: TaskPeriod[] = [{ start: created, end: null }];
  let current = periods[0]!;
  let elapsed = 0;
  let ended: number | null = null;
  for (const { kind, ts } of changes) {
    if (kind === "resume" && current.end !== null) {
      current = { start: Math.max(ts, current.end), end: null };
      periods.push(current);
      ended = null;
    }
    if (kind !== "paused" && kind !== "idle" && kind !== "finished") continue;
    if (current.end === null) {
      current.end = Math.max(ts, current.start);
      elapsed += current.end - current.start;
    }
    if (ended === null || kind === "finished") ended = Math.max(ts, current.end);
  }
  return { periods, clock: { elapsed, since: current.end === null ? current.start : null, ended } };
}

export function openMillis(clock: TaskClock, now: number) {
  return clock.elapsed + (clock.since === null ? 0 : Math.max(0, now - clock.since));
}
