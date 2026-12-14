import { useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { ChevronRight } from "lucide-react";
import { MonitorButton, MonitorEmpty, Segmented } from "../monitoring-ui";
import { PanelScrollArea } from "../dashboard-scroll";
import { Read, useWorkspace } from "./shared";
import type { MemoryEvent } from "./shared";
import { journalIndex, journalRows, sharedEntity } from "./journal";
import type { Day, Legend, Row } from "./journal";
import "./timeline.css";

const heading = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
});
const compactDate = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit" });
const tone = (color: string) => ({ "--ink": color }) as CSSProperties;
const views = [
  { value: "project", label: "Project" },
  { value: "shared", label: "Shared entity" },
  { value: "off", label: "Off" },
];
const folding = [
  { value: "auto", label: "Auto" },
  { value: "off", label: "Off" },
];

function age(timestamp: number) {
  const elapsed = Math.max(0, Date.now() / 1000 - timestamp);
  if (elapsed < 60) return "now";
  if (elapsed < 3600) return `${Math.floor(elapsed / 60)}m ago`;
  if (elapsed < 86400) return `${Math.floor(elapsed / 3600)}h ago`;
  return `${Math.floor(elapsed / 86400)}d ago`;
}

function Filters({
  name,
  items,
  total,
  value,
  choose,
}: {
  name: string;
  items: Legend[];
  total: number;
  value: string | null;
  choose: (key: string | null) => void;
}) {
  return (
    <div className="jt-filter" role="group" aria-label={name}>
      <span className="jt-caption">{name}</span>
      <div className="jt-chips">
        <MonitorButton
          variant="ghost"
          className="jt-chip"
          aria-pressed={value === null}
          onClick={() => choose(null)}
        >
          All <small>{total}</small>
        </MonitorButton>
        {items.map((item) => (
          <MonitorButton
            key={item.key}
            variant="ghost"
            className="jt-chip"
            style={tone(item.color)}
            aria-pressed={value === item.key}
            onClick={() => choose(item.key === value ? null : item.key)}
          >
            <i />
            {item.label}
            <small>{item.count}</small>
          </MonitorButton>
        ))}
      </div>
    </div>
  );
}

function Density({
  days,
  lanes,
  jump,
}: {
  days: Day[];
  lanes: Legend[];
  jump: (stamp: number) => void;
}) {
  return (
    <aside className="jt-density">
      <div className="jt-caption">Density</div>
      <PanelScrollArea
        className="jt-density-scroll"
        viewportProps={{ "aria-label": "Daily event density" }}
      >
        <div className="jt-days">
          {days.map((day) => {
            const label = `${heading.format(day.stamp)} · ${day.count} ${day.count === 1 ? "event" : "events"}`;
            return (
              <MonitorButton
                key={day.stamp}
                variant="ghost"
                className="jt-date"
                aria-label={label}
                title={label}
                onClick={() => jump(day.stamp)}
              >
                <span>{compactDate.format(day.stamp).replace(/\.$/, "")}</span>
                <b>{day.count}</b>
                <span className="jt-distribution" aria-hidden="true">
                  {lanes.map((lane) => {
                    const count = day.distribution.get(lane);
                    return count ? (
                      <i key={lane.key} style={{ flex: count, background: lane.color }} />
                    ) : null;
                  })}
                </span>
              </MonitorButton>
            );
          })}
        </div>
      </PanelScrollArea>
    </aside>
  );
}

/** All rows occupy one unit in the SVG, including headings and collapsed runs. */
function Tracks({ lanes, rows, view }: { lanes: Legend[]; rows: Row[]; view: string }) {
  const x = (lane: Legend) => lanes.indexOf(lane) + 0.5;
  const spans = new Map<Legend, { from: number; to: number }>();
  const curves: string[] = [];
  let prior: { event: MemoryEvent; x: number; y: number } | undefined;
  rows.forEach((row, index) => {
    if (row.kind === "date") return;
    const y = index + 0.5;
    const { event, project } = row.kind === "event" ? row.entry : row.first;
    if (view === "project") {
      const line = spans.get(project);
      if (line) line.to = y;
      else spans.set(project, { from: y, to: y });
    } else if (view === "shared") {
      if (row.kind === "group" && row.open) return;
      const current = x(project);
      if (prior && sharedEntity(prior.event, event)) {
        const mid = (prior.y + y) / 2;
        curves.push(
          `M ${prior.x} ${prior.y} C ${prior.x} ${mid}, ${current} ${mid}, ${current} ${y}`,
        );
      }
      prior = { event: row.kind === "event" ? event : row.last.event, x: current, y };
    }
  });
  return (
    <svg
      className="jt-tracks"
      viewBox={`0 0 ${lanes.length} ${rows.length}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {lanes.map((lane) => (
        <line
          key={lane.key}
          x1={x(lane)}
          x2={x(lane)}
          y1={0}
          y2={rows.length}
          vectorEffect="non-scaling-stroke"
          stroke={lane.color}
          strokeOpacity=".13"
        />
      ))}
      {[...spans].map(([lane, line]) => (
        <line
          key={lane.key}
          x1={x(lane)}
          x2={x(lane)}
          y1={line.from}
          y2={line.to}
          vectorEffect="non-scaling-stroke"
          stroke={lane.color}
          strokeWidth="1.8"
          strokeOpacity=".6"
        />
      ))}
      {curves.length > 0 && (
        <path
          d={curves.join(" ")}
          fill="none"
          vectorEffect="non-scaling-stroke"
          stroke="var(--jt-accent)"
          strokeOpacity=".65"
          strokeWidth="1.5"
        />
      )}
    </svg>
  );
}

function Journal({ events }: { events: MemoryEvent[] }) {
  const { inspect } = useWorkspace();
  const [project, setProject] = useState<string | null>(null),
    [type, setType] = useState<string | null>(null);
  const [view, setView] = useState("project"),
    [collapse, setCollapse] = useState("auto");
  const [expanded, setExpanded] = useState(new Set<string>());
  const viewport = useRef<HTMLDivElement>(null);
  const dates = useRef(new Map<number, HTMLHeadingElement>());
  const { lanes, types, days } = useMemo(() => journalIndex(events), [events]);
  const chosen = lanes.some((item) => item.key === project) ? project : null;
  const kind = types.some((item) => item.key === type) ? type : null;
  const filtered = chosen !== null || kind !== null;
  const rows = useMemo(
    () => journalRows(days, collapse === "auto" && !filtered, expanded),
    [days, collapse, filtered, expanded],
  );
  function jump(stamp: number) {
    const root = viewport.current,
      target = dates.current.get(stamp);
    if (!root || !target) return;
    root.scrollTop += target.getBoundingClientRect().top - root.getBoundingClientRect().top;
    target.focus({ preventScroll: true });
  }
  function toggle(id: string) {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpanded(next);
  }
  const matches = (lane: Legend, tag: Legend) =>
    (chosen === null || lane.key === chosen) && (kind === null || tag.key === kind);
  const count = filtered
    ? rows.filter((row) => row.kind === "event" && matches(row.entry.project, row.entry.type))
        .length
    : events.length;
  return (
    <section className="jt" aria-label="Timeline">
      <header className="jt-head">
        <h2>Journal</h2>
        <div className="jt-caption" aria-live="polite">
          Recorded · Newest first{filtered ? ` · ${count} of ${events.length}` : ""}
        </div>
      </header>
      {events.length ? (
        <div className="jt-layout">
          <div className="jt-toolbar">
            <div className="jt-modes">
              <div className="jt-filter">
                <span className="jt-caption">View</span>
                <Segmented
                  className="jt-toggle"
                  label="Timeline view"
                  options={views}
                  value={view}
                  onChange={setView}
                />
              </div>
              <div className="jt-filter">
                <span className="jt-caption">Collapse</span>
                <Segmented
                  className="jt-toggle"
                  label="Collapse runs"
                  options={folding}
                  value={collapse}
                  onChange={setCollapse}
                />
              </div>
            </div>
            <Filters
              name="Project"
              items={lanes}
              total={events.length}
              value={chosen}
              choose={setProject}
            />
            <Filters
              name="Type"
              items={types}
              total={events.length}
              value={kind}
              choose={setType}
            />
          </div>
          <Density days={days} lanes={lanes} jump={jump} />
          <PanelScrollArea
            className="jt-viewport"
            orientation="vertical"
            viewportProps={{ ref: viewport, "aria-label": "Memory events" }}
          >
            <div className="jt-flow" style={{ "--lanes": lanes.length } as CSSProperties}>
              <Tracks view={view} rows={rows} lanes={lanes} />
              {rows.map((row) => {
                if (row.kind === "date")
                  return (
                    <h3
                      key={row.day.stamp}
                      tabIndex={-1}
                      ref={(el) => {
                        if (el) dates.current.set(row.day.stamp, el);
                        else dates.current.delete(row.day.stamp);
                      }}
                    >
                      {heading.format(row.day.stamp)}
                    </h3>
                  );
                const isGroup = row.kind === "group";
                const { event, project: lane, type: tag } = isGroup ? row.first : row.entry;
                const pos = (lanes.indexOf(lane) + 0.5) / lanes.length;
                const dim = !matches(lane, tag);
                return (
                  <MonitorButton
                    key={isGroup ? `run-${event.ulid}` : event.ulid}
                    variant="ghost"
                    className="jt-row"
                    data-dim={dim}
                    data-group={isGroup}
                    style={{ "--ink": lane.color, "--position": pos } as CSSProperties}
                    aria-label={
                      isGroup
                        ? `${row.open ? "Collapse" : "Expand"} ${row.count} events for ${lane.label}`
                        : undefined
                    }
                    aria-expanded={isGroup ? row.open : undefined}
                    title={isGroup ? undefined : new Date(event.timestamp * 1000).toLocaleString()}
                    onClick={() => (isGroup ? toggle(event.ulid) : inspect(event.ulid))}
                  >
                    <span className="jt-marker" aria-hidden="true">
                      {isGroup && <small>×{row.count}</small>}
                    </span>
                    {isGroup ? (
                      <ChevronRight className="jt-caret" />
                    ) : (
                      <>
                        <span className="jt-id">{event.ulid}</span>
                        <span className="jt-kind" style={tone(tag.color)}>
                          {tag.label}
                        </span>
                      </>
                    )}
                    <span className="jt-badge" title={lane.label}>
                      {lane.label}
                    </span>
                    {isGroup && <span className="jt-total">{row.count} events</span>}
                    <span className="jt-summary" dir="auto">
                      {isGroup && row.open ? "Collapse run" : event.content}
                    </span>
                    <span className="jt-age">
                      {isGroup && <>{age(row.last.event.timestamp)} → </>}
                      {age(event.timestamp)}
                    </span>
                  </MonitorButton>
                );
              })}
            </div>
          </PanelScrollArea>
        </div>
      ) : (
        <MonitorEmpty title="No events yet" compact>
          Add a record in the knowledge library or journal to start your timeline.
        </MonitorEmpty>
      )}
    </section>
  );
}

export function Timeline() {
  return (
    <Read<MemoryEvent[]> route="events?limit=1000">{(events) => <Journal events={events} />}</Read>
  );
}
