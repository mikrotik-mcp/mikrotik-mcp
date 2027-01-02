import { displayDateTime } from "../../lib/display-date";
import { useId, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ArrowUpRightFromSquare,
  ChevronLeft,
  ChevronRight,
  History,
  Network,
} from "lucide-react";
import type { BandwidthJob, BandwidthRun } from "../../../../src/bandwidth/types";
import { MonitorButton, Segmented, StatusBadge } from "../../components/monitoring-ui";

/** A measured zero is distinct from a missing result, including one-way tests. */
export function bandwidthMeasurement(
  run: BandwidthRun | undefined,
  key: "txBps" | "rxBps",
): number | null {
  const value = run?.[key];
  return run?.status === "ok" && typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value / 1000000
    : null;
}

function readout(value: number | null, bytes: boolean) {
  if (value === null) return "—";
  const speed = bytes ? value / 8 : value;
  return speed > 0 && speed < 0.01
    ? "<0.01"
    : speed.toLocaleString("en", { maximumFractionDigits: 2 });
}

/** Both directions refer to the same immutable run snapshot, even after the job is edited. */
export function BandwidthLink({
  runs,
  preview,
  onOpen,
}: {
  runs: BandwidthRun[];
  preview?: BandwidthJob;
  onOpen: (id: string) => void;
}) {
  const [picked, pick] = useState<string>();
  const [unit, setUnit] = useState("Mbps");
  const index = runs.findIndex((r) => r.id === picked);
  const position = index < 0 ? runs.length - 1 : index;
  const run = runs[position];
  const job = run?.job ?? preview;
  if (!job) return null;
  const tx = bandwidthMeasurement(run, "txBps"),
    rx = bandwidthMeasurement(run, "rxBps");
  return (
    <section
      className="bw-link-panel"
      aria-label={run ? "Recorded tunnel path" : "Saved tunnel path"}
    >
      <div className="bw-link-head">
        <div>
          <History size={16} />
          {run ? (
            <>
              <strong>{position === runs.length - 1 ? "Latest run" : "Recorded run"}</strong>
              <time dateTime={new Date(run.startedAt).toISOString()}>
                {new Date(run.startedAt).toLocaleString("en-GB", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </time>
              <StatusBadge
                tone={run.status === "ok" ? "good" : run.status === "running" ? "brand" : "bad"}
              >
                {run.status === "ok" ? "Completed" : run.status}
              </StatusBadge>
            </>
          ) : (
            <>
              <strong>Saved path</strong>
              <span>No runs in this window</span>
            </>
          )}
        </div>
        <Segmented
          label="Throughput unit"
          options={[
            { value: "Mbps", label: "Mbps" },
            { value: "MB/s", label: "MB/s" },
          ]}
          value={unit}
          onChange={setUnit}
        />
      </div>
      <div className="bw-readings" aria-live="polite">
        <div>
          <span>
            <ArrowUpRight />
            Source TX
          </span>
          <strong>{readout(tx, unit === "MB/s")}</strong> <small>{unit}</small>
        </div>
        <div>
          <span>
            <ArrowDownLeft />
            Source RX
          </span>
          <strong>{readout(rx, unit === "MB/s")}</strong> <small>{unit}</small>
        </div>
      </div>
      <div className="bw-art">
        <LinkIllustration key={run?.id ?? job.id} tx={tx} rx={rx} />
        <div className="bw-ends">
          <div>
            <b>{job.source}</b>
            <span>{job.sourceAddress}</span>
          </div>
          <span>
            <Network size={14} />
            {job.sourceInterface}
          </span>
          <div>
            <b>{job.destination}</b>
            <span>{job.destinationAddress}</span>
          </div>
        </div>
      </div>
      <div className="bw-link-foot">
        <div className="bw-run-name">
          <b>{job.name}</b>
          <span>
            {job.protocol?.toUpperCase()} · {job.durationSeconds} s {run && `· ${run.trigger}`}
          </span>
        </div>
        {run && (
          <>
            <div className="bw-pager">
              <button
                type="button"
                aria-label="Earlier run"
                disabled={!position}
                onClick={() => pick(runs[position - 1].id)}
              >
                <ChevronLeft />
              </button>
              <span>
                {position + 1} / {runs.length}
              </span>
              <button
                type="button"
                aria-label="Later run"
                disabled={position === runs.length - 1}
                onClick={() =>
                  pick(position === runs.length - 2 ? undefined : runs[position + 1].id)
                }
              >
                <ChevronRight />
              </button>
            </div>
            <MonitorButton size="sm" onClick={() => onOpen(run.id)}>
              Run details <ArrowUpRightFromSquare />
            </MonitorButton>
          </>
        )}
      </div>
    </section>
  );
}

/** Schematic of the expected endpoints. Flow marks encode direction only. */
function LinkIllustration({ tx, rx }: { tx: number | null; rx: number | null }) {
  const id = useId();
  return (
    <svg viewBox="0 0 1000 204" className="bw-conduit" aria-hidden="true" fill="none">
      <defs>
        <linearGradient id={`${id}-top`} x2=".8" y2="1">
          <stop stopColor="var(--bw-rim)" />
          <stop offset=".48" stopColor="var(--bw-top)" />
          <stop offset="1" stopColor="var(--bw-base)" />
        </linearGradient>
        <linearGradient id={`${id}-face`} x2=".1" y2="1">
          <stop stopColor="var(--bw-top)" />
          <stop offset="1" stopColor="var(--bw-dark)" />
        </linearGradient>
        <linearGradient id={`${id}-tube`} x2="0" y2="1">
          <stop stopColor="var(--success)" stopOpacity=".23" />
          <stop offset=".46" stopColor="var(--success)" stopOpacity=".02" />
          <stop offset=".58" stopColor="var(--chart-1)" stopOpacity=".03" />
          <stop offset="1" stopColor="var(--chart-1)" stopOpacity=".24" />
        </linearGradient>
        <pattern id={`${id}-grid`} width="48" height="24" patternUnits="userSpaceOnUse">
          <path
            d="M0 12 24 0 48 12 24 24Z"
            stroke="var(--muted-foreground)"
            strokeWidth=".65"
            opacity=".27"
          />
        </pattern>
        <radialGradient id={`${id}-fade`}>
          <stop offset="0" stopColor="white" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </radialGradient>
        <mask id={`${id}-floor`}>
          <ellipse cx="500" cy="147" rx="558" ry="89" fill={`url(#${id}-fade)`} />
        </mask>
        <filter id={`${id}-glow`} x="-40%" y="-90%" width="180%" height="280%">
          <feGaussianBlur stdDeviation="5" />
        </filter>
      </defs>
      <path d="M0 54H1000V204H0Z" mask={`url(#${id}-floor)`} fill={`url(#${id}-grid)`} />
      <g>
        <path d="M415 40H585a27 62 0 1 1 0 124H415a27 62 0 1 1 0-124Z" fill={`url(#${id}-tube)`} />
        {Array.from({ length: 21 }, (_, i) => (
          <ellipse
            key={i}
            cx={415 + 8.5 * i}
            cy="102"
            rx="27"
            ry="62"
            stroke={i < 10 ? "var(--success)" : "var(--chart-1)"}
            opacity={i === 0 || i === 20 ? 0.8 : 0.2}
            strokeWidth={i === 0 || i === 20 ? 1.8 : 1}
          />
        ))}
      </g>
      {[tx, rx].map((rate, dir) => {
        const active = rate !== null && rate > 0;
        const d = "M200 100 C285 100 302 72 405 72 H595 C698 72 715 100 800 100";
        return (
          <g
            key={dir}
            transform={dir ? "rotate(180 500 102)" : undefined}
            color={dir ? "var(--chart-1)" : "var(--success)"}
            opacity={active ? 1 : 0.24}
          >
            {active && (
              <path
                d={d}
                stroke="currentColor"
                strokeWidth="10"
                opacity=".5"
                filter={`url(#${id}-glow)`}
              />
            )}
            {[-2, -1, 0, 1, 2].map((n) => (
              <path
                key={n}
                d={d}
                transform={`translate(0 ${n * 4})`}
                stroke="currentColor"
                strokeWidth={n ? 1 : 2.5}
                opacity={n ? 0.36 : 1}
              />
            ))}
            {active && (
              <path
                d={d}
                className="bw-packets"
                stroke="currentColor"
                strokeDasharray="12 86"
                strokeLinecap="round"
                strokeWidth="4"
              />
            )}
            {[348, 500, 652].map((x) => (
              <path
                key={x}
                transform={`translate(${x} ${x === 500 ? 72 : 75})`}
                d="M-8 -7 0 0 -8 7 M0 -7 8 0 0 7"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ))}
          </g>
        );
      })}
      {[0, 1].map((side) => (
        <g
          key={side}
          transform={`translate(${side ? 842 : 158} 107) scale(${side ? -1 : 1} 1)`}
          color={side ? "var(--chart-1)" : "var(--success)"}
        >
          <ellipse
            cy="28"
            rx="119"
            ry="54"
            stroke="currentColor"
            opacity=".25"
            strokeDasharray="3 5"
          />
          <ellipse
            cy="28"
            rx="101"
            ry="45"
            stroke="currentColor"
            opacity=".48"
            fill="currentColor"
            fillOpacity=".06"
          />
          <ellipse
            cy="30"
            rx="83"
            ry="35"
            fill="currentColor"
            opacity=".26"
            filter={`url(#${id}-glow)`}
          />
          {[9, -18].map((y) => (
            <g key={y} transform={`translate(0 ${y})`} strokeLinejoin="round">
              <path
                d="M-80 -8 1 28 80 -8V12L1 49 -80 12Z"
                fill="var(--bw-dark)"
                stroke="var(--bw-rim)"
              />
              <path d="M-80 -8 1 28V49L-80 12Z" fill={`url(#${id}-face)`} />
              <path
                d="M-80 -8 0 -44 80 -8 1 28Z"
                fill={`url(#${id}-top)`}
                stroke="var(--bw-highlight)"
              />
              <path d="M-77 11 1 46 77 11" stroke="currentColor" strokeWidth="1.5" opacity=".95" />
              {Array.from({ length: 6 }, (_, n) => (
                <g key={n} transform={`translate(${-71 + 10 * n} ${3 + 4.48 * n}) skewY(24)`}>
                  <rect
                    y="-2"
                    width="7"
                    height="7"
                    rx="1"
                    fill="var(--bw-ink)"
                    stroke="var(--bw-rim)"
                    strokeWidth=".7"
                  />
                  <path
                    d="M1 0h3"
                    stroke={n % 3 === 0 ? "var(--warning)" : "currentColor"}
                    strokeWidth="1.4"
                  />
                </g>
              ))}
              {Array.from({ length: 9 }, (_, n) => (
                <path
                  key={n}
                  d={`M${18 + 5 * n} ${26 - 2.25 * n}v8`}
                  stroke="var(--bw-top)"
                  strokeWidth="2"
                />
              ))}
            </g>
          ))}
          <g
            transform="translate(0 -26) scale(1 .5)"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M-20 0H20M0 -20V20M-14 -6 -20 0 -14 6M14 -6 20 0 14 6M-6 -14 0 -20 6 -14M-6 14 0 20 6 14" />
          </g>
        </g>
      ))}
    </svg>
  );
}

/** Recent comparisons are equally spaced by run. Use the timeline for elapsed time. */
export function RunBars({ runs, onOpen }: { runs: BandwidthRun[]; onOpen: (id: string) => void }) {
  const shown = runs.slice(-10).map((run) => ({
    run,
    tx: bandwidthMeasurement(run, "txBps"),
    rx: bandwidthMeasurement(run, "rxBps"),
  }));
  const max = Math.max(...shown.flatMap((r) => [r.tx ?? 0, r.rx ?? 0]));
  return (
    <div className="bw-run-plot">
      <div className="bw-bar-key">
        <span>
          {runs.length > 10
            ? "Latest 10 runs"
            : `${runs.length} ${runs.length === 1 ? "run" : "runs"}`}{" "}
          · Mbps
        </span>
        <span>Select a run for details</span>
      </div>
      <div className="bw-bars">
        {shown.map(({ run, tx, rx }, i) => {
          const date = new Date(run.startedAt);
          const description = `${displayDateTime(date)} · ${run.status} · TX ${readout(tx, false)} Mbps · RX ${readout(rx, false)} Mbps`;
          const failed = run.status === "failed" || run.status === "interrupted";
          return (
            <button
              key={run.id}
              type="button"
              className="bw-column"
              title={description}
              aria-label={description}
              onClick={() => onOpen(run.id)}
            >
              <span>
                {failed ? (
                  <span className="bw-failure">×</span>
                ) : (
                  [tx, rx].map((rate, side) => (
                    <i
                      key={side}
                      style={{
                        height: rate === null || max === 0 ? "0%" : `${(100 * rate) / max}%`,
                      }}
                      data-missing={rate === null}
                      data-zero={rate === 0}
                    >
                      <span>
                        {rate === null
                          ? "—"
                          : rate.toLocaleString("en", { maximumFractionDigits: 1 })}
                      </span>
                    </i>
                  ))
                )}
              </span>
              <time dateTime={date.toISOString()}>
                {date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
              </time>
              <small>#{runs.length - shown.length + i + 1}</small>
            </button>
          );
        })}
      </div>
    </div>
  );
}
