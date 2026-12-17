import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { getConfig, onConfigChanged, tryResolveDeviceName } from "../core/runtime";
import { getFlowCollector } from "../flows/collector";
import { Queue, Sensor } from "./pipeline";
import { id, version } from "./protocol";

import { Coverage } from "./coverage";
let coverage: Coverage | undefined;
let unsubscribe: (() => void) | undefined;
const queues = new Map<string, Queue>();
const sensors: Sensor[] = [];
let generation = 0;
let initialized = false;
// Poll a fixed, operator-owned path. Neither the device argument nor an HTTP
// parameter can select a file. Reopen to detect replacement and recover.
async function follow(sensor: Sensor, epoch: number) {
  let offset = 0,
    inode = "",
    tail = "";
  let discard = false;
  const buffer = Buffer.alloc(262144);
  for (;;) {
    if (epoch !== generation) return;
    try {
      const f = await open(
        join(homedir(), ".mikrotik-mcp", "veyr", `${sensor.domain}.jsonl`),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      try {
        const stat = await f.stat();
        if (!stat.isFile() || (stat.mode & 0o022) !== 0) throw new Error("Unsafe sensor file");
        const key = `${stat.dev}/${stat.ino}`;
        if (key !== inode || stat.size < offset) {
          if (inode) sensor.reset("ROTATED");
          inode = key;
          discard = false;
          tail = "";
          offset = 0;
        }
        const { bytesRead } = await f.read(buffer, 0, buffer.length, offset);
        if (epoch !== generation) return;
        offset += bytesRead;
        const lines = (tail + buffer.toString("utf8", 0, bytesRead)).split("\n");
        tail = lines.pop()!;
        if (discard && lines.length) {
          lines.shift();
          discard = false;
        }
        const now = Date.now();
        for (const line of lines) {
          try {
            sensor.ingest(line.length <= 8192 ? JSON.parse(line) : null, now);
          } catch {
            sensor.ingest(null, now);
          }
        }
        if (tail.length > 8192) {
          sensor.reset("OVERSIZE");
          discard = true;
          tail = "";
        }
        if (offset >= stat.size) sensor.flush(now);
        else sensor.queue.prune(now);
      } finally {
        await f.close();
      }
    } catch {
      if (sensor.lastError !== "SENSOR_UNAVAILABLE") sensor.reset("SENSOR_UNAVAILABLE");
      sensor.queue.prune(Date.now());
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 200).unref());
  }
}
export function startVeyr() {
  if (initialized) return;
  initialized = true;
  const cfg = getConfig().veyr;
  if (!cfg?.enabled) return;
  coverage = new Coverage(cfg.exporters);
  unsubscribe = getFlowCollector().subscribe((batch) => {
    const now = Date.now();
    for (const r of batch) coverage?.add(r, now);
  });
  for (const { device, domain } of cfg.sensors) {
    if (tryResolveDeviceName(device) !== device) continue;
    const queue = queues.get(device) ?? new Queue(cfg);
    queues.set(device, queue);
    const sensor = new Sensor(device, domain, queue);
    sensors.push(sensor);
    void follow(sensor, generation);
  }
}
onConfigChanged(() => {
  generation++;
  unsubscribe?.();
  unsubscribe = undefined;
  coverage = undefined;
  initialized = false;
  queues.clear();
  sensors.length = 0;
  startVeyr();
});
export function queueFor(device: string) {
  startVeyr();
  return queues.get(device);
}
export function health(device: string) {
  const q = queueFor(device),
    cfg = getConfig().veyr;
  const mappings = cfg?.enabled ? cfg.exporters : [];
  const flows = getFlowCollector().stats().exporterHealth;
  const exporters = mappings
    .filter((m) => m.device === device)
    .map((m) => {
      const ambiguous =
        mappings.filter(
          (x) => x.address === m.address && x.domain === m.domain && x.version === m.version,
        ).length !== 1;
      const f = ambiguous
        ? undefined
        : flows.find(
            (x) => x.exporter === m.address && x.version === m.version && x.domain === m.domain,
          );
      return {
        domain: m.domain,
        version: m.version,
        status: ambiguous ? "AMBIGUOUS_DEVICE" : !f || f.stale ? "NO_EXPORTER" : "PARTIAL_FLOW",
        unsupported: f?.records,
        correlation: coverage?.status(m),
        sequenceGaps: f?.sequenceGaps,
        reordered: f?.reordered,
        templateChanges: f?.templateChanges,
      };
    });
  const sources = sensors.filter((s) => s.device === device).map((s) => s.status());
  q?.prune(Date.now());
  const latest = q?.entries.at(-1)?.input.observation;
  const reason = !cfg?.enabled
    ? "DISABLED"
    : !q
      ? "NO_SENSOR"
      : latest
        ? "OBSERVATION_AVAILABLE"
        : sources[0]?.lastError || "NO_ELIGIBLE_CONNECTION";
  return {
    device,
    version,
    requires_alias_adapter: !id.safeParse(device).success,
    reason,
    exporters,
    sources,
    eligible: q?.eligible ?? 0,
    depth: q?.entries.length ?? 0,
    capacity: q?.config.queueSize ?? 0,
    consumers: q?.consumers.size ?? 0,
    recent_count:
      q?.entries.filter((e) => Date.now() - e.input.observation.at_ms <= 10000).length ?? 0,
    dropped: q?.dropped ?? 0,
    expired: q?.expired ?? 0,
    lastAt: latest?.at_ms,
    clock_offset_ms: null,
    sampling: "unverified",
    visibility: "sensor segment only",
    inference: "external",
  };
}
