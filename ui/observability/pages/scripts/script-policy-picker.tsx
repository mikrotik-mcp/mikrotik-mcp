import { useEffect, useState } from "react";
import { Check, Plus, ShieldCheck } from "lucide-react";
import { terminalApi } from "../terminal/terminal-lib";
import { TextInput } from "../../kit/field";
import { MonitorButton } from "../../components/monitoring-ui";

const groups = [
  { label: "Router operations", names: ["read", "write", "test", "reboot"] },
  { label: "Access & secrets", names: ["policy", "password", "sensitive"] },
  { label: "Network tools", names: ["ftp", "sniff", "romon"] },
];
const common = groups.flatMap((g) => g.names);
const valid = /^[a-z][a-z0-9-]*$/;
export function ScriptPolicyPicker({
  device,
  value,
  onChange,
  disabled,
  useDefault,
}: {
  device: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  useDefault: boolean;
}) {
  const [available, setAvailable] = useState(common),
    [custom, setCustom] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void terminalApi
      .complete(device, "/system script add policy=", controller.signal)
      .then((result) => {
        const names = result.map((r) => r.completion).filter((name) => valid.test(name));
        if (names.length && !controller.signal.aborted) setAvailable(names);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [device]);
  const selected = new Set(value.split(",").filter(Boolean));
  const all = new Set([...available, ...selected]);
  const customName = custom.trim();
  const canAdd = !disabled && valid.test(customName) && !selected.has(customName);
  function toggle(name: string) {
    if (selected.has(name)) selected.delete(name);
    else selected.add(name);
    onChange([...selected].join(","));
  }
  function add() {
    if (canAdd) {
      toggle(customName);
      setCustom("");
    }
  }
  return (
    <section className="rsc-permissions" aria-label="Script policies">
      <header>
        <ShieldCheck size={18} />
        <strong>Policies</strong>
        <small>{useDefault ? "Router default" : `${selected.size} selected`}</small>
      </header>
      <div className="rsc-policy-groups">
        {[
          ...groups,
          { label: "Additional policies", names: [...all].filter((n) => !common.includes(n)) },
        ].map((group) => {
          const names = group.names.filter((name) => all.has(name));
          return (
            names.length > 0 && (
              <fieldset key={group.label}>
                <legend>{group.label}</legend>
                {names.map((name) => (
                  <MonitorButton
                    key={name}
                    size="sm"
                    disabled={disabled}
                    aria-pressed={selected.has(name)}
                    onClick={() => toggle(name)}
                    icon={selected.has(name) ? <Check size={13} /> : <Plus size={13} />}
                  >
                    {name}
                  </MonitorButton>
                ))}
              </fieldset>
            )
          );
        })}
      </div>
      {!disabled && (
        <div className="rsc-policy-custom">
          <TextInput
            label="Custom policy"
            placeholder="Custom policy name"
            value={custom}
            onChange={setCustom}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
          />
          <MonitorButton disabled={!canAdd} onClick={add}>
            Add policy
          </MonitorButton>
        </div>
      )}
      {customName && !valid.test(customName) && (
        <small>Start with a lowercase letter. Use lowercase letters, digits or hyphens.</small>
      )}
    </section>
  );
}
