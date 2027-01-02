import { displayDateTime } from "../../lib/display-date";
import { Replay } from "./replay";
import { RefreshCw, ListChecks, Trash2 } from "lucide-react";
import { Field, TextInput, NumberInput, Select } from "../../kit";
import { useState } from "react";
import { metrics, intent, validateIntent } from "../../../../src/automation/intent";
import type { Check } from "../../../../src/automation/intent";
import type { FlightRecord } from "../../../../src/flight-recorder/model";
import { useOperations } from "../../components/operations-ui";
import { RouterPicker } from "../../components/monitoring-ui";

export function DevicePanel({
  children,
}: {
  children: (
    r: FlightRecord,
    save: (path: string, body: unknown) => Promise<unknown>,
    busy: boolean,
  ) => React.ReactNode;
}) {
  const w = useOperations<{ recorder: FlightRecord }>("/api/flight-recorder");
  const r = w.data?.recorder;
  return (
    <section>
      <div className="studio-line studio-device">
        <div className="studio-actions">
          <RouterPicker
            routers={w.devices}
            value={w.device}
            onChange={w.setDevice}
            disabled={w.busy}
          />
          <button disabled={w.busy} onClick={() => void w.refresh()}>
            <RefreshCw />
            Refresh evidence
          </button>
        </div>
        {r && r.device === w.device && (
          <span className="studio-mono">
            {r.enabled ? "Recording" : "Paused"} · {r.samples.length} samples · {r.intervalSeconds}s
            interval
          </span>
        )}
      </div>
      {w.error && <p role="alert">{w.error}</p>}
      {r && r.device === w.device ? (
        <div key={r.device}>{children(r, w.action, w.busy)}</div>
      ) : (
        <p>Select a router to load evidence.</p>
      )}
    </section>
  );
}
export function CheckEditor({ rule, edit }: { rule: Check; edit: (rule: Check) => void }) {
  return (
    <div className="studio-pair">
      <Field label="Metric">
        <Select
          label="Metric"
          value={rule.metric}
          options={metrics.map((value) => ({ value, label: value }))}
          onChange={(metric) =>
            edit({
              ...rule,
              metric,
              limit:
                metric === "default routes"
                  ? 1
                  : metric === "management ms"
                    ? 250
                    : ["cpu", "memory"].includes(metric)
                      ? 80
                      : 0,
            })
          }
        />
      </Field>
      {rule.metric === "interface" ? (
        <Field label="Running interface">
          <TextInput
            label="Running interface"
            value={rule.name}
            onChange={(name) => edit({ ...rule, name })}
            maxLength={100}
          />
        </Field>
      ) : rule.metric === "management" ? (
        <span>Management read must succeed</span>
      ) : (
        <Field
          label={
            rule.metric === "default routes"
              ? "Minimum active"
              : rule.metric === "management ms"
                ? "Maximum ms"
                : ["cpu", "memory"].includes(rule.metric)
                  ? "Maximum %"
                  : "Maximum events"
          }
        >
          <NumberInput
            label={
              rule.metric === "default routes"
                ? "Minimum active"
                : rule.metric === "management ms"
                  ? "Maximum ms"
                  : ["cpu", "memory"].includes(rule.metric)
                    ? "Maximum %"
                    : "Maximum events"
            }
            value={rule.limit}
            min={0}
            max={rule.metric === "management ms" ? 60000 : 100}
            onChange={(v) => edit({ ...rule, limit: v ?? 0 })}
          />
        </Field>
      )}
    </div>
  );
}
function Checks({
  r,
  save,
  busy,
}: {
  r: FlightRecord;
  save: (path: string, body: unknown) => Promise<unknown>;
  busy: boolean;
}) {
  const [checks, set] = useState<Check[]>(r.checks ?? [{ metric: "cpu", limit: 80, name: "" }]);
  const samples = r.samples.slice(-80);
  const [stamp, inspect] = useState<number>();
  const cursor = samples.findIndex((s) => s.at === stamp);
  const pos = cursor < 0 ? samples.length - 1 : cursor;
  const history = samples.map((s) => validateIntent(checks, s));
  const rows = history[pos] ?? validateIntent(checks, undefined);
  const points = samples.map((s, i) => ({
    at: s.finishedAt,
    state: history[i].some((v) => v.status === "violation")
      ? "violation"
      : history[i].every((v) => v.status === "pass")
        ? "pass"
        : "unknown",
  }));
  return (
    <div className="studio-stack">
      <div className="studio-title">
        <div>
          <h2>Expectations</h2>
          <p>
            Scrub through the last 80 samples. Draft thresholds apply across the entire timeline.
          </p>
        </div>
      </div>
      <div className="studio-card studio-stack">
        <div className="studio-line">
          <b>
            <ListChecks size={17} />
            {rows.filter((v) => v.status === "pass").length} / {rows.length} pass
          </b>
          <span>Amber indicates a violation · gray means missing evidence</span>
        </div>
        <Replay
          points={points}
          position={pos}
          label="Evidence sample"
          seek={(i) => inspect(i === samples.length - 1 ? undefined : samples[i].at)}
        />
      </div>
      {rows.map(({ rule, status, actual, advice }, i) => {
        const unit =
          rule.metric === "management ms"
            ? " ms"
            : ["cpu", "memory"].includes(rule.metric)
              ? "%"
              : "";
        const binary = ["management", "interface"].includes(rule.metric);
        return (
          <article className="studio-card studio-stack expectation" key={i} data-state={status}>
            <div className="studio-line">
              <b>
                <span className="expect-state">{status}</span>
                {actual === undefined
                  ? "No reading"
                  : binary
                    ? actual
                      ? "Up"
                      : "Down"
                    : `${actual}${unit}`}
              </b>
              <div className="studio-actions">
                <button
                  disabled={checks.length === 1}
                  onClick={() => set(checks.filter((_, k) => k !== i))}
                >
                  <Trash2 />
                  Remove
                </button>
              </div>
            </div>
            <CheckEditor
              rule={rule}
              edit={(next) => set(checks.map((v, k) => (k === i ? next : v)))}
            />
            {history.length > 0 && (
              <div className="studio-strip" aria-label="Recent observations">
                {history.map((values, k) => (
                  <i
                    key={k}
                    data-state={values[i].status}
                    data-selected={k === pos}
                    title={`${displayDateTime(new Date(samples[k].finishedAt))} · ${values[i].actual ?? "Unknown"} · ${values[i].status}`}
                  />
                ))}
              </div>
            )}
            {advice && <p>{advice}</p>}
          </article>
        );
      })}
      <div className="studio-actions">
        <button
          disabled={checks.length >= 12}
          onClick={() => set([...checks, { metric: "memory", limit: 80, name: "" }])}
        >
          + Expectation
        </button>
        <button
          className="studio-go"
          disabled={
            busy ||
            !intent.safeParse({ checks }).success ||
            JSON.stringify(checks) === JSON.stringify(r.checks)
          }
          onClick={() => void save("/intent", { checks })}
        >
          Replace saved checks
        </button>
      </div>
    </div>
  );
}
export function Intent() {
  return <DevicePanel>{(r, save, busy) => <Checks r={r} save={save} busy={busy} />}</DevicePanel>;
}
