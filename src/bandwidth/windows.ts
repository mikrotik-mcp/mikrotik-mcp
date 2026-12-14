import type { BandwidthJob, BandwidthRun } from "./types";

type Point = NonNullable<BandwidthRun["samples"]>[number];

// Keep a uniform time base across the full test, including missing leading or trailing frames.
export function progressWindow(
  job: Pick<BandwidthJob, "reportIntervalSeconds" | "durationSeconds">,
) {
  return Math.max(job.reportIntervalSeconds, Math.ceil((job.durationSeconds * 1000) / 240) / 1000);
}
export function compactProgress(points: Point[], width: number) {
  const windows = new Map<number, Point[]>();
  for (const point of points) {
    const end = Math.ceil(Math.round(point.seconds * 1000) / Math.round(width * 1000));
    if (end < 1 || end > 240) continue;
    if (!windows.has(end)) windows.set(end, []);
    windows.get(end)!.push(point);
  }
  return [...windows].map(([end, bucket]) => {
    const rate = (key: "txBps" | "rxBps") => {
      const measured = bucket.flatMap((p) => (p[key] === null ? [] : [p[key]]));
      return measured.length ? measured.reduce((sum, n) => sum + n, 0) / measured.length : null;
    };
    return { seconds: end * width, txBps: rate("txBps"), rxBps: rate("rxBps") };
  });
}
