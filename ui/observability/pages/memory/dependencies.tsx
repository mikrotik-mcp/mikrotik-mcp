import { displayDate, displayDateTime } from "../../lib/display-date";
import { useEffect, useState } from "react";
import { History } from "lucide-react";
import type { RelationVersion } from "../../../../src/memory/temporal";
import type { analyzeBuild, reconcile } from "../../../../src/memory/dependency-evidence";
import {
  MonitorButton,
  MonitorDialog,
  MonitorNote,
  MonitorTabs,
} from "../../components/monitoring-ui";
import { Field, NumberInput, Slider, TextInput } from "../../kit";
import { DependencyTime, EffectiveFields, MemorySelect, saveMemory } from "./memory-editors";
import { RelationGraph } from "./memory-graph";

const base = "/api/memory/dependencies/";
const message = (e: unknown) => (e instanceof Error ? e.message : "Could not check dependencies.");
const edge = (r: RelationVersion) => `${r.from} → ${r.relationType} → ${r.to}`;
const stamp = (ms: number) => new Date(ms).toISOString();
const time = (value: string) => (value ? Date.parse(value) : undefined);
const day = 86400000;

function Change({
  row,
  replace,
  done,
  cancel,
}: {
  row: RelationVersion;
  replace: boolean;
  done: () => void;
  cancel: () => void;
}) {
  const [to, setTo] = useState(""),
    [at, setAt] = useState(""),
    [refText, setRefText] = useState(""),
    [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await saveMemory(base + (replace ? "replace" : "retire"), {
            from: row.from,
            relationType: row.relationType,
            to: row.to,
            expectedId: row.id,
            newTo: replace ? to : undefined,
            effectiveAt: time(at),
            changeRef: refText || undefined,
            reason: reason || undefined,
          });
          done();
        } catch (err) {
          setError(message(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <strong className="break-all">{edge(row)}</strong>
      <p className="monitor-hint">
        The previous version stays in history. This changes local memory only.
      </p>
      {replace && (
        <Field label="New target entity">
          <TextInput required maxLength={200} value={to} onChange={setTo} />
        </Field>
      )}
      <EffectiveFields {...{ at, setAt, refText, setRefText, reason, setReason }} />
      {error && (
        <MonitorNote role="alert" tone="bad">
          {error}
        </MonitorNote>
      )}
      <div className="flex gap-2">
        <MonitorButton disabled={busy} onClick={cancel} type="button">
          Cancel
        </MonitorButton>
        <MonitorButton disabled={busy} variant="primary" type="submit">
          {replace ? "Replace relation" : "Retire relation"}
        </MonitorButton>
      </div>
    </form>
  );
}

type Page = {
  relations?: RelationVersion[];
  added?: RelationVersion[];
  removed?: RelationVersion[];
  nextOffset: number | null;
};
function Timeline({ entity, refresh }: { entity: string; refresh: () => void }) {
  const [now, setNow] = useState(Date.now),
    [at, setAt] = useState(() => stamp(Date.now())),
    [before, setBefore] = useState(() => stamp(Date.now() - day));
  const [view, setView] = useState("history"),
    [offset, setOffset] = useState(0),
    [data, setData] = useState<Page>(),
    [error, setError] = useState("");
  const [edit, setEdit] = useState<{ row: RelationVersion; replace: boolean }>();
  const [min, setMin] = useState(now - day);
  const pageSize = 10;
  useEffect(() => {
    let stale = false;
    const timer = setTimeout(async () => {
      setData(undefined);
      setError("");
      try {
        const result = await saveMemory<Page>(base + view, {
          entityName: entity,
          offset,
          limit: pageSize,
          ...(view === "snapshot"
            ? { at: time(at) }
            : view === "diff"
              ? { before: time(before), after: time(at) }
              : {}),
        });
        if (!stale) {
          setData(result);
          if (view === "history" && result.relations?.length)
            setMin((old) => Math.min(old, ...result.relations!.map((r) => r.validFrom)));
        }
      } catch (err) {
        if (!stale) setError(message(err));
      }
    }, 150);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [view, entity, offset, at, before, now]);
  function show(v: string) {
    if (view !== v || offset) setData(undefined);
    setOffset(0);
    setView(v);
  }
  if (edit)
    return (
      <Change
        {...edit}
        cancel={() => setEdit(undefined)}
        done={() => {
          const t = Date.now();
          setData(undefined);
          setAt(stamp(t));
          setNow(t);
          show("history");
          setEdit(undefined);
          refresh();
        }}
      />
    );
  const rows = data?.relations ?? [...(data?.added ?? []), ...(data?.removed ?? [])];
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {["history", "snapshot", "diff"].map((v, i) => (
          <MonitorButton
            key={v}
            aria-pressed={view === v}
            variant={view === v ? "primary" : "ghost"}
            onClick={() => show(v)}
          >
            {["Versions", "At time", "Compare"][i]}
          </MonitorButton>
        ))}
      </div>
      {view !== "history" && (
        <>
          <div className="grid gap-2 sm:grid-cols-2">
            {view === "diff" && (
              <Field label="Before (local)">
                <DependencyTime
                  label="Before"
                  value={before}
                  onChange={(v) => {
                    setBefore(v);
                    setOffset(0);
                  }}
                />
              </Field>
            )}
            <Field label={view === "diff" ? "After (local)" : "Snapshot (local)"}>
              <DependencyTime
                label="Snapshot or comparison end"
                value={at}
                onChange={(v) => {
                  setAt(v);
                  setOffset(0);
                }}
              />
            </Field>
          </div>
          <Slider
            min={Math.min(min, time(at) ?? min)}
            max={Math.max(now, time(at) ?? now)}
            step={1}
            value={time(at) ?? now}
            label="Dependency timeline"
            format={stamp}
            onChange={(e) => {
              setAt(stamp(Array.isArray(e) ? e[0] : e));
              setOffset(0);
            }}
          />
          <div className="flex justify-between monitor-hint">
            <span>{displayDate(new Date(min))}</span>
            <MonitorButton
              variant="ghost"
              onClick={() => {
                const t = Date.now();
                setNow(t);
                setAt(stamp(t));
                setOffset(0);
              }}
            >
              Now
            </MonitorButton>
          </div>
        </>
      )}
      {error ? (
        <MonitorNote tone="bad" role="alert">
          {error}
        </MonitorNote>
      ) : !data ? (
        <p role="status">Reading relations…</p>
      ) : (
        <>
          {view === "snapshot" && rows.length > 0 && (
            <RelationGraph
              entity={entity}
              relations={rows}
              onSelect={(name) =>
                document
                  .getElementById(`dep-${rows.find((r) => r.from === name || r.to === name)?.id}`)
                  ?.focus()
              }
            />
          )}
          {!rows.length && (
            <p className="monitor-hint">
              {view === "diff"
                ? "No version changes between these snapshots."
                : "No connections for this selection."}
            </p>
          )}
          {rows.map((r) => (
            <article
              tabIndex={-1}
              id={`dep-${r.id}`}
              key={r.id}
              className="rounded-lg border border-current/15 p-3 flex flex-col gap-1 break-words"
            >
              <strong className="break-all">
                {view === "diff" && (data.added?.includes(r) ? "Added · " : "Removed · ")}
                {edge(r)}
              </strong>
              <p className="monitor-hint">
                #{r.id} · {displayDateTime(r.validFrom)} →{" "}
                {r.validTo === null ? "Active" : displayDateTime(r.validTo)}
              </p>
              <p>
                Recorded {displayDateTime(r.createdAt)}{" "}
                {[r.changeRef, r.reason].filter(Boolean).join(" · ")}
              </p>
              {r.closedAt !== null && (
                <p>
                  Closed {displayDateTime(r.closedAt)}{" "}
                  {[r.endChangeRef, r.endReason].filter(Boolean).join(" · ")}
                </p>
              )}
              {view === "history" && (
                <div className="flex flex-wrap gap-2">
                  <MonitorButton
                    onClick={() => {
                      setAt(stamp(r.validFrom));
                      show("snapshot");
                    }}
                  >
                    At start
                  </MonitorButton>
                  {r.validTo === null ? (
                    <>
                      <MonitorButton onClick={() => setEdit({ row: r, replace: true })}>
                        Replace
                      </MonitorButton>
                      <MonitorButton onClick={() => setEdit({ row: r, replace: false })}>
                        Retire
                      </MonitorButton>
                    </>
                  ) : (
                    <MonitorButton
                      onClick={() => {
                        setBefore(stamp(r.validFrom));
                        setAt(stamp(r.validTo!));
                        show("diff");
                      }}
                    >
                      Compare to end
                    </MonitorButton>
                  )}
                </div>
              )}
            </article>
          ))}
          {(offset > 0 || data.nextOffset !== null) && (
            <div className="flex gap-2">
              <MonitorButton disabled={!offset} onClick={() => setOffset(offset - pageSize)}>
                Previous
              </MonitorButton>
              <MonitorButton
                disabled={data.nextOffset === null}
                onClick={() => setOffset(data.nextOffset ?? 0)}
              >
                Next
              </MonitorButton>
            </div>
          )}
        </>
      )}
    </>
  );
}

function Drift({ entity }: { entity: string }) {
  const [source, setSource] = useState("observed"),
    [relationType, setRelationType] = useState("uses_gateway"),
    [targets, setTargets] = useState(""),
    [at, setAt] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<typeof reconcile>>>(),
    [error, setError] = useState("");
  const [watch, setWatch] = useState(false),
    [request, setRequest] = useState(0),
    [busy, setBusy] = useState(false);
  const live = source === "routeros";
  useEffect(() => {
    if (!request) return;
    let stale = false;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      setBusy(true);
      setError("");
      setResult(undefined);
      try {
        const data = await saveMemory<Awaited<ReturnType<typeof reconcile>>>(`${base}reconcile`, {
          source,
          from: entity,
          relationType,
          targets: live
            ? undefined
            : targets.trim() === "[]"
              ? []
              : targets.split(",").map((t) => t.trim()),
          observedAt: live ? undefined : time(at),
        });
        if (!stale) setResult(data);
      } catch (err) {
        if (!stale) setError(message(err));
      } finally {
        if (!stale) {
          setBusy(false);
          if (live && watch) timer = setTimeout(check, 60000);
        }
      }
    }
    void check();
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [request, source, entity, relationType, at, targets, live, watch]);
  function clear() {
    setWatch(false);
    setRequest(0);
    setBusy(false);
    setError("");
    setResult(undefined);
  }
  return (
    <>
      <MemorySelect
        label="Evidence"
        value={source}
        onChange={(v) => {
          clear();
          setSource(v);
          if (v === "routeros") setRelationType("uses_gateway");
        }}
        options={[
          { value: "observed", label: "Observed target set" },
          { value: "routeros", label: "Live RouterOS" },
        ]}
      />
      {live ? (
        <>
          <p>
            Read from <strong>{entity}</strong>. This must be the configured device key. Match the
            exact target format below.
          </p>
          <MemorySelect
            label="Live relation and target format"
            value={relationType}
            onChange={(v) => {
              clear();
              setRelationType(v);
            }}
            options={[
              { value: "uses_gateway", label: "Default IPv4 · gateway" },
              { value: "routes_via", label: "Active IPv4 · prefix via gateway" },
              { value: "bridge_pvid", label: "Bridge · interface=PVID" },
              { value: "wireguard_peer", label: "WireGuard · interface=public key" },
              { value: "dhcp_lease", label: "Bound DHCP · MAC=IP" },
            ]}
          />
          <p className="monitor-hint">
            Only the main routing table is checked. An empty or incomplete response is inconclusive.
          </p>
        </>
      ) : (
        <>
          <Field label="Outgoing relation type">
            <TextInput
              value={relationType}
              onChange={(v) => {
                clear();
                setRelationType(v);
              }}
            />
          </Field>
          <Field label="All observed targets (comma-separated, [] for none)">
            <TextInput
              value={targets}
              onChange={(v) => {
                clear();
                setTargets(v);
              }}
            />
          </Field>
          <Field label="Observed at (local, blank for now)">
            <DependencyTime
              label="Observed at"
              value={at}
              onChange={(v) => {
                clear();
                setAt(v);
              }}
            />
          </Field>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <MonitorButton
          variant="primary"
          disabled={busy || (!live && !targets.trim())}
          onClick={() => setRequest((n) => n + 1)}
        >
          {busy ? "Checking…" : "Check drift"}
        </MonitorButton>
        {live && (
          <MonitorButton
            disabled={busy && !watch}
            onClick={() => {
              if (watch) clear();
              else {
                setWatch(true);
                setRequest((n) => n + 1);
              }
            }}
          >
            {watch ? "Stop monitoring" : "Check every minute while open"}
          </MonitorButton>
        )}
      </div>
      {error && (
        <MonitorNote tone="bad" role="alert">
          {error}
        </MonitorNote>
      )}
      {result && (
        <div role="status" className="break-all">
          {result.status === "unknown" ? (
            <p>Unknown · {result.reason}</p>
          ) : (
            <>
              <strong>
                {result.status === "match" ? "Targets match" : "Drift detected"} ·{" "}
                {displayDateTime(result.observedAt)}
              </strong>
              <p>Expected · {result.expected.join(", ") || "None"}</p>
              <p>Observed · {result.observed.join(", ") || "None"}</p>
              {result.status === "drift" && (
                <>
                  <p>Missing · {result.missing.join(", ") || "None"}</p>
                  <p>Unexpected · {result.unexpected.join(", ") || "None"}</p>
                </>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}

function Build({ entity }: { entity: string }) {
  const [before, setBefore] = useState(() => stamp(Date.now() - day)),
    [after, setAfter] = useState(() => stamp(Date.now()));
  const [stages, setStages] = useState([
    { name: "Download", kind: "network", beforeMs: "", afterMs: "" },
    { name: "Compile", kind: "compute", beforeMs: "", afterMs: "" },
  ]);
  const [result, setResult] = useState<ReturnType<typeof analyzeBuild>>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  function clear() {
    setError("");
    setResult(undefined);
  }
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!before || !after || stages.some((s) => !s.beforeMs || !s.afterMs)) return;
        clear();
        setBusy(true);
        try {
          setResult(
            await saveMemory<ReturnType<typeof analyzeBuild>>(`${base}analyze`, {
              runner: entity,
              before: time(before),
              after: time(after),
              stages: stages.map((s) => ({
                ...s,
                beforeMs: Number(s.beforeMs),
                afterMs: Number(s.afterMs),
              })),
            }),
          );
        } catch (err) {
          setError(message(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset disabled={busy} className="flex flex-col gap-3">
        <p>
          Enter measured CI durations for {entity}. Each row compares the same stage in two builds.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Baseline (local)">
            <DependencyTime
              label="Baseline"
              value={before}
              onChange={(v) => {
                clear();
                setBefore(v);
              }}
            />
          </Field>
          <Field label="Build (local)">
            <DependencyTime
              label="Build"
              value={after}
              onChange={(v) => {
                clear();
                setAfter(v);
              }}
            />
          </Field>
        </div>
        {stages.map((s, i) => {
          function change(field: keyof typeof s, value: string) {
            clear();
            setStages(stages.map((r, j) => (i === j ? { ...r, [field]: value } : r)));
          }
          return (
            <div key={i} className="grid gap-2 grid-cols-2 rounded-lg border border-current/15 p-3">
              <Field label="Stage">
                <TextInput required value={s.name} onChange={(v) => change("name", v)} />
              </Field>
              <MemorySelect
                label="Type"
                value={s.kind}
                onChange={(v) => change("kind", v)}
                options={["network", "compute", "other"].map((value) => ({ value, label: value }))}
              />
              <Field label="Baseline (ms)">
                <NumberInput
                  allowEmpty
                  min={0}
                  value={s.beforeMs === "" ? null : Number(s.beforeMs)}
                  onChange={(v) => change("beforeMs", v === null ? "" : String(v))}
                />
              </Field>
              <Field label="Build (ms)">
                <NumberInput
                  allowEmpty
                  min={0}
                  value={s.afterMs === "" ? null : Number(s.afterMs)}
                  onChange={(v) => change("afterMs", v === null ? "" : String(v))}
                />
              </Field>
              {stages.length > 1 && (
                <MonitorButton
                  type="button"
                  onClick={() => {
                    clear();
                    setStages(stages.filter((_, j) => j !== i));
                  }}
                >
                  Remove stage
                </MonitorButton>
              )}
            </div>
          );
        })}
        <div className="flex gap-2">
          <MonitorButton
            type="button"
            disabled={stages.length >= 100}
            onClick={() => {
              clear();
              setStages([...stages, { name: "", kind: "other", beforeMs: "", afterMs: "" }]);
            }}
          >
            Add stage
          </MonitorButton>
          <MonitorButton
            type="submit"
            variant="primary"
            disabled={!before || !after || stages.some((s) => !s.beforeMs || !s.afterMs)}
          >
            Analyze build
          </MonitorButton>
        </div>
      </fieldset>
      {error && (
        <MonitorNote tone="bad" role="alert">
          {error}
        </MonitorNote>
      )}
      {result && (
        <div role="status" className="mt-3 flex flex-col gap-2 break-words">
          <strong>{result.finding}</strong>
          <p>
            Gateways · {result.baseline.join(", ") || "Unknown"} →{" "}
            {result.current.join(", ") || "Unknown"}
          </p>
          {result.stages.map((s) => (
            <p key={s.name}>
              {s.name} · {s.deltaMs > 0 ? "+" : ""}
              {s.deltaMs} ms
            </p>
          ))}
          <p className="monitor-hint">{result.caveat}</p>
        </div>
      )}
    </form>
  );
}

export function DependencyDialog({ entity, refresh }: { entity: string; refresh: () => void }) {
  const [open, setOpen] = useState(false),
    [tab, setTab] = useState("timeline");
  return (
    <>
      <MonitorButton
        icon={<History aria-hidden="true" />}
        onClick={() => {
          setTab("timeline");
          setOpen(true);
        }}
      >
        Dependency history
      </MonitorButton>
      {open && (
        <MonitorDialog
          open
          onOpenChange={setOpen}
          width={680}
          title="Dependencies"
          description={entity}
        >
          <div className="monitor-dialog-body flex flex-col gap-3">
            <MonitorTabs
              label="Dependencies"
              value={tab}
              onChange={setTab}
              tabs={[
                { value: "timeline", label: "Timeline" },
                { value: "drift", label: "Drift" },
                { value: "build", label: "Build timings" },
              ]}
            />
            {tab === "timeline" ? (
              <Timeline entity={entity} refresh={refresh} />
            ) : tab === "drift" ? (
              <Drift entity={entity} />
            ) : (
              <Build entity={entity} />
            )}
          </div>
        </MonitorDialog>
      )}
    </>
  );
}
