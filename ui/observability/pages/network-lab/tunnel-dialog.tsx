import { useId, useMemo, useState } from "react";
import {
  Activity,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Gauge,
  ShieldCheck,
  TriangleAlert,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { MonitorButton, MonitorDialog } from "../../components/monitoring-ui";
import { display } from "./plot";
import { inspectPath, tracePoints } from "./tunnel-detail";
import "./tunnel-dialog.css";

type PathView = ReturnType<typeof inspectPath>;

function rate(value: number | null, bytes: boolean) {
  if (value === null) return "—";
  const n = bytes ? value / 8 : value;
  return n > 0 && n < 0.01 ? "<0.01" : display(n);
}

function Trace({ view, bytes }: { view: PathView; bytes: boolean }) {
  const { values, seconds } = view;
  const { peak, points, lines } = useMemo(() => tracePoints(seconds, values), [values, seconds]);
  const fill = useId();
  const [cursor, seek] = useState(Math.max(0, values.lastIndexOf(peak)));
  const point = points[cursor];
  const onset = view.rates.dropSample ? points[view.rates.dropSample - 1] : undefined;
  const unit = bytes ? "MB/s" : "Mbps";
  const reading = values[cursor] === null ? "Gap" : `${rate(values[cursor], bytes)} ${unit}`;
  const at = (i: number) => `${display(seconds[i])}s`;
  return (
    <div className="nt-trace">
      <div className="nt-caption">
        <span>
          <Activity size={15} />
          {view.rates.samples} of {values.length} samples
        </span>
        <output>
          {at(cursor)} <b>{reading}</b>
        </output>
      </div>
      <div
        className="nt-plot"
        role="slider"
        tabIndex={0}
        aria-label="Inspect throughput sample"
        aria-valuemin={1}
        aria-valuemax={points.length}
        aria-valuenow={cursor + 1}
        aria-valuetext={`${at(cursor)}, ${reading}`}
        onKeyDown={(e) => {
          const next = (
            {
              ArrowRight: cursor + 1,
              ArrowUp: cursor + 1,
              ArrowLeft: cursor - 1,
              ArrowDown: cursor - 1,
              Home: 0,
              End: points.length - 1,
            } as Record<string, number>
          )[e.key];
          if (next === undefined) return;
          e.preventDefault();
          seek(Math.max(0, Math.min(points.length - 1, next)));
        }}
        onPointerMove={inspect}
        onPointerDown={inspect}
      >
        {peak > 0 && (
          <span className="nt-axis" aria-hidden="true">
            {[1, 0.5, 0].map((f) => (
              <span key={f} style={{ top: `${100 - 92 * f}%` }}>
                {(peak * f) / (bytes ? 8 : 1) >= 1000
                  ? ((peak * f) / (bytes ? 8 : 1)).toLocaleString("en", {
                      notation: "compact",
                      maximumFractionDigits: 1,
                    })
                  : rate(peak * f, bytes)}
              </span>
            ))}
          </span>
        )}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id={fill} x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".33" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".025" />
            </linearGradient>
          </defs>
          {lines.map(({ d, start }, i) => (
            <path key={i} d={`${d} V100 H${start} Z`} fill={`url(#${fill})`} />
          ))}
          {lines.map(({ d }, i) => (
            <path
              key={i}
              d={d}
              fill="none"
              vectorEffect="non-scaling-stroke"
              strokeWidth="2.4"
              strokeLinejoin="round"
              stroke="currentColor"
            />
          ))}
        </svg>
        {points.map(
          ({ x, y }, i) =>
            y !== null &&
            (points.length <= 18 || (points[i - 1]?.y == null && points[i + 1]?.y == null)) && (
              <i key={i} style={{ left: `${x}%`, top: `${y}%` }} />
            ),
        )}
        {onset && onset.y !== null && (
          <span className="nt-onset" title="Drop onset" style={{ left: `${onset.x}%` }}>
            <i style={{ top: `${onset.y}%` }} />
          </span>
        )}
        <span className="nt-cursor" style={{ left: `${point.x}%` }}>
          {point.y !== null && <i style={{ top: `${point.y}%` }} />}
        </span>
      </div>
      <div className="nt-scale">
        <span>{at(0)}</span>
        <span>Peak {peak === 0 && !view.rates.samples ? "—" : `${rate(peak, bytes)} ${unit}`}</span>
        {seconds.length > 1 && <span>{at(seconds.length - 1)}</span>}
      </div>
    </div>
  );

  function inspect(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (100 * (e.clientX - rect.left)) / rect.width;
    seek(
      points.reduce(
        (best, p, i) => (Math.abs(p.x - x) < Math.abs(points[best].x - x) ? i : best),
        0,
      ),
    );
  }
}

export function TunnelDialog({
  data,
  source,
  index,
  visible,
  select,
}: {
  data: Record<string, unknown>;
  source: string;
  index: number;
  visible: number[];
  select: (index?: number) => void;
}) {
  const [tx, setTx] = useState(data.direction === "Upload");
  const [bytes, setBytes] = useState(false);
  const view = useMemo(() => inspectPath(data, index, tx), [data, index, tx]);
  const { path, upload, detail, rates, change } = view;
  const pos = visible.indexOf(index);
  const unit = bytes ? "MB/s" : "Mbps";
  const flagged = detail.notes.length > 0;
  const StatusIcon = flagged ? TriangleAlert : ShieldCheck;
  return (
    <MonitorDialog
      open
      width={680}
      onOpenChange={(open) => {
        if (!open) select();
      }}
      title={
        <span className="nt-title">
          <svg className="nt-bore" aria-hidden="true" viewBox="0 0 260 100" fill="none">
            {Array.from({ length: 24 }, (_, i) => (
              <ellipse
                key={i}
                cx={58 + i * 6.6}
                cy={64 - 16 * Math.sin(i / 6)}
                rx={14 + 0.07 * i * i}
                ry={23 + 0.122 * i * i}
                transform="rotate(18 130 50)"
                stroke={i < 13 ? "var(--success)" : "var(--chart-1)"}
                opacity={0.55 - i * 0.016}
              />
            ))}
          </svg>
          <span className="nt-symbol">
            <svg
              width="30"
              height="30"
              viewBox="0 0 32 32"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              aria-hidden="true"
            >
              {[0, 1, 2].map((n) => (
                <ellipse
                  key={n}
                  cx={10 + n * 6}
                  cy="16"
                  rx="6"
                  ry="10"
                  opacity={1 - n * 0.25}
                  transform="rotate(26 16 16)"
                />
              ))}
            </svg>
          </span>
          <span>
            <span className="nt-name" title={path.name}>
              {path.name}
            </span>
            <small>{source}</small>
          </span>
        </span>
      }
      footer={
        <div className="nt-footer">
          <MonitorButton
            size="sm"
            disabled={pos <= 0}
            onClick={() => select(visible[pos - 1])}
            icon={<ChevronLeft />}
          >
            Previous
          </MonitorButton>
          <span>
            Path {pos + 1} of {visible.length}
          </span>
          <MonitorButton
            size="sm"
            disabled={pos >= visible.length - 1}
            onClick={() => select(visible[pos + 1])}
          >
            Next <ChevronRight />
          </MonitorButton>
        </div>
      }
    >
      <div className="nt-body" data-tx={upload}>
        <div className="nt-controls">
          <div role="group" aria-label="Traffic direction">
            <button type="button" aria-pressed={!upload} onClick={() => setTx(false)}>
              <ArrowDownLeft size={16} />
              RX<span>Receive</span>
            </button>
            <button
              type="button"
              aria-pressed={upload}
              disabled={!view.canSend}
              onClick={() => setTx(true)}
            >
              <ArrowUpRight size={16} />
              TX<span>Transmit</span>
            </button>
          </div>
          <div role="group" aria-label="Speed unit">
            {["Mbps", "MB/s"].map((u, i) => (
              <button
                type="button"
                key={u}
                aria-pressed={u === unit}
                onClick={() => setBytes(i === 1)}
              >
                {u}
              </button>
            ))}
          </div>
        </div>
        <div className="nt-panel">
          <div
            className="nt-summary"
            data-wide={
              Math.max(rates.startMbps ?? 0, rates.sustainedMbps ?? 0, Math.abs(change ?? 0)) >=
              10000
            }
          >
            <div title="Mean of the first quarter">
              Start
              <strong>
                {rate(rates.startMbps, bytes)} <small>{unit}</small>
              </strong>
            </div>
            <ArrowRight size={20} aria-hidden="true" />
            <div title="Median of the second half">
              Sustained
              <strong>
                {bytes && rates.sustainedMBps === 0 && rates.sustainedMbps
                  ? "<0.01"
                  : display(bytes ? rates.sustainedMBps : rates.sustainedMbps)}{" "}
                <small>{unit}</small>
              </strong>
            </div>
            <div className="nt-change" data-down={change !== null && change < 0}>
              {change === null
                ? "Change"
                : change < 0
                  ? "Decrease"
                  : change > 0
                    ? "Increase"
                    : "Unchanged"}
              <strong>
                {change !== null &&
                  change !== 0 &&
                  (change > 0 ? <TrendingUp size={18} /> : <TrendingDown size={18} />)}
                {change === null ? "—" : `${display(Math.abs(change))}%`}
              </strong>
            </div>
          </div>
          <Trace key={`${index}-${upload}`} view={view} bytes={bytes} />
        </div>
        <dl className="nt-stats">
          <div>
            <dt data-onset={detail.dropSeconds !== null}>
              <Clock3 />
              Drop onset
            </dt>
            <dd>
              {detail.dropSeconds === null
                ? rates.sustainedMbps === null || !rates.startMbps
                  ? "Insufficient data"
                  : "No drop detected"
                : `${display(detail.dropSeconds)} s`}
            </dd>
          </div>
          <div>
            <dt>
              <Gauge />
              Added latency
            </dt>
            <dd>{detail.delay === null ? "Not measured" : `${display(detail.delay)} ms`}</dd>
          </div>
          <div>
            <dt>
              <StatusIcon />
              Evidence
            </dt>
            <dd data-flagged={flagged}>{detail.notes.join(" · ") || "No flags"}</dd>
          </div>
        </dl>
      </div>
    </MonitorDialog>
  );
}
