import { RouteAction } from "./route-action";
import { Field, TextArea, TextInput, NumberInput, Select, Switch } from "../../kit";
import { useState } from "react";
import { Activity, GitBranch, Archive, Undo2, Redo2, Plus, Copy, Trash2 } from "lucide-react";
import { flow, actions, workflowInput, replayFlow } from "../../../../src/automation/flows";
import type { Flow } from "../../../../src/automation/flows";
import type { Check } from "../../../../src/automation/intent";
import type { FlightRecord } from "../../../../src/flight-recorder/model";
import { DevicePanel, CheckEditor } from "./intent";
import "./workflows.css";
const seed: Flow = {
  name: "Sustained pressure",
  enabled: false,
  trigger: { metric: "cpu", limit: 85, name: "" },
  guards: [],
  consecutive: 3,
  cooldown: 600,
  action: "freeze",
};
function describe(c: Check) {
  if (c.metric === "management") return "Management reachable";
  if (c.metric === "interface") return `${c.name || "Interface"} running`;
  if (c.metric === "default routes") return `Active routes ≥ ${c.limit}`;
  if (c.metric === "management ms") return `Management ≤ ${c.limit} ms`;
  if (c.metric !== "cpu" && c.metric !== "memory") return `${c.metric} ≤ ${c.limit}`;
  return `${c.metric.toUpperCase()} ≤ ${c.limit}%`;
}
function Editor({
  r,
  save,
  busy,
}: {
  r: FlightRecord;
  save: (path: string, body: unknown) => Promise<unknown>;
  busy: boolean;
}) {
  const [past, undo] = useState<Flow[][]>([]),
    [future, redo] = useState<Flow[][]>([]);
  const [flows, set] = useState(r.flows ?? [seed]);
  const [selected, pick] = useState(0),
    [node, focus] = useState(0);
  const index = Math.max(0, Math.min(selected, flows.length - 1)),
    f = flows[index];
  const [draft, setDraft] = useState("");
  const [revision] = useState(r.revision ?? 0);
  const parsed = workflowInput.safeParse({ revision, flows });
  function change(next: Flow[]) {
    undo([...past.slice(-39), flows]);
    redo([]);
    set(next);
  }
  function patch(delta: Partial<Flow>) {
    change(flows.map((v, k) => (k === index ? { ...v, ...delta } : v)));
  }
  function add(value: Flow) {
    change([
      ...flows,
      {
        ...value,
        enabled: false,
        name: flows.some((item) => item.name === value.name)
          ? `Runbook ${flows.length + 1}`
          : value.name,
      },
    ]);
    pick(flows.length);
    focus(0);
  }
  const replay = f ? replayFlow(f, r.samples, r.intervalSeconds) : [];
  let imported;
  try {
    imported = flow.safeParse(JSON.parse(draft));
  } catch {
    imported = undefined;
  }
  const candidate = imported?.success ? imported.data : undefined;
  const dirty = JSON.stringify(flows) !== JSON.stringify(r.flows ?? []);
  return (
    <div className="loom">
      <div className="loom-head">
        <div>
          <small>
            {r.device} / REV {revision} · {r.enabled ? "Recorder on" : "Recorder paused"}
          </small>
          <h2>Event workflows</h2>
        </div>
        <div className="studio-actions">
          <button
            aria-label="Undo edit"
            disabled={!past.length}
            onClick={() => {
              redo([...future, flows]);
              set(past.at(-1)!);
              undo(past.slice(0, -1));
            }}
          >
            <Undo2 size={16} />
          </button>
          <button
            aria-label="Redo edit"
            disabled={!future.length}
            onClick={() => {
              undo([...past, flows]);
              set(future.at(-1)!);
              redo(future.slice(0, -1));
            }}
          >
            <Redo2 size={16} />
          </button>
          <button disabled={flows.length >= 8} onClick={() => add(seed)}>
            <Plus size={16} /> New
          </button>
          <button
            className="studio-go"
            disabled={!parsed.success || !dirty || busy}
            onClick={() => void save("/workflows", { revision, flows })}
          >
            {busy
              ? "Saving…"
              : dirty
                ? `Save ${flows.length} workflow${flows.length === 1 ? "" : "s"}`
                : "Saved"}
          </button>
        </div>
      </div>
      <div className="studio-actions">
        {flows.map((v, i) => (
          <button
            key={i}
            aria-pressed={i === index}
            onClick={() => {
              pick(i);
              focus(0);
            }}
          >
            {v.enabled ? "●" : "○"} {v.name || "Untitled"}
          </button>
        ))}
      </div>
      <details className="loom-source">
        <summary>Workflow JSON · import or export</summary>
        <p>Copy a rule between devices. Imported rules start disabled. Save to persist changes.</p>
        <Field label="Workflow JSON">
          <TextArea
            mono
            label="Workflow JSON"
            value={draft}
            onChange={setDraft}
            maxLength={4096}
            rows={7}
          />
        </Field>
        <div className="studio-actions">
          <button disabled={!f} onClick={() => setDraft(JSON.stringify(f, null, 2))}>
            Load selected draft
          </button>
          <button
            disabled={!candidate || flows.length >= 8}
            onClick={() => {
              if (candidate) {
                add(candidate);
                setDraft("");
              }
            }}
          >
            Import as new
          </button>
          {f && (
            <a
              className="studio-go"
              download="workflow.json"
              href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(f, null, 2))}`}
            >
              Export selected ↓
            </a>
          )}
        </div>
        {draft && !candidate && (
          <p role="alert">{imported?.error?.issues[0]?.message ?? "Enter valid workflow JSON."}</p>
        )}
      </details>
      {!parsed.success && <p role="alert">{parsed.error.issues[0]?.message}</p>}
      {f ? (
        <>
          <div className="loom-head">
            <Field label="Workflow name">
              <TextInput
                label="Workflow name"
                maxLength={64}
                value={f.name}
                onChange={(name) => patch({ name })}
              />
            </Field>
            <Switch
              label="Enabled after save"
              checked={f.enabled}
              onCheckedChange={(enabled) => patch({ enabled })}
            />
            <div className="studio-actions">
              <button
                aria-label="Duplicate workflow"
                disabled={flows.length >= 8}
                onClick={() => add(f)}
              >
                <Copy size={16} />
              </button>
              <button
                aria-label="Remove workflow from draft"
                onClick={() => change(flows.filter((_, k) => k !== index))}
              >
                <Trash2 size={16} />
              </button>
            </div>
          </div>
          <div className="loom-board">
            {[
              [
                "When violated",
                describe(f.trigger),
                `${f.consecutive} consecutive samples`,
                Activity,
              ],
              [
                "Only if",
                f.guards.length
                  ? `${f.guards.length} ${f.guards.length === 1 ? "check passes" : "checks pass"}`
                  : "No restrictions",
                f.guards.map(describe).join(" · ") || "Add a safeguard",
                GitBranch,
              ],
              ["Then", f.action, `${f.cooldown}s cooldown`, Archive],
            ].map(([label, title, hint, Icon], i) => (
              <button
                className="loom-node"
                key={i}
                aria-pressed={node === i}
                onClick={() => focus(i)}
              >
                <Icon size={20} />
                <small>{String(label)}</small>
                <b>{String(title)}</b>
                <span>{String(hint)}</span>
              </button>
            ))}
          </div>
          <div className="loom-inspector">
            {node === 0 ? (
              <>
                <h3>Trigger when this expectation fails</h3>
                <CheckEditor rule={f.trigger} edit={(trigger) => patch({ trigger })} />
                <Field label="Consecutive samples">
                  <NumberInput
                    label="Consecutive samples"
                    min={1}
                    max={10}
                    value={f.consecutive}
                    onChange={(n) => patch({ consecutive: n ?? 1 })}
                  />
                </Field>
              </>
            ) : node === 1 ? (
              <>
                <h3>Require all checks to pass at firing time</h3>
                {f.guards.map((g, i) => (
                  <div key={i}>
                    <CheckEditor
                      rule={g}
                      edit={(next) =>
                        patch({ guards: f.guards.map((v, k) => (k === i ? next : v)) })
                      }
                    />
                    <button onClick={() => patch({ guards: f.guards.filter((_, k) => i !== k) })}>
                      Remove guard
                    </button>
                  </div>
                ))}
                <button
                  className="studio-go"
                  disabled={f.guards.length >= 4}
                  onClick={() =>
                    patch({ guards: [...f.guards, { metric: "management", limit: 1, name: "" }] })
                  }
                >
                  + Guard
                </button>
              </>
            ) : (
              <>
                <h3>Response</h3>
                <Field label="Action">
                  <Select
                    label="Action"
                    options={actions.map((value) => ({ value, label: value }))}
                    value={f.action}
                    onChange={(action) => patch({ action, route: undefined })}
                  />
                </Field>
                <Field label="Cooldown in seconds">
                  <NumberInput
                    min={60}
                    max={86400}
                    label="Cooldown in seconds"
                    value={f.cooldown}
                    onChange={(v) => patch({ cooldown: v ?? 60 })}
                  />
                </Field>
                {f.action === "switch route" ? (
                  <RouteAction
                    device={r.device}
                    revision={revision}
                    flow={f}
                    change={(route) => patch({ route })}
                    saved={!dirty && r.enabled && !busy}
                  />
                ) : (
                  <p>
                    All actions write a journal entry. Freeze preserves evidence. A proposal leaves
                    routing unchanged.
                  </p>
                )}
              </>
            )}
          </div>
          <div className="loom-play">
            <small>REHEARSAL / AS ENABLED</small>
            <h3>
              {replay.filter((v) => v.state === "fire").length} responses across {replay.length}{" "}
              samples
            </h3>
            {replay.length ? (
              <>
                <div className="studio-strip">
                  {replay.map((v) => (
                    <i
                      key={v.at}
                      data-state={v.state}
                      title={`${new Date(v.at).toLocaleString()} · ${v.state}`}
                    />
                  ))}
                </div>
                <p>
                  Amber fires · blue cools down · striped checks blocked · gray idle or unavailable
                </p>
                <details>
                  <summary>Review decisions</summary>
                  {replay
                    .slice(-30)
                    .reverse()
                    .map((v) => (
                      <div className="studio-path" key={v.at}>
                        {new Date(v.at).toLocaleString()}
                        <strong>{v.state}</strong>
                      </div>
                    ))}
                </details>
              </>
            ) : (
              <p>Enable Flight Recorder to rehearse with retained samples.</p>
            )}
          </div>
        </>
      ) : (
        <p>Create a workflow or save this empty set to remove the saved workflows.</p>
      )}
    </div>
  );
}
export function Workflows() {
  return (
    <DevicePanel>
      {(r, save, busy) => <Editor key={r.revision ?? 0} r={r} save={save} busy={busy} />}
    </DevicePanel>
  );
}
