import { useEffect, useRef, useState } from "react";
import type { BandwidthJob, BandwidthRun, BandwidthState } from "../../../../src/bandwidth/types";
import { schedule } from "../../../../src/network-lab/experiments";
import { MonitorButton, MonitorDialog, MonitorSelect } from "../../components/monitoring-ui";
import { api, postJson } from "../../services/api";
function pause() {
  return new Promise<void>((resolve) => setTimeout(resolve, 1500));
}
export function Trials({ submit }: { submit: (data: unknown, label: string) => void }) {
  const [jobs, list] = useState<BandwidthJob[]>([]),
    [a, first] = useState(""),
    [b, second] = useState(""),
    [count, setCount] = useState("4"),
    [open, show] = useState(false),
    [busy, wait] = useState(false),
    [message, status] = useState("");
  const [results, setResults] = useState<
    {
      metric: string;
      repetitions: number;
      variants: { name: string; samples: (number | null)[] }[];
    }[]
  >([]);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const options = jobs.map((j) => ({ label: j.name, value: j.id }));
  const pair = [a, b].map((id) => jobs.find((j) => j.id === id));
  const repeats = Number(count);
  async function load() {
    const request = new AbortController();
    controller.current = request;
    wait(true);
    try {
      const r = await api<BandwidthState>("/api/bandwidth", request.signal);
      list(r.jobs);
      first(r.jobs[0]?.id ?? "");
      second(r.jobs[1]?.id ?? "");
      status(r.jobs.length < 2 ? "Save two jobs in Tunnel Bandwidth first." : "");
    } catch (e) {
      if (!request.signal.aborted) status(String(e));
    } finally {
      wait(false);
    }
  }
  async function start() {
    if (busy || !open || a === b || !pair[0] || !pair[1]) return;
    const selected = [pair[0], pair[1]];
    const sequence = schedule(2, repeats);
    const metrics =
      selected[0].direction === "both"
        ? ["Download", "Upload"]
        : [selected[0].direction === "transmit" ? "Upload" : "Download"];
    const reports = metrics.map((metric) => ({
      metric,
      repetitions: repeats,
      variants: selected.map((job, k) => ({
        name: (k ? "B · " : "A · ") + job.name,
        samples: [] as (number | null)[],
      })),
    }));
    setResults([]);
    const request = new AbortController();
    controller.current = request;
    const signal = request.signal;
    wait(true);
    show(false);
    try {
      for (const [index, i] of sequence.entries()) {
        signal.throwIfAborted();
        const job = selected[i];
        status(`Running ${index + 1} of ${sequence.length} · ${job.name}`);
        const launched = await postJson<{ run: BandwidthRun; error?: string }>(
          "/api/bandwidth/run",
          { id: job.id, expectedJob: job, acknowledgeImpact: true },
          signal,
        );
        if (launched.error) throw new Error(launched.error);
        const until = Date.now() + (job.durationSeconds + 60) * 1000;
        let measured: BandwidthRun | undefined;
        while (Date.now() < until) {
          await pause();
          signal.throwIfAborted();
          const snapshot = await api<BandwidthState>("/api/bandwidth", signal);
          measured = snapshot.runs.find((r) => r.id === launched.run.id);
          if (measured && measured.status !== "running") break;
        }
        if (!measured || measured.status !== "ok")
          throw new Error("Run incomplete. Check saved results before continuing.");
        for (const result of reports) {
          const value = result.metric === "Upload" ? measured.txBps : measured.rxBps;
          result.variants[i].samples.push(value === null ? null : value / 1e6);
        }
        const snapshot = structuredClone(reports);
        setResults(snapshot);
        submit(snapshot[0], "Measured · router average");
      }
      status("Completed. Verify the actual exits before interpreting gains.");
    } catch (e) {
      status(
        signal.aborted
          ? "Stopped dispatch. A test already started can finish."
          : `Stopped · ${String(e)}`,
      );
    } finally {
      wait(false);
    }
  }
  return (
    <div className="nl-results">
      <div className="nl-caption">
        <h3>Paired tests</h3>
        <div className="nl-actions">
          {jobs.length >= 2 && (
            <>
              <MonitorSelect
                label="Baseline"
                value={a}
                onChange={first}
                options={options}
                disabled={busy}
              />
              <MonitorSelect
                label="Variant"
                value={b}
                onChange={second}
                options={options}
                disabled={busy}
              />
              <MonitorSelect
                label="Rounds"
                value={count}
                onChange={setCount}
                options={["2", "4", "6"].map((value) => ({ value, label: `${value} rounds` }))}
                disabled={busy}
              />
            </>
          )}
          {busy ? (
            <MonitorButton onClick={() => controller.current?.abort()}>Stop</MonitorButton>
          ) : (
            <>
              <MonitorButton onClick={load}>Load saved jobs</MonitorButton>
              {jobs.length >= 2 && (
                <MonitorButton
                  disabled={a === b || pair[0]?.direction !== pair[1]?.direction}
                  onClick={() => show(true)}
                >
                  Review tests
                </MonitorButton>
              )}
            </>
          )}
        </div>
      </div>
      {results.length > 0 && !busy && (
        <div className="nl-caption">
          <span>Last experiment</span>
          <div className="nl-actions">
            {results.map((r) => (
              <MonitorButton key={r.metric} onClick={() => submit(r, "Measured · router average")}>
                {r.metric} results
              </MonitorButton>
            ))}
          </div>
        </div>
      )}
      {jobs.length >= 2 && pair[0]?.direction !== pair[1]?.direction && (
        <p className="nl-note">Choose two jobs with the same traffic direction.</p>
      )}
      {message && (
        <p role="status" className="nl-note">
          {message}
        </p>
      )}
      <MonitorDialog
        open={open}
        onOpenChange={show}
        title={`Run ${2 * repeats} traffic tests?`}
        description="This loads both routers and consumes real bandwidth. Jobs alternate AB and BA. Leaving this tab stops future dispatch. Existing tests can finish."
        footer={
          <>
            <MonitorButton onClick={() => show(false)}>Cancel</MonitorButton>
            <MonitorButton variant="primary" onClick={start}>
              Confirm bandwidth and CPU impact
            </MonitorButton>
          </>
        }
      >
        <div className="monitor-dialog-body grid gap-3">
          {pair.map(
            (j, i) =>
              j && (
                <p key={i}>
                  {i ? "B" : "A"} · {j.name} · {j.source} → {j.destination} · {j.sourceInterface} ·{" "}
                  {j.protocol} · {j.direction} · {j.durationSeconds}s · TX {j.localTxBps / 1e6} / RX{" "}
                  {j.remoteTxBps / 1e6} Mbps
                </p>
              ),
          )}
        </div>
      </MonitorDialog>
    </div>
  );
}
