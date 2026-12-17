import { availableParallelism, cpus, freemem, loadavg, totalmem } from "node:os";
import { readFileSync } from "node:fs";

const MiB = 1024 ** 2;
type Host = { cores: number; idle: number; available: number; total: number };

function linux(path: string) {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return "";
  }
}

// Darwin's free pages exclude the filesystem cache. Count only part of the pageable
// file-backed pages, and only at normal pressure. No shell or system utilities.
let macCache: (() => number) | undefined;
if (process.platform === "darwin" && process.versions.bun) {
  void import("bun:ffi")
    .then(({ dlopen }) => {
      const { symbols } = dlopen("/usr/lib/libSystem.B.dylib", {
        sysctlbyname: { args: ["ptr", "ptr", "ptr", "ptr", "usize"], returns: "i32" },
      });

      function read(name: string) {
        const value = new BigUint64Array(1);
        const size = new BigUint64Array([8n]);
        return symbols.sysctlbyname(Buffer.from(`${name}\0`), value, size, null, 0) === 0
          ? Number(value[0])
          : 0;
      }

      const page = read("hw.pagesize");
      macCache = () =>
        read("kern.memorystatus_vm_pressure_level") === 1
          ? Math.floor(read("vm.page_pageable_external_count") * page * 0.65)
          : 0;
    })
    .catch(() => {
      /* Keep the conservative free-page estimate. */
    });
}

let previous: { at: number; idle: number; ticks: number; host: Host } | undefined;

export function sampleHost(): Host {
  const at = performance.now();
  if (previous && at - previous.at < 750) return previous.host;
  let cores = availableParallelism(),
    total = totalmem(),
    available = freemem();
  if (process.platform === "linux") {
    const kb = Number(linux("/proc/meminfo").match(/MemAvailable:\s+(\d+)/)?.[1]);
    if (kb > 0) available = kb * 1024;
    const max = Number(linux("/sys/fs/cgroup/memory.max"));
    if (max > 0) {
      total = Math.min(total, max);
      available = Math.min(
        available,
        Math.max(0, max - Number(linux("/sys/fs/cgroup/memory.current"))),
      );
    }
    const [quota, period] = linux("/sys/fs/cgroup/cpu.max").split(" ").map(Number);
    if (quota > 0 && period > 0) cores = Math.min(cores, Math.max(1, Math.floor(quota / period)));
  } else if (macCache) available += macCache();

  let ticks = 0,
    idle = 0;
  for (const { times } of cpus()) {
    ticks += times.user + times.nice + times.sys + times.idle + times.irq;
    idle += times.idle;
  }
  const free =
    previous && ticks > previous.ticks
      ? (cores * (idle - previous.idle)) / (ticks - previous.ticks)
      : cores - loadavg()[0];
  const host = {
    cores,
    total,
    available: Math.min(total, available),
    idle: Math.max(0, Math.min(cores, free)),
  };
  previous = { at, ticks, idle, host };
  return host;
}

export type PoolLoad = {
  limit: number;
  busy: number;
  warm: number;
  loadingBytes: number;
  modelBytes: number;
  ramMB: number;
  rss: number;
};

/** Additional batches that can start now. Keep one core and some RAM for interactive work. */
export function capacity(host: Host, pool: PoolLoad) {
  const reserve = Math.max(512 * MiB, Math.min(2048 * MiB, host.total / 10));
  const processRoom = pool.ramMB ? pool.ramMB * MiB - pool.rss : Infinity;
  const room = Math.min(host.available - reserve, processRoom) - pool.loadingBytes;
  const memory = room <= 0 ? 0 : pool.warm + Math.floor(room / pool.modelBytes);
  const cpu = Math.min(host.cores - 1 - pool.busy, Math.floor(host.idle) - 1);
  // One serial batch can still progress on small hosts. The configured process
  // budget remains enforced independently by the worker admission check.
  return Math.max(pool.busy ? 0 : 1, Math.min(pool.limit - pool.busy, cpu, memory));
}
