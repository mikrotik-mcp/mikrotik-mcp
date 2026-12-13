import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownWideNarrow,
  ArrowUpWideNarrow,
  Copy,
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
import { api, withToken } from "./api";
import { buildPattern, findMatches } from "./find-pattern";
import type { FindOptions } from "./find-pattern";
import { SearchInput, Checkbox, DetailList, RowDrawer } from "./kit";
import {
  MonitorButton,
  MonitorEmpty,
  MonitorPanel,
  MonitorSearch,
  MonitorSelect,
  PageIntro,
} from "./monitoring-ui";
import {
  activity,
  matchesEntry,
  appendEarlier,
  levels,
  matchLogs,
  mergeLogs,
  followLogs,
} from "./logs-lib";
import type { BufferState, LogRow, Snapshot } from "./logs-lib";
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
  useEffect(() => () => history.current?.abort(), [selected]);
  const earlier = selected.filter((name) => {
    const source = workspace.data.get(name);
    return source?.older && !source.error && source.rows.length;
  });
  async function loadEarlier() {
    if (loading || !earlier.length) return;
    const controller = new AbortController();
    history.current = controller;
    setLoading(true);
    const { signal } = controller;
    const read = async (device: string) => {
      const before = workspace.data.get(device)?.rows.at(-1)?.id;
      if (!before) return;
      const result = await api<Snapshot>(
        `/api/logs?device=${encodeURIComponent(device)}&before=${encodeURIComponent(before)}`,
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

  const [paused, pause] = useState(false);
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
        withToken(`/api/logs/live?device=${encodeURIComponent(device)}`),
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
    pause,
    reload: () => retry((n) => n + 1),
  };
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
    pause,
    reload,
  } = useSources();
  const [routerQuery, findRouter] = useState("");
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
  const [slice, focusSlice] = useState<number | null>(null);
  const bins = useMemo(() => activity(all, last), [all, last]);
  const peak = Math.max(1, ...bins.map((bin) => bin.total));
  const sum = (key: "warning" | "error" | "total") => bins.reduce((count, b) => count + b[key], 0);
  const base = useMemo(() => {
    const since = Number(windowMinutes) ? last - Number(windowMinutes) * 60000 : 0;
    const rows = matchLogs(
      slice === null
        ? all
        : all.filter(
            (row) =>
              row.timestamp !== null && row.timestamp >= slice && row.timestamp < slice + 5000,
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
  const status = !selected.length
    ? "No routers selected"
    : paused
      ? "Paused"
      : problems
        ? `${problems} unavailable`
        : healthy < selected.length
          ? "Connecting"
          : "Live";
  return (
    <div className="log-view">
      <PageIntro
        small
        live={status === "Live"}
        tone={
          paused || !selected.length ? "default" : problems ? "warn" : healthy ? "good" : "brand"
        }
        title={status}
        lead={`${healthy} of ${selected.length} routers · WebSocket${last ? ` · Updated ${clock.format(last)}` : ""}`}
        controls={
          <>
            <MonitorButton
              icon={paused ? <Play /> : <Pause />}
              variant={paused ? "primary" : "glass"}
              disabled={!selected.length}
              onClick={() => pause(!paused)}
            >
              {paused ? "Resume" : "Pause"}
            </MonitorButton>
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
      {all.length > 0 && bins[59]!.time > 0 && (
        <div className="log-activity">
          <div className="log-tally">
            <span>Activity · 5 min</span>
            <strong>
              {sum("total").toLocaleString()}{" "}
              <small>{sum("total") === 1 ? "event" : "events"}</small>
            </strong>
            <div>
              <span data-level="warning">
                {sum("warning")} {sum("warning") === 1 ? "warning" : "warnings"}
              </span>{" "}
              <span data-level="error">
                {sum("error")} {sum("error") === 1 ? "error" : "errors"}
              </span>
            </div>
          </div>
          <div className="log-track">
            <div
              className="log-bars"
              role="group"
              aria-label="Buffered events by router time, five seconds per bar"
            >
              {bins.map((bin) => {
                const label = `${clock.format(bin.time)} – ${clock.format(bin.time + 5000)} · ${bin.total} events · ${bin.warning} warnings · ${bin.error} errors`;
                return (
                  <button
                    key={bin.time}
                    type="button"
                    disabled={!bin.total}
                    title={label}
                    aria-label={label}
                    aria-pressed={slice === bin.time}
                    onClick={() => focusSlice(slice === bin.time ? null : bin.time)}
                  >
                    {(["error", "warning", "normal"] as const).map(
                      (key) =>
                        bin[key] > 0 && (
                          <i
                            key={key}
                            data-kind={key}
                            style={{ height: `${(100 * bin[key]) / peak}%` }}
                          />
                        ),
                    )}
                  </button>
                );
              })}
            </div>
            <div className="log-axis">
              <span>{clock.format(bins[0]!.time)}</span>
              <span>
                {slice === null
                  ? "Select a bar to isolate 5s"
                  : `Showing 5s · ${clock.format(slice)}`}
              </span>
              <span>{clock.format(bins[59]!.time + 5000)}</span>
            </div>
          </div>
        </div>
      )}
      <div className="log-workspace">
        <MonitorPanel
          title="Routers"
          flush
          extra={
            <MonitorButton
              size="sm"
              variant="ghost"
              aria-label="Reload routers"
              title="Reload routers"
              icon={<RefreshCw />}
              onClick={reload}
            />
          }
        >
          <div className="log-sources">
            {routers.length > 5 && (
              <MonitorSearch
                label="Find a router"
                placeholder="Find router"
                value={routerQuery}
                onChange={findRouter}
              />
            )}
            <div className="log-picker">
              <span>{selected.length} selected</span>
              <button onClick={() => select(routers)}>All</button>
              <button onClick={() => select([])}>None</button>
            </div>
            <div className="log-choices">
              {routers
                .filter((name) => name.toLowerCase().includes(routerQuery.trim().toLowerCase()))
                .map((name) => {
                  const active = selected.includes(name);
                  const source = data.get(name);
                  const recent = source?.rows.slice(0, 24).reverse() ?? [];
                  return (
                    <label className="log-source" key={name} data-on={active}>
                      <Checkbox
                        checked={active}
                        onCheckedChange={() => toggle(name)}
                        aria-label={name}
                      />
                      <strong title={name}>{name}</strong>
                      {active && (
                        <small>
                          {source?.error
                            ? "Offline"
                            : source?.updated
                              ? source.rows.length
                              : paused
                                ? "Paused"
                                : "…"}
                        </small>
                      )}
                      {active && recent.length > 0 && (
                        <span
                          className="log-pulse"
                          aria-label="Recent severity, newest on the right"
                          title="Last 24 messages · newest on the right"
                        >
                          {recent.map((r) => (
                            <i key={r.key} data-level={r.level} />
                          ))}
                        </span>
                      )}
                      {active && source?.error && (
                        <span className="log-failure">
                          {source.error}
                          {source.updated ? ` Last success ${clock.format(source.updated)}.` : ""}
                        </span>
                      )}
                      {active && source?.historyError && (
                        <span className="log-failure">{source.historyError}</span>
                      )}
                      {active && source?.gap && (
                        <span className="log-failure">
                          Buffer changed. Some messages may be missing.
                        </span>
                      )}
                    </label>
                  );
                })}
            </div>
          </div>
        </MonitorPanel>
        <MonitorPanel
          flush
          title="Router messages"
          extra={
            <div className="flex flex-wrap items-center justify-end gap-2">
              {(earlier.length > 0 || loading) && (
                <MonitorButton
                  size="sm"
                  icon={<History />}
                  onClick={loadEarlier}
                  disabled={loading}
                  title="Fetch up to 200 earlier entries per selected router"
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
              {slice !== null && (
                <MonitorButton size="sm" icon={<X />} onClick={() => focusSlice(null)}>
                  {clock.format(slice)}
                </MonitorButton>
              )}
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
              key={JSON.stringify([selected, query, topic, level, windowMinutes, starred, reverse])}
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
              { label: "Router time", value: current.time },
              {
                label: "Local time",
                value:
                  current.timestamp === null
                    ? "Unavailable"
                    : new Date(current.timestamp).toLocaleString(),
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
  matches,
  stars,
  pattern,
  active,
  anchor,
  current,
  toggleStar,
  selectRow,
}: {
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
    if (selected.current) {
      const list = selected.current.parentElement!;
      const box = selected.current.getBoundingClientRect(),
        bounds = list.getBoundingClientRect();
      if (box.top < bounds.top + 36 || box.bottom > bounds.bottom)
        list.scrollTop += box.top - bounds.top - list.clientHeight / 2;
    }
  }, [anchor, pattern]);
  return (
    <div className="log-list">
      <div className="log-columns monitor-thead">
        <span>Time · local</span>
        <span>Router</span>
        <span>Level</span>
        <span>Message</span>
      </div>
      {matches.slice(0, count).map((row) => (
        <div
          key={row.key}
          className="log-item"
          data-hit={active === row.key || undefined}
          ref={active === row.key ? selected : null}
        >
          <button
            className="log-columns monitor-row"
            data-selected={current === row || undefined}
            onClick={() => selectRow(row.key)}
          >
            <span className="log-time">
              {row.timestamp === null ? row.time : clock.format(row.timestamp)}
              <small>{row.timestamp === null ? "Router time" : date.format(row.timestamp)}</small>
            </span>
            <span className="log-device" title={row.device}>
              {highlighted(row.device, pattern)}
            </span>
            <span className="log-level" data-level={row.level}>
              {highlighted(row.level, pattern)}
            </span>
            <span className="log-message">
              <small>
                {highlighted(
                  row.topics.filter((t) => !levels.some((l) => l === t)).join(" · "),
                  pattern,
                )}
              </small>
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
    </div>
  );
}
