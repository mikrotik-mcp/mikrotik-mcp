import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import { useEffect, useId, useRef, useState } from "react";
import type { CSSProperties } from "react";
import {
  ArrowUpRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Layers3,
  SearchX,
  Waypoints,
  X,
} from "lucide-react";
import {
  MonitorButton,
  MonitorPanel,
  MetricStrip,
  Metric,
  MonitorEmpty,
  MonitorNote,
  MonitorSearch,
  MonitorSelect,
  Segmented,
} from "../monitoring-ui";
import { RowDrawer, RowMore, RowMenu, DetailList, tipProps } from "../kit";
import { glyphs, RecentEvents } from "./map-selection";
import type { Entity, Stats, MemoryEvent } from "./shared";
import { Read, useWorkspace, useData, date, pct, Bars } from "./shared";
import "./entities.css";
import { kindColor } from "./graph";

export function Overview() {
  return (
    <Read<Stats> route="stats">
      {({ workspace: { events: e }, graph: g }) => (
        <div className="me-stack">
          <MonitorPanel title="Workspace" description="At a glance">
            <MetricStrip label="Workspace metrics" className="mx-overview">
              <Metric label="Events total" value={e.total} />
              <Metric label="Active" value={e.active} />
              <Metric label="Pinned" value={e.pinned} />
              <Metric label="Archived" value={e.archived} />
              <Metric label="Mean importance" value={e.mean_importance?.toFixed(2) ?? "—"} />
              <Metric label="Entities" value={g.n_entities} />
              <Metric label="Connections" value={g.n_edges} />
            </MetricStrip>
          </MonitorPanel>
          <Read<{ series: { day: string; n: number }[]; total: number }> route="activity?days=90">
            {(a) => (
              <Bars
                items={a.series.map((b) => ({ label: b.day, value: b.n }))}
                title="Activity"
                description={`Records over time · last 90 days · ${a.total} events`}
              />
            )}
          </Read>
          <MonitorPanel title="Entity types" description="By entity count">
            {Object.entries(g.by_kind)
              .sort((a, b) => b[1] - a[1])
              .map(([kind, n]) => (
                <div className="mx-kind" key={kind}>
                  <span>{kind}</span>
                  <div>
                    <i
                      style={{
                        width: pct(n / Math.max(1, ...Object.values(g.by_kind))),
                        background: kindColor(kind),
                      }}
                    />
                  </div>
                  <strong>{n}</strong>
                </div>
              ))}
            {!g.n_entities && <MonitorEmpty compact title="No entities yet" />}
          </MonitorPanel>
        </div>
      )}
    </Read>
  );
}

const orderOptions = [
  { value: "mentions", label: "Most mentions" },
  { value: "recent", label: "Last seen" },
  { value: "name", label: "Name A–Z" },
  { value: "fewest", label: "Fewest mentions" },
];
const colors = [
  "--success",
  "--entity-5",
  "--chart-1",
  "--entity-8",
  "--entity-6",
  "--entity-2",
  "--chart-3",
  "--entity-1",
  "--entity-3",
  "--entity-7",
];
const tint = (entity: Entity) =>
  ({ "--en-color": `var(${colors[(entity.id - 1) % colors.length]})` }) as CSSProperties;
const seen = (n: Entity) => (n.last_seen > 0 ? date(n.last_seen) : "—");
const compactTime = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const mentionCount = (n: number) =>
  `${n.toLocaleString()} active ${n === 1 ? "mention" : "mentions"}`;

// One scale across pages. The outlined pad remains visible for entities with no mentions.
function Tower({ height }: { height: number }) {
  const id = useId();
  const face = `M-43 0 V-${height} L43 -${height} V0 L0 21Z`;
  return (
    <svg className="en-tower" viewBox="-66 -152 132 190" aria-hidden fill="none">
      <defs>
        <linearGradient id={id} x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".85" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".17" />
        </linearGradient>
        <path
          id={`${id}-plate`}
          d="M-41 -2 L-4 -20 Q0 -22 4 -20 L41 -2 Q45 0 41 2 L4 20 Q0 22 -4 20 L-41 2 Q-45 0 -41 -2Z"
        />
      </defs>
      <use
        href={`#${id}-plate`}
        transform="translate(0 3) scale(1.37)"
        stroke="currentColor"
        opacity=".36"
        strokeDasharray="2 3"
      />
      <use
        href={`#${id}-plate`}
        transform="translate(0 4) scale(1.14)"
        stroke="currentColor"
        strokeWidth="2"
        fill="currentColor"
        fillOpacity=".18"
        className="en-glow"
      />
      <use
        href={`#${id}-plate`}
        transform="scale(1.14)"
        stroke="currentColor"
        fill="var(--surface-2)"
      />
      {height > 0 && (
        <>
          <path d={face} fill="var(--surface-2)" />
          <path d={face} fill={`url(#${id})`} />
          <path
            d={`M0 21 v-${height} l43 -21 v${height}Z`}
            fill="var(--background)"
            opacity=".34"
          />
          {Array.from({ length: Math.ceil(height / 12) }, (_, i) => (
            <g key={i} transform={`translate(0 ${-12 * i})`}>
              <path d="M-43 0L0 21L43 0" stroke="var(--surface-2)" strokeWidth="2.8" />
              <path d="M-43 1L0 22L43 1" stroke="currentColor" opacity=".9" />
              <path
                d="M7 13l4 -2 M14 9.5l4 -2"
                stroke="currentColor"
                strokeLinecap="round"
                strokeWidth="2"
              />
            </g>
          ))}
          <path
            d={`M0 21v-${height} M-43 0v-${height} M43 0v-${height}`}
            stroke="currentColor"
            opacity=".78"
          />
          <g transform={`translate(0 -${height})`}>
            <use href={`#${id}-plate`} fill="var(--surface-2)" />
            <use
              href={`#${id}-plate`}
              fill="currentColor"
              fillOpacity=".78"
              stroke="currentColor"
              strokeWidth="1.75"
              className="en-glow"
            />
            <use
              href={`#${id}-plate`}
              transform="scale(.68)"
              stroke="var(--surface-2)"
              strokeWidth="1.5"
              opacity=".6"
            />
            <use
              href={`#${id}-plate`}
              transform="scale(.38)"
              fill="currentColor"
              stroke="var(--foreground)"
              strokeWidth="2"
            />
          </g>
        </>
      )}
    </svg>
  );
}

type DirectoryProps = {
  rows: Entity[];
  peak: number;
  selected?: number;
  open: (id: number) => void;
};

function Skyline({ rows, peak, selected, open }: DirectoryProps) {
  const selectedIndex = rows.findIndex((n) => n.id === selected);
  const [offset, move] = useState(Math.max(0, selectedIndex));
  const [lastIndex, track] = useState(selectedIndex);
  if (lastIndex !== selectedIndex) {
    track(selectedIndex);
    if (selectedIndex >= 0) move(selectedIndex);
  }
  const [size, resize] = useState(5);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => resize(entry.contentRect.width < 540 ? 3 : 5));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const start = Math.floor(Math.min(offset, rows.length - 1) / size) * size;
  const end = Math.min(start + size, rows.length);
  return (
    <section className="en-sky" data-empty={!peak} ref={ref} aria-label="Mentions by entity">
      <header>
        <h3>
          <Layers3 size={17} />
          Active mentions
        </h3>
        <div className="en-pager">
          <span aria-live="polite">
            {start + 1}–{end} of {rows.length}
          </span>
          <MonitorButton
            size="sm"
            disabled={!start}
            aria-label="Previous entities"
            onClick={() => move(start - size)}
          >
            <ChevronLeft />
          </MonitorButton>
          <MonitorButton
            size="sm"
            disabled={end === rows.length}
            aria-label="Next entities"
            onClick={() => move(end)}
          >
            <ChevronRight />
          </MonitorButton>
        </div>
      </header>
      <div className="en-city">
        {rows.slice(start, end).map((n) => {
          const height = peak ? (112 * n.mentions) / peak : 0;
          return (
            <button
              type="button"
              className="en-building"
              key={n.id}
              style={tint(n)}
              aria-label={`Inspect ${n.name}, ${mentionCount(n.mentions)}`}
              aria-pressed={selected === n.id}
              onClick={() => open(n.id)}
              {...tipProps({
                title: n.name,
                sub: n.kind,
                rows: [
                  { label: "Mentions", value: n.mentions },
                  { label: "Last seen", value: seen(n) },
                ],
              })}
            >
              <span className="en-structure">
                <strong style={{ bottom: peak ? `${(height + 68) / 1.9}%` : "79%" }}>
                  {n.mentions.toLocaleString()}
                </strong>
                <Tower height={height} />
              </span>
              <span className="en-label" dir="auto">
                {n.name}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function EntityDrawer({ rows, selected, open, close }: DirectoryProps & { close: () => void }) {
  const { openLibrary } = useWorkspace();
  const [full, expand] = useState(false);
  const index = rows.findIndex((n) => n.id === selected);
  const current = rows[index];
  return (
    <RowDrawer
      open={!!current}
      onClose={close}
      label="Entity"
      title={current?.name ?? ""}
      meta={current?.kind}
      rowKey={current?.id}
      storageKey="memory-entity"
      nav={{
        index,
        total: rows.length,
        onPrev: index > 0 ? () => open(rows[index - 1].id) : undefined,
        onNext: index + 1 < rows.length ? () => open(rows[index + 1].id) : undefined,
      }}
      primary={
        current && (
          <MonitorButton
            variant="primary"
            icon={<BookOpen />}
            onClick={() => openLibrary(current.name)}
          >
            Open in library
          </MonitorButton>
        )
      }
    >
      {current && (
        <>
          <DetailList
            items={[
              { label: "Mentions", value: current.mentions },
              { label: "Last seen", value: seen(current) },
            ]}
          />
          <div className="en-history">
            <h3>Recent memories</h3>
            <Read<{ events: MemoryEvent[] }>
              route={`entity_events?entity_id=${current.id}&limit=20`}
            >
              {(data) => <RecentEvents events={data.events} full={full} expand={expand} />}
            </Read>
          </div>
        </>
      )}
    </RowDrawer>
  );
}

function Directory({ rows, selected, open, peak }: DirectoryProps) {
  const { openLibrary } = useWorkspace();
  return (
    <Table
      scrollAreaProps={{ orientation: "both", className: "panel-scroll mx-scroll" }}
      className="en-table"
      aria-label="Entities"
    >
      <TableHeader>
        <TableRow>
          {["Entity", "Type", "Mentions", "Last seen", ""].map((label) => (
            <TableHead key={label}>{label}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((n) => {
          const Icon = glyphs.get(n.kind.toLowerCase()) ?? Waypoints;
          const library = () => openLibrary(n.name);
          return (
            <RowMenu
              key={n.id}
              title={n.name}
              row={n}
              onOpen={() => open(n.id)}
              copies={[{ label: "Entity name", value: n.name }]}
              opens={[{ label: "Open in library", onSelect: library }]}
            >
              <TableRow
                style={tint(n)}
                data-selected={n.id === selected}
                onClick={() => open(n.id)}
              >
                <TableHead scope="row">
                  <div className="en-identity">
                    <button
                      type="button"
                      className="en-avatar"
                      aria-label={`Inspect ${n.name}`}
                      aria-haspopup="dialog"
                      aria-expanded={selected === n.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        open(n.id);
                      }}
                    >
                      <Icon size={17} />
                    </button>
                    <div>
                      <button
                        type="button"
                        className="en-name"
                        title={`Open ${n.name} in library`}
                        onClick={(e) => {
                          e.stopPropagation();
                          library();
                        }}
                      >
                        <span dir="auto">{n.name}</span>
                        <ArrowUpRight size={13} />
                      </button>
                      <small>{n.kind}</small>
                    </div>
                  </div>
                </TableHead>
                <TableCell>
                  <span className="en-kind">{n.kind}</span>
                </TableCell>
                <TableCell>
                  <div className="en-mentions">
                    <span aria-hidden>
                      <i style={{ width: peak ? `${(100 * n.mentions) / peak}%` : "0%" }} />
                    </span>
                    {n.mentions.toLocaleString()}
                  </div>
                  <small>{n.last_seen > 0 ? compactTime.format(n.last_seen * 1000) : "—"}</small>
                </TableCell>
                <TableCell>{seen(n)}</TableCell>
                <TableCell>
                  <RowMore />
                </TableCell>
              </TableRow>
            </RowMenu>
          );
        })}
      </TableBody>
    </Table>
  );
}

export function Entities() {
  const { initialEntityKind } = useWorkspace();
  const [kind, setKind] = useState(initialEntityKind);
  const [query, search] = useState("");
  const [order, sort] = useState("mentions");
  const [emptyOnly, filter] = useState(false);
  const [selected, open] = useState<number>();
  const { data: stats, error } = useData<Stats>("stats");
  const counts = stats?.graph.by_kind ?? {};
  const kinds = Object.keys(counts);
  if (kind && !kinds.includes(kind)) kinds.push(kind);
  const total = kind ? counts[kind] : stats?.graph.n_entities;
  const term = query.trim().toLowerCase();
  const reset = () => {
    setKind("");
    search("");
    filter(false);
    open(undefined);
  };
  return (
    <div className="en-page">
      <header className="en-head">
        <div>
          <h2>Entities</h2>
          <p>Select a tower for details or a name to open the library.</p>
        </div>
        <MonitorSearch
          label="Filter entities"
          value={query}
          onChange={(value) => {
            search(value);
            open(undefined);
          }}
          placeholder="Find an entity…"
        />
      </header>
      {error && (
        <MonitorNote tone="bad" role="alert">
          {error}
        </MonitorNote>
      )}
      <div className="en-tools">
        <Segmented
          label="Entity kind"
          value={kind}
          onChange={(value) => {
            setKind(value);
            open(undefined);
          }}
          options={["", ...kinds].map((k) => ({ value: k, label: k || "All" }))}
        />
        <div className="en-order">
          <MonitorButton
            aria-pressed={emptyOnly}
            size="sm"
            onClick={() => {
              filter(!emptyOnly);
              open(undefined);
            }}
          >
            No mentions
          </MonitorButton>
          <MonitorSelect
            size="sm"
            label="Sort entities"
            value={order}
            options={orderOptions}
            onChange={sort}
          />
        </div>
      </div>
      <Read<Entity[]>
        route={`entities?limit=500${kind ? `&kind=${encodeURIComponent(kind)}` : ""}`}
      >
        {(items) => {
          const rows = items.filter(
            (n) => (!emptyOnly || !n.mentions) && n.name.toLowerCase().includes(term),
          );
          if (order === "name")
            rows.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
          if (order === "recent") rows.sort((a, b) => b.last_seen - a.last_seen);
          if (order === "fewest") rows.sort((a, b) => a.mentions - b.mentions);
          const peak = Math.max(0, ...rows.map((n) => n.mentions));
          const props = { rows, peak, selected, open };
          const filterKey = JSON.stringify([kind, term, order, emptyOnly]);
          return (
            <>
              {total !== undefined && total > items.length && (
                <MonitorNote>
                  Showing the {items.length} most mentioned of {total} entities. Search and sorting
                  apply to these results.
                </MonitorNote>
              )}
              {rows.length ? (
                <div className="en-panel">
                  <Skyline key={filterKey} {...props} />
                  <Directory key={`table-${filterKey}`} {...props} />
                  <EntityDrawer {...props} close={() => open(undefined)} />
                </div>
              ) : (
                <MonitorEmpty
                  icon={<SearchX />}
                  title={kind || term || emptyOnly ? "No matching entities" : "No entities yet"}
                >
                  {kind || term || emptyOnly ? (
                    <MonitorButton size="sm" icon={<X />} onClick={reset}>
                      Clear filters
                    </MonitorButton>
                  ) : (
                    "Add a memory to start exploring entities."
                  )}
                </MonitorEmpty>
              )}
            </>
          );
        }}
      </Read>
    </div>
  );
}
