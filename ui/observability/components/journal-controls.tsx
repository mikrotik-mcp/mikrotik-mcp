import { useRef } from "react";
import type { CSSProperties } from "react";
import { MonitorButton } from "./monitoring-ui";
import { PanelScrollArea } from "../app/dashboard-scroll";
import type { Day, Legend } from "../pages/memory/memory-explorer/journal";
import "../pages/memory/memory-explorer/timeline.css";

export const heading = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
});
const compactDate = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit" });
export const tone = (color: string) => ({ "--ink": color }) as CSSProperties;

const hour = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

export function useJournalNavigation() {
  const viewport = useRef<HTMLDivElement>(null);
  const dates = useRef(new Map<number, HTMLHeadingElement>());
  function jump(stamp: number) {
    const root = viewport.current,
      target = dates.current.get(stamp);
    if (!target) return;
    if (root)
      root.scrollTop += target.getBoundingClientRect().top - root.getBoundingClientRect().top;
    else target.scrollIntoView({ block: "start", inline: "nearest" });
    target.focus({ preventScroll: true });
  }
  return {
    viewport,
    jump,
    anchor: (stamp: number) => (el: HTMLHeadingElement | null) => {
      if (el) dates.current.set(stamp, el);
      else dates.current.delete(stamp);
    },
  };
}

export function Filters({
  name,
  items,
  total,
  value,
  choose,
}: {
  name: string;
  items: Legend[];
  total: number;
  value: string | null;
  choose: (key: string | null) => void;
}) {
  return (
    <div className="jt-filter" role="group" aria-label={name}>
      <span className="jt-caption">{name}</span>
      <div className="jt-chips">
        <MonitorButton
          variant="ghost"
          className="jt-chip"
          aria-pressed={value === null}
          onClick={() => choose(null)}
        >
          All <small>{total}</small>
        </MonitorButton>
        {items.map((item) => (
          <MonitorButton
            key={item.key}
            variant="ghost"
            className="jt-chip"
            style={tone(item.color)}
            aria-pressed={value === item.key}
            onClick={() => choose(item.key === value ? null : item.key)}
          >
            <i />
            {item.label}
            <small>{item.count}</small>
          </MonitorButton>
        ))}
      </div>
    </div>
  );
}

export function Density({
  days,
  lanes,
  jump,
  interval,
}: {
  days: Omit<Day, "entries">[];
  interval?: "day" | "hour" | "5 min";
  lanes: Legend[];
  jump: (stamp: number) => void;
}) {
  const timed = interval && interval !== "day";
  const unit = interval ? "call" : "event";
  return (
    <aside className="jt-density">
      <div className="jt-caption">Density</div>
      <PanelScrollArea
        className="jt-density-scroll"
        viewportProps={{
          "aria-label": interval ? `Call density by ${interval}` : "Daily event density",
        }}
      >
        <div className="jt-days">
          {days.map((day) => {
            const label = `${heading.format(day.stamp)}${timed ? ` ${hour.format(day.stamp)}` : ""} · ${day.count} ${unit}${day.count === 1 ? "" : "s"}`;
            return (
              <MonitorButton
                key={day.stamp}
                variant="ghost"
                className="jt-date"
                aria-label={label}
                title={label}
                onClick={() => jump(day.stamp)}
              >
                <span>
                  {timed
                    ? hour.format(day.stamp)
                    : compactDate.format(day.stamp).replace(/\.$/, "")}
                </span>
                <b>{day.count}</b>
                <span className="jt-distribution" aria-hidden="true">
                  {lanes.map((lane) => {
                    const count = day.distribution.get(lane);
                    return count ? (
                      <i key={lane.key} style={{ flex: count, background: lane.color }} />
                    ) : null;
                  })}
                </span>
              </MonitorButton>
            );
          })}
        </div>
      </PanelScrollArea>
    </aside>
  );
}
