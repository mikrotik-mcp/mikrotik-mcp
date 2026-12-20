import { Links } from "./links";
import { Replay } from "./replay";
import { useId, useState } from "react";
import type { Report } from "../../../../src/network-lab/model";
import { PanelScrollArea } from "../../app/dashboard-scroll";
export type Chart = NonNullable<Report["chart"]>;
export const color = (i: number) =>
  `var(--${["success", "chart-1", "entity-3", "chart-3", "entity-7", "entity-1"][i % 6]})`;
export const display = (v: number | null | undefined) =>
  v == null ? "—" : v.toLocaleString("en", { maximumFractionDigits: 2 });
export function Plot({ chart: c }: { chart: Chart }) {
  const base = useId();
  const [cursor, seek] = useState(Math.max(c.labels.length - 1, 0));
  const [solo, isolate] = useState<number>();
  const high =
    c.series.reduce((a, s) => s.values.reduce<number>((m, v) => Math.max(m, v ?? 0), a), 0) || 1;
  const low = c.series.reduce(
    (a, s) => s.values.reduce<number>((m, v) => Math.min(m, v ?? 0), a),
    0,
  );
  const n = c.labels.length;
  const x = (i: number) => 58 + 870 * (n === 1 ? 0.5 : i / (n - 1));
  const y = (v: number) => 22 + (202 * (high - v)) / (high - low);
  if (!n) return null;
  if (c.kind === "graph") return <Links chart={c} />;
  if (c.kind === "matrix")
    return (
      <PanelScrollArea orientation="both" className="nl-bars">
        <table className="nl-matrix">
          <thead>
            <tr>
              <th>From ↘ To</th>
              {c.labels.map((l) => (
                <th key={l}>{l}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {c.series.map((s, i) => (
              <tr key={s.label}>
                <th>{s.label}</th>
                {s.values.map((v, j) => (
                  <td key={j} data-result={v} title={`${s.label} → ${c.labels[j]}`}>
                    {i === j ? "·" : v === 1 ? "Pass" : v === 0 ? "Fail" : "—"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </PanelScrollArea>
    );
  if (c.kind === "rings")
    return (
      <PanelScrollArea orientation="vertical" className="nl-bars">
        <div className="nl-rings">
          {c.labels.map((l, i) => {
            const score = c.series[0].values[i];
            return (
              <div key={i}>
                <svg viewBox="0 0 124 120" aria-hidden>
                  <circle
                    cx="62"
                    cy="60"
                    r="55"
                    pathLength="100"
                    fill="none"
                    stroke="var(--line-2)"
                    strokeWidth="4"
                    strokeDasharray=".4 1.6"
                  />
                  <circle cx="62" cy="60" r="46" fill="none" stroke="var(--line)" strokeWidth="7" />
                  <circle
                    cx="62"
                    cy="60"
                    r="46"
                    fill="none"
                    stroke={
                      score === null
                        ? "transparent"
                        : score >= 90
                          ? color(0)
                          : score >= 70
                            ? color(3)
                            : "var(--destructive)"
                    }
                    strokeWidth="7"
                    strokeLinecap="round"
                    pathLength="100"
                    strokeDasharray={`${score ?? 0} 100`}
                    transform="rotate(-90 62 60)"
                  />
                  <text
                    x="62"
                    y="65"
                    textAnchor="middle"
                    fill="var(--foreground)"
                    fontSize="21"
                    fontWeight="600"
                  >
                    {display(score)}
                  </text>
                </svg>
                {l}
              </div>
            );
          })}
        </div>
      </PanelScrollArea>
    );
  if (c.kind === "replay") return <Replay chart={c} />;
  if (c.kind !== "lines")
    return (
      <PanelScrollArea className="nl-bars" orientation="vertical">
        {c.labels.map((label, i) => (
          <div className="nl-bar" key={i}>
            <span title={label}>{label}</span>
            <div>
              {c.series.map((s, k) => (
                <div key={k} title={`${s.label} · ${display(s.values[i])} ${c.unit}`}>
                  <i
                    style={{
                      width: `${(Math.abs(s.values[i] ?? 0) / Math.max(high, -low)) * 100}%`,
                      background: color(c.series.length === 1 ? i : k),
                    }}
                  />
                </div>
              ))}
            </div>
            <strong>
              {c.series.map((s) => display(s.values[i])).join(" / ")} {c.unit}
            </strong>
          </div>
        ))}
      </PanelScrollArea>
    );
  return (
    <div className="nl-scope">
      <div className="nl-legend">
        {c.series.map((s, i) => (
          <button
            type="button"
            key={i}
            aria-pressed={solo === i}
            onClick={() => isolate(solo === i ? undefined : i)}
          >
            <i style={{ background: color(i) }} />
            {s.label}
            <b>{display(s.values[cursor])}</b> {c.unit}
          </button>
        ))}
      </div>
      <PanelScrollArea orientation="horizontal">
        <div className="nl-wave">
          <svg
            viewBox="0 0 960 268"
            width="100%"
            role="slider"
            aria-label="Inspect sample"
            tabIndex={0}
            aria-valuemin={1}
            aria-valuemax={n}
            aria-valuenow={cursor + 1}
            aria-valuetext={`${c.labels[cursor]} ${c.series
              .map((s) => `${s.label} ${display(s.values[cursor])}`)
              .join(", ")}`}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                e.preventDefault();
                seek(Math.max(0, Math.min(n - 1, cursor + (e.key === "ArrowLeft" ? -1 : 1))));
              }
            }}
            onPointerMove={(e) => {
              const b = e.currentTarget.getBoundingClientRect();
              seek(
                Math.min(
                  n - 1,
                  Math.max(
                    0,
                    Math.round(((((e.clientX - b.left) * 960) / b.width - 58) * (n - 1)) / 870),
                  ),
                ),
              );
            }}
          >
            {Array.from({ length: 5 }, (_, i) => (
              <g key={i}>
                <line
                  x1="58"
                  x2="928"
                  y1={22 + i * 50.5}
                  y2={22 + i * 50.5}
                  stroke="var(--line-2)"
                  strokeDasharray="3 5"
                />
                <text x="49" y={26 + i * 50.5} textAnchor="end">
                  {display(low + ((high - low) * (4 - i)) / 4)}
                </text>
              </g>
            ))}
            {c.labels.map((t, i) =>
              i % Math.max(1, Math.ceil(n / 9)) === 0 ? (
                <text key={i} x={x(i)} y="251" textAnchor="middle">
                  {t.slice(0, 10)}
                </text>
              ) : null,
            )}
            {c.series.map((s, i) => {
              const path = s.values
                .map((v, j) =>
                  v === null ? "" : `${(s.values[j - 1] == null ? "M" : "L") + x(j)} ${y(v)}`,
                )
                .join(" ");
              const paint = color(i);
              return (
                <g key={i} opacity={solo == null || i === solo ? 1 : 0.1}>
                  <defs>
                    <linearGradient id={base + i} x2="0" y2="1">
                      <stop stopColor={paint} stopOpacity=".25" />
                      <stop offset="1" stopColor={paint} stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  {s.values.every((v) => v !== null) && (
                    <path d={`${path} L${x(n - 1)} 224 L58 224 Z`} fill={`url(#${base}${i})`} />
                  )}
                  <path
                    d={path}
                    fill="none"
                    stroke={paint}
                    strokeWidth="2.6"
                    strokeLinejoin="round"
                  />
                  {s.values.map((v, j) =>
                    v !== null &&
                    (j === cursor || (s.values[j - 1] == null && s.values[j + 1] == null)) ? (
                      <circle
                        key={j}
                        cx={x(j)}
                        cy={y(v)}
                        r="5"
                        fill={paint}
                        stroke="var(--surface-2)"
                        strokeWidth="2"
                      />
                    ) : null,
                  )}
                </g>
              );
            })}
            <path
              d={`M${x(cursor)} 15v212`}
              stroke="var(--foreground)"
              opacity=".55"
              strokeDasharray="4 4"
            />
          </svg>
        </div>
      </PanelScrollArea>
      <div className="nl-readout">
        {c.labels[cursor]} · {cursor + 1} / {n}
      </div>
    </div>
  );
}
