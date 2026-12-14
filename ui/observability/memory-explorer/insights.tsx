import { useState } from "react";
import type { performanceReport, memoryErrors } from "../../../src/observability/memory-metrics";
import { RowMenu, RowMore, RowDrawer, DetailList, Field, NumberInput, TextInput } from "../kit";
import {
  MonitorButton,
  MonitorPanel,
  MonitorEmpty,
  MonitorNote,
  MonitorSelect,
  MonitorSwitch,
  MonitorSearch,
  MetricStrip,
  Metric,
  Segmented,
  formatMs,
} from "../monitoring-ui";
import {
  Bars,
  Period,
  Rows,
  Read,
  pct,
  date,
  useWorkspace,
  useAction,
  write,
  Confirm,
} from "./shared";

export function Performance() {
  const [tab, set] = useState("Tools");
  return (
    <Period hours>
      {(hours) => (
        <Read<ReturnType<typeof performanceReport>> route={`perf?hours=${hours}`}>
          {(r) => (
            <>
              <MetricStrip label="MCP performance">
                <Metric label="MCP calls" value={r.total_calls} />
                <Metric label="Tools used" value={r.by_tool.length} />
                <Metric
                  label="Failures"
                  tone={r.error_count ? "warn" : "default"}
                  value={r.error_count}
                />
              </MetricStrip>
              <Bars
                title="Calls per hour"
                items={r.timeline_buckets
                  .slice()
                  .reverse()
                  .map((b) => ({
                    label: b.hours_ago ? `${b.hours_ago}h ago` : "Last hour",
                    value: b.count,
                    hint: `${formatMs(b.avg_ms)} average`,
                  }))}
              />
              <MonitorPanel
                title="Call breakdown"
                extra={
                  <Segmented
                    value={tab}
                    onChange={set}
                    label="Breakdown"
                    options={["Tools", "Recent", "Turns"].map((value) => ({ value, label: value }))}
                  />
                }
              >
                {!r.total_calls ? (
                  <MonitorEmpty compact title="No calls in this window" />
                ) : (
                  <Rows>
                    {tab === "Tools" && <ToolBreakdown report={r} />}
                    {tab === "Recent" &&
                      r.recent.map((call, i) => (
                        <div key={i} className="mx-entry">
                          <div className="me-line">
                            <strong>{call.tool}</strong>
                            {formatMs(call.ms)} · {call.success ? "OK" : "Failed"}
                          </div>
                          <small>
                            {date(call.ts)} ·{" "}
                            {call.stages?.stages.join(" / ") ?? "No phase timings"}{" "}
                            {!call.success && call.stages
                              ? `· Stopped at ${call.stages.stopped}`
                              : ""}
                          </small>
                        </div>
                      ))}
                    {tab === "Turns" &&
                      r.turns.map((turn, i) => (
                        <div key={i} className="mx-entry">
                          <div className="me-line">
                            <strong>{date(turn.first_ts)}</strong>
                            {formatMs(turn.total_ms)} · {turn.n_errors} errors
                          </div>
                          <small>{turn.tools.join(" → ")}</small>
                          {turn.context && (
                            <p>
                              {turn.context.event_type} · {turn.context.content}
                            </p>
                          )}
                        </div>
                      ))}
                  </Rows>
                )}
              </MonitorPanel>
            </>
          )}
        </Read>
      )}
    </Period>
  );
}
function ToolBreakdown({ report }: { report: ReturnType<typeof performanceReport> }) {
  const [tool, open] = useState<string>();
  const selected = report.by_tool.find((row) => row.name === tool);
  const timings = ["avg", "p50", "p95", "p99", "max"] as const;
  return (
    <>
      <table className="mx-table">
        <thead>
          <tr>
            {["Tool", "Calls", "Avg", "p50", "p95", "p99", "Max", "Errors", ""].map((v) => (
              <th key={v}>{v}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {report.by_tool.map((row) => (
            <RowMenu
              key={row.name}
              title={row.name}
              row={row}
              onOpen={() => open(row.name)}
              copies={[{ label: "Tool", value: row.name }]}
            >
              <tr onClick={() => open(row.name)}>
                <th>
                  <MonitorButton size="sm" variant="ghost">
                    {row.name}
                  </MonitorButton>
                </th>
                <td>{row.count}</td>
                {timings.map((key) => (
                  <td key={key}>{formatMs(row[key])}</td>
                ))}
                <td>{row.errors}</td>
                <td>
                  <RowMore />
                </td>
              </tr>
            </RowMenu>
          ))}
        </tbody>
      </table>
      <RowDrawer
        open={!!selected}
        onClose={() => open(undefined)}
        label="Tool performance"
        title={selected?.name ?? ""}
        meta={`Last ${report.window_hours}h`}
        storageKey="memory-performance"
        rowKey={selected?.name}
      >
        {selected && (
          <>
            <DetailList
              items={[
                { label: "Calls", value: selected.count },
                { label: "Errors", value: selected.errors },
                ...timings.map((key) => ({ label: key, value: formatMs(selected[key]) })),
              ]}
            />
            {report.recent
              .filter((call) => call.tool === selected.name)
              .map((call, i) => (
                <div className="mx-entry" key={i}>
                  <strong>
                    {date(call.ts)} · {formatMs(call.ms)}
                  </strong>
                  <small>
                    {call.success ? "OK" : "Failed"} ·{" "}
                    {call.stages?.stages.join(" / ") ?? "No phase timings"}
                  </small>
                </div>
              ))}
          </>
        )}
      </RowDrawer>
    </>
  );
}
export function Errors() {
  return (
    <Read<ReturnType<typeof memoryErrors>> route="errors?hours=168">
      {(r) => (
        <MonitorPanel
          title="Errors · last 7 days"
          description={Object.entries(r.counts)
            .map(([k, n]) => `${k} (${n})`)
            .join(" · ")}
        >
          {r.errors.length ? (
            <Rows>
              {r.errors.map((e, i) => (
                <div className="mx-entry" key={i}>
                  <div className="me-line">
                    <strong>{e.component}</strong>
                    <small>{date(e.ts)}</small>
                  </div>
                  <p>{e.message}</p>
                  <small>{e.note}</small>
                </div>
              ))}
            </Rows>
          ) : (
            <MonitorEmpty compact title="No memory errors recorded" />
          )}
        </MonitorPanel>
      )}
    </Read>
  );
}
interface RankingReport {
  confidence: number;
  elapsed_ms?: number;
  mode?: string;
  fallback?: string;
  n_total_in_workspace: number;
  results: {
    ulid: string;
    tier: string;
    event_type: string;
    content: string;
    score?: number;
    bm25_score?: number;
    vec_score?: number;
    rerank?: number;
  }[];
}
function score(n?: number) {
  return typeof n === "number" ? n.toFixed(3) : "—";
}
export function Ranking() {
  const [query, set] = useState(""),
    [k, limit] = useState<number | null>(10),
    [rerank, toggle] = useState(false);
  const [report, show] = useState<RankingReport>();
  const { inspect } = useWorkspace();
  const { run, busy, feedback } = useAction();
  return (
    <MonitorPanel
      title="Recall"
      description="Inspect the ranking for one query across all active memories."
    >
      <div className="me-stack">
        <form
          className="mx-query"
          onSubmit={(event) => {
            event.preventDefault();
            show(undefined);
            void run(
              async () => show(await write<RankingReport>("recall", { query, top_k: k, rerank })),
              false,
            );
          }}
        >
          <Field label="Query">
            <TextInput
              value={query}
              onChange={set}
              placeholder="What should I check before an upgrade?"
              maxLength={500}
            />
          </Field>
          <Field label="Top K">
            <NumberInput value={k} min={1} max={50} onChange={limit} />
          </Field>
          <label className="me-actions">
            <MonitorSwitch label="Rerank" checked={rerank} onChange={toggle} />
            Rerank
          </label>
          <MonitorButton variant="primary" type="submit" disabled={!query.trim() || !k || busy}>
            {busy ? "Searching…" : "Run recall"}
          </MonitorButton>
        </form>
        {feedback}
        {report && (
          <>
            <MetricStrip label="Search results">
              <Metric
                label="Matches"
                value={report.results.length}
                hint={`${report.n_total_in_workspace} active memories`}
              />
              <Metric label="Confidence" value={pct(report.confidence)} />
              <Metric
                label="Search time"
                value={report.elapsed_ms === undefined ? "—" : formatMs(report.elapsed_ms)}
                hint={report.mode}
              />
            </MetricStrip>
            {report.fallback && <MonitorNote tone="warn">{report.fallback}</MonitorNote>}
            {report.results.length ? (
              <Rows>
                {report.results.map((r, i) => (
                  <MonitorButton
                    key={r.ulid}
                    className="mx-event"
                    variant="ghost"
                    onClick={() => inspect(r.ulid)}
                  >
                    <small>
                      #{i + 1} · {r.event_type} · {r.tier}
                    </small>
                    <span dir="auto">{r.content}</span>
                    <small>
                      Score {score(r.score)} · BM25 {score(r.bm25_score)} · Vector{" "}
                      {score(r.vec_score)} · Rerank {score(r.rerank)}
                    </small>
                  </MonitorButton>
                ))}
              </Rows>
            ) : (
              <MonitorEmpty title="No matches" compact />
            )}
          </>
        )}
      </div>
    </MonitorPanel>
  );
}

type Value = string | number | boolean;
interface Setting {
  key: string;
  section: string;
  tier: string;
  type: string;
  help: string;
  source: string;
  value: Value;
  choices?: string[];
  min?: number;
  max?: number;
}
interface Config {
  settings: Setting[];
  version: string;
}
export function Preferences() {
  const [advanced, toggle] = useState(false),
    [query, search] = useState("");
  return (
    <div className="me-stack">
      <div className="me-line">
        <MonitorSearch
          label="Filter preferences"
          placeholder="Find a setting…"
          value={query}
          onChange={search}
        />
        <label className="me-actions">
          <MonitorSwitch label="Show advanced" checked={advanced} onChange={toggle} />
          Show advanced
        </label>
      </div>
      <Read<Config> route="config">
        {(config) => {
          const entries = config.settings.filter(
            (s) =>
              (advanced || s.tier === "default") &&
              `${s.key} ${s.section}`.toLowerCase().includes(query.toLowerCase()),
          );
          return entries.length ? (
            [...new Set(entries.map((s) => s.section))].map((group) => (
              <MonitorPanel key={group} title={group}>
                {entries
                  .filter((s) => s.section === group)
                  .map((s) => (
                    <Preference key={`${s.key}:${s.value}`} setting={s} version={config.version} />
                  ))}
              </MonitorPanel>
            ))
          ) : (
            <MonitorEmpty title="No matching preferences" compact />
          );
        }}
      </Read>
    </div>
  );
}
function Preference({ setting: s, version }: { setting: Setting; version: string }) {
  const [value, set] = useState<Value | null>(s.value);
  const { busy, run, feedback } = useAction();
  const [confirm, ask] = useState(false);
  const key = s.key,
    label = key
      .replace("memory.", "")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/^./, (c) => c.toUpperCase());
  const store = async (reset: boolean) => {
    await write(reset ? "config_reset" : "config_set", {
      key,
      version,
      value: reset ? undefined : value,
    });
  };
  return (
    <div className="mx-entry">
      <div className="me-line">
        <div>
          <strong>{label}</strong>
          <small className="block">
            {key} · {s.help}
          </small>
        </div>
        <div className="me-actions">
          {s.type === "bool" ? (
            <MonitorSwitch label={label} checked={value === true} onChange={set} />
          ) : s.choices ? (
            <MonitorSelect
              label={label}
              value={String(value)}
              onChange={set}
              options={s.choices.map((choice) => ({ label: choice, value: choice }))}
            />
          ) : s.type === "str" ? (
            <TextInput label={label} value={String(value)} onChange={set} />
          ) : (
            <NumberInput
              label={label}
              min={s.min}
              max={s.max}
              step={s.type === "int" ? 1 : 0.01}
              value={value as number | null}
              onChange={set}
            />
          )}
          <MonitorButton
            size="sm"
            disabled={busy || s.value === value || value === null}
            onClick={() => {
              if (key.includes("allowCloud") && value === true) ask(true);
              else void run(() => store(false));
            }}
          >
            Save
          </MonitorButton>
          <MonitorButton
            size="sm"
            disabled={busy || s.source === "default"}
            onClick={() => run(() => store(true))}
          >
            Reset
          </MonitorButton>
        </div>
      </div>
      {feedback}
      {confirm && (
        <Confirm
          title="Enable cloud access"
          onCancel={() => ask(false)}
          onConfirm={() => store(false)}
        >
          {s.help}
        </Confirm>
      )}
    </div>
  );
}
