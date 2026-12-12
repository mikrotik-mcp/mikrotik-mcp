import type { DeviceConfig } from "../config";

export type EndpointTransport = "ssh" | "rest";
export interface EndpointConnection {
  host: string;
  port: number;
  transport: EndpointTransport;
}
export interface EndpointObservation extends EndpointConnection {
  checkedAt: number;
  error?: string;
}
export interface RememberedEndpoint extends EndpointConnection {
  expiresAt: number;
}
export const ENDPOINT_SUCCESS_TTL_MS = 5 * 60_000;
export interface DeviceEndpoints {
  primary: string;
  hosts: string[];
  connected: EndpointConnection[];
  observations: EndpointObservation[];
  remembered?: RememberedEndpoint[];
  /** When a command last returned from this router, on any address. */
  answeredAt?: number;
}

// Config-object identity isolates devices, drafts and configuration generations.
const states = new WeakMap<
  DeviceConfig,
  {
    live: Set<EndpointConnection>;
    observations: Map<string, EndpointObservation>;
    remembered: Map<string, RememberedEndpoint>;
    answeredAt?: number;
  }
>();
function state(dc: DeviceConfig) {
  let value = states.get(dc);
  if (!value) {
    value = { live: new Set(), observations: new Map(), remembered: new Map() };
    states.set(dc, value);
  }
  return value;
}

export function endpointAddress(host: string, port: number): string {
  return `${host.includes(":") ? `[${host}]` : host}:${port}`;
}

/** A live path takes precedence over the address used for the last successful SSH probe. */
export function managementEndpoint(
  host: string,
  port: number,
  endpoints: DeviceEndpoints | undefined,
  probedHost?: string,
): Pick<EndpointConnection, "host" | "port"> {
  return endpoints?.connected[0] ?? { host: probedHost ?? host, port };
}

/** Runtime observations, never credentials or a claim that every IP was tested. */
export function deviceEndpoints(dc: DeviceConfig): DeviceEndpoints | undefined {
  if (dc.mac) return undefined;
  const current = state(dc);
  return {
    primary: dc.host,
    hosts: [dc.host, ...(dc.fallbackHosts ?? [])],
    connected: Array.from(new Map([...current.live].map((c) => [JSON.stringify(c), c])).values()),
    observations: [...current.observations.values()],
    remembered: [...current.remembered.values()].filter((c) => c.expiresAt > Date.now()),
    answeredAt: current.answeredAt,
  };
}

/** A command returned from this router. An open session alone does not count. */
export function noteAnswered(dc: DeviceConfig): void {
  state(dc).answeredAt = Date.now();
}

// TCP samples guide dial order only. A successful probe is never an authenticated session.
const pathSamples = new WeakMap<
  DeviceConfig,
  Map<string, { at: number; rtt?: number; misses: number; successes: number }>
>();
const SAMPLE_TTL = 15_000;

export function noteSshProbe(dc: DeviceConfig, host: string, ms: number | null, at: number): void {
  if (!dc.fallbackHosts?.length || dc.mac || dc.jumpHost || dc.jumpVia) return;
  const samples = pathSamples.get(dc) ?? new Map();
  pathSamples.set(dc, samples);
  const last = samples.get(host);
  if (last && last.at >= at) return;
  const prev = last && at - last.at < SAMPLE_TTL ? last : undefined;
  samples.set(host, {
    at,
    misses: ms == null ? (prev?.misses ?? 0) + 1 : 0,
    successes: ms == null ? 0 : (prev?.successes ?? 0) + 1,
    rtt: ms == null || prev?.rtt == null ? (ms ?? undefined) : (prev.rtt * 2 + ms) / 3,
  });
}

export interface EndpointOptions {
  /** Evaluated at connect time, not at client construction. */
  hosts?: () => string[];
  staggerMs?: () => number;
  onAttempt?: (host: string, error?: string) => void;
  onConnected?: (host: string) => () => void;
}

/** Share selection across normal SSH, probes, bastions, SFTP and Safe Mode. */
export function endpointOptions(
  dc: DeviceConfig,
  transport: EndpointTransport,
  port: number,
): EndpointOptions {
  const current = state(dc);
  const key = (host: string) => `${transport}:${endpointAddress(host, port)}`;
  const service = `${transport}:${port}`;
  const sample = (host: string, now: number) => {
    if (transport !== "ssh" || port !== dc.port) return;
    const value = pathSamples.get(dc)?.get(host);
    return value && now - value.at < SAMPLE_TTL ? value : undefined;
  };
  // Each options object belongs to a client. Choose the delay alongside its ordered hosts.
  let stagger = 60;
  return {
    staggerMs: () => stagger,
    hosts: () => {
      const all = [dc.host, ...(dc.fallbackHosts ?? [])];
      if (all.length < 2) return all;
      const now = Date.now();
      const failed = (host: string) => {
        const last = current.observations.get(key(host));
        return !!last?.error && now - last.checkedAt < 30_000;
      };
      const connected = [...current.live].find(
        (c) =>
          c.transport === transport && c.port === port && all.includes(c.host) && !failed(c.host),
      );
      const remembered = current.remembered.get(service);
      const preferred =
        connected?.host ?? (remembered && remembered.expiresAt > now ? remembered.host : undefined);
      // A single missed sample or a few ms of jitter must not cause route flapping.
      const ranked = all.map((host) => ({ host, probe: sample(host, now), failed: failed(host) }));
      const priority = (row: (typeof ranked)[number]) =>
        row.failed
          ? 3
          : (row.probe?.misses ?? 0) >= 2
            ? 2
            : row.host === preferred || row.probe?.rtt != null
              ? 0
              : 1;
      ranked.sort(
        (a, b) =>
          priority(a) - priority(b) || Number(b.host === preferred) - Number(a.host === preferred),
      );
      const first = ranked[0]!;
      const best = ranked
        .filter((r) => !r.failed && (r.probe?.successes ?? 0) >= 2)
        .sort((a, b) => a.probe!.rtt! - b.probe!.rtt!)[0];
      if (best && first.probe?.rtt != null && best.probe!.rtt! + 15 < first.probe.rtt * 0.75) {
        ranked.splice(ranked.indexOf(best), 1);
        ranked.unshift(best);
      }
      const winner = ranked[0]!;
      // Avoid speculative logins to consistently dead paths during a healthy WAN handshake.
      stagger =
        winner.probe?.rtt != null && ranked.slice(1).every((r) => priority(r) >= 2)
          ? Math.min(1200, Math.max(250, winner.probe.rtt * 12))
          : winner.host === preferred
            ? 250
            : 60;
      return ranked.map((r) => r.host);
    },
    onAttempt: (host, error) => {
      if (error && current.remembered.get(service)?.host === host) {
        current.remembered.delete(service);
      }
      current.observations.set(key(host), {
        host,
        port,
        transport,
        checkedAt: Date.now(),
        ...(error ? { error } : {}),
      });
    },
    onConnected: (host) => {
      const connection = { host, port, transport };
      current.observations.set(key(host), { ...connection, checkedAt: Date.now() });
      current.remembered.set(service, {
        ...connection,
        expiresAt: Date.now() + ENDPOINT_SUCCESS_TTL_MS,
      });
      current.live.add(connection);
      return () => {
        current.live.delete(connection);
      };
    },
  };
}
