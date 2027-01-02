import { displayDatesInText } from "../../../lib/display-date";
import { useId, useState } from "react";
import type { CSSProperties } from "react";
import {
  Archive,
  ArrowUpRight,
  BookOpen,
  BrainCircuit,
  ChartNoAxesCombined,
  ChevronRight,
  Clock3,
  GitFork,
  Hourglass,
  Pin,
  Radio,
  Shapes,
} from "lucide-react";
import { MonitorButton, MonitorEmpty, Segmented } from "../../../components/monitoring-ui";
import { kindColor } from "./graph";
import { date, pct, Read, useWorkspace } from "./shared";
import type { MemoryEvent, Stats } from "./shared";
import "./overview.css";

type Activity = { series: { day: string; n: number }[]; total: number; peak: number };
const periods = [7, 30, 90].map((value) => ({ value, label: `${value} days` }));
const dayLabel = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });

// Draw one set of traces and contacts, then mirror it across the board.
function MemoryChip() {
  const id = useId();
  const paint = (name: string) => `url(#${id}-${name})`;
  return (
    <svg className="ov-chip" viewBox="-250 -148 500 296" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-rim`}>
          <stop stopColor="var(--entity-3)" />
          <stop offset=".48" stopColor="var(--chart-1)" />
          <stop offset="1" stopColor="var(--success)" />
        </linearGradient>
        <linearGradient id={`${id}-surface`} x2=".8" y2="1">
          <stop stopColor="var(--success)" stopOpacity=".4" />
          <stop offset=".55" stopColor="var(--chart-1)" stopOpacity=".17" />
          <stop offset="1" stopColor="var(--entity-3)" stopOpacity=".5" />
        </linearGradient>
        <path
          id={`${id}-die`}
          d="M-120 -6L-12 -67Q0 -74 12 -67L120 -6Q131 0 120 6L12 67Q0 74 -12 67L-120 6Q-131 0 -120 -6Z"
        />
        <g id={`${id}-wires`} stroke="currentColor" strokeLinejoin="round">
          {[
            [15, 120, 165],
            [30, 143, 194],
            [45, 167, 228],
            [60, 193, 245],
          ].map(([x, y, end]) => (
            <g key={x}>
              <path d={`M${x} 39L${y} ${39 + (y - x) * 0.55}H${end}`} />
              <circle cx={end} cy={39 + (y - x) * 0.55} r="2.1" fill="var(--surface-2)" />
            </g>
          ))}
          <path d="M88 8L155 45H192L221 62H268M98 0L144 25H212L226 33H268M0 56V144" />
          <circle cx="192" cy="45" r="2.8" fill="currentColor" />
          <circle cx="212" cy="25" r="2.2" fill="currentColor" />
          <path
            className="ov-pulse"
            d="M88 8L155 45H192L221 62H268"
            strokeWidth="2"
            strokeDasharray="16 189"
            strokeLinecap="round"
          />
        </g>
        <g id={`${id}-pins`} stroke={paint("rim")} strokeWidth="3" strokeLinecap="round">
          {Array.from({ length: 12 }, (_, i) => (
            <path key={i} d={`M${12 + i * 9} ${65 - i * 5.1}v8l6 3.5`} />
          ))}
        </g>
      </defs>
      {[-1, 1].map((side) => (
        <g
          key={side}
          transform={`scale(${side} 1)`}
          color={side === 1 ? "var(--success)" : "var(--entity-3)"}
        >
          <use href={`#${id}-wires`} opacity=".55" />
          <use href={`#${id}-wires`} transform="scale(1 -1)" opacity=".4" />
        </g>
      ))}
      <use href={`#${id}-die`} y="36" stroke={paint("rim")} strokeDasharray="3 4" opacity=".65" />
      <use
        href={`#${id}-die`}
        y="24"
        fill="var(--surface-2)"
        stroke={paint("rim")}
        strokeWidth="2"
      />
      <use href={`#${id}-die`} y="13" fill={paint("surface")} stroke={paint("rim")} />
      <g transform="translate(0 11)">
        <use href={`#${id}-pins`} />
        <use href={`#${id}-pins`} transform="scale(-1 1)" />
      </g>
      <use
        href={`#${id}-die`}
        y="3"
        fill="var(--surface-2)"
        stroke={paint("rim")}
        strokeWidth="2"
      />
      <path
        d="M-126 -23V2Q-126 6 -119 10L-12 70Q0 77 12 70L119 10Q126 6 126 2V-23Z"
        fill={paint("rim")}
        fillOpacity=".42"
        stroke={paint("rim")}
      />
      <path
        d="M-124 -8L-11 55Q0 61 11 55L124 -8"
        stroke={paint("rim")}
        strokeWidth="3"
        className="ov-light"
      />
      <g transform="translate(0 -24)">
        <use href={`#${id}-die`} fill="var(--surface-2)" stroke={paint("rim")} strokeWidth="2.5" />
        <use href={`#${id}-die`} fill={paint("surface")} />
        <use
          href={`#${id}-die`}
          transform="scale(.86)"
          stroke={paint("rim")}
          strokeDasharray="2 3"
        />
        <use
          href={`#${id}-die`}
          transform="scale(.71)"
          stroke={paint("rim")}
          fill="var(--surface-2)"
          fillOpacity=".67"
        />
        <g transform="scale(1 .82)">
          <BrainCircuit
            className="ov-light"
            x="-35"
            y="-35"
            size="70"
            strokeWidth="1.45"
            color="var(--success)"
          />
        </g>
      </g>
    </svg>
  );
}

function Summary({ events: e }: { events: Stats["workspace"]["events"] }) {
  const { openLibrary } = useWorkspace();
  const expired = e.total - e.active - e.archived;
  const statuses = [
    ["active", "Active", e.active, Radio],
    ["pinned", "Pinned", e.pinned, Pin],
    ["archived", "Archived", e.archived, Archive],
    ["expired", "Expired", expired, Hourglass],
  ] as const;
  return (
    <section className="ov-summary" aria-label="Workspace metrics">
      <div className="ov-ledger">
        <div className="ov-count">
          <strong>{e.total.toLocaleString()}</strong>
          {e.total === 1 ? "memory" : "memories"}
        </div>
        <div className="ov-states">
          {statuses.map(([key, label, n, Icon]) =>
            key === "expired" && !n ? null : (
              <MonitorButton
                key={key}
                variant="ghost"
                data-state={key}
                onClick={() => openLibrary("", key)}
              >
                <span>
                  <Icon size={15} />
                  {label}
                </span>
                <b>{n.toLocaleString()}</b>
                <ChevronRight size={14} />
              </MonitorButton>
            ),
          )}
        </div>
        <div className="ov-importance">
          <span>Mean importance</span>
          <div aria-hidden>
            <i style={{ width: pct(e.mean_importance ?? 0) }} />
          </div>
          <strong>{e.mean_importance?.toFixed(2) ?? "—"}</strong>
        </div>
      </div>
      <MemoryChip />
    </section>
  );
}

function EntityTypes({ graph }: { graph: Stats["graph"] }) {
  const { openExplorer } = useWorkspace();
  const [all, expand] = useState(false);
  const groups = Object.entries(graph.by_kind).sort((a, b) => b[1] - a[1]);
  return (
    <section className="ov-panel ov-entities">
      <header>
        <h3>
          <Shapes />
          Entity types
        </h3>
        <MonitorButton variant="ghost" size="sm" onClick={() => openExplorer("entities")}>
          View all <ArrowUpRight />
        </MonitorButton>
      </header>
      <div className="ov-graph">
        <span>
          <b>{graph.n_entities.toLocaleString()}</b>{" "}
          {graph.n_entities === 1 ? "entity" : "entities"}
        </span>
        <span>
          <b>{graph.n_edges.toLocaleString()}</b>{" "}
          {graph.n_edges === 1 ? "connection" : "connections"}
        </span>
      </div>
      {groups.length ? (
        groups.slice(0, all ? undefined : 5).map(([kind, n]) => (
          <button
            type="button"
            className="ov-type"
            key={kind}
            onClick={() => openExplorer("entities", kind)}
          >
            <span>{kind.replaceAll("_", " ")}</span>
            <b>{n.toLocaleString()}</b>
            <ChevronRight size={15} />
            <span className="ov-track">
              <i
                style={{ background: kindColor(kind), width: `${(100 * n) / graph.n_entities}%` }}
              />
            </span>
          </button>
        ))
      ) : (
        <MonitorEmpty compact title="No entities yet" />
      )}
      {groups.length > 5 && (
        <MonitorButton size="sm" variant="ghost" aria-expanded={all} onClick={() => expand(!all)}>
          {all ? "Show fewer types" : `Show ${groups.length - 5} more types`}
        </MonitorButton>
      )}
    </section>
  );
}

function Recent() {
  const { inspect, openExplorer } = useWorkspace();
  return (
    <section className="ov-panel ov-recent">
      <header>
        <h3>
          <Clock3 />
          Latest memories
        </h3>
        <MonitorButton variant="ghost" size="sm" onClick={() => openExplorer("timeline")}>
          Timeline <ArrowUpRight />
        </MonitorButton>
      </header>
      <Read<MemoryEvent[]> route="events?limit=4">
        {(events) =>
          events.length ? (
            events.map((event) => (
              <button
                type="button"
                className="ov-row"
                key={event.ulid}
                onClick={() => inspect(event.ulid)}
              >
                <span className="ov-meta">
                  <span>{event.event_type}</span>
                  {event.metadata.pinned && <Pin size={13} aria-label="Pinned" />}
                  <span>{event.top_entities[0]?.name}</span>
                  <time dateTime={new Date(event.timestamp * 1000).toISOString()}>
                    {date(event.timestamp)}
                  </time>
                </span>
                <span className="ov-snippet" dir="auto">
                  {displayDatesInText(event.content).replace(/\*\*|`/g, "")}
                </span>
                <ChevronRight size={16} />
              </button>
            ))
          ) : (
            <MonitorEmpty compact title="No active memories">
              Use Add memory to record a fact or lesson.
            </MonitorEmpty>
          )
        }
      </Read>
    </section>
  );
}

function ActivityPlot({ data }: { data: Activity }) {
  const id = useId();
  const [picked, pick] = useState<string>();
  const [hover, preview] = useState<number>();
  const { series, total, peak } = data;
  if (!total || !series.length)
    return <MonitorEmpty compact title="No memories added in this period" />;
  let activeDays = 0;
  let running = 0;
  const points: { day: string; n: number; sum: number; x: number; y: number }[] = [];
  for (const [i, { day, n }] of series.entries()) {
    if (n) activeDays++;
    running += n;
    points.push({
      day,
      n,
      sum: running,
      x: (100 * (i + 0.5)) / series.length,
      y: 100 - (100 * running) / total,
    });
  }
  const selection = points.findIndex((p) => p.day === picked);
  const current = selection < 0 ? points.length - 1 : selection;
  const index = hover !== undefined && points[hover] ? hover : current;
  const point = points[index];
  const line = points.map((p) => `H${p.x}V${p.y}`).join("");
  const peakIndex = series.findLastIndex((d) => d.n === peak);
  const label = (i: number) => dayLabel.format(new Date(series[i].day));
  return (
    <>
      <div className="ov-stats">
        <span>
          <b>{total.toLocaleString()}</b> added
        </span>
        <span>
          <b>{activeDays}</b> active {activeDays === 1 ? "day" : "days"}
        </span>
        {peakIndex >= 0 && (
          <MonitorButton variant="ghost" size="sm" onClick={() => pick(series[peakIndex].day)}>
            Peak {peak} · {label(peakIndex)}
          </MonitorButton>
        )}
      </div>
      <div className="ov-chart" style={{ "--ov-step": `${100 / points.length}%` } as CSSProperties}>
        <div className="ov-readout">
          <strong>{label(index)} · UTC</strong>
          <span>
            Running total <b>{point.sum}</b>
          </span>
          <span>
            Daily <b>{point.n}</b>
          </span>
        </div>
        <div className="ov-scrub" onPointerLeave={() => preview(undefined)}>
          <div className="ov-area" aria-hidden>
            <svg viewBox="0 0 100 100" preserveAspectRatio="none">
              <defs>
                <linearGradient id={id} x2="0" y2="1">
                  <stop stopColor="var(--success)" stopOpacity=".25" />
                  <stop offset="1" stopColor="var(--success)" stopOpacity=".015" />
                </linearGradient>
              </defs>
              <path d={`M0 100${line}H100V100Z`} fill={`url(#${id})`} />
              <path
                d={`M0 100${line}H100`}
                stroke="var(--success)"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
                fill="none"
              />
            </svg>
            <i style={{ left: `${point.x}%`, top: `${point.y}%` }} />
          </div>
          <div className="ov-columns" aria-hidden>
            {points.map((p, i) => (
              <span key={p.day} data-selected={i === index} data-empty={!p.n}>
                <i style={{ height: `${(100 * p.n) / peak}%` }} />
              </span>
            ))}
          </div>
          <span className="ov-guide" aria-hidden style={{ left: `${point.x}%` }} />
          <input
            type="range"
            min="0"
            max={points.length - 1}
            value={current}
            aria-label="Inspect activity by day"
            aria-valuetext={`${points[current].day} UTC, ${points[current].n} added, ${points[current].sum} so far`}
            onChange={(event) => {
              preview(undefined);
              pick(points[Number(event.target.value)].day);
            }}
            onKeyDown={() => preview(undefined)}
            onPointerMove={(event) => {
              if (event.pointerType !== "mouse" || event.buttons) return;
              const rect = event.currentTarget.getBoundingClientRect();
              preview(
                Math.max(
                  0,
                  Math.min(
                    points.length - 1,
                    Math.floor(((event.clientX - rect.left) / rect.width) * points.length),
                  ),
                ),
              );
            }}
          />
        </div>
        <div className="ov-dates" data-week={points.length === 7}>
          {Array.from({ length: 7 }, (_, i) => (
            <span key={i}>{label(Math.round((i * (points.length - 1)) / 6))}</span>
          ))}
        </div>
      </div>
    </>
  );
}

export function Overview() {
  const [days, setDays] = useState(90);
  const { openLibrary, openExplorer } = useWorkspace();
  return (
    <div className="ov-page">
      <header className="ov-head">
        <h2>Workspace</h2>
        <div>
          <MonitorButton icon={<GitFork />} onClick={() => openExplorer("explorer")}>
            Open map
          </MonitorButton>
          <MonitorButton icon={<BookOpen />} onClick={() => openLibrary("", "all")}>
            Knowledge library
          </MonitorButton>
        </div>
      </header>
      <Read<Stats> route="stats">
        {(stats) => (
          <>
            <Summary events={stats.workspace.events} />
            <section className="ov-panel ov-activity">
              <header>
                <h3>
                  <ChartNoAxesCombined />
                  Memory activity
                </h3>
                <Segmented
                  label="Activity period"
                  options={periods}
                  value={days}
                  onChange={setDays}
                />
              </header>
              <Read<Activity> route={`activity?days=${days}`}>
                {(data) => <ActivityPlot data={data} key={days} />}
              </Read>
            </section>
            <div className="ov-pair">
              <EntityTypes graph={stats.graph} />
              <Recent />
            </div>
          </>
        )}
      </Read>
    </div>
  );
}
