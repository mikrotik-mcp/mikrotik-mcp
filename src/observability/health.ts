/**
 * Device connectivity health checks for the dashboard.
 *
 * Periodically opens a short-lived SSH connection to each configured device and
 * caches a {@link DeviceStatus} (reachable? latency? identity/version?). The
 * dashboard's `/api/devices` reads the cache; the SPA renders it as a live
 * connectivity graph + status table. Probes are best-effort and never throw.
 *
 * Only started when the dashboard is enabled, so the SSH client (and `ssh2`) is
 * never exercised by the offline test runner.
 */
import { publishLiveEvent } from "../core/live-events";
import type { DeviceConfig } from "../config";
import { deviceEndpoints } from "../core/device-endpoints";
import { getConfig, onConfigChanged } from "../core/runtime";
import { parseDisks, parseKeyValues, parseSystemResource } from "../core/routeros-parse";
import type { RouterDisk } from "../core/routeros-parse";
import { createDeviceClient } from "../core/transport";
import { logger } from "../logger";
import { emitAlertEvent } from "../alerts/engine";
import { logError } from "./http-error";
import { parseNeighbors } from "./topology";
import type { Neighbor } from "./topology";

/** Log tag for health-probe diagnostics. */
const LOG_TAG = "mikrotik-mcp";

export interface DeviceStatus {
  /** true = reachable, false = unreachable, null = not probed yet. */
  reachable: boolean | null;
  /** Epoch ms of the last probe, or null. */
  checkedAt: number | null;
  /** Round-trip of the probe (connect + identity), ms, when reachable. */
  latencyMs: number | null;
  /** RouterOS identity name, when reachable. */
  identity?: string;
  /** RouterOS version, when reachable. */
  version?: string;
  /** Failure reason, when unreachable. */
  error?: string;
  /** Address that authenticated during this probe (not a persistent connection). */
  connectedHost?: string;
  // ── live system info (from `/system resource print`, when reachable) ──
  /** Board / model name. */
  boardName?: string;
  /** CPU architecture. */
  architecture?: string;
  /** Number of CPU cores. */
  cpuCount?: number;
  /** Current CPU load, percent 0–100. */
  cpuLoad?: number;
  /** Free RAM, bytes. */
  freeMemory?: number;
  /** Total RAM, bytes. */
  totalMemory?: number;
  /** Used RAM, percent 0–100. */
  memUsedPct?: number;
  /** Free disk (HDD) space, bytes. */
  freeHdd?: number;
  /** Total disk (HDD) space, bytes. */
  totalHdd?: number;
  /** Used disk, percent 0–100. */
  hddUsedPct?: number;
  /**
   * Attached external disks (`/disk print detail`) — USB/NVMe storage that the
   * internal `total-hdd-space` figure does NOT include. Empty when none.
   */
  disks?: RouterDisk[];
  /** Human uptime string (e.g. `1w2d3h`). */
  uptime?: string;
}

/** One sampled point of a device's health, for the realtime sparkline charts. */
export interface MetricSample {
  ts: number;
  cpuLoad: number | null;
  memUsedPct: number | null;
  hddUsedPct: number | null;
  latencyMs: number | null;
}

/** How many samples to keep per device (≈ last 30 min at a 30s cadence). */
const HISTORY_CAP = 60;

const statuses = new Map<string, DeviceStatus>();
const histories = new Map<string, MetricSample[]>();
const neighbors = new Map<string, Neighbor[]>();
let timer: ReturnType<typeof setInterval> | null = null;
/** Routers with a probe still running. A slow router never delays the others. */
const probing = new Set<string>();

/** A probe waits at least this long: some routers need about 10 s to open SSH. */
const PROBE_MIN_TIMEOUT_MS = 15_000;

const UNKNOWN: DeviceStatus = { reachable: null, checkedAt: null, latencyMs: null };

// Probe errors reach HTTP, WebSocket and alert subscribers. Only expose known categories.
function publicProbeFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (/timed?\s*out|timeout|ETIMEDOUT/i.test(message)) return "connection timed out";
  if (/authentication|permission denied|access denied/i.test(message))
    return "authentication failed";
  if (/ECONNREFUSED|connection refused/i.test(message)) return "connection refused";
  if (/unreachable|ENETUNREACH|EHOSTUNREACH/i.test(message)) return "device unreachable";
  return "device probe failed";
}

/**
 * A probe opens its own connection, so it can fail while tool calls still work.
 * A command that returned after the probe shows the router is reachable. An open
 * session does not: a session can open and then never answer.
 */
function withSessionEvidence(status: DeviceStatus, dc: DeviceConfig): DeviceStatus {
  const answeredAt = deviceEndpoints(dc)?.answeredAt ?? 0;
  if (status.reachable !== false || answeredAt <= (status.checkedAt ?? 0)) return status;
  return { ...status, reachable: true, error: undefined, checkedAt: answeredAt };
}

/** The most recent probe result for a device (UNKNOWN until first probe, or while disabled). */
export function getDeviceStatus(name: string): DeviceStatus {
  const dc = getConfig()?.devices?.[name];
  if (dc?.disabled) return UNKNOWN;
  const status = statuses.get(name) ?? UNKNOWN;
  return dc ? withSessionEvidence(status, dc) : status;
}

/** The neighbours (`/ip neighbor`) most recently discovered from a device. */
export function getDeviceNeighbors(name: string): Neighbor[] {
  if (getConfig()?.devices?.[name]?.disabled) return [];
  return neighbors.get(name) ?? [];
}

/** The rolling health-metric history for a device (oldest → newest). */
export function getDeviceHistory(name: string): MetricSample[] {
  return histories.get(name) ?? [];
}

function pushHistory(name: string, sample: MetricSample): void {
  const arr = histories.get(name) ?? [];
  arr.push(sample);
  if (arr.length > HISTORY_CAP) arr.splice(0, arr.length - HISTORY_CAP);
  histories.set(name, arr);
}

/** Probe one device once and cache the result. */
export async function probeDevice(
  name: string,
  dc: DeviceConfig,
  devices?: Record<string, DeviceConfig>,
): Promise<DeviceStatus> {
  // MAC-Telnet devices ARE probed (so CPU/memory/disk health is collected for
  // them too), but a MAC-Telnet login is a slow ~30s console negotiation and the
  // device serves one session at a time — so `probeAll` throttles them to a long
  // interval (MAC_PROBE_INTERVAL_MS) to avoid contending with real tool calls.
  // SSH devices are cheap and probed every cycle.
  // Pick the transport by config (SSH or MAC-Telnet). The probe waits at least as
  // long as a tool call does: a shorter limit marks a slow router offline while
  // tool calls to it still work.
  const client = createDeviceClient(
    {
      ...dc,
      timeoutMs: Math.max(dc.timeoutMs ?? 10_000, PROBE_MIN_TIMEOUT_MS),
    },
    devices,
    dc,
  );
  const t0 = Date.now();
  let status: DeviceStatus;
  try {
    const ok = await client.connect();
    if (!ok) {
      status = {
        reachable: false,
        checkedAt: Date.now(),
        latencyMs: null,
        error: publicProbeFailure(client.lastError),
      };
    } else {
      // Fetch the system resource dump FIRST — it carries the metrics this card
      // exists to show (cpu / memory / disk / version / uptime). Doing it as the
      // primary command (rather than after identity) means a fragile transport
      // that only reliably serves the first request per connection still yields
      // the health data; identity is a nice-to-have fetched best-effort below.
      const rawResource = await client.run("/system resource print");
      const checkedAt = Date.now();
      const latencyMs = checkedAt - t0;
      const sys = parseSystemResource(rawResource);

      if (!sys) {
        // Reachable, but the resource dump came back empty/unparseable. Surface
        // the raw output (trimmed) once per probe so this is diagnosable instead
        // of silently showing blank gauges forever.
        logger.warn(
          `[${LOG_TAG}] '${name}' is reachable but '/system resource print' returned no ` +
            `parseable metrics. Raw output: ${JSON.stringify(rawResource.slice(0, 200))}`,
        );
      }

      // Identity is secondary: never let it fail the probe or zero the metrics.
      let identity: string | undefined;
      try {
        identity = parseKeyValues(await client.run("/system identity print")).name || undefined;
      } catch {
        /* identity is optional — the device name from config is the fallback */
      }

      status = {
        reachable: true,
        connectedHost: client.connectedHost,
        checkedAt,
        latencyMs,
        identity,
        version: sys?.version,
        boardName: sys?.boardName,
        architecture: sys?.architecture,
        cpuCount: sys?.cpuCount,
        cpuLoad: sys?.cpuLoad,
        freeMemory: sys?.freeMemory,
        totalMemory: sys?.totalMemory,
        memUsedPct: sys?.memUsedPct,
        freeHdd: sys?.freeHdd,
        totalHdd: sys?.totalHdd,
        hddUsedPct: sys?.hddUsedPct,
        uptime: sys?.uptime,
        error: sys ? undefined : "reachable, but no system metrics returned",
      };
      pushHistory(name, {
        ts: checkedAt,
        cpuLoad: sys?.cpuLoad ?? null,
        memUsedPct: sys?.memUsedPct ?? null,
        hddUsedPct: sys?.hddUsedPct ?? null,
        latencyMs,
      });
      // Reuse the open connection to read this device's MNDP/CDP/LLDP neighbour
      // cache for the live topology map. Best-effort: a failure here must never
      // demote an otherwise-healthy device, so it's caught and the prior list is
      // kept (clearing on a transient error would make the map flicker).
      try {
        neighbors.set(name, parseNeighbors(await client.run("/ip neighbor print detail")));
      } catch {
        /* keep the last known neighbour list */
      }
      // External storage: `/system resource` reports only the internal flash, so
      // read `/disk` for any attached USB/NVMe. Best-effort — a device with no
      // `/disk` support (older ROS) or none attached just yields an empty list.
      try {
        status.disks = parseDisks(await client.run("/disk print detail"));
      } catch {
        /* no disk subsystem / none attached — leave undefined */
      }
    }
  } catch (e) {
    logger.debug(`Device probe for ${name} failed: ${logError(e)}`);
    status = {
      reachable: false,
      checkedAt: Date.now(),
      latencyMs: null,
      error: publicProbeFailure(e),
    };
  } finally {
    client.disconnect();
  }
  // Emit only on a TRANSITION, never on every probe. The alert engine has its
  // own dedup, but feeding it one "still offline" event per cycle would make
  // every `for` window trivially satisfied and defeat the point of the setting.
  const previous = statuses.get(name)?.reachable ?? null;
  status = withSessionEvidence(status, dc);
  statuses.set(name, status);
  publishLiveEvent({ kind: "health", device: name });
  if (previous !== null && previous !== status.reachable) {
    emitAlertEvent({
      kind: "device_state",
      to: status.reachable ? "online" : "offline",
      device: name,
      detail: status.reachable
        ? `Reachable again${status.latencyMs != null ? ` (${status.latencyMs}ms)` : ""}`
        : (status.error ?? "unreachable"),
    });
  }
  return status;
}

/** How often MAC-Telnet devices are background-probed (vs every cycle for SSH).
 * A MAC-Telnet login is slow and serializes with tool calls, so we keep it rare. */
const MAC_PROBE_INTERVAL_MS = 5 * 60_000;
const lastMacProbe = new Map<string, number>();

/** Probe every enabled configured device concurrently. A router still being probed is skipped. */
export async function probeAll(): Promise<void> {
  const cfg = getConfig();
  const now = Date.now();
  await Promise.all(
    Object.entries(cfg.devices).map(async ([name, dc]) => {
      if (dc.disabled) {
        statuses.delete(name);
        return;
      }
      if (probing.has(name)) return;
      // Throttle the expensive MAC-Telnet probe so it can't monopolise the
      // device's single session and starve real tool calls.
      if (dc.mac) {
        if (now - (lastMacProbe.get(name) ?? 0) < MAC_PROBE_INTERVAL_MS) return;
        lastMacProbe.set(name, now);
      }
      probing.add(name);
      try {
        await probeDevice(name, dc);
      } catch {
        /* probeDevice never throws, but stay defensive */
      } finally {
        probing.delete(name);
      }
    }),
  );
}

const knownDisabled = new Map<string, boolean>();
onConfigChanged(() => {
  const devices = getConfig()?.devices ?? {};
  for (const name of Array.from(knownDisabled.keys())) {
    if (!(name in devices)) {
      knownDisabled.delete(name);
    }
  }
  for (const [name, dc] of Object.entries(devices)) {
    const wasDisabled = knownDisabled.get(name);
    const isDisabled = !!dc.disabled;
    knownDisabled.set(name, isDisabled);
    if (isDisabled) {
      statuses.delete(name);
    } else if (wasDisabled === true && timer && !probing.has(name)) {
      probing.add(name);
      void probeDevice(name, dc)
        .catch(() => {})
        .finally(() => probing.delete(name));
    }
  }
});

/** Start periodic health checks (one immediate pass, then every `intervalMs`). */
export function startHealthChecks(intervalMs = 30_000): void {
  void probeAll();
  timer = setInterval(() => void probeAll(), intervalMs);
}

/** Stop periodic health checks. */
export function stopHealthChecks(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
