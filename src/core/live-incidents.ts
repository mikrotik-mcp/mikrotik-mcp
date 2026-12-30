import type { LiveEvent } from "./live-events";

export type RecordedEvent = { sequence: number; at: number; event: LiveEvent };

export function incidentSignal(e: LiveEvent) {
  switch (e.kind) {
    case "reachability":
      return { signal: e.kind, open: e.state === "offline" };
    case "drift":
      return { signal: e.kind, open: e.state === "detected" };
    case "alert":
      return { signal: e.kind, name: e.ruleId, open: e.state === "fire" };
    case "link":
      return { signal: e.kind, name: e.name, open: e.state === "down" };
  }
}

interface Incident {
  device?: string;
  signal: string;
  name?: string;
  openedBy: number;
  closedBy?: number;
  durationMs?: number;
  precedingChange?: { sequence: number; tool: string; elapsedMs: number };
}

// Rebuild from the visible window so scope narrowing also removes old correlations.
export function correlateIncidents(entries: RecordedEvent[]): Incident[] {
  const incidents: Incident[] = [];
  const active = new Map<string, { incident: Incident; at: number }>();
  const writes = new Map<string, { sequence: number; at: number; tool: string }>();
  for (const { event, sequence, at } of entries) {
    const { device } = event;
    if (event.kind === "tool" && event.risk !== "READ" && event.ok && device)
      writes.set(device, { sequence, at, tool: event.tool });
    const signal = incidentSignal(event);
    if (!signal) continue;
    const key = JSON.stringify([device, signal.signal, signal.name]);
    const current = active.get(key);
    if (!signal.open) {
      if (current) {
        current.incident.closedBy = sequence;
        current.incident.durationMs = Math.max(0, at - current.at);
        active.delete(key);
      }
    } else if (!current) {
      const incident: Incident = {
        device,
        signal: signal.signal,
        name: signal.name,
        openedBy: sequence,
      };
      const write = device && writes.get(device);
      if (write && at >= write.at && at - write.at <= 300_000) {
        incident.precedingChange = {
          sequence: write.sequence,
          tool: write.tool,
          elapsedMs: at - write.at,
        };
      }
      active.set(key, { incident, at });
      incidents.push(incident);
    }
  }
  return incidents;
}
