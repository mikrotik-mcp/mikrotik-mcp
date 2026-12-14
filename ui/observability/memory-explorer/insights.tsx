import { useState } from "react";
import type { memoryErrors } from "../../../src/observability/memory-metrics";
import { NumberInput, TextInput } from "../kit";
import {
  MonitorButton,
  MonitorPanel,
  MonitorEmpty,
  MonitorSelect,
  MonitorSwitch,
  MonitorSearch,
} from "../monitoring-ui";
import { Rows, Read, date, useAction, write, Confirm } from "./shared";

export function Errors() {
  return (
    <Read<ReturnType<typeof memoryErrors>> route="errors?hours=168">
      {(r) => (
        <MonitorPanel
          title="Errors"
          description="Recorded failures · last 7 days"
          extra={Object.entries(r.counts)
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
    <MonitorPanel title="Settings" description="Workspace config">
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
                <section key={group}>
                  <h3 className="mx-sub">{group}</h3>
                  {entries
                    .filter((s) => s.section === group)
                    .map((s) => (
                      <Preference
                        key={`${s.key}:${s.value}`}
                        setting={s}
                        version={config.version}
                      />
                    ))}
                </section>
              ))
            ) : (
              <MonitorEmpty title="No matching preferences" compact />
            );
          }}
        </Read>
      </div>
    </MonitorPanel>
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
