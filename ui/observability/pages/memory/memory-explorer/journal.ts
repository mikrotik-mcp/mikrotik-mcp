import { palette } from "./graph";
import type { MemoryEvent } from "./shared";

export type Legend = { key: string; label: string; count: number; color: string };
export type Entry = { event: MemoryEvent; project: Legend; type: Legend };
export type Day = {
  stamp: number;
  count: number;
  distribution: Map<Legend, number>;
  entries: Entry[];
};
export type Row =
  | { kind: "date"; day: Day }
  | { kind: "event"; entry: Entry }
  | { kind: "group"; first: Entry; last: Entry; count: number; open: boolean };

const other = "";
// The journal retains up to twelve named lanes, plus an unassigned lane.
const laneColors = [...palette, "var(--brand)", "var(--success)"];
const typeColors = new Map([
  ["fact", "var(--brand)"],
  ["lesson", "var(--success)"],
  ["goal", "var(--warning)"],
  ["decision", "var(--entity-3)"],
  ["activity", "var(--entity-6)"],
]);
const projectLabel = (key: string) =>
  key ? key.replace(/(^|\s)\S/g, (part) => part.toUpperCase()) : "Other";
const keyOf = (name: string) => name.toLowerCase();
function frequencies(keys: string[]) {
  const counts = new Map<string, number>();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

export function journalTypes(events: MemoryEvent[]) {
  return frequencies(events.map((e) => e.event_type)).map(([key, count], i) => ({
    key,
    label: key,
    count,
    color: typeColors.get(key) ?? palette[i % palette.length],
  }));
}

/** Rank projects once for the full snapshot so filtering cannot change lane colours. */
export function journalIndex(events: MemoryEvent[]) {
  const mentions = frequencies(events.flatMap((e) => e.top_entities.map((t) => keyOf(t.name))));
  const projects = new Set(
    mentions
      .filter(
        ([name, count]) =>
          count >= 3 &&
          name.length >= 4 &&
          name.length <= 30 &&
          /\p{L}/u.test(name) &&
          !/[.\\/]/.test(name),
      )
      .slice(0, laneColors.length)
      .map(([name]) => name),
  );
  const assignments = events.map((event) => {
    const direct = event.top_entities.find((t) => projects.has(keyOf(t.name)));
    if (direct) return keyOf(direct.name);
    const text = event.content.toLowerCase();
    for (const project of projects) if (text.includes(project)) return project;
    return other;
  });
  const lanes = frequencies(assignments)
    .sort(([a], [b]) => Number(a === other) - Number(b === other))
    .map(([key, count], i) => ({
      key,
      label: projectLabel(key),
      count,
      color: key === other ? "var(--muted-foreground)" : laneColors[i],
    }));
  const types = journalTypes(events);
  const laneByKey = new Map(lanes.map((item) => [item.key, item]));
  const typeByKey = new Map(types.map((item) => [item.key, item]));
  const days: Day[] = [];
  events.forEach((event, i) => {
    const stamp = new Date(event.timestamp * 1000).setHours(0, 0, 0, 0);
    if (days.at(-1)?.stamp !== stamp)
      days.push({ stamp, count: 0, distribution: new Map(), entries: [] });
    const day = days.at(-1)!;
    const project = laneByKey.get(assignments[i])!;
    day.entries.push({ event, project, type: typeByKey.get(event.event_type)! });
    day.distribution.set(project, (day.distribution.get(project) ?? 0) + 1);
    day.count++;
  });
  return { lanes, types, days };
}

/** Keep date anchors even if a day's entire activity folds into one run. */
export function journalRows(days: Day[], collapse: boolean, expanded: Set<string>) {
  const rows: Row[] = [];
  for (const day of days) {
    rows.push({ kind: "date", day });
    const items = day.entries;
    for (let i = 0; i < items.length;) {
      const first = items[i];
      let end = i + 1;
      while (end < items.length && items[end].project === first.project) end++;
      const grouped = collapse && end - i >= 4,
        open = expanded.has(first.event.ulid);
      if (grouped) rows.push({ kind: "group", first, last: items[end - 1], count: end - i, open });
      if (!grouped || open)
        for (let k = i; k < end; k++) rows.push({ kind: "event", entry: items[k] });
      i = end;
    }
  }
  return rows;
}

export function sharedEntity(a: MemoryEvent, b: MemoryEvent) {
  return a.top_entities.some((x) => b.top_entities.some((y) => keyOf(x.name) === keyOf(y.name)));
}
