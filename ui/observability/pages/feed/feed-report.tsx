import { useMemo, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  CircleAlert,
  Clock3,
  Download,
  FileBarChart2,
  RadioTower,
  Timer,
} from "lucide-react";
import {
  formatMs,
  MonitorButton,
  MonitorDialog,
  MonitorSearch,
  Segmented,
} from "../../components/monitoring-ui";
import { DetailList, RowDrawer, RowMenu, RowMore, tipProps } from "../../kit";
import { num } from "../../lib/format";
import type { ToolEvent, Filter } from "../../types";
import { callBuckets, reportText, summarizeCalls } from "./feed-analysis";
import type { FeedWindow, FeedSummary, Breakdown } from "./feed-analysis";
import "./feed-report.css";

const groups: { value: Breakdown; label: string }[] = [
  { value: "tool", label: "Tools" },
  { value: "device", label: "Devices" },
  { value: "risk", label: "Risk" },
];
const periods: { value: FeedWindow; label: string; scope: string }[] = [
  { value: "5m", label: "5 min", scope: "Last 5 minutes" },
  { value: "15m", label: "15 min", scope: "Last 15 minutes" },
  { value: "30m", label: "30 min", scope: "Last 30 minutes" },
  { value: "1h", label: "1 h", scope: "Last hour" },
  { value: "6h", label: "6 h", scope: "Last 6 hours" },
  { value: "24h", label: "24 h", scope: "Last 24 hours" },
  { value: "all", label: "All", scope: "All loaded calls" },
];
const pct = (v: number | null) => (v === null ? "—" : `${v.toFixed(2)}%`);
const ms = (v: number | null) => (v === null ? "—" : formatMs(v));
const time = (ts: number) =>
  new Date(ts).toLocaleString("en-GB", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

function SuccessDial({ summary: s }: { summary: FeedSummary }) {
  return (
    <div className="fr-dial">
      <svg viewBox="0 0 160 160" aria-hidden="true">
        <g transform="rotate(-90 80 80)" fill="none">
          <circle
            cx="80"
            cy="80"
            r="73"
            pathLength="120"
            stroke="var(--line-2)"
            strokeWidth="6"
            strokeDasharray=".38 .62"
          />
          <circle cx="80" cy="80" r="63" stroke="var(--line)" strokeWidth="8" />
          {s.percent !== null && (
            <>
              <circle
                cx="80"
                cy="80"
                r="63"
                pathLength="100"
                stroke="var(--success)"
                strokeWidth="8"
                strokeDasharray={`${s.percent} 100`}
              />
              <circle
                cx="80"
                cy="80"
                r="63"
                pathLength="100"
                stroke="var(--destructive)"
                strokeWidth="8"
                strokeDasharray={`${100 - s.percent} 100`}
                strokeDashoffset={-s.percent}
              />
            </>
          )}
          <circle cx="80" cy="80" r="54" stroke="var(--line-2)" />
        </g>
      </svg>
      <div>
        <strong>{pct(s.percent)}</strong>
        <small>Success rate</small>
      </div>
    </div>
  );
}

function Spectrum({ events, range, now }: { events: ToolEvent[]; range: FeedWindow; now: number }) {
  const { bins, start, end, step } = useMemo(
    () => callBuckets(events, range, now),
    [events, range, now],
  );
  const top = Math.max(0, ...bins.map((b) => b.ok)),
    bottom = Math.max(0, ...bins.map((b) => b.failed));
  const stamp = (ts: number) =>
    new Date(ts).toLocaleString(
      "en-GB",
      end - start > 86400000
        ? { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }
        : { hour: "2-digit", minute: "2-digit" },
    );
  return (
    <div
      className="fr-spectrum"
      role="img"
      aria-label="Successful calls above the line and failures below, independently scaled"
    >
      <div className="fr-legend">
        <span>OK · peak {num(top)}</span>
        <span>Failed · peak {num(bottom)}</span>
        <small>{step / 60000 === 1 ? "Calls per minute" : `${step / 60000} min intervals`}</small>
      </div>
      <div className="fr-signal">
        {bins.map((bin) => (
          <div
            key={bin.at}
            className="fr-bin"
            {...tipProps(() => ({
              title: time(bin.at),
              sub: `${step / 60000} min · ${num(bin.ok + bin.failed)} calls`,
              led: bin.failed ? "bad" : bin.ok ? "ok" : "off",
              rows: [
                { label: "OK", value: num(bin.ok), color: "var(--success)" },
                { label: "Failed", value: num(bin.failed), color: "var(--destructive)" },
              ],
            }))}
          >
            {bin.ok > 0 && <i style={{ height: `${Math.max(3, (bin.ok / top) * 62)}%` }} />}
            {bin.failed > 0 && (
              <b style={{ height: `${Math.max(3, (bin.failed / bottom) * 29)}%` }} />
            )}
          </div>
        ))}
        {!events.length && <div className="fr-empty">No calls in this window</div>}
      </div>
      <div className="fr-axis">
        <span>{stamp(start)}</span>
        <span>{stamp(now)}</span>
      </div>
    </div>
  );
}

function BreakdownList({
  group,
  summary,
  filter,
  onFilter,
}: {
  group: Breakdown;
  summary: FeedSummary;
  filter: Filter;
  onFilter: (group: Breakdown, value: string) => void;
}) {
  const rows = summary[group];
  return (
    <div className="fr-ranks">
      {rows.slice(0, 4).map((row) => (
        <button
          type="button"
          key={row.name}
          disabled={!row.name}
          aria-pressed={!!row.name && filter[group] === row.name}
          title={row.name ? `${row.name} · ${row.failed} failed · Filter calls` : "No device"}
          onClick={() => onFilter(group, filter[group] === row.name ? "" : row.name)}
        >
          <span>{row.name || "No device"}</span>
          <b>{num(row.count)}</b>
          <span className="fr-meter">
            <i style={{ width: `${(100 * (row.count - row.failed)) / rows[0].count}%` }} />
            <i style={{ width: `${(100 * row.failed) / rows[0].count}%` }} />
          </span>
        </button>
      ))}
      {!rows.length && <span className="monitor-hint">No matching activity</span>}
    </div>
  );
}

interface Snapshot {
  summary: FeedSummary;
  events: ToolEvent[];
  scope: string;
  at: number;
}
export function FeedReport({
  summary: s,
  events,
  range,
  now,
  setRange,
  filter,
  onFilter,
  onInspect,
  save,
}: {
  summary: FeedSummary;
  events: ToolEvent[];
  range: FeedWindow;
  now: number;
  setRange: (range: FeedWindow) => void;
  filter: Filter;
  onFilter: (group: Breakdown, value: string) => void;
  onInspect: (event: ToolEvent) => void;
  save: (text: string) => void;
}) {
  const [group, change] = useState<Breakdown>("tool");
  const [report, open] = useState<Snapshot>();
  const scope = `${periods.find((p) => p.value === range)?.scope}${Object.values(filter).some(Boolean) ? " · Filtered" : ""}`;
  return (
    <div className="fr-wrap">
      <section className="fr-main" aria-label="Call activity">
        <div className="fr-heading">
          <h2>
            <Activity size={18} />
            Call activity
          </h2>
          <Segmented
            label="Call history window"
            options={periods}
            value={range}
            onChange={setRange}
          />
        </div>
        <div className="fr-data">
          <SuccessDial summary={s} />
          <div className="fr-readings">
            <dl>
              <div>
                <dt>Calls</dt>
                <dd>{num(s.total)}</dd>
              </div>
              <div>
                <dt>Failed</dt>
                <dd>{num(s.failed)}</dd>
              </div>
              <div title="Median call duration">
                <dt>Median</dt>
                <dd>{ms(s.median)}</dd>
              </div>
              <div title="95% of timed calls finished within this duration">
                <dt>P95 latency</dt>
                <dd>{ms(s.p95)}</dd>
              </div>
            </dl>
            <Spectrum events={events} range={range} now={now} />
          </div>
        </div>
      </section>
      <section className="fr-breakdown" aria-label="Activity breakdown">
        <div className="fr-heading">
          <h2>
            <RadioTower size={16} />
            Most active
          </h2>
          <MonitorButton
            size="sm"
            icon={<FileBarChart2 />}
            onClick={() => open({ summary: s, scope, at: now, events })}
          >
            Report
          </MonitorButton>
        </div>
        <Segmented label="Rank calls by" options={groups} value={group} onChange={change} />
        <BreakdownList group={group} summary={s} filter={filter} onFilter={onFilter} />
      </section>
      <div className="fr-bookmarks">
        {(
          [
            ["Latest call", s.latest, Activity],
            ["Latest failure", s.lastFailure, CircleAlert],
            ["Slowest call", s.slowest, Timer],
          ] as const
        ).map(([label, event, Icon]) => (
          <button
            key={label}
            type="button"
            disabled={!event}
            onClick={() => event && onInspect(event)}
          >
            <span>
              <Icon size={18} />
            </span>
            <div>
              <small>{label}</small>
              <b title={event?.tool}>{event?.tool ?? "None recorded"}</b>
              {event && (
                <span>
                  {event.device ?? "No device"} ·{" "}
                  {label === "Slowest call" ? ms(event.durationMs) : time(event.ts)}
                </span>
              )}
            </div>
            <ArrowUpRight size={15} />
          </button>
        ))}
      </div>
      {report && (
        <ReportDialog
          snapshot={report}
          inspect={(event) => {
            open(undefined);
            onInspect(event);
          }}
          close={() => open(undefined)}
          save={() => save(reportText(report.summary, report.scope, report.at))}
        />
      )}
    </div>
  );
}

function ReportDialog({
  snapshot,
  inspect,
  close,
  save,
}: {
  snapshot: Snapshot;
  inspect: (event: ToolEvent) => void;
  close: () => void;
  save: () => void;
}) {
  const { summary: s, scope, at } = snapshot;
  const [group, setGroup] = useState<Breakdown>("tool");
  const [sort, setSort] = useState("calls");
  const [query, search] = useState("");
  const [limit, setLimit] = useState(30);
  const [selection, select] = useState<string>();
  const rows = s[group].filter((row) =>
    (row.name || "No device").toLowerCase().includes(query.trim().toLowerCase()),
  );
  if (sort === "failed") rows.sort((a, b) => b.failed - a.failed);
  if (selection !== undefined) {
    const name = selection || "No device";
    const stats = summarizeCalls(snapshot.events.filter((e) => (e[group] ?? "") === selection));
    const slowest = stats.slowest;
    const failure = stats.lastFailure;
    return (
      <RowDrawer
        open
        onClose={() => select(undefined)}
        label={`Call report for ${name}`}
        title={name}
        meta={`${scope} · ${time(at)}`}
        actions={<MonitorButton onClick={() => select(undefined)}>Back to report</MonitorButton>}
      >
        <div className="fr-summary">
          <SuccessDial summary={stats} />
          <div>
            <h3>{num(stats.total)} calls</h3>
            <p>
              {num(stats.success)} successful · {num(stats.failed)} failed
            </p>
          </div>
        </div>
        <DetailList
          items={[
            { label: "Median", value: ms(stats.median) },
            { label: "P95", value: ms(stats.p95) },
            { label: "Maximum", value: ms(slowest?.durationMs ?? null) },
            { label: "Tools", value: num(stats.tool.length) },
            { label: "Devices", value: num(stats.device.filter((d) => d.name).length) },
            { label: "Latest call", value: stats.latest && time(stats.latest.ts) },
          ]}
        />
        <div className="flex flex-wrap gap-2">
          {failure && (
            <MonitorButton icon={<CircleAlert />} onClick={() => inspect(failure)}>
              Latest failure
            </MonitorButton>
          )}
          {slowest && (
            <MonitorButton icon={<Timer />} onClick={() => inspect(slowest)}>
              Slowest call
            </MonitorButton>
          )}
        </div>
      </RowDrawer>
    );
  }
  return (
    <MonitorDialog
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
      width={650}
      title="Call report"
      description={`${scope} · Snapshot at ${time(at)}`}
      footer={
        <>
          <span className="monitor-hint flex-1">
            Tool and device names included. No inputs or outputs.
          </span>
          <MonitorButton variant="primary" icon={<Download />} onClick={save}>
            Download report
          </MonitorButton>
        </>
      }
    >
      <div className="fr-report">
        <div className="fr-summary">
          <SuccessDial summary={s} />
          <div>
            <h3>{num(s.total)} calls</h3>
            <p>
              {num(s.success)} successful · {num(s.failed)} failed
            </p>
            <p>
              {s.tool.length} tools · {s.device.filter((d) => d.name).length} devices
            </p>
            {s.latest && s.earliest && (
              <small>
                {time(s.earliest.ts)} – {time(s.latest.ts)}
              </small>
            )}
          </div>
        </div>
        <div className="fr-latency">
          <h3>
            <Clock3 size={16} />
            Call duration
          </h3>
          {(
            [
              ["Median", s.median],
              ["P95", s.p95],
              ["Maximum", s.slowest?.durationMs ?? null],
            ] as const
          ).map(([label, value]) => (
            <div key={label}>
              <span>{label}</span>
              <span className="fr-meter">
                <i style={{ width: `${(100 * (value ?? 0)) / (s.slowest?.durationMs || 1)}%` }} />
              </span>
              <b>{ms(value)}</b>
            </div>
          ))}
        </div>
        <div className="fr-report-options">
          <Segmented
            label="Report groups"
            options={groups}
            value={group}
            onChange={(value) => {
              setGroup(value);
              search("");
            }}
          />
          <Segmented
            label="Sort report"
            options={[
              { value: "calls", label: "Most calls" },
              { value: "failed", label: "Most failures" },
            ]}
            value={sort}
            onChange={setSort}
          />
        </div>
        <MonitorSearch
          label="Search report rows"
          value={query}
          onChange={search}
          placeholder="Find a name in this report…"
        />
        <table>
          <thead>
            <tr>
              <th>{groups.find((g) => g.value === group)?.label}</th>
              <th>Calls</th>
              <th>Failed</th>
              <th>Success</th>
              <th className="fr-more" aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((row) => (
              <RowMenu
                key={row.name}
                title={row.name || "No device"}
                row={row}
                onOpen={() => select(row.name)}
              >
                <tr onClick={() => select(row.name)}>
                  <th scope="row">
                    <button type="button">{row.name || "No device"}</button>
                  </th>
                  <td>{num(row.count)}</td>
                  <td>{num(row.failed)}</td>
                  <td data-failed={row.failed === row.count}>
                    {pct((100 * (row.count - row.failed)) / row.count)}
                  </td>
                  <td>
                    <RowMore />
                  </td>
                </tr>
              </RowMenu>
            ))}
          </tbody>
        </table>
        {rows.length > limit && (
          <MonitorButton onClick={() => setLimit(limit + 30)}>
            Show more ({num(rows.length - limit)} remaining)
          </MonitorButton>
        )}
        {!rows.length && <p>No calls found for this selection.</p>}
      </div>
    </MonitorDialog>
  );
}
