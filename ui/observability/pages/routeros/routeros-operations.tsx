import { PanelScrollArea } from "../../app/dashboard-scroll";
import { useEffect, useMemo, useState, useRef } from "react";
import { Play, RotateCcw } from "lucide-react";
import { api } from "../../services/api";
import { DetailList, CopyButton, Select } from "../../kit";
import {
  Metric,
  MetricStrip,
  StatusBadge,
  MonitorButton,
  MonitorEmpty,
  MonitorNote,
  MonitorPanel,
  MonitorSearch,
  PageIntro,
  RiskBadge,
  RouterPicker,
} from "../../components/monitoring-ui";
import { RouterosWorkspace, runRouteros } from "../../components/routeros";
import type { Operation, RouterosCatalog, RouterosResult } from "../../components/routeros";
import { RouterosFields } from "../../components/routeros-fields";
import type { FormSchema, Values } from "../../components/routeros-fields";

import { ms, clock } from "../../lib/format";
import type { ToolEvent } from "../../types";
import { routerosActivity } from "./routeros-activity";

interface ActivityProps {
  events: ToolEvent[];
  onOpen: (e: ToolEvent) => void;
}

function RouterActivity({
  catalog,
  device,
  events,
  onOpen,
}: { catalog: RouterosCatalog; device: string } & ActivityProps) {
  const [errorsOnly, filter] = useState(false);
  const activity = useMemo(() => {
    const tools = new Set(catalog.operations.map((t) => t.name));
    if (catalog.tables.length) tools.add("read_routeros_table");
    if (catalog.settings.length) tools.add("read_routeros_settings");
    return routerosActivity(events, device, tools);
  }, [catalog, device, events]);
  const { reads, changes, errors, latest, failures } = activity;
  const rows = errorsOnly ? failures : latest;
  return (
    <MonitorPanel
      title="Recent activity"
      description={`${device} · Inventory and operations in the loaded feed`}
      extra={
        <MonitorButton
          size="sm"
          variant={errorsOnly ? "glass" : "ghost"}
          aria-pressed={errorsOnly}
          onClick={() => filter(!errorsOnly)}
        >
          {errorsOnly ? "Show all" : "Errors only"}
        </MonitorButton>
      }
    >
      <div className="flex min-w-0 flex-col gap-3">
        <MetricStrip label="Router calls" minCell={112}>
          <Metric label="Reads" value={reads} tone="brand" />
          <Metric label="Other calls" value={changes} hint="Includes active tests" />
          <Metric label="Errors" value={errors} tone={errors ? "bad" : "default"} />
        </MetricStrip>
        {!rows.length ? (
          <MonitorEmpty
            compact
            title={errorsOnly ? "No matching failures" : "No matching calls in the loaded feed"}
          />
        ) : (
          rows.map((e) => (
            <button
              type="button"
              key={e.id}
              onClick={() => onOpen(e)}
              className="flex min-w-0 cursor-pointer items-center gap-2 rounded-lg p-2 text-left text-xs hover:bg-accent"
            >
              <StatusBadge tone={e.isError ? "bad" : "good"}>
                {e.isError ? "Error" : "OK"}
              </StatusBadge>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="truncate font-mono">{e.tool}</span>
                <span className="text-muted-foreground">
                  {clock(e.ts)} · {ms(e.durationMs)}
                </span>
              </span>
              <RiskBadge risk={e.risk} short />
            </button>
          ))
        )}
      </div>
    </MonitorPanel>
  );
}

export function RouterosOperationsView({ events, onOpen }: ActivityProps) {
  return (
    <RouterosWorkspace>
      {(catalog, device, select) => (
        <Operations
          events={events}
          onOpen={onOpen}
          catalog={catalog}
          device={device}
          select={select}
        />
      )}
    </RouterosWorkspace>
  );
}

function Operations({
  events,
  onOpen,
  catalog,
  device,
  select,
}: {
  catalog: RouterosCatalog;
  device: string;
  select: (v: string) => void;
} & ActivityProps) {
  const { operations } = catalog;
  const [query, search] = useState("");
  const [risk, setRisk] = useState("");
  const [group, filter] = useState("");
  const [choice, choose] = useState(operations[0]?.name);
  const form = useRef<HTMLDivElement>(null);
  const modules = [...new Set(operations.map((t) => t.module))].sort();
  const results = operations.filter(
    (t) =>
      (!risk || (risk === "read" ? t.risk === "READ" : t.risk !== "READ")) &&
      (!group || t.module === group) &&
      [t.module, t.title, t.name].join(" ").toLowerCase().includes(query.trim().toLowerCase()),
  );
  const op = operations.find((t) => t.name === choice);
  const visibleChoice = results.some((t) => t.name === choice);
  const filtered = !!(query.trim() || risk || group);
  const resetFilters = () => {
    search("");
    setRisk("");
    filter("");
  };
  return (
    <div className="flex min-w-0 flex-col gap-[18px]">
      <PageIntro
        eyebrow="Router configuration"
        verdict="RouterOS Operations"
        lead="Inspect a router or review a change before applying it."
        actions={
          <RouterPicker
            value={device}
            onChange={select}
            routers={catalog.routers}
            defaultRouter={catalog.defaultRouter}
          />
        }
      />
      <div className="grid min-w-0 items-start gap-[18px] lg:grid-cols-[minmax(290px,2fr)_minmax(0,3fr)]">
        <MonitorPanel
          title="Operations"
          extra={
            <span role="status">
              {results.length} of {operations.length}
            </span>
          }
        >
          <div className="flex min-w-0 flex-col gap-3">
            <MonitorSearch
              label="Search operations"
              value={query}
              onChange={search}
              placeholder="Search title, tool or module…"
            />
            <Select
              label="Operation type"
              value={risk}
              onChange={setRisk}
              placeholder="All operations"
              options={[
                { value: "", label: "All operations" },
                { value: "read", label: "Inspections" },
                { value: "change", label: "Requires review" },
              ]}
            />
            <Select
              label="Module"
              value={group}
              onChange={filter}
              placeholder="All modules"
              options={[
                { label: "All modules", value: "" },
                ...modules.map((value) => ({ value, label: value })),
              ]}
            />
            {filtered && (
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>{results.length ? "Filtered operations" : "No matching operations"}</span>
                <MonitorButton size="sm" onClick={resetFilters}>
                  Clear filters
                </MonitorButton>
              </div>
            )}
            <PanelScrollArea className="max-h-[34vh] lg:max-h-[52vh]" orientation="vertical">
              <div className="flex flex-col gap-1" role="group" aria-label="Select an operation">
                {results.map((t, i) => (
                  <button
                    type="button"
                    className="flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-xl border border-transparent p-3 text-left hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:border-brand/50 aria-pressed:bg-brand/10"
                    key={t.name}
                    aria-pressed={t.name === choice}
                    onKeyDown={(event) => {
                      const index =
                        event.key === "ArrowDown"
                          ? Math.min(i + 1, results.length - 1)
                          : event.key === "ArrowUp"
                            ? Math.max(i - 1, 0)
                            : event.key === "Home"
                              ? 0
                              : event.key === "End"
                                ? results.length - 1
                                : undefined;
                      if (index === undefined) return;
                      event.preventDefault();
                      event.currentTarget.parentElement?.querySelectorAll("button")[index]?.focus();
                    }}
                    onClick={() => {
                      choose(t.name);
                      requestAnimationFrame(() => form.current?.focus());
                    }}
                  >
                    <span className="flex w-full items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span className="truncate">{t.module}</span>
                      <RiskBadge risk={t.risk} short />
                    </span>
                    <span className="text-sm font-medium [overflow-wrap:anywhere]">{t.title}</span>
                  </button>
                ))}
              </div>
            </PanelScrollArea>
          </div>
        </MonitorPanel>
        <div className="grid min-w-0 gap-[18px]">
          {op ? (
            <div
              ref={form}
              tabIndex={-1}
              role="region"
              aria-label={op.title}
              className="grid min-w-0 gap-3 rounded-xl focus-visible:outline-2 focus-visible:outline-ring"
            >
              {!visibleChoice && (
                <MonitorNote role="status">
                  The open operation is outside your current filters. Select a result to change it.
                </MonitorNote>
              )}
              <OperationForm key={JSON.stringify([device, op.name])} op={op} device={device} />
            </div>
          ) : (
            <MonitorEmpty title="No enabled operations">
              Check the module filters in Config.
            </MonitorEmpty>
          )}
          <RouterActivity
            key={device}
            catalog={catalog}
            device={device}
            events={events}
            onOpen={onOpen}
          />
        </div>
      </div>
    </div>
  );
}

export function OperationForm({
  op,
  device,
  fixed = {},
  onSubmitChange,
}: {
  op: Operation;
  device: string;
  fixed?: Values;
  onSubmitChange?: () => void;
}) {
  const [reset, clear] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const [schema, setSchema] = useState<FormSchema>();
  const [values, setValues] = useState<Values>(fixed);
  const [result, setResult] = useState<RouterosResult>();
  const [review, setReview] = useState<RouterosResult>();
  const write = op.risk !== "READ";
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    void api<FormSchema>(`/api/routeros/schema?tool=${encodeURIComponent(op.name)}`, ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) setSchema(data);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true);
      });
    return () => ctrl.abort();
  }, [op.name]);
  async function run() {
    setBusy(true);
    setResult(undefined);
    if (review && onSubmitChange) {
      setSubmitted(true);
      onSubmitChange();
    }
    const reply = await runRouteros(device, op.name, values, {
      review: write && !review,
      confirmation: review?.confirmation,
    });
    if (reply.confirmation) setReview(reply);
    else {
      if (review) {
        setReview(undefined);
        setValues(fixed);
        clear((n) => n + 1);
      }
      setResult(reply);
    }
    setBusy(false);
  }
  // Menus opened from a snapshot are edits. Standalone tools may still
  // request a menu-only field preview without providing a confirmation.
  const clearing = Array.isArray(values.unset) && values.unset.length > 0;
  const credential = Object.keys(schema?.credentialMenus ?? {}).some(
    (key) => values[key] !== undefined,
  );
  const editing =
    schema?.menuFields &&
    (fixed.menu !== undefined || values.properties !== undefined || clearing || credential);
  const required = [...(schema?.required ?? [])];
  if (editing) {
    if (!clearing && !credential) required.push("properties");
    if (op.name === "edit_routeros_item") required.push("id", "confirm_target");
    else required.push("confirm_menu");
  }
  const properties = values.properties as Values | undefined;
  const incomplete =
    editing &&
    (properties
      ? !Object.keys(properties).length ||
        Object.values(properties).some((v) => v === undefined) ||
        (Array.isArray(values.unset) && values.unset.some((key) => Object.hasOwn(properties, key)))
      : !clearing && !credential);
  const missing =
    incomplete ||
    required.some(
      (key) =>
        key !== "device" &&
        values[key] === undefined &&
        schema?.properties[key]?.default === undefined,
    );
  return (
    <div className="flex min-w-0 flex-col gap-[18px]">
      <MonitorPanel
        title={op.title}
        description={<span className="break-all font-mono">{op.name}</span>}
        extra={<RiskBadge risk={op.risk} />}
      >
        <div className="flex min-w-0 flex-col gap-4">
          <p className="text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
            {op.description}
          </p>
          {failed ? (
            <MonitorNote tone="bad">
              Operation unavailable. Check enabled modules and router support.
            </MonitorNote>
          ) : review ? (
            <>
              <MonitorNote tone="warn">
                Review <strong>{op.name}</strong> on <strong>{device}</strong>. This confirmation
                expires in two minutes.
              </MonitorNote>
              <DetailList
                items={Object.entries(review.summary ?? {}).map(([label, v]) => ({
                  label,
                  value: typeof v === "string" ? v : JSON.stringify(v),
                  mono: true,
                }))}
              />
              <div className="flex flex-wrap justify-end gap-2">
                <MonitorButton disabled={busy} onClick={() => setReview(undefined)}>
                  Back to edit
                </MonitorButton>
                <MonitorButton disabled={busy} variant="danger" onClick={() => void run()}>
                  {busy ? "Running…" : "Confirm and run"}
                </MonitorButton>
              </div>
            </>
          ) : submitted ? (
            <MonitorNote tone="warn">
              Refresh the snapshot before making another change.
            </MonitorNote>
          ) : !schema ? (
            <MonitorEmpty compact title="Loading parameters…" />
          ) : (
            <>
              <fieldset disabled={busy} className="min-w-0">
                <RouterosFields
                  key={reset}
                  schema={{
                    ...schema,
                    required,
                    properties: Object.fromEntries(
                      Object.entries(schema.properties).filter(
                        ([key]) => !Object.hasOwn(fixed, key),
                      ),
                    ),
                  }}
                  values={values}
                  onChange={(v) => {
                    setValues(v);
                    setResult(undefined);
                  }}
                />
              </fieldset>
              <div className="flex flex-wrap justify-end gap-2">
                <MonitorButton
                  disabled={busy}
                  variant="ghost"
                  icon={<RotateCcw size={14} />}
                  onClick={() => {
                    setValues(fixed);
                    clear((n) => n + 1);
                    setResult(undefined);
                  }}
                >
                  Reset
                </MonitorButton>
                <MonitorButton
                  variant="primary"
                  icon={<Play size={14} />}
                  disabled={busy || missing}
                  onClick={() => void run()}
                >
                  {busy ? "Working…" : write ? "Review operation" : "Run inspection"}
                </MonitorButton>
              </div>
            </>
          )}
        </div>
      </MonitorPanel>
      {result && (
        <MonitorPanel
          title={result.error ? "Operation failed" : "Result"}
          description={device}
          extra={result.text && <CopyButton text={result.text} />}
        >
          <div className="flex flex-col gap-3" role="status">
            {result.error ? (
              <MonitorNote tone="bad">{result.error}</MonitorNote>
            ) : (
              <PanelScrollArea className="max-h-96">
                <pre className="rounded-lg bg-muted p-3 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {result.text || "No output."}
                </pre>
              </PanelScrollArea>
            )}
            {result.callId && (
              <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                Call ID <code className="break-all">{result.callId}</code>
                <CopyButton text={result.callId} />
                {result.recorded === false && "History not saved"}
              </div>
            )}
          </div>
        </MonitorPanel>
      )}
    </div>
  );
}
