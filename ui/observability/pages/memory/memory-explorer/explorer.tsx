import { displayDatesInText } from "../../../lib/display-date";
import { useState } from "react";
import { Archive, BookOpen, Clock3, Layers, Pin, PinOff, Trash2 } from "lucide-react";
import {
  MonitorButton,
  MonitorDialog,
  MonitorNote,
  StatusBadge,
} from "../../../components/monitoring-ui";
import { Context, date, pct, useData, useWorkspace, write, Confirm, useAction } from "./shared";
import type { Actions, MemoryEvent } from "./shared";
import { MemoryMap } from "./map";
import { Timeline } from "./timeline";
import { Arcs } from "./arcs";
import { Entities } from "./records";
import { Overview } from "./overview";
import { Adherence } from "./review";
import { Duplicates } from "./duplicates";
import { Lessons } from "./lessons";
import { Performance } from "./performance";
import { Errors } from "./insights";
import { Recall } from "./recall";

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
  ranking: Recall,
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
function EventDetails({ event }: { event: Detail }) {
  const metrics = [
    ["Tier", event.tier],
    ["Importance", pct(event.importance)],
    ["Reads", event.access_count],
    ["Source", event.metadata.source],
  ] as const;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <strong dir="auto" className="min-w-0 text-[15px] font-semibold">
          {event.top_entities[0]?.name}
        </strong>
        <StatusBadge tone="brand" dot={false}>
          {event.event_type}
        </StatusBadge>
        {event.metadata.goal_status && (
          <StatusBadge dot={false}>{event.metadata.goal_status}</StatusBadge>
        )}
        <time
          className="ml-auto inline-flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums"
          dateTime={new Date(event.timestamp * 1000).toISOString()}
        >
          <Clock3 size={13} aria-hidden />
          {date(event.timestamp)}
        </time>
      </div>
      <p dir="auto" className="whitespace-pre-wrap text-sm leading-6">
        {displayDatesInText(event.content)}
      </p>
      <dl className="grid grid-cols-2 gap-3 rounded-xl border bg-card px-4 py-3 sm:grid-cols-4">
        {metrics.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="font-mono text-[10px] tracking-wider uppercase text-muted-foreground">
              {label}
            </dt>
            <dd dir="auto" className="mt-1 text-[13px] font-medium tabular-nums">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {(event.edges_in.length > 0 || event.edges_out.length > 0) && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {[
            ...event.edges_in.map((parent) => ({ id: parent, relation: "Parent" })),
            ...event.edges_out,
          ].map(({ id, relation }) => (
            <div key={`${relation}:${id}`} className="contents">
              <dt>{relation}</dt>
              <dd className="font-mono text-foreground">{id}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}

function EventDialog({ id, close }: { id: string; close: () => void }) {
  const { inspect, openLibrary } = useWorkspace();
  const [action, set] = useState<"Archive" | "Delete">();
  const { run, busy, feedback } = useAction();
  const { data: event, error } = useData<Detail>(`event/${id}`);
  const pinned = event?.metadata.pinned;
  const name = event?.top_entities[0]?.name;
  return (
    <MonitorDialog
      open
      width={640}
      title={
        <span className="flex items-center gap-2.5">
          <Layers aria-hidden size={18} className="text-success" />
          Memory event
        </span>
      }
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
      closeDisabled={busy}
      footer={
        event && !error ? (
          <div className="mx-event-actions">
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
              disabled={busy || !name}
              variant="primary"
              icon={<BookOpen />}
              onClick={() => {
                if (name) {
                  close();
                  openLibrary(name);
                }
              }}
            >
              Open in library
            </MonitorButton>
          </div>
        ) : undefined
      }
    >
      <div className="monitor-dialog-body flex min-w-0 flex-col gap-4 [overflow-wrap:anywhere]">
        {error ? (
          <MonitorNote tone="bad" role="alert">
            {error}
          </MonitorNote>
        ) : event ? (
          <EventDetails event={event} />
        ) : (
          <div role="status" className="mx-loading">
            Loading memory…
          </div>
        )}
        {feedback}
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
    </MonitorDialog>
  );
}
