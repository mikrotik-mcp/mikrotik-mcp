/** Offline paired retrieval benchmark. Synthetic data only. No router config or provider keys. */
import { strict as assert } from "node:assert";
import { MikrotikConfigSchema } from "../src/config";
import { setConfig } from "../src/core/runtime";
import { installed, release } from "../src/embeddings/runtime";
import { openSqliteStore } from "../src/observability/store";
import { buildEvent } from "../src/observability/event";

const documents = [
  ["set_wireguard_mtu", "Reduce tunnel MTU after fragmentation"],
  ["check_wireguard_mtu", "WireGuard peer path packet size verification"],
  ["list_wireguard_peers", "Handshake age and traffic"],
  ["get_dns", "DNS resolver timeout, cache misses"],
  ["check_dns_resolution", "Failed hostname lookup due to unknown host"],
  ["get_link", "ether3 lost carrier after uplink failure"],
  ["get_bgp", "BGP session dropped after hold time expired"],
  ["get_routes", "Default route missing after uplink change"],
  ["renew_certificate", "Certificate expiry for VPN server"],
  ["get_dhcp", "Address pool exhausted on guest VLAN"],
  ["list_firewall", "Drop invalid inbound connections"],
  ["get_cpu", "High processor load after traffic spike"],
  ["list_queues", "Upload speed cap on guest subnet"],
  ["read_logs", "Repeated failed login attempts"],
  ["get_storage", "Flash storage nearly full"],
  ["read_vlan", "Guest bridge tag mismatch"],
];
const questions: [string, number[]][] = [
  ["wireguard packet fragmentation", [0, 1]],
  ["DNS lookup failed", [3, 4]],
  ["ether3 link down", [5]],
  ["BGP session timeout", [6]],
  ["guest address shortage", [9]],
  ["expired VPN certificate", [8]],
  ["مشکل اندازه بسته در تونل", [0, 1]],
  ["اختلال در تبدیل نام دامنه", [3, 4]],
  ["فضای ذخیره سازی پر شده", [14]],
  ["قطع ارتباط پورت شبکه", [5]],
  ["محدودیت سرعت آپلود", [12]],
  ["مصرف بالای پردازنده", [11]],
];
const profile = process.argv.includes("--bge") ? "bge" : "mini";
assert(
  installed(profile) && installed("rerank"),
  `Install ${profile} and rerank with the Memory model manager first.`,
);
setConfig(
  MikrotikConfigSchema.parse({
    memory: { enabled: true, engine: { profile, mode: "hybrid", minimumSimilarity: 0.35 } },
  }),
);
const store = await openSqliteStore(":memory:");
const index = store.operations!.index;
const events = documents.map(([tool, output], i) =>
  buildEvent(
    {
      ts: i,
      device: "lab",
      tool,
      title: tool,
      risk: "READ",
      args: {},
      durationMs: 1,
      isError: false,
      hasStructured: false,
      output,
    },
    String(i),
    { captureBody: true, maxBodyBytes: 1024 },
  ),
);
for (const event of events) store.insert(event);
try {
  const warm = await index.search(events, "wireguard tunnel", true);
  assert.equal(warm.coverage.vectors, events.length, warm.coverage.fallback);
  assert(warm.reranked, "Local reranker unavailable");
  for (const lang of ["en", "fa"]) {
    for (const stage of ["before", "after"] as const) {
      const samples: {
        r5: number;
        r10: number;
        mrr: number;
        ndcg10: number;
        latency: number;
        reranked: boolean;
      }[] = [];
      for (const [query, relevant] of questions) {
        if (/\p{Script=Arabic}/u.test(query) !== (lang === "fa")) continue;
        const start = performance.now();
        const result = await index.search(events, query, true, stage);
        assert.equal(result.coverage.cached, events.length);
        assert(!result.coverage.fallback);
        const ranks = relevant.map((id) => result.ids.indexOf(String(id)) + 1).filter(Boolean);
        const recall = (n: number) => ranks.filter((r) => r <= n).length / relevant.length;
        const gain = (rank: number) => 1 / Math.log2(1 + rank);
        const ideal = relevant.reduce((sum, _, i) => sum + gain(i + 1), 0);
        samples.push({
          r5: recall(5),
          r10: recall(10),
          mrr: ranks.length ? 1 / Math.min(...ranks) : 0,
          ndcg10: ranks.filter((r) => r <= 10).reduce((s, r) => s + gain(r), 0) / ideal,
          latency: performance.now() - start,
          reranked: result.reranked,
        });
      }
      const mean = (key: "r5" | "r10" | "mrr" | "ndcg10") =>
        Number((samples.reduce((s, r) => s + r[key], 0) / samples.length).toFixed(3));
      const times = samples.map((r) => r.latency).sort((a, b) => a - b);
      process.stdout.write(
        `${JSON.stringify({
          profile,
          lang,
          stage,
          queries: samples.length,
          reranked: samples.filter((s) => s.reranked).length,
          recall5: mean("r5"),
          recall10: mean("r10"),
          mrr: mean("mrr"),
          ndcg10: mean("ndcg10"),
          p95ms: Math.round(times[Math.ceil(times.length * 0.95) - 1]),
          rssMiB: Math.round(process.memoryUsage().rss / 1048576),
        })}\n`,
      );
    }
  }
  store.delete(["0"]);
  store.insert(events[0]);
  const next = await index.search(events, "device", true);
  assert.equal(next.coverage.cached, events.length - 1);
} finally {
  store.close();
  release(profile);
  release("rerank");
}
