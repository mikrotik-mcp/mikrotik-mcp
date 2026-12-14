import { useId, useState } from "react";
import {
  ArrowUpRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  GitBranch,
  Layers,
  RefreshCw,
  Sparkles,
  Spline,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { PanelScrollArea } from "../dashboard-scroll";
import {
  MonitorButton,
  MonitorEmpty,
  MonitorNote,
  MonitorSearch,
  MonitorSelect,
} from "../monitoring-ui";
import { Field, TextInput } from "../kit";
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
  new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
function dateRange(a: Arc) {
  const end = new Date(a.ended).toLocaleDateString(undefined, {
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
          <h1>Narrative arcs</h1>
          <p>Follow related memories across events.</p>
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

function ArcBrowser({ rows }: { rows: Arc[] }) {
  const [query, search] = useState("");
  const [choice, select] = useState("");
  const term = query.trim().toLowerCase();
  const matches = rows.filter((a) =>
    [a.entity, a.title, a.summary].some((v) => v.toLowerCase().includes(term)),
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
    <>
      {previews.length > 0 && (
        <div className="ma-preview">
          <Badge variant="secondary">
            <span className="inline-flex items-center gap-1">
              <Layers className="size-3" aria-hidden="true" /> Preview
            </span>
          </Badge>
          <span>
            <b>
              {previews.length} {previews.length === 1 ? "arc" : "arcs"}
            </b>{" "}
            across <b>{previews.reduce((n, a) => n + a.n_events, 0)} events</b>. Choose{" "}
            <b>Cluster arcs</b> to save these groups.
          </span>
        </div>
      )}
      <div className="ma-browser">
        <section className="ma-index">
          <div className="ma-index-head">
            <h2>
              Storylines <span>{matches.length}</span>
            </h2>
            <MonitorSearch
              label="Search arcs"
              placeholder="Search arcs…"
              value={query}
              onChange={search}
            />
            {current && (
              <div className="ma-compact">
                <MonitorSelect
                  label="Selected storyline"
                  value={keyOf(current)}
                  onChange={select}
                  options={matches.map((a) => ({
                    value: keyOf(a),
                    label: `${a.title} · ${a.n_events} ${a.n_events === 1 ? "event" : "events"}`,
                  }))}
                />
              </div>
            )}
          </div>
          <PanelScrollArea className="ma-list" orientation="vertical">
            {matches.map((a) => (
              <button
                type="button"
                className="ma-option"
                key={keyOf(a)}
                aria-pressed={a === current}
                onClick={() => select(keyOf(a))}
              >
                {a.source === "ollama" ? <Sparkles /> : <Spline />}
                <span>
                  <strong dir="auto">{a.source === "ollama" ? a.title : a.entity}</strong>
                  <small>{dateRange(a)}</small>
                </span>
                <b>{a.n_events}</b>
              </button>
            ))}
          </PanelScrollArea>
        </section>
        {current ? (
          <Story key={keyOf(current)} arc={current} />
        ) : (
          <MonitorEmpty title="No matching arcs">
            Try another entity or clear the search.
          </MonitorEmpty>
        )}
      </div>
    </>
  );
}

function Story({ arc }: { arc: Arc }) {
  const { openLibrary } = useWorkspace();
  const [page, setPage] = useState(0);
  const pages = Math.ceil(arc.n_events / pageSize);
  const offset = Math.min(pages - 1, page) * pageSize;
  const route = `arc_events?source=${arc.source}&id=${arc.id}&offset=${offset}`;
  return (
    <article className="ma-story">
      <header>
        <div>
          <div className="ma-meta">
            <span>{sourceLabel[arc.source]}</span> · {dateRange(arc)} · {arc.n_events}{" "}
            {arc.n_events === 1 ? "event" : "events"}
          </div>
          <h2 dir="auto">{arc.source === "ollama" ? arc.title : arc.entity}</h2>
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
          <Sparkles />
          <div>
            <strong>{arc.entity}</strong>
            <p dir="auto">{arc.summary}</p>
          </div>
        </div>
      )}
      <Read<MemoryEvent[]> route={route}>
        {(events) =>
          events.length && events.every((e) => e.top_entities[0]?.name === arc.entity) ? (
            <EventTrail key={route} events={events} offset={offset} />
          ) : (
            <MonitorNote>
              These events have changed. Refresh arcs to load current groups.
            </MonitorNote>
          )
        }
      </Read>
      {pages > 1 && (
        <footer>
          <MonitorButton
            size="sm"
            disabled={!offset}
            icon={<ChevronLeft />}
            onClick={() => setPage(offset / pageSize - 1)}
          >
            Previous
          </MonitorButton>
          {offset / pageSize + 1} / {pages}
          <MonitorButton
            size="sm"
            disabled={offset / pageSize + 1 >= pages}
            onClick={() => setPage(offset / pageSize + 1)}
          >
            Next <ChevronRight />
          </MonitorButton>
        </footer>
      )}
    </article>
  );
}

// A shared baseline places events in chronological order, independent of elapsed time.
function EventTrail({ events, offset }: { events: MemoryEvent[]; offset: number }) {
  const { inspect } = useWorkspace();
  const gradient = useId();
  const [hover, focus] = useState<number>();
  const n = events.length;
  const x = (i: number) => (n === 1 ? 300 : 22 + (556 * i) / (n - 1));
  const active = hover === undefined ? undefined : events[hover];
  return (
    <>
      <div className="ma-plot">
        <PanelScrollArea orientation="horizontal">
          <div
            className="ma-graph"
            style={{ minWidth: n * 26 }}
            title="Dots are events in chronological order. Select a dot to inspect the event."
          >
            <svg viewBox="0 0 600 172" preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <linearGradient id={gradient}>
                  <stop stopColor="var(--success)" />
                  <stop offset="0.55" stopColor="var(--chart-1)" />
                  <stop offset="1" stopColor="var(--entity-3)" />
                </linearGradient>
                <linearGradient id={`${gradient}-wash`} x2="0" y2="1">
                  <stop stopColor="var(--chart-1)" stopOpacity=".16" />
                  <stop offset="1" stopColor="var(--chart-1)" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path d="M0 152 H600" stroke="var(--line-2)" />
              {events.map((event, i) => {
                if (!i) return null;
                const h = 136 * Math.sqrt(i / (n - 1));
                const path = `M${x(0)} 152 C${x(0)} ${152 - h * 1.3} ${x(i)} ${152 - h * 1.3} ${x(i)} 152`;
                return (
                  <path
                    key={event.ulid}
                    d={path}
                    className="ma-link"
                    pathLength={1}
                    stroke={`url(#${gradient})`}
                    strokeWidth={hover === i || i === n - 1 ? 2 : 1.35}
                    opacity={active && hover !== 0 && hover !== i ? 0.18 : 1}
                    fill={i === n - 1 ? `url(#${gradient}-wash)` : "none"}
                  />
                );
              })}
            </svg>
            <div className="ma-points">
              {events.map((e, i) => (
                <button
                  type="button"
                  key={e.ulid}
                  aria-label={`Open event ${offset + i + 1} · ${date(e.timestamp)}`}
                  onFocus={() => focus(i)}
                  onBlur={() => focus(undefined)}
                  onMouseEnter={() => focus(i)}
                  onMouseLeave={() => focus(undefined)}
                  data-hot={active === e || undefined}
                  style={{ left: `${x(i) / 6}%` }}
                  onClick={() => inspect(e.ulid)}
                >
                  <i />
                </button>
              ))}
            </div>
          </div>
        </PanelScrollArea>
        <div className="ma-axis">
          {active ? (
            <span>
              #{offset + (hover ?? 0) + 1} · {date(active.timestamp)} · {active.event_type}
            </span>
          ) : (
            <>
              <span>{date(events[0]!.timestamp)}</span>
              {n > 1 && <span>{date(events[n - 1]!.timestamp)}</span>}
            </>
          )}
        </div>
      </div>
      <div className="ma-history">
        <h3>Event history</h3>
        <span>Oldest first</span>
      </div>
      <PanelScrollArea className="ma-events" orientation="vertical">
        {events.map((e, i) => (
          <button
            key={e.ulid}
            type="button"
            className="ma-event"
            data-hot={active === e || undefined}
            onFocus={() => focus(i)}
            onBlur={() => focus(undefined)}
            onMouseEnter={() => focus(i)}
            onMouseLeave={() => focus(undefined)}
            onClick={() => inspect(e.ulid)}
          >
            <span className="ma-order">{String(i + offset + 1).padStart(2, "0")}</span>
            <span>
              <span className="ma-date">
                <Badge variant="secondary">{e.event_type}</Badge> {date(e.timestamp)}
              </span>
              <span className="ma-copy" dir="auto">
                {e.content}
              </span>
            </span>
            <ArrowUpRight />
          </button>
        ))}
      </PanelScrollArea>
    </>
  );
}
