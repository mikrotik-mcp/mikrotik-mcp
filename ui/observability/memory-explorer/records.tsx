import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import { useState } from "react";
import {
  MonitorPanel,
  MonitorButton,
  MonitorEmpty,
  Metric,
  MetricStrip,
  MonitorSearch,
  Segmented,
} from "../monitoring-ui";
import { kindColor } from "./graph";
import { RowDrawer, RowMore, RowMenu, DetailList } from "../kit";
import type { Entity, Stats } from "./shared";
import { Read, useWorkspace, pct, Bars, date } from "./shared";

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
export function Entities() {
  const [kind, set] = useState(""),
    [query, search] = useState("");
  const [selected, open] = useState<number>();
  const { openLibrary } = useWorkspace();
  return (
    <MonitorPanel title="Entities" description="Top by mentions">
      <div className="mx-period">
        <Read<Stats> route="stats">
          {(s) => (
            <Segmented
              label="Entity kind"
              value={kind}
              onChange={set}
              options={["", ...Object.keys(s.graph.by_kind)].map((k) => ({
                value: k,
                label: k || "All",
              }))}
            />
          )}
        </Read>
        <MonitorSearch
          label="Filter entities"
          value={query}
          onChange={search}
          placeholder="Filter results…"
        />
      </div>
      <Read<Entity[]>
        route={`entities?limit=500${kind ? `&kind=${encodeURIComponent(kind)}` : ""}`}
      >
        {(items) => {
          const rows = items.filter((n) => n.name.toLowerCase().includes(query.toLowerCase()));
          const current = rows.find((n) => n.id === selected);
          return rows.length ? (
            <>
              <Table
                scrollAreaProps={{ orientation: "both", className: "panel-scroll mx-scroll" }}
                className="mx-table mx-entities"
              >
                <TableHeader>
                  <TableRow>
                    {["Kind", "Name", "Mentions", "Last seen", ""].map((k) => (
                      <TableHead key={k}>{k}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((n) => (
                    <RowMenu
                      key={n.id}
                      title={n.name}
                      row={n}
                      onOpen={() => open(n.id)}
                      copies={[{ label: "Entity name", value: n.name }]}
                    >
                      <TableRow onClick={() => open(n.id)}>
                        <TableCell>
                          <Badge variant="outline">
                            <i style={{ background: kindColor(n.kind) }} />
                            {n.kind}
                          </Badge>
                        </TableCell>
                        <TableHead scope="row">
                          <MonitorButton
                            size="sm"
                            variant="ghost"
                            onClick={(e) => {
                              e.stopPropagation();
                              openLibrary(n.name);
                            }}
                          >
                            {n.name}
                          </MonitorButton>
                        </TableHead>
                        <TableCell>{n.mentions}</TableCell>
                        <TableCell>{date(n.last_seen)}</TableCell>
                        <TableCell>
                          <RowMore />
                        </TableCell>
                      </TableRow>
                    </RowMenu>
                  ))}
                </TableBody>
              </Table>
              <RowDrawer
                open={!!current}
                onClose={() => open(undefined)}
                label="Entity"
                title={current?.name ?? ""}
                meta={current?.kind}
                rowKey={current?.id}
                storageKey="memory-entity"
              >
                {current && (
                  <>
                    <DetailList
                      items={[
                        { label: "Mentions", value: current.mentions },
                        { label: "Last seen", value: date(current.last_seen) },
                      ]}
                    />
                    <MonitorButton onClick={() => openLibrary(current.name)}>
                      Open in library
                    </MonitorButton>
                  </>
                )}
              </RowDrawer>
            </>
          ) : (
            <MonitorEmpty compact title="No matching entities" />
          );
        }}
      </Read>
    </MonitorPanel>
  );
}
