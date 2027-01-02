import { useState } from "react";
import { Play, ArrowRight, Search, X, Plus, Server, Router, Check } from "lucide-react";
import { querySchema, processRows } from "../../../../src/atlas/query";
import {
  Slider,
  Switch,
  CopyButton,
  Field,
  MultiSelect,
  Select,
  TextArea,
  TextInput,
} from "../../kit";
import {
  MonitorButton,
  MonitorNote,
  MonitorEmpty,
  StatusBadge,
} from "../../components/monitoring-ui";
import { JsonView, highlightJson } from "../../components/highlight";
import { RecordTable } from "../terminal/terminal-table";
import { atlasRead, options } from "./shared";
import type { Status } from "./shared";
type FleetResult = {
  results: { device: string; ok: boolean; skipped?: boolean; error?: string; value?: unknown }[];
};
function outcome(row: FleetResult["results"][number]) {
  return row.skipped ? "Skipped" : row.ok ? "Received" : "Failed";
}
function ReadState({ row }: { row: FleetResult["results"][number] }) {
  return (
    <StatusBadge tone={row.skipped ? "warn" : row.ok ? "good" : "bad"}>{outcome(row)}</StatusBadge>
  );
}
function Receipt({ value }: { value: unknown }) {
  const rows = Array.isArray(value)
    ? value
    : value && typeof value === "object" && "rows" in value
      ? value.rows
      : null;
  if (
    Array.isArray(rows) &&
    rows.length &&
    rows.every((r) => r && typeof r === "object" && !Array.isArray(r))
  ) {
    const output = rows
      .slice(0, 250)
      .map((row) =>
        Object.fromEntries(
          Object.entries(row).map(([field, cell]) => [
            field,
            typeof cell === "string" ? cell : (JSON.stringify(cell) ?? "—"),
          ]),
        ),
      );
    return (
      <>
        <RecordTable output={output} />
        {rows.length > output.length && (
          <small>Showing the first 250 rows. Narrow the source read to inspect more.</small>
        )}
      </>
    );
  }
  return <JsonView value={value} maxHeight={320} />;
}

const examples = [
  { name: "ether1", type: "ether", running: "true", mtu: 1500 },
  { name: "ether2", type: "ether", running: "false", mtu: 1500 },
  { name: "wg-home", type: "wireguard", running: "true", mtu: 1420 },
  { name: "vlan10", type: "vlan", running: "true", mtu: 1480 },
];

type Batch = FleetResult & { tool: string; time: number };
let latest: Batch | undefined;

export function ResultExplorer() {
  const [batch, setBatch] = useState(latest);
  const [search, setSearch] = useState("");
  const [state, setState] = useState("All");
  const [raw, setRaw] = useState(false);
  if (!batch)
    return (
      <section className="ax-inbox">
        <div>
          <span className="ax-kicker">No fleet read in this tab</span>
          <h3>Compare router responses</h3>
          <p>Run a read to compare results here. Reloading this tab clears the responses.</p>
          <MonitorButton
            onClick={() =>
              setBatch({
                tool: "Sample interfaces",
                time: 0,
                results: [
                  { device: "Sample A", ok: true, value: examples.slice(0, 2) },
                  { device: "Sample B", ok: true, value: examples.slice(2) },
                  {
                    device: "Sample C",
                    ok: false,
                    error: "Example of a router that did not respond.",
                  },
                ],
              })
            }
          >
            Explore sample results
          </MonitorButton>
        </div>
        <a href="#/parallel-execution">
          <Server />
          Choose a read <ArrowRight size={16} />
        </a>
        <a href="#/query-builder">
          <Search />
          Build a query <ArrowRight size={16} />
        </a>
      </section>
    );
  const counts = { All: batch.results.length, Received: 0, Failed: 0, Skipped: 0 };
  for (const row of batch.results) counts[outcome(row)]++;
  const matches = batch.results.filter(
    (r) =>
      (state === "All" || outcome(r) === state) &&
      JSON.stringify(r).toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <>
      <div className="ax-summary">
        <b>{batch.tool}</b>
        <span role="status">
          {batch.time
            ? new Date(batch.time).toLocaleTimeString()
            : "Sample data · no devices contacted"}{" "}
          · {matches.length} of {batch.results.length} routers
        </span>
        <MonitorButton
          size="sm"
          onClick={() => {
            latest = undefined;
            setBatch(undefined);
            setState("All");
            setSearch("");
          }}
        >
          Clear results
        </MonitorButton>
      </div>
      <div className="ax-counts" role="group" aria-label="Filter by read status">
        {Object.entries(counts).map(([label, count]) => (
          <button
            type="button"
            key={label}
            data-outcome={label}
            aria-pressed={state === label}
            onClick={() => setState(label)}
          >
            <span>{label}</span>
            <b>{count}</b>
            <div aria-hidden="true">
              {batch.results.map((r) => (
                <i key={r.device} data-on={label === "All" || outcome(r) === label} />
              ))}
            </div>
          </button>
        ))}
      </div>
      <div className="at-controls">
        <Field label="Search devices and values" className="at-wide">
          <TextInput icon={<Search size={16} />} value={search} onChange={setSearch} />
        </Field>
        <MonitorButton onClick={() => setRaw(!raw)}>
          {raw ? "Table view" : "JSON view"}
        </MonitorButton>
      </div>
      {!matches.length && (
        <MonitorEmpty
          compact
          title="No results match these filters"
          action={
            <MonitorButton
              size="sm"
              onClick={() => {
                setSearch("");
                setState("All");
              }}
            >
              Clear filters
            </MonitorButton>
          }
        />
      )}
      <div className="at-fleet">
        {matches.map((r) => (
          <article key={r.device}>
            <div className="ax-summary">
              <h3>{r.device}</h3>
              <ReadState row={r} />
            </div>
            <Receipt value={raw ? JSON.stringify(r, null, 2) : (r.error ?? r.value)} />
          </article>
        ))}
      </div>
    </>
  );
}

const initialQuery = {
  where: [] as { field: string; op: string; value: string }[],
  groupBy: "",
  aggregate: "",
  field: "",
  select: "",
  orderBy: "",
  direction: "desc",
  limit: "25",
};
export function buildQuery(q: typeof initialQuery) {
  const columns = q.select
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    where: q.where,
    groupBy: q.aggregate ? q.groupBy || undefined : undefined,
    aggregate: q.aggregate || undefined,
    field: q.aggregate && q.aggregate !== "count" ? q.field || undefined : undefined,
    select: columns.length ? columns : undefined,
    orderBy: q.orderBy || undefined,
    direction: q.direction,
    limit: Number(q.limit),
  };
}

function Preview({ draft }: { draft: typeof initialQuery }) {
  const body = buildQuery(draft);
  const parsed = querySchema.safeParse(body);
  const stages = [
    [
      "Filter",
      draft.where.length
        ? `${draft.where.length} ${draft.where.length === 1 ? "rule" : "rules"}`
        : "All rows",
    ],
    [
      "Group",
      draft.aggregate
        ? [draft.aggregate, draft.groupBy].filter(Boolean).join(" / ")
        : "No grouping",
    ],
    ["Sort", draft.orderBy ? `${draft.orderBy} ${draft.direction}` : "Original order"],
    ["Output", `${draft.limit} ${Number(draft.limit) === 1 ? "row" : "rows"} max`],
  ];
  function sample() {
    if (!parsed.success)
      return <p>Check {parsed.error.issues[0]?.path.join(".")} before running.</p>;
    try {
      const output = processRows(examples, parsed.data);
      if (!output.rows.length || !Object.keys(output.rows[0]).length)
        return <p>No matching sample data. Your device may have other fields.</p>;
      return <Receipt value={output} />;
    } catch {
      return <p>The sample has name, type, running and mtu fields. Try a matching column.</p>;
    }
  }
  return (
    <div className="ax-preview">
      <div className="ax-stages">
        {stages.map(([label, value], i) => (
          <div key={label}>
            <small className="ax-kicker">
              0{i + 1} / {label}
            </small>
            <b>{value}</b>
          </div>
        ))}
      </div>
      <div className="ax-summary">
        <b>Preview · four sample interfaces</b>
        <span>Local data only</span>
      </div>
      {sample()}
      <div className="ax-command-line">
        <code>{highlightJson(JSON.stringify(body))}</code>
        <CopyButton text={JSON.stringify(body, null, 2)} label="Copy query" />
      </div>
    </div>
  );
}

function Builder({
  value: q,
  update,
}: {
  value: typeof initialQuery;
  update: (q: typeof initialQuery) => void;
}) {
  function set(k: keyof typeof q, v: string) {
    update({ ...q, [k]: v });
  }
  const field = (k: Exclude<keyof typeof q, "where">, label: string, values?: string[]) => (
    <Field label={label}>
      {values ? (
        <Select
          label={label}
          options={values.map((value) => ({ value, label: value || "None" }))}
          value={q[k]}
          onChange={(v) => set(k, v)}
        />
      ) : (
        <TextInput value={q[k]} onChange={(v) => set(k, v)} />
      )}
    </Field>
  );
  return (
    <div className="ax-builder">
      <div className="ax-picks">
        <b className="ax-kicker">Try a query</b>
        <MonitorButton
          size="sm"
          onClick={() =>
            update({ ...initialQuery, where: [{ field: "running", op: "eq", value: "true" }] })
          }
        >
          Running interfaces
        </MonitorButton>
        <MonitorButton
          size="sm"
          onClick={() =>
            update({ ...initialQuery, aggregate: "count", groupBy: "type", orderBy: "count" })
          }
        >
          Count by type
        </MonitorButton>
        <MonitorButton
          size="sm"
          onClick={() => update({ ...initialQuery, orderBy: "mtu", direction: "asc", limit: "2" })}
        >
          Smallest MTU
        </MonitorButton>
        <MonitorButton size="sm" onClick={() => update(initialQuery)}>
          Reset
        </MonitorButton>
      </div>
      <div className="ax-summary">
        <strong>Match all conditions</strong>
        <MonitorButton
          size="sm"
          icon={<Plus size={14} />}
          disabled={q.where.length >= 12}
          onClick={() => update({ ...q, where: [...q.where, { field: "", op: "eq", value: "" }] })}
        >
          Add condition
        </MonitorButton>
      </div>
      {q.where.map((condition, i) => {
        const change = (key: string, value: string) =>
          update({ ...q, where: q.where.map((r, j) => (i === j ? { ...r, [key]: value } : r)) });
        return (
          <div className="at-controls" key={i}>
            <Field label="Column">
              <TextInput value={condition.field} onChange={(v) => change("field", v)} />
            </Field>
            <Field label="Operator">
              <Select
                label="Operator"
                options={options(["eq", "contains", "gt", "lt"])}
                value={condition.op}
                onChange={(v) => change("op", v)}
              />
            </Field>
            <Field label="Value">
              <TextInput value={condition.value} onChange={(v) => change("value", v)} />
            </Field>
            <MonitorButton
              icon={<X size={14} />}
              onClick={() => update({ ...q, where: q.where.filter((_, j) => j !== i) })}
            >
              Remove
            </MonitorButton>
          </div>
        );
      })}
      <div className="at-controls">
        {field("aggregate", "Aggregate", ["", "count", "sum", "avg"])}
        {q.aggregate && field("groupBy", "Group by")}
        {q.aggregate && q.aggregate !== "count" && field("field", "Numeric field")}
        {field("orderBy", "Order by")}
        {field("direction", "Direction", ["desc", "asc"])}
        {field("limit", "Row limit (1–250)")}
        {field("select", "Columns, comma separated")}
      </div>
      <Preview draft={q} />
    </div>
  );
}

export function Fleet({ status, builder = false }: { status: Status; builder?: boolean }) {
  const devices = status.devices.filter((d) => !d.disabled);
  const names = devices.map((d) => d.name);
  const [size, setSize] = useState(4),
    [stop, setStop] = useState(false);
  const [targets, setTargets] = useState<string[]>(() => (names.length === 1 ? names : []));
  const [tool, setTool] = useState(
    status.tools.find((t) => t.name === (builder ? "list_interfaces" : "get_system_resources"))
      ?.name ??
      status.tools[0]?.name ??
      "",
  );
  const [args, setArgs] = useState("{}"),
    [mode, setMode] = useState(builder ? "Visual" : "Raw"),
    [draft, setDraft] = useState(initialQuery),
    [query, setQuery] = useState("");
  const [result, setResult] = useState<FleetResult>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  function selectTargets(names: string[]) {
    setTargets(names);
    setResult(undefined);
    setError("");
  }
  async function read() {
    setBusy(true);
    setError("");
    setResult(undefined);
    try {
      const body = {
        tool,
        targets,
        batchSize: size,
        stopOnFailure: stop,
        arguments: JSON.parse(args),
        query:
          mode === "Visual" ? buildQuery(draft) : mode === "Query" ? JSON.parse(query) : undefined,
        jq_filter: mode === "jq" ? query : undefined,
      };
      const response = await atlasRead<FleetResult>("/api/atlas/fleet", body);
      latest = { ...response, tool, time: Date.now() };
      setResult(response);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="at-controls ax-run">
        <Field label="Read tool" className="at-wide">
          <Select
            disabled={busy}
            label="Read tool"
            options={status.tools.map((t) => ({ label: t.title, value: t.name, meta: t.name }))}
            value={tool}
            onChange={(v) => {
              setTool(v);
              setArgs("{}");
              setResult(undefined);
            }}
          />
        </Field>
        <Field label="Routers" className="at-wide">
          <MultiSelect
            disabled={busy}
            label="Routers"
            options={options(names)}
            value={targets}
            onChange={selectTargets}
          />
        </Field>
        <MonitorButton disabled={busy || names.length > 64} onClick={() => selectTargets(names)}>
          Select all
        </MonitorButton>
        <Field label="Output">
          <Select
            label="Output"
            disabled={busy}
            options={options(builder ? ["Visual", "Query", "jq"] : ["Raw", "Query", "jq"])}
            value={mode}
            onChange={(v) => {
              setMode(v);
              setResult(undefined);
              setQuery(v === "jq" ? ".[:10]" : '{"limit": 10}');
            }}
          />
        </Field>
        <MonitorButton
          disabled={!status.enabled || !tool || !targets.length || targets.length > 64 || busy}
          variant="primary"
          icon={<Play size={14} />}
          onClick={() => void read()}
        >
          {busy ? "Running…" : `Read ${targets.length}`}
        </MonitorButton>
      </div>
      {!builder && names.length > 0 && (
        <div className="ax-matrix">
          <div className="ax-summary">
            <strong className="ax-kicker">Target selection</strong>
            <span>
              {targets.length} of {names.length} selected
            </span>
            <MonitorButton
              size="sm"
              disabled={busy || !targets.length}
              onClick={() => selectTargets([])}
            >
              Clear selection
            </MonitorButton>
          </div>
          <Slider
            label="Parallel reads"
            value={size}
            min={1}
            max={4}
            disabled={busy}
            onChange={(n) => {
              setSize(Number(n));
              setResult(undefined);
            }}
          />
          <Switch
            label="Stop after a failed batch"
            checked={stop}
            disabled={busy}
            onCheckedChange={(v) => {
              setStop(v);
              setResult(undefined);
            }}
          />
          <div className="ax-switchboard">
            <div className="ax-hub">
              <Server size={32} />
              <b>MCP</b>
              <span>
                {Math.ceil(targets.length / size)}{" "}
                {targets.length > 0 && targets.length <= size ? "batch" : "batches"}
              </span>
              <small>{size} at a time</small>
            </div>
            <div className="ax-lanes">
              {devices.map((device) => {
                const name = device.name;
                const i = targets.indexOf(name);
                const outcome = result?.results.find((r) => r.device === name);
                return (
                  <button
                    type="button"
                    className="ax-lane"
                    key={name}
                    aria-pressed={i >= 0}
                    disabled={busy || (i < 0 && targets.length >= 64)}
                    data-failed={outcome && !outcome.ok && !outcome.skipped}
                    data-skipped={outcome?.skipped}
                    data-running={busy && i >= 0}
                    onClick={() =>
                      selectTargets(i < 0 ? [...targets, name] : targets.filter((v) => v !== name))
                    }
                  >
                    <span className="ax-lane-link">
                      <i />
                    </span>
                    <span className="ax-lane-body">
                      <Router size={22} />
                      <span>
                        <b>{name}</b>
                        <small>
                          {device?.pinned ? "SSH pinned" : "No SSH pin"} ·{" "}
                          {device?.api ? "REST enabled" : "REST off"}
                        </small>
                      </span>
                      <em>
                        {outcome
                          ? outcome.ok
                            ? "Received"
                            : outcome.skipped
                              ? "Skipped"
                              : "Failed"
                          : i < 0
                            ? "Add to run"
                            : busy
                              ? "Requested"
                              : `Batch ${Math.floor(i / size) + 1} / port ${(i % size) + 1}`}
                      </em>
                      {i >= 0 ? <Check size={18} /> : <Plus size={18} />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
      <details className="ax-args" open={mode !== "Visual" || undefined}>
        <summary>Read arguments · {tool}</summary>
        <div className="at-editors">
          <Field label={`${tool} · arguments`}>
            <TextArea
              disabled={busy}
              mono
              value={args}
              rows={3}
              onChange={(v) => {
                setResult(undefined);
                setArgs(v);
              }}
            />
          </Field>
          {(mode === "jq" || mode === "Query") && (
            <Field
              label={
                mode === "Query"
                  ? "Query · where, groupBy, aggregate, field, orderBy, select, limit"
                  : "jq · sort_by(.bytes | tonumber) | reverse | .[:10]"
              }
            >
              <TextArea
                disabled={busy}
                mono
                rows={3}
                value={query}
                onChange={(v) => {
                  setResult(undefined);
                  setQuery(v);
                }}
              />
            </Field>
          )}
        </div>
      </details>
      {mode === "Visual" && (
        <fieldset disabled={busy}>
          <Builder
            value={draft}
            update={(v) => {
              setDraft(v);
              setResult(undefined);
            }}
          />
        </fieldset>
      )}
      <div className="ax-summary">
        <span>
          {targets.length} selected · {status.tools.length} reads available
        </span>
        <a className="ax-link" href={builder ? "#/parallel-execution" : "#/query-builder"}>
          {builder ? "Parallel Execution" : "Build a query"} <ArrowRight size={14} />
        </a>
        <a className="ax-link" href="#/result-explorer">
          Explore latest results <ArrowRight size={14} />
        </a>
      </div>
      {error && (
        <MonitorNote tone="bad" role="alert">
          {error}
        </MonitorNote>
      )}
      {result && (
        <div className="at-receipts" aria-live="polite">
          <span>
            {result.results.filter((r) => r.ok).length} of {result.results.length} received
          </span>
          {result.results.map((item) => (
            <i
              key={item.device}
              data-ok={item.ok}
              data-skipped={item.skipped}
              title={`${item.device} · ${outcome(item)}`}
            />
          ))}
        </div>
      )}
      {!targets.length && (builder || !names.length) && (
        <MonitorEmpty
          compact
          title={names.length ? "Choose routers to compare" : "No enabled routers"}
        />
      )}
      <div className="at-fleet">
        {targets.map((name) => {
          const response = result?.results.find((r) => r.device === name);
          return (
            <article key={name}>
              <h3>
                {name}
                {response ? (
                  <ReadState row={response} />
                ) : (
                  <StatusBadge tone="default">{busy ? "Reading" : "Ready"}</StatusBadge>
                )}
              </h3>
              {response && (
                <Receipt
                  value={
                    response.error ??
                    (response.skipped ? "This router was not queried." : response.value)
                  }
                />
              )}
            </article>
          );
        })}
      </div>
    </>
  );
}
