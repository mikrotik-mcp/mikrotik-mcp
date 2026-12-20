import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent } from "react";
import {
  Aperture,
  ArrowUpRight,
  BookOpen,
  Maximize,
  Minus,
  Play,
  Plus,
  Square,
  X,
} from "lucide-react";
import {
  MonitorButton,
  MonitorEmpty,
  MonitorNote,
  Segmented,
  StatusDot,
} from "../../../components/monitoring-ui";
import { hideTip, tipProps } from "../../../kit";
import { PanelScrollArea } from "../../../app/dashboard-scroll";
import { analyze, layout, palette, kindColor, labelOffsets } from "./graph";
import type { Graph, Point } from "./graph";
import { caption, referenceColor, ReferenceSelection, useReferenceMap } from "./reference-map";
import { MapSelection } from "./map-selection";
import { useData, useWorkspace } from "./shared";
import type { Entity, Stats } from "./shared";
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

const referenceModes = [...modes.slice(0, 2), { value: "cluster", label: "Within cluster" }];

export function MemoryMap() {
  const [layer, setLayer] = useState("personal");
  const { mapQuery } = useWorkspace();
  return (
    <div className="me-stack">
      <Segmented
        label="Memory layer"
        value={layer}
        onChange={setLayer}
        options={[
          { value: "personal", label: "Network memory" },
          { value: "rosetta", label: "RouterOS knowledge" },
        ]}
      />
      {layer === "personal" ? <NetworkMap /> : <ReferenceMap query={mapQuery.trim()} />}
    </div>
  );
}

function NetworkMap() {
  const stats = useData<Stats>("stats", 5000);
  const signature = JSON.stringify(stats.data);
  const graph = useData<Graph>(signature ? "graph?limit=400" : null, 0, signature);
  return (
    <MapData
      signature={signature}
      data={graph.data}
      stats={stats.data}
      error={stats.error || graph.error}
      at={stats.at}
    />
  );
}

function ReferenceMap({ query }: { query: string }) {
  const reference = useReferenceMap(query);
  if (reference.unavailable)
    return (
      <MonitorNote tone="warn">
        Connect Rosetta and enable Atlas in{" "}
        <a className="underline" href="#/knowledge-base">
          Knowledge Base
        </a>{" "}
        to explore RouterOS references.
      </MonitorNote>
    );
  if (reference.error)
    return (
      <MonitorNote tone="warn" role="alert">
        This reference may have changed.{" "}
        <MonitorButton onClick={reference.reset}>Reload library</MonitorButton>
      </MonitorNote>
    );
  return <MapData data={reference.map} reference={reference} />;
}
function MapData({
  data,
  reference,
  signature,
  stats,
  error,
  at,
}: {
  data?: Graph;
  reference?: ReturnType<typeof useReferenceMap>;
  signature?: string;
  stats?: Stats;
  error?: string;
  at?: number;
}) {
  const library = reference?.map;
  const [selected, select] = useState<number | undefined>(
    reference?.node ? library?.focus : undefined,
  );
  const [reader, setReader] = useState(false);
  const { mapQuery: query, clearQuery, openLibrary } = useWorkspace();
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
  const kindSwatch = reference ? referenceColor : kindColor;
  const analysis = useMemo(() => (data ? analyze(data) : undefined), [data]);
  const { nodes, clusters, groups, colorOf, visible, positions } = useMemo(() => {
    const nodes = data?.nodes ?? [];
    const clusters = analysis?.clusters ?? [];
    const groups = clusters.map(([key, list], index) => ({
      key: String(key),
      name: `cluster ${index + 1}`,
      nodes: list,
    }));
    const groupOf = (n: Entity) => String(analysis?.labels.get(n.id));
    const swatches = new Map(groups.map(({ key }, i) => [key, palette[i % palette.length]]));
    const colorOf = (n: Entity) =>
      color === "kind" ? kindSwatch(n.kind) : (swatches.get(groupOf(n)) ?? palette[0]);
    const visible = nodes.filter(
      (n) =>
        !hidden.includes(groupOf(n)) &&
        (library || n.name.toLowerCase().includes(query.trim().toLowerCase())),
    );
    const positions = layout(
      visible,
      w,
      Math.max(100, h - (w < 530 ? 0 : w < 830 ? 80 : 38)),
      shape === "radial",
      data?.edges,
    );
    return { nodes, clusters, groups, colorOf, visible, positions };
  }, [data, analysis, color, hidden, query, w, h, shape, kindSwatch, library]);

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
  const point = (id: number) => manual.get(id) ?? positions.get(id)!;
  const maximum = Math.max(1, ...nodes.map((n) => n.mentions));
  const density = Math.min(
    1,
    Math.sqrt((w * h) / Math.max(1, visible.length) / (w < 500 ? 31500 : 23200)),
  );
  const radius = (n: Entity) => Math.max(4, (6 + 26 * Math.sqrt(n.mentions / maximum)) * density);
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
    if (reference) reference.reset();
    else clearQuery();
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
  // A new sidebar search should reveal matches even after a pan or a cluster filter.
  const scope = reference
    ? JSON.stringify([query, reference.node, reference.offset, library?.info.generation])
    : query;
  const [lastScope, setLastScope] = useState(scope);
  if (scope !== lastScope) {
    setLastScope(scope);
    if (query || reference) {
      fit();
      select(reference?.node ? library?.focus : undefined);
      setReader(false);
      hide([]);
    }
  }
  const toggle = (id: number) => select(selected === id ? undefined : id);
  const action = (n: Entity) => {
    select(n.id);
    fit();
  };
  const issue = error;
  const limit = Math.max(10, Math.min(26, Math.round((w / Math.sqrt(visible.length) + 20) / 7)));
  const label = (n: Entity) => {
    const text = library ? caption(n.name, n.kind) : n.name;
    return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
  };
  const labels = labelOffsets(
    visible,
    point,
    radius,
    label,
    selected,
    adjacent,
    density * view.k > 0.64,
  );
  return (
    <div className="me-stack">
      {issue && (
        <MonitorNote tone="bad" role="alert">
          {issue}
        </MonitorNote>
      )}
      <section
        className="mx-map"
        aria-label={reference ? "RouterOS knowledge graph" : "Memory map"}
        data-demo={demo}
      >
        <div className="mx-grid">
          <div className="mx-stage">
            <header className="mx-toolbar">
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
                    { value: "galaxy", label: "Galaxy" },
                    { value: "radial", label: "Radial" },
                  ]}
                  onChange={(v) => {
                    setShape(v);
                    fit();
                  }}
                />
                <Segmented
                  label="Edges"
                  value={mode}
                  options={reference ? referenceModes : modes}
                  onChange={setMode}
                />
                <MonitorButton
                  size="sm"
                  title="Reset map and filters"
                  aria-label="Reset map"
                  onClick={reset}
                >
                  Reset
                </MonitorButton>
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
                {reference?.controls}
              </div>
            </header>
            <div className="mx-field">
              <div className="mx-live">
                {library ? (
                  <>
                    <StatusDot tone="good" pulse />
                    {library.source}
                    <span>· Read only</span>
                  </>
                ) : stats && !issue ? (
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
                      {visible.map((n) => {
                        const p = point(n.id),
                          r = radius(n),
                          active = current?.id === n.id;
                        const offset = labels.get(n.id);
                        return (
                          <g
                            key={n.id}
                            data-node={n.id}
                            role="button"
                            aria-label={`${n.name}, ${n.mentions} ${library ? "map links" : "mentions"}`}
                            {...tipProps({
                              title: n.name,
                              sub: n.kind,
                              rows: [
                                ...(!library
                                  ? [{ label: "Mentions", value: n.mentions, color: colorOf(n) }]
                                  : []),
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
                                hideTip(true);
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
                            <circle
                              r={r + 5}
                              className="mx-halo"
                              fill="none"
                              stroke="currentColor"
                            />
                            <circle r={r} className="mx-core" fill="currentColor" />
                            <text
                              y={offset ?? r + 16}
                              textAnchor="middle"
                              opacity={offset !== undefined ? 1 : 0}
                              pointerEvents={offset === undefined ? "none" : undefined}
                            >
                              {label(n)}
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
                        : library
                          ? "No matching references"
                          : nodes.length
                            ? "No matching entities"
                            : "No entities yet"
                    }
                    action={
                      library || nodes.length ? (
                        <MonitorButton onClick={reset}>Clear filters</MonitorButton>
                      ) : undefined
                    }
                  >
                    {data && !library && !nodes.length
                      ? "Add a memory to put its entity on the map."
                      : null}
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
              <footer className="mx-foot">
                {library && (
                  <>
                    <span>{library.info.nodes.toLocaleString()} nodes</span>
                    <span>{library.info.edges.toLocaleString()} links</span>
                    <span>{library.info.pages.toLocaleString()} manuals</span>
                    <span>
                      {clusters.length} {clusters.length === 1 ? "cluster" : "clusters"}
                    </span>
                  </>
                )}
                {stats && (
                  <>
                    <span>
                      {stats.graph.n_entities}{" "}
                      {stats.graph.n_entities === 1 ? "entity" : "entities"}
                    </span>
                    <span>
                      {stats.graph.n_edges}{" "}
                      {stats.graph.n_edges === 1 ? "connection" : "connections"}
                    </span>
                    <span>
                      {stats.workspace.events.total}{" "}
                      {stats.workspace.events.total === 1 ? "event" : "events"}
                    </span>
                    <span>
                      {clusters.length} {clusters.length === 1 ? "cluster" : "clusters"}
                    </span>
                  </>
                )}
              </footer>
            </div>
          </div>
          <aside className="mx-index" ref={indexPanel}>
            <header className="me-line">
              <strong>
                {current
                  ? "Selection"
                  : library && query && !library.focus
                    ? "Search results"
                    : "Clusters"}
              </strong>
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
                  {library && query && !library.focus ? "click to select" : "click to toggle"}
                </small>
              )}
            </header>
            <PanelScrollArea
              className="mx-index-scroll"
              orientation="vertical"
              key={current?.id ?? "legend"}
            >
              {current ? (
                <MapSelection
                  entity={current}
                  signature={signature}
                  nodes={nodes}
                  adjacent={adjacent}
                  colorOf={colorOf}
                  onSelect={(other) => {
                    clearQuery();
                    hide([]);
                    action(other);
                  }}
                >
                  {library && reference && (
                    <ReferenceSelection
                      id={`rosetta:${library.info.generation}:${current.id}`}
                      open={reference.open}
                      centered={current.id === library.focus}
                      reader={reader}
                      setReader={setReader}
                    />
                  )}
                </MapSelection>
              ) : (
                <>
                  {library && query && !library.focus && (
                    <div className="mx-links">
                      <p>Matches · {library.seeds.length}</p>
                      {nodes
                        .filter((n) => library.seeds.includes(n.id))
                        .map((n) => (
                          <MonitorButton
                            key={n.id}
                            variant="ghost"
                            onClick={() => {
                              hide([]);
                              action(n);
                            }}
                          >
                            <i style={{ background: colorOf(n) }} />
                            <span className="min-w-0 [overflow-wrap:anywhere]">
                              <strong>{n.name}</strong>
                              <small>{n.kind}</small>
                            </span>
                            <ArrowUpRight aria-hidden />
                          </MonitorButton>
                        ))}
                    </div>
                  )}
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
                        <div>
                          {name}
                          <small>{list[0]?.name}</small>
                        </div>
                        <span>{list.length}</span>
                      </MonitorButton>
                    ))}
                  </div>
                  <details className="mx-members">
                    <summary>
                      {library ? "Most connected" : "Most mentioned"} · {visible.length}
                    </summary>
                    {(library ? [...visible].sort((a, b) => b.mentions - a.mentions) : visible).map(
                      (n) => (
                        <MonitorButton
                          key={n.id}
                          variant="ghost"
                          className="mx-rank-row"
                          onClick={() => action(n)}
                        >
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
                      ),
                    )}
                  </details>
                </>
              )}
            </PanelScrollArea>
            {current ? (
              <footer className="mx-library">
                <MonitorButton
                  variant="primary"
                  icon={<BookOpen />}
                  onClick={() => (library ? setReader(true) : openLibrary(current.name))}
                >
                  Open in library <ArrowUpRight aria-hidden />
                </MonitorButton>
              </footer>
            ) : (
              <div className="mx-prompt">
                <h3>Selection</h3>Click any node to inspect it and its strongest connections.
              </div>
            )}
          </aside>
        </div>
      </section>
    </div>
  );
}
