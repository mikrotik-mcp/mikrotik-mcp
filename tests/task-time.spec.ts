import { test, expect } from "vite-plus/test";
import { taskTime, openMillis } from "../src/observability/task-time";

test("implicit start, idle and resume count only open periods", () => {
  const { clock, periods } = taskTime(1000, [
    { kind: "idle", ts: 5000 },
    { kind: "ready", ts: 7000 },
    { kind: "resume", ts: 9000 },
    { kind: "resume", ts: 9500 },
  ]);
  expect(periods).toEqual([
    { start: 1000, end: 5000 },
    { start: 9000, end: null },
  ]);
  expect(openMillis(clock, 11000)).toBe(6000);
  expect(clock.ended).toBeNull();
});
test("finishing an already paused session keeps the pause gap out of its duration", () => {
  const { clock } = taskTime(100, [
    { kind: "start", ts: 100 },
    { kind: "paused", ts: 600 },
    { kind: "finished", ts: 1300 },
  ]);
  expect(clock).toEqual({ elapsed: 500, since: null, ended: 1300 });
  expect(openMillis(clock, 9000)).toBe(500);
});
test("live duration supports multiple days and clamps clock skew", () => {
  const { clock } = taskTime(100, []);
  expect(openMillis(clock, 50)).toBe(0);
  expect(openMillis(clock, 90000100)).toBe(90000000);
});
