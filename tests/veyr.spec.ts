import { Coverage } from "../src/veyr/coverage";
import { describe, expect, it } from "vite-plus/test";
import { History, request, connection } from "../src/veyr/protocol";
import { Queue, Sensor } from "../src/veyr/pipeline";
import { settings } from "../src/veyr/settings";
const now = 1700000000000;
function row(ms: number, uid = String(ms)) {
  return connection.parse({
    uid,
    ts: (now + ms) / 1000,
    duration: 0,
    "id.orig_h": "192.0.2.1",
    "id.resp_h": "198.51.100.1",
    "id.orig_p": 1234,
    "id.resp_p": 443,
    proto: "tcp",
    conn_state: "S0",
    orig_pkts: 1,
    orig_ip_bytes: 40,
    resp_pkts: 0,
    resp_ip_bytes: 0,
    missed_bytes: 0,
  });
}
function setup(device = "lab", domain = "a") {
  const q = new Queue(settings.parse({ queueSize: 2, watermarkMs: 0 }));
  return new Sensor(device, domain, q);
}
describe("protocol-v1", () => {
  it("excludes equal times and includes left boundaries", () => {
    const h = new History(20);
    for (const t of [0, 0, 2000, 60000, 600000, 601001]) {
      const d = h.extract(row(t));
      if (!t) expect(d.src_gap_ms).toBe(601000);
      if (t === 2000) expect(d.src_2s).toBe(2);
      if (t === 60000) expect(d.failed_60s).toBe(3);
      if (t === 600000) expect(d.proto_600s).toBe(4);
      expect(d.handshake).toBe(0);
    }
  });
  it("orders late arrivals within the watermark and cannot leak different futures through T", () => {
    function stream(future: number) {
      const s = setup();
      for (const r of [row(0), row(-601000), row(-10), row(0), row(future)])
        s.ingest(r, now + 1000);
      s.flush(now + 1000);
      expect(s.duplicates).toBe(1);
      return s.queue.entries[0]!.input;
    }
    expect(stream(10)).toEqual(stream(500));
    expect(stream(10).observation.data.src_2s).toBe(1);
  });
  it("isolates histories and identities by router and sensor", () => {
    const a = setup(),
      b = setup("other"),
      c = new Sensor("lab", "b", a.queue);
    for (const s of [a, b, c]) s.ingest(row(-601000), now);
    a.ingest(row(-1), now);
    for (const s of [a, b, c]) {
      s.ingest(row(0), now);
      s.flush(now);
    }
    const entries = [...a.queue.entries, ...b.queue.entries];
    expect(entries.map((x) => x.input.observation.data.src_2s)).toEqual([1, 0, 0]);
    expect(new Set(entries.map((x) => x.cursor)).size).toBe(3);
  });
  it("resumes independent consumers, reports eviction and expires evidence", () => {
    const s = setup(),
      q = s.queue;
    for (const t of [-601010, -10, -9]) s.ingest(row(t), now);
    s.flush(now);
    const a = q.read({ consumer_id: "a", limit: 1 }, now);
    expect(a).toEqual(q.read({ consumer_id: "b", limit: 1 }, now));
    expect(q.read({ consumer_id: "a", limit: 1 }, now).next_cursor).not.toBe(a.next_cursor);
    s.ingest(row(1), now + 1);
    s.flush(now + 1);
    expect(q.read({ cursor: a.next_cursor }, now + 1).gap).toBe(false);
    s.ingest(row(2), now + 2);
    s.flush(now + 2);
    expect(q.read({ cursor: a.next_cursor }, now + 2)).toMatchObject({ gap: true, dropped: 1 });
    expect(q.dropped).toBe(2);
    q.prune(now + 31000);
    expect(q.entries[0]?.evidence).toBeUndefined();
  });
  it("rejects partial evidence, predictions, late data and preserves external aliases", () => {
    for (const bad of [
      { ...row(0), resp_pkts: undefined },
      { verdict: "benign" },
      { ...row(0), missed_bytes: 1 },
    ]) {
      const s = setup();
      s.ingest(row(-601000), now);
      s.ingest(bad, now);
      s.flush(now);
      expect(s.lastError).toBe("PARTIAL_FLOW");
      expect(s.queue.eligible).toBe(0);
    }
    const s = setup("lab router");
    s.ingest(row(-601000), now);
    s.ingest(row(0), now);
    s.flush(now);
    expect(s.queue.entries[0]!.input.context.device).toBe("lab router");
    s.flush(now);
    s.ingest(row(-2), now);
    expect(s.lastError).toBe("LATE_RECORD");
    s.flush(now);
    s.flush(now - 1);
    expect(s.lastError).toBe("CLOCK_UNTRUSTED");
  });
  it("checks response and cross-window invariants", () => {
    const s = setup();
    s.ingest(row(-601000), now);
    s.ingest(row(0), now);
    s.flush(now);
    const r = s.queue.entries[0]!.input;
    for (const patch of [
      { response_seen: 1 },
      { service_60s: 1 },
      { proto_2s: 2 },
      { src_gap_ms: 0 },
      { extra: 1 },
    ]) {
      expect(
        request.safeParse({
          ...r,
          observation: { ...r.observation, data: { ...r.observation.data, ...patch } },
        }).success,
      ).toBe(false);
    }
  });
});

it("quarantines unmapped and ambiguous flows and only pairs in-domain", () => {
  const a = { device: "lab", address: "192.0.2.1", version: 10 as const, domain: 1 };
  const b = { ...a, domain: 2 },
    c = { ...a, domain: 3 };
  const coverage = new Coverage([a, b, c, { ...c, device: "other" }]);
  const r = {
    exporter: a.address,
    domain: 1,
    version: a.version,
    start: 1,
    end: 10,
    src: "192.0.2.2",
    dst: "198.51.100.1",
    srcPort: 42,
    dstPort: 53,
    protocol: 17,
    bytes: 50,
    packets: 1,
  };
  coverage.add(r, 0);
  const reverse = { ...r, src: r.dst, dst: r.src, srcPort: 53, dstPort: 42 };
  for (const domain of [2, 3, 4]) coverage.add({ ...reverse, domain }, 1);
  expect(coverage.quarantine).toEqual({ unknown: 1, ambiguous: 1 });
  expect(coverage.status(a, 2)?.candidate_pairs).toBe(0);
  coverage.add(reverse, 3);
  expect(coverage.status(a, 4)?.candidate_pairs).toBe(1);
  expect(coverage.status(b, 61000)?.evicted).toBe(1);
});
