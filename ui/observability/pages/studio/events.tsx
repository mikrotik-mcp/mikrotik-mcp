import { useState } from "react";
import { DevicePanel } from "./intent";
import { Slider } from "../../kit";
import { correlate } from "../../../../src/automation/logs";
import type { FlightRecord } from "../../../../src/flight-recorder/model";
function Score({ record }: { record: FlightRecord }) {
  const [window, set] = useState(120);
  const { recurring, groups } = correlate(record.events, window);
  return (
    <>
      <h2>Incident score</h2>
      <p>Group observed events by arrival time. Proximity alone cannot establish cause.</p>
      <Slider
        value={window}
        min={10}
        max={900}
        step={10}
        label="Correlation window"
        format={(n) => `${n}s`}
        onChange={(v) => set(Number(v))}
      />
      <div className="studio-actions">
        {recurring.slice(0, 8).map(([title, n]) => (
          <span className="rounded-full border px-3 py-1" key={title}>
            {title} × {n}
          </span>
        ))}
      </div>
      {!groups.length && (
        <p>No events retained. Enable the Flight Recorder to collect router log metadata.</p>
      )}
      {groups.reverse().map((g) => (
        <details key={g.start} className="my-3 rounded-xl border p-4">
          <summary className="cursor-pointer">
            {new Date(g.start).toLocaleString()} · {g.events.length} events ·{" "}
            {(g.end - g.start) / 1000}s
          </summary>
          <div className="studio-strip">
            {g.events.map((e) => (
              <i
                key={e.id}
                title={e.title}
                data-state={e.failed ? "violation" : e.source === "router-log" ? "pass" : "other"}
              />
            ))}
          </div>
          {g.events.map((e) => (
            <div key={e.id} className="studio-path">
              <time>{new Date(e.at).toLocaleTimeString()}</time>
              <code>{e.title}</code>
              <strong>{e.source}</strong>
            </div>
          ))}
        </details>
      ))}
    </>
  );
}
export function Events() {
  return <DevicePanel>{(r) => <Score record={r} />}</DevicePanel>;
}
