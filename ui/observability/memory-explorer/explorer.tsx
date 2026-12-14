import { useState } from "react";
import { Archive, Pin, PinOff, Trash2 } from "lucide-react";
import { MonitorButton, MonitorDialog } from "../monitoring-ui";
import { Context, date, pct, Read, useWorkspace, write, Confirm, useAction } from "./shared";
import type { Actions, MemoryEvent } from "./shared";
import { MemoryMap } from "./map";
import { Timeline } from "./timeline";
import { Overview, Entities, Arcs } from "./records";
import { Lessons, Adherence, Duplicates } from "./review";
import { Performance, Errors, Ranking, Preferences } from "./insights";

const views = {
  explorer: MemoryMap,
  timeline: Timeline,
  overview: Overview,
  entities: Entities,
  arcs: Arcs,
  lessons: Lessons,
  adherence: Adherence,
  dedup: Duplicates,
  perf: Performance,
  errors: Errors,
  ranking: Ranking,
  preferences: Preferences,
};

export function isExplorerView(tab: string): tab is keyof typeof views {
  return Object.hasOwn(views, tab);
}

export function MemoryExplorer({ tab, ...props }: Omit<Actions, "inspect"> & { tab: string }) {
  const [id, inspect] = useState<string>();
  const View = views[tab as keyof typeof views];
  return (
    <Context.Provider value={{ ...props, inspect }}>
      <div className="mx-view" key={tab}>
        <View />
      </div>
      {id && <EventDialog key={id} id={id} close={() => inspect(undefined)} />}
    </Context.Provider>
  );
}
type Detail = MemoryEvent & { edges_in: string[]; edges_out: { id: string; relation: string }[] };
function EventDialog({ id, close }: { id: string; close: () => void }) {
  const { inspect, openLibrary } = useWorkspace();
  const [action, set] = useState<"Archive" | "Delete">();
  const { run, busy, feedback } = useAction();
  return (
    <MonitorDialog
      open
      title="Memory event"
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
      closeDisabled={busy}
    >
      <Read<Detail> route={`event/${id}`}>
        {(e) => {
          const pinned = e.metadata.pinned,
            name = e.top_entities[0].name;
          return (
            <div className="me-stack mx-details">
              <div className="me-line">
                <strong>
                  {name} · {e.event_type}
                </strong>
                <small>{date(e.timestamp)}</small>
              </div>
              <p dir="auto">{e.content}</p>
              <small>
                {e.tier} · {pct(e.importance)} importance · {e.access_count} reads ·{" "}
                {e.metadata.source} {e.metadata.goal_status}
              </small>
              {e.edges_in.map((parent) => (
                <small key={parent}>Parent · {parent}</small>
              ))}
              {e.edges_out.map((child) => (
                <small key={child.id}>
                  {child.relation} · {child.id}
                </small>
              ))}
              {feedback}
              <div className="me-actions">
                <MonitorButton
                  disabled={busy}
                  icon={pinned ? <PinOff /> : <Pin />}
                  onClick={() =>
                    run(async () => {
                      const result = await write<{ ulid: string }>(
                        (pinned ? "unpin/" : "pin/") + id,
                        {},
                      );
                      inspect(result.ulid);
                    })
                  }
                >
                  {pinned ? "Unpin" : "Pin"}
                </MonitorButton>
                <MonitorButton disabled={busy} icon={<Archive />} onClick={() => set("Archive")}>
                  Archive
                </MonitorButton>
                <MonitorButton
                  disabled={busy}
                  variant="danger"
                  icon={<Trash2 />}
                  onClick={() => set("Delete")}
                >
                  Delete
                </MonitorButton>
                <MonitorButton
                  disabled={busy}
                  onClick={() => {
                    close();
                    openLibrary(name);
                  }}
                >
                  Open in library
                </MonitorButton>
              </div>
              {action && (
                <Confirm
                  title={`${action} memory`}
                  danger
                  onCancel={() => set(undefined)}
                  onConfirm={async () => {
                    await write(`delete/${id}`, { hard: action === "Delete" });
                    close();
                  }}
                >
                  {action === "Delete"
                    ? "Permanently remove this memory? This cannot be undone."
                    : "Remove this memory from recall? It can be restored in the library."}
                </Confirm>
              )}
            </div>
          );
        }}
      </Read>
    </MonitorDialog>
  );
}
