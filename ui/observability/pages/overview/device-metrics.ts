import { computeStats } from "../../../../src/observability/stats";
import type { ToolEvent } from "../../types";

type ReadPage = (query: URLSearchParams) => Promise<ToolEvent[]>;

/** Limit body downloads. Each page uses the same interval, even if a poll spans a clock tick. */
export async function routerReport(device: string, windowMs: number, now: number, read: ReadPage) {
  const events = new Map<string, ToolEvent>();
  const limit = 200;
  let complete = false;
  let uncertain = false;
  for (let page = 0; page < 5; page++) {
    const rows = await read(
      new URLSearchParams({
        device,
        since: String(now - windowMs),
        until: String(now),
        offset: String(page * limit),
        limit: String(limit),
      }),
    );
    for (const row of rows) {
      if (row.device !== device || row.ts > now || row.ts < now - windowMs || events.has(row.id)) {
        uncertain = true;
        continue;
      }
      events.set(row.id, row);
    }
    if (rows.length < limit) {
      complete = true;
      break;
    }
  }
  const feed = Array.from(events.values()).sort((a, b) => b.ts - a.ts);
  const stats = computeStats(feed, { windowMs, now, buckets: 24 });
  return { stats, feed: feed.slice(0, 5), partial: uncertain || !complete };
}
