import type { Job } from "./processing/jobs";
import { reports } from "./processing/jobs";
import { openFlowStore } from "./flows/store";
import { computeStats, facets } from "./observability/stats";

async function execute(job: Job) {
  if (job.type === "events" || job.type === "meta" || job.type === "eventPage") {
    const { openEventReader } = await import("./observability/store");
    const db = await openEventReader(job.path);
    try {
      if (job.type === "eventPage") return { events: db.query(job.filter), total: db.total() };
      if (job.type === "meta") return { ...facets(db), total: db.total() };
      const { now, windowMs, buckets } = job;
      return computeStats(db.summaries({ since: now - windowMs, limit: 5000 }), {
        now,
        windowMs,
        buckets,
      });
    } finally {
      db.close();
    }
  }
  let evicted = 0;
  const store = await openFlowStore(job.path, {
    ...job.options,
    onEvict: (rows) => {
      evicted = rows;
    },
  });
  try {
    switch (job.type) {
      case "insert":
        store.insert(job.records);
        return evicted;
      case "prune":
        return store.prune(job.now);
      case "stats":
        return store.stats();
      case "query":
        return store.query(job.query);
      case "report":
        return reports[job.name](store, job.args);
    }
  } finally {
    store.close();
  }
}

const worker = globalThis as unknown as {
  onmessage: (e: MessageEvent<Job>) => void;
  postMessage: (data: unknown) => void;
};
worker.onmessage = async ({ data }) => {
  try {
    worker.postMessage({ result: await execute(data) });
  } catch (error) {
    worker.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
