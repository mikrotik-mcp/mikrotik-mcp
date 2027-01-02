import { tabTrack } from "../../kit/tab-track";
import { displayDateTime, displayDatesInText } from "../../lib/display-date";
import { RouterOSCode } from "../../components/routeros-code";
import { taskTime, openMillis } from "../../../../src/observability/task-time";
import type { TaskClock, TaskPeriod } from "../../../../src/observability/task-time";
import { useEffect, useState } from "react";
import {
  Activity,
  CircleAlert,
  CircleCheck,
  CalendarDays,
  List,
  LayoutList,
  Timer,
  Flag,
  CirclePlay,
  History,
  ChartNoAxesCombined,
  Search,
  BookOpen,
  Settings2,
  Layers,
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
import { api, postJson } from "../../services/api";
import { HaloBadge } from "../../components/ui/halo-badge";
import type { LiveMode, ToolEvent } from "../../types";
import {
  MonitorButton,
  MonitorDialog,
  MonitorPanel,
  MonitorSearch,
  MonitorSelect,
  formatMs,
} from "../../components/monitoring-ui";
import { ScrollArea } from "../../components/ui/scroll-area";
import { Textarea } from "../../components/ui/textarea";
import { Input } from "../../components/ui/input";
import { toast } from "../../lib/toast-action";
import "./task-sessions.css";
import "./session-reports.css";
import type { SessionNote } from "./session-conversation";
import { Conversation, SessionTitle, TimelineMessage } from "./session-conversation";
import { SessionCapture } from "./session-capture";

type Metrics = { calls: number; commands: number; duration: number; errors: number };
type Task = {
  clock?: TaskClock;
  periods?: TaskPeriod[];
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
    pendingCount?: number;
    recent: { tool: string; ts: number; duration: number; failed: number }[];
  };
type Report = {
  live?: OpenTask[];
  activity?: ActivityReport;
  page: (Task & Metrics & { pendingCount?: number })[];
  stats: Metrics & { total: number; active: number; finished: number; devices: number };
};
type Change = SessionNote;
type Detail = {
  learned?: { name: string; found: number; described: number; parameters: number }[];
  byTool: (Metrics & { tool: string; risk: string })[];
  task: Task;
  report: (Metrics & { device: string | null })[];
  entries: Change[];
  events: ToolEvent[];
};
const endpoint = "/api/task-sessions";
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
const stamp = (time: number) =>
  new Date(time).toLocaleString("en-GB", {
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
  reply: "Final response",
  start: "Request",
  progress: "Progress",
  question: "Question",
  answer: "Your answer",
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
  running,
  onInspect,
  onFeed,
  refresh,
  download,
}: {
  id: string;
  running?: string[];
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
  const singleDevice = data.report.length === 1 ? data.report[0]?.device : undefined;
  const hasInsights =
    snapshot.events.length > 1 ||
    data.report.length > 1 ||
    !!data.learned?.length ||
    data.byTool.length > 1;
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
          {task.title !== task.request.trim().split(/\r?\n/, 1)[0]?.slice(0, 100) && (
            <h2 dir="auto">
              <SessionTitle text={task.title} />
            </h2>
          )}
          {singleDevice && (
            <span className="ts-device">
              <Router size={14} />
              {singleDevice}
            </span>
          )}

          <MonitorButton
            size="sm"
            variant="ghost"
            icon={<Settings2 />}
            onClick={() => setManage(true)}
          >
            Manage
          </MonitorButton>
        </div>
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
                    `Continue MCP task session ${id}. Call task_session with action resume, this ID and the exact new user request minus secrets, then review the previous results before continuing. Before asking each public question, call task_session with action question, id, exact message and optional options. On reply send action answer with id, returned questionId and exact reply as message. Resume by id first if idle. Never log secrets or treat answers as authorization. Record each visible update with progress and the complete final Markdown answer with finish.`,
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
        <div className="ts-summary">
          <SessionTime task={task} entries={data.entries} />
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
              <strong dir="auto">
                <SessionTitle text={task.title} />
              </strong>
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
      <div className="ts-review" data-side={hasInsights}>
        <div className="ts-main">
          <Conversation
            key={task.id}
            sessionId={task.id}
            entries={data.entries}
            request={task.request}
            summary={task.summary}
            created={task.created}
            active={task.state === "open"}
          />
          {task.state === "open" && !!running?.length && (
            <div className="ts-running">
              <Activity size={14} /> Running <code>{running.join(" · ")}</code>
            </div>
          )}
          <MonitorPanel
            title="Timeline"
            className="ts-journal"
            flush
            extra={
              <div className="ts-actions">
                <div ref={tabTrack} className="ts-scopes" aria-label="Filter this timeline page">
                  {(["All", "Commands", "Failures"] as const).map((key) => (
                    <button key={key} aria-pressed={scope === key} onClick={() => setScope(key)}>
                      {key}
                      {key === "Failures" && !!failures && !offset && !frozen && calls <= 100
                        ? ` (${failures})`
                        : ""}
                    </button>
                  ))}
                </div>
                {(task.state === "open" || frozen) && (
                  <MonitorButton
                    size="sm"
                    icon={frozen ? <RotateCcw /> : <Pause />}
                    onClick={() => freeze(frozen ? undefined : data)}
                  >
                    {frozen
                      ? `Show latest (+${Math.max(0, calls - frozen.report.reduce((n, r) => n + r.calls, 0))})`
                      : "Freeze"}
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
              {groupTimeline(shown).map((row, i) => {
                if (!Array.isArray(row))
                  return (
                    <div key={`${row.ts}-${row.kind}-${i}`} className="ts-entry">
                      <GitCommitHorizontal size={17} />
                      <div>
                        <strong>{states[row.kind] ?? row.kind}</strong> · {localTime.format(row.ts)}
                        {row.text && <TimelineMessage note={row} />}
                      </div>
                    </div>
                  );
                const first = row[0]!;
                const grouped = row.length > 1;
                return (
                  <div
                    key={first.id}
                    className="ts-run"
                    data-group={grouped}
                    data-error={first.isError}
                  >
                    {grouped && (
                      <div className="ts-common">
                        <StageIcon event={first} />
                        <div>
                          <strong>{first.tool}</strong>
                          <small>
                            {first.risk} · {row.length} calls
                          </small>
                          <CommandDetails event={first} shared />
                        </div>
                      </div>
                    )}
                    {row.map((e) => (
                      <div key={e.id} className="ts-call">
                        <button
                          className="ts-event"
                          data-error={e.isError}
                          aria-label={`${e.tool} · ${e.device ?? "MCP host"} · ${localTime.format(e.ts)} · ${e.isError ? "Failed" : "OK"}`}
                          onClick={() => onInspect(e)}
                        >
                          {!grouped && <StageIcon event={e} />}
                          <div>
                            <div className="ts-step">
                              <strong>{grouped ? (e.device ?? "MCP host") : e.tool}</strong>
                              <span>{e.isError ? "Failed" : "OK"}</span>
                              <small>{formatMs(e.durationMs)}</small>
                              <time title={stamp(e.ts)}>
                                {localDate.format(e.ts) !== localDate.format(task.created) &&
                                  `${localDate.format(e.ts)} `}
                                {localTime.format(e.ts)}
                              </time>
                            </div>
                            {!grouped && (
                              <small className="ts-context">
                                {!singleDevice && <span>{e.device ?? "MCP host"}</span>}
                                <span>{e.risk}</span>
                                <DiscoveryText event={e} />
                              </small>
                            )}
                          </div>
                          <ArrowRight size={15} />
                        </button>
                        {e.reason && (
                          <p className="ts-reason">
                            <strong>Action rationale</strong>{" "}
                            <bdi dir="auto">{displayDatesInText(e.reason)}</bdi>
                          </p>
                        )}
                        {!grouped && <CommandDetails event={e} />}
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          </MonitorPanel>
        </div>
        {hasInsights && (
          <aside className="ts-info">
            {snapshot.events.length > 1 && (
              <CallTrace events={snapshot.events} onInspect={onInspect} />
            )}
            {!!data.learned?.length && (
              <details className="ts-learned">
                <summary>
                  Session tools <span>{data.learned.filter((t) => t.parameters).length} ready</span>
                </summary>
                {data.learned.map((t) => (
                  <div key={t.name}>
                    <code>{t.name}</code>
                    <span>
                      {t.described
                        ? "Described"
                        : t.parameters
                          ? "Parameters from search"
                          : "Found"}
                    </span>
                  </div>
                ))}
              </details>
            )}
            {data.byTool.length > 1 && <ToolTiming tools={data.byTool} />}

            {data.report.length > 1 && (
              <details className="ts-routers">
                <summary>
                  Device breakdown <span>{data.report.length}</span>
                </summary>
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
              </details>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

/** Keep inspecting the call and disclosing its captured commands independent. */
function CommandDetails({ event, shared = false }: { event: ToolEvent; shared?: boolean }) {
  const [open, setOpen] = useState(false);
  const commands = event.commands ?? [];
  const count = event.commandCount ?? commands.length;
  if (!count) return null;
  return (
    <details className="ts-commands" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <ChevronRight size={13} aria-hidden="true" />
        <Terminal size={13} aria-hidden="true" />
        {shared ? "Shared command" : `${count} ${count === 1 ? "command" : "commands"}`}
        {commands.length < count && <span> · {commands.length} captured</span>}
      </summary>
      {open &&
        commands.map((command, i) => (
          <code dir="ltr" key={i} className="routeros-syntax">
            {command.device && command.device !== event.device ? `${command.device} › ` : ""}
            <RouterOSCode text={command.text} />
          </code>
        ))}
      {open && commands.length < count && (
        <small>Some command text omitted by capture settings.</small>
      )}
    </details>
  );
}

/** Share the displayed command only when each adjacent call captured that one command. */
function groupTimeline(items: (Change | ToolEvent)[]) {
  const groups: (Change | ToolEvent[])[] = [];
  function command(e: ToolEvent) {
    const c = e.commands?.[0];
    return e.commandCount === 1 && e.commands?.length === 1 && c && c.device === e.device
      ? c.text
      : undefined;
  }
  for (const item of items) {
    if ("kind" in item) {
      groups.push(item);
      continue;
    }
    const previous = groups.at(-1);
    const first = Array.isArray(previous) ? previous[0] : undefined;
    if (
      Array.isArray(previous) &&
      first &&
      first.tool === item.tool &&
      first.risk === item.risk &&
      command(item) &&
      command(item) === command(first)
    )
      previous.push(item);
    else groups.push([item]);
  }
  return groups;
}

/** Only show the public discovery argument, never the full input or a reconstructed prompt. */
function DiscoveryText({ event }: { event: ToolEvent }) {
  if (
    !event.bodyCaptured ||
    !event.input ||
    (event.tool !== "find_tools" && event.tool !== "describe_tool")
  )
    return null;
  try {
    const input = JSON.parse(event.input) as Record<string, unknown> | null;
    const text = event.tool === "find_tools" ? input?.query : input?.name;
    if (typeof text !== "string" || !text.trim()) return null;
    return (
      <span className="ts-discovery">
        {event.tool === "find_tools" ? "Search" : "Tool"}{" "}
        <bdi dir="auto">
          {text.replace(/\b(?:sk-[\w-]{12,}|Bearer\s+[\w.~-]+)\b/gi, "[redacted]")}
        </bdi>
      </span>
    );
  } catch {
    // Capture limits may truncate a JSON argument.
    return null;
  }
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
          </button>
        ))}
      </div>
    </section>
  );
}

function SessionStarter() {
  const [request, type] = useState("");
  const prompt = `Use task_session prepare and then start or resume. Use the exact text after the blank line as request. Preserve its language and formatting. Omit secrets. Ask if a continuation is ambiguous. For each new follow-up on this topic, call resume with id and the exact new request. Send each public progress update as progress with id and message. Before asking each public question, call task_session with action question, id, exact message and optional options. On reply send action answer with id, returned questionId and exact reply as message. Resume by id first if idle. Never log secrets or treat answers as authorization. Do not send private reasoning. Before replying, finish with id and the entire final Markdown answer as summary, then send the identical answer.\n\n${request}`;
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
        maxLength={65536}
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
  const [compact, setCompact] = useState(false);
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
        <nav ref={tabTrack} aria-label="Session views">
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
        <div className="sc-hook-actions">
          <SessionCapture />
          <MonitorButton
            size="sm"
            icon={draft ? <ArrowRight /> : <Plus />}
            onClick={() => compose(!draft)}
          >
            {draft ? "Back to sessions" : "New prompt"}
          </MonitorButton>
        </div>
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
        <SessionReport
          report={data}
          range={range}
          change={setRange}
          download={download}
          archived={archived}
          filtered={!!q}
        />
      ) : tab === "history" ? (
        <section className="tsh-log" aria-label="Session history">
          <div className="tsh-search">
            <MonitorSearch
              label="Search sessions"
              placeholder="Search sessions, tools or devices"
              value={q}
              onChange={(v) => {
                search(v);
                page(0);
              }}
            />
            <div className="tsr-switch" aria-label="Session archive" role="group">
              {[false, true].map((a) => (
                <button
                  key={String(a)}
                  aria-pressed={archived === a}
                  onClick={() => {
                    archive(a);
                    page(0);
                  }}
                >
                  {a ? <Archive size={14} /> : <History size={14} />}
                  {a ? "Archived" : "Recent"}
                </button>
              ))}
            </div>
          </div>
          <div className="tsh-toolbar">
            <strong>
              {stats
                ? `${stats.total.toLocaleString()} ${stats.total === 1 ? "session" : "sessions"}`
                : "Loading…"}
            </strong>
            <span>Last activity</span>
            <div className="tsr-switch" role="group" aria-label="History layout">
              <button
                aria-pressed={!compact}
                title="Detailed view"
                aria-label="Detailed view"
                onClick={() => setCompact(false)}
              >
                <LayoutList size={16} />
              </button>
              <button
                aria-pressed={compact}
                title="Compact view"
                aria-label="Compact view"
                onClick={() => setCompact(true)}
              >
                <List size={16} />
              </button>
            </div>
          </div>
          {data && !data.page.length && (
            <div className="ts-empty">
              <FolderClock size={34} />
              <h2>
                {q
                  ? "No matching sessions"
                  : archived
                    ? "No archived sessions"
                    : "No recent sessions"}
              </h2>
            </div>
          )}
          {data && data.page.length > 0 && (
            <HistoryGroups
              key={JSON.stringify([q, archived, offset])}
              rows={data.page}
              compact={compact}
              now={historyNow}
              selected={currentId}
              open={(id) => {
                select(id);
                setTab("session");
              }}
            />
          )}
          <Pages total={stats?.total ?? 0} offset={offset} change={page} />
        </section>
      ) : data && !stats?.total && !q && !archived && !error ? (
        <SessionStarter />
      ) : current ? (
        <Journal
          key={current.id}
          id={current.id}
          running={data?.live?.find((t) => t.id === current.id)?.executing}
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

/** Day headings track the same local update time used to sort the journal. */
function HistoryGroups({
  rows,
  compact,
  now,
  selected,
  open,
}: {
  rows: Report["page"];
  compact: boolean;
  now: number;
  selected?: string;
  open: (id: string) => void;
}) {
  const days = new Map<string, Report["page"]>();
  for (const t of rows) {
    const key = localDate.format(t.updated);
    const group = days.get(key);
    if (group) group.push(t);
    else days.set(key, [t]);
  }
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  return (
    <ScrollArea className="tsh-scroll">
      <div className="tsh-days" data-compact={compact}>
        {[...days].map(([day, tasks]) => (
          <section key={day}>
            <h2>
              <CalendarDays size={15} />
              {day === localDate.format(today)
                ? "Today"
                : day === localDate.format(yesterday)
                  ? "Yesterday"
                  : new Date(tasks[0]!.updated).toLocaleDateString("en-GB", { weekday: "long" })}
              <span>{day}</span>
            </h2>
            {tasks.map((t) => {
              const ended = t.clock?.ended;
              const start = localDate.format(t.created);
              const end = ended != null ? localDate.format(ended) : undefined;
              const live = t.state === "open";
              const span = Math.max(1, (ended ?? now) - t.created);
              return (
                <button
                  key={t.id}
                  className="tsh-entry"
                  aria-pressed={selected === t.id}
                  data-live={live}
                  onClick={() => open(t.id)}
                >
                  <span className="tsh-head">
                    <span className="ts-state" data-state={t.state}>
                      {states[t.state]}
                    </span>
                    <code>#{t.id.slice(0, 8)}</code>
                    {!!t.pendingCount && (
                      <span className="tsh-pending">
                        <MessagesSquare size={13} />
                        {t.pendingCount} unanswered
                      </span>
                    )}
                    {t.clock && (
                      <span className="tsh-duration" title="Time open, excluding pauses">
                        <Timer size={14} />
                        {elapsed(openMillis(t.clock, now))}
                      </span>
                    )}
                    <ChevronRight className="tsh-next" size={16} />
                  </span>
                  <strong dir="auto">
                    <SessionTitle text={t.title} />
                  </strong>
                  <span className="tsh-foot">
                    <span className="tsh-time">
                      <time title={displayDateTime(new Date(t.created))}>
                        {start !== day && `${start} `}
                        {localTime.format(t.created)}
                      </time>
                      {!compact && t.periods?.length ? (
                        <span
                          className="tsh-periods"
                          aria-label={`${t.periods.length} open periods`}
                        >
                          {t.periods.map(({ start: from, end: to }, index) => (
                            <i
                              key={index}
                              title={`${localTime.format(from)} – ${to == null ? "Live" : localTime.format(to)} · ${elapsed((to ?? now) - from)} open`}
                              style={{
                                left: `${(100 * (from - t.created)) / span}%`,
                                width: `${(100 * Math.max(0, (to ?? now) - from)) / span}%`,
                              }}
                            />
                          ))}
                        </span>
                      ) : (
                        <ArrowRight size={13} />
                      )}
                      {ended != null ? (
                        <time title={displayDateTime(new Date(ended))}>
                          {end !== day && `${end} `}
                          {localTime.format(ended)}
                        </time>
                      ) : live ? (
                        <b>Live</b>
                      ) : (
                        "—"
                      )}
                    </span>
                    <span className="tsh-stats">
                      <span>
                        <Activity size={13} />
                        {t.calls} {t.calls === 1 ? "call" : "calls"}
                      </span>
                      <span>
                        <Terminal size={13} />
                        {t.commands} {t.commands === 1 ? "command" : "commands"}
                      </span>
                      <span data-failed={!!t.errors}>
                        {t.errors ? <CircleAlert size={13} /> : <Check size={13} />}
                        {t.errors} failed
                      </span>
                    </span>
                  </span>
                </button>
              );
            })}
          </section>
        ))}
      </div>
    </ScrollArea>
  );
}

function SessionReport({
  report,
  range,
  change,
  download,
  archived,
  filtered,
}: {
  report?: Report;
  range: string;
  change: (r: string) => void;
  download: (name: string, value: string, mime: string) => void;
  archived: boolean;
  filtered: boolean;
}) {
  const [hover, inspect] = useState<number>();
  const [metric, choose] = useState<"calls" | "commands" | "errors">("calls");
  const a = report?.activity,
    s = report?.stats;
  // While fetching a new window the previous response may still be mounted.
  const ready =
    a && a.width * a.count === (range === "24h" ? 1 : range === "7d" ? 7 : 28) * 86400000;
  const slots = Array.from({ length: ready ? a.count : 0 }, (_, i) =>
    a?.buckets.find((b) => b.slot === i),
  );
  const total = (key: keyof Metrics) => slots.reduce((sum, b) => sum + (b?.[key] ?? 0), 0);
  const peak = Math.max(0, ...slots.map((b) => b?.[metric] ?? 0));
  const max = Math.max(2, Math.ceil(peak / 2) * 2);
  const calls = total("calls"),
    errors = total("errors"),
    ok = calls - errors;
  const rate = calls ? (100 * ok) / calls : 0;
  const at = (i: number) => (a?.start ?? 0) + i * (a?.width ?? 0);
  const label = (i: number) =>
    `${stamp(at(i))} – ${stamp(at(i + 1))} · ${slots[i]?.[metric] ?? 0} ${metric}`;
  const selected = hover ?? slots.findIndex((b) => b?.[metric] === peak);
  const period =
    range === "24h" ? "Last 24 hours" : range === "7d" ? "Last 7 days" : "Last 28 days";
  const tools = a?.tools ?? [];
  const all = s?.total ?? 0;
  const groups = [
    ["Completed", s?.finished ?? 0],
    ["Active", s?.active ?? 0],
    ["Other", all - (s?.finished ?? 0) - (s?.active ?? 0)],
  ] as const;
  return (
    <section aria-label="Session analytics" className="tsr-report">
      <header className="tsr-controls">
        <h2>
          <ChartNoAxesCombined size={19} /> {period}
        </h2>
        <div className="tsr-switch" role="group" aria-label="Activity range">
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
        </div>
        <MonitorButton
          size="sm"
          icon={<Download />}
          disabled={!ready}
          onClick={() => {
            if (a && ready)
              download(
                `sessions-${range}.json`,
                JSON.stringify(
                  {
                    generatedAt: new Date().toISOString(),
                    archived,
                    filtered,
                    allMatching: s,
                    activity: {
                      range,
                      from: new Date(at(0)).toISOString(),
                      until: new Date(at(a.count)).toISOString(),
                      calls,
                      commands: total("commands"),
                      errors,
                      durationMs: total("duration"),
                      topTools: tools,
                      intervals: slots.map((b, i) => ({
                        start: new Date(at(i)).toISOString(),
                        calls: b?.calls ?? 0,
                        commands: b?.commands ?? 0,
                        errors: b?.errors ?? 0,
                        durationMs: b?.duration ?? 0,
                      })),
                    },
                  },
                  null,
                  2,
                ),
                "application/json",
              );
          }}
        >
          Export JSON
        </MonitorButton>
      </header>
      {!ready ? (
        <p role="status">Loading activity…</p>
      ) : (
        <>
          <div className="tsr-activity tsr-panel" data-metric={metric}>
            <div className="tsr-metrics" role="group" aria-label="Chart metric">
              {(
                [
                  ["calls", "Tool calls", Activity],
                  ["commands", "Commands", Terminal],
                  ["errors", "Failures", CircleAlert],
                ] as const
              ).map(([m, title, Icon]) => (
                <button
                  key={m}
                  aria-pressed={metric === m}
                  data-metric={m}
                  onClick={() => {
                    choose(m);
                    inspect(undefined);
                  }}
                >
                  <span>
                    <Icon size={15} />
                    {title}
                  </span>
                  <b>{total(m).toLocaleString()}</b>
                </button>
              ))}
            </div>
            <div className="tsr-readout">
              <span>{hover != null ? "Interval" : peak ? "Peak" : "Activity"}</span>
              {hover != null || peak ? label(selected) : `No ${metric} in this period`}
            </div>
            <div className="tsr-chart">
              <div className="tsr-axis">
                {[max, max / 2, 0].map((n) => (
                  <span key={n}>{n.toLocaleString()}</span>
                ))}
              </div>
              <div className="tsr-bars" onMouseLeave={() => inspect(undefined)}>
                {slots.map((b, i) => {
                  const value = b?.[metric] ?? 0;
                  return (
                    <button
                      key={i}
                      aria-label={label(i)}
                      onClick={() => inspect(i)}
                      onMouseEnter={() => inspect(i)}
                      onFocus={() => inspect(i)}
                      onBlur={() => inspect(undefined)}
                      data-focus={selected === i}
                    >
                      {value > 0 && <i style={{ height: `${(value / max) * 100}%` }} />}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="tsr-scale">
              <span>{stamp(at(0))}</span>
              <span>{a.width / 3600000}h intervals</span>
              <span>Now</span>
            </div>
          </div>
          <div className="tsr-pair">
            <section className="tsr-panel tsr-quality">
              <h3>
                <CircleCheck size={16} />
                Call success
              </h3>
              <div>
                <div className="tsr-gauge">
                  <svg viewBox="0 0 120 120" aria-hidden="true">
                    <circle cx="60" cy="60" r="55" pathLength="100" strokeDasharray=".28 1.72" />
                    <circle cx="60" cy="60" r="45" data-errors={!!errors} />
                    {!!ok && (
                      <circle
                        cx="60"
                        cy="60"
                        r="45"
                        pathLength="100"
                        strokeDasharray={`${rate} 100`}
                      />
                    )}
                  </svg>
                  <b>{calls ? `${Number(rate.toFixed(1))}%` : "—"}</b>
                </div>
                <dl>
                  <div>
                    <dt>Successful</dt>
                    <dd>{ok.toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt>Failed</dt>
                    <dd>{errors.toLocaleString()}</dd>
                  </div>
                  <div>
                    <dt>Avg. call</dt>
                    <dd>{calls ? formatMs(total("duration") / calls) : "—"}</dd>
                  </div>
                </dl>
              </div>
            </section>
            <section className="tsr-panel tsr-tools">
              <h3>
                <Terminal size={16} />
                Most used tools <small>Share of calls</small>
              </h3>
              {tools.map((t) => (
                <div key={t.tool}>
                  <code title={t.tool}>{t.tool}</code>
                  <span>{((100 * t.calls) / calls).toFixed(1)}%</span>
                  <b>{t.calls.toLocaleString()}</b>
                  <div>
                    <i style={{ width: `${(100 * t.calls) / calls}%` }} />
                  </div>
                </div>
              ))}
              {!calls && <p>No tool calls in this period</p>}
            </section>
          </div>
        </>
      )}
      {s && (
        <section className="tsr-totals tsr-panel">
          <h3>
            <Layers size={16} />
            All matching sessions <small>All time</small>
          </h3>
          <div className="tsr-summary">
            <div>
              <b>{s.total.toLocaleString()}</b>
              <span> sessions</span>
            </div>
            <div>
              <div className="tsr-track">
                {groups.map(
                  ([name, count]) =>
                    count > 0 && <i key={name} data-group={name} style={{ flex: count }} />,
                )}
              </div>
              <div className="tsr-key">
                {groups.map(([name, count]) => (
                  <span
                    data-group={name}
                    key={name}
                    title={name === "Other" ? "Paused, timed out or ready to resume" : name}
                  >
                    {count} {name}
                  </span>
                ))}
              </div>
            </div>
          </div>
          <dl>
            {(
              [
                ["Devices", s.devices],
                ["Calls", s.calls],
                ["Commands", s.commands],
                ["Failed", s.errors],
                ["Call time", formatMs(s.duration)],
              ] as const
            ).map(([key, v]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{v.toLocaleString()}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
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
    <details className="ts-cost">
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
        <strong>{rows.length}</strong>
        <small>Tools</small>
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

/** Only show alternatives. The selected session already has a live header and timeline. */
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
  const others = tasks.filter((t) => t.id !== selected);
  if (!others.length) return null;
  return (
    <div className="ts-air">
      <HaloBadge live={mode !== "off"}>{mode === "off" ? "Polling" : "Open sessions"}</HaloBadge>
      <ScrollArea orientation="horizontal" className="ts-deck-scroll">
        <div className="ts-deck">
          {others.map((t) => (
            <button type="button" key={t.id} title={t.title} onClick={() => select(t.id)}>
              <code>#{t.id.slice(0, 8)}</code>
              <strong dir="auto">
                <SessionTitle text={t.title} />
              </strong>
              {t.pendingCount ? (
                <span className="sc-pending">{t.pendingCount} awaiting reply</span>
              ) : t.running ? (
                <span>{t.running} running</span>
              ) : (
                <span>{t.calls} calls</span>
              )}
              <ChevronRight size={14} />
            </button>
          ))}
        </div>
      </ScrollArea>
    </div>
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
function Instant({ ts, hideDate }: { ts: number; hideDate?: boolean }) {
  return (
    <time dateTime={new Date(ts).toISOString()} title={displayDateTime(ts)}>
      {!hideDate && <span>{localDate.format(ts)}</span>} {localTime.format(ts)}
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
  const label = task.state === "finished" ? "Ended" : "Last closed";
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
      {!live && (
        <div className="ts-bookend">
          <span>
            <Flag />
            {label}
          </span>
          <Instant ts={stop} hideDate={localDate.format(task.created) === localDate.format(stop)} />
        </div>
      )}
      {gap > 0 && (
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
      )}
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
