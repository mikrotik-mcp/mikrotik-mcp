import { displayDateTime } from "../../lib/display-date";
import { useState } from "react";
import { DevicePanel } from "./intent";
import { Slider } from "../../kit";
import { correlate } from "../../../../src/automation/logs";
import { Activity, Radio, CircleAlert } from "lucide-react";
import type { FlightRecord } from "../../../../src/flight-recorder/model";

function Score({ record }: { record: FlightRecord }) {
  const [window, set] = useState(120);
  const [selected, select] = useState<number>();
  const [filter, choose] = useState("");
  const { recurring, groups } = correlate(record.events, window);
  const current = recurring.some(([title]) => title === filter) ? filter : "";
  const matches = groups.filter(
    (g) => !current || g.events.some((e) => e.title.split(" · ")[0] === current),
  );
  const peak = Math.max(0, ...matches.map((g) => g.events.length));
  const active = matches.find((g) => g.start === selected) ?? matches.at(-1);
  const clock = (ts: number) => new Date(ts).toLocaleTimeString();
  return (
    <div className="studio-stack">
      <div className="studio-title">
        <div>
          <h2>Incident score</h2>
          <p>Group arrivals by time. Events in the same window may have different causes.</p>
        </div>
      </div>
      <div className="studio-card studio-stack">
        <div className="studio-line">
          <b>
            <Activity size={18} />
            {record.events.length} events · {groups.length} windows
          </b>
          <span>Peak · {peak} per visible window</span>
        </div>
        {active ? (
          <div className="incident-plot">
            <div
              className="incident-bars"
              role="group"
              aria-label="Event counts per window, oldest first"
            >
              {matches.map((g) => (
                <button
                  key={g.start}
                  type="button"
                  aria-pressed={g === active}
                  onClick={() => select(g.start)}
                  data-alert={g.events.some((e) => e.failed)}
                  title={`${clock(g.start)} · ${g.events.length} events`}
                  aria-label={`Inspect ${displayDateTime(new Date(g.start))}, ${g.events.length} events`}
                >
                  <i style={{ height: `${Math.max(4, (g.events.length * 100) / peak)}%` }} />
                </button>
              ))}
            </div>
            <div className="studio-line">
              <code>{clock(matches[0].start)}</code>
              <span>Amber marks a failure</span>
              <code>{clock(matches.at(-1)!.end)}</code>
            </div>
          </div>
        ) : (
          <div className="studio-wire">
            <Radio size={20} />
            No events retained. <a href="#/flight-recorder">Open Flight Recorder →</a>
          </div>
        )}
        <Slider
          value={window}
          min={10}
          max={900}
          step={10}
          label="Correlation window"
          format={(n) => `${n}s`}
          onChange={(v) => {
            select(undefined);
            set(Number(v));
          }}
        />
        {recurring.length > 0 && (
          <div className="studio-actions">
            <button aria-pressed={!current} onClick={() => choose("")}>
              All windows
            </button>
            {recurring.slice(0, 8).map(([title, n]) => (
              <button
                key={title}
                aria-pressed={current === title}
                onClick={() => choose(current === title ? "" : title)}
              >
                {title} × {n}
              </button>
            ))}
          </div>
        )}
      </div>
      {active && (
        <div className="studio-card studio-stack">
          <div className="studio-line">
            <h3>{displayDateTime(new Date(active.start))}</h3>
            <span>
              {active.events.length} events over {(active.end - active.start) / 1000}s
            </span>
          </div>
          <ol className="incident-list">
            {active.events.map((e) => (
              <li key={e.id} data-alert={!!e.failed}>
                <time>{clock(e.at)}</time>
                {e.failed ? <CircleAlert /> : <Radio />}
                <b>{e.title}</b>
                <small>{e.source}</small>
              </li>
            ))}
          </ol>
          {matches.length > 1 && (
            <div className="studio-actions">
              <button
                disabled={active === matches[0]}
                onClick={() => select(matches[matches.indexOf(active) - 1].start)}
              >
                ← Earlier
              </button>
              <button
                disabled={active === matches.at(-1)}
                onClick={() => select(matches[matches.indexOf(active) + 1].start)}
              >
                Later →
              </button>
              <span className="studio-caption">
                {matches.indexOf(active) + 1} / {matches.length}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
export function Events() {
  return <DevicePanel>{(r) => <Score record={r} />}</DevicePanel>;
}
