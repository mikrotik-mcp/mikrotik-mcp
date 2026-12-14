import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent } from "react";
import {
  Aperture,
  Boxes,
  CircleDot,
  Cpu,
  Database,
  FileText,
  Folder,
  Group,
  Link2,
  Maximize,
  Minus,
  Network,
  Orbit,
  Play,
  Plus,
  Radar,
  RotateCcw,
  Router,
  Server,
  Square,
  Tag,
  X,
} from "lucide-react";
import {
  MonitorButton,
  MonitorEmpty,
  MonitorNote,
  MonitorSearch,
  MonitorSelect,
  Segmented,
  StatusDot,
} from "../monitoring-ui";
import { tipProps } from "../kit";
import { PanelScrollArea } from "../dashboard-scroll";
import { analyze, layout } from "./graph";
import type { Graph, Point } from "./graph";
import { date, useData, useWorkspace } from "./shared";
import type { Entity, MemoryEvent, Stats } from "./shared";
const palette = [
  "var(--sig)",
  "var(--brand)",
  "var(--warning)",
  "var(--entity-3)",
  "var(--entity-7)",
  "var(--entity-2)",
  "var(--destructive)",
];
const icons: Record<string, typeof Server> = {
  device: Router,
  router: Router,
  project: Folder,
  concept: Tag,
  tech: Cpu,
  policy: FileText,
  server: Server,
  service: Database,
};
const origin = { x: 0, y: 0, k: 1 };
const colors = [
  { value: "kind", label: "By kind" },
  { value: "cluster", label: "By cluster" },
];
const modes = [
  { value: "all", label: "All edges" },
  { value: "strong", label: "Strong" },
  { value: "project", label: "Within project" },
];

export function MemoryMap() {
  const stats = useData<Stats>("stats", 5000);
  const signature = JSON.stringify(stats.data);
  return <MapData signature={signature} stats={stats.data} error={stats.error} at={stats.at} />;
}
function MapData({
  signature,
  stats,
  error,
  at,
}: {
  signature?: string;
  stats?: Stats;
  error?: string;
  at?: number;
}) {
  const graph = useData<Graph>(signature ? "graph?limit=400" : null, 0, signature);
  const [selected, select] = useState<number>();
  const [query, search] = useState("");
  const [color, setColor] = useState("kind"),
    [mode, setMode] = useState("all"),
    [shape, setShape] = useState("galaxy");
  const [hidden, hide] = useState<string[]>([]);
  const [demo, play] = useState(false);
  const [view, move] = useState(origin),
    [manual, place] = useState(new Map<number, Point>());
  const drag = useRef<{ start: Point; from: Point; node?: number; dragged: boolean } | null>(null);
  const canvas = useRef<SVGSVGElement>(null);
  const [size, resize] = useState({ width: 860, height: 580 });
  const { width: w, height: h } = size;
  const { inspect, openLibrary } = useWorkspace();
  const data = graph.data;
  const analysis = useMemo(() => (data ? analyze(data) : undefined), [data]);
  const { nodes, clusters, groups, colorOf, visible, positions } = useMemo(() => {
    const nodes = data?.nodes ?? [];
    const kinds = [...new Set(nodes.map((n) => n.kind))];
    const clusters = analysis?.clusters ?? [];
    const byKind = color === "kind";
    const groups = byKind
      ? kinds.map((k) => ({ key: k, name: k, nodes: nodes.filter((n) => n.kind === k) }))
      : clusters.map(([key, list], index) => ({
          key: String(key),
          name: `Cluster ${index + 1}`,
          nodes: list,
        }));
    const groupOf = (n: Entity) => (byKind ? n.kind : String(analysis?.labels.get(n.id)));
    const colorOf = (n: Entity) =>
      palette[groups.findIndex((g) => g.key === groupOf(n)) % palette.length];
    const visible = nodes.filter(
      (n) =>
        !hidden.includes(groupOf(n)) && n.name.toLowerCase().includes(query.trim().toLowerCase()),
    );
    const positions = layout(visible, w, h, shape === "radial", data?.edges);
    return { nodes, clusters, groups, colorOf, visible, positions };
  }, [data, analysis, color, hidden, query, w, h, shape]);
  const byKind = color === "kind";
  const ids = new Set(visible.map((n) => n.id));
  const edges =
    data?.edges.filter(
      (e) => ids.has(e.source) && ids.has(e.target) && analysis?.matches(e, mode),
    ) ?? [];
  const current = visible.find((n) => n.id === selected);
  const indexPanel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (selected === undefined || !indexPanel.current || !canvas.current) return;
    if (
      indexPanel.current.getBoundingClientRect().top >=
      canvas.current.getBoundingClientRect().bottom
    )
      indexPanel.current.scrollIntoView?.({ block: "nearest" });
  }, [selected]);
  const adjacent = current ? analysis?.neighbors.get(current.id) : undefined;
  const events = useData<{ events: MemoryEvent[] }>(
    current ? `entity_events?entity_id=${current.id}&limit=20` : null,
    0,
    signature,
  );

  const point = (id: number) => manual.get(id) ?? positions.get(id)!;
  const maximum = Math.max(1, ...nodes.map((n) => n.mentions));
  const density = Math.min(
    1,
    Math.sqrt((w * h) / Math.max(1, visible.length) / (w < 500 ? 31500 : 23200)),
  );
  const radius = (n: Entity) => Math.max(4, (13 + 19 * Math.sqrt(n.mentions / maximum)) * density);
  const close = () => {
    select(undefined);
    play(false);
  };
  const fit = () => {
    move(origin);
    place(new Map());
    play(false);
  };
  function reset() {
    fit();
    close();
    search("");
    hide([]);
    setMode("all");
    setColor("kind");
    setShape("galaxy");
  }
  function zoom(factor: number, x = 0, y = 0) {
    move((v) => {
      const k = Math.max(0.5, Math.min(6, v.k * factor));
      return { k, x: x - ((x - v.x) * k) / v.k, y: y - ((y - v.y) * k) / v.k };
    });
  }
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const watcher = new ResizeObserver(([entry]) => {
      resize({ width: entry.contentRect.width, height: entry.contentRect.height });
      place(new Map());
      move(origin);
    });
    watcher.observe(el);
    function wheel(e: WheelEvent) {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const b = el!.getBoundingClientRect();
      zoom(
        Math.exp(-e.deltaY * 0.008),
        e.clientX - b.left - b.width / 2,
        e.clientY - b.top - b.height / 2,
      );
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      watcher.disconnect();
      el.removeEventListener("wheel", wheel);
    };
  }, []);
  if (data && selected !== undefined && !data.nodes.some((n) => n.id === selected))
    select(undefined);
  useEffect(() => {
    if (!demo) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") play(false);
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [demo]);
  function down(e: PointerEvent<SVGSVGElement>) {
    if (e.button !== 0) return;
    const id = (e.target as Element).closest("[data-node]")?.getAttribute("data-node");
    const node = id ? Number(id) : undefined;
    drag.current = {
      start: { x: e.clientX, y: e.clientY },
      from: node ? point(node) : view,
      node,
      dragged: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function motion(e: PointerEvent<SVGSVGElement>) {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.start.x,
      dy = e.clientY - d.start.y;
    if (!d.dragged && Math.hypot(dx, dy) < 4) return;
    d.dragged = true;
    if (d.node)
      place(new Map(manual).set(d.node, { x: d.from.x + dx / view.k, y: d.from.y + dy / view.k }));
    else move({ ...view, x: d.from.x + dx, y: d.from.y + dy });
  }
  const toggle = (id: number) => select(selected === id ? undefined : id);
  const action = (n: Entity) => {
    select(n.id);
    fit();
  };
  const issue = error || graph.error;
  return (
    <div className="me-stack">
      {issue && (
        <MonitorNote tone="bad" role="alert">
          {issue}
        </MonitorNote>
      )}
      <section className="mx-map" aria-label="Memory map" data-demo={demo}>
        <header className="mx-toolbar">
          <MonitorSearch
            label="Search map"
            placeholder="Find an entity…"
            value={query}
            onChange={(v) => {
              search(v);
              fit();
              close();
            }}
          />
          <div className="me-actions">
            <Segmented
              label="Node colour"
              value={color}
              options={colors}
              onChange={(v) => {
                setColor(v);
                hide([]);
                close();
              }}
            />
            <Segmented
              label="Layout"
              value={shape}
              options={[
                {
                  value: "galaxy",
                  label: (
                    <>
                      <Orbit />
                      Galaxy
                    </>
                  ),
                },
                {
                  value: "radial",
                  label: (
                    <>
                      <Radar />
                      Radial
                    </>
                  ),
                },
              ]}
              onChange={(v) => {
                setShape(v);
                fit();
              }}
            />
            <MonitorSelect label="Edges" value={mode} options={modes} onChange={setMode} />
            <MonitorButton
              size="sm"
              title="Reset map and filters"
              aria-label="Reset map"
              icon={<RotateCcw />}
              onClick={reset}
            />
            <MonitorButton
              size="sm"
              icon={demo ? <Square /> : <Play />}
              onClick={() => {
                fit();
                select(undefined);
                play(!demo);
              }}
            >
              {demo ? "Exit demo" : "Demo"}
            </MonitorButton>
          </div>
        </header>
        <div className="mx-grid">
          <div className="mx-field">
            <div className="mx-live">
              {stats && !issue ? (
                <>
                  <StatusDot tone="good" pulse />
                  Live <span>· {new Date(at!).toLocaleTimeString()}</span>
                </>
              ) : issue ? (
                "Offline"
              ) : (
                "Connecting…"
              )}
            </div>
            <svg
              ref={canvas}
              className="mx-graph"
              aria-label="Entity relationships"
              role="group"
              onPointerDown={down}
              onPointerMove={motion}
              onPointerCancel={() => {
                drag.current = null;
              }}
              onPointerUp={() => {
                const d = drag.current;
                drag.current = null;
                if (d && !d.dragged) {
                  if (d.node) toggle(d.node);
                  else close();
                }
              }}
            >
              <g transform={`translate(${w / 2 + view.x} ${h / 2 + view.y}) scale(${view.k})`}>
                <g className="mx-orbit">
                  <g transform={`translate(${-w / 2} ${-h / 2})`}>
                    {[0.22, 0.39, 0.56].map((r, i) => (
                      <circle
                        key={r}
                        cx={w / 2}
                        cy={h / 2}
                        r={Math.min(w, h) * r}
                        className="mx-guide"
                        strokeDasharray={i === 1 ? "2 7" : undefined}
                      />
                    ))}
                    {edges.map((edge) => {
                      const a = point(edge.source),
                        b = point(edge.target);
                      const active =
                        current && (current.id === edge.source || current.id === edge.target);
                      return (
                        <line
                          key={`${edge.source}-${edge.target}`}
                          x1={a.x}
                          y1={a.y}
                          x2={b.x}
                          y2={b.y}
                          stroke={active ? "var(--sig)" : "var(--brand)"}
                          opacity={active ? 0.85 : current ? 0.09 : 0.38}
                          strokeWidth={Math.min(4, 1 + Math.log(edge.weight))}
                        />
                      );
                    })}
                    {visible.map((n, i) => {
                      const p = point(n.id),
                        r = radius(n),
                        Icon = Object.hasOwn(icons, n.kind) ? icons[n.kind] : Boxes,
                        active = current?.id === n.id;
                      const showLabel =
                        active || adjacent?.has(n.id) || density * view.k > 0.64 || i < 5;
                      const limit = Math.max(
                        10,
                        Math.min(26, Math.round((w / Math.sqrt(visible.length) + 20) / 7)),
                      );
                      return (
                        <g
                          key={n.id}
                          data-node={n.id}
                          role="button"
                          aria-label={`${n.name}, ${n.mentions} mentions`}
                          {...tipProps({
                            title: n.name,
                            sub: n.kind,
                            rows: [
                              { label: "Mentions", value: n.mentions, color: colorOf(n) },
                              {
                                label: "Connections",
                                value: analysis?.neighbors.get(n.id)?.size ?? 0,
                              },
                            ],
                          })}
                          aria-pressed={active}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              toggle(n.id);
                            }
                            if (e.key === "Escape") close();
                          }}
                          transform={`translate(${p.x} ${p.y})`}
                          style={{
                            color: colorOf(n),
                            opacity: current && !active && !adjacent?.has(n.id) ? 0.32 : 1,
                          }}
                          className="mx-node"
                        >
                          <circle r={r * 1.52} fill="currentColor" opacity=".045" />
                          <circle r={r + 5} className="mx-halo" fill="none" stroke="currentColor" />
                          <circle r={r} fill="var(--surface-2)" />
                          <circle
                            r={r}
                            className="mx-core"
                            fill="currentColor"
                            fillOpacity=".15"
                            stroke="currentColor"
                            strokeWidth="1.25"
                          />
                          {r >= 10 ? (
                            <Icon x={-r * 0.49} y={-r * 0.49} size={r * 0.98} strokeWidth={1.7} />
                          ) : (
                            <circle fill="currentColor" r={r * 0.46} />
                          )}
                          <text y={r + 20} textAnchor="middle" opacity={showLabel ? 1 : 0}>
                            {n.name.length > limit ? `${n.name.slice(0, limit - 1)}…` : n.name}
                          </text>
                        </g>
                      );
                    })}
                  </g>
                </g>
              </g>
            </svg>
            {!visible.length && (
              <div className="mx-blank">
                <MonitorEmpty
                  compact
                  icon={<Aperture />}
                  title={
                    !data
                      ? issue
                        ? "Map unavailable"
                        : "Loading map…"
                      : nodes.length
                        ? "No matching entities"
                        : "No entities yet"
                  }
                  action={
                    nodes.length ? (
                      <MonitorButton onClick={reset}>Clear filters</MonitorButton>
                    ) : undefined
                  }
                >
                  {data && !nodes.length ? "Add a memory to put its entity on the map." : null}
                </MonitorEmpty>
              </div>
            )}
            <div className="mx-zoom">
              <MonitorButton
                size="sm"
                icon={<Minus />}
                aria-label="Zoom out"
                onClick={() => zoom(0.8)}
              />
              <span>{Math.round(view.k * 100)}%</span>
              <MonitorButton
                size="sm"
                icon={<Plus />}
                aria-label="Zoom in"
                onClick={() => zoom(1.25)}
              />
              <MonitorButton
                size="sm"
                icon={<Maximize />}
                aria-label="Fit map"
                title="Fit map"
                onClick={fit}
              />
            </div>
          </div>
          <aside className="mx-index" ref={indexPanel}>
            <header className="me-line">
              <strong>{current ? "Selection" : byKind ? "Entity kinds" : "Clusters"}</strong>
              {current ? (
                <MonitorButton
                  size="sm"
                  variant="ghost"
                  aria-label="Clear selection"
                  icon={<X />}
                  onClick={close}
                />
              ) : (
                <small>
                  {visible.length} / {nodes.length} visible
                </small>
              )}
            </header>
            <PanelScrollArea
              className="mx-index-scroll"
              orientation="vertical"
              key={current?.id ?? "legend"}
            >
              {current ? (
                <div className="mx-details">
                  <h3>{current.name}</h3>
                  <small>
                    {current.kind} · {current.mentions} mentions
                  </small>
                  <MonitorButton size="sm" onClick={() => openLibrary(current.name)}>
                    Open in library
                  </MonitorButton>
                  {!!adjacent?.size && (
                    <>
                      <strong>Connections</strong>
                      {[...adjacent]
                        .sort((a, b) => b[1] - a[1])
                        .slice(0, 10)
                        .map(([id, count]) => {
                          const other = nodes.find((n) => n.id === id)!;
                          return (
                            <MonitorButton
                              variant="ghost"
                              key={id}
                              onClick={() => {
                                search("");
                                hide([]);
                                action(other);
                              }}
                            >
                              {other.name} · {count}
                            </MonitorButton>
                          );
                        })}
                    </>
                  )}
                  <strong>Recent events</strong>
                  {events.error && <MonitorNote tone="bad">{events.error}</MonitorNote>}
                  {events.data?.events.length === 0 && <small>No active events</small>}
                  {events.data?.events.map((ev) => (
                    <MonitorButton
                      key={ev.ulid}
                      className="mx-event"
                      variant="ghost"
                      onClick={() => inspect(ev.ulid)}
                    >
                      <small>
                        {date(ev.timestamp)} · {ev.event_type}
                      </small>
                      <span dir="auto">{ev.content}</span>
                    </MonitorButton>
                  ))}
                </div>
              ) : (
                <>
                  <div className="mx-groups">
                    {groups.map(({ key, name, nodes: list }, i) => (
                      <MonitorButton
                        key={key}
                        variant="ghost"
                        aria-pressed={!hidden.includes(key)}
                        onClick={() => {
                          hide(
                            hidden.includes(key)
                              ? hidden.filter((x) => x !== key)
                              : [...hidden, key],
                          );
                          fit();
                        }}
                      >
                        <i style={{ background: palette[i % palette.length] }} />
                        {name}
                        <span>{list.length}</span>
                      </MonitorButton>
                    ))}
                  </div>
                  <div className="me-line mx-rank">
                    <strong>{byKind ? "Most mentioned" : "Cluster members"}</strong>
                    <small>Mentions</small>
                  </div>
                  {visible.map((n) => {
                    const Icon = Object.hasOwn(icons, n.kind) ? icons[n.kind] : Boxes;
                    return (
                      <MonitorButton
                        variant="ghost"
                        key={n.id}
                        className="mx-rank-row"
                        onClick={() => action(n)}
                      >
                        <Icon style={{ color: colorOf(n) }} />
                        <span>
                          {n.name}
                          <i
                            style={{
                              width: `${(100 * n.mentions) / maximum}%`,
                              background: colorOf(n),
                            }}
                          />
                        </span>
                        <b>{n.mentions}</b>
                      </MonitorButton>
                    );
                  })}
                </>
              )}
            </PanelScrollArea>
          </aside>
        </div>
        <footer className="mx-foot">
          {stats && (
            <>
              <span>
                <Network />
                {stats.graph.n_entities} {stats.graph.n_entities === 1 ? "entity" : "entities"}
              </span>
              <span>
                <Link2 />
                {stats.graph.n_edges} {stats.graph.n_edges === 1 ? "connection" : "connections"}
              </span>
              <span>
                <CircleDot />
                {stats.workspace.events.total}{" "}
                {stats.workspace.events.total === 1 ? "event" : "events"}
              </span>
              <span>
                <Group />
                {clusters.length} {clusters.length === 1 ? "cluster" : "clusters"}
              </span>
            </>
          )}
          <small>Node size reflects mentions</small>
        </footer>
      </section>
    </div>
  );
}
