import { ProviderConnect } from "../../components/provider-connect";
import { useState } from "react";
import {
  Cable,
  Network,
  Database,
  Boxes,
  RefreshCw,
  Plus,
  Trash2,
  Check,
  ShieldCheck,
} from "lucide-react";
import {
  MonitorPanel,
  MonitorDialog,
  MonitorButton,
  MonitorSelect,
  MonitorNote,
} from "../../components/monitoring-ui";
import { saveMemory } from "./memory-editors";
import type { Snapshot } from "./memory-engine";
import { toast } from "../../lib/toast-action";
import "./memory-providers.css";

export type Provider = {
  id: string;
  name: string;
  url: string;
  models: string[];
  verified: { profile: `custom:${string}`; model: string; dim: number }[];
};
type Scope = "memory" | "tools" | "both";
const likely = (name: string) =>
  /embed|bge|e5-|gte-|nomic|arctic|voyage|jina/i.test(name) && !/rerank/i.test(name);
export function ProviderPanel({ data, refresh }: { data: Snapshot; refresh: () => Promise<void> }) {
  const providers = data.providers ?? [];
  const [id, pick] = useState("");
  const [selected, select] = useState("");
  const [all, expand] = useState(false);
  const [dialog, open] = useState<"add" | "remove" | Scope>();
  const [busy, work] = useState("");
  const [error, fail] = useState("");
  const assigned = (v: Provider["verified"][number]) =>
    v.profile === data.engine.profile || v.profile === data.engine.toolProfile;
  const p =
    providers.find((item) => item.id === id) ??
    providers.find((item) => item.verified.some(assigned)) ??
    providers[0];
  const recommended =
    p?.models.filter((name) => likely(name) || p.verified.some((v) => v.model === name)) ?? [];
  const models = all || !recommended.length ? (p?.models ?? []) : recommended;
  const model = models.includes(selected)
    ? selected
    : (models.find((m) => p?.verified.some((v) => v.model === m && assigned(v))) ??
      models.find((m) => p?.verified.some((v) => v.model === m)) ??
      models[0]);
  const verified = p?.verified.findLast((v) => v.model === model);
  const memory = data.engine.profile === verified?.profile;
  const tools = data.engine.toolProfile === verified?.profile;
  const inUse = p?.verified.some(assigned);
  function change(next: string) {
    pick(next);
    select("");
    expand(false);
    fail("");
  }
  function show(next?: typeof dialog) {
    if (!busy) {
      open(next);
      fail("");
    }
  }
  async function run(action: string, body: Record<string, string> = {}, preferred?: string) {
    if (busy) return;
    work(action);
    fail("");
    try {
      if (action === "apply" && verified) {
        const engine = { ...data.engine };
        if (dialog === "both" || dialog === "memory") {
          engine.profile = verified.profile;
          engine.allowCloudMemory = true;
        }
        if (dialog === "both" || dialog === "tools") {
          engine.toolProfile = verified.profile;
          engine.allowCloudTools = true;
        }
        await saveMemory("/api/memory/engine", { version: data.version, engine });
        toast.success("Embedding profiles saved");
      } else {
        const result = await saveMemory<{ id: string }>("/api/memory/providers", {
          action,
          ...(action === "add" ? {} : { id: p.id }),
          ...body,
        });
        if (action === "add" || action === "remove") change(result.id);
        if (action === "add" && preferred) {
          select(preferred);
          expand(!likely(preferred));
        }
        if (action === "verify") toast.success("Embedding response verified");
      }
      open(undefined);
      await refresh();
    } catch (e) {
      fail(e instanceof Error ? e.message : "Provider request failed");
    } finally {
      work("");
    }
  }
  const adding = dialog === "add",
    removing = dialog === "remove";
  return (
    <MonitorPanel
      title="Provider connections"
      description="Discover and verify models from OpenAI-compatible endpoints."
      extra={
        <MonitorButton icon={<Plus />} disabled={!!busy} onClick={() => show("add")}>
          Add provider
        </MonitorButton>
      }
    >
      <div className="mp-hub">
        {providers.length > 1 && (
          <div className="me-actions">
            {providers.map((item) => (
              <MonitorButton
                key={item.id}
                variant={p === item ? "primary" : "glass"}
                disabled={!!busy}
                onClick={() => change(item.id)}
              >
                {item.name}
              </MonitorButton>
            ))}
          </div>
        )}
        {p ? (
          <>
            <div className="mp-route">
              <div className="mp-source">
                <span className="mp-symbol">
                  <Cable />
                </span>
                <div>
                  <small>PROVIDER</small>
                  <strong>{p.name}</strong>
                  <span>{new URL(p.url).host}</span>
                </div>
              </div>
              <div className="mp-center">
                <div className="me-line">
                  <small>
                    {models.length} OF {p.models.length} MODELS
                  </small>
                  {recommended.length > 0 && recommended.length < p.models.length && (
                    <button type="button" disabled={!!busy} onClick={() => expand(!all)}>
                      {all ? "Embedding candidates" : "Show all"}
                    </button>
                  )}
                </div>
                {model ? (
                  <MonitorSelect
                    label="Provider model"
                    size="md"
                    value={model}
                    disabled={!!busy}
                    onChange={(v) => {
                      select(v);
                      fail("");
                    }}
                    options={models.map((value) => ({ value, label: value }))}
                  />
                ) : (
                  <span>No models found</span>
                )}
                <div className="mp-info">
                  {verified ? (
                    <>
                      <ShieldCheck size={14} />
                      {verified.dim.toLocaleString("en-US")} dimensions · Verified
                    </>
                  ) : (
                    "Verify with a short sample before use"
                  )}
                </div>
              </div>
              <div className="mp-outputs" role="group" aria-label="Model assignments">
                {(["memory", "tools"] as const).map((role, i) => {
                  const active = i ? tools : memory;
                  return (
                    <button
                      type="button"
                      key={role}
                      data-on={active}
                      aria-label={`${active ? "Assigned to" : "Use for"} ${i ? "tool catalog" : "memory"}`}
                      disabled={!verified || active || !!busy}
                      onClick={() => show(role)}
                    >
                      {i ? <Boxes /> : <Database />}
                      {i ? "Tool catalog" : "Memory"}
                      <span>{active ? <Check /> : verified ? "Use" : "—"}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="me-line">
              <div className="me-actions">
                <MonitorButton
                  variant="ghost"
                  size="sm"
                  icon={<RefreshCw />}
                  disabled={!!busy}
                  onClick={() => void run("refresh")}
                >
                  {busy === "refresh" ? "Loading…" : "Refresh models"}
                </MonitorButton>
                <MonitorButton
                  variant="ghost"
                  size="sm"
                  disabled={!!busy || inUse}
                  title={
                    inUse
                      ? "Switch profiles in Settings before removing this connection"
                      : "Remove provider"
                  }
                  icon={<Trash2 />}
                  onClick={() => show("remove")}
                >
                  Remove provider
                </MonitorButton>
              </div>
              {verified ? (
                memory && tools ? (
                  <span className="mp-info">Assigned to both indexes</span>
                ) : (
                  <MonitorButton variant="primary" disabled={!!busy} onClick={() => show("both")}>
                    Use for both
                  </MonitorButton>
                )
              ) : (
                <MonitorButton
                  disabled={!!busy || !model}
                  variant="primary"
                  onClick={() => void run("verify", { model })}
                >
                  {busy === "verify" ? "Testing…" : "Verify model"}
                </MonitorButton>
              )}
            </div>
          </>
        ) : (
          <div className="mp-empty">
            <Network />
            <div>
              <strong>Connect a model endpoint</strong>
              <p>Discover models, test an embedding and choose where to use it.</p>
            </div>
          </div>
        )}
        {error && !dialog && <MonitorNote tone="bad">{error}</MonitorNote>}
      </div>
      {adding && (
        <ProviderConnect
          busy={!!busy}
          error={error}
          cancel={() => show()}
          connect={(form, model) => void run("add", form, model)}
        />
      )}
      {dialog && !adding && (
        <MonitorDialog
          open
          width={485}
          onOpenChange={(v) => {
            if (!v) show();
          }}
          eyebrow="Embedding providers"
          title={removing ? "Remove provider?" : "Review external processing"}
          description={
            removing
              ? "This removes the saved connection and its key. Memories are preserved."
              : `Send ${dialog === "both" ? "memories, tool descriptions" : dialog === "memory" ? "memories" : "tool descriptions"} and related queries to ${p.name}. This can incur usage charges and rebuild the selected indexes.`
          }
          footer={
            <>
              <MonitorButton disabled={!!busy} onClick={() => show()}>
                Cancel
              </MonitorButton>
              <MonitorButton
                variant={removing ? "danger" : "primary"}
                disabled={!!busy}
                type="submit"
                form="mp-form"
              >
                {busy ? "Working…" : removing ? "Remove connection" : "Allow & apply"}
              </MonitorButton>
            </>
          }
        >
          <form
            id="mp-form"
            className="monitor-dialog-body me-stack mp-form"
            onSubmit={(e) => {
              e.preventDefault();
              void run(removing ? "remove" : "apply");
            }}
          >
            <>
              <strong>{p?.url}</strong>
              {!removing && (
                <code>
                  {model} · {verified?.dim} dimensions
                </code>
              )}
            </>
            {error && <MonitorNote tone="bad">{error}</MonitorNote>}
          </form>
        </MonitorDialog>
      )}
    </MonitorPanel>
  );
}
