import { displayDatesInText } from "../../../lib/display-date";
import { createElement, memo, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  Box,
  Braces,
  ChevronRight,
  Clock3,
  FileText,
  Folder,
  Lightbulb,
  Network,
  Pin,
  Router,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  UserRound,
  Waypoints,
} from "lucide-react";
import {
  MonitorButton,
  MonitorNote,
  MonitorTabs,
  MonitorSwitch,
} from "../../../components/monitoring-ui";
import { journalIndex } from "./journal";
import type { Entity, MemoryEvent } from "./shared";
import { date, useData, useWorkspace } from "./shared";
import "./map-selection.css";

export const glyphs = new Map([
  ["device", Router],
  ["policy", ShieldCheck],
  ["operator_preference", SlidersHorizontal],
  ["router", Router],
  ["service", Server],
  ["project", Folder],
  ["file", FileText],
  ["concept", Lightbulb],
  ["person", UserRound],
  ["tech", Braces],
  ["theme", Box],
]);

export const RecentEvents = memo(
  ({
    events,
    full,
    expand,
  }: {
    events: MemoryEvent[];
    full: boolean;
    expand: (checked: boolean) => void;
  }) => {
    const { inspect } = useWorkspace();
    if (!events.length)
      return (
        <div className="mx-selection-empty">
          <Clock3 aria-hidden />
          No active events
        </div>
      );
    const { days } = journalIndex(events);
    return (
      <div className="mx-history" data-full={full}>
        <div className="mx-reading">
          <span>Newest first</span>
          <span>
            Full text{" "}
            <MonitorSwitch label="Show full event text" checked={full} onChange={expand} />
          </span>
        </div>
        {days.map((day) => (
          <section key={day.stamp}>
            <h4>
              {new Date(day.stamp).toLocaleDateString("en-GB", {
                weekday: "short",
                month: "short",
                day: "numeric",
                year: "numeric",
              })}
            </h4>
            {day.entries.map(({ event, type }) => {
              const when = new Date(event.timestamp * 1000);
              return (
                <MonitorButton
                  key={event.ulid}
                  variant="ghost"
                  className="mx-history-item"
                  style={{ "--event-color": type.color } as CSSProperties}
                  onClick={() => inspect(event.ulid)}
                  aria-haspopup="dialog"
                >
                  <span className="mx-history-meta">
                    <strong>{type.label}</strong>
                    {event.metadata.pinned && <Pin aria-label="Pinned" />}
                    <time dateTime={when.toISOString()}>
                      {when.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
                    </time>
                    <ChevronRight aria-hidden />
                  </span>
                  <span className="mx-excerpt" dir="auto">
                    {displayDatesInText(event.content)}
                  </span>
                </MonitorButton>
              );
            })}
          </section>
        ))}
      </div>
    );
  },
);

interface SelectionProps {
  entity: Entity;
  nodes: Entity[];
  adjacent?: Map<number, number>;
  colorOf: (entity: Entity) => string;
  onSelect: (entity: Entity) => void;
  signature?: string;
  children?: ReactNode;
}

/** Keep the inspector in sync with the map's colour mode and the journal's event legend. */
export function MapSelection({
  entity,
  nodes,
  adjacent,
  colorOf,
  onSelect,
  signature,
  children,
}: SelectionProps) {
  const [tab, change] = useState<"events" | "links">("events");
  const [full, expand] = useState(false);
  const { data, error } = useData<{ events: MemoryEvent[] }>(
    children ? null : `entity_events?entity_id=${entity.id}&limit=20`,
    0,
    signature,
  );
  const links = [...(adjacent ?? [])]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([id, weight]) => ({ other: nodes.find((n) => n.id === id)!, weight }));
  return (
    <div className="mx-selection" style={{ "--node-color": colorOf(entity) } as CSSProperties}>
      <div className="mx-profile">
        <div className="mx-orbits" aria-hidden="true">
          {createElement(glyphs.get(entity.kind.toLowerCase()) ?? Waypoints, {
            size: 22,
            strokeWidth: 1.7,
          })}
          {links.map(({ other }, i) => (
            <i
              key={other.id}
              style={{
                background: colorOf(other),
                transform: `rotate(${(360 * i) / links.length - 35}deg) translateX(30px)`,
              }}
            />
          ))}
        </div>
        <div className="min-w-0">
          <div className="mx-kind">{entity.kind}</div>
          <h3 dir="auto">{entity.name}</h3>
          <span>
            {entity.mentions.toLocaleString()}{" "}
            {children
              ? entity.mentions === 1
                ? "map link"
                : "map links"
              : entity.mentions === 1
                ? "mention"
                : "mentions"}
          </span>
        </div>
        {entity.last_seen > 0 && (
          <div className="mx-seen">
            <Clock3 size={13} aria-hidden />
            {children ? "Indexed" : "Last seen"}
            <time dateTime={new Date(entity.last_seen * 1000).toISOString()}>
              {date(entity.last_seen)}
            </time>
          </div>
        )}
      </div>
      {children ?? (
        <>
          <MonitorTabs
            label="Selected entity"
            value={tab}
            onChange={change}
            tabs={[
              { value: "events", label: "Recent events", count: data?.events.length },
              { value: "links", label: "Links", count: adjacent?.size ?? 0 },
            ]}
          />
          {tab === "events" ? (
            <>
              {error && (
                <MonitorNote tone="bad" role="alert">
                  {error}
                </MonitorNote>
              )}
              {!data && !error && (
                <div role="status" className="mx-selection-empty">
                  Loading events…
                </div>
              )}
              {data && <RecentEvents events={data.events} full={full} expand={expand} />}
            </>
          ) : links.length ? (
            <div className="mx-links">
              <p>
                Strongest connections · {links.length} of {adjacent?.size}
              </p>
              {links.map(({ other, weight }) => {
                return (
                  <MonitorButton
                    key={other.id}
                    variant="ghost"
                    onClick={() => onSelect(other)}
                    title={other.name}
                  >
                    <i style={{ background: colorOf(other) }} />
                    <span>
                      <strong dir="auto">{other.name}</strong>
                      <small>
                        {other.kind} · {weight} {weight === 1 ? "relation" : "relations"}
                      </small>
                      <span className="mx-link-track">
                        <i
                          style={{
                            background: colorOf(other),
                            width: `${(weight / links[0].weight) * 100}%`,
                          }}
                        />
                      </span>
                    </span>
                    <ChevronRight aria-hidden />
                  </MonitorButton>
                );
              })}
            </div>
          ) : (
            <div className="mx-selection-empty">
              <Network aria-hidden />
              No connections on this map
            </div>
          )}
        </>
      )}
    </div>
  );
}
