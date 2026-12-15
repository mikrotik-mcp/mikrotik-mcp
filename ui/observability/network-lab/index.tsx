import { origin, progress } from "./evidence";
import { LocalFile } from "./import";
import { exportGraph } from "../../../src/network-lab/export-graph";
import { Trials } from "./trials";
import { IdentityLookup } from "./identity";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  Activity,
  ArrowDownToLine,
  Braces,
  FlaskConical,
  RotateCcw,
  RefreshCw,
} from "lucide-react";
import { labs } from "../../../src/network-lab";
import type { Lab, Report } from "../../../src/network-lab/model";
import {
  MonitorButton,
  MonitorSelect,
  MonitorSearch,
  MonitorDialog,
  MonitorSwitch,
  RouterPicker,
} from "../monitoring-ui";
import { TextArea, NumberInput } from "../kit";
import { PanelScrollArea } from "../dashboard-scroll";
import { api } from "../api";
import { sources } from "./sources";
import { Plot, display } from "./plot";
import { TunnelDialog } from "./tunnel-dialog";
import "./style.css";

const json = (v: unknown) => JSON.stringify(v, null, 2);
function errorText(e: unknown) {
  return e instanceof z.ZodError
    ? e.issues
        .slice(0, 3)
        .map((i) => `${i.path.join(".")} · ${i.message}`)
        .join(" / ")
    : e instanceof Error
      ? e.message
      : "Unable to compute this report.";
}
function download(id: string, object: unknown) {
  const url = URL.createObjectURL(new Blob([json(object)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${id}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function NetworkLab() {
  const [preferred, remember] = useState("");
  const [active, select] = useState(labs[0].id);
  const lab = labs.find((l) => l.id === active)!;
  const groups = [...new Set(labs.map((l) => l.group))];
  return (
    <div className="nl-page">
      <div className="nl-nav">
        <div>
          <FlaskConical size={20} />
          Network Lab
        </div>
        <MonitorSelect
          label="Open analysis"
          value={active}
          onChange={select}
          options={labs.map((l) => ({ label: l.title, value: l.id, description: l.group }))}
        />
      </div>
      {groups.length > 1 && (
        <div className="nl-groups">
          {groups.map((g) => (
            <MonitorButton
              key={g}
              size="sm"
              variant="ghost"
              aria-pressed={lab.group === g}
              onClick={() => select(labs.find((l) => l.group === g)!.id)}
            >
              {g}
            </MonitorButton>
          ))}
        </div>
      )}
      <div className="nl-tabs">
        {labs
          .filter((l) => l.group === lab.group)
          .map((l) => (
            <button type="button" key={l.id} aria-pressed={l === lab} onClick={() => select(l.id)}>
              {l.title}
            </button>
          ))}
      </div>
      <Workspace key={active} lab={lab} preferred={preferred} remember={remember} />
    </div>
  );
}
function Workspace({
  lab,
  preferred,
  remember,
}: {
  lab: Lab;
  preferred: string;
  remember: (device: string) => void;
}) {
  const [meter, updateMeter] = useState<{ done: number; total: number }>();
  const [state, set] = useState<{
    data: Record<string, unknown>;
    report: Report;
    label: string;
    serial: number;
  }>();
  const serial = useRef(0);
  const [draft, edit] = useState<string>();
  const [error, warn] = useState("");
  const [busy, wait] = useState(false);
  const [device, choose] = useState("");
  const [routers, list] = useState<string[]>([]);
  const request = useRef<AbortController | null>(null);
  const source = sources[lab.id];
  useEffect(() => {
    const controller = new AbortController();
    if (source?.router)
      void api<{ devices: { name: string; disabled?: boolean }[]; defaultDevice: string }>(
        "/api/devices",
        controller.signal,
      )
        .then((r) => {
          if (controller.signal.aborted) return;
          const choices = r.devices.filter((d) => !d.disabled).map((d) => d.name);
          list(choices);
          if (!choices.length) warn("No enabled routers available.");
          choose(
            choices.includes(preferred)
              ? preferred
              : choices.includes(r.defaultDevice)
                ? r.defaultDevice
                : (choices[0] ?? ""),
          );
        })
        .catch((e) => {
          if (!controller.signal.aborted) warn(errorText(e));
        });
    return () => {
      controller.abort();
      request.current?.abort();
    };
  }, [source, preferred]);
  const run = useCallback(
    (value: unknown, label: string) => {
      try {
        const data = lab.schema.strict().parse(value);
        const report = lab.run(data);
        set({ data, label, report, serial: ++serial.current });
        warn("");
        edit(undefined);
      } catch (e) {
        warn(errorText(e));
      }
    },
    [lab],
  );
  const load = useCallback(
    async (probe = false) => {
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      updateMeter(undefined);
      progress.set(controller.signal, (done, total) => updateMeter({ done, total }));
      set(undefined);
      wait(true);
      warn("");
      try {
        const data = await (probe && source.probe ? source.probe : source.load)(
          controller.signal,
          device,
        );
        if (!controller.signal.aborted)
          run(
            data,
            `${origin(data)} · ${source.router ? `${device} · ` : ""}${new Date().toLocaleTimeString()}`,
          );
      } catch (e) {
        if (!controller.signal.aborted) warn(errorText(e));
      } finally {
        if (!controller.signal.aborted) wait(false);
      }
    },
    [source, device, run],
  );
  useEffect(() => {
    if (!source || (source.router && !device)) return;
    const timer = setTimeout(() => void load(), 80);
    return () => {
      clearTimeout(timer);
      request.current?.abort();
    };
  }, [source, device, load]);
  const data = state?.data ?? {};
  const report = state?.report;
  return (
    <>
      <header className="nl-header">
        <div>
          <h2>{lab.title}</h2>
          <p>{lab.description}</p>
        </div>
        <div className="nl-actions">
          {source?.router && (
            <RouterPicker
              routers={routers}
              value={device}
              onChange={(v) => {
                request.current?.abort();
                set(undefined);
                remember(v);
                choose(v);
              }}
            />
          )}
          {source?.probe && !state?.label.startsWith("Route inventory") && (
            <MonitorButton disabled={busy || !device} onClick={() => void load(true)}>
              Ping matched links ×3
            </MonitorButton>
          )}
          {source && (
            <MonitorButton
              icon={<RefreshCw />}
              disabled={busy || (!!source.router && !device)}
              onClick={() => void load()}
            >
              {busy ? "Loading…" : source.label}
            </MonitorButton>
          )}
          <MonitorButton
            icon={<Braces />}
            disabled={busy}
            onClick={() => {
              warn("");
              edit(json(state ? data : lab.example));
            }}
          >
            Edit inputs
          </MonitorButton>
          <MonitorButton
            variant="primary"
            icon={<ArrowDownToLine />}
            disabled={!state || busy}
            onClick={() => state && download(lab.id, { source: state.label, tool: lab.id, report })}
          >
            Export
          </MonitorButton>
        </div>
      </header>
      {error && draft === undefined && <p role="alert">{error}</p>}
      {!state && (
        <article className="nl-board" role="status">
          <div className="nl-caption">
            <h3>
              <Activity size={18} />
              {busy
                ? meter
                  ? `Reading counters · ${meter.done} / ${meter.total}`
                  : "Reading evidence…"
                : error
                  ? "No results available"
                  : source
                    ? "Preparing evidence…"
                    : "Awaiting evidence"}
            </h3>
          </div>
          {busy && meter && (
            <div
              className="nl-steps"
              aria-label="Measurements received"
              role="progressbar"
              aria-valuenow={meter.done}
              aria-valuemax={meter.total}
            >
              {Array.from({ length: meter.total }, (_, i) => (
                <span key={i} data-ready={i < meter.done} />
              ))}
            </div>
          )}
          <p className="nl-note">
            {busy
              ? "Reading the selected source. No configuration changes are made."
              : "Refresh the source or import measurements using Edit inputs."}
          </p>
        </article>
      )}
      {(lab.id === "trace_config_dependencies" || lab.id === "assess_change_impact") && (
        <section className="nl-results">
          <div className="nl-caption">
            <LocalFile
              label="Open redacted export"
              accept=".rsc,.txt"
              warn={warn}
              read={(text) => {
                const { nodes, skipped } = exportGraph(text);
                run(
                  lab.id === "assess_change_impact"
                    ? { nodes, changes: [nodes[0].name], checks: [] }
                    : { nodes },
                  `Local export · ${skipped} skipped`,
                );
              }}
            />
            {state && Array.isArray(data.changes) && (
              <label className="nl-actions">
                Changed object
                <MonitorSelect
                  label="Changed object"
                  value={data.changes.length === 1 ? String(data.changes[0]) : ""}
                  options={(data.nodes as { name: string }[]).map(({ name }) => ({
                    value: name,
                    label: name,
                  }))}
                  onChange={(name) => run({ ...data, changes: [name] }, state.label)}
                />
              </label>
            )}
          </div>
          <p className="nl-note">
            Scoped graph · Interfaces, default routes, lists and routing rules. Numeric next hops
            and dynamic references need manual review. Use Edit inputs to refine the graph.
          </p>
        </section>
      )}
      {typeof data.script === "string" && (
        <TextArea
          mono
          rows={7}
          label="Redacted RouterOS script"
          value={data.script}
          onChange={(script) => run({ ...data, script: script || " " }, "Manual input")}
        />
      )}
      {lab.id === "compare_internet_identity" && (
        <IdentityLookup
          append={(row, target) =>
            run(
              {
                target,
                observations: [
                  ...(!state || state.label === "Example" ? [] : (data.observations as unknown[])),
                  row,
                ],
              },
              "Observed",
            )
          }
        />
      )}
      {state && Array.isArray(data.offline) && report?.chart && (
        <section className="nl-tabs nl-toggle" aria-label="Toggle simulated outages">
          {report.chart.labels.map((name) => {
            const down = data.offline as string[],
              off = down.includes(name);
            return (
              <button
                type="button"
                key={name}
                aria-pressed={off}
                onClick={() =>
                  run(
                    { ...data, offline: off ? down.filter((n) => n !== name) : [...down, name] },
                    state.label.startsWith("Scenario") || state.label === "Example"
                      ? state.label
                      : `Scenario · ${state.label}`,
                  )
                }
              >
                {off ? "Restore " : "Disable "}
                {name}
              </button>
            );
          })}
        </section>
      )}
      {lab.id === "compare_network_experiments" && <Trials submit={run} />}
      {state && report && (
        <>
          {" "}
          <article className="nl-board">
            <div className="nl-caption">
              <h3>
                <Activity size={18} />
                {report.title}
              </h3>
              <div className="nl-actions">
                <span className="nl-tag" data-example={state.label === "Example"}>
                  {state.label === "Example" ? "Example data" : state.label}
                </span>
                {Object.entries(lab.schema.shape).map(([field, raw]) => {
                  if (
                    (state.label.startsWith("Measured") || state.label.startsWith("History")) &&
                    lab.id === "compare_network_experiments"
                  )
                    return null;
                  const shape = raw instanceof z.ZodDefault ? raw.unwrap() : raw;
                  const value = data[field];
                  const label = field
                    .replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`)
                    .replace(/^./, (c) => c.toUpperCase());
                  const change = (v: unknown) =>
                    run(
                      { ...data, [field]: v },
                      !state.label.startsWith("Scenario") && state.label !== "Example"
                        ? `Scenario · ${state.label}`
                        : state.label,
                    );
                  if (shape instanceof z.ZodEnum)
                    return (
                      <MonitorSelect
                        key={field}
                        disabled={busy}
                        label={label}
                        options={shape.options.map((o) => ({ label: String(o), value: String(o) }))}
                        value={String(value)}
                        onChange={change}
                      />
                    );
                  if (shape instanceof z.ZodBoolean)
                    return (
                      <label key={field}>
                        {label}
                        <MonitorSwitch label={label} checked={Boolean(value)} onChange={change} />
                      </label>
                    );
                  if (shape instanceof z.ZodNumber && typeof value === "number")
                    return (
                      <label key={field}>
                        {label}
                        <NumberInput
                          aria-label={label}
                          disabled={busy}
                          value={value}
                          min={shape.minValue ?? undefined}
                          max={shape.maxValue ?? undefined}
                          onChange={(v) => {
                            if (v !== null) change(v);
                          }}
                        />
                      </label>
                    );
                  return null;
                })}
              </div>
            </div>
            {report.chart && <Plot key={state.serial} chart={report.chart} />}
            <p className="nl-note">{report.note}</p>
          </article>
          {Array.isArray(data.steps) && lab.id === "review_network_playbook" && (
            <section className="nl-results">
              <div className="nl-caption">
                <h3>Run checklist</h3>
                <MonitorButton onClick={() => download("playbook", data)}>
                  Save playbook
                </MonitorButton>
              </div>
              <PanelScrollArea className="nl-bars" orientation="vertical">
                {data.steps.map((s, i) => (
                  <div key={i} className="nl-caption">
                    <div>
                      {i + 1} · {s.task}
                      <p>{s.verify}</p>
                    </div>
                    <MonitorSelect
                      label={`Outcome ${i + 1}`}
                      value={s.result}
                      disabled={["Blocked", "Missing rollback"].includes(String(report.rows[i][2]))}
                      options={["pending", "pass", "fail", "skipped"].map((value) => ({
                        value,
                        label: value,
                      }))}
                      onChange={(result) =>
                        run(
                          {
                            ...data,
                            steps: (data.steps as object[]).map((a, j) =>
                              j === i ? { ...a, result } : j > i ? { ...a, result: "pending" } : a,
                            ),
                          },
                          state.label,
                        )
                      }
                    />
                  </div>
                ))}
              </PanelScrollArea>
            </section>
          )}
          <Findings
            key={state.serial}
            report={report}
            source={state.label}
            tunnel={lab.id === "analyze_tunnel_performance" ? data : undefined}
          />
        </>
      )}
      <footer className="nl-foot">
        <code>{lab.id}</code>
        <span>Local analysis · No device changes</span>
        <MonitorButton
          size="sm"
          variant="ghost"
          disabled={busy}
          icon={<RotateCcw />}
          onClick={() => {
            request.current?.abort();
            wait(false);
            run(lab.example, "Example");
          }}
        >
          View example
        </MonitorButton>
      </footer>
      <MonitorDialog
        open={draft !== undefined}
        onOpenChange={(v) => {
          if (!v) {
            edit(undefined);
            warn("");
          }
        }}
        title={`Inputs · ${lab.title}`}
        width={730}
        description="Use current inputs or the example template. Use redacted labels and omit secrets. Edits stay in this view."
        footer={
          <>
            <LocalFile label="Open JSON" accept=".json" read={edit} warn={warn} />
            <MonitorButton onClick={() => download(`${lab.id}-inputs`, data)}>
              Save inputs
            </MonitorButton>
            <MonitorButton onClick={() => edit(json(lab.example))}>Use example</MonitorButton>
            <MonitorButton
              variant="primary"
              onClick={() => {
                try {
                  const value = JSON.parse(draft ?? "");
                  run(value, json(value) === json(lab.example) ? "Example" : "Manual input");
                } catch (e) {
                  warn(errorText(e));
                }
              }}
            >
              Analyze
            </MonitorButton>
          </>
        }
      >
        <TextArea
          label="JSON evidence"
          mono
          rows={16}
          maxLength={500000}
          value={draft ?? ""}
          onChange={edit}
        />
        {error && <p role="alert">{error}</p>}
      </MonitorDialog>
    </>
  );
}
function Findings({
  report: r,
  source,
  tunnel,
}: {
  report: Report;
  source: string;
  tunnel?: Record<string, unknown>;
}) {
  const [term, search] = useState("");
  const [index, focus] = useState<number>();
  const visible = r.rows
    .map((row, i) => ({ row, i }))
    .filter(({ row }) => row.join(" ").toLowerCase().includes(term.toLowerCase()));
  return (
    <section className="nl-results">
      <div className="nl-caption">
        <h3>
          Findings <small>{visible.length}</small>
        </h3>
        <MonitorSearch
          label="Filter findings"
          placeholder="Filter findings…"
          value={term}
          onChange={search}
        />
      </div>
      <PanelScrollArea className="nl-table" orientation="both">
        <table>
          <thead>
            <tr>
              {r.columns.map((h, i) => (
                <th key={i}>{tunnel && h === "Drop %" ? "Change %" : h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map(({ row, i }) => (
              <tr key={i} data-focus={index === i} onClick={() => focus(i)}>
                {row.map((v, j) => (
                  <td key={j}>
                    {j === 0 ? (
                      <button type="button" onClick={() => focus(i)}>
                        {String(v ?? "—")}
                      </button>
                    ) : typeof v === "string" ? (
                      v
                    ) : tunnel && r.columns[j] === "Drop %" && v !== null ? (
                      `${v < 0 ? "+" : ""}${display(v === 0 ? 0 : -v)}`
                    ) : (
                      display(v)
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </PanelScrollArea>
      {!visible.length && <p className="nl-note">No matching rows.</p>}
      {tunnel && index !== undefined ? (
        <TunnelDialog
          data={tunnel}
          source={source}
          index={index}
          visible={visible.map(({ i }) => i)}
          select={focus}
        />
      ) : (
        <MonitorDialog
          open={index !== undefined}
          onOpenChange={(open) => {
            if (!open) focus(undefined);
          }}
          title={String(r.rows[index ?? 0]?.[0] ?? "Finding")}
        >
          {index !== undefined && (
            <dl className="nl-row">
              {r.columns.map((h, i) => (
                <div key={i}>
                  <dt>{h}</dt>
                  <dd>{r.rows[index][i] ?? "Unknown"}</dd>
                </div>
              ))}
            </dl>
          )}
        </MonitorDialog>
      )}
      {r.details !== undefined && (
        <details>
          <summary>Analysis details</summary>
          <PanelScrollArea className="nl-details" orientation="both">
            <pre>{json(r.details)}</pre>
          </PanelScrollArea>
        </details>
      )}
    </section>
  );
}
