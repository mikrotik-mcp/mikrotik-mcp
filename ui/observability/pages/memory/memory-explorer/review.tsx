import { displayDatesInText } from "../../../lib/display-date";
import { useId, useRef, useState } from "react";
import { ArrowDown, ArrowRight, ChartColumn, Check, CircleMinus, Info, X } from "lucide-react";
import type { adherence } from "../../../../../src/observability/memory-metrics";
import { PanelScrollArea } from "../../../app/dashboard-scroll";
import { tipProps } from "../../../kit";
import { MonitorButton, MonitorEmpty, Segmented } from "../../../components/monitoring-ui";
import { lessonPeriods, pct, Read, useWorkspace } from "./shared";
import "./adherence.css";

type Report = ReturnType<typeof adherence>;
type Day = Report["series"][number];
const dayLabel = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
const count = (n: number, noun: string) => `${n.toLocaleString()} ${noun}${n === 1 ? "" : "s"}`;

export function Adherence() {
  const { lessonDays, setLessonDays } = useWorkspace();
  return (
    <div className="adh-page">
      <header className="adh-head">
        <div>
          <h2>Adherence</h2>
          <p>How agents prepare, use memory and follow lessons.</p>
        </div>
        <Segmented
          label="Time range"
          options={lessonPeriods}
          value={lessonDays}
          onChange={setLessonDays}
        />
      </header>
      <Read<Report> route={`adherence?days=${lessonDays}`}>
        {(data) => <AdherenceReport key={lessonDays} data={data} />}
      </Read>
    </div>
  );
}

// Each track has its own denominator. Never combine these into a single score.
function Rings({ prepare, follow }: { prepare: number; follow: number }) {
  const id = useId();
  return (
    <div className="adh-rings" aria-hidden>
      <svg viewBox="-130 -130 260 260" fill="none">
        <defs>
          <linearGradient id={id} x1="0" x2="1" y1="0" y2="1">
            <stop stopColor="var(--success)" />
            <stop offset="1" stopColor="var(--entity-3)" />
          </linearGradient>
        </defs>
        <circle
          r="118"
          stroke="var(--line-2)"
          strokeWidth="5"
          pathLength="120"
          strokeDasharray=".24 .76"
        />
        <circle
          r="120"
          stroke="var(--muted-foreground)"
          strokeWidth="9"
          pathLength="12"
          strokeDasharray=".024 .976"
        />
        {[prepare, follow].map((rate, i) => {
          const radius = i ? 78 : 101;
          return (
            <g key={i} className={i ? "adh-follow" : "adh-prepare"} transform="rotate(-90)">
              <circle r={radius} stroke="currentColor" opacity=".13" strokeWidth="13" />
              {rate > 0 && (
                <>
                  <circle
                    className="adh-arc"
                    r={radius}
                    stroke="currentColor"
                    strokeWidth="13"
                    strokeLinecap="round"
                    pathLength="1"
                    strokeDasharray="1"
                    strokeDashoffset={1 - rate}
                  />
                  <g transform={`rotate(${360 * rate})`}>
                    <circle cx={radius} r="4" fill="var(--card)" />
                  </g>
                </>
              )}
            </g>
          );
        })}
        <circle r="59" stroke="var(--line-2)" strokeDasharray="2 4" />
        <g stroke={`url(#${id})`} fill={`url(#${id})`} strokeWidth="2" strokeLinejoin="round">
          {[14, 0, -14].map((y, i) => (
            <path
              key={y}
              transform={`translate(0 ${y})`}
              fillOpacity={0.11 + i * 0.09}
              d="M-31 -2 L-3 -17 Q0 -19 3 -17 L31 -2 Q34 0 31 2 L3 17 Q0 19 -3 17 L-31 2 Q-34 0 -31 -2Z"
            />
          ))}
        </g>
      </svg>
    </div>
  );
}

function AdherenceReport({ data: a }: { data: Report }) {
  const { openLessons } = useWorkspace();
  const [gapsOnly, filter] = useState(false);
  const chart = useRef<HTMLElement>(null);
  const writeDays = a.series.filter((d) => d.write > 0);
  const gaps = writeDays.filter((d) => !d.prepare);
  const filtered = gapsOnly && gaps.length > 0;
  const readCalls = filtered ? gaps.reduce((sum, d) => sum + d.read, 0) : a.read_calls;
  const writeCalls = filtered ? gaps.reduce((sum, d) => sum + d.write, 0) : a.write_calls;
  const confirmed = a.lesson_followed + a.lesson_missed;
  const tips = [];
  if (a.write_calls > 5 && a.prepare_rate < 0.3)
    tips.push(
      <>
        Call <code>memory_prepare</code> before recording new information.
      </>,
    );
  if (a.write_calls > 10 && a.read_write_ratio < 0.5)
    tips.push(<>Writes are more than double the reads. Check memory before writing.</>);
  if (confirmed && a.lesson_surfaces > 5 && a.lesson_followthrough < 0.1)
    tips.push(
      <>
        Review missed lessons and report outcomes with <code>memory_mark_lesson_followed</code>.
      </>,
    );
  return (
    <>
      <section className="adh-summary" aria-label="Memory adherence">
        <Rings prepare={a.prepare_rate} follow={a.lesson_followthrough} />
        <div className="adh-rates">
          <div className="adh-prepare">
            <div>
              <h3>Prepare rate</h3>
              <p>
                {writeDays.length
                  ? `${writeDays.length - gaps.length} of ${count(writeDays.length, "write day")} included preparation.`
                  : "No writes in this period."}
              </p>
              {gaps.length > 0 && (
                <MonitorButton
                  size="sm"
                  variant="ghost"
                  aria-pressed={filtered}
                  onClick={() => {
                    filter(!filtered);
                    chart.current?.focus({ preventScroll: true });
                    chart.current?.scrollIntoView?.({ block: "nearest" });
                  }}
                >
                  {filtered ? "Show all days" : `View ${count(gaps.length, "day")} without prep`}{" "}
                  <ArrowDown />
                </MonitorButton>
              )}
            </div>
            <strong>{writeDays.length ? pct(a.prepare_rate) : "—"}</strong>
          </div>
          <div className="adh-follow">
            <div>
              <h3>Lesson follow-through</h3>
              <p>
                {confirmed
                  ? `${a.lesson_followed} of ${confirmed} confirmed outcomes`
                  : "No confirmed outcomes"}{" "}
                · {count(a.lesson_surfaces, "appearance")}
              </p>
              <MonitorButton size="sm" variant="ghost" onClick={openLessons}>
                Review lessons <ArrowRight />
              </MonitorButton>
            </div>
            <strong>{confirmed ? pct(a.lesson_followthrough) : "—"}</strong>
          </div>
        </div>
      </section>
      <section className="adh-activity" ref={chart} tabIndex={-1} aria-label="Daily activity">
        <header className="adh-head">
          <h3>
            <ChartColumn size={18} />
            Daily activity
          </h3>
          {filtered ? (
            <MonitorButton
              size="sm"
              aria-label="Clear days without prep filter"
              icon={<X />}
              onClick={() => {
                filter(false);
                chart.current?.focus({ preventScroll: true });
              }}
            >
              Without prep · {gaps.length}
            </MonitorButton>
          ) : (
            <span>Active days · UTC</span>
          )}
        </header>
        <dl
          className="adh-totals"
          aria-label={filtered ? "Totals for days without preparation" : "Period totals"}
        >
          {[
            ["Reads", readCalls.toLocaleString()],
            ["Writes", writeCalls.toLocaleString()],
            ["Prepare calls", filtered ? "0" : a.prepare_calls.toLocaleString()],
            ["Reads per write", writeCalls ? (readCalls / writeCalls).toFixed(2) : "—"],
          ].map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        {a.series.length ? (
          <DailyChart key={String(filtered)} days={filtered ? gaps : a.series} />
        ) : (
          <MonitorEmpty compact title="No memory calls in this period">
            Activity appears when agents read or write memory.
          </MonitorEmpty>
        )}
        <div className="adh-notes">
          <Info size={15} />
          <div>
            <p>
              Prepare calls count as reads. A line marks days with at least one prepare call (UTC).
            </p>
            {tips.map((tip, i) => (
              <p key={i}>{tip}</p>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}

function DailyChart({ days }: { days: Day[] }) {
  const [selected, select] = useState<string>();
  const current = days.find((d) => d.day === selected) ?? days[days.length - 1];
  const peak = Math.max(1, ...days.map((d) => d.read + d.write));
  const step = Math.ceil(peak / 3);
  const scale = 3 * step;
  const status = current.prepare ? "Prepared" : current.write ? "No preparation" : "No writes";
  return (
    <>
      <div className="adh-plot">
        <div className="adh-axis" aria-hidden>
          {[3, 2, 1, 0].map((n) => (
            <span key={n}>{step * n}</span>
          ))}
        </div>
        <PanelScrollArea
          orientation="horizontal"
          className="adh-scroll"
          viewportProps={{
            ref: (viewport) => {
              if (viewport && !selected) viewport.scrollLeft = viewport.scrollWidth;
            },
          }}
        >
          <div
            className="adh-columns"
            role="group"
            aria-label="Daily memory calls"
            style={{ minWidth: days.length * 51 }}
          >
            {days.map((d) => {
              const total = d.read + d.write;
              const label = `${displayDatesInText(d.day)} · ${count(d.read, "read")} · ${count(d.write, "write")} · ${d.prepare} prepare()`;
              return (
                <button
                  key={d.day}
                  type="button"
                  aria-label={label}
                  aria-pressed={current.day === d.day}
                  onClick={() => select(d.day)}
                  {...tipProps({
                    title: displayDatesInText(d.day),
                    sub: count(total, "call"),
                    rows: [
                      { label: "Reads", value: d.read, color: "var(--chart-1)" },
                      { label: "Writes", value: d.write, color: "var(--chart-3)" },
                      { label: "Prepare calls", value: d.prepare, color: "var(--success)" },
                    ],
                  })}
                >
                  <span className="adh-stack" style={{ height: `${(100 * total) / scale}%` }}>
                    <b>{total}</b>
                    <i style={{ flex: d.write }} />
                    <i style={{ flex: d.read }} />
                  </span>
                  <span className="adh-marker" data-prepared={d.prepare > 0} />
                  <time dateTime={d.day}>{dayLabel.format(new Date(d.day))}</time>
                </button>
              );
            })}
          </div>
        </PanelScrollArea>
      </div>
      <div className="adh-day" aria-live="polite">
        <time dateTime={current.day}>{dayLabel.format(new Date(current.day))}</time>
        <span>{count(current.read, "read")}</span>
        <span>{count(current.write, "write")}</span>
        <span>{count(current.prepare, "prepare call")}</span>
        <strong data-status={status}>
          {current.prepare ? <Check size={15} /> : <CircleMinus size={14} />}
          {status}
        </strong>
      </div>
    </>
  );
}
