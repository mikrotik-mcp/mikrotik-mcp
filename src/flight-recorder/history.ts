import type { FlightSample } from "./model";

export function observations(s: FlightSample) {
  return [
    ...s.interfaces.map((i) => JSON.stringify(["link", i.name, i.running])),
    ...Object.entries(s.inventory ?? {}).flatMap(([kind, list]) =>
      list.map((row) =>
        JSON.stringify([
          kind,
          ...Object.entries(row)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => `${k}=${v}`),
        ]),
      ),
    ),
  ];
}
export function history(samples: FlightSample[], from: number, to: number, query = "") {
  if (from > to) throw new Error("Start must precede end");
  const frames = samples
    .filter((s) => s.finishedAt <= to)
    .sort((a, b) => a.finishedAt - b.finishedAt);
  const start = frames.findLast((s) => s.finishedAt <= from);
  const selected = frames.filter((s) => s === start || s.finishedAt > from);
  let previous = new Set<string>();
  return {
    baseline: start?.finishedAt ?? null,
    timeline: selected.map((s) => {
      const current = new Set(
        observations(s).filter((line) => line.toLowerCase().includes(query.toLowerCase())),
      );
      const change = {
        at: s.finishedAt,
        gaps: s.gaps,
        reachable: s.reachable,
        cpu: s.cpu,
        memory: s.memory,
        observed: [...current].filter((k) => !previous.has(k)),
        noLongerObserved: [...previous].filter((k) => !current.has(k)),
      };
      previous = current;
      return change;
    }),
  };
}
