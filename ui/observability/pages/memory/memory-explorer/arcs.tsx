import { tabTrack } from "../../../kit/tab-track";
import { displayDatesInText } from "../../../lib/display-date";
import { useId, useState } from "react";
import {
  ArrowUpRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  GitBranch,
  ArrowDownWideNarrow,
  Clock3,
  Pin,
  RefreshCw,
  Sparkles,
  Spline,
} from "lucide-react";
import type { CSSProperties } from "react";
import { journalTypes } from "./journal";
import { PanelScrollArea } from "../../../app/dashboard-scroll";
import {
  MonitorButton,
  MonitorEmpty,
  MonitorNote,
  MonitorSearch,
  MonitorSelect,
  MonitorSwitch,
} from "../../../components/monitoring-ui";
import { Field, TextInput } from "../../../kit";
import { Confirm, date, Read, useWorkspace, write } from "./shared";
import type { MemoryEvent } from "./shared";
import "./arcs.css";

interface Arc {
  source: "preview" | "local" | "ollama";
  id: number;
  title: string;
  entity: string;
  summary: string;
  n_events: number;
  started: number;
  ended: number;
}

// Keep selection when the user saves a preview. Generated IDs have their own namespace.
const keyOf = (a: Arc) =>
  `${a.source === "ollama" ? "ollama" : "local"}-${a.id}-${a.started}-${a.entity}`;
const pageSize = 24;
const sourceLabel = { preview: "Preview", local: "Clustered", ollama: "Ollama" };
const day = (ms: number) =>
  new Date(ms).toLocaleDateString("en-GB", { month: "short", day: "numeric" });
function dateRange(a: Arc) {
  const end = new Date(a.ended).toLocaleDateString("en-GB", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return new Date(a.started).toDateString() === new Date(a.ended).toDateString()
    ? end
    : `${day(a.started)} – ${end}`;
}

export function Arcs() {
  const { refresh } = useWorkspace();
  const [dialog, open] = useState<"local" | "ollama">();
  const [model, setModel] = useState("");
  const [notice, setNotice] = useState("");
  const generate = dialog === "ollama";
  return (
    <section className="ma-view" aria-label="Narrative arcs">
      <header className="ma-head">
        <div>
          <h2>Narrative arcs</h2>
          <p>Explore how related memories unfold over time.</p>
        </div>
        <div className="ma-actions">
          <MonitorButton
            variant="ghost"
            aria-label="Refresh arcs"
            title="Refresh arcs"
            icon={<RefreshCw />}
            onClick={() => {
              setNotice("");
              refresh();
            }}
          />
          <MonitorButton icon={<Sparkles />} onClick={() => open("ollama")}>
            Summarize
          </MonitorButton>
          <MonitorButton variant="primary" icon={<GitBranch />} onClick={() => open("local")}>
            Cluster arcs
          </MonitorButton>
        </div>
      </header>
      {notice && <MonitorNote role="status">{notice}</MonitorNote>}
      <Read<Arc[]> route="arcs?preview=1">{(rows) => <ArcBrowser rows={rows} />}</Read>
      {dialog && (
        <Confirm
          title={generate ? "Generate summaries" : "Cluster arcs"}
          onCancel={() => open(undefined)}
          onConfirm={async () => {
            if (generate && !model.trim())
              throw new Error("Enter an installed local Ollama model.");
            const result = await write<{ count?: number }>("run", {
              cmd: "arcs",
              model: generate ? model.trim() : undefined,
            });
            setNotice(
              generate
                ? `Ollama finished. ${result.count ?? 0} arcs updated.`
                : "Local groups rebuilt from active events.",
            );
          }}
        >
          {generate ? (
            <>
              <p>
                Send event text to Ollama on this host and save the summaries separately. Each run
                considers up to 20 unassigned records from the last 60 days.
              </p>
              <Field label="Local Ollama model">
                <TextInput
                  value={model}
                  placeholder="Installed model name"
                  maxLength={100}
                  onChange={setModel}
                />
              </Field>
            </>
          ) : (
            <p>
              Rebuild local groups from linked records and weekly activity for each entity? This
              replaces the previous local grouping. Events and Ollama summaries stay intact.
            </p>
          )}
        </Confirm>
      )}
    </section>
  );
}

const orders = [
  { value: "latest", label: "Latest activity" },
  { value: "events", label: "Most events" },
  { value: "span", label: "Longest span" },
];
const span = (arc: Arc) => arc.ended - arc.started;
function elapsed(ms: number) {
  const s = Math.floor(ms / 1000);
  if (s < 60) return ms > 0 && !s ? "<1s" : `${s}s`;
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`;
  if (h) return `${h}h ${m % 60}m`;
  return `${m}m ${s % 60}s`;
}
const titleOf = (a: Arc) => (a.source === "ollama" ? a.title : a.entity);
function eventCount(n: number) {
  return `${n} ${n === 1 ? "event" : "events"}`;
}
const swatches = ["--success", "--entity-3", "--chart-1", "--chart-3", "--entity-7", "--entity-1"];
const tint = (color: string) => ({ "--arc-color": color }) as CSSProperties;

function ArcBrowser({ rows }: { rows: Arc[] }) {
  const [query, search] = useState("");
  const [choice, select] = useState("");
  const [order, sort] = useState("latest");
  const [sourceFilter, filter] = useState("all");
  const term = query.trim().toLowerCase();
  const sources = [...new Set(rows.map((a) => a.source))];
  const source =
    sources.find((s) => s === sourceFilter) ??
    (sourceFilter === "preview" && sources.includes("local") ? "local" : "all");
  const entities = [...new Set(rows.map((a) => a.entity))];
  const matches = rows
    .filter(
      (a) =>
        (source === "all" || source === a.source) &&
        [a.entity, a.title, a.summary].some((v) => v.toLowerCase().includes(term)),
    )
    .sort(
      (a, b) =>
        (order === "events" ? b.n_events - a.n_events : order === "span" ? span(b) - span(a) : 0) ||
        b.ended - a.ended,
    );
  const current = matches.find((a) => keyOf(a) === choice) ?? matches[0];
  const previews = rows.filter((a) => a.source === "preview");
  if (!rows.length)
    return (
      <div className="ma-empty">
        <Spline aria-hidden="true" />
        <MonitorEmpty title="No related events yet">
          Local arcs need at least two active events for the same entity, linked together or
          recorded in the same week. Add memories and refresh to preview them here.
        </MonitorEmpty>
      </div>
    );
  return (
    <div className="ma-browser">
      <section className="ma-index">
        <div className="ma-index-head">
          <h3>
            Storylines <span>{matches.length}</span>
          </h3>
          <MonitorSearch
            label="Search arcs"
            placeholder="Search arcs…"
            value={query}
            onChange={search}
          />
          <div className="ma-filters">
            <ArrowDownWideNarrow size={16} aria-hidden />
            <MonitorSelect label="Sort arcs" value={order} options={orders} onChange={sort} />
            {sources.length > 1 && (
              <MonitorSelect
                label="Arc source"
                value={source}
                onChange={filter}
                options={[
                  { value: "all", label: "All sources" },
                  ...sources.map((s) => ({ value: s, label: sourceLabel[s] })),
                ]}
              />
            )}
          </div>
          {current && (
            <div className="ma-compact">
              <MonitorSelect
                label="Selected storyline"
                value={keyOf(current)}
                onChange={select}
                options={matches.map((a) => ({
                  value: keyOf(a),
                  label: `${titleOf(a)} · ${dateRange(a)} · ${eventCount(a.n_events)}`,
                }))}
              />
            </div>
          )}
        </div>
        <PanelScrollArea
          className="ma-list"
          orientation="vertical"
          key={JSON.stringify([term, source, order])}
        >
          {matches.map((a) => (
            <button
              type="button"
              className="ma-option"
              key={keyOf(a)}
              aria-pressed={a === current}
              title={`${titleOf(a)} · ${dateRange(a)} · ${eventCount(a.n_events)}`}
              style={tint(`var(${swatches[entities.indexOf(a.entity) % swatches.length]})`)}
              onClick={() => select(keyOf(a))}
            >
              <span className="ma-symbol">
                {a.source === "ollama" ? (
                  <Sparkles size={17} />
                ) : (
                  <svg
                    viewBox="0 0 32 26"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    aria-hidden
                  >
                    {[9, 18, 27].map((w) => (
                      <path key={w} d={`M2 22 c0 -${w} ${w} -${w} ${w} 0`} />
                    ))}
                  </svg>
                )}
              </span>
              <span>
                <strong dir="auto">{titleOf(a)}</strong>
                <small>{dateRange(a)}</small>
              </span>
              <b>{a.n_events}</b>
            </button>
          ))}
        </PanelScrollArea>
        {previews.length > 0 && (
          <div className="ma-preview">
            <strong>
              {previews.length} preview {previews.length === 1 ? "arc" : "arcs"} ·{" "}
              {eventCount(previews.reduce((n, a) => n + a.n_events, 0))}
            </strong>
            <span>Choose Cluster arcs to save these groups.</span>
          </div>
        )}
      </section>
      {current ? (
        <Story key={keyOf(current)} arc={current} />
      ) : (
        <MonitorEmpty
          icon={<Spline />}
          title="No matching arcs"
          action={
            <MonitorButton
              onClick={() => {
                search("");
                filter("all");
              }}
            >
              Clear filters
            </MonitorButton>
          }
        >
          Try another entity, title or summary.
        </MonitorEmpty>
      )}
    </div>
  );
}

function Story({ arc }: { arc: Arc }) {
  const { openLibrary } = useWorkspace();
  const [page, setPage] = useState(0);
  const [full, expand] = useState(false);
  const pages = Math.max(1, Math.ceil(arc.n_events / pageSize));
  const offset = Math.min(pages - 1, page) * pageSize;
  const route = `arc_events?source=${arc.source}&id=${arc.id}&offset=${offset}`;
  return (
    <article className="ma-story">
      <header>
        <div>
          <div className="ma-meta">
            <span>{sourceLabel[arc.source]}</span>
            {dateRange(arc)}
          </div>
          <h3 dir="auto">{titleOf(arc)}</h3>
          <div className="ma-span">
            <Clock3 size={14} />
            {elapsed(span(arc))} · {eventCount(arc.n_events)}
          </div>
        </div>
        <MonitorButton
          variant="ghost"
          size="sm"
          icon={<BookOpen />}
          onClick={() => openLibrary(arc.entity)}
        >
          Open in library
        </MonitorButton>
      </header>
      {arc.source === "ollama" && (
        <div className="ma-summary">
          <Sparkles size={16} />
          <div>
            <strong>{arc.entity}</strong>
            <p dir="auto">{arc.summary}</p>
          </div>
        </div>
      )}
      {pages > 1 && (
        <div className="ma-paging">
          <MonitorButton
            size="sm"
            disabled={!offset}
            icon={<ChevronLeft />}
            onClick={() => setPage(offset / pageSize - 1)}
          >
            Previous
          </MonitorButton>
          <span>
            {offset + 1 === arc.n_events
              ? `Event ${arc.n_events}`
              : `Events ${offset + 1}–${Math.min(offset + pageSize, arc.n_events)}`}{" "}
            of {arc.n_events}
          </span>
          <MonitorButton
            size="sm"
            disabled={offset / pageSize + 1 >= pages}
            onClick={() => setPage(offset / pageSize + 1)}
          >
            Next <ChevronRight />
          </MonitorButton>
        </div>
      )}
      <Read<MemoryEvent[]> route={route}>
        {(events) =>
          events.length && events.every((e) => e.top_entities[0]?.name === arc.entity) ? (
            <EventTrail key={route} events={events} offset={offset} full={full} expand={expand} />
          ) : (
            <MonitorNote>
              These events have changed. Refresh arcs to load current groups.
            </MonitorNote>
          )
        }
      </Read>
    </article>
  );
}

// Arc height follows event order. Elapsed time is shown separately in the history.
function Ribbons({
  hot,
  muted,
  highlight,
  open,
}: {
  hot?: number;
  muted: boolean[];
  highlight: (index?: number) => void;
  open: (index: number) => void;
}) {
  const length = muted.length;
  const id = useId();
  return (
    <svg viewBox="0 0 600 180" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={id}>
          <stop stopColor="var(--success)" />
          <stop offset=".46" stopColor="var(--chart-1)" />
          <stop offset="1" stopColor="var(--entity-3)" />
        </linearGradient>
        <linearGradient id={`${id}-wash`} x2="0" y2="1">
          <stop stopColor="var(--chart-1)" stopOpacity=".15" />
          <stop offset="1" stopColor="var(--chart-1)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {Array.from({ length: length - 1 }, (_, j) => {
        const i = length - 1 - j;
        const x = (600 * i) / (length - 1);
        const h = 156 * (i / (length - 1)) ** 0.68;
        const curve = (height: number) =>
          `M0 180 C0 ${180 - (height * 4) / 3} ${x} ${180 - (height * 4) / 3} ${x} 180`;
        const fade = hot === undefined ? muted[i] : hot !== 0 && hot !== i;
        return (
          <g
            key={i}
            className="ma-ribbon"
            opacity={fade ? 0.13 : 1}
            stroke={`url(#${id})`}
            fill="none"
          >
            <path
              d={curve(h)}
              fill={i === length - 1 ? `url(#${id}-wash)` : "none"}
              strokeWidth={hot === i ? 3 : 1.75}
              vectorEffect="non-scaling-stroke"
            />
            <path d={curve(h)} strokeWidth={hot === i ? 9 : 5} opacity=".22" className="ma-halo" />
            {(length > 12 ? [] : [0.96, 0.92, 0.88]).map((scale, k) => (
              <path
                key={scale}
                d={curve(h * scale)}
                opacity={0.5 - k * 0.13}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <path
              d={curve(h)}
              pathLength="100"
              strokeDasharray="3 97"
              className="ma-tracer"
              strokeWidth="2.5"
              style={{ animationDelay: `${-i * 0.83}s` }}
            />
            <path
              d={curve(h)}
              className="ma-hit"
              stroke="transparent"
              strokeWidth={length > 12 ? 6 : 12}
              vectorEffect="non-scaling-stroke"
              onMouseEnter={() => highlight(i)}
              onMouseLeave={() => highlight()}
              onClick={() => open(i)}
            />
          </g>
        );
      })}
    </svg>
  );
}

function EventTrail({
  events,
  offset,
  full,
  expand,
}: {
  events: MemoryEvent[];
  offset: number;
  full: boolean;
  expand: (value: boolean) => void;
}) {
  const { inspect } = useWorkspace();
  const [hover, focus] = useState<number>();
  const [type, filter] = useState("");
  const types = journalTypes(events);
  const selected = types.some((t) => t.key === type) ? type : "";
  const active = hover === undefined ? undefined : events[hover];
  const muted = events.map((e) => !!selected && selected !== e.event_type);
  const color = (e: MemoryEvent) => types.find((t) => t.key === e.event_type)!.color;
  const interact = (e: MemoryEvent, i: number) => ({
    onFocus: () => focus(i),
    onBlur: () => focus(undefined),
    onMouseEnter: () => focus(i),
    onMouseLeave: () => focus(undefined),
    "data-hot": active === e || undefined,
    style: tint(color(e)),
    "aria-haspopup": "dialog" as const,
    onClick: () => inspect(e.ulid),
  });
  const n = events.length;
  const number = (i: number) => String(offset + i + 1).padStart(2, "0");
  return (
    <>
      <div className="ma-plot">
        <PanelScrollArea orientation="horizontal">
          <div className="ma-graph" data-single={n === 1} style={{ minWidth: n * 30 + 28 }}>
            <Ribbons
              hot={hover}
              muted={muted}
              highlight={focus}
              open={(i) => inspect(events[i].ulid)}
            />
            <div className="ma-points">
              {events.map((e, i) => (
                <div
                  className="ma-stop"
                  key={e.ulid}
                  style={{ left: `${n === 1 ? 50 : (100 * i) / (n - 1)}%` }}
                >
                  <button
                    type="button"
                    {...interact(e, i)}
                    data-muted={muted[i]}
                    aria-label={`Open event ${offset + i + 1} · ${e.event_type} · ${date(e.timestamp)}`}
                  >
                    <i />
                    {number(i)}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </PanelScrollArea>
        <div className="ma-axis">
          {active && hover !== undefined ? (
            <span>
              #{number(hover)} · {date(active.timestamp)} · {active.event_type}
            </span>
          ) : (
            <>
              <span>{date(events[0].timestamp)}</span>
              {n > 1 && <span>{date(events[n - 1].timestamp)}</span>}
            </>
          )}
        </div>
      </div>
      <div className="ma-history">
        <h4>Event history</h4>
        <label>
          Full text <MonitorSwitch label="Show full event text" checked={full} onChange={expand} />
        </label>
      </div>
      <div
        ref={tabTrack}
        className="ma-types"
        role="group"
        aria-label="Filter this page by event type"
      >
        <MonitorButton
          size="sm"
          variant="ghost"
          aria-pressed={!selected}
          onClick={() => filter("")}
        >
          All <b>{n}</b>
        </MonitorButton>
        {types.map((t) => (
          <MonitorButton
            key={t.key}
            size="sm"
            variant="ghost"
            style={tint(t.color)}
            aria-pressed={selected === t.key}
            onClick={() => filter(selected === t.key ? "" : t.key)}
          >
            <i />
            {t.label} <b>{t.count}</b>
          </MonitorButton>
        ))}
      </div>
      <PanelScrollArea className="ma-events" orientation="vertical" key={selected}>
        {events.map((e, i) =>
          muted[i] ? null : (
            <button key={e.ulid} type="button" className="ma-event" {...interact(e, i)}>
              <span className="ma-order">{number(i)}</span>
              <span>
                <span className="ma-date">
                  <strong>{e.event_type}</strong>
                  {e.metadata?.pinned && <Pin aria-label="Pinned" size={13} />}
                  <time dateTime={new Date(e.timestamp * 1000).toISOString()}>
                    {date(e.timestamp)}
                  </time>
                  {i > 0 && (
                    <span title="Time since the previous event in the arc">
                      +{elapsed((e.timestamp - events[i - 1].timestamp) * 1000)}
                    </span>
                  )}
                </span>
                <span className="ma-copy" data-full={full} dir="auto">
                  {displayDatesInText(e.content)}
                </span>
              </span>
              <ArrowUpRight size={15} />
            </button>
          ),
        )}
      </PanelScrollArea>
    </>
  );
}
