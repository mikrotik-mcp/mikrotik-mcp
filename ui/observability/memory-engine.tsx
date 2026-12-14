import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  Box,
  Check,
  Cpu,
  Database,
  Download,
  RefreshCw,
  RotateCcw,
  Trash2,
  ShieldCheck,
} from "lucide-react";
import type { CSSProperties } from "react";
import type { EngineSettings, LocalProfile } from "../../src/embeddings/settings";
import type { Setup } from "../../src/embeddings/setup";
import type { RevisionCheck } from "../../src/embeddings/versions";
import type { Transfer } from "../../src/embeddings/transfer";
import { labels, mb, Meter, SetupPanel } from "./memory-setup";
import { api, withToken } from "./api";
import { MemorySelect, saveMemory } from "./memory-editors";
import { Field, NumberInput, tipProps } from "./kit";
import {
  MonitorButton,
  MonitorDialog,
  MonitorNote,
  MonitorPanel,
  MonitorSwitch,
  StatusBadge,
  Segmented,
} from "./monitoring-ui";
import { toast } from "./toast-action";
import "./memory-engine.css";

export type Model = {
  key: LocalProfile;
  repo: string;
  revision: string;
  dim: number;
  bytes: number;
  installed: boolean;
  present: boolean;
  removing: boolean;
  check?: RevisionCheck;
  warm: boolean;
  job?: Transfer & { elapsedMs: number; bytesPerSecond: number | null; etaSeconds: number | null };
};
type Generation = {
  id: number;
  profile: string;
  state: string;
  indexed: number;
  pending: number;
  failed: number;
  oldest: number | null;
};
export type Snapshot = {
  setup?: Setup & { bootId: string; waiting: boolean };
  engine: EngineSettings;
  version: string;
  source: string;
  models: Model[];
  rss: number;
  free: number | null;
  toolSearch: boolean;
  tools: { status: string; done: number; total: number; profile?: string };
  index: null | {
    generations: Generation[];
    sampledAt: number;
    serving: string | null;
    busy: boolean;
    lastBatchPerSecond: number;
    paused: boolean;
    ready: boolean;
    p50: number | null;
    p95: number | null;
  };
};
export const options = (values: string[]) =>
  values.map((value) => ({ value, label: labels[value] ?? value.replaceAll("_", " ") }));
const profiles = options(["mini", "mpnet", "bge", "english", "ollama", "openai"]);
export const message = (e: unknown) => (e instanceof Error ? e.message : "Memory request failed");

/** Fetch on mount and after invalidations only. Reconnect recovers missed changes. */
export function useSnapshot<T>(path: string, live = true) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const seq = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++seq.current;
    try {
      const state = await api<T>(`/api/memory/${path}`);
      if (n === seq.current) {
        setData(state);
        setError("");
      }
    } catch (e) {
      if (n === seq.current) setError(message(e));
    }
  }, [path]);
  useEffect(() => {
    let closed = false,
      socket: WebSocket | undefined,
      timer: ReturnType<typeof setTimeout> | undefined,
      delay = 1000;
    function connect() {
      if (closed) return;
      const url = new URL(withToken("/api/memory/live"), location.href);
      url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(url);
      socket.onmessage = () => void refresh();
      socket.onopen = () => {
        delay = 1000;
        void refresh();
      };
      socket.onclose = () => {
        if (!closed) {
          timer = setTimeout(connect, delay);
          delay = Math.min(delay * 2, 30000);
        }
      };
    }
    void refresh();
    if (live && typeof WebSocket !== "undefined") connect();
    return () => {
      closed = true;
      seq.current++;
      clearTimeout(timer);
      socket?.close();
    };
  }, [refresh, live]);
  return { data, error, refresh };
}
function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <small>{label}</small>
      <strong>{value}</strong>
    </div>
  );
}
function useModelActions(data: Snapshot | undefined, refresh: () => Promise<void>) {
  const [busy, setBusy] = useState("");
  const [confirmation, confirmModel] = useState<{
    model: Model;
    action: "remove" | "redownload";
  }>();
  const [tests, setTests] = useState<Record<string, string>>({});
  async function run(action: string, key?: LocalProfile) {
    setBusy(action + (key ?? ""));
    try {
      const result = await saveMemory<{ ms?: number; dimensions?: number }>(
        `/api/memory/${key ? "models" : "indexes"}`,
        key
          ? { key, action }
          : action === "continue"
            ? { action, bootId: data?.setup?.bootId }
            : { action },
      );
      if (key && result.ms !== undefined)
        setTests((x) => ({ ...x, [key]: `${result.dimensions} outputs · ${result.ms} ms` }));
      if (action === "remove" || action === "redownload") {
        confirmModel(undefined);
        if (key) setTests((prev) => ({ ...prev, [key]: "" }));
      }
      await refresh();
    } catch (e) {
      toast.error(message(e));
    } finally {
      setBusy("");
    }
  }
  return { busy, confirmation, confirmModel, tests, run };
}

/** Dismissing a dialog affects only this tab, never the server's admission decision. */
export function MemoryStartup({
  onModels,
  blocked = false,
}: {
  onModels: () => void;
  blocked?: boolean;
}) {
  const { data, refresh, error } = useSnapshot<Snapshot>("engine");
  const { run, busy } = useModelActions(data, refresh);
  const [opened, show] = useState<string>();
  const [dismissed, dismiss] = useState(() => {
    try {
      return sessionStorage.getItem("memory-setup-dismissed");
    } catch {
      return null;
    }
  });
  const setup = data?.setup;
  if (
    setup &&
    setup.bootId !== dismissed &&
    setup.bootId !== opened &&
    setup.waiting &&
    (setup.missing.length || setup.manual)
  )
    show(setup.bootId);
  if (!data || !setup || opened !== setup.bootId || blocked) return null;
  const close = () => {
    dismiss(setup.bootId);
    show(undefined);
    try {
      sessionStorage.setItem("memory-setup-dismissed", setup.bootId);
    } catch {}
  };
  return (
    <MonitorDialog
      open
      width={640}
      onOpenChange={(v) => {
        if (!v) close();
      }}
      eyebrow="MCP startup"
      title={setup.phase === "ready" ? "Memory is ready" : "Set up memory"}
      description="Local models and search indexes on this MCP host"
      footer={
        <>
          <MonitorButton onClick={close}>
            {setup.phase === "ready" ? "Done" : "Close"}
          </MonitorButton>
          <MonitorButton
            variant="primary"
            icon={<Database />}
            onClick={() => {
              close();
              onModels();
            }}
          >
            Models &amp; indexes
          </MonitorButton>
        </>
      }
    >
      <div className="monitor-dialog-body ms-dialog">
        {error && <MonitorNote tone="bad">{error}</MonitorNote>}
        <SetupPanel data={data} busy={busy} run={run} compact />
      </div>
    </MonitorDialog>
  );
}

export function MemoryEngine({
  settings = false,
  onSettings,
}: {
  settings?: boolean;
  onSettings?: () => void;
}) {
  const { data, error, refresh } = useSnapshot<Snapshot>("engine", !settings);
  const { busy, confirmation, confirmModel, tests, run } = useModelActions(data, refresh);
  const [checking, setChecking] = useState<LocalProfile | "all">();
  async function checkUpdates(key?: LocalProfile) {
    setChecking(key ?? "all");
    try {
      await saveMemory("/api/memory/models", { action: "check", key });
      await refresh();
    } catch (e) {
      toast.error(message(e));
    } finally {
      setChecking(undefined);
    }
  }
  const [filter, show] = useState<"all" | "installed" | "available">("all");
  if (error || !data)
    return (
      <MonitorPanel
        title="Memory engine"
        extra={<MonitorButton onClick={() => void refresh()}>Retry</MonitorButton>}
      >
        {error || "Reading engine status…"}
      </MonitorPanel>
    );
  if (settings) return <EngineForm data={data} refresh={refresh} />;
  const { engine, index, tools, models } = data;
  const active = index?.generations.find((x) => x.state === "active");
  const building = index?.generations.find((x) => ["building", "paused"].includes(x.state));
  const focus = building ?? active;
  const visible = models.filter(
    (m) => filter === "all" || m.installed === (filter === "installed"),
  );

  const installed = models.filter((m) => m.installed);
  const bytes = installed.reduce((sum, m) => sum + m.bytes, 0);
  const quota = engine.diskMB * 1048576;
  const color = (model: Model) => `var(--entity-${1 + (models.indexOf(model) % 6)})`;
  const updating = !!checking || models.some((m) => m.check?.status === "checking");
  const changed = models.filter((m) => m.check?.status === "changed").length;
  const failed = models.filter((m) => m.check?.status === "failed").length;
  const current = models.filter((m) => m.check?.status === "current").length;
  const selected = confirmation?.model;
  const deleting = confirmation?.action === "remove";
  const installing = models.some((x) => x.job?.status === "running");
  return (
    <section className="me-stack ms-page">
      <MonitorPanel
        title="Models & indexes"
        description="Retrieval health"
        extra={
          <div className="me-actions">
            {data.setup && (
              <StatusBadge
                tone={
                  data.setup.waiting ? "warn" : data.setup.phase === "ready" ? "good" : "default"
                }
              >
                {data.setup.waiting
                  ? "Calls waiting"
                  : data.setup.phase === "ready"
                    ? "Ready"
                    : "Setup needed"}
              </StatusBadge>
            )}
            <MonitorButton icon={<RefreshCw />} onClick={() => void refresh()}>
              Refresh
            </MonitorButton>
          </div>
        }
      >
        <SetupPanel data={data} busy={busy} run={run} />
        <div className="me-health">
          <div className="me-metrics">
            <Metric label={building ? "Building" : "Indexed"} value={focus?.indexed ?? 0} />
            <Metric label="Pending" value={focus?.pending ?? 0} />
            <Metric label="Failed" value={focus?.failed ?? 0} />
            <Metric
              label="Oldest job"
              value={
                focus?.oldest
                  ? `${Math.max(0, Math.round(((index?.sampledAt ?? focus.oldest) - focus.oldest) / 1000))} s`
                  : "—"
              }
            />
            <Metric label="Vector p50" value={index?.p50 != null ? `${index.p50} ms` : "—"} />
            <Metric label="Vector p95" value={index?.p95 != null ? `${index.p95} ms` : "—"} />
            <Metric label="Host process" value={mb(data.rss)} />
            <Metric label="Disk free" value={data.free ? mb(data.free) : "—"} />
          </div>
        </div>
        {index && !data.setup?.waiting && (!index.ready || engine.mode === "lexical") && (
          <MonitorNote tone="warn">
            {engine.mode === "lexical"
              ? "Lexical mode is selected."
              : "Selected provider is unavailable. Install its model or check the provider configuration."}{" "}
            Keyword search remains available.
          </MonitorNote>
        )}
      </MonitorPanel>
      <div className="me-columns">
        <MonitorPanel
          title="Memory index"
          extra={
            <StatusBadge tone={index?.serving ? "good" : "default"}>
              {index ? `Serving · ${index.serving ?? "lexical"}` : "Disabled"}
            </StatusBadge>
          }
          description={
            index?.paused
              ? "Paused"
              : index?.busy
                ? "Processing a batch"
                : index?.lastBatchPerSecond
                  ? `Last batch · ${index.lastBatchPerSecond} records/s`
                  : "Persistent SQLite queue"
          }
        >
          <div className="me-stack">
            {index?.generations.map((g) => (
              <div key={g.id}>
                <div className="me-line">
                  <span>
                    #{g.id} · {g.profile} · {g.state}
                  </span>
                  <code>
                    {g.indexed} / {g.indexed + g.pending}
                  </code>
                </div>
                <Meter
                  label={`Memory index ${g.id}`}
                  done={g.indexed}
                  total={g.indexed + g.pending}
                />
              </div>
            ))}
            {!!index && (
              <div className="me-actions">
                {[
                  "rebuild",
                  index.paused ? "resume" : "pause",
                  ...(building ? ["cancel"] : []),
                  ...(index.generations.some((x) => x.failed) ? ["retry"] : []),
                  ...(index.generations.some((x) => x.state === "previous") && !building
                    ? ["rollback"]
                    : []),
                ].map((a) => (
                  <MonitorButton
                    key={a}
                    disabled={!!busy || engine.mode === "lexical"}
                    onClick={() => void run(a)}
                  >
                    {a[0].toUpperCase() + a.slice(1)}
                  </MonitorButton>
                ))}
              </div>
            )}
            {!index && "Enable knowledge memory to index notes."}
          </div>
        </MonitorPanel>
        <MonitorPanel title="Tool catalog" description="Independent index for find_tools">
          <div className="me-stack">
            <div>
              <div className="me-line">
                <span>
                  {tools.profile ?? engine.toolProfile} ·{" "}
                  {data.toolSearch ? tools.status : "disabled"}
                </span>
                <code>
                  {tools.done} / {tools.total}
                </code>
              </div>
              <Meter label="Tool index" done={tools.done} total={tools.total} />
            </div>
            <div className="me-actions">
              <MonitorButton
                disabled={!!busy || !data.toolSearch || tools.status === "building"}
                onClick={() => void run("tools")}
              >
                Rebuild catalog
              </MonitorButton>
              <MonitorButton variant="ghost" onClick={onSettings}>
                Change profiles
              </MonitorButton>
            </div>
          </div>
        </MonitorPanel>
      </div>
      <MonitorPanel
        title="Local models"
        description="Quantized ONNX · CPU · Verified SHA-256. Import reads the host’s models/imports/<profile> folder."
        extra={
          <span className="me-status">
            <Database />
            {mb(bytes)} installed
          </span>
        }
      >
        <div className="ms-versions">
          <div className="me-line">
            <strong>Model revisions</strong>
            <MonitorButton
              size="sm"
              disabled={updating || !engine.downloads}
              icon={
                <RefreshCw
                  className={updating ? "animate-spin motion-reduce:animate-none" : undefined}
                />
              }
              onClick={() => void checkUpdates()}
            >
              {checking === "all" ? "Checking all…" : "Check all for updates"}
            </MonitorButton>
          </div>
          <div className="me-line">
            <small>
              {engine.downloads
                ? "Compare with Hugging Face. Re-download keeps the pinned revision."
                : "Enable manual downloads in Storage & engine for online checks."}
            </small>
            <div className="me-actions" role="status">
              {current > 0 && <StatusBadge tone="good">{current} up to date</StatusBadge>}
              {changed > 0 && <StatusBadge tone="warn">{changed} changed</StatusBadge>}
              {failed > 0 && <StatusBadge tone="bad">{failed} failed</StatusBadge>}
            </div>
          </div>
        </div>
        <div className="ms-filter">
          <Segmented
            label="Model availability"
            value={filter}
            onChange={show}
            options={[
              { label: `All ${models.length}`, value: "all" },
              {
                label: `Installed ${models.filter((m) => m.installed).length}`,
                value: "installed",
              },
              {
                label: `Available ${models.filter((m) => !m.installed).length}`,
                value: "available",
              },
            ]}
          />
          <span>
            Model storage · {quota ? Math.round((bytes * 100) / quota) : 0}% of {engine.diskMB} MiB
          </span>
        </div>
        <div className="ms-storage" aria-label="Model storage by profile" role="group">
          {installed.map((m) => (
            <span
              key={m.key}
              role="img"
              aria-label={`${labels[m.key]} · ${mb(m.bytes)}`}
              {...tipProps({
                title: labels[m.key],
                rows: [{ label: "On disk", value: mb(m.bytes), color: color(m) }],
              })}
              style={{
                backgroundColor: color(m),
                width: `${(m.bytes * 100) / Math.max(1, bytes, quota)}%`,
              }}
            />
          ))}
        </div>
        {!visible.length && <p>No models in this category.</p>}
        <div className="me-grid ms-catalog">
          {visible.map((m) => {
            const running = m.job?.status === "running";
            const incomplete = m.present && !m.installed;
            const recheck =
              checking === "all" || checking === m.key || m.check?.status === "checking";
            const used =
              data.setup?.required.find((r) => r.key === m.key)?.uses ??
              (data.setup
                ? []
                : [
                    ...(engine.profile === m.key ? ["Memory"] : []),
                    ...(engine.toolProfile === m.key ? ["Tools"] : []),
                  ]);
            return (
              <article
                className="me-card"
                key={m.key}
                data-on={m.installed}
                style={{ "--profile": color(m) } as CSSProperties}
              >
                <div className="me-line">
                  <span className="me-status">
                    {m.warm ? <Cpu /> : m.installed ? <ShieldCheck /> : <Box />}
                    {running
                      ? m.job?.source === "import"
                        ? "Importing"
                        : "Downloading"
                      : incomplete
                        ? "Incomplete"
                        : m.warm
                          ? "Warm"
                          : m.installed
                            ? "Installed"
                            : m.job?.status === "failed"
                              ? "Failed"
                              : "Available"}
                  </span>
                  <small>{used.join(" + ")}</small>
                </div>
                <strong>
                  <i aria-hidden="true" />
                  {labels[m.key]}
                </strong>
                <code>{m.repo}</code>
                <small>
                  {mb(m.bytes)} · {m.dim} {m.key === "rerank" ? "score" : "dimensions"}
                </small>
                <RevisionInfo
                  model={m}
                  loading={recheck}
                  disabled={updating || !engine.downloads}
                  onCheck={() => void checkUpdates(m.key)}
                />
                {running && m.job && (
                  <>
                    <Meter label={`${m.key} transfer`} done={m.job.done} total={m.job.total} />
                    <small>
                      {mb(m.job.done)} / {mb(m.job.total)} ·{" "}
                      {m.job.etaSeconds ? `~${m.job.etaSeconds}s remaining` : "Preparing…"}
                    </small>
                  </>
                )}
                {m.installed && tests[m.key] && (
                  <span className="me-status">
                    <Activity />
                    {tests[m.key]}
                  </span>
                )}
                <div className="me-actions">
                  {(running
                    ? ["cancel"]
                    : m.installed
                      ? ["test", ...(m.warm ? ["release"] : []), "redownload", "remove"]
                      : ["install", "import", ...(incomplete ? ["remove"] : [])]
                  ).map((a) => (
                    <MonitorButton
                      key={a}
                      variant={a === "install" ? "primary" : a === "remove" ? "ghost" : "glass"}
                      size="sm"
                      icon={
                        a === "install" ? (
                          <Download />
                        ) : a === "redownload" ? (
                          <RotateCcw />
                        ) : a === "remove" ? (
                          <Trash2 />
                        ) : undefined
                      }
                      disabled={
                        !!busy ||
                        m.removing ||
                        ((a === "install" || a === "redownload") && !engine.downloads) ||
                        (installing && ["redownload", "install", "import"].includes(a))
                      }
                      onClick={() =>
                        a === "remove" || a === "redownload"
                          ? confirmModel({ model: m, action: a })
                          : void run(a, m.key)
                      }
                    >
                      {busy === a + m.key
                        ? "Working…"
                        : a === "test"
                          ? "Test & warm"
                          : a === "redownload"
                            ? "Re-download"
                            : a[0].toUpperCase() + a.slice(1)}
                    </MonitorButton>
                  ))}
                </div>
              </article>
            );
          })}
        </div>
      </MonitorPanel>
      {selected && confirmation && (
        <MonitorDialog
          open
          onOpenChange={(open) => {
            if (!open) confirmModel(undefined);
          }}
          eyebrow="Local model"
          title={`${deleting ? "Remove" : "Re-download"} ${labels[selected.key]}?`}
          description={
            deleting
              ? "Remove the pinned files from this host. Stored memories and other revisions are preserved."
              : "Download the same pinned revision from Hugging Face. The current files stay in place until the replacement passes SHA-256 verification."
          }
          footer={
            <>
              <MonitorButton onClick={() => confirmModel(undefined)}>
                {deleting ? "Keep model" : "Cancel"}
              </MonitorButton>
              <MonitorButton
                variant={deleting ? "danger" : "primary"}
                disabled={!!busy || (!deleting && (installing || !engine.downloads))}
                onClick={() => void run(confirmation.action, selected.key)}
              >
                {deleting ? "Remove files" : `Download ${mb(selected.bytes)}`}
              </MonitorButton>
            </>
          }
        >
          <div className="monitor-dialog-body me-stack ms-confirm">
            <strong>{selected.repo}</strong>
            <code>{selected.revision}</code>
            {deleting && data.setup?.required.some((r) => r.key === selected.key) && (
              <MonitorNote tone="warn">
                This profile is in use. Features that require it will be unavailable until it is
                reinstalled.
              </MonitorNote>
            )}
          </div>
        </MonitorDialog>
      )}
    </section>
  );
}

function RevisionInfo({
  model,
  loading,
  disabled,
  onCheck,
}: {
  model: Model;
  loading: boolean;
  disabled: boolean;
  onCheck: () => void;
}) {
  const check = model.check;
  const result =
    check && (check.status === "current" || check.status === "changed") ? check : undefined;
  const latest = result?.revision;
  return (
    <div className="ms-revision">
      <div className="me-line">
        <small>{model.installed ? "Installed" : "Pinned"}</small>
        <code title={model.revision}>{model.revision.slice(0, 8)}</code>
        <span aria-hidden="true">→</span>
        <small>Latest</small>
        <code title={latest}>{loading ? "…" : (latest?.slice(0, 8) ?? "—")}</code>
      </div>
      <div className="me-line">
        {loading ? (
          <small>Checking…</small>
        ) : result ? (
          <StatusBadge tone={result.status === "current" ? "good" : "warn"}>
            {result.status === "current" ? "Up to date" : "New revision"}
          </StatusBadge>
        ) : check?.status === "failed" ? (
          <StatusBadge tone="bad">Check failed</StatusBadge>
        ) : (
          <small>Not checked</small>
        )}
        <MonitorButton
          size="sm"
          variant="ghost"
          disabled={disabled}
          onClick={onCheck}
          icon={<RefreshCw />}
        >
          Check for updates
        </MonitorButton>
      </div>
      {!loading && check?.status === "failed" && <small>{check.message}</small>}
      {!loading && result?.status === "changed" && (
        <small>The repository changed. New files require a verified project revision.</small>
      )}
      {!loading && result && (
        <details>
          <summary>Checked {new Date(result.checkedAt).toLocaleString()}</summary>
          <small>Pinned</small>
          <code>{model.revision}</code>
          <small>
            Latest {result.modifiedAt && `· ${new Date(result.modifiedAt).toLocaleDateString()}`}
          </small>
          <code>{latest}</code>
        </details>
      )}
    </div>
  );
}

const switches = [
  ["downloads", "Allow manual downloads"],
  ["rerank", "Rerank with MS MARCO"],
  ["images", "Index images with CLIP"],
  ["lessons", "Surface relevant lessons"],
  ["autoRecord", "Record tool activity"],
  ["autoArchive", "Archive stale activity hourly"],
  ["allowCloudMemory", "Allow OpenAI for memory"],
  ["allowCloudTools", "Allow OpenAI for tool search"],
] as const;
const numbers = [
  ["batchSize", "Batch size", 1, 32],
  ["workerLimit", "Model workers", 1, 4],
  ["ramMB", "Load budget (MB, 0 = off)", 0, 65536],
  ["activityLimit", "Tool activity rows", 100, 100000],
  ["rerankLimit", "Rerank candidates", 2, 16],
  ["timeoutMs", "Time budget (ms)", 100, 30000],
  ["candidates", "Candidates", 5, 100],
  ["graphDepth", "Graph depth", 0, 2],
  ["minimumSimilarity", "Minimum match (%)", 0, 100],
  ["duplicateThreshold", "Duplicate review (%)", 50, 100],
  ["idleSeconds", "Unload after (s)", 30, 3600],
  ["diskMB", "Model quota (MB)", 100, 32768],
  ["retentionDays", "Activity age (days)", 7, 3650],
] as const;
function EngineForm({ data, refresh }: { data: Snapshot; refresh: () => Promise<void> }) {
  const [draft, setDraft] = useState(data.engine);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(data.engine);
  function update(key: keyof EngineSettings, value: number | boolean | string) {
    setDraft((x) => ({ ...x, [key]: value }));
  }
  return (
    <MonitorPanel
      title="Search & retention"
      description={`${data.source} · ${dirty ? "Unsaved changes" : "Saved settings"}`}
    >
      <form
        className="me-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await saveMemory("/api/memory/engine", { engine: draft, version: data.version });
            await refresh();
            toast.success("Engine settings saved");
          } catch (e) {
            toast.error(message(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="me-grid">
          <MemorySelect
            label="Memory profile"
            value={draft.profile}
            options={profiles}
            onChange={(v) => update("profile", v)}
          />
          <MemorySelect
            label="Tool profile"
            value={draft.toolProfile}
            options={profiles}
            onChange={(v) => update("toolProfile", v)}
          />
          <MemorySelect
            label="Retrieval"
            value={draft.mode}
            options={options(["hybrid", "lexical"])}
            onChange={(v) => update("mode", v)}
          />
          {numbers.map(([key, label, min, max]) => {
            const multiplier = label.includes("%") ? 100 : 1;
            return (
              <Field key={key} label={label}>
                <NumberInput
                  label={label}
                  min={min}
                  max={max}
                  value={Math.round(draft[key] * multiplier)}
                  onChange={(v) => update(key, (v ?? 0) / multiplier)}
                />
              </Field>
            );
          })}
        </div>
        <div className="me-grid">
          {switches.map(([key, label]) => (
            <div className="me-line" key={key}>
              {label}
              <MonitorSwitch label={label} checked={draft[key]} onChange={(v) => update(key, v)} />
            </div>
          ))}
        </div>
        <MonitorNote
          tone={draft.profile === "openai" || draft.toolProfile === "openai" ? "warn" : undefined}
        >
          Changing profiles starts a separate index when the model is available. Install local
          models in Models &amp; indexes. OpenAI sends selected content and queries off this host
          using the server’s OPENAI_API_KEY. Ollama runs on loopback.
        </MonitorNote>
        <div className="me-actions">
          <MonitorButton type="submit" variant="primary" icon={<Check />} disabled={busy || !dirty}>
            Save engine settings
          </MonitorButton>
          <MonitorButton
            type="button"
            disabled={!dirty || busy}
            onClick={() => setDraft(data.engine)}
          >
            Discard changes
          </MonitorButton>
        </div>
      </form>
    </MonitorPanel>
  );
}
