import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import type { Results } from "./catalog";

const models = ["hAP ax3", "RB5009", "CCR2004", "CRS328", "hEX", "L009", "Chateau", "cAP ax"];
export function ModelTray({ query, change }: { query: string; change: (models: string) => void }) {
  const names = Array.from(
    new Set(
      query
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  );
  return (
    <section className="ax-tray">
      <div className="ax-summary">
        <span className="ax-kicker">Comparison list · {names.length} / 6</span>
        <button type="button" onClick={() => change("")}>
          Clear models
        </button>
      </div>
      <div>
        {Array.from(new Set([...names, ...models])).map((name) => {
          const selected = names.includes(name);
          const Icon = selected ? Minus : Plus;
          return (
            <button
              type="button"
              key={name}
              aria-pressed={selected}
              disabled={!selected && names.length >= 6}
              onClick={() =>
                change((selected ? names.filter((n) => n !== name) : [...names, name]).join(", "))
              }
            >
              <Icon size={14} />
              {name}
            </button>
          );
        })}
      </div>
    </section>
  );
}

const metrics = [
  ["ram_mb", "RAM", "MB"],
  ["cpu_cores", "CPU", "cores"],
  ["max_power_w", "Power", "W"],
  ["msrp_usd", "MSRP", "USD"],
];
export function Bench({ data }: { data: Results }) {
  const [index, select] = useState(0);
  const testing = data.section !== "hardware";
  const [key, title, unit] = testing ? ["throughput_mbps", "Throughput", "Mbps"] : metrics[index];
  const max = Math.max(1, ...data.rows.map((r) => Number(r[key]) || 0));
  return (
    <section className="ax-bench">
      <header className="ax-summary">
        <h3 className="ax-kicker">{title} · this page</h3>
        {!testing && (
          <div>
            {metrics.map(([, label], i) => (
              <button
                type="button"
                key={label}
                aria-pressed={i === index}
                onClick={() => select(i)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </header>
      {data.rows.map((r, i) => (
        <div key={i}>
          <b>
            {r.model}
            {testing && <small>{[r.mode, r.configuration].filter(Boolean).join(" · ")}</small>}
          </b>
          <div className="at-gauge">
            <i style={{ width: `${(100 * Number(r[key] || 0)) / max}%` }} />
          </div>
          <span>{r[key] == null ? "—" : `${Number(r[key]).toLocaleString()} ${unit}`}</span>
        </div>
      ))}
    </section>
  );
}
