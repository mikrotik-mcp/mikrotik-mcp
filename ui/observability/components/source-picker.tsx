import { useState } from "react";
import type { ReactNode } from "react";
import { Cpu, Cable, Orbit, ArrowRight } from "lucide-react";
import type { Snapshot } from "../pages/memory/memory-engine";
import { labels } from "../pages/memory/memory-setup";
import { MonitorPanel, MonitorSelect, MonitorButton, MonitorDialog } from "./monitoring-ui";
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
  children,
}: {
  data: Snapshot;
  refresh: () => Promise<void>;
  children: ReactNode;
}) {
  const { engine } = data;
  const [source, pick] = useState(engine.profile.startsWith("custom:") ? 1 : 0);
  const [scope, target] = useState("both");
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
    <MonitorPanel
      title="Embedding source"
      description="Choose the model used to index and search each collection."
      bodyClassName="me-stack"
    >
      <div className="me-columns">
        <div className="source-current">
          <span>Memory</span>
          <strong>{name(engine.profile)}</strong>
        </div>
        <div className="source-current">
          <span>Tool catalog</span>
          <strong>{name(engine.toolProfile)}</strong>
        </div>
      </div>
      <div className="me-actions" role="group" aria-label="Model source">
        {sources.map(([label, Icon], index) => (
          <MonitorButton
            key={label}
            aria-pressed={source === index}
            variant={source === index ? "primary" : "glass"}
            icon={<Icon />}
            onClick={() => {
              pick(index);
              select("");
            }}
          >
            {label}
          </MonitorButton>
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
        <div className="source-controls">
          <MonitorSelect
            label="Apply to"
            value={scope}
            onChange={(v) => {
              target(v);
              select("");
            }}
            options={scopes}
            size="md"
          />
          <MonitorSelect
            label="Embedding model"
            value={model.value}
            onChange={select}
            options={options}
            size="md"
          />
          <MonitorButton
            disabled={same || busy}
            icon={<ArrowRight />}
            onClick={() =>
              review({ profile: model.value, label: model.label, version: data.version })
            }
          >
            {same ? "Selected" : "Switch model"}
          </MonitorButton>
        </div>
      ) : (
        <span>
          {source === 0
            ? "Download a local text model below."
            : "Connect a provider and verify a model below."}
        </span>
      )}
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
          {pending.profile.startsWith("custom:")
            ? `This sends ${scope === "both" ? "memories and tool descriptions" : memory ? "memories" : "tool descriptions"} and related searches to this provider and may incur charges. `
            : "Processing for this selection will run locally. "}
          Changing models can rebuild the selected indexes.
        </MonitorDialog>
      )}
    </MonitorPanel>
  );
}
