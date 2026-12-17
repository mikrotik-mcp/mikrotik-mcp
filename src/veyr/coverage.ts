import type { FlowRecord } from "../flows/decode";
import type { Settings } from "./settings";
type Mapping = Settings["exporters"][number];
const key = (m: Mapping) => JSON.stringify([m.address, m.version, m.domain]);
// Diagnostics only. A reverse tuple can be a reused NAT binding, and
// neither direction proves that active-timeout fragments are complete.
class Domain {
  private pending = new Map<string, { start: number; end: number; expires: number }>();
  private interfaces = new Set<number>();
  pairs = 0;
  evicted = 0;
  partial = 0;
  expire(now: number) {
    for (const [k, v] of this.pending) {
      if (v.expires > now) break;
      this.pending.delete(k);
      this.evicted++;
    }
  }
  add(r: FlowRecord, now: number) {
    this.expire(now);
    for (const index of [r.inputIf, r.outputIf])
      if (index !== undefined && this.interfaces.size < 256) this.interfaces.add(index);
    if (![6, 17].includes(r.protocol) || !r.start || r.end < r.start) {
      this.partial++;
      return;
    }
    const forward = JSON.stringify([r.protocol, r.src, r.srcPort, r.dst, r.dstPort]);
    const reverse = JSON.stringify([r.protocol, r.dst, r.dstPort, r.src, r.srcPort]);
    const peer = this.pending.get(reverse);
    if (forward !== reverse && peer && peer.start <= r.end && peer.end >= r.start) {
      this.pending.delete(reverse);
      this.pairs++;
      return;
    }
    if (this.pending.delete(forward)) this.evicted++;
    if (this.pending.size >= 2048) {
      this.pending.delete(this.pending.keys().next().value!);
      this.evicted++;
    }
    this.pending.set(forward, { start: r.start, end: r.end, expires: now + 60000 });
  }
  stats(now: number) {
    this.expire(now);
    return {
      candidate_pairs: this.pairs,
      unpaired: this.pending.size,
      evicted: this.evicted,
      partial: this.partial,
      interfaces: [...this.interfaces],
    };
  }
}
export class Coverage {
  private domains = new Map<string, Domain | null>();
  quarantine = { unknown: 0, ambiguous: 0 };
  constructor(mappings: Mapping[]) {
    for (const m of mappings)
      this.domains.set(key(m), this.domains.has(key(m)) ? null : new Domain());
  }
  add(r: FlowRecord, now = Date.now()) {
    const domain = this.domains.get(JSON.stringify([r.exporter, r.version, r.domain]));
    if (!domain) {
      this.quarantine[domain === null ? "ambiguous" : "unknown"]++;
      return;
    }
    domain.add(r, now);
  }
  status(m: Mapping, now = Date.now()) {
    return this.domains.get(key(m))?.stats(now);
  }
}
