import { tipProps } from "../kit";
import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { api } from "../api";
import { saveMemory } from "../memory-editors";
import {
  MonitorButton,
  MonitorDialog,
  MonitorNote,
  MonitorPanel,
  Segmented,
} from "../monitoring-ui";
import { PanelScrollArea } from "../dashboard-scroll";

export interface Entity {
  id: number;
  name: string;
  kind: string;
  mentions: number;
  last_seen: number;
}
export interface MemoryEvent {
  ulid: string;
  timestamp: number;
  content: string;
  event_type: string;
  importance: number;
  access_count: number;
  tier: string;
  top_entities: { name: string; kind: string }[];
  metadata: { source: string; pinned: boolean; goal_status: string | null };
}
export interface Stats {
  workspace: {
    events: {
      total: number;
      active: number;
      pinned: number;
      archived: number;
      mean_importance: number | null;
      updated: number | null;
    };
  };
  graph: {
    n_entities: number;
    n_edges: number;
    by_kind: Record<string, number>;
    updated: number | null;
  };
}
export interface Actions {
  lessonDays: number;
  setLessonDays: (days: number) => void;
  openLessons: () => void;
  entity?: string;
  version: number;
  refresh: () => void;
  openLibrary: (name: string) => void;
  initialEntityKind: string;
  openExplorer: (view: "entities" | "explorer" | "timeline", kind?: string) => void;
  openModels: () => void;
  openFailedCalls?: (tool: string) => void;
  inspect: (id: string) => void;
  mapQuery: string;
  clearQuery: () => void;
}
export const Context = createContext<Actions | null>(null);
export function useWorkspace() {
  const value = useContext(Context);
  if (!value) throw new Error("Missing memory workspace");
  return value;
}
export const path = "/api/memory/dashboard/";
export const write = <T,>(route: string, body: unknown) => saveMemory<T>(path + route, body);
export const date = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
export const pct = (n: number) => `${Math.round(n * 100)}%`;
export const lessonPeriods = [1, 7, 30].map((value) => ({
  value,
  label: value === 1 ? "1 day" : `${value} days`,
}));
export function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Memory request failed";
}

/** Keep the previous snapshot visible during refresh, never across filters or selections. */
export function useData<T>(
  route: string | null,
  interval = 0,
  revision?: string,
): { data?: T; error?: string; at?: number } {
  const { version } = useWorkspace();
  const [state, set] = useState<{ route: string; data?: T; error?: string; at?: number }>();
  useEffect(() => {
    if (!route) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const data = await api<T>(path + route, controller.signal);
        if (!controller.signal.aborted) set({ route: route!, data, at: Date.now() });
      } catch (error) {
        if (!controller.signal.aborted)
          set((prev) => ({
            ...(prev?.route === route ? prev : {}),
            route: route!,
            error: errorText(error),
          }));
      }
    }
    const tick = async () => {
      if (!document.hidden) await load();
      schedule();
    };
    function schedule() {
      if (interval && !controller.signal.aborted) timer = setTimeout(tick, interval);
    }
    void load().then(schedule);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [route, version, interval, revision]);
  return state && state.route === route ? state : {};
}

export function Read<T>({ route, children }: { route: string; children: (data: T) => ReactNode }) {
  const { data, error } = useData<T>(route);
  if (error)
    return (
      <MonitorNote tone="bad" role="alert">
        {error}
      </MonitorNote>
    );
  if (data === undefined)
    return (
      <div role="status" className="mx-loading">
        Loading memory…
      </div>
    );
  return children(data);
}
/** Keep period controls mounted while switching between snapshots. */
export function Period<T>({
  title,
  description,
  route,
  hours = false,
  summary,
  children,
}: {
  title: string;
  description: string;
  route: string;
  hours?: boolean;
  summary: (data: T, value: number) => ReactNode;
  children: (data: T) => ReactNode;
}) {
  const [value, set] = useState(hours ? 24 : 7);
  const { data, error } = useData<T>(`${route}?${hours ? "hours" : "days"}=${value}`);
  return (
    <MonitorPanel title={title} description={description}>
      <div className="mx-period">
        <Segmented
          label="Time range"
          value={value}
          onChange={set}
          options={(hours ? [1, 24, 168] : [1, 7, 30]).map((n) => ({
            value: n,
            label: hours ? (n === 168 ? "7d" : `${n}h`) : n === 1 ? "1 day" : `${n} days`,
          }))}
        />
        <small role="status">
          {data === undefined ? (error ? "" : "Loading…") : summary(data, value)}
        </small>
      </div>
      {error && (
        <MonitorNote role="alert" tone="bad">
          {error}
        </MonitorNote>
      )}
      {data !== undefined && children(data)}
    </MonitorPanel>
  );
}
export function Rows({ children }: { children: ReactNode }) {
  return (
    <PanelScrollArea className="mx-scroll">
      <div className="mx-rows">{children}</div>
    </PanelScrollArea>
  );
}
export function Bars({
  items,
  title,
  description,
}: {
  items: { label: string; value: number; hint?: string }[];
  title: string;
  description?: string;
}) {
  const peak = Math.max(0, ...items.map((b) => b.value));
  return (
    <MonitorPanel title={title} description={description} extra={<small>Peak {peak}</small>}>
      <div className="mx-bars">
        {items.map((b) => (
          <div
            key={b.label}
            {...tipProps({
              title: b.label,
              sub: b.hint,
              rows: [{ label: title, value: b.value, color: "var(--sig)" }],
            })}
          >
            <i style={{ height: pct(b.value / (peak || 1)) }} />
          </div>
        ))}
      </div>
      <div className="me-line">
        <small>{items[0]?.label}</small>
        <small>{items.at(-1)?.label}</small>
      </div>
    </MonitorPanel>
  );
}
export function useAction() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const { refresh } = useWorkspace();
  async function run(action: () => Promise<string | void>, reload = true) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const msg = await action();
      if (msg) setNotice(msg);
      if (reload) refresh();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return {
    busy,
    run,
    feedback: error ? (
      <MonitorNote tone="bad" role="alert">
        {error}
      </MonitorNote>
    ) : notice ? (
      <MonitorNote>{notice}</MonitorNote>
    ) : null,
  };
}
export function Confirm({
  title,
  children,
  onConfirm,
  onCancel,
  danger = false,
}: {
  title: string;
  children: ReactNode;
  onConfirm: () => Promise<void>;
  onCancel: () => void;
  danger?: boolean;
}) {
  const { busy, run, feedback } = useAction();
  return (
    <MonitorDialog
      open
      confirm
      title={title}
      onOpenChange={(open) => {
        if (!open && !busy) onCancel();
      }}
      closeDisabled={busy}
      footer={
        <>
          <MonitorButton disabled={busy} onClick={onCancel}>
            Cancel
          </MonitorButton>
          <MonitorButton
            disabled={busy}
            variant={danger ? "danger" : "primary"}
            onClick={async () => {
              if (await run(onConfirm)) onCancel();
            }}
          >
            {title}
          </MonitorButton>
        </>
      }
    >
      <div className="monitor-dialog-body me-stack [overflow-wrap:anywhere]">
        {children}
        {feedback}
      </div>
    </MonitorDialog>
  );
}
