interface Entry {
  tool: string;
  device: string;
  agent: string;
  at: number;
  write: boolean;
  phase: () => string;
}
const calls = new Map<string, Entry>();
/** In-process metadata only. Never retain an argument, session token or approval text. */
export function trackCall(id: string, entry: Entry) {
  calls.set(id, entry);
  return () => calls.delete(id);
}
export function activity(now = Date.now()) {
  return Array.from(calls.values())
    .slice(-250)
    .map(({ phase, ...c }) => ({ ...c, phase: phase(), durationMs: Math.max(0, now - c.at) }));
}
