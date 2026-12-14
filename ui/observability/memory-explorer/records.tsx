import { useRef, useState } from "react";
import { ChevronRight, GitBranch, Pin } from "lucide-react";
import {
  MonitorPanel,
  MonitorButton,
  MonitorSelect,
  MonitorEmpty,
  MonitorSwitch,
  Metric,
  MetricStrip,
  Segmented,
  MonitorSearch,
} from "../monitoring-ui";
import { PanelScrollArea } from "../dashboard-scroll";
import { TextInput, Field } from "../kit";
import type { Entity, MemoryEvent, Stats } from "./shared";
import { Read, useWorkspace, pct, Rows, Bars, date, Confirm, write } from "./shared";

export function Overview() {
  return (
    <Read<Stats> route="stats">
      {({ workspace: { events: e }, graph: g }) => (
        <div className="me-stack">
          <MetricStrip label="Workspace metrics">
            <Metric label="Total events" value={e.total} hint={`${e.pinned} pinned`} />
            <Metric tone="good" label="Active" value={e.active} hint={`${e.archived} archived`} />
            <Metric
              label="Mean importance"
              value={e.mean_importance === null ? "—" : pct(e.mean_importance)}
            />
            <Metric label="Entities" value={g.n_entities} hint={`${g.n_edges} connections`} />
          </MetricStrip>
          <Read<{ series: { day: string; n: number }[]; total: number }> route="activity?days=90">
            {(a) => (
              <Bars
                items={a.series.map((b) => ({ label: b.day, value: b.n }))}
                title={`${a.total} events in 90 days`}
              />
            )}
          </Read>
          <MonitorPanel title="Entity kinds">
            <div className="me-grid">
              {Object.entries(g.by_kind).map(([kind, n]) => (
                <div key={kind}>
                  <div className="me-line">
                    <strong>{kind}</strong>
                    {n}
                  </div>
                  <div className="me-bar">
                    <i style={{ width: pct(n / g.n_entities) }} />
                  </div>
                </div>
              ))}
            </div>
            {!g.n_entities && <MonitorEmpty compact title="No entities yet" />}
          </MonitorPanel>
        </div>
      )}
    </Read>
  );
}
const choices = (items: string[], label: string) => [
  { value: "", label },
  ...items.map((value) => ({ value, label: value })),
];
export function Entities() {
  const [kind, set] = useState(""),
    [query, search] = useState("");
  const { openLibrary } = useWorkspace();
  return (
    <MonitorPanel
      title="Entities"
      description="Ordered by mentions in active memories. Select an entity to open its library."
      extra={
        <div className="me-actions">
          <MonitorSearch
            label="Filter entities"
            value={query}
            onChange={search}
            placeholder="Filter results…"
          />
          <Read<Stats> route="stats">
            {(s) => (
              <MonitorSelect
                label="Entity kind"
                options={choices(Object.keys(s.graph.by_kind), "All kinds")}
                value={kind}
                onChange={set}
              />
            )}
          </Read>
        </div>
      }
    >
      <Read<Entity[]>
        route={`entities?limit=500${kind ? `&kind=${encodeURIComponent(kind)}` : ""}`}
      >
        {(items) => {
          const rows = items.filter((n) => n.name.toLowerCase().includes(query.toLowerCase()));
          return rows.length ? (
            <Rows>
              {rows.map((n) => (
                <MonitorButton
                  key={n.id}
                  variant="ghost"
                  className="mx-item"
                  onClick={() => openLibrary(n.name)}
                >
                  <strong>{n.name}</strong>
                  <small>{n.kind}</small>
                  <small>{date(n.last_seen)}</small>
                  <b>{n.mentions} mentions</b>
                  <ChevronRight />
                </MonitorButton>
              ))}
            </Rows>
          ) : (
            <MonitorEmpty compact title="No matching entities" />
          );
        }}
      </Read>
    </MonitorPanel>
  );
}

export function Arcs() {
  const [model, set] = useState(""),
    [confirm, ask] = useState(false);
  return (
    <MonitorPanel
      title="Arcs"
      description="Group linked events and weekly activity by entity. Leave the model blank for local grouping."
    >
      <div className="me-stack">
        <div className="me-actions">
          <Field label="Optional local Ollama model">
            <TextInput placeholder="Model name" value={model} onChange={set} />
          </Field>
          <MonitorButton icon={<GitBranch />} onClick={() => ask(true)}>
            {model.trim() ? "Generate summaries" : "Cluster arcs"}
          </MonitorButton>
        </div>
        {confirm && (
          <Confirm
            title={model.trim() ? "Generate summaries" : "Cluster arcs"}
            onCancel={() => ask(false)}
            onConfirm={async () => {
              await write("run", { cmd: "arcs", model: model.trim() || undefined });
            }}
          >
            {model.trim()
              ? `Send event text to the local Ollama model ${model.trim()} and save the summaries?`
              : "Rebuild local groups from current events?"}
          </Confirm>
        )}
        <Read<{ title: string; id: string; n_events: number; summary: string }[]> route="arcs">
          {(rows) =>
            rows.length ? (
              <Rows>
                {rows.map((a) => (
                  <article className="mx-entry" key={a.id}>
                    <div className="me-line">
                      <strong>{a.title}</strong>
                      <small>{a.n_events} events</small>
                    </div>
                    <p dir="auto">{a.summary}</p>
                  </article>
                ))}
              </Rows>
            ) : (
              <MonitorEmpty compact title="No arcs yet">
                Cluster events to see their history together.
              </MonitorEmpty>
            )
          }
        </Read>
      </div>
    </MonitorPanel>
  );
}

const day = (event: MemoryEvent) => new Date(event.timestamp * 1000).toLocaleDateString();
const owner = (event: MemoryEvent) => event.top_entities[0].name;
function groupRuns(events: MemoryEvent[]) {
  const runs: MemoryEvent[][] = [];
  for (const event of events) {
    const previous = runs.at(-1)?.[0];
    if (previous && day(previous) === day(event) && owner(previous) === owner(event))
      runs.at(-1)!.push(event);
    else runs.push([event]);
  }
  return runs;
}
export function Timeline() {
  return (
    <Read<MemoryEvent[]> route="events?limit=1000">{(events) => <History events={events} />}</Read>
  );
}
function History({ events }: { events: MemoryEvent[] }) {
  const { inspect } = useWorkspace();
  const [project, set] = useState(""),
    [type, filter] = useState(""),
    [collapse, fold] = useState(true),
    [mode, change] = useState("project"),
    [expanded, expand] = useState<string[]>([]);
  const days = useRef(new Map<string, HTMLElement>());
  const projects = [...new Set(events.map(owner))];
  const visible = events.filter(
    (e) => (!project || owner(e) === project) && (!type || type === e.event_type),
  );
  const counts = new Map<string, number>();
  for (const e of visible) counts.set(day(e), (counts.get(day(e)) ?? 0) + 1);
  const max = Math.max(...counts.values());
  const lanes = [...new Set(visible.map(owner))];
  const runs = groupRuns(visible);
  // One project lane per owner. Shared mode draws only contiguous events with a common entity.
  const share = (a: MemoryEvent, b?: MemoryEvent) =>
    a.top_entities.some((x) => b?.top_entities.some((y) => x.name === y.name));
  return (
    <MonitorPanel
      title="Timeline"
      extra={
        <small>
          {visible.length} / {events.length} events
        </small>
      }
    >
      <div className="me-stack">
        <div className="me-actions">
          <MonitorSelect
            label="Project or entity"
            value={project}
            options={choices(projects, "All entities")}
            onChange={set}
          />
          <MonitorSelect
            label="Event type"
            value={type}
            options={choices([...new Set(events.map((e) => e.event_type))], "All types")}
            onChange={filter}
          />
          <Segmented
            label="Timeline lanes"
            options={[
              { value: "project", label: "By project" },
              { value: "shared", label: "Shared entities" },
              { value: "none", label: "Off" },
            ]}
            value={mode}
            onChange={change}
          />
          <MonitorSwitch label="Collapse runs" checked={collapse} onChange={fold} />
          Collapse runs
        </div>
        {!visible.length ? (
          <MonitorEmpty compact title="No matching events" />
        ) : (
          <div className="mx-history">
            <PanelScrollArea orientation="vertical" className="mx-scroll">
              <div className="mx-rail">
                {[...counts].map(([d, n]) => (
                  <MonitorButton
                    key={d}
                    variant="ghost"
                    onClick={() => days.current.get(d)?.scrollIntoView({ block: "start" })}
                  >
                    {d}
                    <i style={{ width: pct(n / max) }} />
                    {n}
                  </MonitorButton>
                ))}
              </div>
            </PanelScrollArea>
            <Rows>
              {runs.map((run, i) => {
                const first = run[0],
                  id = first.ulid,
                  slug = day(first),
                  long = collapse && run.length >= 4,
                  open = expanded.includes(id);
                const lane = lanes.indexOf(owner(first));
                return (
                  <div key={id} className="mx-run">
                    {(!i || slug !== day(runs[i - 1][0])) && (
                      <h3
                        ref={(el) => {
                          if (el) days.current.set(slug, el);
                          else days.current.delete(slug);
                        }}
                      >
                        {slug} · {counts.get(slug)} events
                      </h3>
                    )}
                    {(long && !open ? run.slice(0, 1) : run).map((e, index) => (
                      <MonitorButton
                        key={e.ulid}
                        variant="ghost"
                        className="mx-event mx-history-row"
                        onClick={() => inspect(e.ulid)}
                      >
                        {mode !== "none" && (
                          <span
                            className="mx-lanes"
                            style={{
                              width: mode === "project" ? Math.min(6, lanes.length) * 10 : 12,
                            }}
                          >
                            <i
                              style={{
                                left: mode === "project" ? (lane % 6) * 10 : 0,
                                color: `var(--entity-${(lane % 9) + 1})`,
                              }}
                              data-before={
                                mode === "project" ||
                                share(e, run[index - 1] ?? runs[i - 1]?.at(-1))
                              }
                              data-after={
                                mode === "project" || share(e, run[index + 1] ?? runs[i + 1]?.[0])
                              }
                            />
                          </span>
                        )}
                        <span>
                          <small>
                            {date(e.timestamp)} · {owner(e)} · {e.event_type}{" "}
                            {e.metadata.pinned && <Pin />}
                          </small>
                          <span dir="auto">{e.content}</span>
                        </span>
                      </MonitorButton>
                    ))}
                    {long && (
                      <MonitorButton
                        size="sm"
                        onClick={() =>
                          expand(open ? expanded.filter((k) => k !== id) : [...expanded, id])
                        }
                      >
                        {open ? "Collapse run" : `Show ${run.length - 1} more`}
                      </MonitorButton>
                    )}
                  </div>
                );
              })}
            </Rows>
          </div>
        )}
      </div>
    </MonitorPanel>
  );
}
