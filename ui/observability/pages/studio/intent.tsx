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
      <div className="studio-actions">
        <RouterPicker
          routers={w.devices}
          value={w.device}
          onChange={w.setDevice}
          disabled={w.busy}
        />
        <button disabled={w.busy} onClick={() => void w.refresh()}>
          Refresh evidence
        </button>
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
  const sample = r.samples.at(-1);
  return (
    <>
      <h2>Expected state</h2>
      <p>
        {sample
          ? new Date(sample.finishedAt).toLocaleString()
          : "Enable Flight Recorder to collect evidence."}
      </p>
      {validateIntent(checks, sample).map(({ rule, status, actual, advice }, i) => (
        <article className="my-4 rounded-xl border p-4" key={i}>
          <CheckEditor
            rule={rule}
            edit={(next) => set(checks.map((v, k) => (k === i ? next : v)))}
          />
          <div className="studio-path">
            <strong>
              {status} · {actual ?? "?"}
            </strong>
            <span>{advice}</span>
            <button
              disabled={checks.length === 1}
              onClick={() => set(checks.filter((_, k) => k !== i))}
            >
              Remove
            </button>
          </div>
          <div className="studio-strip" aria-label="Recent observations">
            {r.samples.slice(-80).map((s) => (
              <i
                title={new Date(s.finishedAt).toLocaleString()}
                key={s.at}
                data-state={validateIntent([rule], s)[0].status}
              />
            ))}
          </div>
        </article>
      ))}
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
    </>
  );
}
export function Intent() {
  return <DevicePanel>{(r, save, busy) => <Checks r={r} save={save} busy={busy} />}</DevicePanel>;
}
