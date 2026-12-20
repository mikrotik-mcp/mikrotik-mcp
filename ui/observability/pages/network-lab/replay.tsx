import { useState, useEffect } from "react";
import { MonitorButton, MonitorSelect } from "../../components/monitoring-ui";
import { Slider } from "../../kit";
import { PanelScrollArea } from "../../app/dashboard-scroll";
import type { Chart } from "./plot";
export function Replay({ chart: c }: { chart: Chart }) {
  const [pos, seek] = useState(0),
    [speed, rate] = useState("60"),
    [playing, play] = useState(false);
  const last = c.labels.length - 1;
  useEffect(() => {
    if (!playing || pos >= last) return;
    const ms = Date.parse(c.labels[pos + 1]) - Date.parse(c.labels[pos]);
    const timer = setTimeout(
      () => {
        seek(pos + 1);
        if (pos + 1 === last) play(false);
      },
      Math.max(30, Math.min(2147483647, ms / Number(speed))),
    );
    return () => clearTimeout(timer);
  }, [pos, playing, speed, c, last]);
  const h = Math.max(180, c.series.length * 44 + 30);
  const peak = Math.max(1, ...c.series.map((s) => Math.max(0, ...s.values.map((v) => v ?? 0))));
  return (
    <div className="nl-play">
      <PanelScrollArea orientation="both" className="nl-bars">
        <svg
          viewBox={`0 0 760 ${h}`}
          width="100%"
          style={{ minWidth: 520 }}
          role="img"
          aria-label="Recorded interfaces"
        >
          {c.series.map((s, i) => {
            const y = ((i + 0.5) * h) / c.series.length,
              v = s.values[pos],
              up = s.states?.[pos],
              stroke =
                up == null
                  ? "var(--muted-foreground)"
                  : up
                    ? "var(--success)"
                    : "var(--destructive)";
            return (
              <g key={i}>
                <path
                  d={`M90 ${h / 2} C280 ${h / 2} 280 ${y} 476 ${y}`}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={2 + (10 * (v ?? 0)) / peak}
                  opacity=".7"
                  strokeDasharray={up ? undefined : "5 6"}
                />
                <circle cx={476} cy={y} r={6} fill={stroke} />
                <text x="498" y={y + 4} fill="var(--foreground)">
                  {s.label.slice(0, 21)}
                </text>
                <text x="755" y={y + 4} textAnchor="end" fill={stroke}>
                  {up == null ? "Unknown" : !up ? "Down" : v === null ? "Up" : `${v} Mbps`}
                </text>
              </g>
            );
          })}
          <circle cx="90" cy={h / 2} r="39" stroke="var(--brand)" fill="var(--surface-2)" />
          <text x="90" y={h / 2 + 5} fill="var(--foreground)" textAnchor="middle">
            Router
          </text>
        </svg>
      </PanelScrollArea>
      <div className="nl-caption">
        <MonitorButton
          disabled={!last}
          onClick={() => {
            if (pos === last) seek(0);
            play(!playing);
          }}
        >
          {playing ? "Pause" : "Play"}
        </MonitorButton>
        <code>{c.labels[pos]}</code>
        <MonitorSelect
          label="Playback speed"
          value={speed}
          onChange={rate}
          options={["1", "10", "60", "300"].map((value) => ({ value, label: `${value}×` }))}
        />
      </div>
      <div style={{ padding: "0 24px 20px" }}>
        <Slider
          label="Frame"
          min={0}
          max={Math.max(1, last)}
          disabled={!last}
          value={pos}
          format={(n) => String(n + 1)}
          onChange={(v) => {
            play(false);
            seek(Number(v));
          }}
        />
        <p>{c.annotations?.[pos] || "No event recorded in this interval"}</p>
      </div>
    </div>
  );
}
