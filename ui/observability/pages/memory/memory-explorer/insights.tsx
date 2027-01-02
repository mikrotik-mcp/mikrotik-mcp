import { tabTrack } from "../../../kit/tab-track";
import { useId, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  ChevronDown,
  Clock3,
  Cpu,
  Layers,
  RefreshCw,
  ShieldCheck,
  Terminal,
  X,
} from "lucide-react";
import type { memoryErrors } from "../../../../../src/observability/memory-metrics";
import { CopyButton } from "../../../components/atoms";
import { tipProps } from "../../../kit";
import {
  MonitorButton,
  MonitorEmpty,
  MonitorNote,
  MonitorSearch,
  MonitorSelect,
  Segmented,
} from "../../../components/monitoring-ui";
import { date, useData, useWorkspace } from "./shared";
import "./errors.css";

type Report = ReturnType<typeof memoryErrors>;
type Entry = Report["errors"][number];
const periods = [
  { value: 1, label: "1 hour", groups: 6, steps: 10, bar: "1 minute", unit: 10, suffix: "m" },
  { value: 24, label: "24 hours", groups: 6, steps: 12, bar: "20 minutes", unit: 4, suffix: "h" },
  { value: 168, label: "7 days", groups: 7, steps: 24, bar: "1 hour", unit: 1, suffix: "d" },
];
type Period = (typeof periods)[number];
const isCall = (name: string) => name.startsWith("memory_");
const countLabel = (n: number) => `${n.toLocaleString()} ${n === 1 ? "error" : "errors"}`;
const stamp = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
function since(seconds: number) {
  const min = Math.floor(seconds / 60);
  if (min < 1) return "less than a minute ago";
  if (min < 60) return `${min}m ago`;
  if (min < 1440) return `${Math.floor(min / 60)}h ${min % 60}m ago`;
  return `${Math.floor(min / 1440)}d ${Math.floor((min % 1440) / 60)}h ago`;
}

// This illustration marks whether the period contains errors. The histogram below
// is the only part that encodes their frequency.
function Beacon({ clear }: { clear: boolean }) {
  const id = useId();
  const triangle = "M190 27Q200 9 210 27L277 143Q287 160 267 160H133Q113 160 123 143Z";
  return (
    <svg
      className="err-beacon"
      viewBox="0 0 400 220"
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2=".95" y2="1">
          <stop stopColor="currentColor" stopOpacity=".7" />
          <stop offset=".5" stopColor="currentColor" stopOpacity=".12" />
          <stop offset="1" stopColor="var(--err-light)" stopOpacity=".34" />
        </linearGradient>
        <linearGradient id={`${id}-rim`} x2="1" y2=".6">
          <stop stopColor="var(--err-light)" />
          <stop offset="1" stopColor="currentColor" />
        </linearGradient>
      </defs>
      {[164, 126, 91, 55].map((r, i) => (
        <ellipse
          key={r}
          cx="200"
          cy="189"
          rx={r}
          ry={r * 0.15}
          opacity={0.15 + i * 0.13}
          strokeDasharray={i % 2 === 0 ? "4 5" : undefined}
        />
      ))}
      <ellipse cx="200" cy="189" rx="39" ry="3" fill="currentColor" opacity=".4" stroke="none" />
      {[false, true].map((flip) => (
        <g key={String(flip)} transform={flip ? "translate(400 0) scale(-1 1)" : undefined}>
          <path
            d="M22 124H86L133 77H170 M1 85H76L100 61H180 M57 150H96L124 122H160"
            opacity=".24"
            strokeDasharray="3 4"
          />
          <circle cx="87" cy="124" r="3" fill="currentColor" />
          <circle cx="75" cy="85" r="2" fill="var(--err-light)" />
          <path d="M111 40h10m-5-5v10M53 146h8m-4-4v8" opacity=".8" />
        </g>
      ))}
      <g className="err-emblem">
        {clear ? (
          <ShieldCheck
            x="118"
            y="12"
            width="164"
            height="164"
            fill={`url(#${id})`}
            strokeWidth={0.75}
          />
        ) : (
          <>
            {[14, 7].map((y) => (
              <path
                key={y}
                d={triangle}
                transform={`translate(0 ${y})`}
                strokeOpacity=".62"
                fill="var(--popover)"
              />
            ))}
            <path d={triangle} fill="var(--popover)" />
            <path d={triangle} fill={`url(#${id})`} stroke={`url(#${id}-rim)`} strokeWidth="3" />
            <path d="M200 37 136 149H264Z" strokeLinejoin="round" strokeWidth="1.5" opacity=".7" />
            <path d="M200 77v28" stroke="var(--err-light)" strokeWidth="11" strokeLinecap="round" />
            <circle cx="200" cy="127" r="6" fill="var(--err-light)" stroke="none" />
          </>
        )}
      </g>
    </svg>
  );
}

function timeline(data: Report, now: number, total: number, period: Period) {
  const { hours, errors } = data;
  const { groups: n, steps } = period;
  const span = (hours * 3600) / n;
  const start = now - hours * 3600;
  // Counts cover the whole window. The API returns at most 100 detailed events.
  const cutoff = total > errors.length ? (errors.at(-1)?.ts ?? now) : start;
  const groups = Array.from({ length: n }, (_, i) => ({
    start: start + i * span,
    end: start + (i + 1) * span,
    slots: Array.from({ length: steps }, (_, j) => ({
      partial: start + (i + j / steps) * span < cutoff,
      count: 0,
    })),
    entries: [] as Entry[],
  }));
  for (const entry of errors) {
    const t = Math.max(0, Math.min(n * steps - 1, Math.floor(((entry.ts - start) * steps) / span)));
    const group = groups[Math.floor(t / steps)];
    group.slots[t % steps].count++;
    group.entries.push(entry);
  }
  return groups;
}

type Bucket = ReturnType<typeof timeline>[number];
function History({
  groups,
  period,
  selected,
  select,
}: {
  groups: Bucket[];
  period: Period;
  selected?: number;
  select: (i?: number) => void;
}) {
  const slots = groups.flatMap((g) => g.slots);
  const peak = Math.max(...slots.map((s) => s.count));
  const marker = slots.findLast((s) => s.count === peak);
  return (
    <div className="err-history">
      <div className="err-between">
        <h3>Error timeline</h3>
        <span>Each bar · {period.bar}</span>
      </div>
      <div className="err-buckets" role="group" aria-label="Filter by time interval">
        {groups.map((g, i) => {
          const title = `${date(g.start)} – ${date(g.end)}`;
          const partial = g.slots.some((s) => s.partial);
          const count = partial
            ? `${g.entries.length} shown · partial history`
            : countLabel(g.entries.length);
          return (
            <button
              key={i}
              type="button"
              disabled={!peak}
              aria-label={`${title}, ${count}`}
              aria-pressed={i === selected}
              {...tipProps({ title, rows: [{ label: "Recorded", value: count }] })}
              onClick={() => select(selected === i ? undefined : i)}
            >
              {g.slots.map(({ count, partial }, j) => (
                <i
                  key={j}
                  data-partial={partial}
                  data-hit={count > 0}
                  data-marker={marker === g.slots[j]}
                  style={count ? { height: `${26 + (74 * count) / peak}%` } : undefined}
                />
              ))}
            </button>
          );
        })}
      </div>
      <div className="err-ticks" aria-hidden="true">
        {groups.map((g, i) => (
          <span key={i}>
            {(groups.length - i) * period.unit}
            {period.suffix}
          </span>
        ))}
        <span>Now</span>
      </div>
    </div>
  );
}

function ErrorRow({ entry, open, expand }: { entry: Entry; open: boolean; expand: () => void }) {
  const { openModels, openFailedCalls } = useWorkspace();
  const id = useId();
  const call = isCall(entry.component);
  const Icon = call ? Terminal : Cpu;
  const when = stamp.format(entry.ts * 1000);
  return (
    <article className="err-entry" data-call={call}>
      <MonitorButton
        className="err-trigger"
        variant="ghost"
        aria-expanded={open}
        aria-controls={id}
        onClick={expand}
      >
        <span className="err-icon">
          <Icon size={20} />
        </span>
        <span className="err-summary">
          <strong>{entry.message}</strong>
          <span>
            <code>{entry.component}</code> {call ? "MCP tool" : "Local retrieval"}
          </span>
        </span>
        <time dateTime={new Date(entry.ts * 1000).toISOString()}>
          <Clock3 size={14} />
          {when}
        </time>
        <ChevronDown className="err-chevron" />
      </MonitorButton>
      <div id={id} hidden={!open}>
        <div className="err-detail">
          <p dir="auto">{entry.note}</p>
          <div className="err-between">
            {call ? (
              openFailedCalls && (
                <MonitorButton size="sm" onClick={() => openFailedCalls(entry.component)}>
                  Open Live Feed <ArrowUpRight />
                </MonitorButton>
              )
            ) : (
              <MonitorButton size="sm" onClick={openModels}>
                Models &amp; indexes <ArrowUpRight />
              </MonitorButton>
            )}
            <CopyButton
              label="Copy details"
              text={[
                new Date(entry.ts * 1000).toISOString(),
                entry.component,
                entry.message,
                entry.note,
              ].join("\n")}
            />
          </div>
        </div>
      </div>
    </article>
  );
}

type Source = "calls" | "retrieval";
function ErrorReport({ data, now }: { data: Report; now: number }) {
  const [bucket, select] = useState<number>();
  const [source, filter] = useState<Source>();
  const [component, pick] = useState("");
  const [query, search] = useState("");
  const [expanded, expand] = useState<number | null>(0);
  const [limit, more] = useState(10);
  const components = Object.entries(data.counts).sort((a, b) => b[1] - a[1]);
  const total = components.reduce((sum, [, n]) => sum + n, 0);
  const calls = components.reduce((sum, [name, n]) => sum + (isCall(name) ? n : 0), 0);
  const period = periods.find((p) => p.value === data.hours) ?? periods[2];
  const groups = timeline(data, now, total, period);
  const group = bucket === undefined ? undefined : groups[bucket];
  const rows = group?.entries ?? data.errors;
  const term = query.trim().toLowerCase();
  const filtered = rows.filter(
    (e) =>
      (!source || isCall(e.component) === (source === "calls")) &&
      (!component || e.component === component) &&
      (!term || [e.message, e.note, e.component].some((v) => v.toLowerCase().includes(term))),
  );
  const latest = data.errors[0];
  const limited = total > data.errors.length;
  const active = !!(source || group || component || query);
  function resetRows() {
    expand(0);
    more(10);
  }
  function reset() {
    select(undefined);
    filter(undefined);
    pick("");
    search("");
    resetRows();
  }
  const sources = [
    { name: "calls", label: "MCP calls", icon: Terminal, count: calls },
    { name: "retrieval", label: "Local retrieval", icon: Layers, count: total - calls },
  ] as const;
  return (
    <>
      <section className="err-overview" data-clear={!total} aria-label="Error activity">
        <div className="err-hero">
          <Beacon clear={!total} />
          <div className="err-total">
            <div className="err-caption">
              <Activity size={16} />
              {period.value === 1 ? "Last hour" : `Last ${period.label}`}
            </div>
            <div className="err-number">
              <strong>{total.toLocaleString()}</strong>
              <span>{total === 1 ? "error" : "errors"}</span>
            </div>
            <p>
              {latest
                ? `Last seen ${since(now - latest.ts)} · ${components.length} ${components.length === 1 ? "component" : "components"}`
                : "No memory errors recorded in this period."}
            </p>
            <div ref={tabTrack} className="err-sources">
              {sources.map(({ name, label, icon: Icon, count }) => (
                <MonitorButton
                  key={name}
                  disabled={!count}
                  size="sm"
                  aria-pressed={source === name}
                  onClick={() => {
                    filter(source === name ? undefined : name);
                    pick("");
                    resetRows();
                  }}
                >
                  <Icon />
                  {label}
                  <b>{count.toLocaleString()}</b>
                </MonitorButton>
              ))}
            </div>
          </div>
        </div>
        <History
          groups={groups}
          period={period}
          selected={bucket}
          select={(i) => {
            select(i);
            resetRows();
          }}
        />
      </section>
      {total > 0 ? (
        <section className="err-log">
          <div className="err-between">
            <h3>
              Error log <span aria-live="polite">{filtered.length}</span>
            </h3>
            <div className="err-filters">
              <MonitorSearch
                label="Search errors"
                placeholder="Search errors…"
                value={query}
                onChange={(v) => {
                  search(v);
                  resetRows();
                }}
              />
              <MonitorSelect
                label="Component"
                value={component}
                onChange={(v) => {
                  pick(v);
                  filter(undefined);
                  resetRows();
                }}
                options={[
                  { label: "All components", value: "" },
                  ...components.map(([value, n]) => ({ value, label: `${value} (${n})` })),
                ]}
              />
            </div>
          </div>
          {limited && (
            <p className="err-limit">
              The timeline and log cover the latest {data.errors.length} of {total.toLocaleString()}{" "}
              errors. Striped bars indicate incomplete history.
            </p>
          )}
          {active && (
            <div className="err-active">
              {source && <span>{source === "calls" ? "MCP calls" : "Local retrieval"}</span>}
              {group && (
                <span>
                  {date(group.start)} – {date(group.end)}
                </span>
              )}
              <MonitorButton size="sm" variant="ghost" icon={<X />} onClick={reset}>
                Clear filters
              </MonitorButton>
            </div>
          )}
          {filtered.length ? (
            <div className="err-list">
              {filtered.slice(0, limit).map((entry, i) => (
                <ErrorRow
                  key={`${entry.ts}-${i}`}
                  entry={entry}
                  open={expanded === i}
                  expand={() => expand(expanded === i ? null : i)}
                />
              ))}
              {limit < filtered.length && (
                <MonitorButton className="err-more" onClick={() => more(limit + 10)}>
                  Show more <ChevronDown />
                </MonitorButton>
              )}
            </div>
          ) : (
            <MonitorEmpty title="No matching errors" compact>
              Try a different time interval or clear the filters.
            </MonitorEmpty>
          )}
        </section>
      ) : null}
    </>
  );
}

export function Errors() {
  const [hours, period] = useState(168);
  const [revision, reload] = useState(0);
  const { data, at, error } = useData<Report>(`errors?hours=${hours}`, 0, String(revision));
  return (
    <div className="err-page">
      <header className="err-between">
        <div>
          <h2>Errors</h2>
          <p>Failed memory calls and local retrieval issues.</p>
        </div>
        <div className="err-tools">
          <Segmented label="Time range" options={periods} value={hours} onChange={period} />
          <MonitorButton
            aria-label="Refresh errors"
            title="Refresh errors"
            icon={<RefreshCw />}
            onClick={() => reload((v) => v + 1)}
          />
        </div>
      </header>
      {error ? (
        <MonitorNote tone="bad" role="alert">
          {error}
        </MonitorNote>
      ) : data && at !== undefined ? (
        <ErrorReport key={hours} data={data} now={at / 1000} />
      ) : (
        <div role="status" className="mx-loading">
          Loading errors…
        </div>
      )}
    </div>
  );
}
