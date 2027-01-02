import { displayDateTime, displayDatesInText } from "../../lib/display-date";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownWideNarrow,
  ArrowUpWideNarrow,
  Copy,
  Terminal,
  TriangleAlert,
  OctagonAlert,
  Info,
  Bug,
  ChevronsDownUp,
  ChevronsUpDown,
  ChevronDown,
  ChevronUp,
  Filter,
  X,
  Download,
  History,
  Pause,
  Play,
  RefreshCw,
  ScrollText,
  Star,
} from "lucide-react";
import { api, withToken } from "../../services/api";
import { logReader, readerPaused, setLogPause, useLogPlayback } from "./log-playback";
import { buildPattern, findMatches } from "../../lib/find-pattern";
import type { FindOptions } from "../../lib/find-pattern";
import { SearchInput, DetailList, RowDrawer } from "../../kit";
import {
  MonitorButton,
  MonitorEmpty,
  MonitorPanel,
  MonitorSelect,
  PageIntro,
} from "../../components/monitoring-ui";
import { matchesEntry, appendEarlier, levels, matchLogs, mergeLogs, followLogs } from "./logs-lib";
import type { BufferState, LogRow, Snapshot, LogRange } from "./logs-lib";
import { LogTimeline, traceColor } from "./log-timeline";
import { ScrollArea } from "@/components/ui/scroll-area";
import "./logs.css";

interface Sources {
  routers: string[];
  defaultRouter?: string;
}
const clock = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
const date = new Intl.DateTimeFormat("en-GB", { month: "short", day: "numeric" });
const symbols = {
  warning: TriangleAlert,
  error: OctagonAlert,
  critical: OctagonAlert,
  info: Info,
  debug: Bug,
  other: Info,
};
function LogLevel({ row, pattern }: { row: LogRow; pattern: RegExp | null }) {
  const Icon = symbols[row.level];
  return (
    <span className="log-level" data-level={row.level}>
      <Icon size={13} />
      {highlighted(row.level, pattern)}
    </span>
  );
}
const windows = [
  { value: "0", label: "All times" },
  { value: "5", label: "Last 5 min" },
  { value: "15", label: "Last 15 min" },
  { value: "60", label: "Last hour" },
  { value: "1440", label: "Last 24 hours" },
];
function download(rows: LogRow[]) {
  const file = new Blob(
    [
      `${rows
        .map(({ device, id, time, timestamp, topics, level, message }) =>
          JSON.stringify({
            device,
            id,
            routerTime: time,
            utc: timestamp === null ? null : new Date(timestamp).toISOString(),
            topics,
            level,
            message,
          }),
        )
        .join("\n")}\n`,
    ],
    { type: "application/x-ndjson" },
  );
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = `routeros-logs-${new Date().toISOString().slice(0, 10)}.ndjson`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function highlighted(message: string, pattern: RegExp | null) {
  if (!pattern) return message;
  const marks = findMatches(message, pattern, 500);
  if (!marks.length) return message;
  let start = 0;
  const result = [];
  for (const [a, b] of marks) {
    result.push(message.slice(start, a), <mark key={a}>{message.slice(a, b)}</mark>);
    start = b;
  }
  return [...result, message.slice(start)];
}

interface Workspace {
  selected: string[];
  data: Map<string, BufferState>;
  stars: Set<string>;
  detail: string;
}

/** Never retain stars or an open message after losing access or evicting a row. */
function retain(old: Workspace, data: Workspace["data"], selected = old.selected) {
  if (!old.stars.size && !old.detail) return { ...old, data, selected };
  const keys = new Set([...data.values()].flatMap((source) => source.rows.map((row) => row.key)));
  return {
    selected,
    data,
    stars: new Set([...old.stars].filter((key) => keys.has(key))),
    detail: keys.has(old.detail) ? old.detail : "",
  };
}

function denied(err: Error) {
  return "status" in err && (err.status === 401 || err.status === 403);
}

/** Stop streams on navigation, pause and source changes. */
function useSources() {
  const [catalog, setCatalog] = useState<Sources>();
  const [error, setError] = useState("");
  const [workspace, update] = useState<Workspace>(() => ({
    selected: [],
    data: new Map(),
    stars: new Set(),
    detail: "",
  }));
  const { selected } = workspace;
  const select = useCallback((pick: string[] | ((names: string[]) => string[])) => {
    update((old) => {
      const names = typeof pick === "function" ? pick(old.selected) : pick;
      return retain(old, new Map([...old.data].filter(([name]) => names.includes(name))), names);
    });
  }, []);
  const open = (detail: string) => update((old) => ({ ...old, detail }));
  const toggleStar = (key: string) =>
    update((old) => {
      const stars = new Set(old.stars);
      if (stars.has(key)) stars.delete(key);
      else stars.add(key);
      return { ...old, stars };
    });
  const history = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const { paused, pending, failure } = useLogPlayback();
  useEffect(() => () => history.current?.abort(), [selected, paused]);
  const earlier = selected.filter((name) => {
    const source = workspace.data.get(name);
    return source?.older && !source.error && source.rows.length;
  });
  async function loadEarlier() {
    if (paused || loading || !earlier.length) return;
    const controller = new AbortController();
    history.current = controller;
    setLoading(true);
    const { signal } = controller;
    const read = async (device: string) => {
      const before = workspace.data.get(device)?.rows.at(-1)?.id;
      if (!before) return;
      const result = await api<Snapshot>(
        `/api/logs?device=${encodeURIComponent(device)}&reader=${logReader}&before=${encodeURIComponent(before)}`,
        signal,
      ).catch((err: Error) => err);
      if (signal.aborted) return;
      update((old) => {
        const prior = old.data.get(device);
        if (!prior || prior.rows.at(-1)?.id !== before) return old;
        let next: BufferState;
        if (result instanceof Error) {
          next = denied(result)
            ? { rows: [], error: result.message }
            : { ...prior, historyError: result.message };
        } else next = appendEarlier(device, prior, result);
        return retain(old, new Map(old.data).set(device, next));
      });
    };
    try {
      for (let i = 0; i < earlier.length && !signal.aborted; i += 4)
        await Promise.all(earlier.slice(i, i + 4).map(read));
    } finally {
      if (history.current === controller) {
        history.current = null;
        setLoading(false);
      }
    }
  }

  const [reload, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void api<Sources>("/api/logs/routers", signal).then(
      (list) => {
        if (signal.aborted) return;
        setCatalog(list);
        setError("");
        select((previous) =>
          (reload === 0 || !previous.length) && list.defaultRouter
            ? [list.defaultRouter]
            : previous.filter((name) => list.routers.includes(name)),
        );
      },
      (err) => {
        if (!signal.aborted) {
          if (err.status === 401 || err.status === 403) select([]);
          setError(err.message);
        }
      },
    );
    return () => controller.abort();
  }, [reload, select]);
  // Adding a router must not reconnect the streams that are already open.
  const streams = useRef(new Map<string, () => void>());
  useEffect(() => {
    const active = streams.current;
    return () => {
      active.forEach((stop) => stop());
      active.clear();
    };
  }, [reload]);
  useEffect(() => {
    const active = streams.current;
    const wanted = paused || error ? [] : selected;
    for (const [name, stop] of active)
      if (!wanted.includes(name)) {
        stop();
        active.delete(name);
      }
    for (const device of wanted) {
      if (active.has(device)) continue;
      update((old) => {
        const prior = old.data.get(device);
        if (!prior) return old;
        return {
          ...old,
          data: new Map(old.data).set(device, { ...prior, error: undefined, updated: undefined }),
        };
      });
      const url = new URL(
        withToken(`/api/logs/live?device=${encodeURIComponent(device)}&reader=${logReader}`),
        location.href,
      );
      url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
      active.set(
        device,
        followLogs(
          () => new WebSocket(url),
          (result) => {
            const now = Date.now();
            update((old) => {
              if (!old.selected.includes(device)) return old;
              const prior = old.data.get(device);
              const next =
                result.type === "error"
                  ? {
                      ...(result.clear ? { rows: [] } : (prior ?? { rows: [] })),
                      error: result.message,
                    }
                  : mergeLogs(device, prior, result, now, result.type === "append");
              return retain(old, new Map(old.data).set(device, next));
            });
          },
          readerPaused,
        ),
      );
    }
  }, [selected, paused, error, reload]);
  return {
    catalog,
    error,
    ...workspace,
    loading,
    loadEarlier,
    earlier,
    select,
    toggleStar,
    open,

    paused,
    pending,
    failure,
    reload: () => retry((n) => n + 1),
  };
}

const MAX_HIGHLIGHTS = 12;

/** Keep a burst of packets from lighting up the entire scrollback. */
function trimHighlights(list: HTMLElement, incoming: number) {
  const effects = list.getAnimations({ subtree: true });
  // Each tint owns its sweep. Avoid touching focus, selection or other controls.
  const tints = effects.filter((effect) => effect.id === "log-tint");
  const surplus = tints.length + incoming - MAX_HIGHLIGHTS;
  if (surplus <= 0) return;
  for (const effect of tints.slice(0, surplus)) {
    const target = (effect.effect as KeyframeEffect | null)?.target;
    if (target instanceof Element) {
      target.getAnimations({ subtree: true }).forEach((animation) => animation.cancel());
    }
  }
}

/** Watch the stream above LogList so filtering or remounting it cannot replay arrivals. */
function useMessageMotion(data: Map<string, BufferState>, matches: LogRow[]) {
  const viewport = useRef<HTMLDivElement>(null);
  const previous = useRef(data);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = data;
    const list = viewport.current;
    if (!list || !list.animate || before === data || document.hidden) return;
    const fresh = new Set<LogRow>();
    for (const [device, { arrivals }] of data) {
      if (arrivals && before.get(device)?.arrivals !== arrivals)
        for (const row of arrivals) fresh.add(row);
    }
    if (!fresh.size) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const bounds = list.getBoundingClientRect();
    const atTop = list.scrollTop === 0;
    // Finish geometry reads before starting any animation, including on a busy router.
    const visible = [];
    for (const [i, item] of list.querySelectorAll<HTMLElement>(".log-item").entries()) {
      const row = matches[i];
      if (!row) break;
      if ((!atTop || reduced) && !fresh.has(row)) continue;
      const rect = item.getBoundingClientRect();
      if (rect.top >= bounds.bottom) break;
      if (rect.bottom > bounds.top) visible.push({ item, row });
    }
    const incoming = visible.filter(({ row }) => fresh.has(row)).length;
    if (!incoming) return;
    trimHighlights(list, incoming);
    let order = 0;
    for (const { item, row } of visible) {
      if (order >= MAX_HIGHLIGHTS) break;
      if (fresh.has(row)) {
        const delay = reduced ? 0 : Math.min(order, 5) * 44;
        order++;
        const glow = item.querySelector(".log-arrival");
        glow?.animate([{ opacity: 1, offset: 0 }, { opacity: 1, offset: 0.46 }, { opacity: 0 }], {
          id: "log-tint",
          duration: 1420,
          delay,
        });
        if (!reduced) {
          glow?.firstElementChild?.animate(
            [
              { transform: "translateX(-100%)", opacity: 0 },
              { opacity: 1, offset: 0.24 },
              { transform: "translateX(300%)", opacity: 0 },
            ],
            { duration: 920, delay, easing: "cubic-bezier(.16,.53,.42,1)" },
          );
          item.animate(
            [
              { opacity: 0.42, transform: "translateY(-7px)" },
              { opacity: 1, transform: "translateY(0)" },
            ],
            { duration: 320, delay, fill: "backwards", easing: "cubic-bezier(.16,1,.3,1)" },
          );
        }
      } else if (order && !item.getAnimations().length) {
        item.animate([{ transform: "translateY(-9px)" }, { transform: "translateY(0)" }], {
          duration: 280,
          easing: "cubic-bezier(.16,1,.3,1)",
        });
      }
    }
  }, [data, matches]);
  return viewport;
}

export function LogsView() {
  const {
    catalog,
    error,
    selected,
    select,
    data,
    loading,
    loadEarlier,
    earlier,
    stars,
    detail,
    open,
    toggleStar,

    paused,
    pending,
    failure,
    reload,
  } = useSources();
  const [previewKey, preview] = useState("");
  const [compact, condense] = useState(false);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<FindOptions>({
    matchCase: false,
    words: false,
    regex: false,
  });
  const [filter, setFilter] = useState(true);
  const [anchor, jump] = useState("");
  const field = useRef<HTMLDivElement>(null);
  const search = (value: string) => {
    jump("");
    setQuery(value);
  };
  const pattern = useMemo(() => buildPattern(query, options), [query, options]);
  const regex = pattern === "invalid" ? null : pattern;
  useEffect(() => {
    function focus(event: KeyboardEvent) {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "f" &&
        !event.altKey &&
        !detail
      ) {
        const input = field.current?.querySelector("input");
        if (!input) return;
        event.preventDefault();
        input.focus();
        input.select();
      }
    }
    window.addEventListener("keydown", focus);
    return () => window.removeEventListener("keydown", focus);
  }, [detail]);
  const [topic, setTopic] = useState("");
  const [level, setLevel] = useState("");
  const [windowMinutes, setWindow] = useState("0");
  const [reverse, flip] = useState(false);
  const [starred, onlyStars] = useState(false);
  const [copy, setCopy] = useState("");
  const routers = catalog?.routers ?? [];
  const sources = selected.map((name) => data.get(name));
  const healthy = sources.filter((s) => s?.updated && !s.error).length;
  const problems = sources.filter((s) => s?.error).length;
  const last = Math.max(0, ...sources.map((s) => s?.updated ?? 0));
  const all = useMemo(
    () => selected.flatMap((name) => data.get(name)?.rows ?? []),
    [data, selected],
  );
  const topics = useMemo(() => Array.from(new Set(all.flatMap((row) => row.topics))).sort(), [all]);
  const [slice, focusSlice] = useState<LogRange | null>(null);
  const base = useMemo(() => {
    const since = Number(windowMinutes) ? last - Number(windowMinutes) * 60000 : 0;
    const rows = matchLogs(
      slice === null
        ? all
        : all.filter(
            (row) =>
              row.timestamp !== null && row.timestamp >= slice.start && row.timestamp < slice.end,
          ),
      { query: "", level, topic, since, starred },
      stars,
    );
    return reverse ? rows.reverse() : rows;
  }, [all, slice, level, topic, last, windowMinutes, reverse, starred, stars]);
  const hits = useMemo(
    () => (regex ? base.filter((row) => matchesEntry(row, regex)) : []),
    [base, regex],
  );
  const matches = filter && query ? hits : base;
  const viewport = useMessageMotion(data, matches);
  const position = Math.max(
    0,
    hits.findIndex((row) => row.key === anchor),
  );
  const active = hits[position]?.key;
  const step = (delta: number) => {
    if (hits.length) jump(hits[(position + delta + hits.length) % hits.length]!.key);
  };
  const at = matches.findIndex((row) => row.key === detail);
  const current = matches[at];
  const filtered = Boolean(
    slice !== null || query || topic || level || starred || windowMinutes !== "0",
  );
  const clear = () => {
    focusSlice(null);
    search("");
    setTopic("");
    setLevel("");
    onlyStars(false);
    setWindow("0");
  };
  const selectRow = (key: string) => {
    setCopy("");
    open(key);
  };
  const toggle = (name: string) =>
    select((old) => (old.includes(name) ? old.filter((n) => n !== name) : [...old, name]));
  const retry = (
    <MonitorButton icon={<RefreshCw />} onClick={reload}>
      Reload routers
    </MonitorButton>
  );
  if (error || !catalog || !routers.length)
    return (
      <>
        <PageIntro />
        <MonitorEmpty
          icon={<ScrollText />}
          title={error || (!catalog ? "Loading routers…" : "No routers available")}
          action={catalog || error ? retry : undefined}
        >
          {catalog && !error ? "Check the Logs module, router status and access scope." : null}
        </MonitorEmpty>
      </>
    );
  const status = paused
    ? pending
      ? "Updating…"
      : failure
        ? "Stopped locally"
        : "Paused"
    : !selected.length
      ? "No routers selected"
      : problems
        ? `${problems} unavailable`
        : healthy < selected.length
          ? "Connecting"
          : "Live";
  return (
    <div className="log-view" data-compact={compact}>
      <PageIntro
        small
        live={status === "Live"}
        tone={
          paused || !selected.length ? "default" : problems ? "warn" : healthy ? "good" : "brand"
        }
        title={status}
        lead={
          paused
            ? failure ||
              (pending
                ? "Waiting for server"
                : `Log reads stopped${last ? ` · Last update ${clock.format(last)}` : ""}`)
            : `${healthy}/${selected.length} connected${last ? ` · Updated ${clock.format(last)}` : ""}`
        }
        controls={
          <>
            <MonitorButton
              icon={compact ? <ChevronsUpDown /> : <ChevronsDownUp />}
              aria-pressed={compact}
              onClick={() => condense(!compact)}
              title="Toggle compact traces and rows"
            >
              {compact ? "Expand" : "Compact"}
            </MonitorButton>
            <MonitorButton
              icon={paused ? <Play /> : <Pause />}
              variant={paused ? "primary" : "glass"}
              disabled={pending || (!paused && !selected.length)}
              title={
                paused
                  ? "Resume log reads in this browser"
                  : "Stop live and history reads in all tabs of this browser"
              }
              onClick={() => void setLogPause(!paused)}
            >
              {paused ? "Resume" : "Pause"}
            </MonitorButton>
            {failure && (
              <MonitorButton onClick={() => void setLogPause(true)}>Retry pause</MonitorButton>
            )}
            <MonitorButton
              icon={<Download />}
              disabled={!matches.length || pattern === "invalid"}
              onClick={() => download(matches)}
              title="Download filtered logs as NDJSON"
            >
              Export {matches.length.toLocaleString()}
            </MonitorButton>
          </>
        }
      />
      <LogTimeline
        routers={routers}
        selected={selected}
        data={data}
        all={all}
        last={last}
        paused={paused}
        select={select}
        toggle={toggle}
        reload={reload}
        preview={previewKey ? (matches.find((row) => row.key === previewKey) ?? null) : null}
        range={slice}
        onRange={focusSlice}
      />
      <div className="log-workspace">
        <MonitorPanel
          flush
          title={
            <span className="log-stream-title">
              <Terminal size={16} />
              Stream
            </span>
          }
          extra={
            <div className="log-find-wrap">
              {" "}
              <div
                className="term-findb log-find"
                role="search"
                data-invalid={pattern === "invalid" || undefined}
              >
                <div ref={field} className="term-findb-f">
                  <SearchInput
                    size="sm"
                    mono
                    invalid={pattern === "invalid"}
                    value={query}
                    placeholder="Find in logs"
                    spellCheck={false}
                    label="Find in logs"
                    onChange={search}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        step(event.shiftKey ? -1 : 1);
                      }
                      if (event.key === "Escape") search("");
                    }}
                  />
                </div>
                <span
                  className="c"
                  title="Matching entries"
                  data-empty={(Boolean(query) && !hits.length) || undefined}
                >
                  {pattern === "invalid"
                    ? "bad pattern"
                    : `${hits.length ? position + 1 : 0} / ${hits.length}`}
                </span>
                {(
                  [
                    ["matchCase", "Aa", "Match case"],
                    ["words", "W", "Whole words"],
                    ["regex", ".*", "Regular expression"],
                  ] as const
                ).map(([name, label, title]) => (
                  <button
                    key={name}
                    type="button"
                    className="o"
                    title={title}
                    aria-label={title}
                    aria-pressed={options[name]}
                    onClick={() => {
                      jump("");
                      setOptions((old) => ({ ...old, [name]: !old[name] }));
                    }}
                  >
                    {label}
                  </button>
                ))}
                <button
                  type="button"
                  className="term-ib"
                  title="Show only matching entries"
                  aria-label="Show only matching entries"
                  aria-pressed={filter}
                  data-on={filter || undefined}
                  onClick={() => setFilter(!filter)}
                >
                  <Filter size={14} />
                </button>
                <button
                  type="button"
                  className="term-ib"
                  title="Previous (Shift+Enter)"
                  aria-label="Previous"
                  disabled={!hits.length}
                  onClick={() => step(-1)}
                >
                  <ChevronUp size={15} />
                </button>
                <button
                  type="button"
                  className="term-ib"
                  title="Next (Enter)"
                  aria-label="Next"
                  disabled={!hits.length}
                  onClick={() => step(1)}
                >
                  <ChevronDown size={15} />
                </button>
                <button
                  type="button"
                  className="term-ib"
                  title="Clear (Esc)"
                  aria-label="Clear search"
                  onClick={() => search("")}
                >
                  <X size={15} />
                </button>
              </div>
              {(earlier.length > 0 || loading) && (
                <MonitorButton
                  size="sm"
                  icon={<History />}
                  onClick={loadEarlier}
                  disabled={paused || loading}
                  title={
                    paused
                      ? "Resume to read earlier entries"
                      : "Fetch up to 200 earlier entries per selected router"
                  }
                >
                  {loading ? "Loading…" : "Load earlier"}
                </MonitorButton>
              )}
              <span className="log-count">
                {matches.length.toLocaleString()} of {all.length.toLocaleString()} entries
              </span>
            </div>
          }
        >
          <div className="log-filters">
            <div className="log-controls">
              <MonitorButton
                icon={<Star fill={starred ? "currentColor" : "none"} />}
                size="sm"
                aria-pressed={starred}
                variant={starred ? "primary" : "glass"}
                onClick={() => onlyStars(!starred)}
              >
                Starred {stars.size}
              </MonitorButton>
              <MonitorSelect
                label="Severity"
                value={level || "any"}
                onChange={(v) => setLevel(v === "any" ? "" : v)}
                options={[
                  { value: "any", label: "All levels" },
                  ...levels.map((value) => ({
                    value,
                    label: value[0]!.toUpperCase() + value.slice(1),
                  })),
                ]}
              />
              <MonitorSelect
                label="Topic"
                value={topic || "*"}
                onChange={(v) => setTopic(v === "*" ? "" : v)}
                options={[
                  { value: "*", label: "All topics" },
                  ...Array.from(new Set([...topics, ...(topic ? [topic] : [])])).map((value) => ({
                    value,
                    label: value,
                  })),
                ]}
              />
              <MonitorSelect
                label="Time range"
                value={windowMinutes}
                onChange={setWindow}
                options={windows}
              />
              {filtered && (
                <MonitorButton variant="ghost" size="sm" onClick={clear}>
                  Reset
                </MonitorButton>
              )}
              <MonitorButton
                className="ml-auto"
                size="sm"
                variant="ghost"
                icon={reverse ? <ArrowUpWideNarrow /> : <ArrowDownWideNarrow />}
                onClick={() => flip(!reverse)}
              >
                {reverse ? "Oldest first" : "Newest first"}
              </MonitorButton>
            </div>
          </div>
          {matches.length ? (
            <LogList
              viewport={viewport}
              key={JSON.stringify([selected, query, topic, level, windowMinutes, starred, reverse])}
              preview={preview}
              routers={routers}
              matches={matches}
              stars={stars}
              pattern={regex}
              active={active}
              anchor={anchor}
              current={current}
              toggleStar={toggleStar}
              selectRow={selectRow}
            />
          ) : (
            <MonitorEmpty
              icon={<ScrollText />}
              title={
                !selected.length
                  ? "Select a router"
                  : !all.length
                    ? paused
                      ? "Reading paused"
                      : problems === selected.length
                        ? "Routers unavailable"
                        : healthy
                          ? "No messages in the buffer"
                          : "Reading logs…"
                    : "No matching messages"
              }
              action={
                filtered && all.length ? (
                  <MonitorButton onClick={clear}>Reset filters</MonitorButton>
                ) : undefined
              }
            >
              {!selected.length
                ? "Select one or more routers to follow their logs."
                : problems && !healthy
                  ? "Check the router status and SSH access."
                  : null}
            </MonitorEmpty>
          )}
        </MonitorPanel>
      </div>
      {current && (
        <RowDrawer
          open
          onClose={() => open("")}
          title={current.device}
          label="Log details"
          rowKey={current.key}
          meta={current.topics.join(" · ")}
          nav={{
            index: at,
            total: matches.length,
            onPrev: at > 0 ? () => selectRow(matches[at - 1]!.key) : undefined,
            onNext: at < matches.length - 1 ? () => selectRow(matches[at + 1]!.key) : undefined,
          }}
        >
          <p className="log-body" dir="auto">
            {highlighted(current.message, regex)}
          </p>
          <DetailList
            items={[
              { label: "Router time", value: displayDatesInText(current.time) },
              {
                label: "Local time",
                value:
                  current.timestamp === null
                    ? "Unavailable"
                    : displayDateTime(new Date(current.timestamp)),
              },
              { label: "Entry ID", value: current.id, mono: true },
              { label: "Level", value: current.level },
            ]}
          />
          <div className="flex flex-wrap gap-2 py-4">
            <MonitorButton
              icon={<Copy />}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(current.message);
                  setCopy("Copied");
                } catch {
                  setCopy("Select the text to copy");
                }
              }}
            >
              {copy || "Copy message"}
            </MonitorButton>
            <MonitorButton onClick={() => toggleStar(current.key)}>
              {stars.has(current.key) ? "Unstar" : "Star"}
            </MonitorButton>
            <MonitorButton
              onClick={() => {
                select([current.device]);
                open("");
              }}
            >
              Only this router
            </MonitorButton>
          </div>
        </RowDrawer>
      )}
    </div>
  );
}

function LogList({
  viewport,
  preview,
  routers,
  matches,
  stars,
  pattern,
  active,
  anchor,
  current,
  toggleStar,
  selectRow,
}: {
  viewport: React.RefObject<HTMLDivElement | null>;
  preview: (key: string) => void;
  routers: string[];
  matches: LogRow[];
  stars: Set<string>;
  pattern: RegExp | null;
  active?: string;
  anchor: string;
  current: LogRow | undefined;
  toggleStar: (key: string) => void;
  selectRow: (key: string) => void;
}) {
  const [maxRows, show] = useState(100);
  const selected = useRef<HTMLDivElement>(null);
  const count = Math.max(maxRows, matches.findIndex((row) => row.key === active) + 1);
  useEffect(() => {
    const list = viewport.current;
    if (selected.current && list) {
      const box = selected.current.getBoundingClientRect(),
        bounds = list.getBoundingClientRect();
      if (box.top < bounds.top + 36 || box.bottom > bounds.bottom)
        list.scrollBy({ top: box.top - bounds.top - list.clientHeight / 2 });
    }
  }, [anchor, pattern, viewport]);
  return (
    <ScrollArea
      type="auto"
      className="log-list"
      viewportProps={{
        ref: viewport,
        role: "region",
        "aria-label": "Router messages",
        tabIndex: 0,
      }}
    >
      <div className="log-columns monitor-thead">
        <span>Local time</span>
        <span>Router</span>
        <span>Level</span>
        <span>Topic</span>
        <span>Message</span>
      </div>
      {matches.slice(0, count).map((row) => (
        <div
          key={row.key}
          className="log-item"
          onMouseEnter={() => preview(row.key)}
          onMouseLeave={() => preview("")}
          onFocus={() => preview(row.key)}
          onBlur={() => preview("")}
          style={traceColor(routers.indexOf(row.device))}
          data-hit={active === row.key || undefined}
          ref={active === row.key ? selected : null}
        >
          <span className="log-arrival" aria-hidden="true">
            <i />
          </span>
          <button
            className="log-columns monitor-row"
            data-selected={current === row || undefined}
            onClick={() => selectRow(row.key)}
          >
            <span className="log-time" title={displayDatesInText(row.time)}>
              {row.timestamp === null ? displayDatesInText(row.time) : clock.format(row.timestamp)}
              <small>{row.timestamp === null ? "Router time" : date.format(row.timestamp)}</small>
            </span>
            <span className="log-device" title={row.device}>
              {highlighted(row.device, pattern)}
            </span>
            <LogLevel row={row} pattern={pattern} />
            <span className="log-topic" title={row.topics.join(" · ")}>
              {highlighted(
                row.topics.filter((t) => !levels.some((l) => l === t)).join(" · ") || "—",
                pattern,
              )}
            </span>
            <span className="log-message">
              <span dir="auto">{highlighted(row.message, pattern)}</span>
            </span>
          </button>
          <button
            className="log-star"
            aria-label={stars.has(row.key) ? "Unstar message" : "Star message"}
            aria-pressed={stars.has(row.key)}
            onClick={() => toggleStar(row.key)}
          >
            <Star size={15} fill={stars.has(row.key) ? "currentColor" : "none"} />
          </button>
        </div>
      ))}
      {matches.length > count && (
        <div className="flex justify-center p-3">
          <MonitorButton onClick={() => show(count + 100)}>Show more</MonitorButton>
        </div>
      )}
    </ScrollArea>
  );
}
