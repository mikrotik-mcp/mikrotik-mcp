import { displayDateTime } from "../../lib/display-date";
import { LineHover } from "../../kit";

type Sample = { at: number; cpu?: number | null; memory?: number | null; spacing?: number };
export interface TrendProps {
  cpuHistory?: readonly Sample[];
  cursorAt?: number | null;
  onCursor?: (at: number) => void;
}

const percent = (value?: number | null) => (value == null ? "—" : `${Math.round(value)}%`);
const colors = { cpu: "var(--sig)", memory: "var(--chart-3)" };

export function ResourceTrend({ cpuHistory: rows = [], cursorAt, onCursor }: TrendProps) {
  if (!rows.length) return null;
  const first = rows[0].at,
    last = rows[rows.length - 1].at;
  const x = (t: number) => (last === first ? 120 : 2 + (236 * (t - first)) / (last - first));
  const y = (value: number) => 38 - Math.max(0, Math.min(100, value)) * 0.36;
  const selected =
    cursorAt == null
      ? undefined
      : rows.find((row) => Math.abs(row.at - cursorAt) < (row.spacing ?? 20000) / 2);
  const sample = cursorAt == null ? rows[rows.length - 1] : selected;
  const valid = rows.filter((row) => row.cpu != null || row.memory != null);
  const caption = (s: Sample) =>
    `${new Date(s.at).toLocaleTimeString()} · CPU ${percent(s.cpu)} · RAM ${percent(s.memory)}`;
  const summary = sample ? caption(sample) : "No observation at this time";
  return (
    <figure>
      <figcaption className="text-xs text-muted-foreground">{summary}</figcaption>
      <svg
        className="block w-full"
        height="40"
        viewBox="0 0 240 40"
        preserveAspectRatio="none"
        aria-label="CPU and memory utilization"
      >
        {(["cpu", "memory"] as const).map((field) => (
          <g key={field} stroke={colors[field]} fill={colors[field]}>
            {rows.map((row, i) => {
              const prev = rows[i - 1],
                v = row[field];
              if (v == null) return null;
              const before = prev?.[field];
              return (
                <g key={row.at}>
                  {before != null &&
                    row.at - prev.at <=
                      1.6 * Math.max(prev.spacing ?? 20000, row.spacing ?? 20000) && (
                      <line
                        x1={x(prev.at)}
                        x2={x(row.at)}
                        y1={y(before)}
                        y2={y(v)}
                        strokeWidth="1.5"
                      />
                    )}
                  <circle cx={x(row.at)} cy={y(v)} r={row === selected ? 2 : 0.65} />
                </g>
              );
            })}
          </g>
        ))}
        {selected && (
          <line
            x1={x(selected.at)}
            x2={x(selected.at)}
            y1={0}
            y2={40}
            stroke="var(--foreground)"
            opacity=".4"
          />
        )}
        {valid.length > 0 && (
          <LineHover
            key={valid.length}
            width={240}
            height={40}
            points={valid.map((row) => [x(row.at), y(row.cpu ?? row.memory!)])}
            label={`${summary}. Use arrow keys to inspect observations.`}
            card={(i) => {
              const row = valid[i];
              if (cursorAt !== row.at) onCursor?.(row.at);
              return {
                title: displayDateTime(new Date(row.at)),
                rows: [
                  { label: "CPU", value: percent(row.cpu), color: colors.cpu },
                  { label: "RAM", value: percent(row.memory), color: colors.memory },
                ],
              };
            }}
          />
        )}
      </svg>
    </figure>
  );
}
