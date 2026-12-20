import { useId, useState } from "react";
import type { Chart } from "./plot";
import { MonitorSelect } from "../../components/monitoring-ui";
import { PanelScrollArea } from "../../app/dashboard-scroll";
export function Links({ chart: c }: { chart: Chart }) {
  const [selected, set] = useState(() => {
    // Start at a junction so users can follow references in either direction.
    const scores = c.series.map((s, i) => {
      const ancestors = c.series.filter((row) => row.values[i]).length;
      const children = s.values.filter(Boolean).length;
      return Math.min(ancestors, children) * 1000 + ancestors + children;
    });
    return scores.indexOf(Math.max(...scores));
  });
  const id = useId();
  const incoming = c.series.flatMap((s, i) => (s.values[selected] ? [i] : []));
  const outgoing = c.series[selected].values.flatMap((v, i) => (v ? [i] : []));
  const h = Math.max(270, 78 * Math.max(incoming.length, outgoing.length) + 28);
  return (
    <>
      <div className="nl-caption">
        <span>Depends on this · {incoming.length}</span>
        <MonitorSelect
          label="Inspect node"
          value={String(selected)}
          onChange={(s) => set(Number(s))}
          options={c.labels.map((label, i) => ({ label, value: String(i) }))}
        />
        <span>Required objects · {outgoing.length}</span>
      </div>
      <PanelScrollArea className="nl-bars" orientation="both">
        <div className="nl-links" style={{ height: h }}>
          <svg
            width="100%"
            height={h}
            viewBox={`0 0 900 ${h}`}
            preserveAspectRatio="none"
            aria-hidden
          >
            <defs>
              <marker
                id={`${id}-arrow`}
                markerWidth="6"
                markerHeight="6"
                refX="5"
                refY="3"
                orient="auto"
              >
                <path d="M0 0 L6 3 L0 6Z" fill="var(--entity-3)" />
              </marker>
              <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={225} x2={675}>
                <stop stopColor="var(--success)" />
                <stop offset="1" stopColor="var(--entity-3)" />
              </linearGradient>
            </defs>
            {[incoming, outgoing].map((list, k) =>
              list.map((i, j) => {
                const y = (h * (j + 0.5)) / list.length;
                const d = k
                  ? `M549 ${h / 2} C610 ${h / 2} 610 ${y} 670 ${y}`
                  : `M225 ${y} C300 ${y} 300 ${h / 2} 346 ${h / 2}`;
                return (
                  <g key={i}>
                    <path
                      d={d}
                      markerEnd={`url(#${id}-arrow)`}
                      stroke={`url(#${id})`}
                      fill="none"
                      strokeWidth="2"
                    />
                    <path
                      d={d}
                      className="nl-trace"
                      stroke="var(--foreground)"
                      fill="none"
                      strokeDasharray="5 55"
                      strokeWidth="2"
                    />
                  </g>
                );
              }),
            )}
          </svg>
          {[incoming, [selected], outgoing].map((list, k) =>
            list.map((i, j) => (
              <button
                type="button"
                className={`nl-node nl-node-${k}`}
                key={i}
                style={{ top: `${((j + 0.5) * 100) / list.length}%` }}
                title={c.labels[i]}
                onClick={() => set(i)}
              >
                <small>{c.series[i].label}</small>
                <strong>{c.labels[i]}</strong>
              </button>
            )),
          )}
        </div>
      </PanelScrollArea>
    </>
  );
}
