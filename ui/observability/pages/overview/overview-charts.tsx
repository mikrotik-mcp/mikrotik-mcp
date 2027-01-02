import { displayDateTime } from "../../lib/display-date";
import { smoothPath } from "../../kit/curve";
import { useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { LineHover } from "../../kit";
import type { TipCard } from "../../kit";
import { MonitorButton, useLineDraw } from "../../components/monitoring-ui";
import { chartBuckets } from "./chart-buckets";

const W = 720;
const H = 190;

/**
 * Calls per bucket as a filled line, with a pink dot on every bucket that had
 * a failure. `labels` run under the chart, spread edge to edge.
 */
export function CallsLine({
  values,
  failed,
  labels,
  times,
  bucketMs,
  formatValue,
  cursorAt,
  onCursor,
}: {
  cursorAt?: number | null;
  onCursor?: (at: number) => void;
  values: number[];
  /** Failed calls per bucket, same length as `values`. */
  failed: number[];
  /** `at` is the bucket's time, also the React key. */
  labels: { at: number; text: string }[];
  /** Start of each bucket (ms), for the tooltip. */
  times?: number[];
  bucketMs?: number;
  formatValue?: (value: number) => string;
}): ReactNode {
  const root = useRef<HTMLDivElement>(null);
  const areaId = useId();
  useLineDraw(root, bucketMs);
  const [recent, setRecent] = useState(false);
  const [compare, setCompare] = useState(false);
  const [focus, setFocus] = useState(false);
  const half = recent && values.length >= 4;
  const { rows, step, span, comparable } = chartBuckets(values, times, bucketMs, half);
  const n = rows.length;
  const overlay = half && compare && comparable;
  const peak = Math.max(0, ...rows.map((r) => r.value));
  const max = Math.max(1, peak, ...rows.map((r) => (overlay ? (r.previous ?? 0) : 0)));
  const y = (value: number) => H - 8 - (value / max) * (H - 20);
  const points = rows.map((r): [number, number] => [r.fraction * W, y(r.value)]);
  const runs: [number, number][][] = [];
  rows.forEach((r, i) => {
    if (!i || r.at - rows[i - 1].at > step * 1.5) runs.push([]);
    runs[runs.length - 1].push(points[i]);
  });
  const active =
    times && cursorAt != null
      ? rows.findIndex((r) => r.at <= cursorAt && r.at + step > cursorAt)
      : -1;
  const format = formatValue ?? ((v: number) => v.toLocaleString("en-US"));
  const card = (index: number): TipCard => {
    const { i, previous } = rows[index];
    const t = times?.[i];
    if (t != null && active !== index) onCursor?.(t);
    const span =
      t != null && bucketMs ? `${clock(t)} – ${clock(t + bucketMs)}` : `Interval ${i + 1} of ${n}`;
    const prev =
      index > 0 && rows[index].at - rows[index - 1].at <= step * 1.5
        ? values[i]! - rows[index - 1].value
        : null;
    return {
      title: span,
      sub: t != null ? dayWord(t) : undefined,
      rows: formatValue
        ? [{ label: "Traffic", value: formatValue(values[i]!), color: "var(--sig)" }]
        : [
            { label: "Calls", value: values[i]!.toLocaleString("en-US"), color: "var(--sig)" },
            {
              label: "Failed",
              value: failed[i]!.toLocaleString("en-US"),
              color: "var(--destructive)",
            },
          ],
      ...(overlay && previous != null
        ? { foot: { label: "Previous half", value: format(previous) } }
        : !formatValue && prev != null
          ? {
              foot: {
                label: "vs the interval before",
                value: `${prev >= 0 ? "+" : ""}${prev.toLocaleString("en-US")}`,
                tone: prev >= 0 ? ("up" as const) : ("down" as const),
              },
            }
          : {}),
    };
  };
  return (
    <div ref={root}>
      <div className="mb-2 flex flex-wrap items-center gap-1 text-xs tabular-nums">
        {values.length >= 4 && times && bucketMs ? (
          <>
            <MonitorButton
              size="sm"
              variant="ghost"
              aria-pressed={half}
              onClick={() => {
                setRecent(!half);
                setCompare(false);
              }}
            >
              {half ? "Show all" : "Last half"}
            </MonitorButton>
            <MonitorButton
              size="sm"
              variant="ghost"
              aria-pressed={compare}
              onClick={() => {
                setRecent(true);
                setCompare(!compare);
              }}
            >
              {compare ? "End comparison" : "Compare halves"}
            </MonitorButton>
          </>
        ) : null}
        <MonitorButton
          size="sm"
          variant="ghost"
          aria-pressed={focus}
          onClick={() => setFocus(!focus)}
        >
          {focus ? "Collapse" : "Expand"}
        </MonitorButton>
        <span className="ml-auto text-muted-foreground">
          {active >= 0
            ? `${clock(rows[active].at)} · ${format(rows[active].value)}`
            : `Peak ${format(peak)}`}
        </span>
      </div>
      {half && compare && (
        <div className="text-xs text-muted-foreground" role="status">
          {overlay
            ? `Dashed line · previous half from ${displayDateTime(new Date(rows[0].at - span))}`
            : "Comparison unavailable. Both halves need complete samples."}
        </div>
      )}
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        height={focus ? 320 : H}
        preserveAspectRatio="none"
        // Inline like the board's chart: the baseline gap under it keeps the panel's height.
        className="inline"
        role="img"
        aria-label={
          formatValue
            ? `Traffic per interval, peaking at ${formatValue(peak)}`
            : `Calls per interval, peaking at ${peak}`
        }
      >
        {[1, 2, 3].map((i) => (
          <line
            key={i}
            x1="0"
            x2={W}
            y1={(H * i) / 4}
            y2={(H * i) / 4}
            stroke="var(--line)"
            strokeDasharray="2 5"
          />
        ))}
        {n > 0 && (
          <>
            <defs>
              <linearGradient id={areaId} x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="var(--sig)" stopOpacity={0.29} />
                <stop offset="1" stopColor="var(--sig)" stopOpacity={0.015} />
              </linearGradient>
            </defs>
            {overlay && (
              <path
                d={smoothPath(rows.map((r) => [W * r.fraction, y(r.previous!)]))}
                stroke="var(--muted-foreground)"
                strokeWidth={2}
                strokeDasharray="5 6"
                fill="none"
              />
            )}
            {runs.map((run) =>
              run.length === 1 ? (
                <circle key={run[0][0]} cx={run[0][0]} cy={run[0][1]} r="3" fill="var(--sig)" />
              ) : (
                <g key={run[0][0]}>
                  <path
                    d={`${smoothPath(run)} L${run[run.length - 1][0]},${H} L${run[0][0]},${H} Z`}
                    fill={`url(#${areaId})`}
                  />
                  <path
                    data-draw={
                      typeof document === "undefined" ||
                      document.documentElement.dataset.motion !== "minimal"
                        ? true
                        : undefined
                    }
                    d={smoothPath(run)}
                    fill="none"
                    stroke="var(--sig)"
                    strokeWidth="2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                </g>
              ),
            )}
            {active >= 0 && (
              <line
                x1={points[active][0]}
                x2={points[active][0]}
                y1="0"
                y2={H}
                stroke="var(--sig)"
                opacity=".6"
              />
            )}
            {points.map(([x, y], i) =>
              failed[rows[i].i] > 0 ? (
                <circle
                  key={x}
                  cx={x}
                  cy={y}
                  r="4.5"
                  fill="var(--destructive)"
                  stroke="var(--background)"
                  strokeWidth="2"
                />
              ) : null,
            )}
            <LineHover
              key={n}
              width={W}
              height={H}
              points={points}
              card={card}
              label={`${formatValue ? "Traffic" : "Calls"} over time. Use the arrow keys to read each interval.`}
              band={Math.max(12, W / n)}
            />
          </>
        )}
      </svg>
      <div className="text-faint mt-1.5 flex justify-between text-[11px] leading-[21px]">
        {(half
          ? rows
              .filter((_, i) => i === 0 || i === Math.floor(n / 2) || i === n - 1)
              .map((r) => ({ at: r.at, text: clock(r.at) }))
          : labels
        ).map((l) => (
          <span key={l.at}>{l.text}</span>
        ))}
      </div>
    </div>
  );
}

function clock(t: number): string {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function dayWord(t: number): string | undefined {
  const day = (x: number): number => {
    const d = new Date(x);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  };
  const diff = (day(Date.now()) - day(t)) / 86_400_000;
  return diff === 0 ? "today" : diff === 1 ? "yesterday" : undefined;
}

export type RadarTone = "good" | "warn" | "bad" | "unknown";
