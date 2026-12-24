import type { FlightEvent } from "../flight-recorder/model";

export function correlate(events: FlightEvent[], windowSeconds: number) {
  const ordered = [...events].sort((a, b) => a.at - b.at);
  const groups: { start: number; end: number; events: FlightEvent[] }[] = [];
  const counts = new Map<string, number>();
  for (const event of ordered) {
    const key = event.title.split(" · ")[0];
    counts.set(key, (counts.get(key) ?? 0) + 1);
    let g = groups.at(-1);
    if (!g || event.at - g.start > windowSeconds * 1000) {
      g = { start: event.at, end: event.at, events: [] };
      groups.push(g);
    }
    g.end = event.at;
    g.events.push(event);
  }
  return { recurring: [...counts].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]), groups };
}
