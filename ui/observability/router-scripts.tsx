import { Fragment, useEffect, useRef, useState } from "react";
import { RowMenu } from "./kit/table";
import { RowDrawer } from "./kit/drawer";
import EditorModule from "react-simple-code-editor";
import { Code2, Plus, RefreshCw } from "lucide-react";
import { api, postJson } from "./api";
import { Field, TextInput } from "./kit/field";
import {
  MonitorPanel,
  MonitorButton,
  MonitorSelect,
  MonitorDialog,
  MonitorTabs,
  MonitorSwitch,
  PageIntro,
} from "./monitoring-ui";
import { loadHighlighter, staticSpans } from "./terminal-highlight";
import "./router-scripts.css";

// The single-file dashboard build can retain the CommonJS default wrapper.
const Editor =
  (EditorModule as typeof EditorModule & { default?: typeof EditorModule }).default ?? EditorModule;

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

function SourceEditor({
  source,
  onChange,
  disabled,
}: {
  source: string;
  onChange: (s: string) => void;
  disabled: boolean;
}) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let mounted = true;
    void loadHighlighter()
      .then(() => {
        if (mounted) setReady(true);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);
  return (
    <div className="rsc-editor">
      <label htmlFor="rsc-source">
        <Code2 size={15} /> RouterOS source <small>{source.split("\n").length} lines</small>
      </label>
      <Editor
        textareaId="rsc-source"
        value={source}
        onValueChange={onChange}
        readOnly={disabled}
        padding={14}
        highlight={(code) => (
          <>
            {(ready
              ? staticSpans(code)
              : code.split("\n").map((line) => [{ text: line, color: undefined }])
            ).map((line, i) => (
              <Fragment key={i}>
                {i > 0 && "\n"}
                {line.map((span, j) => (
                  <span key={j} style={{ color: span.color }}>
                    {span.text}
                  </span>
                ))}
              </Fragment>
            ))}
          </>
        )}
      />
    </div>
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
}: {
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
      <Repository key={section} section={section} device={device} readOnly={readOnly} lock={lock} />
    </>
  );
}
function Repository({
  section,
  device,
  readOnly,
  lock,
}: {
  section: Section;
  device: string;
  readOnly: boolean;
  lock: (v: boolean) => void;
}) {
  const url = `${endpoint}?${new URLSearchParams({ device, section })}`;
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
    lock(Boolean(draft || busy || confirm));
    return () => lock(false);
  }, [lock, draft, busy, confirm]);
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
      const data =
        section === "scripts"
          ? (await api<{ rows: Row[] }>(`${url}&id=${encodeURIComponent(text(row[".id"]))}`))
              .rows[0]
          : row;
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
        ? ["script", "owner", "started", "policy"]
        : ["name", "user", "value"];
  const filtered = rows?.filter((row) =>
    columns.some((k) => text(row[k]).toLowerCase().includes(search.toLowerCase())),
  );
  const isScript = section === "scripts";
  const set = (key: keyof typeof empty, value: string | boolean) =>
    setDraft((current) => current && { ...current, [key]: value });
  return (
    <MonitorPanel
      title={title}
      extra={
        <>
          <MonitorButton
            disabled={busy}
            icon={<RefreshCw size={14} />}
            onClick={() => setReload((n) => n + 1)}
          >
            Refresh
          </MonitorButton>
          {!readOnly && section !== "jobs" && (
            <MonitorButton
              variant="primary"
              icon={<Plus size={14} />}
              onClick={() => {
                setError("");
                setDraft({ ...empty });
              }}
            >
              {isScript ? "New script" : "New string variable"}
            </MonitorButton>
          )}
        </>
      }
    >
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
      <div className="rsc-scroll">
        <table>
          <thead>
            <tr>
              {columns.map((k) => (
                <th key={k}>{k.replaceAll("-", " ")}</th>
              ))}
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered?.map((row) => (
              <RowMenu
                key={text(row[".id"])}
                title={text(row.name || row.script || row[".id"])}
                row={row}
                onOpen={() => setDetail(row)}
              >
                <tr>
                  {columns.map((k) => (
                    <td key={k}>{text(row[k]) || "—"}</td>
                  ))}
                  <td>
                    <div className="rsc-actions">
                      <MonitorButton size="sm" onClick={() => setDetail(row)}>
                        Details
                      </MonitorButton>
                      {section !== "jobs" && (
                        <MonitorButton size="sm" disabled={busy} onClick={() => void edit(row)}>
                          {readOnly ? "View" : "Edit"}
                        </MonitorButton>
                      )}
                      {!readOnly && (
                        <>
                          {isScript && (
                            <>
                              <MonitorButton
                                size="sm"
                                disabled={busy}
                                onClick={() => setConfirm({ row, action: "run" })}
                              >
                                Run
                              </MonitorButton>
                              <MonitorButton
                                size="sm"
                                disabled={busy}
                                onClick={() => setConfirm({ row, action: "launch" })}
                              >
                                Run as job
                              </MonitorButton>
                            </>
                          )}
                          <MonitorButton
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              setConfirm({
                                row,
                                action: section === "jobs" ? "stop" : isScript ? "delete" : "unset",
                              })
                            }
                          >
                            {section === "jobs" ? "Stop" : "Delete"}
                          </MonitorButton>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              </RowMenu>
            ))}
          </tbody>
        </table>
      </div>
      <RowDrawer
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        label="Record details"
        title={text(detail?.name || detail?.script || detail?.[".id"])}
        meta={device}
      >
        <dl>
          {Object.entries(detail ?? {}).map(([key, v]) => (
            <Fragment key={key}>
              <dt>{key}</dt>
              <dd>{text(v)}</dd>
            </Fragment>
          ))}
        </dl>
      </RowDrawer>
      {!filtered?.length && (
        <p>
          {rows
            ? search
              ? "No matching records."
              : `No ${title.toLowerCase()} on this router.`
            : error
              ? "Records unavailable."
              : "Loading…"}
        </p>
      )}
      <MonitorDialog
        open={Boolean(draft)}
        onOpenChange={(v) => {
          if (!v && !busy) setDraft(null);
        }}
        title={
          isScript
            ? draft?.id
              ? "Script details"
              : "New script"
            : draft?.id
              ? "Environment variable"
              : "New string variable"
        }
        eyebrow={device}
        width={760}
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
                Save
              </MonitorButton>
            )}
          </>
        }
      >
        {draft && (
          <div className="rsc-form">
            {error && <p role="alert">{error}</p>}
            <Field label="Name">
              <TextInput
                value={draft.name}
                disabled={readOnly || (!isScript && Boolean(draft.id))}
                onChange={(v) => set("name", v)}
              />
            </Field>
            {isScript ? (
              <>
                <SourceEditor
                  disabled={readOnly || busy}
                  source={draft.source}
                  onChange={(v) => set("source", v)}
                />
                <Field label="Comment">
                  <TextInput
                    disabled={readOnly}
                    value={draft.comment}
                    onChange={(v) => set("comment", v)}
                  />
                </Field>
                <Field label="Policies (comma-separated)">
                  <TextInput
                    disabled={readOnly}
                    value={draft.policy}
                    onChange={(v) => set("policy", v)}
                  />
                </Field>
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
