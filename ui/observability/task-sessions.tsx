import { useEffect, useState } from "react";
import {
  Activity,
  Archive,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FolderClock,
  MessagesSquare,
  Router,
  FileChartColumn,
  Plus,
  GitCommitHorizontal,
  Pause,
  Pencil,
  RotateCcw,
  Terminal,
} from "lucide-react";
import { api, postJson } from "./api";
import { HaloBadge } from "./components/ui/halo-badge";
import { RollingNumber } from "./components/ui/rolling-number";
import type { LiveMode, ToolEvent } from "./types";
import {
  MonitorButton,
  MonitorDialog,
  MonitorPanel,
  MonitorSearch,
  MonitorSelect,
  PageIntro,
  formatMs,
} from "./monitoring-ui";
import { ScrollArea } from "./components/ui/scroll-area";
import { Textarea } from "./components/ui/textarea";
import { Input } from "./components/ui/input";
import { toast } from "./toast-action";
import "./task-sessions.css";

type Metrics = { calls: number; commands: number; duration: number; errors: number };
type Task = {
  id: string;
  title: string;
  request: string;
  state: string;
  created: number;
  updated: number;
  summary: string;
  archived: number;
};
type ActivityReport = {
  start: number;
  width: number;
  count: number;
  buckets: (Metrics & { slot: number })[];
  tools: { tool: string; calls: number }[];
};
type OpenTask = Pick<Task, "id" | "title" | "created" | "updated"> &
  Metrics & {
    running: number;
    executing: string[];
    recent: { tool: string; ts: number; duration: number; failed: number }[];
  };
type Report = {
  live?: OpenTask[];
  activity?: ActivityReport;
  page: (Task & Metrics)[];
  stats: Metrics & { total: number; active: number; finished: number; devices: number };
};
type Change = { kind: string; text: string; ts: number };
type Detail = {
  learned?: { name: string; found: number; described: number; parameters: number }[];
  byTool: (Metrics & { tool: string; risk: string })[];
  task: Task;
  report: (Metrics & { device: string | null })[];
  entries: Change[];
  events: ToolEvent[];
};
const endpoint = "/api/task-sessions";
const stamp = (time: number) =>
  new Date(time).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const states: Record<string, string> = {
  open: "Active",
  paused: "Paused",
  ready: "Ready to resume",
  idle: "Timed out",
  finished: "Completed",
  start: "Request",
  resume: "Resumed",
};
function useJournal<T>(path: string, revision = 0) {
  const [result, set] = useState<{ path: string; data: T }>();
  const [error, fail] = useState("");
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let fetching = false,
      pending = false,
      scheduled = false;
    const target = new URLSearchParams(path.split("?")[1]).get("id");
    function schedule(delay: number) {
      clearTimeout(timer);
      timer = setTimeout(() => void refresh(), delay);
    }
    function invalidate(event: Event) {
      const e = (event as CustomEvent<ToolEvent>).detail;
      if (target && e?.taskId !== target && e?.tool !== "task_session") return;
      if (fetching) {
        pending = true;
        return;
      }
      if (!scheduled) {
        scheduled = true;
        schedule(110);
      }
    }
    async function refresh() {
      fetching = true;
      scheduled = false;
      try {
        const data = await api<T>(path, controller.signal);
        if (!controller.signal.aborted) {
          set({ path, data });
          fail("");
        }
      } catch (e) {
        if (!controller.signal.aborted)
          fail(e instanceof Error ? e.message : "Unable to read sessions");
      }
      fetching = false;
      if (!controller.signal.aborted) schedule(pending ? 110 : document.hidden ? 15000 : 4000);
      pending = false;
    }
    schedule(120);
    window.addEventListener("task-update", invalidate);
    window.addEventListener("focus", invalidate);
    return () => {
      window.removeEventListener("task-update", invalidate);
      window.removeEventListener("focus", invalidate);
      clearTimeout(timer);
      controller.abort();
    };
  }, [path, revision]);
  // Keep the selected session mounted while only the chart window changes.
  const sameList = result?.path.split("&range=")[0] === path.split("&range=")[0];
  return { data: sameList ? result?.data : undefined, error };
}

export function SessionFilter({
  value,
  onChange,
}: {
  value: string;
  onChange: (id: string) => void;
}) {
  const { data } = useJournal<Report>(endpoint);
  const options = (data?.page ?? []).map((t) => ({
    value: t.id,
    label: `${t.title.slice(0, 42)} · ${t.id.slice(0, 6)}`,
  }));
  if (value && !options.some((o) => o.value === value))
    options.unshift({ value, label: `Session · ${value.slice(0, 8)}` });
  return (
    <div className="ts-filter">
      <MonitorSelect
        label="Session"
        value={value}
        onChange={onChange}
        options={[{ value: "", label: "All sessions" }, ...options]}
      />
    </div>
  );
}

function Pages({
  offset,
  total,
  change,
}: {
  offset: number;
  total: number;
  change: (n: number) => void;
}) {
  if (total <= 100) return null;
  return (
    <div className="ts-actions">
      <MonitorButton
        size="sm"
        aria-label="Previous page"
        disabled={!offset}
        onClick={() => change(offset - 100)}
      >
        <ChevronLeft size={14} />
      </MonitorButton>
      {offset + 1}–{Math.min(total, offset + 100)} of {total}
      <MonitorButton
        size="sm"
        aria-label="Next page"
        disabled={offset + 100 >= total}
        onClick={() => change(offset + 100)}
      >
        <ChevronRight size={14} />
      </MonitorButton>
    </div>
  );
}

function Journal({
  id,
  onInspect,
  onFeed,
  refresh,
  download,
}: {
  id: string;
  onInspect: (e: ToolEvent) => void;
  onFeed: (id: string) => void;
  refresh: () => void;
  download: (name: string, value: string, mime: string) => void;
}) {
  const [offset, page] = useState(0);
  const [revision, reload] = useState(0);
  const [edit, rename] = useState<string>();
  const [busy, work] = useState(false);
  const { data, error } = useJournal<Detail>(`${endpoint}?id=${id}&offset=${offset}`, revision);
  const [frozen, freeze] = useState<Detail>();
  const snapshot = frozen ?? data;
  const task = data?.task;
  async function change(action: string) {
    work(true);
    try {
      await postJson(endpoint, { id, action, title: action === "rename" ? edit : undefined });
      rename(undefined);
      reload((v) => v + 1);
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Unable to update session");
    } finally {
      work(false);
    }
  }
  if (error || !snapshot || !data || !task)
    return <p role="status">{error || "Loading history…"}</p>;
  const calls = data.report.reduce((n, r) => n + r.calls, 0);
  const peak = Math.max(1, ...snapshot.events.map((e) => e.durationMs));
  const items: (Change | ToolEvent)[] = [
    ...snapshot.events,
    ...snapshot.entries.filter(
      (n) =>
        (!offset || n.ts <= (snapshot.events[0]?.ts ?? 0)) &&
        (offset + 100 >= calls || n.ts >= (snapshot.events.at(-1)?.ts ?? 0)),
    ),
  ].sort((a, b) => b.ts - a.ts);
  const action = (key: string, label: string, icon: React.ReactNode) => (
    <MonitorButton size="sm" disabled={busy} icon={icon} onClick={() => void change(key)}>
      {label}
    </MonitorButton>
  );
  return (
    <div className="ts-detail">
      <article className="ts-cover">
        <div className="ts-actions">
          <span className="ts-state" data-state={task.state}>
            {states[task.state]}
          </span>
          <code>#{id.slice(0, 8)}</code>
          <span>{stamp(task.created)}</span>
        </div>
        <h2 dir="auto">{task.title}</h2>
        {!task.request && (
          <span>Automatic session · The client did not share the original request.</span>
        )}
        {task.request !== task.title && <p dir="auto">{task.request}</p>}
        {task.summary && (
          <div className="ts-result">
            <strong>Latest summary</strong>
            <p dir="auto">{task.summary}</p>
          </div>
        )}
        <div className="ts-actions">
          <MonitorButton size="sm" variant="primary" icon={<Activity />} onClick={() => onFeed(id)}>
            Live Feed
          </MonitorButton>
          {task.archived ? (
            action("restore", "Restore", <RotateCcw />)
          ) : (
            <>
              {task.state === "open" && action("pause", "Pause", <Pause />)}
              {task.state !== "finished"
                ? action("finish", "Complete", <Check />)
                : action("reopen", "Reopen", <RotateCcw />)}
              <MonitorButton size="sm" icon={<Pencil />} onClick={() => rename(task.title)}>
                Rename
              </MonitorButton>
              {task.state !== "open" && action("archive", "Archive", <Archive />)}
            </>
          )}
          <MonitorButton
            size="sm"
            icon={<Download />}
            onClick={() =>
              download(
                `session-${id}.json`,
                JSON.stringify(
                  { task, entries: data.entries, byDevice: data.report, byTool: data.byTool },
                  null,
                  2,
                ),
                "application/json",
              )
            }
          >
            Report
          </MonitorButton>
        </div>
        {!task.archived && task.state !== "open" && (
          <div className="ts-actions">
            <MonitorButton
              size="sm"
              variant="ghost"
              icon={<Copy />}
              onClick={() =>
                void navigator.clipboard
                  .writeText(
                    `Continue MCP task session ${id}. Call task_session with action resume and this ID, then review the previous results before continuing.`,
                  )
                  .then(
                    () => toast.success("Resume instruction copied"),
                    () => toast.error("Clipboard unavailable"),
                  )
              }
            >
              Copy resume prompt
            </MonitorButton>
            <span>Paste in your MCP chat to continue.</span>
          </div>
        )}
      </article>
      {!!data.learned?.length && (
        <details className="ts-learned">
          <summary>
            Session tools · {data.learned.filter((t) => t.found).length} found ·{" "}
            {data.learned.filter((t) => t.described).length} described ·{" "}
            {data.learned.filter((t) => t.parameters).length} ready
          </summary>
          {data.learned.map((t) => (
            <div key={t.name}>
              <code>{t.name}</code>
              <span>
                {t.described ? "Described" : t.parameters ? "Parameters from search" : "Found"}
              </span>
            </div>
          ))}
        </details>
      )}
      {calls > 0 && <ToolTiming tools={data.byTool} />}
      {data.events.length > 0 && <CallTrace events={data.events} onInspect={onInspect} />}
      {data.report.length > 0 && (
        <div className="ts-routers">
          {data.report.map((r) => (
            <div key={r.device ?? ""}>
              <strong>{r.device ?? "MCP host"}</strong>
              <span>
                {r.calls} {r.calls === 1 ? "call" : "calls"} · {r.commands}{" "}
                {r.commands === 1 ? "command" : "commands"} · {formatMs(r.duration)}
              </span>
              <div className="ts-meter">
                <i style={{ width: `${(100 * r.calls) / calls}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}
      <MonitorPanel
        title="Execution timeline"
        description="Newest first · Select a call for its captured input, output and logs."
        extra={
          <div className="ts-actions">
            {(task.state === "open" || frozen) && (
              <MonitorButton
                size="sm"
                icon={frozen ? <RotateCcw /> : <Pause />}
                onClick={() => freeze(frozen ? undefined : data)}
              >
                {frozen
                  ? `Show latest (+${Math.max(0, calls - frozen.report.reduce((n, r) => n + r.calls, 0))})`
                  : "Freeze timeline"}
              </MonitorButton>
            )}
            <Pages
              total={calls}
              offset={offset}
              change={(n) => {
                freeze(undefined);
                page(n);
              }}
            />
          </div>
        }
      >
        <div className="ts-timeline" data-follow={task.state === "open" && !frozen && !offset}>
          <div className="ts-head">
            <HaloBadge live={task.state === "open" && !frozen && !offset}>
              {frozen
                ? "Frozen"
                : offset
                  ? "History"
                  : task.state === "open"
                    ? "Following"
                    : "Recorded"}
            </HaloBadge>
            <span>{items.length} entries</span>
          </div>
          {items.map((e, i) =>
            "kind" in e ? (
              <div key={`${e.ts}-${e.kind}-${items.length - i}`} className="ts-entry">
                <GitCommitHorizontal size={17} />
                <div>
                  <strong>{states[e.kind] ?? e.kind}</strong> · {stamp(e.ts)}
                  {e.text && <p dir="auto">{e.text}</p>}
                </div>
              </div>
            ) : (
              <button
                key={e.id}
                className="ts-event"
                data-error={e.isError}
                onClick={() => onInspect(e)}
              >
                <Terminal size={16} />
                <div>
                  <div className="ts-step">
                    <strong>{e.tool}</strong>
                    <span>{e.isError ? "Failed" : "OK"}</span>
                    <time title={stamp(e.ts)}>{new Date(e.ts).toLocaleTimeString()}</time>
                  </div>
                  <small>
                    {new Date(e.ts).toLocaleDateString()} · {e.device ?? "MCP host"} · {e.risk}
                  </small>
                  <div
                    className="ts-latency"
                    title="Duration relative to the slowest call on this page"
                  >
                    <i>
                      <b style={{ width: `${(e.durationMs * 100) / peak}%` }} />
                    </i>
                    {formatMs(e.durationMs)}
                  </div>
                  {e.commands?.map((c, j) => (
                    <code key={j}>
                      {c.device} › {c.text}
                    </code>
                  ))}
                  {!!e.commandCount && e.commandCount > (e.commands?.length ?? 0) && (
                    <small>Some command text omitted by capture settings.</small>
                  )}
                </div>
                <ArrowRight size={15} />
              </button>
            ),
          )}
        </div>
      </MonitorPanel>
      {edit !== undefined && (
        <MonitorDialog
          open
          onOpenChange={(v) => {
            if (!v) rename(undefined);
          }}
          title="Rename session"
          footer={
            <MonitorButton
              variant="primary"
              disabled={!edit.trim() || busy}
              onClick={() => void change("rename")}
            >
              Save title
            </MonitorButton>
          }
        >
          <Input
            dir="auto"
            className="ts-title-input"
            aria-label="Session title"
            value={edit}
            maxLength={140}
            onChange={(e) => rename(e.target.value)}
          />
        </MonitorDialog>
      )}
    </div>
  );
}

/** The active page of calls, in execution order. Each column opens the audited call. */
function CallTrace({
  events,
  onInspect,
}: {
  events: ToolEvent[];
  onInspect: (e: ToolEvent) => void;
}) {
  const rows = [...events].reverse();
  const peak = Math.max(1, ...rows.map((e) => e.durationMs));
  return (
    <div className="ts-trace">
      <div className="ts-actions">
        <strong>Call duration</strong>
        <span>Peak {formatMs(peak)}</span>
        <small>Oldest → newest</small>
      </div>
      <div className="ts-bars">
        {rows.map((e) => {
          const label = `${e.tool} · ${e.device ?? "MCP host"} · ${formatMs(e.durationMs)} · ${e.isError ? "Failed" : "OK"}`;
          return (
            <button
              key={e.id}
              type="button"
              aria-label={label}
              title={label}
              onClick={() => onInspect(e)}
              data-failed={e.isError}
            >
              <i style={{ height: `${Math.max(7, (e.durationMs / peak) * 100)}%` }} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SessionStarter() {
  const [request, type] = useState("");
  const prompt = `Use task_session prepare with my request, omitting secrets. Resume only if this is a continuation, ask if ambiguous, or start a new session. Check the session ID before router commands. Pause unfinished work or finish with a short summary.\n\n${request.trim()}`;
  return (
    <div className="ts-starter">
      <div className="ts-route" aria-hidden="true">
        <MessagesSquare />
        <i />
        <Router />
        <i />
        <FileChartColumn />
      </div>
      <h2>Start with a request</h2>
      <p>
        Copy a prompt into your MCP chat. Your assistant checks unfinished sessions first, then
        records router calls and the outcome here.
      </p>
      <Textarea
        dir="auto"
        aria-label="Task request"
        rows={3}
        value={request}
        maxLength={4000}
        placeholder="What should the assistant investigate? Leave out credentials."
        onChange={(e) => type(e.target.value)}
      />
      <div className="ts-actions">
        {["Check Wi-Fi latency", "Review WAN traffic", "Inspect router health"].map((label) => (
          <MonitorButton
            key={label}
            size="sm"
            onClick={() => type(`${label}. Use read-only checks and summarize the findings.`)}
          >
            {label}
          </MonitorButton>
        ))}
      </div>
      <MonitorButton
        variant="primary"
        icon={<Copy />}
        disabled={!request.trim()}
        onClick={() =>
          void navigator.clipboard.writeText(prompt).then(
            () => toast.success("Paste the prompt into your MCP chat"),
            () => toast.error("Clipboard unavailable"),
          )
        }
      >
        Copy task prompt
      </MonitorButton>
      <small>Idle for five minutes? Resume the same session from this page.</small>
    </div>
  );
}

export function TaskSessionsPage({
  liveMode,
  onInspect,
  onFeed,
  download,
}: {
  liveMode: LiveMode;
  onInspect: (e: ToolEvent) => void;
  onFeed: (id: string) => void;
  download: (name: string, value: string, mime: string) => void;
}) {
  const [range, setRange] = useState("24h");
  const [draft, compose] = useState(false);
  const [q, search] = useState("");
  const [archived, archive] = useState(false);
  const [offset, page] = useState(0);
  const [selected, select] = useState("");
  const [revision, reload] = useState(0);
  const { data, error } = useJournal<Report>(
    `${endpoint}?q=${encodeURIComponent(q)}&archived=${Number(archived)}&offset=${offset}&range=${range}`,
    revision,
  );
  const stats = data?.stats;
  const current =
    data?.live?.find((t) => t.id === selected) ??
    data?.page.find((t) => t.id === selected) ??
    data?.live?.[0] ??
    data?.page[0];
  const currentId = current?.id;
  useEffect(() => {
    if (currentId && !selected) select(currentId);
    if (data && !data.page.length && offset > 0) page(Math.max(0, offset - 100));
  }, [currentId, selected, offset, data]);
  return (
    <section className="ts-page">
      <PageIntro
        eyebrow="Task history"
        heading="Sessions"
        controls={
          <div className="ts-actions">
            <MonitorButton
              size="sm"
              variant="ghost"
              icon={<Archive />}
              onClick={() => {
                archive(!archived);
                page(0);
                search("");
                compose(false);
              }}
            >
              {archived ? "Recent" : "Archived"}
            </MonitorButton>
            <MonitorButton
              size="sm"
              icon={draft ? <ArrowRight /> : <Plus />}
              onClick={() => compose(!draft)}
            >
              {draft ? "Back to sessions" : "New prompt"}
            </MonitorButton>
          </div>
        }
        lead="Totals cover all matching sessions. Choose a time window for activity."
      />
      {!draft && !!data?.live?.length && (
        <LiveDeck tasks={data.live} mode={liveMode} selected={currentId} select={select} />
      )}
      {!draft && <SessionReport report={data} range={range} change={setRange} />}
      {draft || (data && stats?.total === 0 && !q && !archived && !error) ? (
        <SessionStarter />
      ) : (
        <>
          <div className="ts-layout">
            <aside className="ts-index">
              <MonitorSearch
                label="Search sessions"
                placeholder="Request, tool, device or summary"
                value={q}
                onChange={(v) => {
                  search(v);
                  page(0);
                }}
              />
              <div className="ts-actions">
                {[false, true].map((a) => (
                  <MonitorButton
                    key={String(a)}
                    size="sm"
                    aria-pressed={archived === a}
                    variant={archived === a ? "glass" : "ghost"}
                    onClick={() => {
                      archive(a);
                      page(0);
                    }}
                  >
                    {a ? "Archived" : "Recent"}
                  </MonitorButton>
                ))}
              </div>
              <ScrollArea className="ts-scroll">
                {data?.page.map((t) => (
                  <button
                    key={t.id}
                    aria-pressed={current?.id === t.id}
                    className="ts-row"
                    onClick={() => select(t.id)}
                  >
                    <span className="ts-actions">
                      <span className="ts-state" data-state={t.state}>
                        {states[t.state]}
                      </span>
                      {stamp(t.updated)}
                    </span>
                    <strong dir="auto">{t.title}</strong>
                    <small>
                      {t.calls} {t.calls === 1 ? "call" : "calls"} · {t.commands}{" "}
                      {t.commands === 1 ? "command" : "commands"} · {t.errors} failed
                    </small>
                  </button>
                ))}
              </ScrollArea>
              <Pages total={stats?.total ?? 0} offset={offset} change={page} />
            </aside>
            {error ? (
              <p role="alert">{error}</p>
            ) : current ? (
              <Journal
                key={current.id}
                id={current.id}
                onInspect={onInspect}
                onFeed={onFeed}
                refresh={() => reload((v) => v + 1)}
                download={download}
              />
            ) : (
              <div className="ts-empty">
                <FolderClock size={42} />
                <h2>
                  {!data
                    ? "Loading sessions…"
                    : q || archived
                      ? "No matching sessions"
                      : "Start with a request"}
                </h2>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function SessionReport({
  report,
  range,
  change,
}: {
  report?: Report;
  range: string;
  change: (r: string) => void;
}) {
  const [hover, inspect] = useState<number>();
  const [metric, choose] = useState<"calls" | "commands" | "errors">("calls");
  const a = report?.activity,
    s = report?.stats;
  const slots = Array.from({ length: a?.count ?? 24 }, (_, i) =>
    a?.buckets.find((b) => b.slot === i),
  );
  const peak = Math.max(1, ...slots.map((b) => b?.[metric] ?? 0));
  const total = (key: keyof Metrics) => slots.reduce((sum, b) => sum + (b?.[key] ?? 0), 0);
  const calls = total("calls"),
    errors = total("errors");
  const rate = calls ? (100 * (calls - errors)) / calls : 0;
  const date = (i: number) => stamp((a?.start ?? 0) + i * (a?.width ?? 0));
  const label = (i: number) => `${date(i)} – ${date(i + 1)} · ${slots[i]?.[metric] ?? 0} ${metric}`;
  return (
    <section className="ts-report" aria-label="Session analytics">
      <div className="ts-numbers" aria-label="All matching sessions">
        {[
          ["Sessions", s?.total],
          ["Active", s?.active],
          ["Completed", s?.finished],
          ["Devices", s?.devices],
          ["Calls", s?.calls],
          ["Commands", s?.commands],
          ["Failures", s?.errors],
          ["Call time", s ? formatMs(s.duration) : undefined],
        ].map(([name, value]) => (
          <div key={name}>
            <span>{name}</span>
            <strong>{value?.toLocaleString() ?? "—"}</strong>
          </div>
        ))}
      </div>
      <header>
        <strong>
          <Activity size={16} /> Activity
        </strong>
        <span>Last</span>
        {["24h", "7d", "28d"].map((r) => (
          <button
            key={r}
            aria-pressed={range === r}
            onClick={() => {
              inspect(undefined);
              change(r);
            }}
          >
            {r}
          </button>
        ))}
      </header>
      <div className="ts-plots">
        <div className="ts-histogram">
          <div>
            {(["calls", "commands", "errors"] as const).map((m) => (
              <button key={m} aria-pressed={m === metric} onClick={() => choose(m)}>
                {total(m).toLocaleString()} {m}
              </button>
            ))}
          </div>
          <div className="ts-columns" onMouseLeave={() => inspect(undefined)}>
            {slots.map((b, i) => (
              <button
                key={i}
                aria-label={label(i)}
                onClick={() => inspect(i)}
                onMouseEnter={() => inspect(i)}
                onFocus={() => inspect(i)}
                onBlur={() => inspect(undefined)}
                data-focus={hover === i}
              >
                <i
                  style={{
                    height: `${((b?.[metric] ?? 0) / peak) * 100}%`,
                    background: metric === "errors" ? "var(--entity-7)" : undefined,
                  }}
                />
              </button>
            ))}
          </div>
          <footer>
            {!a ? (
              "Loading…"
            ) : hover !== undefined ? (
              label(hover)
            ) : (
              <>
                <span>{date(0)}</span>
                <span>{a.width / 3600000}h bins</span>
                <span>Now</span>
              </>
            )}
          </footer>
        </div>
        <div className="ts-rate">
          <strong>Call success</strong>
          <div>
            <svg viewBox="0 0 100 100" aria-hidden="true">
              <circle cx="50" cy="50" r="44" />
              <circle cx="50" cy="50" r="44" pathLength="100" strokeDasharray={`${rate} 100`} />
            </svg>
            <b>{calls ? `${Number(rate.toFixed(1))}%` : "—"}</b>
          </div>
          <span>{calls ? `${formatMs(total("duration") / calls)} avg` : "No calls"}</span>
        </div>
        <div className="ts-ranking">
          <strong>Most used tools</strong>
          {a?.tools.map((t) => (
            <div key={t.tool}>
              <code title={t.tool}>{t.tool}</code>
              <b>{t.calls.toLocaleString()}</b>
              <i style={{ width: `${(100 * t.calls) / a.tools[0]!.calls}%` }} />
            </div>
          ))}
          {!calls && <span>No tool calls in this period</span>}
        </div>
      </div>
    </section>
  );
}

/** Compare cumulative cost with the mean so frequent tools don't look slow by default. */
function ToolTiming({ tools }: { tools: Detail["byTool"] }) {
  const total = tools.reduce((sum, t) => sum + t.duration, 0);
  const rows = tools.toSorted((a, b) => b.duration - a.duration);
  if (!total) return null;
  return (
    <details className="ts-cost">
      <summary>
        Tool timing <span>{formatMs(total)} combined</span>
      </summary>
      <div className="ts-cost-row">
        <span>Tool · share of time</span>
        <span>Calls</span>
        <span>Mean</span>
        <span>Total</span>
      </div>
      {rows.map((t) => (
        <div key={JSON.stringify([t.tool, t.risk])} className="ts-cost-row">
          <div>
            <code>{t.tool}</code> · {Math.round((100 * t.duration) / total)}%
            <i style={{ width: `${(100 * t.duration) / total}%` }} />
          </div>
          <span>{t.calls}</span>
          <span>{formatMs(t.duration / t.calls)}</span>
          <strong>{formatMs(t.duration)}</strong>
        </div>
      ))}
    </details>
  );
}

/** One shared clock keeps the age labels ticking without re-rendering the journal. */
function LiveDeck({
  tasks,
  mode,
  selected,
  select,
}: {
  tasks: OpenTask[];
  mode: LiveMode;
  selected?: string;
  select: (id: string) => void;
}) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  function elapsed(ts: number) {
    const seconds = Math.max(0, Math.floor((now - ts) / 1000));
    return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map((v) => String(v).padStart(2, "0"))
      .join(":");
  }
  return (
    <section className="ts-air" aria-label="Open sessions">
      <header>
        <HaloBadge live={mode !== "off"}>{mode === "off" ? "Polling" : "Live"}</HaloBadge>
        <strong>Open sessions</strong>
        <RollingNumber value={tasks.length} />
        <small>
          {mode === "off" ? "Stream reconnecting" : mode === "ws" ? "WebSocket" : "SSE"} · Last 16
          calls
        </small>
      </header>
      <ScrollArea className="ts-deck-scroll">
        <div className="ts-deck">
          {tasks.map((t) => {
            const max = Math.max(1, ...t.recent.map((r) => r.duration));
            const last = t.recent[0];
            return (
              <button key={t.id} aria-pressed={selected === t.id} onClick={() => select(t.id)}>
                <div>
                  <code>#{t.id.slice(0, 8)}</code>
                  <span>
                    {t.running
                      ? `${t.running} running`
                      : last
                        ? "Listening"
                        : "Awaiting first call"}
                  </span>
                  <time title="Since session creation">{elapsed(t.created)}</time>
                </div>
                <strong dir="auto">{t.title}</strong>
                <div>
                  <span className="ts-signal" aria-label="Recent call durations, oldest first">
                    {Array.from({ length: 16 }, (_, i) => {
                      const r = t.recent[15 - i];
                      return (
                        <i
                          key={i}
                          data-failed={!!r?.failed}
                          title={r ? `${r.tool} · ${formatMs(r.duration)}` : undefined}
                          style={{
                            height: r ? `${Math.max(14, (100 * r.duration) / max)}%` : "2px",
                            opacity: r ? 1 : 0.25,
                          }}
                        />
                      );
                    })}
                  </span>
                  <code>{t.executing?.join(" · ") || last?.tool || "No calls yet"}</code>
                </div>
                <div>
                  <span>
                    <RollingNumber value={t.calls} /> calls
                  </span>
                  <span>
                    <RollingNumber value={t.commands} /> commands
                  </span>
                  <span>{t.errors} failed</span>
                </div>
              </button>
            );
          })}
        </div>
      </ScrollArea>
    </section>
  );
}
