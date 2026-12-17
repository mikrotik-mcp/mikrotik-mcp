import { History, connection } from "../../src/veyr/protocol";
import { setTimeout as delay } from "node:timers/promises";
const base = connection.parse({
  ts: 1,
  duration: 0,
  proto: "tcp",
  uid: "test",
  "id.orig_h": "192.0.2.1",
  "id.resp_h": "198.51.100.1",
  "id.orig_p": 40101,
  "id.resp_p": 443,
  orig_ip_bytes: 40,
  resp_ip_bytes: 0,
  orig_pkts: 1,
  resp_pkts: 0,
  conn_state: "S0",
  missed_bytes: 0,
});
function report(samples: number[]) {
  samples.sort((a, b) => a - b);
  return [0.5, 0.95, 0.99].map((q) => Number(samples[Math.floor(q * samples.length)]!.toFixed(5)));
}
for (const rate of [100, 1000, 10000]) {
  const histories = [new History(100000), new History(100000)];
  const times: number[] = [],
    serialization: number[] = [],
    lag: number[] = [];
  const cpu = process.cpuUsage(),
    start = performance.now();
  for (let tick = 0; tick < 500; tick++) {
    const target = start + tick * 10;
    if (target > performance.now()) await delay(target - performance.now());
    lag.push(Math.max(0, performance.now() - target));
    for (let j = 0; j < rate / 100; j++) {
      const i = tick * (rate / 100) + j;
      const row = { ...base, uid: String(i), ts: 1000 + i / rate };
      const a = performance.now();
      const d = histories[i % 2]!.extract(row);
      const b = performance.now();
      JSON.stringify(d);
      serialization.push(performance.now() - b);
      times.push(b - a);
    }
  }
  const elapsed = performance.now() - start,
    c = process.cpuUsage(cpu);
  console.warn(
    JSON.stringify({
      rate,
      n: times.length,
      perSecond: Math.round((times.length * 1000) / elapsed),
      cpuPct: Math.round((c.user + c.system) / elapsed / 10),
      rssMiB: Math.round(process.memoryUsage().rss / 1048576),
      extractMs: report(times),
      serializeMs: report(serialization),
      lagMs: report(lag),
    }),
  );
}
