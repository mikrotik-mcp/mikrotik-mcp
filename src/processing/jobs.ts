import {
  conversations,
  detectAnomalies,
  protocolMix,
  summarize,
  timeline,
  topTalkers,
} from "../flows/aggregate";
import type { TalkerDimension } from "../flows/aggregate";
import type { EventFilter } from "../observability/store";
import type { FlowRecord } from "../flows/decode";
import type { FlowQuery, FlowStore, FlowStoreOptions } from "../flows/store";

export interface Report {
  query: FlowQuery;
  dimension: TalkerDimension;
  limit: number;
  ratio?: number;
}

export const reports = {
  top(store: FlowStore, { query, dimension, limit }: Report) {
    const records = store.query(query);
    return {
      totals: summarize(records),
      top: topTalkers(records, dimension, limit, true),
      protocols: protocolMix(records).slice(0, 8),
      applications: topTalkers(records, "application", 8, true),
    };
  },
  conversations(store: FlowStore, { query, limit }: Report) {
    return { conversations: conversations(store.query(query), limit) };
  },
  timeline(store: FlowStore, { query, dimension, limit }: Report) {
    const records = store.query(query);
    const { from, to } = query;
    const bucketMs = Math.max(60_000, Math.round((to - from) / 60 / 60_000) * 60_000);
    return {
      bucketMs,
      keys: topTalkers(records, dimension, limit).map((t) => t.key),
      buckets: timeline(records, from, to, bucketMs, dimension, limit),
    };
  },
  analysis(store: FlowStore, { query, ratio }: Report) {
    const records = store.query(query);
    if (!records.length) return null;
    const { from, to } = query;
    const baseline = store.query({ ...query, from: from - 4 * (to - from), to: from });
    return {
      totals: summarize(records),
      anomalies: detectAnomalies(records, baseline, { ratio, baselineWindows: 4 }).slice(0, 10),
      talks: conversations(records, 5),
      mix: protocolMix(records).slice(0, 5),
      sources: topTalkers(records, "source", 5, true),
      applications: topTalkers(records, "application", 5, true),
    };
  },
};

export type FlowTask =
  | { type: "insert"; records: FlowRecord[] }
  | { type: "prune"; now: number }
  | { type: "stats" }
  | { type: "query"; query: FlowQuery }
  | { type: "report"; name: keyof typeof reports; args: Report };

export type Job = { path: string } & (
  | (FlowTask & { options: Omit<FlowStoreOptions, "onEvict"> })
  | { type: "meta" }
  | { type: "eventPage"; filter: EventFilter }
  | { type: "events"; now: number; windowMs: number; buckets: number }
);
