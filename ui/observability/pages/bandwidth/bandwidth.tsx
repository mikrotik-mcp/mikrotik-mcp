/**
 * Tunnel bandwidth, after the approved Signal boards: saved tests, throughput
 * history per test, retained runs, the test form in a drawer and a confirm
 * before any traffic starts.
 */
import { PanelScrollArea } from "../../app/dashboard-scroll";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Check,
  Route,
  CalendarClock,
  Timer,
  Layers3,
  ChevronRight,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  TriangleAlert,
  Trash2,
  X,
} from "lucide-react";
import type {
  BandwidthInventory,
  BandwidthJob,
  BandwidthPreflight,
  BandwidthRun,
  BandwidthState,
} from "../../../../src/bandwidth/types";
import { api, postJson } from "../../services/api";
import {
  MonitorButton,
  MonitorDialog,
  MonitorEmpty,
  MonitorNote,
  MonitorPanel,
  MonitorSwitch,
  PageIntro,
  Segmented,
  StatusBadge,
  StatusDot,
} from "../../components/monitoring-ui";
import type { Tone } from "../../components/monitoring-ui";
import { BandwidthLink, bandwidthMeasurement, RunBars } from "./bandwidth-link";
import { ThroughputChart } from "./bandwidth-chart";
import type { ThroughputPoint } from "./bandwidth-chart";
import { FormCheck, FormField, FormSelect } from "../../components/path-fields";
import { DetailList, NumberInput, RowDrawer, RowMenu, RowMore, TextInput } from "../../kit";
import type { RowAction, Tone as KitTone } from "../../kit";
import "../../styles/monitoring.css";
import "./bandwidth.css";

type Draft = Omit<BandwidthJob, "nextRunAt">;
const emptyJob: Draft = {
  id: "",
  name: "",
  source: "",
  destination: "",
  sourceInterface: "",
  sourceAddress: "",
  destinationAddress: "",
  protocol: "tcp",
  direction: "both",
  durationSeconds: 10,
  localTxBps: 10000000,
  remoteTxBps: 10000000,
  localUdpTxSize: 1500,
  remoteUdpTxSize: 1500,
  randomData: false,
  connectionCount: 1,
  reportIntervalSeconds: 1,
  intervalSeconds: 300,
  enabled: false,
};

const WINDOWS = [
  { value: "1", label: "1 h" },
  { value: "24", label: "24 h" },
  { value: "168", label: "7 d" },
  { value: "all", label: "All" },
];

const PATH_FIELDS = [
  "source",
  "destination",
  "sourceInterface",
  "sourceAddress",
  "destinationAddress",
] as const;

const RUN_TONE: Record<BandwidthRun["status"], Tone> = {
  ok: "good",
  running: "brand",
  failed: "bad",
  interrupted: "warn",
};

const RUN_LED: Record<BandwidthRun["status"], KitTone> = {
  ok: "ok",
  running: "acc",
  failed: "bad",
  interrupted: "warn",
};

export { bandwidthMeasurement };
/** Summarize retained evidence without treating failures or absent rates as measured zero. */
export function bandwidthStatistics(runs: BandwidthRun[], key: "txBps" | "rxBps") {
  const values = runs.map((run) => bandwidthMeasurement(run, key)).filter((v) => v !== null);
  return {
    count: values.length,
    min: values.length ? Math.min(...values) : null,
    mean: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null,
    max: values.length ? Math.max(...values) : null,
  };
}
/** Mbps without the unit; a dash for missing evidence, never zero. */
function mbps(value: number | null): string {
  return value === null ? "—" : value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}
/** "14:00". */
function clock(at: number): string {
  return new Date(at).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}
/** "17 Nov": the boards write dates day first. */
function dayMonth(at: number): string {
  const d = new Date(at);
  return `${d.getDate()} ${d.toLocaleDateString("en", { month: "short" })}`;
}
/** "14:00" today, "17 Nov, 14:00" before. */
function stamp(at: number, now: number): string {
  const day = new Date(at).toDateString() === new Date(now).toDateString();
  if (day) return clock(at);
  return `${dayMonth(at)}, ${clock(at)}`;
}
/** Lost packets as the runs table shows them. */
function lossText(r: BandwidthRun): string | number {
  if (r.status === "ok") return r.lostPackets ?? "Missing";
  return r.status === "running" ? "—" : "Missing";
}
/** The run's message, or what it means when there is none. */
function resultText(r: BandwidthRun): string {
  return r.message || (r.status === "running" ? "Collecting" : "Completed");
}
const DIRECTION_TEXT: Record<BandwidthJob["direction"], string> = {
  both: "both directions",
  transmit: "transmit from the source",
  receive: "receive at the source",
};

/** Cancel obsolete router selections and expose only inventory for the current device. */
function useBandwidthInventory(device: string) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    device: string;
    attempt: number;
    data?: BandwidthInventory;
    error?: string;
  }>();
  useEffect(() => {
    if (!device) return;
    const controller = new AbortController();
    void api<BandwidthInventory>(
      `/api/bandwidth/options?device=${encodeURIComponent(device)}`,
      controller.signal,
    )
      .then((data) => {
        if (!controller.signal.aborted) setResult({ device, attempt, data });
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setResult({
            device,
            attempt,
            error: error instanceof Error ? error.message : "Inventory could not be loaded.",
          });
      });
    return () => controller.abort();
  }, [device, attempt]);
  const current = result?.device === device && result.attempt === attempt ? result : undefined;
  return {
    data: current?.data,
    error: current?.error,
    loading: !!device && !current,
    retry: () => setAttempt((value) => value + 1),
  };
}

/** Shared POST helpers preserve validation errors, so check their error envelope here. */
async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const result = await postJson<T & { error?: string }>(`/api/bandwidth/${path}`, body, signal);
  if (result.error) throw new Error(result.error);
  return result;
}

/** Manage bounded tunnel tests without silently probing routers or generating traffic. */
export function BandwidthView(): ReactNode {
  const [state, setState] = useState<BandwidthState>();
  const [observedAt, setObservedAt] = useState(() => Date.now());
  const [confirmation, setConfirmation] = useState<{
    kind: "run" | "delete";
    job: BandwidthJob;
    ready?: boolean;
    problem?: string;
  }>();
  const [draft, setDraft] = useState<Draft>(() => ({ ...emptyJob, id: crypto.randomUUID() }));
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [preflight, setPreflight] = useState<BandwidthPreflight>();
  const sourceInventory = useBandwidthInventory(drawerOpen ? draft.source : "");
  const destinationInventory = useBandwidthInventory(drawerOpen ? draft.destination : "");
  const sourceAddresses =
    sourceInventory.data?.addresses.filter(
      (address) => address.interface === draft.sourceInterface,
    ) ?? [];
  const usableSource = sourceInventory.data?.interfaces.some(
    (iface) => iface.name === draft.sourceInterface && iface.running && !iface.disabled,
  );
  const endpointsReady =
    !!usableSource &&
    sourceAddresses.some((address) => address.address === draft.sourceAddress) &&
    !!destinationInventory.data?.addresses.some(
      (address) => address.address === draft.destinationAddress,
    );
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [pollError, setPollError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ack, setAck] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [hours, setHours] = useState("24");
  const initialWindow = useRef(true);
  const [chart, setChart] = useState("runs");
  const [notice, setNotice] = useState("");
  const [openRun, setOpenRun] = useState<string>();
  const mounted = useRef(false);
  const actionLock = useRef(false);
  useEffect(() => {
    mounted.current = true;
    let controller: AbortController | undefined;
    let pending = false;
    async function poll() {
      if (pending) return;
      pending = true;
      controller = new AbortController();
      try {
        const result = await api<BandwidthState>("/api/bandwidth", controller.signal);
        if (mounted.current) {
          if (initialWindow.current) {
            initialWindow.current = false;
            const recent = result.runs.some((run) => run.startedAt >= Date.now() - 86400000);
            if (result.runs.length && !recent) setHours("all");
          }
          setState(result);
          setObservedAt(Date.now());
          setPollError("");
        }
      } catch (e) {
        if (mounted.current && !controller.signal.aborted)
          setPollError(e instanceof Error ? e.message : "Could not load saved bandwidth history.");
      } finally {
        pending = false;
      }
    }
    void poll();
    const timer = setInterval(() => void poll(), 5000);
    return () => {
      mounted.current = false;
      clearInterval(timer);
      controller?.abort();
    };
  }, []);
  /** Invalidate readiness whenever the test changes; readiness describes one exact draft. */
  function patch(change: Partial<Draft>) {
    setDraft((d) => ({ ...d, ...change }));
    setPreflight(undefined);
    setAck(false);
  }
  /** Serialise explicit actions so double clicks cannot start duplicate traffic. */
  async function action(work: () => Promise<void>, report = setError) {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(true);
    setError("");
    setFormError("");
    setNotice("");
    try {
      await work();
    } catch (e) {
      if (mounted.current) report(e instanceof Error ? e.message : "Bandwidth operation failed.");
    } finally {
      actionLock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function refresh() {
    const result = await api<BandwidthState>("/api/bandwidth");
    if (mounted.current) setState(result);
  }
  function edit(job?: BandwidthJob) {
    setPreflight(undefined);
    setAck(false);
    setEditing(!!job);
    setError("");
    setFormError("");
    setAdvancedOpen(false);
    if (job) {
      const { nextRunAt: _next, ...saved } = job;
      setDraft(saved);
    } else setDraft({ ...emptyJob, id: crypto.randomUUID() });
    setDrawerOpen(true);
  }
  function save() {
    if (!ack || !endpointsReady) return;
    void action(async () => {
      await post("save", { job: draft, acknowledgeImpact: true });
      await refresh();
      setEditing(true);
      setAck(false);
      setDrawerOpen(false);
      setNotice(`Saved ${draft.name}.`);
    }, setFormError);
  }

  const runs = state?.runs ?? [];
  const jobs = state?.jobs ?? [];
  const filtered = runs
    .filter(
      (r) =>
        (!selected.length || selected.includes(r.job.id)) &&
        (hours === "all" || r.startedAt >= observedAt - Number(hours) * 3600000),
    )
    .sort((a, b) => a.startedAt - b.startedAt);
  const tests = new Map<string, string>();
  for (const job of jobs) tests.set(job.id, job.name);
  for (const run of runs)
    if (!tests.has(run.job.id)) tests.set(run.job.id, `${run.job.name} (deleted)`);
  const visibleTests = [...tests].filter(([id]) => !selected.length || selected.includes(id));

  // Header and KPI figures, from retained runs only.
  const byTime = [...runs].sort((a, b) => a.startedAt - b.startedAt);
  const day = runs.filter((r) => r.startedAt >= observedAt - 86400000);
  const dayMeasured = day.filter((r) => r.status === "ok").length;
  const dayFailed = day.filter((r) => r.status === "failed" || r.status === "interrupted");
  const failedNames = [...new Set(dayFailed.map((r) => r.job.name))];
  // Fit All to recorded time. Idle days after the last run otherwise flatten the entire series.
  const all = hours === "all";
  const from = all ? (filtered[0]?.startedAt ?? observedAt) : observedAt - Number(hours) * 3600000;
  const to = all ? (filtered.at(-1)?.startedAt ?? observedAt) : observedAt;
  const span = to - from;
  const axis = Array.from({ length: span === 0 ? 1 : 7 }, (_, i) => {
    if (!all && i === 6) return "now";
    const at = from + (span * i) / 6;
    return span > 36 * 3600000 ? dayMonth(at) : clock(at);
  });

  const runJob = confirmation?.kind === "run" ? confirmation.job : undefined;
  const deleteJob = confirmation?.kind === "delete" ? confirmation.job : undefined;
  useEffect(() => {
    if (!runJob) return;
    const controller = new AbortController();
    function finish(ready: boolean, problem?: string) {
      if (controller.signal.aborted) return;
      setConfirmation((current) =>
        current?.kind === "run" && current.job === runJob
          ? { ...current, ready, problem }
          : current,
      );
    }
    void post<BandwidthPreflight>("preflight", { job: runJob }, controller.signal)
      .then(({ ready, checks }) => finish(ready, checks.find((check) => !check.ok)?.message))
      .catch((error) =>
        finish(false, error instanceof Error ? error.message : "Could not check the saved path."),
      );
    return () => controller.abort();
  }, [runJob]);
  function confirm() {
    if (!confirmation || (confirmation.kind === "run" && !confirmation.ready)) return;
    const { kind, job } = confirmation;
    void action(
      async () => {
        await post(kind, {
          id: job.id,
          ...(kind === "run" ? { acknowledgeImpact: true, expectedJob: job } : {}),
        });
        setConfirmation(undefined);
        await refresh();
        if (kind === "delete" && draft.id === job.id) {
          setEditing(false);
          setDraft({ ...emptyJob, id: crypto.randomUUID() });
        }
        setNotice(
          kind === "run"
            ? `Started ${job.name}. Follow saved history for the result.`
            : `Deleted ${job.name}. Its history stays.`,
        );
      },
      (message) => {
        setConfirmation(undefined);
        setError(message);
      },
    );
  }

  function disable(job: BandwidthJob) {
    void action(async () => {
      const { nextRunAt: _next, ...saved } = job;
      await post("save", {
        job: { ...saved, enabled: false },
        acknowledgeImpact: true,
      });
      await refresh();
      setNotice(`Disabled ${job.name}.`);
    });
  }
  /** The saved test's own buttons, for a run's menu. */
  function jobActions(job: BandwidthJob): RowAction[] {
    const running = runs.some((r) => r.job.id === job.id && r.status === "running");
    return [
      {
        label: `Run ${job.name}`,
        icon: <Play aria-hidden="true" />,
        disabled: busy || running,
        onSelect: () => setConfirmation({ kind: "run", job }),
      },
      {
        label: `Edit ${job.name}`,
        icon: <Pencil aria-hidden="true" />,
        disabled: busy,
        onSelect: () => edit(job),
      },
      ...(job.enabled
        ? [{ label: `Disable ${job.name}`, disabled: busy, onSelect: () => disable(job) }]
        : []),
      {
        label: `Delete ${job.name}`,
        icon: <Trash2 aria-hidden="true" />,
        danger: true,
        disabled: busy,
        onSelect: () => setConfirmation({ kind: "delete", job }),
      },
    ];
  }

  // Retained runs, newest first, and the one open in the drawer.
  const shownRuns = [...filtered].reverse();
  const runIndex = shownRuns.findIndex((r) => r.id === openRun);
  const run = runIndex >= 0 ? shownRuns[runIndex] : undefined;
  const runJobSaved = run ? jobs.find((j) => j.id === run.job.id) : undefined;

  const inventoryLines = (
    [
      ["Source", draft.source, sourceInventory],
      ["Destination", draft.destination, destinationInventory],
    ] as const
  ).flatMap(([label, device, inventory]) =>
    !device
      ? []
      : inventory.loading
        ? [
            <span key={label} role="status" className="monitor-hint">
              Loading {label.toLowerCase()} inventory…
            </span>,
          ]
        : inventory.error
          ? [
              <span key={label} role="alert" className="monitor-err">
                {label}: {inventory.error}
              </span>,
            ]
          : inventory.data && !inventory.data.addresses.length
            ? [
                <span key={label} className="monitor-hint text-warning">
                  {label === "Source"
                    ? "No usable source IPv4 addresses. Interfaces without an enabled address cannot be selected."
                    : "No usable destination IPv4 addresses. Configure the router separately before creating a test."}
                </span>,
              ]
            : [],
  );
  const inventoryFailed = !!sourceInventory.error || !!destinationInventory.error;

  return (
    <div className="bw-page">
      <PageIntro
        heading="Tunnel bandwidth"
        lead="Compare recorded traffic between routers. History refreshes every 5 seconds."
        actions={
          <MonitorButton
            variant="primary"
            icon={<Plus aria-hidden="true" />}
            disabled={busy}
            onClick={() => edit()}
          >
            New test
          </MonitorButton>
        }
      />
      {(error || pollError) && (
        <MonitorNote tone="bad" role="alert">
          {error || pollError}
        </MonitorNote>
      )}
      {notice && (
        <MonitorNote tone="good" role="status">
          {notice}
        </MonitorNote>
      )}
      {!state && (
        <MonitorNote role="status">
          {pollError
            ? "Saved tests unavailable. Retrying every 5 seconds."
            : "Loading saved tests and history…"}
        </MonitorNote>
      )}
      {state && (
        <>
          <BandwidthLink
            runs={filtered}
            preview={jobs.find((job) => !selected.length || selected.includes(job.id))}
            onOpen={setOpenRun}
          />
          <div className="bw-tally" role="group" aria-label="Bandwidth summary">
            <span>
              <Layers3 />
              Saved tests <b>{jobs.length}</b>
            </span>
            <span>
              <CalendarClock />
              Scheduled <b>{jobs.filter((j) => j.enabled).length}</b>
            </span>
            <span title={`${dayMeasured} completed`}>
              <Timer />
              Runs in 24 h <b>{day.length}</b>
            </span>
            <span title={failedNames.join(", ")} data-alert={dayFailed.length > 0}>
              <TriangleAlert />
              Failed or interrupted · 24 h <b>{dayFailed.length}</b>
            </span>
            <span>
              <Route />
              Slots in use{" "}
              <b>
                {runs.filter((r) => r.status === "running").length} / {state.concurrency}
              </b>
            </span>
          </div>
          <section className="bw-tests" aria-label="Saved bandwidth tests">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="bw-section-title">Saved tests</h2>
              <span className="monitor-hint">Manual runs require confirmation.</span>
            </div>
            {!jobs.length ? (
              <div className="glass">
                <MonitorEmpty
                  icon={<Plus />}
                  title="No saved tests"
                  action={
                    <MonitorButton
                      size="sm"
                      icon={<Plus aria-hidden="true" />}
                      onClick={() => edit()}
                    >
                      New test
                    </MonitorButton>
                  }
                >
                  Create a test, check readiness, then run it when you choose.
                </MonitorEmpty>
              </div>
            ) : (
              <div className="bw-test-grid">
                {jobs.map((job) => {
                  const latest = byTime.findLast((r) => r.job.id === job.id);
                  const pathChanged =
                    latest && PATH_FIELDS.some((key) => latest.job[key] !== job[key]);
                  const running = runs.some((r) => r.job.id === job.id && r.status === "running");
                  return (
                    <article key={job.id} className="glass bw-test">
                      <span className="bw-route-icon">
                        <Route />
                      </span>
                      <div className="bw-job-info">
                        <div>
                          <b>{job.name}</b>
                          {pathChanged ? (
                            <StatusBadge tone="default">Path changed</StatusBadge>
                          ) : (
                            latest && (
                              <StatusBadge
                                tone={RUN_TONE[latest.status]}
                                pulse={latest.status === "running"}
                              >
                                {latest.status === "ok" ? "Passed" : latest.status}
                              </StatusBadge>
                            )
                          )}
                        </div>
                        <span>
                          {job.source} → {job.destination} <em>·</em> {job.sourceInterface}
                        </span>
                        <code>
                          {job.sourceAddress} → {job.destinationAddress}
                        </code>
                      </div>
                      <div className="bw-job-config">
                        <span>
                          {job.protocol.toUpperCase()} ·{" "}
                          {job.direction === "both"
                            ? "TX + RX"
                            : job.direction === "transmit"
                              ? "TX"
                              : "RX"}{" "}
                          · {job.durationSeconds} s
                        </span>
                        <span className={job.enabled ? "text-success" : "text-muted-foreground"}>
                          <CalendarClock size={14} />
                          {job.enabled
                            ? `Every ${job.intervalSeconds} s · next ${clock(job.nextRunAt)}`
                            : "Schedule disabled"}
                        </span>
                        {latest && <span>Last run · {stamp(latest.startedAt, observedAt)}</span>}
                      </div>
                      <div className="bw-job-actions">
                        {running ? (
                          <MonitorButton
                            size="sm"
                            className="bw-running"
                            icon={<Play aria-hidden="true" />}
                            disabled
                            aria-label={`Run ${job.name}`}
                          >
                            Running…
                          </MonitorButton>
                        ) : (
                          <MonitorButton
                            size="sm"
                            variant="primary"
                            icon={<Play aria-hidden="true" />}
                            disabled={busy}
                            aria-label={`Run ${job.name}`}
                            onClick={() => setConfirmation({ kind: "run", job })}
                          >
                            Run
                          </MonitorButton>
                        )}
                        <MonitorButton
                          size="sm"
                          icon={<Pencil aria-hidden="true" />}
                          disabled={busy}
                          aria-label={`Edit ${job.name}`}
                          onClick={() => edit(job)}
                        >
                          Edit
                        </MonitorButton>
                        {job.enabled && (
                          <MonitorButton
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            aria-label={`Disable ${job.name}`}
                            onClick={() => disable(job)}
                          >
                            Disable
                          </MonitorButton>
                        )}
                        <MonitorButton
                          size="sm"
                          variant="ghost"
                          icon={<Trash2 aria-hidden="true" />}
                          disabled={busy}
                          aria-label={`Delete ${job.name}`}
                          title="Delete"
                          onClick={() => setConfirmation({ kind: "delete", job })}
                        />
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      <div className="bw-caution">
        <TriangleAlert size={16} aria-hidden="true" />
        <span>
          <b>Tests generate traffic</b> and can disrupt service or load the CPU. The expected IPv4
          path is not forced. Tests leave firewall and bandwidth server settings unchanged.
        </span>
      </div>
      <MonitorPanel
        title="Throughput history"
        description="TX leaves the source. RX arrives at it. Different protocols, durations or caps are not like-for-like."
        extra={
          <Segmented
            label="History window"
            value={hours}
            options={WINDOWS}
            onChange={(v) => {
              initialWindow.current = false;
              setHours(v);
            }}
          />
        }
        aria-label="Bandwidth throughput history"
      >
        <div className="flex flex-col gap-3.5">
          <div className="bw-history-tools">
            {tests.size > 1 && (
              <div role="group" aria-label="Tests" className="flex flex-wrap items-center gap-4">
                <span className="monitor-label">Tests</span>
                {[...tests].map(([id, name]) => (
                  <FormCheck
                    key={id}
                    label={name}
                    checked={selected.includes(id)}
                    onChange={(checked) =>
                      setSelected((s) => (checked ? [...s, id] : s.filter((v) => v !== id)))
                    }
                  >
                    {name}
                  </FormCheck>
                ))}
                <span className="monitor-hint">None selected shows all.</span>
              </div>
            )}
            {filtered.length > 0 && (
              <Segmented
                label="History chart"
                value={chart}
                onChange={setChart}
                options={[
                  { value: "runs", label: "By run" },
                  { value: "time", label: "Timeline" },
                ]}
              />
            )}
          </div>
          {!filtered.length && (
            <MonitorEmpty
              compact
              title="No retained runs match this selection and time window."
              action={
                runs.length > 0 ? (
                  <MonitorButton
                    size="sm"
                    onClick={() => {
                      setHours("all");
                      setSelected([]);
                    }}
                  >
                    Show all runs
                  </MonitorButton>
                ) : undefined
              }
            />
          )}
          {visibleTests.map(([id, name]) => {
            const testRuns = filtered.filter((r) => r.job.id === id);
            // A test with no run in the window has nothing to chart.
            if (!testRuns.length) return null;
            const latest = testRuns.at(-1);
            const successes = testRuns.filter((r) => r.status === "ok").length;
            const failures = testRuns.filter(
              (r) => r.status === "failed" || r.status === "interrupted",
            ).length;
            const points: ThroughputPoint[] = testRuns.map((r) => ({
              at: r.startedAt,
              tx: bandwidthMeasurement(r, "txBps"),
              rx: bandwidthMeasurement(r, "rxBps"),
              failed: r.status === "failed" || r.status === "interrupted",
            }));
            return (
              <article key={id} className="flex flex-col gap-3.5">
                <b className="font-mono text-[13px] font-bold text-foreground">{name}</b>
                <div className="bw-history">
                  <div className="flex min-w-0 flex-col gap-3.5">
                    {chart === "runs" ? (
                      <RunBars runs={testRuns} onOpen={setOpenRun} />
                    ) : (
                      <ThroughputChart
                        points={points}
                        from={from}
                        to={to}
                        labels={axis}
                        drawKey={`${id}-${hours}`}
                      />
                    )}
                    <span className="monitor-legend">
                      <span>
                        <i className="bg-sig" />
                        Source TX Mbps
                      </span>
                      <span>
                        <i className="bg-brand" />
                        Source RX Mbps
                      </span>
                      <span>
                        <i className="bg-destructive" />
                        Failed or interrupted
                      </span>
                    </span>
                  </div>
                  <div className="flex min-w-0 flex-col gap-2.5">
                    <div className="glass flex flex-col gap-1 px-3.5 py-3">
                      <span className="monitor-hint">
                        Latest ·{" "}
                        {latest
                          ? `${stamp(latest.startedAt, observedAt)} · ${latest.status}`
                          : "no run"}
                      </span>
                      <span className="bw-latest tabular-nums">
                        <span>
                          {mbps(bandwidthMeasurement(latest, "txBps"))} <small>Mbps TX</small>
                        </span>
                        <span>
                          {mbps(bandwidthMeasurement(latest, "rxBps"))} <small>Mbps RX</small>
                        </span>
                      </span>
                      <span className="monitor-hint">
                        Successful {successes} · failed or interrupted {failures} · running{" "}
                        {testRuns.length - successes - failures}
                      </span>
                    </div>
                    <div className="glass overflow-hidden">
                      <table className="bw-table bw-stats">
                        <caption>Selected window · source view, Mbps</caption>
                        <thead>
                          <tr className="monitor-thead">
                            {["Direction", "Runs", "Min", "Mean", "Max"].map((h) => (
                              <th scope="col" key={h}>
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {(["txBps", "rxBps"] as const).map((key) => {
                            const stats = bandwidthStatistics(testRuns, key);
                            return (
                              <tr key={key} className="monitor-row">
                                <th scope="row">Source {key === "txBps" ? "TX" : "RX"}</th>
                                <td>{stats.count}</td>
                                <td>{mbps(stats.min)}</td>
                                <td>{mbps(stats.mean)}</td>
                                <td>{mbps(stats.max)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </MonitorPanel>

      {filtered.length > 0 && (
        <MonitorPanel title="Retained runs" description="Source view, Mbps. Newest first." flush>
          <PanelScrollArea orientation="horizontal">
            <table className="bw-table bw-runs">
              <thead>
                <tr className="monitor-thead">
                  {["Test", "Started", "Status", "Source TX", "Source RX", "Loss", "Result"].map(
                    (h) => (
                      <th scope="col" key={h}>
                        {h}
                      </th>
                    ),
                  )}
                  <th scope="col" />
                </tr>
              </thead>
              <tbody>
                {shownRuns.map((r) => {
                  const job = jobs.find((j) => j.id === r.job.id);
                  return (
                    <RowMenu
                      key={r.id}
                      title={r.job.name}
                      sub={`${stamp(r.startedAt, observedAt)} · ${r.status} · ${r.trigger}`}
                      onOpen={() => setOpenRun(r.id)}
                      cells={{
                        test: {
                          value: r.job.name,
                          filter: () => setSelected([r.job.id]),
                          clearFilter: selected.length ? () => setSelected([]) : undefined,
                        },
                        started: { value: stamp(r.startedAt, observedAt), kind: "time" },
                        status: { value: `${r.status} · ${r.trigger}` },
                        tx: {
                          value: mbps(bandwidthMeasurement(r, "txBps")),
                          copy: bandwidthMeasurement(r, "txBps") !== null,
                        },
                        rx: {
                          value: mbps(bandwidthMeasurement(r, "rxBps")),
                          copy: bandwidthMeasurement(r, "rxBps") !== null,
                        },
                        loss: { value: String(lossText(r)), copy: typeof lossText(r) === "number" },
                        result: { value: resultText(r) },
                      }}
                      copies={[
                        { label: "Run ID", value: r.id },
                        { label: "Test ID", value: r.job.id },
                      ]}
                      row={r}
                      actions={job ? jobActions(job) : undefined}
                    >
                      <tr
                        className="monitor-row"
                        tabIndex={0}
                        aria-label={`${r.job.name}, ${r.status}, ${stamp(r.startedAt, observedAt)}`}
                        data-selected={r.status === "running" || openRun === r.id || undefined}
                        data-failed={r.status === "failed" || undefined}
                        onClick={() => setOpenRun(r.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            setOpenRun(r.id);
                          }
                        }}
                      >
                        <th
                          scope="row"
                          data-col="test"
                          className="p truncate font-mono text-[12px]"
                        >
                          {r.job.name}
                        </th>
                        <td
                          data-col="started"
                          className="font-mono text-[12px] text-muted-foreground"
                        >
                          {stamp(r.startedAt, observedAt)}
                        </td>
                        <td data-col="status">
                          <span className="inline-flex min-w-0 items-center gap-2">
                            <StatusDot tone={RUN_TONE[r.status]} />
                            <span className="truncate">
                              {r.status} · {r.trigger}
                            </span>
                          </span>
                        </td>
                        <td
                          data-col="tx"
                          data-missing={bandwidthMeasurement(r, "txBps") === null || undefined}
                          className="tabular-nums"
                        >
                          {mbps(bandwidthMeasurement(r, "txBps"))}
                        </td>
                        <td
                          data-col="rx"
                          data-missing={bandwidthMeasurement(r, "rxBps") === null || undefined}
                          className="tabular-nums"
                        >
                          {mbps(bandwidthMeasurement(r, "rxBps"))}
                        </td>
                        <td data-col="loss" className="tabular-nums">
                          {lossText(r)}
                        </td>
                        <td
                          data-col="result"
                          className={
                            r.status === "failed"
                              ? "truncate text-destructive"
                              : r.status === "interrupted"
                                ? "truncate text-warning"
                                : r.status === "running"
                                  ? "truncate text-muted-foreground"
                                  : "truncate"
                          }
                          title={r.message}
                        >
                          {resultText(r)}
                        </td>
                        <td>
                          <RowMore />
                        </td>
                      </tr>
                    </RowMenu>
                  );
                })}
              </tbody>
            </table>
          </PanelScrollArea>
        </MonitorPanel>
      )}

      {run && (
        <RowDrawer
          open
          onClose={() => setOpenRun(undefined)}
          label={`Run details: ${run.job.name}`}
          storageKey="bandwidth-runs"
          rowKey={run.id}
          nav={{
            index: runIndex,
            total: shownRuns.length,
            onPrev: runIndex > 0 ? () => setOpenRun(shownRuns[runIndex - 1]!.id) : undefined,
            onNext:
              runIndex < shownRuns.length - 1
                ? () => setOpenRun(shownRuns[runIndex + 1]!.id)
                : undefined,
          }}
          status={{ tone: RUN_LED[run.status], label: run.status }}
          title={run.job.name}
          meta={`${stamp(run.startedAt, observedAt)} · ${run.trigger}`}
          chips={
            <span className="monitor-chip">
              {run.job.protocol.toUpperCase()} · {run.job.direction} · {run.job.durationSeconds} s
            </span>
          }
          actions={
            runJobSaved && (
              <MonitorButton
                size="sm"
                icon={<Pencil aria-hidden="true" />}
                disabled={busy}
                onClick={() => edit(runJobSaved)}
              >
                Edit
              </MonitorButton>
            )
          }
          primary={
            runJobSaved && (
              <MonitorButton
                size="sm"
                variant="primary"
                icon={<Play aria-hidden="true" />}
                disabled={
                  busy || runs.some((r) => r.job.id === runJobSaved.id && r.status === "running")
                }
                onClick={() => setConfirmation({ kind: "run", job: runJobSaved })}
              >
                Run
              </MonitorButton>
            )
          }
        >
          <DetailList
            items={[
              { label: "Started", value: stamp(run.startedAt, observedAt), mono: true },
              {
                label: "Finished",
                value: run.finishedAt ? stamp(run.finishedAt, observedAt) : "—",
                mono: true,
              },
              { label: "Status", value: `${run.status} · ${run.trigger}` },
              { label: "Source TX", value: `${mbps(bandwidthMeasurement(run, "txBps"))} Mbps` },
              { label: "Source RX", value: `${mbps(bandwidthMeasurement(run, "rxBps"))} Mbps` },
              { label: "Loss", value: lossText(run) },
              { label: "Result", value: resultText(run) },
              { label: "Path", value: `${run.job.source} → ${run.job.destination}`, mono: true },
              {
                label: "Addresses",
                value: `${run.job.sourceInterface} · ${run.job.sourceAddress} → ${run.job.destinationAddress}`,
                mono: true,
              },
              { label: "Run ID", value: run.id, mono: true },
            ]}
          />
        </RowDrawer>
      )}

      <MonitorDialog
        variant="drawer"
        open={drawerOpen}
        onOpenChange={(open) => {
          if (!open && !busy) setDrawerOpen(false);
        }}
        dismissible={false}
        closeDisabled={busy}
        title={editing ? "Edit test" : "New test"}
        description="Readiness uses live reads. Saving never configures either router."
        footer={
          <>
            <MonitorButton variant="ghost" disabled={busy} onClick={() => setDrawerOpen(false)}>
              Cancel
            </MonitorButton>
            <span className="flex-1" />
            <MonitorButton
              type="submit"
              form="bw-test-form"
              variant="primary"
              icon={<Check aria-hidden="true" />}
              disabled={busy || !ack || !endpointsReady}
            >
              Save test
            </MonitorButton>
          </>
        }
      >
        <form
          id="bw-test-form"
          className="monitor-dialog-body"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
            <legend className="sr-only">Bandwidth test definition</legend>
            {formError && (
              <MonitorNote tone="bad" role="alert">
                {formError}
              </MonitorNote>
            )}
            <FormField label="Name">
              <TextInput
                required
                mono
                label="Name"
                value={draft.name}
                onChange={(name) => patch({ name })}
              />
            </FormField>
            <div className="bw-pair">
              <FormField label="Source router">
                <FormSelect
                  mono
                  label="Source router"
                  value={draft.source}
                  options={(state?.devices ?? []).map((d) => ({ value: d, label: d }))}
                  onChange={(source) => patch({ source, sourceInterface: "", sourceAddress: "" })}
                />
              </FormField>
              <FormField label="Destination router">
                <FormSelect
                  mono
                  label="Destination router"
                  value={draft.destination}
                  options={(state?.devices ?? []).map((d) => ({ value: d, label: d }))}
                  onChange={(destination) => patch({ destination, destinationAddress: "" })}
                />
              </FormField>
            </div>
            <div className="bw-pair">
              <FormField label="Expected source interface">
                <FormSelect
                  mono
                  label="Expected source interface"
                  value={draft.sourceInterface}
                  disabled={busy || sourceInventory.loading || !sourceInventory.data}
                  options={(sourceInventory.data?.interfaces ?? []).map((iface) => {
                    const hasAddress = sourceInventory.data!.addresses.some(
                      (address) => address.interface === iface.name,
                    );
                    const reason = iface.disabled
                      ? "disabled"
                      : !iface.running
                        ? "not running"
                        : !hasAddress
                          ? "no usable IPv4 address"
                          : "";
                    return {
                      value: iface.name,
                      label: `${iface.name}${reason ? ` — ${reason}` : ""}`,
                      disabled: !!reason,
                    };
                  })}
                  onChange={(sourceInterface) => patch({ sourceInterface, sourceAddress: "" })}
                />
              </FormField>
              <FormField label="Expected source IPv4">
                <FormSelect
                  mono
                  label="Expected source IPv4"
                  value={draft.sourceAddress}
                  disabled={busy || !usableSource || !sourceAddresses.length}
                  options={[...new Set(sourceAddresses.map((a) => a.address))].map((a) => ({
                    value: a,
                    label: a,
                  }))}
                  onChange={(sourceAddress) => patch({ sourceAddress })}
                />
              </FormField>
            </div>
            <div className="monitor-fl">
              <FormField label="Destination IPv4 (explicit)">
                <FormSelect
                  mono
                  label="Destination IPv4 (explicit)"
                  value={draft.destinationAddress}
                  disabled={
                    busy ||
                    destinationInventory.loading ||
                    !destinationInventory.data?.addresses.length
                  }
                  options={[
                    ...new Map(
                      destinationInventory.data?.addresses.map((address) => [
                        address.address,
                        {
                          value: address.address,
                          label: address.address,
                        },
                      ]) ?? [],
                    ).values(),
                  ]}
                  onChange={(destinationAddress) => patch({ destinationAddress })}
                />
              </FormField>
              <span className="monitor-hint">
                Interfaces and addresses read from both routers · cached 30 s.{" "}
                <button
                  type="button"
                  className="bw-link"
                  disabled={busy || sourceInventory.loading || destinationInventory.loading}
                  onClick={() => {
                    if (draft.source) sourceInventory.retry();
                    if (draft.destination) destinationInventory.retry();
                  }}
                >
                  {inventoryFailed ? "Retry inventory" : "Refresh inventory"}
                </button>
              </span>
              {inventoryLines}
            </div>
            <div className="bw-pair">
              <FormField label="Protocol" group>
                <Segmented
                  label="Protocol"
                  value={draft.protocol}
                  options={[
                    { value: "tcp", label: "TCP" },
                    { value: "udp", label: "UDP" },
                  ]}
                  onChange={(protocol) => patch({ protocol })}
                />
              </FormField>
              <FormField label="Direction from source" group>
                <Segmented
                  label="Direction from source"
                  value={draft.direction}
                  options={[
                    { value: "transmit", label: "transmit" },
                    { value: "receive", label: "receive" },
                    { value: "both", label: "both" },
                  ]}
                  onChange={(direction) => patch({ direction })}
                />
              </FormField>
            </div>
            <div className="bw-pair">
              {(
                [
                  {
                    key: "durationSeconds",
                    label: "Duration · seconds",
                    min: 5,
                    max: 60,
                    hint: "5 to 60",
                  },
                  {
                    key: "intervalSeconds",
                    label: "Schedule interval · seconds",
                    min: 300,
                    max: 604800,
                  },
                  {
                    key: "localTxBps",
                    label: "Source TX limit · bits/s",
                    min: 1,
                    max: 100000000000,
                  },
                  {
                    key: "remoteTxBps",
                    label: "Remote TX limit · bits/s",
                    min: 1,
                    max: 100000000000,
                  },
                ] as const
              ).map((field) => (
                <FormField
                  key={field.key}
                  group
                  label={field.label}
                  hint={"hint" in field ? field.hint : undefined}
                >
                  <NumberInput
                    label={field.label}
                    step={1}
                    min={field.min}
                    max={field.max}
                    value={draft[field.key]}
                    onChange={(n) => patch({ [field.key]: n ?? field.min })}
                  />
                </FormField>
              ))}
            </div>
            <div className="glass overflow-hidden">
              <button
                type="button"
                className="bw-disclosure"
                aria-expanded={advancedOpen}
                aria-controls="bw-advanced"
                onClick={() => setAdvancedOpen((open) => !open)}
              >
                <ChevronRight aria-hidden="true" data-open={advancedOpen || undefined} />
                <span className="flex-1">Packet sizes, connections, reporting and payload</span>
              </button>
              <div
                id="bw-advanced"
                hidden={!advancedOpen}
                onInvalidCapture={() => setAdvancedOpen(true)}
                className="flex flex-col gap-3 border-t border-line px-[18px] pt-3 pb-4"
              >
                <p className="monitor-hint">
                  Packet sizes include the IP header and apply to UDP. The count sets TCP
                  connections or UDP streams. Closing this section preserves your settings.
                </p>
                <FormField label="Test ID (automatic)">
                  <TextInput
                    mono
                    readOnly
                    label="Test ID (automatic)"
                    value={draft.id}
                    onChange={() => {}}
                  />
                </FormField>
                <div className="bw-pair">
                  {(
                    [
                      {
                        key: "localUdpTxSize",
                        label: "Source UDP TX size · bytes",
                        min: 52,
                        max: 64000,
                      },
                      {
                        key: "remoteUdpTxSize",
                        label: "Remote UDP TX size · bytes",
                        min: 52,
                        max: 64000,
                      },
                      {
                        key: "connectionCount",
                        label: "TCP connections or UDP streams",
                        min: 1,
                        max: 255,
                      },
                      {
                        key: "reportIntervalSeconds",
                        label: "Report interval · seconds",
                        min: 0.02,
                        max: 5,
                      },
                    ] as const
                  ).map((field) => (
                    <FormField key={field.key} group label={field.label}>
                      <NumberInput
                        label={field.label}
                        step={field.key === "reportIntervalSeconds" ? 0.001 : 1}
                        min={field.min}
                        max={field.max}
                        value={draft[field.key]}
                        onChange={(n) => patch({ [field.key]: n ?? field.min })}
                      />
                    </FormField>
                  ))}
                </div>
                <FormCheck
                  checked={draft.randomData}
                  disabled={busy}
                  label="Generate random data"
                  onChange={(randomData) => patch({ randomData })}
                >
                  Generate random data
                </FormCheck>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex">
                <MonitorSwitch
                  label="Enable recurring traffic"
                  checked={draft.enabled}
                  disabled={busy}
                  onChange={(enabled) => patch({ enabled })}
                />
              </span>
              <span className="text-[13px] text-foreground">
                Enable recurring traffic
                <span className="monitor-hint block">
                  Off by default. Runs every {draft.intervalSeconds} s once saved.
                </span>
              </span>
            </div>
            <div className="glass flex flex-col gap-1.5 px-3.5 py-3" role="status">
              <span className="flex items-center gap-2">
                <b
                  className={
                    !preflight
                      ? "text-[13px] font-bold text-muted-foreground"
                      : preflight.ready
                        ? "text-[13px] font-bold text-success"
                        : "text-[13px] font-bold text-destructive"
                  }
                >
                  {!preflight
                    ? "Not checked yet"
                    : preflight.ready
                      ? "Ready at last check"
                      : "Not ready"}
                </b>
                <span className="flex-1" />
                <MonitorButton
                  size="sm"
                  icon={<RefreshCw aria-hidden="true" />}
                  disabled={
                    busy ||
                    !draft.source ||
                    !draft.destination ||
                    !draft.destinationAddress ||
                    !draft.sourceAddress ||
                    !draft.sourceInterface
                  }
                  onClick={() =>
                    void action(async () => {
                      setPreflight(await post<BandwidthPreflight>("preflight", { job: draft }));
                    }, setFormError)
                  }
                >
                  Check readiness
                </MonitorButton>
              </span>
              {preflight?.checks.map((c, i) => (
                <span key={i} className="bw-check" data-ok={c.ok || undefined}>
                  {c.ok ? <Check aria-hidden="true" /> : <X aria-hidden="true" />}
                  <span className="sr-only">{c.ok ? "Pass" : "Fail"}: </span>
                  {c.message || c.name}
                </span>
              ))}
              {preflight?.warning && <span className="monitor-hint">{preflight.warning}</span>}
            </div>
            <FormCheck
              checked={ack}
              disabled={busy}
              label="I acknowledge the traffic impact"
              onChange={setAck}
            >
              I acknowledge the traffic impact
            </FormCheck>
          </fieldset>
        </form>
      </MonitorDialog>

      <MonitorDialog
        open={!!runJob}
        onOpenChange={(open) => {
          if (!open && !busy) setConfirmation(undefined);
        }}
        closeDisabled={busy}
        width={520}
        title="Run bandwidth test?"
        description="Check the saved path and traffic limits before starting."
        footer={
          <>
            {runJob && confirmation?.ready === false && (
              <MonitorButton
                icon={<Pencil aria-hidden="true" />}
                onClick={() => {
                  setConfirmation(undefined);
                  setOpenRun(undefined);
                  edit(runJob);
                }}
              >
                Edit test
              </MonitorButton>
            )}
            <span className="flex-1" />
            <MonitorButton
              variant="ghost"
              disabled={busy}
              onClick={() => setConfirmation(undefined)}
            >
              Cancel
            </MonitorButton>
            <MonitorButton
              variant="danger"
              icon={<Play aria-hidden="true" />}
              disabled={busy || !confirmation?.ready}
              onClick={confirm}
            >
              Acknowledge impact and run
            </MonitorButton>
          </>
        }
      >
        {runJob && (
          <div className="monitor-dialog-body flex flex-col gap-3.5">
            <dl className="monitor-facts">
              <dt>Test</dt>
              <dd className="font-mono text-[12px] text-foreground">{runJob.name}</dd>
              <dt>Path</dt>
              <dd className="font-mono text-[12px]">
                {runJob.source} → {runJob.destination} · {runJob.sourceInterface}
              </dd>
              <dt>IPv4</dt>
              <dd className="font-mono text-[12px]">
                {runJob.sourceAddress} → {runJob.destinationAddress}
              </dd>
              <dt>Traffic</dt>
              <dd>
                {runJob.protocol.toUpperCase()} for {runJob.durationSeconds} s,{" "}
                {DIRECTION_TEXT[runJob.direction]}
              </dd>
              <dt>Source TX limit</dt>
              <dd className="font-mono text-[12px]">
                {runJob.localTxBps.toLocaleString("en-US")} bps
              </dd>
              <dt>Remote TX limit</dt>
              <dd className="font-mono text-[12px]">
                {runJob.remoteTxBps.toLocaleString("en-US")} bps
              </dd>
            </dl>
            {confirmation?.ready === false ? (
              <MonitorNote role="alert" tone="bad" icon={<TriangleAlert aria-hidden="true" />}>
                {confirmation.problem || "The saved path failed its readiness check."} No traffic
                started.
              </MonitorNote>
            ) : (
              <>
                <span
                  role="status"
                  className={confirmation?.ready ? "text-success" : "monitor-hint"}
                >
                  {confirmation?.ready
                    ? "Readiness checks passed. The server will check again before sending traffic."
                    : "Checking the saved path and destination server…"}
                </span>
                <MonitorNote tone="bad" icon={<TriangleAlert aria-hidden="true" />}>
                  <b>This can disrupt service.</b> The test cannot force the expected path. Policy
                  routing and firewall rules may affect delivery.
                </MonitorNote>
              </>
            )}
          </div>
        )}
      </MonitorDialog>

      <MonitorDialog
        open={!!deleteJob}
        onOpenChange={(open) => {
          if (!open && !busy) setConfirmation(undefined);
        }}
        closeDisabled={busy}
        width={520}
        title="Delete test definition?"
        description="Retained run history stays available."
        footer={
          <>
            <span className="flex-1" />
            <MonitorButton
              variant="ghost"
              disabled={busy}
              onClick={() => setConfirmation(undefined)}
            >
              Cancel
            </MonitorButton>
            <MonitorButton
              variant="danger"
              icon={<Trash2 aria-hidden="true" />}
              disabled={busy}
              onClick={confirm}
            >
              Delete definition
            </MonitorButton>
          </>
        }
      >
        {deleteJob && (
          <p className="monitor-dialog-body text-[13px] text-fg-secondary">
            Remove <b className="font-mono text-[12px] text-foreground">{deleteJob.name}</b>. No
            router changes.
          </p>
        )}
      </MonitorDialog>
    </div>
  );
}
