import { PanelScrollArea } from "../../app/dashboard-scroll";
import { Router, FileCode2, GitFork, ArrowRight, Layers, Search } from "lucide-react";
import { TextInput } from "../../kit/field";
import { useState } from "react";
import { api, postJson } from "../../services/api";
import { Checkbox } from "../../kit/choices";
import { MonitorButton, MonitorDialog } from "../../components/monitoring-ui";
import type { ScriptSnapshot } from "../../../../src/observability/script-versions";

type Row = Record<string, unknown>;
const path = (device: string) =>
  `/api/router-scripts?${new URLSearchParams({ device, section: "scripts" })}`;
async function read(device: string, id?: string) {
  return (await api<{ rows: Row[] }>(path(device) + (id ? `&id=${encodeURIComponent(id)}` : "")))
    .rows;
}
function snapshot(row: Row | undefined): ScriptSnapshot {
  if (typeof row?.source !== "string" || typeof row.name !== "string")
    throw new TypeError("Script source is unavailable. Refresh the selection.");
  return {
    name: row.name,
    source: row.source,
    comment: String(row.comment ?? ""),
    policy: String(row.policy ?? "")
      .split(",")
      .filter(Boolean)
      .sort()
      .join(","),
    skipPermissions: ["true", "yes"].includes(String(row["dont-require-permissions"])),
  };
}
// Scan executable tokens, skipping quoted prose and comments. Resolve literal run
// targets only: evaluating a RouterOS expression would execute the user's code.
export function references(source: string) {
  const scripts = new Set<string>(),
    external = new Set<string>();
  const tokens =
    source
      .match(/"(?:\\[\s\S]|[^"\\])*"|#[^\n]*|\/(?:[\w-]+\/)*[\w-]+|[\w:$.*-]+|[^\s]/g)
      ?.filter((x) => !x.startsWith("#")) ?? [];
  for (let i = 0; i < tokens.length; i++) {
    let j = i;
    if (tokens[j] === "/system") {
      if (tokens[++j] !== "script") continue;
    } else if (
      tokens[j] !== "/system/script" &&
      tokens[j] !== "/system/script/run" &&
      tokens[j] !== "/system/script/get"
    )
      continue;
    if (
      !["/system/script/run", "/system/script/get"].includes(tokens[j]) &&
      !["run", "get"].includes(tokens[++j])
    )
      continue;
    j++;
    if (["number", "numbers"].includes(tokens[j] ?? "") && tokens[j + 1] === "=") j += 2;
    if (tokens[j] === "[") {
      if (tokens[j + 1] !== "find") {
        external.add("Computed script reference");
        continue;
      }
      j += 2;
      if (tokens[j] === "where") j++;
      if (tokens[j] !== "name" || tokens[j + 1] !== "=") {
        external.add("Computed script reference");
        continue;
      }
      j += 2;
    }
    const name = tokens[j] ?? "";
    if (/^"[\s\S]*"$/.test(name) && !/[$\\]/.test(name)) scripts.add(name.slice(1, -1));
    else if (/^[\w.-]+$/.test(name) && !/^\d+$/.test(name)) scripts.add(name);
    else external.add("Computed script reference");
  }
  for (let i = 0; i < tokens.length; i++)
    if (tokens[i] === ":global" && tokens[i + 1]) external.add(`Global ${tokens[i + 1]}`);
  return { scripts, external };
}
type Target = {
  device: string;
  items: { script: ScriptSnapshot; state: "Create" | "Identical" | "Conflict" }[];
};
export function ScriptTransfer({
  device,
  devices,
  rows,
  initialScripts,
  close,
}: {
  device: string;
  devices: string[];
  rows: Row[];
  initialScripts: string[];
  close: () => void;
}) {
  const [query, setQuery] = useState("");
  const [roots, setRoots] = useState<string[]>(initialScripts),
    [targets, setTargets] = useState<string[]>([]);
  const [plan, setPlan] = useState<Target[]>([]),
    [notes, setNotes] = useState<string[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [results, setResults] = useState<string[]>([]);
  const toggle = (list: string[], name: string) =>
    list.includes(name) ? list.filter((x) => x !== name) : [...list, name];
  async function preview() {
    setBusy(true);
    setError("");
    setResults([]);
    setPlan([]);
    try {
      const names = new Map(rows.map((r) => [String(r.name), String(r[".id"])]));
      const visited = new Set<string>(),
        ordered: ScriptSnapshot[] = [],
        warnings = new Set<string>();
      async function visit(name: string) {
        if (visited.has(name)) return;
        visited.add(name);
        const id = names.get(name);
        if (!id) throw new Error(`Missing source dependency: ${name}`);
        const script = snapshot((await read(device, id))[0]);
        if (script.name !== name) throw new Error("Source changed. Reopen transfer.");
        const deps = references(script.source);
        for (const dependency of deps.scripts) await visit(dependency);
        for (const item of deps.external) warnings.add(`${name} · ${item}`);
        ordered.push(script);
      }
      for (const root of roots) await visit(root);
      const plans: Target[] = [];
      for (const target of targets) {
        const existing = new Map(
          (await read(target)).map((r) => [String(r.name), String(r[".id"])]),
        );
        const items: Target["items"] = [];
        for (const script of ordered) {
          const id = existing.get(script.name);
          const state = !id
            ? "Create"
            : JSON.stringify(snapshot((await read(target, id))[0])) === JSON.stringify(script)
              ? "Identical"
              : "Conflict";
          items.push({ script, state });
        }
        plans.push({ device: target, items });
      }
      setPlan(plans);
      setNotes([...warnings]);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function copy() {
    setBusy(true);
    setError("");
    setResults([]);
    for (const target of plan) {
      if (target.items.some((i) => i.state === "Conflict")) continue;
      try {
        for (const { script } of target.items) {
          const found = (await read(target.device)).find((r) => r.name === script.name);
          if (found) {
            if (
              JSON.stringify(snapshot((await read(target.device, String(found[".id"])))[0])) !==
              JSON.stringify(script)
            )
              throw new Error(`Conflict: ${script.name}`);
            continue;
          }
          const result = await postJson<{ message?: string; error?: string }>(path(target.device), {
            ...script,
            action: "create",
            preservePolicy: true,
          });
          if (!result.message || result.error)
            throw new Error(result.error || "Missing confirmation");
          setResults((old) => [...old, `${target.device} · Created ${script.name}`]);
        }
        setResults((old) => [...old, `${target.device} · Complete`]);
      } catch (e) {
        setResults((old) => [...old, `${target.device} · ${String(e)}`]);
      }
    }
    setBusy(false);
  }
  const eligible = plan.some(
    (t) =>
      t.items.every((i) => i.state !== "Conflict") && t.items.some((i) => i.state === "Create"),
  );
  return (
    <MonitorDialog
      open
      title="Copy scripts between routers"
      width={880}
      closeDisabled={busy}
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
      footer={
        <>
          <MonitorButton disabled={busy} onClick={close}>
            Close
          </MonitorButton>
          {plan.length > 0 && (
            <MonitorButton
              disabled={busy}
              onClick={() => {
                setPlan([]);
                setResults([]);
              }}
            >
              Change selection
            </MonitorButton>
          )}
          <MonitorButton
            icon={<ArrowRight size={15} />}
            variant="primary"
            disabled={
              busy ||
              !roots.length ||
              !targets.length ||
              (!!plan.length && (!eligible || !!results.length))
            }
            onClick={() => void (plan.length ? copy() : preview())}
          >
            {busy ? "Working…" : plan.length ? "Copy to eligible routers" : "Preview transfer"}
          </MonitorButton>
        </>
      }
    >
      <div className="rsc-transfer">
        <div className="rsc-route" aria-label="Transfer route">
          <div className="rsc-endpoint">
            <Router />
            <div>
              <small>Source router</small>
              <strong>{device}</strong>
            </div>
          </div>
          <div className="rsc-route-link">
            <span />
            <FileCode2 />
            <span />
          </div>
          <div className="rsc-endpoint">
            <GitFork />
            <div>
              <small>Destination</small>
              <strong>
                {targets.length === 1
                  ? targets[0]
                  : targets.length
                    ? `${targets.length} routers`
                    : "Choose routers"}
              </strong>
            </div>
          </div>
        </div>
        {!plan.length ? (
          <div className="rsc-transfer-picks">
            <PanelScrollArea className="max-h-[48vh]">
              <section aria-label="Source scripts">
                <h3>
                  <Layers size={17} /> Source scripts{" "}
                  <small>
                    {roots.length} / {rows.length}
                  </small>
                </h3>
                <TextInput
                  label="Search source scripts"
                  icon={<Search size={14} />}
                  placeholder="Find a script…"
                  value={query}
                  onChange={setQuery}
                />
                <div className="rsc-pick-list">
                  {rows
                    .filter((r) =>
                      String(r.name).toLowerCase().includes(query.trim().toLowerCase()),
                    )
                    .map((r) => String(r.name))
                    .map((name) => (
                      <label key={name} data-picked={roots.includes(name)}>
                        <Checkbox
                          checked={roots.includes(name)}
                          disabled={busy}
                          onCheckedChange={() => setRoots(toggle(roots, name))}
                        />
                        <code>{name}</code>
                      </label>
                    ))}
                  {!rows.some((r) =>
                    String(r.name).toLowerCase().includes(query.trim().toLowerCase()),
                  ) && <p>No matching scripts.</p>}
                </div>
              </section>
            </PanelScrollArea>
            <PanelScrollArea className="max-h-[48vh]">
              <section aria-label="Destination routers">
                <h3>
                  <GitFork size={17} /> Destination routers <small>{targets.length} selected</small>
                </h3>
                <PanelScrollArea className="max-h-[34vh]">
                  <div className="rsc-target-list">
                    {devices
                      .filter((d) => d !== device)
                      .map((name) => (
                        <label key={name} data-picked={targets.includes(name)}>
                          <Router size={18} />
                          <strong>{name}</strong>
                          <Checkbox
                            checked={targets.includes(name)}
                            disabled={busy}
                            onCheckedChange={() => setTargets(toggle(targets, name))}
                          />
                        </label>
                      ))}
                  </div>
                </PanelScrollArea>
                <p className="rsc-transfer-note">
                  <Layers size={16} /> Preview includes scripts referenced by literal name,
                  including nested dependencies.
                </p>
              </section>
            </PanelScrollArea>
          </div>
        ) : (
          <>
            <p>
              Identical scripts are reused. Conflicting destinations are skipped. Router
              configuration and runtime globals must exist separately.
            </p>
            {notes.length > 0 && (
              <PanelScrollArea className="max-h-[48vh]">
                <section>
                  <h3>Dependencies to verify</h3>
                  {notes.map((n) => (
                    <div key={n}>{n}</div>
                  ))}
                </section>
              </PanelScrollArea>
            )}
            {plan.map((target) => (
              <PanelScrollArea className="max-h-[48vh]" key={target.device}>
                <section>
                  <h3>
                    {target.device}
                    {target.items.some((i) => i.state === "Conflict") ? " · Blocked" : ""}
                  </h3>
                  {target.items.map((i) => (
                    <div className="rsc-transfer-entry" key={i.script.name}>
                      <code>{i.script.name}</code>
                      <small data-state={i.state}>
                        {roots.includes(i.script.name) ? "Selected" : "Dependency"} · {i.state}
                      </small>
                    </div>
                  ))}
                </section>
              </PanelScrollArea>
            ))}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div role="status">
          {results.map((r, i) => (
            <div key={i}>{r}</div>
          ))}
        </div>
      </div>
    </MonitorDialog>
  );
}
