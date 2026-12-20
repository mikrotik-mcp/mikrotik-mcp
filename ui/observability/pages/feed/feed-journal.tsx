import { Fragment, useMemo, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { Density, Filters, heading, useJournalNavigation } from "../../components/journal-controls";
import { callJournal } from "./feed-analysis";
import type { CallTrack } from "./feed-analysis";
import { MonitorSelect, Segmented } from "../../components/monitoring-ui";
import type { ToolEvent } from "../../types";

const tracks: { value: CallTrack; label: string }[] = [
  { value: "device", label: "Device" },
  { value: "result", label: "Result" },
  { value: "tool", label: "Tool" },
  { value: "risk", label: "Risk" },
];
const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

export function CallJournal({
  rows,
  devices,
  selectAll,
  children,
}: {
  rows: ToolEvent[];
  devices: string[];
  selectAll: ReactNode;
  children: (event: ToolEvent, style: CSSProperties, dimmed: boolean) => ReactNode;
}) {
  const [track, setTrack] = useState<CallTrack>("device");
  const [highlight, setHighlight] = useState<string | null>(null);
  const { anchor, jump } = useJournalNavigation();
  const { groups, interval, lanes, more } = useMemo(
    () => callJournal(rows, devices, track, highlight),
    [rows, devices, track, highlight],
  );
  const active = lanes.find((l) => l.key === highlight);
  return (
    <section className="jt call-journal" aria-label="Call journal" data-track={track}>
      <div className="jt-layout">
        <div className="jt-toolbar">
          <div className="jt-modes">
            <div className="jt-filter">
              <span className="jt-caption">Tracks</span>
              <Segmented<CallTrack>
                label="Call tracks"
                className="jt-toggle"
                options={tracks}
                value={track}
                onChange={(value) => {
                  setTrack(value);
                  setHighlight(null);
                }}
              />
            </div>
            {more.length > 0 && (
              <MonitorSelect
                label="Highlight another tool"
                value=""
                options={[
                  {
                    value: "",
                    label: `+${more.length} more ${more.length === 1 ? "tool" : "tools"}`,
                    disabled: true,
                  },
                  ...more,
                ]}
                onChange={setHighlight}
              />
            )}
            <label className="cj-select">
              {selectAll}Select all {rows.length}
            </label>
          </div>
          <Filters
            name="Highlight"
            items={lanes}
            total={rows.length}
            value={active?.key ?? null}
            choose={setHighlight}
          />
        </div>
        <Density days={groups} lanes={lanes} interval={interval} jump={jump} />
        <div className="jt-viewport" role="region" aria-label="Tool call timeline">
          <div className="jt-flow" style={{ "--lanes": lanes.length } as CSSProperties}>
            <div className="jt-tracks" aria-hidden="true">
              {lanes.map((lane) => (
                <i
                  key={lane.key}
                  style={{
                    background: lane.color,
                    opacity: active && lane !== active ? 0.08 : 0.35,
                  }}
                />
              ))}
            </div>
            {groups.map((group) => (
              <Fragment key={group.stamp}>
                <h3 ref={anchor(group.stamp)} tabIndex={-1}>
                  {heading.format(group.stamp)}
                  {interval !== "day" && <time>{time.format(group.stamp)}</time>}
                  <span>
                    {group.count} {group.count === 1 ? "call" : "calls"}
                  </span>
                </h3>
                {group.entries.map(({ event, lane }) =>
                  children(
                    event,
                    {
                      "--ink": lane.color,
                      "--position": (lanes.indexOf(lane) + 0.5) / lanes.length,
                    } as CSSProperties,
                    !!active && lane !== active,
                  ),
                )}
              </Fragment>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
