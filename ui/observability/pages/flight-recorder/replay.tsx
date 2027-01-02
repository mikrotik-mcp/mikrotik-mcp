import { displayDateTime } from "../../lib/display-date";
import { Slider, TextInput } from "../../kit";
import { useState } from "react";
import { history } from "../../../../src/flight-recorder/history";
import type { FlightSample } from "../../../../src/flight-recorder/model";
import { PanelScrollArea } from "../../app/dashboard-scroll";
import { MonitorPanel } from "../../components/monitoring-ui";

export function Replay({ samples }: { samples: FlightSample[] }) {
  const [query, filter] = useState("");
  const [cursor, seek] = useState<number>();
  const frames = history(
    samples,
    samples[0]?.finishedAt ?? 0,
    Number.MAX_SAFE_INTEGER,
    query.trim(),
  ).timeline;
  const index =
    cursor === undefined
      ? frames.length - 1
      : Math.max(
          0,
          frames.findLastIndex((f) => f.at <= cursor),
        );
  const frame = frames[index];
  if (!frame) return null;
  const now = history(samples, frame.at, frame.at, query.trim()).timeline[0]?.observed ?? [];
  return (
    <MonitorPanel
      title="Network rewind"
      description="Select a sample to inspect links and recorded inventory. Amber marks incomplete reads."
    >
      <div className="rewind">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <time>{displayDateTime(new Date(frame.at))}</time>
          <button type="button" onClick={() => seek(undefined)}>
            Latest ↗
          </button>
        </div>
        <div className="rewind-track" aria-hidden>
          {frames.map((f, i) => (
            <i
              key={f.at}
              style={{
                height: `${Math.min(100, 10 + 8 * (f.observed.length + f.noLongerObserved.length))}%`,
                background: f.gaps.length ? "var(--warning)" : "currentColor",
                opacity: i === index ? 1 : 0.4,
              }}
            />
          ))}
        </div>
        {frames.length > 1 && (
          <Slider
            min={0}
            max={frames.length - 1}
            value={index}
            label="Inspect sample"
            onChange={(n) => seek(frames[Number(n)]?.at)}
          />
        )}
        <div>{frame.gaps.join(" · ")}</div>
        <TextInput
          label="Search observations"
          placeholder="Find an IP, MAC, route or link"
          value={query}
          onChange={filter}
        />
        <PanelScrollArea className="max-h-60" orientation="vertical">
          {!now.length &&
            !frame.noLongerObserved.length &&
            "No matching observations at this time."}
          {[...frame.noLongerObserved, ...now].map((line, i) => (
            <div className="border-b py-1 break-all" key={i}>
              <b>
                {i < frame.noLongerObserved.length
                  ? "− unseen"
                  : index && frame.observed.includes(line)
                    ? "+ seen"
                    : "•"}
              </b>{" "}
              {(JSON.parse(line) as unknown[]).map(String).join(" · ")}
            </div>
          ))}
        </PanelScrollArea>
      </div>
    </MonitorPanel>
  );
}
