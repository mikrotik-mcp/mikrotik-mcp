import { displayDatesInText } from "../../../lib/display-date";
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ChartNoAxesColumn,
  ChartPie,
  CircleAlert,
  Timer,
  Gauge,
  CircleCheck,
  Layers,
  List,
  Wrench,
} from "lucide-react";
import { useId, useState } from "react";
import type { performanceReport } from "../../../../../src/observability/memory-metrics";
import { RowMenu, RowMore, RowDrawer, DetailList, LineHover, smoothPath } from "../../../kit";
import {
  MonitorPanel,
  MonitorEmpty,
  MonitorButton,
  MetricStrip,
  Metric,
  StatusBadge,
  MonitorSearch,
  MonitorTabs,
  Segmented,
  formatMs,
} from "../../../components/monitoring-ui";
import { Donut, TONE_COLOR } from "../../../components/signal-charts";
import type { DonutPart } from "../../../components/signal-charts";
import { Read, Rows, date } from "./shared";
import "./performance.css";

type Report = ReturnType<typeof performanceReport>;
type Column = keyof Report["by_tool"][number];
const timings = ["avg", "p50", "p95", "p99", "max"] as const;
const tones = ["good", "brand", "warn"] as const;
const countText = (n: number) => n.toLocaleString("en-US");
const duration = (ms: number) => (ms === 0 ? "0 ms" : formatMs(ms));

interface ChartProps {
  report: Report;
  mode: "latency" | "volume";
  change: (mode: ChartProps["mode"]) => void;
}

export function Performance() {
  const [hours, setHours] = useState(24);
  const [mode, change] = useState<"latency" | "volume">("latency");
  return (
    <MonitorPanel
      title="Performance"
      description="MCP calls"
      className="mp-performance"
      extra={
        <Segmented
          label="Time range"
          value={hours}
          onChange={setHours}
          options={[
            { value: 1, label: "1h" },
            { value: 24, label: "24h" },
            { value: 168, label: "7d" },
          ]}
        />
      }
    >
      <Read<Report> route={`perf?hours=${hours}`}>
        {(report) =>
          report.total_calls ? (
            <PerformanceReport report={report} mode={mode} change={change} />
          ) : (
            <MonitorEmpty compact title="No calls in this window" />
          )
        }
      </Read>
    </MonitorPanel>
  );
}

/** Only the tool aggregates cover the whole window. Recent calls are capped at 100. */
function PerformanceReport({ report, mode, change }: ChartProps) {
  const [tool, open] = useState<string>();
  const selected = report.by_tool.find((row) => row.name === tool);
  const { by_tool: tools, total_calls: total, error_count: errors } = report;
  const avg = tools.reduce((sum, t) => sum + t.count * t.avg, 0) / total;
  const peak = tools.reduce((a, b) => (a.max >= b.max ? a : b));
  const success = (100 * (total - errors)) / total;
  const rate =
    errors && success >= 99.95
      ? ">99.9%"
      : success > 0 && success < 0.05
        ? "<0.1%"
        : `${Number(success.toFixed(1))}%`;
  return (
    <>
      <MetricStrip label="Window totals" className="mp-metrics">
        <Metric
          label="Total calls"
          value={
            <>
              <Layers />
              {countText(total)}
            </>
          }
          hint={`${tools.length} active tool${tools.length === 1 ? "" : "s"}`}
        />
        <Metric
          label="Avg latency"
          value={
            <>
              <Timer />
              {duration(avg)}
            </>
          }
          hint={`${duration(avg * total)} cumulative`}
        />
        <Metric
          label="Slowest call"
          value={
            <>
              <Gauge />
              {duration(peak.max)}
            </>
          }
          hint={<span title={peak.name}>{peak.name}</span>}
        />
        <Metric
          label="Success rate"
          value={
            <>
              {errors ? <CircleAlert /> : <CircleCheck />}
              {rate}
            </>
          }
          tone={errors ? "warn" : "good"}
          hint={`${countText(errors)} failed of ${countText(total)}`}
        />
      </MetricStrip>
      <div className="mp-charts">
        <CallTrace report={report} mode={mode} change={change} />
        <CallMix report={report} open={open} />
      </div>
      <Breakdown report={report} open={open} />
      <RowDrawer
        open={!!selected}
        onClose={() => open(undefined)}
        label="Tool performance"
        title={selected?.name ?? ""}
        meta={`Last ${report.window_hours}h · Samples from the latest ${report.recent.length} calls`}
        storageKey="memory-performance"
        rowKey={selected?.name}
      >
        {selected && (
          <>
            <DetailList
              items={[
                { label: "Calls", value: selected.count },
                { label: "Errors", value: selected.errors },
                ...timings.map((key) => ({ label: key, value: duration(selected[key]) })),
              ]}
            />
            {report.recent
              .filter((call) => call.tool === selected.name)
              .map((call, i) => (
                <CallRow key={i} call={call} />
              ))}
          </>
        )}
      </RowDrawer>
    </>
  );
}

/** Latency samples are spaced by call index. Only the volume series uses elapsed hours. */
function CallTrace({ report, mode, change }: ChartProps) {
  const id = useId();
  const latency = mode === "latency";
  const recent = report.recent.slice().reverse();
  const buckets = report.timeline_buckets.slice().reverse();
  const values = latency ? recent.map((c) => c.ms) : buckets.map((b) => b.count);
  const peak = Math.max(...values);
  const step = Math.max(1, Math.ceil(peak / 4));
  const peakIndex = values.indexOf(peak);
  const width = 640,
    height = 152,
    slot = width / values.length;
  const points: [number, number][] = values.map((value, i) => [
    (i + 0.5) * slot,
    height - (value / (4 * step)) * height,
  ]);
  const path = latency ? smoothPath(points) : "";
  const label = latency
    ? `Latest ${recent.length} call${recent.length === 1 ? "" : "s"}`
    : "Calls per hour";
  const hour = (i: number) =>
    buckets[i].hours_ago ? `${buckets[i].hours_ago}–${buckets[i].hours_ago + 1}h ago` : "Last hour";
  const stamp = (i: number) => (latency ? date(recent[i].ts) : hour(i));
  return (
    <section className="mp-chart">
      <div className="mp-heading">
        <h3>{latency ? <Activity /> : <ChartNoAxesColumn />}Call activity</h3>
        <Segmented
          label="Activity metric"
          value={mode}
          onChange={change}
          options={[
            { value: "latency", label: "Latency" },
            { value: "volume", label: "Volume" },
          ]}
        />
      </div>
      <div className="mp-caption">
        {label}
        {latency && recent.some((c) => !c.success) && (
          <span>
            <i />
            Failed
          </span>
        )}
        <span>
          Peak <b>{latency ? duration(peak) : countText(peak)}</b>
        </span>
      </div>
      <div className="mp-plot">
        {[4, 3, 2, 1, 0].map((n) => (
          <div key={n} className="mp-grid" style={{ top: `${(4 - n) * 25}%` }}>
            <span>{latency && n ? duration(step * n) : countText(step * n)}</span>
          </div>
        ))}
        <svg
          key={`${mode}-${values.length}`}
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={label}
        >
          <defs>
            <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="var(--sig)" stopOpacity=".52" />
              <stop offset="1" stopColor="var(--sig)" stopOpacity=".025" />
            </linearGradient>
          </defs>
          {latency ? (
            <>
              {points.length > 1 && (
                <>
                  <path
                    d={`${path} L${points[points.length - 1][0]} ${height} L${points[0][0]} ${height} Z`}
                    fill={`url(#${id})`}
                  />
                  <path
                    className="mp-line"
                    d={path}
                    fill="none"
                    stroke="var(--sig)"
                    strokeWidth="2"
                    vectorEffect="non-scaling-stroke"
                  />
                </>
              )}
              {points.map(([x, y], i) =>
                recent[i].success && i !== peakIndex ? null : (
                  <path
                    key={i}
                    d={`M${x} ${y}h.01`}
                    stroke={recent[i].success ? "var(--sig)" : "var(--destructive)"}
                    strokeWidth={recent[i].success ? 6 : 8}
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                  />
                ),
              )}
            </>
          ) : (
            points.map(([x, y], i) => {
              const w = Math.min(slot * 0.72, 48);
              return (
                <rect
                  key={i}
                  x={x - w / 2}
                  y={y}
                  width={w}
                  height={height - y}
                  fill="var(--sig)"
                  rx={Math.min(4, w / 3)}
                />
              );
            })
          )}
          <LineHover
            width={width}
            height={height}
            points={points}
            label={label}
            card={(i) =>
              latency
                ? {
                    title: recent[i].tool,
                    sub: stamp(i),
                    rows: [
                      { label: "Latency", value: duration(values[i]) },
                      { label: "Result", value: recent[i].success ? "Success" : "Failed" },
                    ],
                  }
                : {
                    title: hour(i),
                    rows: [
                      { label: "Calls", value: countText(values[i]) },
                      {
                        label: "Avg latency",
                        value: values[i] ? duration(buckets[i].avg_ms) : "—",
                      },
                    ],
                  }
            }
          />
        </svg>
        <div className="mp-axis">
          <span>{stamp(0)}</span>
          {values.length > 1 && <span>{stamp(values.length - 1)}</span>}
        </div>
      </div>
    </section>
  );
}

function CallMix({ report, open }: { report: Report; open: (name: string) => void }) {
  const { by_tool: tools, total_calls: total } = report;
  const parts: DonutPart[] = tools
    .slice(0, tones.length)
    .map((tool, i) => ({ label: tool.name, value: tool.count, tone: tones[i] }));
  const others = tools.length - parts.length;
  if (others > 0)
    parts.push({
      label: `${others} other tool${others === 1 ? "" : "s"}`,
      value: total - parts.reduce((sum, p) => sum + p.value, 0),
      tone: "muted",
    });
  return (
    <section className="mp-chart">
      <div className="mp-heading">
        <h3>
          <ChartPie />
          Calls by tool
        </h3>
        <small>
          {tools.length} {tools.length === 1 ? "tool" : "tools"}
        </small>
      </div>
      <div className="mp-mix">
        <Donut
          parts={parts}
          label="Calls by tool"
          noun="calls"
          center={countText(total)}
          sub="calls"
          size={152}
          stroke={15}
          partAction={(p) =>
            p.tone === "muted" ? undefined : { label: "Inspect tool", onClick: () => open(p.label) }
          }
        />
        <div className="mp-legend">
          {parts.map((p) => {
            const content = (
              <>
                <i style={{ background: TONE_COLOR[p.tone] }} />
                <span>{p.label}</span>
                <b>{((p.value * 100) / total).toFixed(1)}%</b>
              </>
            );
            return p.tone === "muted" ? (
              <div key={p.label}>{content}</div>
            ) : (
              <MonitorButton
                key={p.label}
                size="sm"
                variant="ghost"
                title={p.label}
                onClick={() => open(p.label)}
              >
                {content}
              </MonitorButton>
            );
          })}
        </div>
      </div>
    </section>
  );
}
function CallRow({ call }: { call: Report["recent"][number] }) {
  return (
    <div className="mx-entry">
      <div className="me-line">
        <strong>{call.tool}</strong>
        {duration(call.ms)}
        <StatusBadge tone={call.success ? "good" : "bad"}>
          {call.success ? "OK" : "Failed"}
        </StatusBadge>
      </div>
      <small>
        {date(call.ts)} · {call.stages?.stages.join(" / ") ?? "No phase timings"}{" "}
        {!call.success && call.stages ? `· Stopped at ${call.stages.stopped}` : ""}
      </small>
    </div>
  );
}

const columns = {
  name: "Tool",
  count: "Calls",
  avg: "Avg",
  p50: "p50",
  p95: "p95",
  p99: "p99",
  max: "Max",
  errors: "Errors",
} satisfies Record<Column, string>;

function Breakdown({ report, open }: { report: Report; open: (name: string) => void }) {
  const [tab, change] = useState<"tools" | "recent" | "turns">("tools");
  const [query, search] = useState("");
  const [failed, filter] = useState(false);
  const [sort, order] = useState<{ key: Column; desc: boolean }>({ key: "count", desc: true });
  const match = (name: string) => name.toLowerCase().includes(query.trim().toLowerCase());
  const tools = report.by_tool
    .filter((t) => match(t.name) && (!failed || t.errors))
    .sort((a, b) => {
      const by = sort.key === "name" ? a.name.localeCompare(b.name) : a[sort.key] - b[sort.key];
      return sort.desc ? -by : by;
    });
  const calls = report.recent.filter((c) => match(c.tool) && (!failed || !c.success));
  const turns = report.turns.filter((t) => t.tools.some(match) && (!failed || t.n_errors));
  const empty = { tools, recent: calls, turns }[tab].length === 0;
  return (
    <>
      <div className="mp-toolbar">
        <MonitorTabs
          label="Performance details"
          value={tab}
          onChange={change}
          tabs={[
            { label: "Tools", value: "tools", count: tools.length, icon: <Wrench /> },
            { label: "Recent calls", value: "recent", count: calls.length, icon: <List /> },
            { label: "Turns", value: "turns", count: turns.length, icon: <Layers /> },
          ]}
        />
        <div className="mp-filter">
          <MonitorSearch
            value={query}
            onChange={search}
            label="Filter by tool"
            placeholder="Find tool…"
          />
          <MonitorButton
            aria-pressed={failed}
            icon={<CircleAlert />}
            onClick={() => filter(!failed)}
          >
            Failures only
          </MonitorButton>
        </div>
      </div>
      {empty ? (
        <MonitorEmpty compact title={failed ? "No matching failures" : "No matches"} />
      ) : tab === "recent" ? (
        <Rows>
          {calls.map((call, i) => (
            <CallRow key={i} call={call} />
          ))}
        </Rows>
      ) : tab === "turns" ? (
        <Rows>
          {turns.map((turn, i) => (
            <div key={i} className="mx-entry">
              <div className="me-line">
                <strong>{date(turn.first_ts)}</strong>
                {duration(turn.total_ms)} · {turn.n_errors} errors
              </div>
              <small>{turn.tools.join(" → ")}</small>
              {turn.context && (
                <p>
                  {turn.context.event_type} · {displayDatesInText(turn.context.content)}
                </p>
              )}
            </div>
          ))}
        </Rows>
      ) : (
        <Table
          scrollAreaProps={{ orientation: "both", className: "panel-scroll mx-scroll" }}
          className="mx-table mp-table"
        >
          <TableHeader>
            <TableRow>
              {(Object.keys(columns) as Column[]).map((key) => (
                <TableHead
                  key={key}
                  aria-sort={
                    sort.key === key ? (sort.desc ? "descending" : "ascending") : undefined
                  }
                >
                  <MonitorButton
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      order({ key, desc: sort.key === key ? !sort.desc : key !== "name" })
                    }
                  >
                    {columns[key]}
                    {sort.key === key && (sort.desc ? <ArrowDown /> : <ArrowUp />)}
                  </MonitorButton>
                </TableHead>
              ))}
              <TableHead aria-label="Actions" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {tools.map((row) => (
              <RowMenu
                key={row.name}
                title={row.name}
                row={row}
                onOpen={() => open(row.name)}
                copies={[{ label: "Tool", value: row.name }]}
              >
                <TableRow onClick={() => open(row.name)}>
                  <TableHead scope="row">
                    <MonitorButton size="sm" variant="ghost" title={row.name}>
                      {row.name}
                    </MonitorButton>
                  </TableHead>
                  <TableCell>
                    <span className="mp-count">
                      <span>
                        <i style={{ width: `${(100 * row.count) / report.by_tool[0].count}%` }} />
                      </span>
                      {countText(row.count)}
                    </span>
                  </TableCell>
                  {timings.map((key) => (
                    <TableCell key={key}>{duration(row[key])}</TableCell>
                  ))}
                  <TableCell>
                    {row.errors ? (
                      <StatusBadge tone="bad">{row.errors}</StatusBadge>
                    ) : (
                      <span className="mp-zero">0</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <RowMore />
                  </TableCell>
                </TableRow>
              </RowMenu>
            ))}
          </TableBody>
        </Table>
      )}
    </>
  );
}
