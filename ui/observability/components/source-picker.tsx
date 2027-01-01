import { useState } from "react";
import type { ReactNode } from "react";
import { Cpu, Cable, Orbit, ArrowRight, Check } from "lucide-react";
import { EmbeddingMap } from "../pages/memory/embedding-map";
import type { Snapshot } from "../pages/memory/memory-engine";
import { labels } from "../pages/memory/memory-setup";
import { MonitorSelect, MonitorButton, MonitorDialog } from "./monitoring-ui";
import { saveMemory } from "../pages/memory/memory-editors";
import { toast } from "../lib/toast-action";
import type { Profile } from "../../../src/embeddings/settings";

const sources = [
  ["Local model", Cpu],
  ["Custom provider", Cable],
  ["Subscription plans", Orbit],
] as const;
const scopes = [
  { value: "both", label: "Memory + tool catalog" },
  { value: "memory", label: "Memory only" },
  { value: "tools", label: "Tool catalog only" },
];

export function SourcePicker({
  data,
  refresh,
  onModels,
  children,
}: {
  data: Snapshot;
  onModels: () => void;
  refresh: () => Promise<void>;
  children: ReactNode;
}) {
  const { engine } = data;
  const [source, pick] = useState(
    (!data.index ? engine.toolProfile : engine.profile).startsWith("custom:") ? 1 : 0,
  );
  const [scope, target] = useState(
    !data.index && data.toolSearch ? "tools" : data.index && !data.toolSearch ? "memory" : "both",
  );
  const [selected, select] = useState("");
  const [pending, review] = useState<{ profile: Profile; label: string; version: string }>();
  const [busy, work] = useState(false);
  const local = data.models.flatMap(({ key, installed, removing, dim }) =>
    installed && !removing && key !== "clip" && key !== "rerank"
      ? [{ value: key, label: `${labels[key]} · ${dim}d` }]
      : [],
  );
  const custom = (data.providers ?? []).flatMap((p) =>
    p.verified.map((v) => ({ value: v.profile, label: `${p.name} · ${v.model}` })),
  );
  const name = (key: string) =>
    custom.find((m) => m.value === key)?.label ?? labels[key] ?? "Unavailable";
  const options = source === 0 ? local : custom;
  const current = scope === "tools" ? engine.toolProfile : engine.profile;
  const model = options.find((m) => m.value === (selected || current)) ?? options[0];
  const memory = scope !== "tools",
    tools = scope !== "memory";
  const same =
    (!memory || model?.value === engine.profile) && (!tools || model?.value === engine.toolProfile);
  async function apply() {
    if (!pending || busy) return;
    work(true);
    try {
      const next = { ...engine };
      const external = pending.profile.startsWith("custom:");
      if (memory) {
        next.profile = pending.profile;
        next.allowCloudMemory = external;
      }
      if (tools) {
        next.toolProfile = pending.profile;
        next.allowCloudTools = external;
      }
      await saveMemory("/api/memory/engine", { version: pending.version, engine: next });
      toast.success("Embedding source saved");
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Unable to switch models");
    } finally {
      work(false);
      review(undefined);
    }
  }
  return (
    <div className="em-board">
      <EmbeddingMap data={data} />
      <section className="em-assign" aria-label="Embedding source">
        <h3>Choose a source</h3>
        <div className="em-choices" role="group" aria-label="Model source">
          {sources.map(([label, Icon], index) => (
            <button
              key={label}
              type="button"
              aria-label={label}
              aria-pressed={source === index}
              disabled={busy}
              onClick={() => {
                pick(index);
                select("");
              }}
            >
              <Icon size={19} />
              <span>
                <strong>{label}</strong>
                <small>
                  {
                    [`${local.length} installed`, `${custom.length} verified`, "View usage only"][
                      index
                    ]
                  }
                </small>
              </span>
              <i>{source === index && <Check size={12} />}</i>
            </button>
          ))}
        </div>
        {source === 2 ? (
          <>
            <span>
              ChatGPT and Claude plans report usage through their local apps. Neither provides an
              embedding endpoint for these indexes. Your selected models stay active.
            </span>
            {children}
          </>
        ) : options.length ? (
          <>
            <div className="em-controls">
              <div>
                <span>Apply to</span>
                <MonitorSelect
                  label="Apply to"
                  disabled={busy}
                  value={scope}
                  onChange={(v) => {
                    target(v);
                    select("");
                  }}
                  options={scopes}
                  size="md"
                />
              </div>
              <div>
                <span>Embedding model</span>
                <MonitorSelect
                  label="Embedding model"
                  disabled={busy}
                  value={model.value}
                  onChange={select}
                  options={options}
                  size="md"
                />
              </div>
              <MonitorButton
                disabled={same || busy}
                variant={same ? "glass" : "primary"}
                icon={same ? <Check /> : <ArrowRight />}
                onClick={() =>
                  review({ profile: model.value, label: model.label, version: data.version })
                }
              >
                {same ? "Selected" : "Switch model"}
              </MonitorButton>
            </div>
            {!same && (
              <div className="em-preview" role="status">
                <h4>Proposed changes</h4>
                {[
                  { label: "Memory", current: engine.profile, included: memory },
                  { label: "Tool catalog", current: engine.toolProfile, included: tools },
                ].map((row) => (
                  <div key={row.label}>
                    <b>{row.label}</b>
                    <span>{name(row.current)}</span>
                    {row.included && row.current !== model.value ? (
                      <>
                        <ArrowRight size={14} />
                        <strong>{model.label}</strong>
                      </>
                    ) : (
                      <small>Unchanged</small>
                    )}
                  </div>
                ))}
                <p>
                  {source === 1
                    ? "The provider will receive selected content and search queries."
                    : "The selected collections will use local processing."}{" "}
                  Switching models may rebuild indexes.
                </p>
              </div>
            )}
          </>
        ) : (
          <div className="em-empty">
            {source === 0 ? (
              <>
                No local text models installed.{" "}
                <MonitorButton size="sm" onClick={onModels}>
                  Models &amp; indexes
                </MonitorButton>
              </>
            ) : (
              "Connect a provider and verify a model below."
            )}
          </div>
        )}
      </section>
      {pending && (
        <MonitorDialog
          open
          onOpenChange={(v) => {
            if (!v && !busy) review(undefined);
          }}
          title="Switch embedding model?"
          eyebrow={scopes.find((s) => s.value === scope)?.label}
          description={pending.label}
          footer={
            <>
              <MonitorButton disabled={busy} onClick={() => review(undefined)}>
                Cancel
              </MonitorButton>
              <MonitorButton disabled={busy} variant="primary" onClick={() => void apply()}>
                {busy ? "Saving…" : "Confirm switch"}
              </MonitorButton>
            </>
          }
        >
          <p className="monitor-dialog-body">
            {pending.profile.startsWith("custom:")
              ? `This sends ${scope === "both" ? "memories and tool descriptions" : memory ? "memories" : "tool descriptions"} and related searches to this provider and may incur charges. `
              : "Processing for this selection will run locally. "}
            Changing models can rebuild the selected indexes.
          </p>
        </MonitorDialog>
      )}
    </div>
  );
}
