import type { FlowsConfig } from "../config";
import type { FlowRecord } from "./decode";
import type { FlowQuery, FlowStore, FlowStoreStats } from "./store";
import { reports } from "../processing/jobs";
import type { FlowTask, Report } from "../processing/jobs";
import { processJob } from "../processing/pool";
import { logger } from "../logger";

export function backgroundStore({ db: path, retentionHours, rollupDays, maxRows }: FlowsConfig) {
  const options = { retentionHours, rollupDays, maxRows };
  const run = <T>(task: FlowTask) => processJob<T>({ ...task, path, options });
  let evicted = 0;
  return {
    async insert(records: FlowRecord[]) {
      const dropped = await run<number>({ type: "insert", records });
      evicted += dropped;
      if (dropped)
        logger.info(`Flow store evicted ${dropped} row(s): raw row cap ${maxRows} exceeded`);
    },
    async prune(now: number) {
      const result = await run<ReturnType<FlowStore["prune"]>>({ type: "prune", now });
      evicted += result.rawDeleted;
      return result;
    },
    async stats() {
      return { ...(await run<FlowStoreStats>({ type: "stats" })), evicted };
    },
    query: (query: FlowQuery) => run<FlowRecord[]>({ type: "query", query }),
    report: <K extends keyof typeof reports>(name: K, args: Report) =>
      run<ReturnType<(typeof reports)[K]>>({ type: "report", name, args }),
  };
}

export type FlowBackend = FlowStore | ReturnType<typeof backgroundStore>;

export async function flowReport<K extends keyof typeof reports>(
  store: FlowBackend,
  name: K,
  args: Report,
): Promise<ReturnType<(typeof reports)[K]>> {
  if ("report" in store) return store.report(name, args);
  return reports[name](store, args) as ReturnType<(typeof reports)[K]>;
}
