import { taskTime, openMillis } from "../../src/observability/task-time";
import type { TaskClock } from "../../src/observability/task-time";
import { useEffect, useState } from "react";
import {
  Activity,
  Timer,
  Flag,
  CirclePlay,
  History,
  ChartNoAxesCombined,
  Search,
  BookOpen,
  Settings2,
  Layers,
  CheckCircle2,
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
  formatMs,
} from "./monitoring-ui";
import { ScrollArea } from "./components/ui/scroll-area";
import { Textarea } from "./components/ui/textarea";
import { Input } from "./components/ui/input";
import { toast } from "./toast-action";
import "./task-sessions.css";

type Metrics = { calls: number; commands: number; duration: number; errors: number };
type Task = {
  clock?: TaskClock;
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
type OpenTask = Pick<Task, "id" | "title" | "created" | "updated" | "clock"> &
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
  const [scope, setScope] = useState<"All" | "Commands" | "Failures">("All");
  const [manage, setManage] = useState(false);
  const [frozen, freeze] = useState<Detail>();
  const snapshot = frozen ?? data;
  const task = data?.task;
  async function change(action: string) {
    work(true);
    try {
      await postJson(endpoint, { id, action, title: action === "rename" ? edit : undefined });
      rename(undefined);
      setManage(false);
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
  const failures = data.report.reduce((n, r) => n + r.errors, 0);
  const commands = data.report.reduce((n, r) => n + r.commands, 0);
  const duration = data.report.reduce((n, r) => n + r.duration, 0);
  const peak = Math.max(1, ...snapshot.events.map((e) => e.durationMs));
  const items: (Change | ToolEvent)[] = [
    ...snapshot.events,
    ...snapshot.entries.filter(
      (n) =>
        (!offset || n.ts <= (snapshot.events[0]?.ts ?? 0)) &&
        (offset + 100 >= calls || n.ts >= (snapshot.events.at(-1)?.ts ?? 0)),
    ),
  ].sort((a, b) => b.ts - a.ts);
  const shown = items.filter(
    (e) =>
      scope === "All" || (!("kind" in e) && (scope === "Commands" ? e.commandCount : e.isError)),
  );
  const option = (key: string, label: string, hint: string, Icon: typeof Archive) => (
    <button
      type="button"
      key={key}
      data-action={key}
      disabled={busy}
      aria-label={label}
      onClick={() => (key === "rename" ? rename(task.title) : void change(key))}
    >
      <Icon aria-hidden="true" />
      <span>
        <strong>{label}</strong>
        <small>{hint}</small>
      </span>
      <ChevronRight aria-hidden="true" />
    </button>
  );
  const action = (key: string, label: string, icon: React.ReactNode) => (
    <MonitorButton size="sm" disabled={busy} icon={icon} onClick={() => void change(key)}>
      {label}
    </MonitorButton>
  );
  return (
    <div className="ts-detail">
      <article className="ts-cover">
        <div className="ts-actions ts-meta">
          <span className="ts-state" data-state={task.state}>
            {states[task.state]}
          </span>
          <code>#{id.slice(0, 8)}</code>

          <MonitorButton
            size="sm"
            variant="ghost"
            icon={<Settings2 />}
            onClick={() => setManage(true)}
          >
            Manage
          </MonitorButton>
        </div>
        <h2 dir="auto">{task.title}</h2>
        {!task.request && (
          <span>Automatic session · The client did not share the original request.</span>
        )}
        {task.request !== task.title && <p dir="auto">{task.request}</p>}
        {task.summary && (
          <div className="ts-result" dir="auto">
            <CheckCircle2 size={17} />
            <p>{task.summary}</p>
          </div>
        )}
        <SessionTime task={task} entries={data.entries} />
        <div className="ts-actions">
          <MonitorButton size="sm" variant="primary" icon={<Activity />} onClick={() => onFeed(id)}>
            Live Feed
          </MonitorButton>
          {task.state === "open" && action("finish", "Complete", <Check />)}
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
          {!task.archived && task.state !== "open" && (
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
          )}
        </div>
      </article>
      {manage && (
        <MonitorDialog
          open
          width={488}
          closeDisabled={busy}
          dismissible={!busy}
          onOpenChange={(open) => {
            setManage(open);
            if (!open) rename(undefined);
          }}
          title={edit === undefined ? "Manage session" : "Rename session"}
          footer={
            edit !== undefined ? (
              <div className="ts-edit-foot">
                <MonitorButton disabled={busy} variant="ghost" onClick={() => rename(undefined)}>
                  Back
                </MonitorButton>
                <MonitorButton
                  variant="primary"
                  icon={<Check />}
                  disabled={busy || !edit.trim() || edit.trim() === task.title}
                  onClick={() => void change("rename")}
                >
                  Save title
                </MonitorButton>
              </div>
            ) : undefined
          }
        >
          <div className="monitor-dialog-body ts-manager">
            <div className="ts-subject">
              <div>
                <span className="ts-state" data-state={task.state}>
                  {task.archived ? "Archived" : states[task.state]}
                </span>
                <code>#{id.slice(0, 8)}</code>
              </div>
              <strong dir="auto">{task.title}</strong>
            </div>
            {edit !== undefined ? (
              <label className="ts-edit">
                New title
                <Input
                  dir="auto"
                  className="ts-title-input"
                  aria-label="Session title"
                  value={edit}
                  disabled={busy}
                  maxLength={140}
                  onChange={(e) => rename(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      !e.nativeEvent.isComposing &&
                      edit.trim() &&
                      edit.trim() !== task.title
                    )
                      void change("rename");
                  }}
                />
                <small>{edit.length} / 140</small>
              </label>
            ) : (
              <div className="ts-options">
                {task.archived ? (
                  option(
                    "restore",
                    "Restore",
                    "Move this session back to recent history.",
                    RotateCcw,
                  )
                ) : (
                  <>
                    {task.state === "open" &&
                      option("pause", "Pause", "Stop the timer and keep your place.", Pause)}
                    {task.state === "finished"
                      ? option(
                          "reopen",
                          "Reopen",
                          "Mark as ready to resume in your MCP client.",
                          RotateCcw,
                        )
                      : option(
                          "finish",
                          "Complete",
                          "Close this session and keep its history.",
                          Check,
                        )}
                    {option(
                      "rename",
                      "Rename",
                      "Change how this session appears in history.",
                      Pencil,
                    )}
                    {task.state !== "open" &&
                      option(
                        "archive",
                        "Archive",
                        "Move out of recent history. Restore anytime.",
                        Archive,
                      )}
                  </>
                )}
              </div>
            )}
          </div>
        </MonitorDialog>
      )}
      <div className="ts-instruments">
        <div className="ts-vitals">
          <div>
            <span>Tool calls</span>
            <strong>{calls}</strong>
          </div>
          <div>
            <span>Commands</span>
            <strong>{commands}</strong>
          </div>
          <div>
            <span>Success</span>
            <strong>
              {calls ? `${Number(((100 * (calls - failures)) / calls).toFixed(1))}%` : "—"}
            </strong>
          </div>
          <div>
            <span>Call time</span>
            <strong>{formatMs(duration)}</strong>
          </div>
        </div>
        {snapshot.events.length > 0 && <CallTrace events={snapshot.events} onInspect={onInspect} />}
      </div>
      <div className="ts-review">
        <aside className="ts-info">
          {!!data.learned?.length && (
            <details className="ts-learned" open>
              <summary>
                Session tools <span>{data.learned.filter((t) => t.parameters).length} ready</span>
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

          {data.report.length > 0 && (
            <div className="ts-routers">
              {data.report.map((r) => (
                <div key={r.device ?? ""}>
                  <strong>
                    <Router size={15} />
                    {r.device ?? "MCP host"}
                  </strong>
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
        </aside>
        <MonitorPanel
          title="Timeline"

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
              <div className="ts-scopes" aria-label="Filter this timeline page">
                {(["All", "Commands", "Failures"] as const).map((key) => (
                  <button key={key} aria-pressed={scope === key} onClick={() => setScope(key)}>
                    {key}
                  </button>
                ))}
              </div>
            </div>
            {!shown.length && (
              <p className="ts-none">
                {scope === "Failures"
                  ? "No failed calls"
                  : scope === "Commands"
                    ? "No router commands"
                    : "No entries"}{" "}
                on this page.
              </p>
            )}
            {shown.map((e, i) =>
              "kind" in e ? (
                <div key={`${e.ts}-${e.kind}-${shown.length - i}`} className="ts-entry">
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
                  <StageIcon event={e} />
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
      </div>
    </div>
  );
}

function StageIcon({ event }: { event: ToolEvent }) {
  const Icon =
    event.tool === "find_tools" ? Search : event.tool === "describe_tool" ? BookOpen : Terminal;
  return <Icon size={16} />;
}

/** The trace uses call order for spacing and square-root scaling to keep short calls visible. */
function CallTrace({
  events,
  onInspect,
}: {
  events: ToolEvent[];
  onInspect: (e: ToolEvent) => void;
}) {
  const rows = events.toReversed();
  const [focus, show] = useState<string>();
  const peak = Math.max(0, ...rows.map((e) => e.durationMs));
  const points = rows.map((e, i) => ({
    x: ((i + 0.5) * 100) / rows.length,
    y: 84 - 68 * Math.sqrt(e.durationMs / (peak || 1)),
  }));
  let path = `M0 ${points[0]!.y}`;
  let prev = { x: 0, y: points[0]!.y };
  for (const pt of [...points, { x: 100, y: points.at(-1)!.y }]) {
    const mid = (prev.x + pt.x) / 2;
    path += ` C${mid} ${prev.y} ${mid} ${pt.y} ${pt.x} ${pt.y}`;
    prev = pt;
  }
  const active = rows.find((e) => e.id === focus);
  return (
    <section className="ts-trace">
      <header>
        <span>
          <Activity size={15} />
          Call duration
        </span>
        <span>
          {active
            ? `${active.tool} · ${formatMs(active.durationMs)}`
            : `Peak ${formatMs(peak)} · Oldest → newest`}
        </span>
      </header>
      <div className="ts-wave" onMouseLeave={() => show(undefined)}>
        <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
          <defs>
            <linearGradient id="ts-area" x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".32" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".015" />
            </linearGradient>
          </defs>
          <path d={`${path} L100 100 H0 Z`} fill="url(#ts-area)" />
          <path
            d={path}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {rows.map((e, i) => (
          <button
            key={e.id}
            aria-label={`${e.tool} · ${formatMs(e.durationMs)}`}
            data-failed={e.isError}
            onClick={() => onInspect(e)}
            onMouseEnter={() => show(e.id)}
            onFocus={() => show(e.id)}
            onBlur={() => show(undefined)}
          >
            <i style={{ top: `${points[i]!.y}%` }} />
            {rows.length <= 8 && (
              <span>
                <StageIcon event={e} />
                <b>{formatMs(e.durationMs)}</b>
              </span>
            )}
          </button>
        ))}
      </div>
    </section>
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
  const [tab, setTab] = useState<"session" | "history" | "analytics">("session");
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
  const historyNow = useClock(tab === "history" && !!data?.page.some((t) => t.state === "open"));
  const currentId = current?.id;
  useEffect(() => {
    if (currentId && !selected) select(currentId);
    if (data && !data.page.length && offset > 0) page(Math.max(0, offset - 100));
  }, [currentId, selected, offset, data]);
  return (
    <section className="ts-page">
      <header className="ts-mast">
        <h1>Sessions</h1>
        <nav aria-label="Session views">
          {(
            [
              ["session", "Workspace", Layers],
              ["history", "History", History],
              ["analytics", "Analytics", ChartNoAxesCombined],
            ] as const
          ).map(([key, title, Icon]) => (
            <button
              key={key}
              aria-pressed={!draft && tab === key}
              onClick={() => {
                compose(false);
                setTab(key);
              }}
            >
              <Icon size={15} />
              {title}
            </button>
          ))}
        </nav>
        <MonitorButton
          size="sm"
          icon={draft ? <ArrowRight /> : <Plus />}
          onClick={() => compose(!draft)}
        >
          {draft ? "Back to sessions" : "New prompt"}
        </MonitorButton>
      </header>
      {!draft && (q || archived) && (
        <div className="ts-actions">
          <MonitorButton size="sm" icon={<Search />} onClick={() => setTab("history")}>
            {archived ? "Archived" : "Recent"} {q && `· ${q}`}
          </MonitorButton>
          <MonitorButton
            size="sm"
            variant="ghost"
            onClick={() => {
              search("");
              archive(false);
              page(0);
            }}
          >
            Clear filters
          </MonitorButton>
        </div>
      )}
      {!draft && tab === "session" && !!data?.live?.length && (
        <LiveDeck tasks={data.live} mode={liveMode} selected={currentId} select={select} />
      )}
      {error && <p role="alert">{error}</p>}
      {draft ? (
        <SessionStarter />
      ) : tab === "analytics" ? (
        <>
          <div className="ts-caption">
            <strong>Session analytics</strong>
            <span>Totals across matching sessions · Time range applies to activity</span>
          </div>
          <SessionReport report={data} range={range} change={setRange} />
        </>
      ) : tab === "history" ? (
        <aside className="ts-index">
          <div className="ts-browse">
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
          </div>
          <ScrollArea className="ts-scroll">
            {data && !data.page.length && <p>No matching sessions</p>}
            {data?.page.map((t) => (
              <button
                key={t.id}
                aria-pressed={current?.id === t.id}
                className="ts-row"
                onClick={() => {
                  select(t.id);
                  setTab("session");
                }}
              >
                <span className="ts-actions">
                  <span className="ts-state" data-state={t.state}>
                    {states[t.state]}
                  </span>
                  {t.clock && (
                    <span className="ts-row-duration">
                      <Timer size={14} />
                      {elapsed(openMillis(t.clock, historyNow))} open
                    </span>
                  )}
                </span>
                <strong dir="auto">{t.title}</strong>
                <span className="ts-history-time">
                  <Instant ts={t.created} /> →{" "}
                  {t.clock?.ended != null ? (
                    <Instant ts={t.clock.ended} />
                  ) : t.state === "open" ? (
                    "Live"
                  ) : (
                    "—"
                  )}
                </span>
                <small>
                  {t.calls} {t.calls === 1 ? "call" : "calls"} · {t.commands}{" "}
                  {t.commands === 1 ? "command" : "commands"} · {t.errors} failed
                </small>
              </button>
            ))}
          </ScrollArea>
          <Pages total={stats?.total ?? 0} offset={offset} change={page} />
        </aside>
      ) : data && !stats?.total && !q && !archived && !error ? (
        <SessionStarter />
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
  const palette = [
    "var(--sig)",
    "var(--ts-blue)",
    "var(--entity-3)",
    "var(--warning)",
    "var(--text-secondary)",
  ];
  const segments = rows.slice(0, 4).map((t) => t.duration);
  if (rows.length > 4) segments.push(rows.slice(4).reduce((s, t) => s + t.duration, 0));
  return (
    <details className="ts-cost" open>
      <summary>Tool timing</summary>
      <div className="ts-donut">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          {segments.map((d, i) => (
            <circle
              key={i}
              cx="60"
              cy="60"
              r="52"
              pathLength="100"
              stroke={palette[i]}
              strokeDasharray={`${(100 * d) / total} 100`}
              strokeDashoffset={(-100 * segments.slice(0, i).reduce((a, b) => a + b, 0)) / total}
            />
          ))}
        </svg>
        <strong>{formatMs(total)}</strong>
        <small>Call time</small>
      </div>
      {rows.map((t, i) => (
        <div className="ts-cost-row" key={JSON.stringify([t.tool, t.risk])}>
          <i style={{ background: palette[Math.min(i, 4)] }} />
          <code>{t.tool}</code>
          <strong>{formatMs(t.duration)}</strong>
          <small>
            {t.calls} {t.calls === 1 ? "call" : "calls"} · {formatMs(t.duration / t.calls)} avg ·{" "}
            {Number(((100 * t.duration) / total).toFixed(1))}%
          </small>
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
  const now = useClock(true);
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
                  <span>
                    Started <Instant ts={t.created} />
                  </span>
                  <time title="Time open, excluding pauses">
                    {elapsed(t.clock ? openMillis(t.clock, now) : now - t.created)} open
                  </time>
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

function useClock(active: boolean) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}
function elapsed(ms: number) {
  if (ms > 0 && ms < 1000) return "<1s";
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}
const localDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const localTime = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
function Instant({ ts }: { ts: number }) {
  return (
    <time dateTime={new Date(ts).toISOString()} title={new Date(ts).toString()}>
      <span>{localDate.format(ts)}</span> {localTime.format(ts)}
    </time>
  );
}

/** A proportional strip shows when work was open and where it stopped between visits. */
function SessionTime({ task, entries }: { task: Task; entries: Change[] }) {
  const { clock, periods } = taskTime(task.created, entries);
  const live = clock.since !== null;
  const now = useClock(live);
  const stop = clock.ended ?? Math.max(now, clock.since ?? task.created);
  const span = Math.max(1, stop - task.created);
  const duration = openMillis(clock, now);
  const gap = Math.max(0, stop - task.created - duration);
  const label =
    task.state === "idle"
      ? "Timed out"
      : task.state === "paused"
        ? "Paused"
        : task.state === "ready"
          ? "Last closed"
          : "Ended";
  return (
    <section className="ts-life" data-active={live} aria-label="Session time">
      <div className="ts-bookend">
        <span>
          <CirclePlay />
          Started
        </span>
        <Instant ts={task.created} />
      </div>
      <div className="ts-elapsed">
        <span>
          <Timer />
          Time open
        </span>
        <strong>{elapsed(duration)}</strong>
      </div>
      <div className="ts-bookend">
        <span>
          <Flag />
          {live ? "In progress" : label}
        </span>
        {live ? <strong>Live</strong> : <Instant ts={stop} />}
      </div>
      <div className="ts-ribbon" aria-hidden="true">
        {periods.map(({ start, end }, i) => (
          <i
            key={i}
            style={{
              left: `${((start - task.created) * 100) / span}%`,
              width: `${(Math.max(0, (end ?? stop) - start) * 100) / span}%`,
            }}
          />
        ))}
      </div>
      {gap > 0 && (
        <details>
          <summary>
            {periods.length} open {periods.length === 1 ? "period" : "periods"} · {elapsed(gap)}{" "}
            excluded
          </summary>
          {periods.map(({ start, end }, i) => (
            <div key={i}>
              <Instant ts={start} /> → {end === null ? "Live" : <Instant ts={end} />}{" "}
              <b>{elapsed((end ?? stop) - start)}</b>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}
