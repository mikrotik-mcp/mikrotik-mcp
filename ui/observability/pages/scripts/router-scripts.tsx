import { PanelScrollArea } from "../../app/dashboard-scroll";
import { Fragment, useEffect, useRef, useState } from "react";
import { RowMenu, RowMore } from "../../kit/table";
import { RowDrawer } from "../../kit/drawer";
import type { ScriptVersion, ScriptSnapshot } from "../../../../src/observability/script-versions";
import { diffLines } from "../../../../src/core/diff";
import { UnifiedDiff } from "../../components/diff-view";
import { ScriptPolicyPicker } from "./script-policy-picker";
import { ScriptTransfer } from "./script-transfer";
import { SourceEditor } from "./router-script-editor";
import {
  Activity,
  Braces,
  FileCode2,
  GitFork,
  Plus,
  RefreshCw,
  ShieldCheck,
  UserRound,
  Square,
} from "lucide-react";
import { api, postJson } from "../../services/api";
import { Field, TextInput } from "../../kit/field";
import {
  MonitorPanel,
  MonitorButton,
  MonitorSelect,
  MonitorDialog,
  MonitorTabs,
  MonitorSwitch,
  PageIntro,
} from "../../components/monitoring-ui";
import { useRouterGrammar } from "../../components/routeros-code";
import { staticSpans } from "../terminal/terminal-highlight";
import "./router-scripts.css";

type Section = "scripts" | "jobs" | "environment";
type Row = Record<string, unknown>;
type Devices = { names: string[]; default: string; readOnly: boolean };
const endpoint = "/api/router-scripts";
const sections: { value: Section; label: string }[] = [
  { value: "scripts", label: "Scripts" },
  { value: "jobs", label: "Jobs" },
  { value: "environment", label: "Environments" },
];
const empty = {
  id: "",
  name: "",
  source: "",
  comment: "",
  policy: "",
  skipPermissions: false,
  value: "",
};
const text = (value: unknown) =>
  value == null
    ? ""
    : typeof value === "string"
      ? value
      : Array.isArray(value)
        ? value.join(",")
        : typeof value === "object"
          ? JSON.stringify(value)
          : String(value);

function displayEnvironmentValue(value: unknown): string {
  if (typeof value !== "string") return text(value);
  return value.replace(/(?:%[0-9a-f]{2})+/gi, (encoded) => {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return encoded;
    }
  });
}

function versionText(s: ScriptSnapshot) {
  return [
    `Name: ${s.name}`,
    `Comment: ${s.comment}`,
    `Policies: ${s.policy}`,
    `Skip caller permission check: ${s.skipPermissions}`,
    "",
    s.source,
  ].join("\n");
}
function RevisionPreview({
  version,
  previous,
}: {
  version: ScriptVersion;
  previous?: ScriptVersion;
}) {
  const [view, setView] = useState<"source" | "changes">(previous ? "changes" : "source");
  const ready = useRouterGrammar();
  const script = version.script;
  const tokens = (line: ReturnType<typeof staticSpans>[number]) =>
    line.map((token, i) => (
      <span key={i} style={{ color: token.color }}>
        {token.text}
      </span>
    ));
  return (
    <div className="rsc-preview routeros-syntax">
      {previous && (
        <MonitorTabs
          label="Revision preview"
          value={view}
          onChange={setView}
          tabs={[
            { value: "changes", label: `Changes from v${previous.revision}` },
            { value: "source", label: "Full source" },
          ]}
        />
      )}
      {view === "changes" && previous ? (
        <UnifiedDiff
          unified={diffLines(versionText(previous.script), versionText(script)).unified}
          renderLine={(line) =>
            ready && /^[ +-]/.test(line) && !/^---|^\+\+\+/.test(line) ? (
              <>
                {line[0]}
                {tokens(staticSpans(line.slice(1))[0] ?? [])}
              </>
            ) : (
              line
            )
          }
        />
      ) : (
        <>
          <div className="rsc-filebar">
            <FileCode2 size={16} />
            <strong>{script.name}</strong>
            <small>{script.source.split("\n").length} lines</small>
          </div>
          <PanelScrollArea className="max-h-[45vh]">
            <pre className="rsc-codepage" aria-label="Saved RouterOS source">
              <code>
                {(ready
                  ? staticSpans(script.source)
                  : script.source.split("\n").map((text) => [{ text }])
                ).map((line, i) => (
                  <span className="rsc-codeline" data-line={i + 1} key={i}>
                    {tokens(line)}
                    {"\n"}
                  </span>
                ))}
              </code>
            </pre>
          </PanelScrollArea>
          <details className="rsc-version-settings">
            <summary>Saved settings</summary>
            <dl className="rsc-detail">
              <dt>Comment</dt>
              <dd>{script.comment || "—"}</dd>
              <dt>Policies</dt>
              <dd>{script.policy || "—"}</dd>
              <dt>Skip caller permission check</dt>
              <dd>{script.skipPermissions ? "Yes" : "No"}</dd>
            </dl>
          </details>
        </>
      )}
    </div>
  );
}
function JobRecord({
  row,
  readOnly,
  busy,
  details,
  stop,
}: {
  row: Row;
  readOnly: boolean;
  busy: boolean;
  details: () => void;
  stop: () => void;
}) {
  const id = text(row[".id"]);
  const script = text(row.script);
  const started = text(row.started);
  const parts = /^(\d{4}-\d{2}-\d{2})[ T](.+)$/.exec(started);
  const policies = text(row.policy)
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  return (
    <article className="rsc-record rsc-job-line">
      <div className="rsc-job-clock">
        <strong>{parts?.[2] || started || "—"}</strong>
        {parts && <small>{parts[1]}</small>}
      </div>
      <div className="rsc-job-body">
        <div className="rsc-job-identity">
          <h3>{script || id}</h3>
          {script && script !== id && <code>{id}</code>}
        </div>
        <div className="rsc-job-context">
          <span>
            <UserRound size={13} aria-label="Owner" />
            {text(row.owner) || "—"}
          </span>
          {policies.length > 0 && (
            <details>
              <summary>
                <ShieldCheck size={14} />
                {policies.length} {policies.length === 1 ? "policy" : "policies"}
              </summary>
              <div className="rsc-job-policies">
                {policies.map((policy) => (
                  <code key={policy}>{policy}</code>
                ))}
              </div>
            </details>
          )}
        </div>
      </div>
      <div className="rsc-job-tools">
        <MonitorButton size="sm" onClick={details}>
          Details
        </MonitorButton>
        {!readOnly && (
          <MonitorButton size="sm" disabled={busy} icon={<Square size={11} />} onClick={stop}>
            Stop job
          </MonitorButton>
        )}
        <RowMore />
      </div>
    </article>
  );
}
export function RouterScripts() {
  const [devices, setDevices] = useState<Devices>(),
    [device, setDevice] = useState(""),
    [error, setError] = useState(""),
    [locked, setLocked] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    void api<Devices>(endpoint, c.signal)
      .then((result) => {
        setDevices(result);
        setDevice(result.default || result.names[0] || "");
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(String(e));
      });
    return () => c.abort();
  }, []);
  return (
    <div className="rsc-page">
      <PageIntro
        heading="Scripts"
        eyebrow="Router configuration"
        controls={
          <MonitorSelect
            label="Router"
            disabled={locked}
            value={device}
            options={(devices?.names ?? []).map((value) => ({ value, label: value }))}
            onChange={setDevice}
          />
        }
      />
      {error && <p role="alert">{error}</p>}
      {devices && device && (
        <ScriptWorkspace
          key={device}
          device={device}
          devices={devices.names}
          readOnly={devices.readOnly}
          lock={setLocked}
        />
      )}
    </div>
  );
}
function ScriptWorkspace({
  device,
  readOnly,
  lock,
  devices,
}: {
  devices: string[];
  device: string;
  readOnly: boolean;
  lock: (v: boolean) => void;
}) {
  const [section, setSection] = useState<Section>("scripts");
  return (
    <>
      <MonitorTabs
        value={section}
        label="Script repository"
        tabs={sections}
        onChange={setSection}
      />
      <Repository
        devices={devices}
        key={section}
        section={section}
        device={device}
        readOnly={readOnly}
        lock={lock}
      />
    </>
  );
}
function Repository({
  section,
  device,
  readOnly,
  lock,
  devices,
}: {
  devices: string[];
  section: Section;
  device: string;
  readOnly: boolean;
  lock: (v: boolean) => void;
}) {
  const url = `${endpoint}?${new URLSearchParams({ device, section })}`;
  const [policyEdited, setPolicyEdited] = useState(false);
  const [transfer, setTransfer] = useState<string[] | null>(null);
  const [versions, setVersions] = useState<ScriptVersion[]>([]);
  const [revision, setRevision] = useState(0);
  const [pane, setPane] = useState<"source" | "settings" | "history">("source");
  const selectedVersion = versions.find((v) => v.revision === revision);
  const previousVersion = versions.find((v) => v.revision === revision - 1);
  const [detail, setDetail] = useState<Row | null>(null);
  const [rows, setRows] = useState<Row[]>(),
    [reload, setReload] = useState(0),
    [search, setSearch] = useState(""),
    [error, setError] = useState(""),
    [result, setResult] = useState("");
  const [draft, setDraft] = useState<typeof empty | null>(null),
    [busy, setBusy] = useState(false),
    [confirm, setConfirm] = useState<{ action: string; row: Row } | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    lock(Boolean(transfer || draft || busy || confirm));
    return () => lock(false);
  }, [lock, transfer, draft, busy, confirm]);
  useEffect(() => {
    const c = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const data = await api<{ rows: Row[] }>(url, c.signal);
        if (!c.signal.aborted) {
          setRows(data.rows);
          setError("");
        }
      } catch (e) {
        if (!c.signal.aborted) setError(String(e));
      } finally {
        if (!c.signal.aborted && section === "jobs") timer = setTimeout(() => void read(), 5000);
      }
    }
    void read();
    return () => {
      c.abort();
      clearTimeout(timer);
    };
  }, [url, reload, section]);
  async function edit(row: Row) {
    setError("");
    setResult("");
    setBusy(true);
    try {
      const response =
        section === "scripts"
          ? await api<{ rows: Row[]; versions: ScriptVersion[] }>(
              `${url}&history=1&id=${encodeURIComponent(text(row[".id"]))}`,
            )
          : null;
      const data = response ? response.rows[0] : row;
      if (mounted.current) {
        setVersions(response?.versions ?? []);
        setRevision(response?.versions[0]?.revision ?? 0);
        setPane("source");
      }
      if (!data) throw new Error("Record no longer exists");
      if (section === "scripts" && typeof data.source !== "string")
        throw new Error("Script source is unavailable");
      if (mounted.current)
        setDraft({
          id: text(data[".id"]),
          name: text(data.name),
          source: text(data.source),
          comment: text(data.comment),
          policy: text(data.policy),
          skipPermissions: ["yes", "true"].includes(text(data["dont-require-permissions"])),
          value: text(data.value),
        });
    } catch (e) {
      if (mounted.current) setError(String(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  async function write(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    setResult("");
    try {
      const response = await postJson<{ message?: string; error?: string }>(url, body);
      if (!response.message || response.error)
        throw new Error(response.error || "Missing router confirmation");
      if (mounted.current) {
        setDraft(null);
        setResult(response.message);
        setReload((n) => n + 1);
      }
    } catch (e) {
      if (mounted.current) setError(String(e));
    } finally {
      if (mounted.current) {
        setBusy(false);
        setConfirm(null);
      }
    }
  }
  const title = sections.find((s) => s.value === section)!.label;
  const columns =
    section === "scripts"
      ? ["name", "owner", "comment", "run-count", "last-started"]
      : section === "jobs"
        ? [".id", "script", "owner", "started", "policy"]
        : ["name", "value"];
  const filtered = rows?.filter(
    (row) =>
      columns.some((k) => text(row[k]).toLowerCase().includes(search.toLowerCase())) ||
      (section === "environment" &&
        displayEnvironmentValue(row.value).toLowerCase().includes(search.toLowerCase())),
  );
  const isScript = section === "scripts";
  function transferButton(row: Row, inDrawer = false) {
    if (!isScript || readOnly) return null;
    const name = text(row.name);
    return (
      <MonitorButton
        className="rsc-copy-shortcut"
        size="sm"
        icon={<GitFork size={14} />}
        aria-label={`Copy ${name} to routers`}
        disabled={busy || !name || devices.length < 2}
        onClick={() => {
          if (inDrawer) setDetail(null);
          setTransfer([name]);
        }}
      >
        {inDrawer ? "Copy to routers" : "Copy"}
      </MonitorButton>
    );
  }
  const set = (key: keyof typeof empty, value: string | boolean) =>
    setDraft((current) => current && { ...current, [key]: value });
  return (
    <MonitorPanel
      className={`rsc-library rsc-${section}`}
      title={
        <span className="rsc-board-title">
          {isScript ? <FileCode2 /> : section === "jobs" ? <Activity /> : <Braces />}
          {isScript
            ? "Script library"
            : section === "jobs"
              ? "Running jobs"
              : "Environment variables"}
          {rows && (
            <small role="status">
              {search ? `${filtered?.length ?? 0} of ${rows.length}` : rows.length}
            </small>
          )}
        </span>
      }
      description={section === "jobs" ? "Refreshes every 5 seconds" : undefined}
      extra={
        <>
          <MonitorButton
            disabled={busy}
            icon={<RefreshCw size={14} />}
            onClick={() => setReload((n) => n + 1)}
          >
            Refresh
          </MonitorButton>
          {isScript && !readOnly && (
            <MonitorButton
              disabled={!rows?.length || devices.length < 2}
              onClick={() => setTransfer([])}
            >
              Copy to routers
            </MonitorButton>
          )}
          {!readOnly && section !== "jobs" && (
            <MonitorButton
              variant="primary"
              icon={<Plus size={14} />}
              onClick={() => {
                setError("");
                setVersions([]);
                setRevision(0);
                setPane("source");
                setPolicyEdited(false);
                setDraft({ ...empty });
              }}
            >
              {isScript ? "New script" : "New string variable"}
            </MonitorButton>
          )}
        </>
      }
    >
      {transfer && rows && (
        <ScriptTransfer
          device={device}
          devices={devices}
          rows={rows}
          initialScripts={transfer}
          close={() => setTransfer(null)}
        />
      )}
      {error && !draft && <p role="alert">{error}</p>}
      {result && (
        <pre role="status" className="monitor-pre">
          {result}
        </pre>
      )}
      <TextInput
        label={`Search ${title}`}
        placeholder={`Search ${title.toLowerCase()}…`}
        value={search}
        onChange={setSearch}
      />
      {section === "jobs" && Boolean(filtered?.length) && (
        <div className="rsc-job-legend">
          <span>Router start time</span>
          <span>Execution</span>
        </div>
      )}
      <div className="rsc-records">
        {(section === "jobs"
          ? filtered?.toSorted((a, b) => text(b.started).localeCompare(text(a.started)))
          : filtered
        )?.map((row) => {
          const key = text(row[".id"]);
          const label = text(row.name || row.script || key);
          const isJob = section === "jobs";
          const action = (action: string) => () => setConfirm({ row, action });
          return (
            <RowMenu
              key={key}
              row={row}
              title={label}
              onOpen={() => setDetail(row)}
              actions={
                readOnly
                  ? []
                  : [
                      ...(isScript
                        ? [
                            { label: "Run", onSelect: action("run"), disabled: busy },
                            { label: "Run as job", onSelect: action("launch"), disabled: busy },
                          ]
                        : []),
                      {
                        label: isJob ? "Stop job" : "Delete",
                        danger: true,
                        disabled: busy,
                        onSelect: action(isJob ? "stop" : isScript ? "delete" : "unset"),
                      },
                    ]
              }
            >
              {isJob ? (
                <div>
                  <JobRecord
                    row={row}
                    busy={busy}
                    readOnly={readOnly}
                    details={() => setDetail(row)}
                    stop={action("stop")}
                  />
                </div>
              ) : (
                <article className="rsc-record">
                  <div className="rsc-record-head">
                    <span className="rsc-symbol">{isScript ? <FileCode2 /> : <Braces />}</span>
                    <code>{key}</code>
                    {transferButton(row)}
                    <RowMore />
                  </div>
                  <h3>{label}</h3>
                  {isScript ? (
                    <>
                      {row.comment ? <p className="rsc-comment">{text(row.comment)}</p> : null}
                      <dl className="rsc-facts">
                        <div>
                          <dt>Runs</dt>
                          <dd>{text(row["run-count"]) || "—"}</dd>
                        </div>
                        <div>
                          <dt>Last started</dt>
                          <dd>{text(row["last-started"]) || "—"}</dd>
                        </div>
                      </dl>
                    </>
                  ) : (
                    <PanelScrollArea className="max-h-[7em] flex-1">
                      <pre className="rsc-value">
                        {displayEnvironmentValue(row.value) || "〈empty〉"}
                      </pre>
                    </PanelScrollArea>
                  )}
                  <footer>
                    {section !== "environment" && <span>{text(row.owner) || "—"}</span>}
                    <MonitorButton size="sm" onClick={() => setDetail(row)}>
                      Details
                    </MonitorButton>
                    {
                      <MonitorButton size="sm" disabled={busy} onClick={() => void edit(row)}>
                        {readOnly ? "View" : isScript ? "Edit source" : "Edit value"}
                      </MonitorButton>
                    }
                  </footer>
                </article>
              )}
            </RowMenu>
          );
        })}
      </div>
      <RowDrawer
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        primary={detail && transferButton(detail, true)}
        label="Record details"
        title={text(detail?.name || detail?.script || detail?.[".id"])}
        meta={device}
      >
        <dl className="rsc-detail">
          {Object.entries(detail ?? {}).map(([key, v]) => (
            <Fragment key={key}>
              <dt>{key}</dt>
              <dd>
                {section === "environment" && key === "value"
                  ? displayEnvironmentValue(v)
                  : text(v)}
              </dd>
            </Fragment>
          ))}
        </dl>
      </RowDrawer>
      {!filtered?.length && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground"
          role="status"
        >
          {rows
            ? search
              ? "No matching records."
              : `No ${title.toLowerCase()} on this router.`
            : error
              ? "Records unavailable."
              : "Loading…"}
          {search && rows && (
            <MonitorButton size="sm" onClick={() => setSearch("")}>
              Clear search
            </MonitorButton>
          )}
        </div>
      )}
      <MonitorDialog
        open={Boolean(draft)}
        onOpenChange={(v) => {
          if (!v && !busy) setDraft(null);
        }}
        title={
          isScript
            ? draft?.id
              ? draft.name
              : "New script"
            : draft?.id
              ? "Environment variable"
              : "New string variable"
        }
        eyebrow={device}
        width={isScript ? 980 : 560}
        dismissible={false}
        closeDisabled={busy}
        footer={
          <>
            <MonitorButton disabled={busy} onClick={() => setDraft(null)}>
              Close
            </MonitorButton>
            {!readOnly && draft && (
              <MonitorButton
                variant="primary"
                disabled={busy || !draft.name.trim()}
                onClick={() =>
                  void write({
                    ...draft,
                    preservePolicy: policyEdited,
                    baseRevision: versions[0]?.revision,
                    action: isScript
                      ? draft.id
                        ? "edit"
                        : "create"
                      : draft.id
                        ? "set-variable"
                        : "variable",
                  })
                }
              >
                {isScript ? "Save to router" : "Save"}
              </MonitorButton>
            )}
          </>
        }
      >
        {draft && (
          <div className={isScript ? "rsc-form rsc-studio" : "rsc-form"}>
            {isScript && (
              <MonitorTabs
                label="Script editor"
                value={pane}
                onChange={setPane}
                tabs={[
                  { value: "source", label: "Source" },
                  { value: "settings", label: "Settings" },
                  { value: "history", label: `History (${versions.length})` },
                ]}
              />
            )}
            {isScript && pane === "history" && (
              <div className="rsc-revisions">
                <PanelScrollArea className="max-h-[50vh]">
                  <nav aria-label="Saved versions">
                    {versions.map((v) => (
                      <MonitorButton
                        key={v.revision}
                        aria-pressed={revision === v.revision}
                        onClick={() => setRevision(v.revision)}
                      >
                        <strong>v{v.revision}</strong>
                        <small>
                          {new Date(v.time).toLocaleDateString("en-GB", {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                          })}{" "}
                          ·{" "}
                          {new Date(v.time).toLocaleTimeString(undefined, {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </small>
                      </MonitorButton>
                    ))}
                  </nav>
                </PanelScrollArea>
                <section>
                  {selectedVersion ? (
                    <>
                      <header>
                        <strong>
                          {previousVersion
                            ? `Changes · v${previousVersion.revision} → v${revision}`
                            : "Initial snapshot"}
                        </strong>
                        {!readOnly && (
                          <MonitorButton
                            disabled={busy}
                            onClick={() => {
                              setDraft({ ...draft, ...selectedVersion.script });
                              setPane("source");
                            }}
                          >
                            Load v{revision} into editor
                          </MonitorButton>
                        )}
                      </header>
                      <RevisionPreview
                        key={revision}
                        version={selectedVersion}
                        previous={previousVersion}
                      />
                    </>
                  ) : (
                    <p>History starts when this script is saved.</p>
                  )}
                </section>
              </div>
            )}
            {error && <p role="alert">{error}</p>}
            {(!isScript || pane === "settings" || (!draft.id && pane === "source")) && (
              <Field label="Name">
                <TextInput
                  value={draft.name}
                  disabled={readOnly || (!isScript && Boolean(draft.id))}
                  onChange={(v) => set("name", v)}
                />
              </Field>
            )}
            {isScript ? (
              <>
                {pane === "source" && (
                  <SourceEditor
                    disabled={readOnly || busy}
                    source={draft.source}
                    onChange={(v) => set("source", v)}
                  />
                )}
                {pane === "settings" && (
                  <>
                    <Field label="Comment">
                      <TextInput
                        disabled={readOnly}
                        value={draft.comment}
                        onChange={(v) => set("comment", v)}
                      />
                    </Field>
                    <ScriptPolicyPicker
                      device={device}
                      disabled={readOnly || busy}
                      value={draft.policy}
                      useDefault={!draft.id && !policyEdited}
                      onChange={(v) => {
                        setPolicyEdited(true);
                        set("policy", v);
                      }}
                    />
                    <label className="rsc-actions">
                      <MonitorSwitch
                        label="Skip caller permission check"
                        disabled={readOnly}
                        checked={draft.skipPermissions}
                        onChange={(v) => set("skipPermissions", v)}
                      />
                      Skip caller permission check
                    </label>
                  </>
                )}
              </>
            ) : (
              <Field label="Value (string)">
                <TextInput
                  disabled={readOnly}
                  value={draft.value}
                  onChange={(v) => set("value", v)}
                />
              </Field>
            )}
          </div>
        )}
      </MonitorDialog>
      <MonitorDialog
        open={Boolean(confirm)}
        confirm
        onOpenChange={(v) => {
          if (!v && !busy) setConfirm(null);
        }}
        closeDisabled={busy}
        title={`${confirm?.action ?? ""} · ${text(confirm?.row.name ?? confirm?.row.script ?? confirm?.row[".id"])}`}

        footer={
          <>
            <MonitorButton disabled={busy} onClick={() => setConfirm(null)}>
              Cancel
            </MonitorButton>
            <MonitorButton
              disabled={busy}
              onClick={() =>
                confirm && void write({ action: confirm.action, id: confirm.row[".id"] })
              }
            >
              Confirm
            </MonitorButton>
          </>
        }
      >
        <p>Apply this operation on {device}?</p>
      </MonitorDialog>
    </MonitorPanel>
  );
}
