import { tabTrack } from "../../kit/tab-track";
import { memo, useId, useMemo, useState, useLayoutEffect, useRef } from "react";
import type { CSSProperties, PointerEvent } from "react";
import { AudioLines, RefreshCw, Router, TriangleAlert, OctagonAlert, X } from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Checkbox } from "../../kit";
import { MonitorSearch, MonitorButton } from "../../components/monitoring-ui";
import { activity, historyStep, logRange } from "./logs-lib";
import type { LogRow, BufferState, LogRange } from "./logs-lib";

type Bins = ReturnType<typeof activity>;
const time = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
const fullTime = new Intl.DateTimeFormat("en-GB", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
const colors = [
  "var(--sig)",
  "var(--chart-1)",
  "var(--track-lilac)",
  "var(--track-sky)",
  "var(--track-rose)",
  "var(--track-lime)",
];
export function traceColor(index: number) {
  return { "--trace": colors[index % colors.length] } as CSSProperties;
}

/** One crest per non-empty interval. Root scaling keeps isolated messages visible during a burst. */
function wavePath(heights: number[]) {
  return heights.reduce((line, h, i) => {
    const x = i * 12 + 6;
    const valley = 40 - Math.min(h, heights[i + 1] ?? 0) * 0.62;
    const previous = 40 - Math.min(h, heights[i - 1] ?? 0) * 0.62;
    return `${line} C${x - 3} ${previous} ${x - 3} ${40 - h} ${x} ${40 - h} S${x + 3} ${valley} ${x + 6} ${valley}`;
  }, "M0 40");
}

type WaveProps = {
  bins: Bins;
  peak: number;
  arrivals?: LogRow[];
  step: number;
  live: boolean;
};

function useTraceMotion(
  { bins, step, arrivals, live }: WaveProps,
  heights: number[],
  path: string,
) {
  const graph = useRef<SVGSVGElement>(null);
  const signal = useRef<HTMLDivElement>(null);
  const previous = useRef<{
    start: number;
    step: number;
    heights: number[];
    arrivals?: LogRow[];
  } | null>(null);
  const start = bins[0]!.time;
  useLayoutEffect(() => {
    const old = previous.current;
    previous.current = { start, step, heights, arrivals };
    const svg = graph.current;
    const pulse = signal.current;
    if (!old || !svg || !pulse || !svg.animate) return;
    if (!live || document.hidden || !arrivals?.length || old.step !== step) {
      pulse.getAnimations({ subtree: true }).forEach((a) => a.cancel());
    }
    if (!live || document.hidden) {
      return;
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const shift = (start - old.start) / step;
    // Align the old crests by time before sliding them left. A range change
    // or a large jump should redraw immediately, without inventing motion.
    if (!reduced && old.step === step && (shift === 0 || shift === 1)) {
      const aligned = shift ? [...old.heights.slice(1), 0] : old.heights;
      if (shift || heights.some((h, i) => h !== aligned[i])) {
        const timing = { duration: 360, easing: "cubic-bezier(.2,.75,.22,1)" };
        const from = wavePath(aligned);
        for (const curve of svg.querySelectorAll("path")) {
          const close = curve.hasAttribute("stroke") ? "" : " V41 H0 Z";
          curve.animate(
            [{ d: `path("${from}${close}")` }, { d: `path("${path}${close}")` }],
            timing,
          );
        }
        if (shift)
          svg.animate(
            [{ transform: `translateX(${100 / bins.length}%)` }, { transform: "translateX(0)" }],
            timing,
          );
      }
    }
    if (!arrivals?.length) return;
    const index = arrivals.reduce((latest, row) => {
      if (row.timestamp === null) return latest;
      const i = Math.floor((row.timestamp - start) / step);
      return i < bins.length ? Math.max(i, latest) : latest;
    }, -1);
    if (index < 0) {
      pulse.getAnimations({ subtree: true }).forEach((a) => a.cancel());
      return;
    }
    pulse.style.left = `${((index + 0.5) / bins.length) * 100}%`;
    pulse.style.top = `${((40 - heights[index]!) / 46) * 100}%`;
    pulse.dataset.side = index < 30 ? "right" : "left";
    if (old.arrivals === arrivals) return;
    pulse.dataset.count = `+${arrivals.length}`;
    pulse.getAnimations({ subtree: true }).forEach((a) => a.cancel());
    pulse.animate([{ opacity: 1, offset: 0 }, { opacity: 1, offset: 0.57 }, { opacity: 0 }], {
      duration: 1350,
    });
    if (!reduced) {
      pulse.firstElementChild?.animate(
        [
          { transform: "scale(.18)", opacity: 1 },
          { transform: "scale(1.2)", opacity: 0 },
        ],
        { duration: 910, easing: "cubic-bezier(.15,.55,.3,1)" },
      );
    }
  }, [arrivals, bins, heights, live, path, start, step]);
  return { graph, signal };
}

const Wave = memo((props: WaveProps) => {
  const { bins, peak } = props;
  const id = useId();
  const heights = useMemo(
    () => bins.map((b) => (b.total ? 6 + Math.sqrt(b.total / peak) * 27 : 0)),
    [bins, peak],
  );
  const path = useMemo(() => wavePath(heights), [heights]);
  const { graph, signal } = useTraceMotion(props, heights, path);
  return (
    <>
      <svg
        ref={graph}
        className="lt-wave"
        viewBox="0 0 720 46"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="currentColor" stopOpacity=".85" />
            <stop offset="1" stopColor="currentColor" stopOpacity=".06" />
          </linearGradient>
        </defs>
        <path d={`${path} V41 H0 Z`} fill={`url(#${id})`} />
        <path
          d={path}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {bins.map((bin, i) =>
        bin.error || bin.warning ? (
          <i
            key={bin.time}
            className="lt-marker"
            data-level={bin.error ? "error" : "warning"}
            style={{
              left: `${((i + 0.5) / 60) * 100}%`,
              top: `${((40 - heights[i]!) / 46) * 100}%`,
            }}
          />
        ) : null,
      )}
      <div className="lt-arrival" ref={signal} aria-hidden="true">
        <i />
      </div>
    </>
  );
});

type TimelineProps = {
  routers: string[];
  selected: string[];
  data: Map<string, BufferState>;
  all: LogRow[];
  last: number;
  paused: boolean;
  select: (names: string[]) => void;
  toggle: (name: string) => void;
  reload: () => void;
  preview: LogRow | null;
  range: LogRange | null;
  onRange: (range: LogRange | null) => void;
};

/** Compare independent streams without starting extra router reads. */
export function LogTimeline({
  routers,
  selected,
  data,
  all,
  last,
  paused,
  select,
  toggle,
  reload,
  preview,
  range,
  onRange,
}: TimelineProps) {
  const [mode, showHistory] = useState<boolean>();
  // A quiet router may have hours of messages but none in the last five minutes.
  const history =
    mode ??
    (all.length > 0 &&
      !all.some(
        (row) =>
          row.timestamp !== null && row.timestamp >= last - 295000 && row.timestamp <= last + 5000,
      ));
  const [search, find] = useState("");
  const [hover, point] = useState<number | null>(null);
  const [drag, begin] = useState<{ index: number; last: number; step: number } | null>(null);
  const end = drag?.last ?? last;
  const step = drag?.step ?? (history ? historyStep(all, end) : 5000);
  const bins = useMemo(() => activity(all, end, step), [all, end, step]);
  const lanes = useMemo(
    () =>
      routers.flatMap((name, index) =>
        selected.includes(name)
          ? [{ name, index, points: activity(data.get(name)?.rows ?? [], end, step) }]
          : [],
      ),
    [routers, selected, data, end, step],
  );
  const peak = lanes.reduce(
    (maximum, lane) => Math.max(maximum, ...lane.points.map((b) => b.total)),
    1,
  );
  const inactive = routers.filter(
    (name) => !selected.includes(name) && name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const start = bins[0]!.time;
  const linked = preview?.timestamp == null ? -1 : Math.floor((preview.timestamp - start) / step);
  const cursor = hover ?? (linked >= 0 && linked < 60 ? linked : null);
  const current = cursor === null ? null : bins[cursor];
  const focus = drag && current ? logRange(bins[drag.index]!.time, current.time, step) : range;
  const sum = (key: "warning" | "error" | "total") => bins.reduce((count, b) => count + b[key], 0);
  function pick(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(59, Math.floor((60 * (event.clientX - rect.left)) / rect.width)));
  }
  function apply(next: LogRange) {
    onRange(range?.start === next.start && range.end === next.end ? null : next);
  }
  const percentage = (value: number) =>
    Math.max(0, Math.min(100, ((value - start) / step / 60) * 100));
  const label = (index: number) => {
    const bin = bins[index]!;
    return `${fullTime.format(bin.time)} · ${bin.total} events, ${bin.warning} warnings, ${bin.error} errors`;
  };
  return (
    <section className="lt" aria-label="Router activity">
      <header className="lt-head">
        <h2>
          <AudioLines size={17} />
          Activity
        </h2>
        <div className="lt-totals">
          <strong>{sum("total").toLocaleString()} events</strong>
          <span>
            <TriangleAlert size={13} />
            {sum("warning")} {sum("warning") === 1 ? "warning" : "warnings"}
          </span>
          <span>
            <OctagonAlert size={13} />
            {sum("error")} {sum("error") === 1 ? "error" : "errors"}
          </span>
        </div>
        <div ref={tabTrack} className="lt-mode">
          {[false, true].map((value) => (
            <button
              key={String(value)}
              aria-pressed={history === value}
              onClick={() => {
                showHistory(value);
                onRange(null);
                point(null);
              }}
            >
              {value ? "Buffer" : "5 min"}
            </button>
          ))}
        </div>
      </header>
      <div className="lt-grid lt-scale">
        <div className="lt-tools">
          <span>
            {selected.length}/{routers.length} {routers.length === 1 ? "router" : "routers"}
          </span>
          <button
            onClick={() => {
              find("");
              select(routers);
            }}
          >
            All
          </button>
          <button
            onClick={() => {
              find("");
              onRange(null);
              select([]);
            }}
          >
            None
          </button>
          <MonitorButton
            size="sm"
            variant="ghost"
            aria-label="Reload routers"
            title="Reload routers"
            icon={<RefreshCw />}
            onClick={reload}
          />
        </div>
        <div className="lt-ruler">
          {last > 0 &&
            [0, 10, 20, 30, 40, 50, 60].map((i) => (
              <span key={i} title={fullTime.format(start + i * step)}>
                {time.format(start + i * step)}
              </span>
            ))}
        </div>
      </div>
      <ScrollArea
        type="auto"
        className="lt-tracks"
        data-single={lanes.length === 1}
        viewportProps={{ role: "region", "aria-label": "Router traces" }}
      >
        {lanes.map(({ name, index, points }) => {
          const source = data.get(name);
          const count = points.reduce((n, b) => n + b.total, 0);
          return (
            <div
              key={name}
              className="lt-grid lt-track"
              data-linked={preview?.device === name || undefined}
              style={traceColor(index)}
            >
              <label className="lt-label">
                <Checkbox checked onCheckedChange={() => toggle(name)} aria-label={name} />
                <Router size={16} />
                <strong title={name}>{name}</strong>
                <small title="Events in the displayed interval">
                  {paused ? "Paused" : source?.error ? "Offline" : source?.updated ? count : "…"}
                </small>
              </label>
              <div
                className="lt-plot"
                role="slider"
                aria-label={`Select a time across routers from ${name}`}
                aria-valuemin={0}
                aria-valuemax={59}
                aria-valuenow={cursor ?? 59}
                aria-valuetext={label(cursor ?? 59)}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                    e.preventDefault();
                    point(
                      Math.max(0, Math.min(59, (cursor ?? 59) + (e.key === "ArrowLeft" ? -1 : 1))),
                    );
                  } else if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    const at = bins[cursor ?? 59]!.time;
                    apply(logRange(at, at, step));
                  } else if (e.key === "Escape") {
                    onRange(null);
                    point(null);
                  }
                }}
                onBlur={() => {
                  if (!drag) point(null);
                }}
                onPointerDown={(e) => {
                  if (!last) return;
                  if (!e.isPrimary || e.button !== 0) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const i = pick(e);
                  point(i);
                  begin({ index: i, last, step });
                }}
                onPointerMove={(e) => {
                  if (last && e.isPrimary) point(pick(e));
                }}
                onPointerLeave={() => {
                  if (!drag) point(null);
                }}
                onLostPointerCapture={() => begin(null)}
                onPointerCancel={() => {
                  begin(null);
                  point(null);
                }}
                onPointerUp={(e) => {
                  if (!drag || !e.isPrimary) return;
                  const i = pick(e);
                  apply(logRange(bins[drag.index]!.time, bins[i]!.time, step));
                  begin(null);
                  point(null);
                }}
              >
                <Wave
                  bins={points}
                  peak={peak}
                  step={step}
                  arrivals={source?.arrivals}
                  live={!paused && !source?.error && !drag && Boolean(source?.updated)}
                />
                {focus && (
                  <div
                    className="lt-selection"
                    style={{
                      left: `${percentage(focus.start)}%`,
                      width: `${percentage(focus.end) - percentage(focus.start)}%`,
                    }}
                  />
                )}
                {cursor !== null && (
                  <div className="lt-cursor" style={{ left: `${((cursor + 0.5) / 60) * 100}%` }}>
                    <b>{points[cursor]!.total}</b>
                  </div>
                )}
              </div>
              {!paused && source && (source.error || source.gap || source.historyError) && (
                <div className="lt-alert">
                  {source.error}
                  {source.error && source.updated
                    ? ` Last success ${time.format(source.updated)}. `
                    : ""}
                  {source.historyError}
                  {source.gap ? " Buffer changed. Some messages may be missing." : ""}
                </div>
              )}
            </div>
          );
        })}
      </ScrollArea>
      {selected.length < routers.length && (
        <ScrollArea
          type="auto"
          className="lt-picker"
          viewportProps={{ role: "region", "aria-label": "Available routers" }}
        >
          <div className="lt-add">
            {routers.length > 5 && (
              <MonitorSearch
                label="Find a router"
                placeholder="Find router"
                value={search}
                onChange={find}
              />
            )}
            {inactive.map((name) => (
              <label key={name}>
                <Checkbox
                  checked={false}
                  aria-label={name}
                  onCheckedChange={() => {
                    find("");
                    toggle(name);
                  }}
                />
                {name}
              </label>
            ))}
          </div>
        </ScrollArea>
      )}
      {selected.length > 0 && (
        <footer className="lt-foot">
          {range && (
            <button onClick={() => onRange(null)}>
              <X size={12} />
              {time.format(range.start)} – {time.format(range.end)}
            </button>
          )}
          <span>
            {current
              ? label(cursor!)
              : preview
                ? "Outside this time window"
                : "Drag across the traces to filter time"}
          </span>
          <span>
            {history ? "Buffered history" : "Last 5 minutes"} · {step / 1000}s intervals
          </span>
        </footer>
      )}
    </section>
  );
}
