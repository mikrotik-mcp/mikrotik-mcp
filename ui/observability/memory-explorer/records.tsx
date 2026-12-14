import { useState } from "react";
import { ChevronRight, GitBranch } from "lucide-react";
import {
  MonitorPanel,
  MonitorButton,
  MonitorSelect,
  MonitorEmpty,
  Metric,
  MetricStrip,
  MonitorSearch,
} from "../monitoring-ui";
import { TextInput, Field } from "../kit";
import type { Entity, Stats } from "./shared";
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
