import { displayDate, displayDateTime } from "../../lib/display-date";
import type { Provider } from "./memory-providers";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  Network,
  SlidersHorizontal,
  Cable,
  HardDrive,
  MemoryStick,
  Box,
  Cpu,
  Database,
  Download,
  RefreshCw,
  RotateCcw,
  Trash2,
  ShieldCheck,
} from "lucide-react";
import type { CSSProperties } from "react";
import type { EngineSettings, LocalProfile } from "../../../../src/embeddings/settings";
import type { Setup } from "../../../../src/embeddings/setup";
import type { RevisionCheck } from "../../../../src/embeddings/versions";
import type { Transfer } from "../../../../src/embeddings/transfer";
import { labels, mb, Meter, SetupPanel } from "./memory-setup";
import { api, withToken } from "../../services/api";
import { saveMemory } from "./memory-editors";
import { Checkbox, tipProps } from "../../kit";
import {
  MonitorButton,
  MonitorDialog,
  MonitorNote,
  MonitorPanel,
  StatusBadge,
  Segmented,
} from "../../components/monitoring-ui";
import { toast } from "../../lib/toast-action";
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
  providers?: Provider[];
  setup?: Setup & { bootId: string; waiting: boolean };
  engine: EngineSettings;
  version: string;
  source: string;
  models: Model[];
  rss: number;
  resources?: {
    cores: number;
    idle: number;
    available: number;
    limit: number;
    memory: number;
    tools: number;
  };
  free: number | null;
  toolSearch: boolean;
  tools: { status: string; done: number; total: number; profile?: string; reused?: number };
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
export const message = (e: unknown) => (e instanceof Error ? e.message : "Memory request failed");

/** Fetch on mount and after invalidations only. Reconnect recovers missed changes. */
export function useSnapshot<T>(path: string | null, live = true, revision = 0) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  const cancel = useCallback(() => pending.current?.abort(), []);
  const refresh = useCallback(() => {
    if (!path) return Promise.resolve();
    cancel();
    const request = new AbortController();
    pending.current = request;
    return api<T>(`/api/memory/${path}`, request.signal).then(
      (state) => {
        if (request.signal.aborted) return;
        setData(state);
        setError("");
      },
      (e) => {
        if (!request.signal.aborted) setError(message(e));
      },
    );
  }, [path, cancel]);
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
    if (path && live && typeof WebSocket !== "undefined") connect();
    return () => {
      closed = true;
      cancel();
      clearTimeout(timer);
      socket?.close();
    };
  }, [refresh, live, path, revision, cancel]);
  return { data, error, refresh };
}
export function IndexWorkers({
  data,
  onConfigure,
  onRefresh,
}: {
  data: Snapshot;
  onConfigure?: () => void;
  onRefresh?: () => void;
}) {
  const { resources } = data;
  return (
    <section className="ms-host" aria-label="Local indexing">
      <div className="ms-host-title">
        <h3>
          <Cpu size={17} />
          Local workers
        </h3>
        {onConfigure && (
          <MonitorButton size="sm" icon={<SlidersHorizontal />} onClick={onConfigure}>
            Worker settings
          </MonitorButton>
        )}
        {onRefresh && (
          <MonitorButton size="sm" icon={<RefreshCw />} onClick={onRefresh}>
            Refresh
          </MonitorButton>
        )}
      </div>
      <div className="ms-telemetry">
        {resources && (
          <>
            <div className="ms-pool">
              <strong>
                Auto · {resources.memory + resources.tools}/{resources.limit} workers
              </strong>
              <span className="ms-worker-slots" aria-hidden="true">
                {Array.from(
                  { length: Math.max(resources.limit, resources.memory + resources.tools) },
                  (_, i) => (
                    <i
                      key={i}
                      data-job={
                        i < resources.memory
                          ? "memory"
                          : i < resources.memory + resources.tools
                            ? "tools"
                            : "idle"
                      }
                    />
                  ),
                )}
              </span>
              <small>
                Memory {resources.memory} · Catalog {resources.tools}
              </small>
            </div>
            <div>
              <small>Idle CPU </small>
              <strong>
                {resources.idle.toFixed(1)}/{resources.cores} cores
              </strong>
              <meter
                min={0}
                max={resources.cores}
                value={resources.idle}
                aria-label="Idle CPU cores"
              />
            </div>
            <div>
              <small>
                <MemoryStick size={14} />
                Available RAM{" "}
              </small>
              <strong>≈ {mb(resources.available)}</strong>
            </div>
          </>
        )}
        <div>
          <small>Host process</small>
          <strong>{mb(data.rss)}</strong>
        </div>
        <div>
          <small>
            <HardDrive size={14} />
            Disk free
          </small>
          <strong>{data.free != null ? mb(data.free) : "—"}</strong>
        </div>
      </div>
    </section>
  );
}

/** Coverage is independent of readiness. An empty index has no measurable percentage. */
function Coverage({ label, done, total }: { label: string; done: number; total: number }) {
  const ratio = total > 0 ? Math.min(1, Math.max(0, done / total)) : null;
  return (
    <div
      className="ms-dial"
      role="img"
      aria-label={total > 0 ? `${label}: ${done} of ${total}` : `${label}: no total`}
    >
      <svg viewBox="0 0 100 100" aria-hidden="true" fill="none">
        <circle
          cx="50"
          cy="50"
          r="46"
          stroke="currentColor"
          opacity=".55"
          strokeWidth="5"
          pathLength="120"
          strokeDasharray=".6 1.4"
        />
        <circle cx="50" cy="50" r="38" stroke="var(--line-2)" strokeWidth="5" />
        <circle
          cx="50"
          cy="50"
          r="38"
          stroke="currentColor"
          strokeWidth="5"
          pathLength="100"
          strokeDasharray="100"
          strokeDashoffset={100 - (ratio ?? 0) * 100}
          transform="rotate(-90 50 50)"
        />
      </svg>
      <strong>{ratio === null ? "—" : `${Math.floor((done * 100) / total)}%`}</strong>
    </div>
  );
}

function useModelActions(data: Snapshot | undefined, refresh: () => Promise<void>) {
  const [busy, setBusy] = useState<Partial<Record<LocalProfile | "index", string>>>({});
  const pending = useRef(new Set<string>());
  const [confirmation, confirmModel] = useState<{
    model: Model;
    action: "remove" | "redownload";
  }>();
  const [tests, setTests] = useState<Record<string, string>>({});
  async function run(
    request: string | { action: "deletePrevious"; generationId: number; confirm: true },
    key?: LocalProfile,
  ) {
    const payload = typeof request === "string" ? { action: request } : request;
    const { action } = payload;
    const target = key ?? "index";
    if (pending.current.has(target)) return;
    pending.current.add(target);
    setBusy((old) => ({ ...old, [target]: action }));
    try {
      const result = await saveMemory<{ ms?: number; dimensions?: number }>(
        `/api/memory/${key ? "models" : "indexes"}`,
        key
          ? { key, action }
          : action === "continue"
            ? { action, bootId: data?.setup?.bootId }
            : payload,
      );
      if (key && result.ms !== undefined)
        setTests((x) => ({ ...x, [key]: `${result.dimensions} outputs · ${result.ms} ms` }));
      if (action === "remove" || action === "redownload") {
        confirmModel((old) => (old?.model.key === key ? undefined : old));
        if (key) setTests((prev) => ({ ...prev, [key]: "" }));
      }
      await refresh();
    } catch (e) {
      toast.error(message(e));
      if (action === "deletePrevious") await refresh();
    } finally {
      pending.current.delete(target);
      setBusy((old) => ({ ...old, [target]: undefined }));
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
  onSettings,
}: {
  onSettings?: (page: "sources" | "workers") => void;
}) {
  const { data, error, refresh } = useSnapshot<Snapshot>("engine");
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
  const [downloads, selectDownloads] = useState<Model[]>();
  const [deleteId, selectIndex] = useState<number>();
  if (error || !data)
    return (
      <MonitorPanel
        title="Memory engine"
        extra={<MonitorButton onClick={() => void refresh()}>Retry</MonitorButton>}
      >
        {error || "Reading engine status…"}
      </MonitorPanel>
    );
  const { engine, index, tools, models } = data;
  function profileName(key: string) {
    if (!key.startsWith("custom:")) return key;
    for (const p of data?.providers ?? []) {
      const match = p.verified.find((v) => v.profile === key);
      if (match) return `${p.name} · ${match.model}`;
    }
    return "Unavailable provider";
  }
  const active = index?.generations.find((x) => x.state === "active");
  const previous = index?.generations.find((x) => x.state === "previous");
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
  const eligible = models.filter((m) => !busy[m.key] && !m.removing && m.job?.status !== "running");
  const chosen = eligible.filter((m) =>
    downloads?.some((d) => d.key === m.key && d.installed === m.installed),
  );
  const transferBytes = chosen.reduce((sum, m) => sum + m.bytes, 0);
  const addedBytes = chosen.reduce((sum, m) => sum + (m.installed ? 0 : m.bytes), 0);
  const reserved = models.reduce(
    (sum, m) => sum + (!m.installed && m.job?.status === "running" ? m.bytes : 0),
    0,
  );
  const overQuota = addedBytes > 0 && bytes + reserved + addedBytes > quota;
  return (
    <section className="me-stack ms-page">
      <header className="ms-heading">
        <h2>Models &amp; indexes</h2>
        {data.setup && (
          <StatusBadge
            tone={data.setup.waiting ? "warn" : data.setup.phase === "ready" ? "good" : "default"}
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

        {onSettings && (
          <MonitorButton icon={<Cable />} onClick={() => onSettings("sources")}>
            Embedding sources
          </MonitorButton>
        )}
      </header>
      <SetupPanel data={data} busy={busy} run={run} />
      {index && !data.setup?.waiting && (!index.ready || engine.mode === "lexical") && (
        <MonitorNote tone="warn">
          {engine.mode === "lexical"
            ? "Lexical mode is selected."
            : "Selected provider is unavailable. Install its model or check the provider configuration."}{" "}
          Keyword search remains available.
        </MonitorNote>
      )}
      <div className="me-columns">
        <article className="ms-index">
          <div className="ms-index-head">
            <h3>
              <Database size={17} />
              Memory index
            </h3>
            <StatusBadge
              tone={index?.paused ? "warn" : index?.serving ? "good" : "default"}
              pulse={!!index?.busy}
            >
              {!index
                ? "Disabled"
                : index.paused
                  ? "Paused"
                  : index.busy
                    ? "Processing"
                    : building
                      ? "Building"
                      : index.serving
                        ? "Serving"
                        : "Lexical"}
            </StatusBadge>
          </div>
          <div className="ms-readout">
            <Coverage
              label="Memory index"
              done={focus?.indexed ?? 0}
              total={focus ? focus.indexed + focus.pending : 0}
            />
            <div>
              {focus ? (
                <>
                  <div className="ms-total">
                    <strong>{focus.indexed}</strong> / {focus.indexed + focus.pending} records
                  </div>
                  <b>
                    #{focus.id} · {profileName(focus.profile)} · {focus.state}
                  </b>
                </>
              ) : index ? (
                "No vector index"
              ) : (
                "Enable knowledge memory to index notes."
              )}
              {index?.serving && index.serving !== focus?.profile && (
                <small>Serving · {profileName(index.serving)}</small>
              )}
              {!!index?.lastBatchPerSecond && (
                <small>Last batch · {index.lastBatchPerSecond} records/s</small>
              )}
            </div>
          </div>
          {index && (
            <div className="ms-queue">
              {focus && (
                <>
                  <span>
                    Pending <b>{focus.pending}</b>
                  </span>
                  <span>
                    Failed <b data-failed={!!focus.failed}>{focus.failed}</b>
                  </span>
                  {!!focus.oldest && (
                    <span>
                      Oldest job{" "}
                      <b>{Math.max(0, Math.round((index.sampledAt - focus.oldest) / 1000))} s</b>
                    </span>
                  )}
                </>
              )}
              {index.p50 != null && (
                <span>
                  Vector p50 <b>{index.p50} ms</b>
                </span>
              )}
              {index.p95 != null && (
                <span>
                  p95 <b>{index.p95} ms</b>
                </span>
              )}
            </div>
          )}
          {index?.generations
            .filter((g) => g !== focus)
            .map((g) => (
              <div className="ms-generation" key={g.id}>
                <span>
                  #{g.id} · {profileName(g.profile)} · {g.state}
                </span>
                <code>
                  {g.indexed} / {g.indexed + g.pending}
                </code>
                {g.state === "previous" && (
                  <MonitorButton
                    size="sm"
                    variant="ghost"
                    icon={<Trash2 />}
                    disabled={!!busy.index}
                    onClick={() => selectIndex(g.id)}
                  >
                    Delete index
                  </MonitorButton>
                )}
              </div>
            ))}
          {!!index && (
            <div className="me-actions">
              {[
                "rebuild",
                index.paused ? "resume" : "pause",
                ...(building ? ["cancel"] : []),
                ...(index.generations.some((x) => x.failed) ? ["retry"] : []),
                ...(previous && !building ? ["rollback"] : []),
              ].map((a) => (
                <MonitorButton
                  key={a}
                  disabled={!!busy.index || engine.mode === "lexical"}
                  onClick={() => void run(a)}
                >
                  {a[0].toUpperCase() + a.slice(1)}
                </MonitorButton>
              ))}
            </div>
          )}
          {!index && "Enable knowledge memory to index notes."}
        </article>
        <article className="ms-index ms-tools">
          <div className="ms-index-head">
            <h3>
              <Network size={17} />
              Tool catalog
            </h3>
            <StatusBadge
              tone={
                !data.toolSearch
                  ? "default"
                  : tools.status === "ready"
                    ? "good"
                    : tools.status === "failed"
                      ? "bad"
                      : "default"
              }
              pulse={data.toolSearch && tools.status === "building"}
            >
              {data.toolSearch
                ? tools.status.charAt(0).toUpperCase() + tools.status.slice(1)
                : "Disabled"}
            </StatusBadge>
          </div>
          <div className="ms-readout">
            <Coverage
              label="Tool index"
              done={tools.done}
              total={data.toolSearch ? tools.total : 0}
            />
            <div>
              <div className="ms-total">
                {data.toolSearch ? (
                  <>
                    <strong>{tools.done}</strong> / {tools.total} tools
                  </>
                ) : (
                  "Tool search disabled"
                )}
              </div>
              <b>{profileName(tools.profile ?? engine.toolProfile)}</b>
            </div>
          </div>
          <div className="ms-queue">
            <code>find_tools</code>
            {data.toolSearch && !!tools.reused && (
              <span>
                <b>{tools.reused}</b> restored from cache
              </span>
            )}
          </div>
          <div className="me-actions">
            <MonitorButton
              disabled={!!busy.index || !data.toolSearch || tools.status === "building"}
              onClick={() => void run("tools")}
            >
              Rebuild catalog
            </MonitorButton>
          </div>
        </article>
      </div>
      <IndexWorkers
        data={data}
        onConfigure={onSettings ? () => onSettings("workers") : undefined}
      />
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
            {data.setup?.required.length ? (
              <span className="me-status">
                <ShieldCheck />
                {data.setup.required.length - data.setup.missing.length} of{" "}
                {data.setup.required.length} required{" "}
                {data.setup.required.length === 1 ? "file" : "files"} installed
              </span>
            ) : null}
            <div className="me-actions">
              <MonitorButton
                size="sm"
                disabled={!engine.downloads || !eligible.length}
                icon={<Download />}
                onClick={() => selectDownloads(eligible.filter((m) => !m.installed))}
              >
                Download models
              </MonitorButton>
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
          </div>
          <div className="me-line">
            <small>
              {engine.downloads
                ? "Compare with Hugging Face. Re-download keeps the pinned revision."
                : "Enable manual downloads in Settings for online checks."}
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
          <span data-over={bytes > quota}>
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
                        !!busy[m.key] ||
                        m.removing ||
                        ((a === "install" || a === "redownload") && !engine.downloads)
                      }
                      onClick={() =>
                        a === "remove" || a === "redownload"
                          ? confirmModel({ model: m, action: a })
                          : void run(a, m.key)
                      }
                    >
                      {busy[m.key] === a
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
      {previous && previous.id === deleteId && (
        <MonitorDialog
          open
          width={460}
          onOpenChange={(open) => {
            if (!open) selectIndex(undefined);
          }}
          eyebrow="Previous memory index"
          title={`Delete index #${previous.id} · ${profileName(previous.profile)}?`}
          description="You won’t be able to roll back to this index. Your memories, model files and active index will stay in place."
          footer={
            <>
              <MonitorButton onClick={() => selectIndex(undefined)}>Keep index</MonitorButton>
              <MonitorButton
                variant="danger"
                disabled={!!busy.index}
                onClick={() => {
                  selectIndex(undefined);
                  void run({ action: "deletePrevious", generationId: previous.id, confirm: true });
                }}
              >
                Delete permanently
              </MonitorButton>
            </>
          }
        >
          <div className="monitor-dialog-body me-stack ms-confirm">
            <strong>{labels[previous.profile] ?? profileName(previous.profile)}</strong>
            <span>
              {previous.indexed} indexed · {previous.pending} pending
            </span>
          </div>
        </MonitorDialog>
      )}
      {downloads && (
        <MonitorDialog
          open
          width={530}
          onOpenChange={(open) => {
            if (!open) selectDownloads(undefined);
          }}
          eyebrow="Local models"
          title="Download models"
          description="Selected models download in parallel. Each installed model keeps its pinned files until the replacement passes SHA-256 verification."
          footer={
            <>
              <MonitorButton onClick={() => selectDownloads(undefined)}>Cancel</MonitorButton>
              <MonitorButton
                variant="primary"
                disabled={!chosen.length || !engine.downloads || overQuota}
                onClick={() => {
                  selectDownloads(undefined);
                  for (const m of chosen) void run(m.installed ? "redownload" : "install", m.key);
                }}
              >
                Download selected · {mb(transferBytes)}
              </MonitorButton>
            </>
          }
        >
          <div className="monitor-dialog-body ms-downloads">
            <div className="me-line">
              <strong>
                {chosen.length} of {eligible.length} selected
              </strong>
              <MonitorButton
                size="sm"
                variant="ghost"
                onClick={() => selectDownloads(chosen.length === eligible.length ? [] : eligible)}
              >
                {chosen.length === eligible.length ? "Clear selection" : "Select all"}
              </MonitorButton>
            </div>
            {eligible.map((m) => (
              <label className="monitor-check ms-download-choice" key={m.key}>
                <Checkbox
                  aria-label={labels[m.key]}
                  checked={chosen.some((d) => d.key === m.key)}
                  onCheckedChange={(checked) =>
                    selectDownloads(
                      checked ? [...chosen, m] : chosen.filter((d) => d.key !== m.key),
                    )
                  }
                />
                <span>
                  {labels[m.key]}
                  <small>{m.installed ? "Re-download" : "Install"}</small>
                </span>
                <code>{mb(m.bytes)}</code>
              </label>
            ))}
            {overQuota && (
              <MonitorNote tone="warn">
                These models exceed the storage quota. Select fewer models or raise the quota in
                Settings.
              </MonitorNote>
            )}
          </div>
        </MonitorDialog>
      )}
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
                disabled={
                  !eligible.some((m) => m.key === selected.key) || (!deleting && !engine.downloads)
                }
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
          <summary>Checked {displayDateTime(new Date(result.checkedAt))}</summary>
          <small>Pinned</small>
          <code>{model.revision}</code>
          <small>
            Latest {result.modifiedAt && `· ${displayDate(new Date(result.modifiedAt))}`}
          </small>
          <code>{latest}</code>
        </details>
      )}
    </div>
  );
}
