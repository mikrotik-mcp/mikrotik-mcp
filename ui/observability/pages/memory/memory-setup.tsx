import { useEffect, useState } from "react";
import {
  ArrowDownToLine,
  CircleCheck,
  Clock3,
  Database,
  Download,
  FolderInput,
  Layers3,
  LoaderCircle,
  Network,
  ShieldCheck,
  X,
} from "lucide-react";
import { transferStats } from "../../../../src/embeddings/transfer";
import { MonitorButton, MonitorNote, StatusBadge } from "../../components/monitoring-ui";
import type { Snapshot, Model } from "./memory-engine";
import type { LocalProfile } from "../../../../src/embeddings/settings";
import "./memory-setup.css";

export const labels: Record<string, string> = {
  mini: "MiniLM · Multilingual",
  mpnet: "MPNet · Multilingual",
  bge: "BGE-M3",
  english: "MiniLM · English",
  clip: "CLIP · Images",
  rerank: "MS MARCO · Reranker",
  ollama: "Ollama · Local",
  openai: "OpenAI · External",
};
export const mb = (n: number) =>
  n >= 1e9
    ? `${(n / 1e9).toFixed(2)} GB`
    : n > 0 && n < 1e6
      ? `${Math.max(1, Math.round(n / 1000))} KB`
      : `${(n / 1e6).toFixed(n > 0 && n < 1e8 ? 1 : 0)} MB`;
const pct = (done: number, total: number) =>
  total ? Math.min(100, Math.floor((done * 100) / total)) : 0;
function duration(seconds: number) {
  const n = Math.max(0, Math.round(seconds));
  if (n < 60) return `${n}s`;
  if (n < 3600) return `${Math.floor(n / 60)}m ${n % 60}s`;
  return `${Math.floor(n / 3600)}h ${Math.floor(n / 60) % 60}m`;
}
export function Meter({ done, total, label }: { done: number; total: number; label: string }) {
  const value = pct(done, total);
  return (
    <div className="me-bar" role="progressbar" aria-label={label} aria-valuenow={value}>
      <i style={{ width: `${value}%` }} />
    </div>
  );
}

const clock = (time: number) =>
  new Date(time).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

type Controls = {
  data: Snapshot;
  busy: Partial<Record<LocalProfile | "index", string>>;
  run: (action: string, key?: LocalProfile) => Promise<void>;
};
function TransferRow({ model, controls }: { model: Model; controls: Controls }) {
  const { data, busy, run } = controls;
  const { key, job } = model;
  const running = job?.status === "running";
  const blocked = !!busy[key] || model.removing;
  // Tick the display locally during slow files. The WebSocket supplies actual byte counts.
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  const sampled = job ? Math.max(now, job.startedAt + job.elapsedMs) : now;
  const stats = job ? transferStats(job, sampled) : null;
  const eta = stats?.etaSeconds;
  const completed = job?.status === "complete";
  const percent = job ? pct(job.done, job.total) : 0;
  const name = labels[key];
  return (
    <article className="ms-transfer" data-running={running}>
      <div className="me-line">
        <strong>{name}</strong>
        {running ? (
          <b>{percent}%</b>
        ) : (
          <StatusBadge tone={completed ? "good" : "warn"}>
            {completed
              ? "Verified"
              : job?.status === "failed"
                ? "Failed"
                : job?.status === "cancelled"
                  ? "Cancelled"
                  : "Required"}
          </StatusBadge>
        )}
      </div>
      <div className="me-line">
        <code>
          {job?.source === "import"
            ? "Import"
            : job?.source === "redownload"
              ? "Re-download"
              : "Download"}{" "}
          · {job ? `${mb(job.done)} / ` : ""}
          {mb(model.bytes)}
        </code>
        <small>{data.setup?.required.find((m) => m.key === key)?.uses.join(" + ")}</small>
      </div>
      {job && stats && (
        <>
          <Meter done={job.done} total={job.total} label={`${name} transfer`} />
          {running && (
            <code>
              {job.done === job.total ? "Verifying SHA-256…" : (job.file ?? "Preparing files…")}
            </code>
          )}
          <dl className="ms-timing">
            <div>
              <dt>Elapsed</dt>
              <dd>{duration(stats.elapsedMs / 1000)}</dd>
            </div>
            <div>
              <dt>Avg speed</dt>
              <dd>{stats.bytesPerSecond ? `${mb(stats.bytesPerSecond)}/s` : "—"}</dd>
            </div>
            <div>
              <dt>{running ? "Remaining" : "Finished"}</dt>
              <dd>
                {running
                  ? eta
                    ? `~${duration(eta)}`
                    : "Estimating…"
                  : job.finishedAt
                    ? clock(job.finishedAt)
                    : "—"}
              </dd>
            </div>
          </dl>
          {running && !!eta && (
            <small className="ms-estimate">
              <Clock3 />
              Estimated finish {clock(sampled + eta * 1000)} · transfer only
            </small>
          )}
          {job.error && <MonitorNote tone="warn">{job.error}</MonitorNote>}
        </>
      )}
      {(running || !model.installed) && (
        <div className="me-actions">
          {running ? (
            <MonitorButton disabled={blocked} icon={<X />} onClick={() => void run("cancel", key)}>
              Cancel transfer
            </MonitorButton>
          ) : (
            <>
              {data.engine.downloads && (
                <MonitorButton
                  disabled={blocked}
                  variant="primary"
                  icon={<Download />}
                  onClick={() => void run("install", key)}
                >
                  {job ? "Retry download" : "Download"}
                </MonitorButton>
              )}
              <MonitorButton
                disabled={blocked}
                icon={<FolderInput />}
                onClick={() => void run("import", key)}
              >
                Import
              </MonitorButton>
            </>
          )}
        </div>
      )}
    </article>
  );
}
export function SetupPanel({ compact = false, ...controls }: Controls & { compact?: boolean }) {
  const { data, busy, run } = controls;
  const { index, engine, setup, tools, models } = data;
  if (!setup) return null;
  const missing = setup.missing;
  const required = setup.required;
  const generation =
    index?.generations.find((g) => ["building", "paused"].includes(g.state)) ??
    index?.generations.find((g) => g.state === "active");
  const selected = models
    .filter(
      (m) =>
        (missing.includes(m.key) || m.job) && (!compact || required.some((r) => r.key === m.key)),
    )
    .sort(
      (a, b) =>
        Number(b.job?.status === "running") - Number(a.job?.status === "running") ||
        Number(a.installed) - Number(b.installed),
    );
  const available = selected.filter(
    (m) => missing.includes(m.key) && !busy[m.key] && !m.removing && m.job?.status !== "running",
  );
  const count = required.length - missing.length;
  const hybrid = !!index && engine.mode === "hybrid";
  const steps = [
    {
      label: "Model files",
      icon: ArrowDownToLine,
      detail: required.length ? `${count} of ${required.length} installed` : "None required",
      ready: !missing.length,
      progress: required.length ? pct(count, required.length) : 100,
    },
    {
      label: "Memory vectors",
      icon: Database,
      detail: !hybrid
        ? index
          ? "Lexical"
          : "Disabled"
        : generation
          ? `${generation.indexed} of ${generation.indexed + generation.pending} records`
          : "No generation",
      ready: !hybrid || !!(generation?.state === "active" && !generation.pending && index?.ready),
      progress: generation ? pct(generation.indexed, generation.indexed + generation.pending) : 0,
    },
    {
      label: "Tool catalog",
      icon: Network,
      detail: data.toolSearch
        ? `${tools.done} of ${tools.total} ${tools.total === 1 ? "tool" : "tools"}`
        : "Disabled",
      ready: !data.toolSearch || tools.status === "ready",
      progress: pct(tools.done, tools.total),
    },
  ];
  const active = setup.phase !== "ready";
  if (!compact && !active && !setup.waiting && !selected.length) return null;
  const headline =
    setup.phase === "downloading"
      ? "Downloading model files"
      : setup.phase === "importing"
        ? "Importing from disk"
        : setup.phase === "verifying"
          ? "Verifying files"
          : setup.phase === "missing"
            ? "Local models required"
            : setup.message;
  return (
    <section className="ms-setup" aria-label="Model setup">
      {compact && (
        <div className="ms-pipeline">
          {steps.map(({ label, detail, icon: Icon, ready, progress }) => (
            <div key={label} data-ready={ready}>
              <span className="ms-step-icon">
                <Icon />
              </span>
              <div>
                <strong>{label}</strong>
                <small>{detail}</small>
              </div>
              {ready ? <CircleCheck /> : progress > 0 ? <b>{progress}%</b> : <Clock3 />}
            </div>
          ))}
        </div>
      )}
      {(active || setup.waiting || compact) && (
        <div className="ms-status" role="status">
          {setup.manual ? (
            <Layers3 />
          ) : active ? (
            <LoaderCircle className="animate-spin motion-reduce:animate-none" />
          ) : (
            <ShieldCheck />
          )}
          <div>
            <strong>{active ? headline : "Setup complete"}</strong>
            {setup.waiting && <p>MCP tools are on hold. Clients receive a retry time.</p>}
            {!setup.waiting && !active && <p>MCP tools are ready.</p>}
            {setup.phase === "embedding" && !!setup.etaSeconds && (
              <p>About {duration(setup.etaSeconds)} left for memory.</p>
            )}
            {setup.phase === "indexing" && !!setup.etaSeconds && (
              <p>About {duration(setup.etaSeconds)} left for the catalog.</p>
            )}
          </div>
        </div>
      )}
      {available.length > 0 && (
        <div className="ms-guide">
          <p>
            {engine.downloads
              ? "Download models individually or in parallel from Hugging Face."
              : "Downloads are disabled. Use offline import."}{" "}
            The host checks SHA-256 and builds indexes automatically.
          </p>
          {engine.downloads && available.length > 1 && (
            <MonitorButton
              size="sm"
              icon={<Download />}
              onClick={() => {
                for (const m of available) void run("install", m.key);
              }}
            >
              Download required ({available.length})
            </MonitorButton>
          )}
          <details>
            <summary>Offline import instructions</summary>
            <p>
              Copy the pinned revision into the server’s model folder, keeping the onnx subfolder.
              Then select Import. The default root is <code>~/.mikrotik-mcp/models</code> unless
              MIKROTIK_MODELS_DIR is set.
            </p>
            {models
              .filter((m) => missing.includes(m.key))
              .map((m) => (
                <p key={m.key}>
                  <code>
                    {m.repo} @ {m.revision}
                  </code>{" "}
                  → <code>imports/{m.key}/</code>
                </p>
              ))}
          </details>
        </div>
      )}
      {selected.map((m) => (
        <TransferRow key={m.key} model={m} controls={controls} />
      ))}
      {setup.waiting && setup.manual && (
        <div className="ms-bypass">
          <MonitorButton size="sm" disabled={!!busy.index} onClick={() => void run("continue")}>
            Allow calls without waiting
          </MonitorButton>
          <small>For this server session only. Search may use keywords.</small>
        </div>
      )}
    </section>
  );
}
