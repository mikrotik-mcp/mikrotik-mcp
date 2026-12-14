import { useId, useState } from "react";
import type { Chart } from "./plot";
import { MonitorSelect } from "../monitoring-ui";
import { PanelScrollArea } from "../dashboard-scroll";
export function Links({ chart: c }: { chart: Chart }) {
  const [selected, set] = useState(0);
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
              <linearGradient id={id}>
                <stop stopColor="var(--success)" />
                <stop offset="1" stopColor="var(--entity-3)" />
              </linearGradient>
            </defs>
            {[incoming, outgoing].map((list, k) =>
              list.map((i, j) => {
                const y = (h * (j + 0.5)) / list.length;
                const d = k
                  ? `M540 ${h / 2} C610 ${h / 2} 610 ${y} 680 ${y}`
                  : `M220 ${y} C300 ${y} 300 ${h / 2} 360 ${h / 2}`;
                return (
                  <g key={i}>
                    <path d={d} stroke={`url(#${id})`} fill="none" strokeWidth="2" />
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
