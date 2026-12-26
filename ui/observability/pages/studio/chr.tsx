import { Cpu, CheckCircle2, Loader, Radio } from "lucide-react";
import { useEffect, useState } from "react";
import { labGraph } from "../../../../src/automation/chr";
import type { LabGraph, LabReport } from "../../../../src/automation/chr";
import { api, postOperation } from "../../services/api";
import { Field, TextInput, Switch } from "../../kit";
import { RouterPicker } from "../../components/monitoring-ui";

export function ChrLab({ graph }: { graph: LabGraph | undefined }) {
  const [devices, setDevices] = useState<string[]>([]),
    [device, select] = useState(""),
    [id, setId] = useState(""),
    [report, set] = useState<LabReport>(),
    [error, fail] = useState(""),
    [busy, setBusy] = useState(false),
    [approved, approve] = useState("");
  const snapshot = JSON.stringify([device, graph]);
  const pending = !!report && !report.cleaned;
  useEffect(() => {
    const c = new AbortController();
    void api<{ devices: { name: string }[] }>("/api/devices", c.signal)
      .then((r) => setDevices(r.devices.map((d) => d.name)))
      .catch(() => {
        if (!c.signal.aborted) fail("Could not load router workspaces.");
      });
    return () => c.abort();
  }, []);
  async function send(action: "start" | "status" | "stop") {
    setBusy(true);
    fail("");
    try {
      const r = await postOperation<LabReport>(
        `/api/recovery-lab/multi/${action}?device=${encodeURIComponent(device)}`,
        action === "start" ? { graph, confirm: true } : { id, confirm: action === "stop" },
      );
      set(r);
      setId(r.id);
      approve("");
    } catch (e) {
      fail(e instanceof Error ? e.message : "Lab request failed.");
      approve("");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="chr-run">
      <div className="studio-line">
        <b>
          <Cpu size={17} /> Live CHR regression
        </b>
        {graph && (
          <span className="studio-mono">
            {graph.nodes.length} guests · {graph.links.length} links
          </span>
        )}
      </div>
      <p>
        Choose a workspace for the report. The sidecar boots its mounted disk, tests both directions
        of every link, drops data ports on the selected nodes and destroys the guests. No production
        commands.
      </p>
      <div className="studio-pair">
        <Field label="Report owner">
          <RouterPicker
            value={device}
            routers={devices}
            disabled={busy || pending}
            onChange={(v) => {
              select(v);
              setId("");
              set(undefined);
              approve("");
            }}
          />
        </Field>
        <Field label="Run ID">
          <TextInput
            value={id}
            disabled={busy || pending}
            label="Run ID"
            onChange={(v) => {
              setId(v);
              set(undefined);
            }}
          />
        </Field>
      </div>
      {!pending && graph && (
        <Switch
          label={`Boot ${graph.nodes.length} guests · isolate ${graph.failed.join(", ") || "none"} · 10 minute limit`}
          disabled={busy || !device}
          checked={approved === snapshot}
          onCheckedChange={(v) => approve(v ? snapshot : "")}
        />
      )}
      <div className="studio-actions">
        {!pending && graph && (
          <button
            className="studio-go"
            disabled={busy || approved !== snapshot || !labGraph.safeParse(graph).success}
            onClick={() => void send("start")}
          >
            Run isolated lab
          </button>
        )}
        <button disabled={busy || !id || !device} onClick={() => void send("status")}>
          Refresh evidence
        </button>
        {pending && (
          <button disabled={busy} onClick={() => void send("stop")}>
            Stop and discard guests
          </button>
        )}
      </div>
      {graph && !labGraph.safeParse(graph).success && (
        <p>Live lab supports 2–6 routers and up to 10 links. List each physical link once.</p>
      )}
      {error && <p role="alert">{error}</p>}
      {report && (
        <div className="chr-report" aria-live="polite">
          <div className="studio-path">
            <strong>
              {!report.cleaned ? (
                <Loader size={16} />
              ) : report.state === "passed" ? (
                <CheckCircle2 size={16} />
              ) : null}
              {report.state}
            </strong>
            <code>{report.ready.join(" · ") || "Waiting for SSH"}</code>
            {report.cleaned ? "Guests removed" : "Cleanup pending"}
          </div>
          {report.error && <p>{report.error}</p>}
          {report.checks.map((c) => (
            <div key={`${c.phase}:${c.from}:${c.to}`} className="studio-path">
              <strong>{c.phase}</strong>
              <code>
                {c.from} → {c.to}
              </code>
              <span data-ok={c.expected === c.received > 0}>
                <Radio size={14} />
                {c.received}/3 · {c.expected === c.received > 0 ? "As expected" : "Mismatch"}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
