import type { Account } from "../../../../src/observability/subscriptions";
import { SubscriptionCard } from "../../components/subscription-card";
import { ProviderPanel } from "./memory-providers";
import { SourcePicker } from "../../components/source-picker";
import { useId, useState } from "react";
import {
  ArrowUpRight,
  SlidersHorizontal,
  Check,
  Cpu,
  Database,
  FolderCog,
  Network,
  Cable,
  History,
  RefreshCw,
  RotateCcw,
  ScanSearch,
  ShieldCheck,
} from "lucide-react";
import {
  defaults,
  EngineSchema,
  profiles as builtin,
  externalProfile,
} from "../../../../src/embeddings/settings";
import type { EngineSettings } from "../../../../src/embeddings/settings";
import { NumberInput, TextInput, tipProps } from "../../kit";
import { IndexWorkers, message, options, useSnapshot } from "./memory-engine";
import type { Snapshot } from "./memory-engine";
import { saveMemory } from "./memory-editors";
import {
  MonitorButton,
  MonitorDialog,
  MonitorEmpty,
  MonitorNote,
  MonitorSearch,
  MonitorSelect,
  MonitorSwitch,
  Segmented,
} from "../../components/monitoring-ui";
import { toast } from "../../lib/toast-action";
import type { MemoryConfig } from "../../types";
import "./memory-settings.css";

type Key = keyof EngineSettings;
const groups = {
  search: { title: "Search & models", icon: ScanSearch },
  journal: { title: "Journal & retention", icon: History },
  privacy: { title: "Privacy & downloads", icon: ShieldCheck },
  resources: { title: "Storage & timeouts", icon: FolderCog },
  workers: { title: "Indexing workers", icon: Cpu },
};
type Group = keyof typeof groups;

// Copy and layout live here. Choices, ranges and reset values come from the server schema.
const fields = {
  profile: ["search", "Memory profile", "Embed knowledge and queries.", true],
  toolProfile: ["search", "Tool profile", "Find tools by meaning.", true],
  mode: ["search", "Retrieval", "Choose hybrid or keyword search."],
  rerank: ["search", "Rerank results", "Refine matches with MS MARCO."],
  images: ["search", "Index images", "Use CLIP for image search.", true],
  rerankLimit: ["search", "Rerank candidates", "Maximum matches to rescore.", true],
  candidates: ["search", "Candidates", "Matches to consider per search.", true],
  graphDepth: ["search", "Graph depth", "How many links to follow.", true],
  minimumSimilarity: ["search", "Minimum match", "Similarity required for retrieval.", true, "%"],
  duplicateThreshold: ["search", "Duplicate review", "Flag similar pairs for review.", true, "%"],
  autoRecord: ["journal", "Record tool activity", "Add tool calls to the journal."],
  autoArchive: ["journal", "Auto-archive", "Check for stale activity hourly."],
  lessons: ["journal", "Surface lessons", "Show relevant lessons to agents."],
  activityLimit: ["journal", "Activity limit", "Maximum number of activity rows.", true],
  retentionDays: ["journal", "Activity age", "Age threshold for archiving.", true, "days"],
  downloads: ["privacy", "Manual downloads", "Allow model downloads and update checks."],
  allowCloudMemory: [
    "privacy",
    "External providers for memory",
    "Allow external processing of knowledge and queries.",
    true,
  ],
  allowCloudTools: [
    "privacy",
    "External providers for tools",
    "Allow external processing of tool descriptions and queries.",
    true,
  ],
  workerLimit: [
    "workers",
    "Model workers",
    "Maximum shared by local models. Set 1 for serial indexing.",
  ],
  batchSize: ["workers", "Batch size", "Records or tools per batch, including external providers."],
  ramMB: [
    "workers",
    "Load budget",
    "Soft limit for loading models. Set 0 to use available memory automatically.",
    false,
    "MB",
  ],
  idleSeconds: [
    "workers",
    "Unload after",
    "Release an idle model after this many seconds.",
    false,
    "s",
  ],
  diskMB: ["resources", "Model quota", "Disk budget for local models.", true, "MB"],
  timeoutMs: ["resources", "Time budget", "Search timeout in milliseconds.", true, "ms"],
} satisfies Record<Key, [Group, string, string, boolean?, string?]>;
const keys = Object.keys(fields) as Key[];
const modes = EngineSchema.shape.mode.unwrap().options.map((value) => ({
  value,
  label: value.charAt(0).toUpperCase() + value.slice(1),
}));
const profiles = options([...builtin]);

function MemoryStack() {
  const id = useId();
  return (
    <svg className="mset-stack" viewBox="0 0 420 196" aria-hidden="true">
      <defs>
        <linearGradient id={id} x2="1" y2="1">
          <stop stopColor="var(--success)" stopOpacity=".58" />
          <stop offset=".53" stopColor="var(--success)" stopOpacity=".12" />
          <stop offset="1" stopColor="var(--entity-3)" stopOpacity=".55" />
        </linearGradient>
        <linearGradient id={`${id}-side`}>
          <stop stopColor="var(--entity-3)" stopOpacity=".42" />
          <stop offset=".49" stopColor="var(--success)" stopOpacity=".07" />
          <stop offset=".53" stopColor="var(--success)" stopOpacity=".65" />
          <stop offset="1" stopColor="var(--success)" stopOpacity=".18" />
        </linearGradient>
      </defs>
      {[false, true].map((flip) => (
        <g
          key={String(flip)}
          transform={flip ? "translate(420 0) scale(-1 1)" : undefined}
          fill="none"
          stroke="currentColor"
        >
          {[
            "M162 68 108 37H56L19 15",
            "M159 82 100 48H34",
            "M143 98 99 73H63L33 90H0",
            "M138 108H60L14 135",
            "M157 129 104 159H63L8 191",
            "M181 145 99 193",
          ].map((d, i) => (
            <g key={d}>
              <path d={d} opacity=".28" />
              <path className="mset-signal" d={d} style={{ animationDelay: `${-i * 1.3}s` }} />
            </g>
          ))}
          <circle cx="34" cy="48" r="3" />
          <circle cx="63" cy="73" r="2" fill="currentColor" />
          <circle cx="60" cy="108" r="3" fill="var(--popover)" />
          <circle cx="104" cy="159" r="2" fill="currentColor" />
        </g>
      ))}
      {[2, 1, 0].map((layer) => (
        <g
          key={layer}
          transform={`translate(210 ${59 + layer * 31})`}
          strokeLinejoin="round"
          stroke="currentColor"
          color={layer === 2 ? "var(--entity-3)" : "var(--success)"}
        >
          <path d="M-83 0v12q0 4 7 8l66 36q10 5 20 0l66-36q7-4 7-8V0Z" fill="var(--popover)" />
          <path d="M-83 0v12q0 4 7 8l66 36q10 5 20 0l66-36q7-4 7-8V0Z" fill={`url(#${id}-side)`} />
          <g transform="scale(1 .55) rotate(45)">
            <rect x="-62" y="-62" width="124" height="124" rx="12" fill="var(--popover)" />
            <rect
              x="-62"
              y="-62"
              width="124"
              height="124"
              rx="12"
              fill={`url(#${id})`}
              strokeWidth="2"
            />
            <rect x="-54" y="-54" width="108" height="108" rx="9" fill="none" opacity=".48" />
            {layer === 0 && <Database x="-31" y="-31" width="62" height="62" strokeWidth="1.5" />}
          </g>
          <path d="m-66 16 31 17" strokeWidth="2" strokeLinecap="round" />
          {[42, 50, 58].map((x) => (
            <circle key={x} cx={x} cy={52 - x * 0.55} r="1.7" fill="currentColor" />
          ))}
        </g>
      ))}
    </svg>
  );
}

function StorageEditor({
  config,
  close,
  onSaved,
}: {
  config: MemoryConfig;
  close: () => void;
  onSaved: () => void;
}) {
  const [path, setPath] = useState(config.dbPath);
  const [enabled, setEnabled] = useState(config.enabled);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const id = useId();
  return (
    <MonitorDialog
      open
      title="Manage storage"
      description="SQLite on this MCP host"
      dismissible={false}
      closeDisabled={busy}
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
      footer={
        <>
          <MonitorButton disabled={busy} onClick={close}>
            Cancel
          </MonitorButton>
          <MonitorButton
            form={id}
            type="submit"
            variant="primary"
            icon={<Check />}
            disabled={
              busy || !path.trim() || (path.trim() === config.dbPath && enabled === config.enabled)
            }
          >
            {busy ? "Saving…" : "Save settings"}
          </MonitorButton>
        </>
      }
    >
      <form
        className="monitor-dialog-body me-stack"
        id={id}
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            await saveMemory("/api/memory/config", { dbPath: path.trim(), enabled });
            onSaved();
            close();
            toast.success("Memory settings saved");
          } catch (e) {
            setError(message(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="me-line">
          <strong>Enable knowledge memory</strong>
          <MonitorSwitch
            label="Enable knowledge memory"
            checked={enabled}
            onChange={setEnabled}
            disabled={busy}
          />
        </div>
        <span>
          Disabling memory preserves stored data. Reconnect MCP clients after changing this switch.
        </span>
        <strong>Database path</strong>
        <TextInput
          label="Database path"
          mono
          required
          value={path}
          disabled={busy}
          onChange={setPath}
        />
        <MonitorNote tone="warn">
          Changing the path opens a different database. Existing knowledge stays in the original
          file.
        </MonitorNote>
        {error && (
          <MonitorNote tone="bad" role="alert">
            {error}
          </MonitorNote>
        )}
      </form>
    </MonitorDialog>
  );
}

function display(key: Key, value: EngineSettings[Key]) {
  const unit = fields[key][4];
  if (typeof value === "boolean") return value ? "On" : "Off";
  if (unit === "%") return `${Number((Number(value) * 100).toFixed(6))}%`;
  return unit ? `${value} ${unit}` : String(value);
}

function Control({
  name,
  choices,
  value,
  disabled,
  update,
}: {
  name: Key;
  choices: typeof profiles;
  value: EngineSettings[Key];
  disabled: boolean;
  update: (value: EngineSettings[Key]) => void;
}) {
  const [, label, , , unit] = fields[name];
  const schema = EngineSchema.shape[name].unwrap();
  if ("minValue" in schema) {
    const scale = unit === "%" ? 100 : 1;
    return (
      <NumberInput
        label={label}
        unit={unit}
        invalid={!schema.safeParse(value).success}
        disabled={disabled}
        value={Number((Number(value) * scale).toFixed(6))}
        min={schema.minValue === null ? undefined : schema.minValue * scale}
        max={schema.maxValue === null ? undefined : schema.maxValue * scale}
        onChange={(v) => {
          if (v !== null) update(v / scale);
        }}
      />
    );
  }
  if ("options" in schema)
    return (
      <MonitorSelect
        label={label}
        disabled={disabled}
        value={String(value)}
        options={name === "mode" ? modes : choices}
        onChange={(v) => update(schema.parse(v))}
      />
    );
  return (
    <MonitorSwitch label={label} checked={value === true} disabled={disabled} onChange={update} />
  );
}

/** Show which configured indexes can actually consume local worker slots. */
function WorkerRouting({ data }: { data: Snapshot }) {
  const { engine } = data;
  const route = (profile: EngineSettings["profile"], enabled: boolean) => {
    if (!enabled) return "Off";
    if (profile === "ollama") return "Ollama";
    return externalProfile(profile) ? "Provider" : "Local pool";
  };
  const memory = route(engine.profile, !!data.index && engine.mode === "hybrid");
  const tools = route(engine.toolProfile, data.toolSearch);
  return (
    <aside>
      <h3>Index routing</h3>
      <dl>
        <dt>
          <Database size={15} />
          Memory
        </dt>
        <dd>{memory}</dd>
        <dt>
          <Network size={15} />
          Tool catalog
        </dt>
        <dd>{tools}</dd>
      </dl>
      <p>
        <Cpu size={15} /> Local models share a worker limit. Free CPU and RAM determine how many can
        run at once.
      </p>
      <p>
        <Cable size={15} /> Providers and Ollama handle their own requests. Only batch size applies
        to those routes.
      </p>
    </aside>
  );
}

export type SettingsPage = "general" | "sources" | "workers";
type Props = {
  initialPage?: SettingsPage;
  config: MemoryConfig;
  revision: number;
  refreshing?: boolean;
  onSaved: () => void;
  onModels: () => void;
};
export function MemorySettings({
  initialPage = "general",
  config,
  revision,
  refreshing,
  onSaved,
  onModels,
}: Props) {
  const [page, setPage] = useState<SettingsPage>(initialPage);
  const general = page === "general";
  const { data, error, refresh } = useSnapshot<Snapshot>(
    config.enabled || !general ? "engine" : null,
    page === "workers",
    revision,
  );
  const [storage, editStorage] = useState(false);
  const [query, search] = useState("");
  const [advanced, toggle] = useState(false);
  const [draft, setDraft] = useState<Pick<Snapshot, "engine" | "version">>();
  const [review, showReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const choices = [
    ...profiles,
    ...(data?.providers ?? []).flatMap((p) =>
      p.verified.map((v) => ({ value: v.profile, label: `${p.name} · ${v.model}` })),
    ),
  ];
  const saved = data?.engine;
  const showValue = (k: Key, v: EngineSettings[Key]) =>
    choices.find((x) => x.value === v)?.label ?? display(k, v);
  const engine = draft?.engine ?? saved;
  const changed = keys.filter((k) => engine?.[k] !== saved?.[k]);
  const conflict = draft && draft.version !== data?.version;
  const dirty = changed.length > 0;
  const normalize = (text: string) => text.toLowerCase().replace(/[\s._-]+/g, "");
  const term = normalize(query);
  const matches = keys.filter((k) => {
    const [group, label, hint, extra] = fields[k];
    if (!term) return group === "workers" ? page === "workers" : advanced || !extra;
    return normalize(`memory.${k} ${groups[group].title} ${label} ${hint}`).includes(term);
  });
  const external = changed.some(
    (k) => (k.startsWith("allowCloud") && engine?.[k] === true) || externalProfile(engine?.[k]),
  );
  const invalidField =
    draft && changed.find((k) => !EngineSchema.shape[k].safeParse(draft.engine[k]).success);
  const needsPermission =
    engine &&
    ((externalProfile(engine.profile) && !engine.allowCloudMemory) ||
      (externalProfile(engine.toolProfile) && !engine.allowCloudTools));
  const invalid = !!invalidField || needsPermission;
  function section(group: Group) {
    const list = matches.filter((k) => fields[k][0] === group);
    if (!saved || !data || !engine || !list.length) return null;
    const { icon: Icon, title } = groups[group];
    return (
      <section className={`mset-group mset-${group}`}>
        <h3>
          <span>
            <Icon size={18} />
          </span>
          {title}
        </h3>
        {list.map((k) => {
          const [, label, hint] = fields[k];
          const reset = engine[k] !== defaults[k];
          const base = display(k, defaults[k]);
          return (
            <div key={k} className="mset-row" data-changed={changed.includes(k)}>
              <div
                className="mset-label"
                {...tipProps({
                  title: label,
                  sub: `memory.${k}`,
                  rows: [
                    { label: "Default", value: base },
                    { label: "Saved", value: showValue(k, saved[k]) },
                  ],
                })}
              >
                <strong>{label}</strong>
                <small>{hint}</small>
                {(advanced || term) && <code>memory.{k}</code>}
              </div>
              <div className="mset-controls">
                {reset && (
                  <MonitorButton
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    title={`Reset to ${base}`}
                    aria-label={`Reset ${label} to ${base}`}
                    icon={<RotateCcw />}
                    onClick={() => update(k, defaults[k])}
                  />
                )}
                <Control
                  choices={choices}
                  name={k}
                  value={engine[k]}
                  update={(v) => update(k, v)}
                  disabled={busy}
                />
              </div>
            </div>
          );
        })}
        {group === "search" && list.some((k) => k === "profile" || k === "toolProfile") && (
          <p>
            Changing a profile creates a separate index once the model is available. Ollama runs
            locally. External providers receive selected content and queries.
          </p>
        )}
      </section>
    );
  }
  function update(key: Key, value: EngineSettings[Key]) {
    if (!engine || !data) return;
    if (externalProfile(value)) toggle(true);
    const next = { ...engine, [key]: value };
    setDraft(
      keys.some((k) => next[k] !== data.engine[k])
        ? { engine: next, version: draft?.version ?? data.version }
        : undefined,
    );
  }
  async function save() {
    if (!draft || conflict || invalid || busy) return;
    setBusy(true);
    try {
      await saveMemory("/api/memory/engine", draft);
      await refresh();
      setDraft(undefined);
      showReview(false);
      toast.success("Engine settings saved");
    } catch (e) {
      setFailure(message(e));
    } finally {
      setBusy(false);
    }
  }
  const expanded = advanced || !!term;
  return (
    <div className="mset-page">
      <header>
        <div>
          <h2>Memory settings</h2>
          <p>
            {general
              ? "Manage local storage, retrieval and privacy."
              : page === "sources"
                ? "Choose how memory and tool descriptions are indexed."
                : "Balance indexing speed with available CPU and memory."}
          </p>
        </div>
        <div className="mset-actions">
          {!config.enabled && (
            <MonitorButton
              aria-label="Refresh"
              title="Refresh"
              disabled={refreshing || busy || dirty}
              onClick={onSaved}
              icon={<RefreshCw aria-hidden="true" className={refreshing ? "animate-spin" : ""} />}
            />
          )}
          <MonitorButton disabled={dirty || busy} variant="ghost" onClick={onModels}>
            Models &amp; indexes <ArrowUpRight aria-hidden="true" />
          </MonitorButton>
        </div>
      </header>
      <div className="mset-nav">
        <Segmented<SettingsPage>
          label="Memory settings"
          className="mset-tabs"
          value={page}
          onChange={(next) => {
            search("");
            setPage(next);
          }}
          options={[
            {
              label: (
                <>
                  <SlidersHorizontal size={16} />
                  General
                </>
              ),
              value: "general",
            },
            {
              label: (
                <>
                  <Cable size={16} />
                  Embedding sources
                </>
              ),
              value: "sources",
            },
            {
              label: (
                <>
                  <Cpu size={16} />
                  Workers
                </>
              ),
              value: "workers",
            },
          ]}
        />
      </div>
      {general && (
        <section className="mset-storage" data-enabled={config.enabled}>
          <MemoryStack />
          <div>
            <div className="mset-eyebrow">
              <Database size={14} />
              Local storage
            </div>
            <h3>
              Knowledge memory <span>{config.enabled ? "Enabled" : "Disabled"}</span>
            </h3>
            <code dir="ltr">{config.dbPath}</code>
            {!config.enabled && (
              <p className="mset-offline">
                Knowledge memory is disabled. Your stored data is preserved. Open{" "}
                <b>Manage storage</b>, turn on <b>Enable knowledge memory</b> and save. Reconnect
                your MCP clients to use memory.
              </p>
            )}
            {data && config.enabled && (
              <div className="mset-facts">
                <span>
                  Retrieval <b>{data.engine.mode === "hybrid" ? "Hybrid" : "Keyword"}</b>
                </span>
                <span>
                  Tool recording <b>{data.engine.autoRecord ? "Enabled" : "Off"}</b>
                </span>
                <span>
                  Downloads <b>{data.engine.downloads ? "Allowed" : "Blocked"}</b>
                </span>
              </div>
            )}
            <div className="mset-actions">
              <MonitorButton
                disabled={dirty || busy}
                title={dirty ? "Save or discard engine changes first" : undefined}
                icon={<FolderCog />}
                onClick={() => editStorage(true)}
                variant={config.enabled ? "glass" : "primary"}
              >
                Manage storage
              </MonitorButton>
            </div>
          </div>
        </section>
      )}
      {general && config.enabled && (
        <div className="mset-tools">
          <h3>{term ? `${matches.length} matching settings` : "Preferences"}</h3>
          <MonitorSearch
            label="Filter preferences"
            placeholder="Find a setting…"
            value={query}
            onChange={search}
          />
          <label>
            <MonitorSwitch label="Show advanced" checked={advanced} onChange={toggle} />
            Advanced
          </label>
        </div>
      )}
      {storage && (
        <StorageEditor config={config} onSaved={onSaved} close={() => editStorage(false)} />
      )}
      {(config.enabled || !general || draft) && (
        <>
          {error ? (
            <MonitorNote tone="bad" role="alert">
              {error}{" "}
              <MonitorButton size="sm" onClick={() => void refresh()}>
                Retry
              </MonitorButton>
            </MonitorNote>
          ) : (
            !data && <MonitorNote>Reading engine settings…</MonitorNote>
          )}
          {data && (
            <>
              {page === "sources" ? (
                dirty ? (
                  <MonitorNote tone="warn">
                    Save or discard your pending changes before switching embedding sources.
                  </MonitorNote>
                ) : (
                  <>
                    <SourcePicker data={data} refresh={refresh} onModels={onModels}>
                      <div className="me-columns">
                        <Plan provider="ChatGPT" />
                        <Plan provider="Claude" />
                      </div>
                    </SourcePicker>
                    <ProviderPanel data={data} refresh={refresh} />
                  </>
                )
              ) : page === "workers" ? (
                <>
                  <IndexWorkers data={data} onRefresh={refresh} />
                  <div className="mset-worker-layout">
                    {section("workers")}
                    <WorkerRouting data={data} />
                  </div>
                </>
              ) : !config.enabled ? null : matches.length ? (
                <div className="mset-grid">
                  <div>
                    {section("search")}
                    {expanded && section("privacy")}
                  </div>
                  <div>
                    {section("journal")}
                    {!expanded && section("privacy")}
                    {section("resources")}
                    {term && section("workers")}
                  </div>
                </div>
              ) : (
                <MonitorEmpty title="No matching settings" compact>
                  <MonitorButton onClick={() => search("")}>Clear search</MonitorButton>
                </MonitorEmpty>
              )}
              {dirty && (
                <div className="mset-save">
                  <div role="status">
                    <strong>
                      {changed.length} unsaved {changed.length === 1 ? "change" : "changes"}
                    </strong>
                    {conflict ? (
                      <small>
                        Settings changed elsewhere. Discard this draft to load the latest settings.
                      </small>
                    ) : invalidField ? (
                      <small>Enter a valid value for {fields[invalidField][1]}.</small>
                    ) : needsPermission ? (
                      <small>
                        Allow external processing for the selected profile in Advanced settings
                        under Privacy &amp; downloads, or choose another profile.
                      </small>
                    ) : null}
                  </div>
                  <div className="mset-actions">
                    <MonitorButton disabled={busy} onClick={() => setDraft(undefined)}>
                      Discard changes
                    </MonitorButton>
                    <MonitorButton
                      disabled={busy || invalid || conflict || !!error}
                      variant="primary"
                      onClick={() => {
                        setFailure("");
                        showReview(true);
                      }}
                    >
                      Review changes
                    </MonitorButton>
                  </div>
                </div>
              )}
              {review && engine && saved && (
                <MonitorDialog
                  open
                  confirm
                  title={external ? "Enable cloud access" : "Review changes"}
                  description={data.source}
                  closeDisabled={busy}
                  onOpenChange={(open) => {
                    if (!busy) showReview(open);
                  }}
                  footer={
                    <>
                      <MonitorButton disabled={busy} onClick={() => showReview(false)}>
                        Cancel
                      </MonitorButton>
                      <MonitorButton
                        variant="primary"
                        disabled={busy || invalid || conflict || !dirty}
                        icon={<Check />}
                        onClick={save}
                      >
                        {busy ? "Saving…" : "Save engine settings"}
                      </MonitorButton>
                    </>
                  }
                >
                  <div className="monitor-dialog-body me-stack">
                    {external && (
                      <MonitorNote tone="warn">
                        Selected providers can receive content and queries outside this host.
                      </MonitorNote>
                    )}
                    {changed.map((k) => (
                      <div key={k} className="me-line">
                        <strong>{fields[k][1]}</strong>
                        <span>
                          {showValue(k, saved[k])} → {showValue(k, engine[k])}
                        </span>
                      </div>
                    ))}
                    {(conflict || failure) && (
                      <MonitorNote tone="bad" role="alert">
                        {conflict
                          ? "Settings changed since review. Close this dialog and discard the draft."
                          : failure}
                      </MonitorNote>
                    )}
                  </div>
                </MonitorDialog>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

function Plan({ provider }: { provider: Account["provider"] }) {
  const snapshot = useSnapshot<Account>(`subscription?provider=${provider}`, false);
  return <SubscriptionCard provider={provider} {...snapshot} />;
}
