import { useEffect, useState } from "react";
import { labGraph } from "../../../../src/automation/chr";
import type { LabGraph, LabReport } from "../../../../src/automation/chr";
import { api, postJson } from "../../services/api";
import { Field, TextInput, Switch } from "../../kit";
import { RouterPicker } from "../../components/monitoring-ui";

export function ChrLab({ graph }: { graph: LabGraph }) {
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
      const r = await postJson<LabReport>(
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
      <h3>Live CHR regression</h3>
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
      {!pending && (
        <Switch
          label={`Boot ${graph.nodes.length} guests · isolate ${graph.failed.join(", ") || "none"} · 10 minute limit`}
          disabled={busy || !device}
          checked={approved === snapshot}
          onCheckedChange={(v) => approve(v ? snapshot : "")}
        />
      )}
      <div className="studio-actions">
        {!pending && (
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
      {!labGraph.safeParse(graph).success && (
        <p>Live lab supports 2–6 routers and up to 10 links.</p>
      )}
      {error && <p role="alert">{error}</p>}
      {report && (
        <div aria-live="polite">
          <div className="studio-path">
            <strong>{report.state}</strong>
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
              {c.received}/3 · {c.expected === c.received > 0 ? "As expected" : "Mismatch"}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
