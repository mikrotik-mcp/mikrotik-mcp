import { tabTrack } from "../../../kit/tab-track";
import { displayDatesInText } from "../../../lib/display-date";
import {
  BookOpenCheck,
  Check,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleX,
  CodeXml,
  Info,
  Layers3,
  SearchX,
  Server,
  Unlink2,
  X,
} from "lucide-react";
import { useId, useState } from "react";
import type { MemoryInsights } from "../../../../../src/memory/insights";
import { tipProps } from "../../../kit";
import {
  MonitorButton,
  MonitorEmpty,
  MonitorSearch,
  MonitorSelect,
  Segmented,
} from "../../../components/monitoring-ui";
import { lessonPeriods, pct, Read, Rows, useWorkspace } from "./shared";
import "./lessons.css";

type Report = ReturnType<MemoryInsights["lessons"]>;
type Lesson = Report["per_lesson"][number];
const outcomes = [
  { key: "followed", label: "Followed", icon: CircleCheck, color: "var(--success)" },
  { key: "ignored", label: "Missed", icon: CircleX, color: "var(--destructive)" },
  { key: "not_applicable", label: "Unrelated", icon: Unlink2, color: "var(--entity-3)" },
  { key: "unknown", label: "Unconfirmed", icon: CircleDashed, color: "var(--warning)" },
] as const;
type Outcome = (typeof outcomes)[number]["key"];

const orders = [
  { value: "surfaces", label: "Most shown" },
  { value: "ignored", label: "Most missed" },
  { value: "unknown", label: "Most unconfirmed" },
  { value: "followed", label: "Most followed" },
] as const;
const appearances = (n: number) => `${n} ${n === 1 ? "appearance" : "appearances"}`;

export function Lessons() {
  const { lessonDays: days, setLessonDays } = useWorkspace();
  return (
    <div className="ls-page">
      <header className="ls-header">
        <div>
          <h2>Lessons</h2>
          <p>How often agents follow recorded rules</p>
        </div>
        <Segmented
          label="Time range"
          value={days}
          options={lessonPeriods}
          onChange={setLessonDays}
        />
      </header>
      <Read<Report> route={`lessons?days=${days}`}>
        {(data) =>
          data.per_lesson.length ? (
            <LessonReport data={data} />
          ) : (
            <MonitorEmpty icon={<BookOpenCheck />} title="No lessons surfaced in this period">
              {days < 30
                ? "Try a longer time range."
                : "Lessons appear here when an agent encounters them."}
            </MonitorEmpty>
          )
        }
      </Read>
    </div>
  );
}

// Preserve one tile per appearance for small reports. Bound the SVG for busy workspaces.
function TileMap({
  data,
  highlight,
  toggle,
}: {
  data: Report;
  highlight?: Outcome;
  toggle: (key: Outcome) => void;
}) {
  const id = useId();
  const unit = Math.max(1, Math.ceil(data.total_surfaces / 90));
  const tiles = outcomes.flatMap((outcome) =>
    Array.from({ length: Math.ceil(data[outcome.key] / unit) }, () => outcome),
  );
  const rows = Math.max(1, Math.round(Math.sqrt(tiles.length / 1.7)));
  const columns = Math.ceil(tiles.length / rows);
  const span = Math.max(8, columns + rows);
  // Paint back to front so a tile's front edge never covers its nearer neighbour.
  const positions = tiles
    .map((tile, i) => {
      const u = Math.floor(i / rows) - (columns - 1) / 2;
      const v = (i % rows) - (rows - 1) / 2;
      return { ...tile, i, x: (u + v) * 32, y: (v - u) * 13 };
    })
    .sort((a, b) => a.y - b.y);
  return (
    <div className="ls-map" aria-hidden="true">
      <svg viewBox={`${-span * 16} ${-span * 6.5 - 6} ${span * 32} ${span * 13 + 12}`}>
        <defs>
          <linearGradient id={`${id}shine`} x2="0.35" y2="1">
            <stop stopColor="white" stopOpacity=".45" />
            <stop offset="1" stopColor="white" stopOpacity="0" />
          </linearGradient>
          <g id={`${id}tile`} strokeLinejoin="round" strokeWidth="2">
            <path d="M-26 0 0 10 26 0V10L0 20 -26 10Z" fill="currentColor" stroke="currentColor" />
            <path
              d="M-26 0 0 10 26 0V10L0 20 -26 10Z"
              fill="var(--primary-foreground)"
              stroke="var(--primary-foreground)"
              opacity=".38"
            />
            <path
              d="M0 10 26 0V10L0 20Z"
              fill="var(--primary-foreground)"
              stroke="var(--primary-foreground)"
              opacity=".24"
            />
            <path d="M-26 0 0 -10 26 0 0 10Z" fill="currentColor" stroke="currentColor" />
            <path
              d="M-26 0 0 -10 26 0 0 10Z"
              fill={`url(#${id}shine)`}
              stroke={`url(#${id}shine)`}
            />
          </g>
        </defs>
        {positions.map(({ key, color, label, i, x, y }) => {
          return (
            <g key={i} transform={`translate(${x} ${y})`} style={{ animationDelay: `${i * 6}ms` }}>
              <use
                href={`#${id}tile`}
                color={color}
                data-dim={!!highlight && key !== highlight}
                onClick={() => toggle(key)}
              >
                <title>
                  {label} · {data[key]}
                </title>
              </use>
            </g>
          );
        })}
      </svg>
      <span>{unit === 1 ? "1 tile = 1 appearance" : `Up to ${unit} appearances per tile`}</span>
    </div>
  );
}

// These generated records carry the short title and tool name in Markdown.
// Only condense the preview. Search and inspection always use the complete record.
function preview(content: string) {
  const text = content.replace(/\*\*|`/g, "").trim();
  const feedback = /^\[([^\]]+)\]\s+(Feedback #\d+)(?: \([^)]+\))?:\s*([^\n]+)/i.exec(text);
  if (feedback) {
    const [, tool, number, summary] = feedback;
    return {
      Icon: CodeXml,
      title: summary.split(/\. (?:Implemented tool|Resolution|Workaround|Suggested fix)/)[0],
      detail: `${tool} · ${number}`,
    };
  }
  const baseline = /^(Known baseline)\s*(?:\([^)]+\))?:\s*(?:1\) )?(.+)/i.exec(text);
  if (baseline) return { Icon: Server, title: baseline[2].split(/ 2\) /)[0], detail: baseline[1] };
  return { Icon: BookOpenCheck, title: text, detail: "" };
}

function LessonRow({ row }: { row: Lesson }) {
  const { inspect } = useWorkspace();
  const { Icon, title, detail } = preview(displayDatesInText(row.content));
  const count = row.followed + row.ignored;
  const rate = count ? pct(row.followed / count) : "—";
  const review = row.ignored >= 2;
  const parts = outcomes.filter((o) => row[o.key] > 0);
  return (
    <MonitorButton
      className="ls-row"
      variant="ghost"
      onClick={() => inspect(row.lesson_ulid)}
      aria-label={`${title}. ${detail}. ${parts.map((o) => `${row[o.key]} ${o.label}`).join(", ")}. Follow rate ${count ? rate : "unavailable"}${review ? ". Needs review" : ""}`}
    >
      <span className="ls-glyph">
        <Icon />
      </span>
      <span className="ls-copy">
        <span dir="auto">{title}</span>
        <span className="ls-meta">
          {review && <strong>Needs review</strong>}
          {detail || `Lesson #${row.lesson_ulid.split("-")[0]}`}
        </span>
      </span>
      <span
        className="ls-count"
        {...tipProps({
          title: appearances(row.surfaces),
          rows: outcomes.map((o) => ({ label: o.label, value: row[o.key], color: o.color })),
          foot: { label: "Follow rate", value: rate },
        })}
        tabIndex={-1}
      >
        {row.surfaces}
        <span className="ls-ticks" aria-hidden="true" data-grouped={row.surfaces > 10}>
          {parts.flatMap((o) =>
            Array.from({ length: row.surfaces > 10 ? 1 : row[o.key] }, (_, i) => (
              <span
                key={`${o.key}-${i}`}
                style={{ color: o.color, flexGrow: row.surfaces > 10 ? row[o.key] : 0 }}
              />
            )),
          )}
        </span>
      </span>
      <span className="ls-rate" data-state={!count ? "none" : row.ignored ? "miss" : "good"}>
        {rate}
      </span>
      <ChevronRight className="ls-more" />
    </MonitorButton>
  );
}

function LessonReport({ data }: { data: Report }) {
  const [outcome, setOutcome] = useState<Outcome>();
  const [hover, setHover] = useState<Outcome>();
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState<(typeof orders)[number]["value"]>("surfaces");
  const toggle = (key: Outcome) => setOutcome((prev) => (prev === key ? undefined : key));
  const confirmed = data.followed + data.ignored;
  const needle = query.trim().toLowerCase();
  const filtered = data.per_lesson
    .filter((row) => (!outcome || row[outcome] > 0) && row.content.toLowerCase().includes(needle))
    .sort((a, b) => b[order] - a[order]);
  const active = outcomes.find((o) => o.key === outcome);
  return (
    <>
      <section className="ls-summary" aria-label="Lesson outcomes">
        <div className="ls-overview">
          <div className="ls-score">
            <div className="ls-label">
              Follow-through
              <span
                {...tipProps({
                  title: "Follow-through",
                  rows: [
                    { label: "Followed", value: data.followed },
                    { label: "Missed", value: data.ignored },
                    { label: "Excluded", value: data.not_applicable + data.unknown },
                  ],
                })}
                aria-label="Followed divided by followed plus missed. Unrelated and unconfirmed appearances are excluded."
              >
                <Info size={14} />
              </span>
            </div>
            <div className="ls-value">{confirmed ? pct(data.follow_rate) : "—"}</div>
            <p>
              {confirmed
                ? `Followed in ${data.followed} of ${confirmed} applicable cases`
                : "No confirmed outcomes yet"}
            </p>
            <div className="ls-total">
              <Layers3 size={15} />
              {appearances(data.total_surfaces)} across {data.per_lesson.length}{" "}
              {data.per_lesson.length === 1 ? "lesson" : "lessons"}
            </div>
          </div>
          <TileMap data={data} highlight={hover ?? outcome} toggle={toggle} />
        </div>
        <div ref={tabTrack} className="ls-outcomes" role="group" aria-label="Filter by outcome">
          {outcomes.map(({ key, label, icon: Icon, color }) => (
            <MonitorButton
              key={key}
              variant="ghost"
              className="ls-outcome"
              aria-pressed={outcome === key}
              aria-label={`${label} (${data[key]})`}
              onClick={() => toggle(key)}
              onPointerEnter={() => setHover(key)}
              onPointerLeave={() => setHover(undefined)}
              onFocus={() => setHover(key)}
              onBlur={() => setHover(undefined)}
            >
              <span className="ls-icon" style={{ color }}>
                <Icon />
              </span>
              <span>
                <b>{data[key]}</b>
                {label}
              </span>
              {outcome === key && <Check className="ls-selected" />}
            </MonitorButton>
          ))}
        </div>
      </section>
      <section className="ls-list" aria-label="Lesson breakdown">
        <div className="ls-tools">
          <h3>
            Lesson breakdown <span role="status">{filtered.length}</span>
          </h3>
          <MonitorSearch
            label="Search lessons"
            placeholder="Search lessons…"
            value={query}
            onChange={setQuery}
          />
          <MonitorSelect
            label="Sort lessons"
            value={order}
            options={[...orders]}
            onChange={(value) =>
              setOrder(orders.find((o) => o.value === value)?.value ?? "surfaces")
            }
          />
        </div>
        {active && (
          <MonitorButton
            size="sm"
            className="ls-clear"
            aria-label="Clear outcome filter"
            onClick={() => setOutcome(undefined)}
          >
            {active.label} <X />
          </MonitorButton>
        )}
        {filtered.length ? (
          <>
            <div className="ls-columns" aria-hidden="true">
              <span>Lesson</span>
              <span>Appearances</span>
              <span>Follow rate</span>
            </div>
            <Rows key={JSON.stringify([outcome, needle, order])}>
              {filtered.map((row) => (
                <LessonRow key={row.lesson_ulid} row={row} />
              ))}
            </Rows>
          </>
        ) : (
          <MonitorEmpty
            compact
            icon={<SearchX />}
            title="No matching lessons"
            action={
              <MonitorButton
                onClick={() => {
                  setOutcome(undefined);
                  setQuery("");
                }}
              >
                Clear filters
              </MonitorButton>
            }
          />
        )}
      </section>
    </>
  );
}
