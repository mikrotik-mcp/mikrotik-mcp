import { History, completion, connection, digest, request, version } from "./protocol";
import type { Input, RecordData } from "./protocol";
import type { Settings } from "./settings";

type Entry = {
  cursor: string;
  input: Input;
  evidence?: {
    source: string;
    destination: string;
    source_port: number;
    destination_port: number;
    domain: string;
    uid: string;
    start: number;
    duration: number;
  };
};
export interface Query {
  cursor?: string;
  consumer_id?: string;
  max_age_ms?: number;
  since_ms?: number;
  limit?: number;
  feature_version?: string;
}
export class Queue {
  entries: Entry[] = [];
  consumers = new Map<string, string>();
  private retired = new Map<string, number>();
  expired = 0;
  dropped = 0;
  private retire() {
    const entry = this.entries.shift()!;
    this.retired.set(entry.cursor, this.expired + this.dropped);
    if (this.retired.size > this.config.queueSize)
      this.retired.delete(this.retired.keys().next().value!);
  }
  eligible = 0;
  constructor(readonly config: Settings) {}
  prune(now: number) {
    while (this.entries.length && this.entries[0]!.input.observation.at_ms < now - 120000) {
      this.expired++;
      this.retire();
    }
    for (let i = 0; i < this.entries.length; i++) {
      const e = this.entries[i]!;
      if (!e.evidence) continue;
      if (now - e.input.observation.at_ms >= this.config.evidenceTtlMs) delete e.evidence;
    }
  }
  add(input: Input, r: RecordData, domain: string) {
    if (this.entries.length >= this.config.queueSize) {
      this.dropped++;
      this.retire();
    }
    this.eligible++;
    this.entries.push({
      input,
      cursor: input.observation.event_id,
      evidence: {
        source: r["id.orig_h"],
        destination: r["id.resp_h"],
        source_port: r["id.orig_p"],
        destination_port: r["id.resp_p"],
        domain,
        uid: r.uid,
        start: r.ts,
        duration: r.duration,
      },
    });
  }
  read(q: Query, now = Date.now()) {
    if (q.feature_version && q.feature_version !== version)
      throw new Error("INCOMPATIBLE_FEATURE_VERSION");
    this.prune(now);
    const cursor = q.cursor ?? (q.consumer_id ? this.consumers.get(q.consumer_id) : undefined);
    const i = cursor ? this.entries.findIndex((e) => e.cursor === cursor) : -1;
    const start = Math.max(q.since_ms ?? 0, now - (q.max_age_ms ?? 120000));
    const observations: Input[] = [];
    for (let j = i + 1; j < this.entries.length && observations.length < (q.limit ?? 50); j++) {
      const e = this.entries[j]!;
      if (e.input.observation.at_ms >= start) observations.push(e.input);
    }
    const next_cursor = observations.at(-1)?.observation.event_id ?? cursor;
    if (q.consumer_id && next_cursor) {
      if (!this.consumers.has(q.consumer_id) && this.consumers.size >= 128)
        throw new Error("CONSUMER_LIMIT");
      this.consumers.set(q.consumer_id, next_cursor);
    }
    const retired = cursor ? this.retired.get(cursor) : undefined;
    const dropped = retired === undefined ? undefined : this.expired + this.dropped - retired;
    return { observations, next_cursor, gap: !!cursor && i < 0 && dropped !== 0, dropped };
  }
}
export class Sensor {
  private history: History;
  private pending: RecordData[] = [];
  private seen = new Map<string, number>();
  private through = -1;
  private first?: number;
  received = 0;
  rejected = 0;
  duplicates = 0;
  lastError = "";
  lastAt = 0;
  latencyMs = 0;
  constructor(
    readonly device: string,
    readonly domain: string,
    readonly queue: Queue,
  ) {
    this.history = new History(queue.config.historySize);
  }
  reset(reason: string) {
    this.rejected += this.pending.length;
    this.pending = [];
    this.seen.clear();
    this.first = undefined;
    this.through = -1;
    this.history = new History(this.queue.config.historySize);
    this.lastError = reason;
  }
  ingest(raw: unknown, now = Date.now()) {
    this.received++;
    const parsed = connection.safeParse(raw);
    if (!parsed.success) {
      this.rejected++;
      this.reset("PARTIAL_FLOW");
      return;
    }
    const r = parsed.data,
      t = completion(r);
    if (this.seen.has(r.uid)) {
      this.duplicates++;
      return;
    }
    if (
      t > now ||
      t < now - 750000 ||
      t <= this.through ||
      this.pending.length >= 16384 ||
      this.seen.size >= this.queue.config.historySize + 16384
    ) {
      this.rejected++;
      this.reset(
        t > now
          ? "CLOCK_UNTRUSTED"
          : t <= this.through
            ? "LATE_RECORD"
            : t < now - 750000
              ? "STALE"
              : "CAPACITY",
      );
      return;
    }
    this.seen.set(r.uid, t);
    this.pending.push(r);
  }
  flush(now = Date.now()) {
    const cutoff = now - this.queue.config.watermarkMs;
    if (cutoff < this.through) {
      this.reset("CLOCK_UNTRUSTED");
      return;
    }
    this.through = cutoff;
    this.pending.sort((a, b) => completion(a) - completion(b));
    while (this.pending.length && completion(this.pending[0]!) <= cutoff) {
      const r = this.pending.shift()!,
        t = completion(r),
        start = performance.now();
      this.first ??= t;
      this.lastAt = t;
      try {
        const data = this.history.extract(r);
        if (t - this.first < 601000 || now - t > 120000) {
          this.rejected++;
          this.lastError = "INSUFFICIENT_HISTORY";
          continue;
        }
        const event_id = digest(JSON.stringify([this.device, this.domain, r.uid, t]));
        const input = request.parse({
          observation: { event_id, at_ms: t, data },
          context: {
            device: this.device,
            domain: "protocol",
            environment: "live",
            correlation: event_id,
          },
          questions: ["is_attack", "needs_review"],
        });
        this.queue.add(input, r, this.domain);
        this.lastError = "";
      } catch (e) {
        this.rejected++;
        this.reset(e instanceof Error && e.message.length < 64 ? e.message : "INVALID_FEATURES");
        break;
      } finally {
        this.latencyMs = performance.now() - start;
      }
    }
    for (const [key, t] of this.seen) {
      if (t >= now - 750000) break;
      this.seen.delete(key);
    }
    this.queue.prune(now);
  }
  status() {
    return {
      domain: this.domain,
      received: this.received,
      rejected: this.rejected,
      duplicates: this.duplicates,
      pending: this.pending.length,
      lastAt: this.lastAt,
      lastError: this.lastError,
      history_coverage_ms:
        this.first === undefined ? 0 : Math.min(601000, this.lastAt - this.first),
      latencyMs: this.latencyMs,
    };
  }
}

// Retained samples only. Expose both coverage and denominator, since
// retention and queue overflow can shorten the requested interval.
export function statistics(q: Queue | undefined, window_ms = 60000, now = Date.now()) {
  q?.prune(now);
  const entries = q?.entries.filter((e) => e.input.observation.at_ms >= now - window_ms) ?? [];
  const protocols = { tcp: 0, udp: 0 },
    states = new Map<number, number>();
  const sources = new Set<string>(),
    destinations = new Set<string>();
  let evidence = 0,
    trace = 0,
    bytes = 0;
  for (const { input, evidence: e } of entries) {
    const d = input.observation.data;
    protocols[d.protocol === 6 ? "tcp" : "udp"]++;
    states.set(d.state_code, (states.get(d.state_code) ?? 0) + 1);
    if (d.handshake) trace++;
    if (e) {
      sources.add(e.source);
      destinations.add(e.destination);
      evidence++;
    }
    bytes += Buffer.byteLength(JSON.stringify(input));
  }
  return {
    window_ms,
    retained: entries.length,
    oldest_ms: entries[0]?.input.observation.at_ms,
    protocols,
    states: Object.fromEntries(states),
    evidence_samples: evidence,
    unique_sources: sources.size,
    unique_destinations: destinations.size,
    trace_pct: entries.length ? (trace * 100) / entries.length : null,
    serialized_bytes: bytes,
    consumers: q?.consumers.size ?? 0,
  };
}
