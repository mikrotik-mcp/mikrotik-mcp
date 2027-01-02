import { displayDatesInText } from "../../lib/display-date";
import { LoadingState } from "../../components/loading-state";
import { SessionFilter } from "../sessions/task-sessions";
import { Check, Copy, Download, Pause, Play, Radio, Search, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { ToolCallLookup } from "../../components/tool-call-lookup";
import { CallJournal } from "./feed-journal";
import { FeedInspector } from "./feed-inspector";
import { FeedReport } from "./feed-report";
import { FeedFilterSelects, FeedStatusLine, LiveHeading, PhoneSwitch } from "./live-feed";
import {
  formatMs,
  MonitorButton,
  MonitorEmpty,
  MonitorSearch,
  MonitorSwitch,
  MonitorSelect,
  PageIntro,
  RiskBadge,
  Segmented,
  StatusDot,
} from "../../components/monitoring-ui";
import { clock, num } from "../../lib/format";
import { Checkbox, RowMenu, RowMore, SelectionBar } from "../../kit";
import { useMemo } from "react";
import { summarizeCalls } from "./feed-analysis";
import { useDashboard } from "../../hooks/use-dashboard";
import { download } from "../../lib/download";
const RISK_LEVELS = ["READ", "WRITE", "WRITE_IDEMPOTENT", "DESTRUCTIVE", "DANGEROUS"];
export function FeedRoute() {
  const {
    liveMode,
    paused,
    journal,
    selectedIds,
    confirmingDelete,
    deleteSelected,
    setConfirmingDelete,
    setPaused,
    exportRows,
    feedLoading,
    feed,
    visible,
    feedWindow,
    setFeedWindow,
    feedClock,
    filter,
    setFilter,
    inspect,
    feedPanel,
    hasFilters,
    clearFeedFilters,
    showVeyr,
    setShowVeyr,
    setSelectedIds,
    setInspected,
    taskFilter,
    setTaskFilter,
    meta,
    shownRows,
    someShownSelected,
    allShownSelected,
    toggleSelectAll,
    openDetail,
    setView,
    selectRow,
    inspected,
    shiftHeldRef,
    lookupOpen,
    setLookupOpen,
    setSelected,
    stats,
  } = useDashboard();
  const feedSummary = useMemo(() => summarizeCalls(visible), [visible]);
  return (
    <section className="live-feed-page grid content-start gap-[18px]">
      <PageIntro
        eyebrow="Tool call monitor"
        heading={<LiveHeading offline={liveMode === "off"} paused={paused} />}
        status={<FeedStatusLine events={journal} offline={liveMode === "off"} />}
        controls={
          <>
            {selectedIds.size > 0 &&
              (confirmingDelete ? (
                <>
                  <MonitorButton
                    size="sm"
                    variant="danger"
                    icon={<Check />}
                    onClick={() => void deleteSelected()}
                  >
                    Delete {selectedIds.size} {selectedIds.size === 1 ? "call" : "calls"}
                  </MonitorButton>
                  <MonitorButton
                    size="sm"
                    variant="ghost"
                    onClick={() => setConfirmingDelete(false)}
                  >
                    Cancel
                  </MonitorButton>
                </>
              ) : (
                <MonitorButton
                  size="sm"
                  variant="danger"
                  icon={<Trash2 />}
                  onClick={() => setConfirmingDelete(true)}
                >
                  Delete {selectedIds.size} {selectedIds.size === 1 ? "call" : "calls"}
                </MonitorButton>
              ))}
            <MonitorButton
              size="sm"
              icon={paused ? <Play /> : <Pause />}
              onClick={() => setPaused((p) => !p)}
            >
              {paused ? "Resume" : "Pause"}
            </MonitorButton>
            <MonitorButton size="sm" icon={<Download />} onClick={() => exportRows("csv")}>
              Export CSV
            </MonitorButton>
            <MonitorButton size="sm" variant="ghost" onClick={() => exportRows("json")}>
              JSON
            </MonitorButton>
          </>
        }
      />

      {feedLoading && !feed.length ? (
        <LoadingState layout="feed" label="Loading tool call history" />
      ) : (
        <FeedReport
          summary={feedSummary}
          events={visible}
          range={feedWindow}
          setRange={setFeedWindow}
          now={feedClock}
          filter={filter}
          onFilter={(group, value) => setFilter((f) => ({ ...f, [group]: value }))}
          onInspect={inspect}
          save={(text) => download("call-report.txt", text, "text/plain")}
        />
      )}
      {feedLoading && !feed.length ? null : (
        <section
          ref={feedPanel}
          className="monitor-panel live-feed-panel reveal"
          aria-label="Tool calls"
        >
          <header className="feed-journal-head">
            <h2>Call history</h2>
            <div className="fr-matches">
              {hasFilters && (
                <MonitorButton size="sm" variant="ghost" onClick={clearFeedFilters}>
                  Reset filters
                </MonitorButton>
              )}
              <span>
                {num(visible.length)} matching {visible.length === 1 ? "call" : "calls"}
              </span>
            </div>
          </header>
          <div className="live-feed-filters flex flex-wrap items-center gap-2 px-[18px] py-[14px]">
            <label
              className="flex items-center gap-2 text-sm"
              title="Only changes this feed. Veyr monitoring continues."
            >
              <MonitorSwitch
                label="Show Veyr"
                checked={showVeyr}
                onChange={(on) => {
                  setShowVeyr(on);
                  setSelectedIds(new Set());
                  setConfirmingDelete(false);
                  setInspected(null);
                  try {
                    localStorage.setItem("mt-feed-show-veyr", on ? "1" : "0");
                  } catch {
                    /* Session only */
                  }
                }}
              />
              Show Veyr
            </label>
            <MonitorSearch
              className="flex-[1_1_300px]"
              label="Filter tool calls"
              placeholder="Search tool, input, error or call ID"
              value={filter.q}
              onChange={(q) => setFilter((f) => ({ ...f, q }))}
            />
            <SessionFilter
              value={taskFilter}
              onChange={(v) => {
                setTaskFilter(v);
                setInspected(null);
                setSelectedIds(new Set());
                setConfirmingDelete(false);
              }}
            />
            <FeedFilterSelects
              segmented={
                <Segmented
                  label="Result"
                  value={filter.status}
                  onChange={(status) => setFilter((f) => ({ ...f, status }))}
                  options={[
                    { value: "", label: "All" },
                    { value: "ok", label: "OK" },
                    { value: "error", label: "Failed" },
                  ]}
                />
              }
            >
              <MonitorSelect
                label="Tool"
                value={filter.tool}
                onChange={(tool) => setFilter((f) => ({ ...f, tool }))}
                options={[
                  { value: "", label: "All tools" },
                  // Memory errors can refer to tools outside the current feed window.
                  ...(filter.tool && !meta?.tools.includes(filter.tool)
                    ? [{ value: filter.tool, label: filter.tool }]
                    : []),
                  ...(meta?.tools ?? []).map((t) => ({ value: t, label: t })),
                ]}
              />
              <MonitorSelect
                label="Risk"
                value={filter.risk}
                onChange={(risk) => setFilter((f) => ({ ...f, risk }))}
                options={[
                  { value: "", label: "Any risk" },
                  ...RISK_LEVELS.map((r) => ({ value: r, label: r })),
                ]}
              />
              <MonitorSelect
                label="Device"
                value={filter.device}
                onChange={(device) => setFilter((f) => ({ ...f, device }))}
                options={[
                  { value: "", label: "All devices" },
                  ...(filter.device && !meta?.devices.includes(filter.device)
                    ? [{ value: filter.device, label: filter.device }]
                    : []),
                  ...(meta?.devices ?? []).map((d) => ({ value: d, label: d })),
                ]}
              />
            </FeedFilterSelects>
          </div>

          <div className="live-feed-body flex flex-wrap border-t">
            <div className="min-w-0 flex-[999_1_560px]">
              {visible.length === 0 ? (
                hasFilters ? (
                  <MonitorEmpty
                    icon={<Search />}
                    title="No calls match these filters"
                    action={
                      <MonitorButton size="sm" variant="ghost" onClick={clearFeedFilters}>
                        Clear filters
                      </MonitorButton>
                    }
                  >
                    {num(journal.length)} {journal.length === 1 ? "call is" : "calls are"} in
                    memory. Widen the search or reset a filter.
                  </MonitorEmpty>
                ) : (
                  <MonitorEmpty
                    icon={<Radio />}
                    title={
                      feed.length && !journal.length
                        ? "Veyr calls are hidden"
                        : liveMode === "off"
                          ? "Live stream offline"
                          : "Waiting for the first call"
                    }
                  >
                    {feed.length && !journal.length
                      ? "Turn on Show Veyr to include these calls."
                      : liveMode === "off"
                        ? "It reconnects on its own."
                        : "Calls from any MCP client show up here the moment they finish."}
                  </MonitorEmpty>
                )
              ) : (
                <CallJournal
                  rows={shownRows}
                  devices={meta?.devices ?? []}
                  selectAll={
                    <Checkbox
                      aria-label="Select all shown calls"
                      checked={someShownSelected ? "indeterminate" : allShownSelected}
                      onCheckedChange={toggleSelectAll}
                    />
                  }
                >
                  {(e, style, dimmed) => (
                    <RowMenu
                      key={e.id}
                      title={e.tool}
                      sub={`${clock(e.ts)} · ${e.device ?? "no router"} · ${formatMs(e.durationMs)}`}
                      onOpen={() => void inspect(e)}
                      opens={[
                        {
                          label: "Open full record",
                          onSelect: () => void openDetail(e),
                        },
                      ]}
                      cells={{
                        tool: {
                          value: e.tool,
                          kind: "tool",
                          filter: () => setFilter((f) => ({ ...f, tool: e.tool })),
                          clearFilter: filter.tool
                            ? () => setFilter((f) => ({ ...f, tool: "" }))
                            : undefined,
                          search: () => setFilter((f) => ({ ...f, q: e.tool })),
                        },
                        risk: {
                          value: e.risk,
                          kind: "risk",
                          filter: () => setFilter((f) => ({ ...f, risk: e.risk })),
                          clearFilter: filter.risk
                            ? () => setFilter((f) => ({ ...f, risk: "" }))
                            : undefined,
                        },
                        device: e.device
                          ? {
                              value: e.device,
                              kind: "router",
                              filter: () => setFilter((f) => ({ ...f, device: e.device! })),
                              clearFilter: filter.device
                                ? () => setFilter((f) => ({ ...f, device: "" }))
                                : undefined,
                              open: {
                                label: "Open router",
                                run: () => setView("devices"),
                              },
                            }
                          : { value: "" },
                        time: { value: clock(e.ts), kind: "time" },
                        duration: {
                          value: formatMs(e.durationMs),
                          kind: "duration",
                        },
                        result: {
                          value: displayDatesInText(
                            e.isError ? (e.error ?? "Failed") : e.reason || e.output || "OK",
                          ),
                          filter: () =>
                            setFilter((f) => ({
                              ...f,
                              status: e.isError ? "error" : "ok",
                            })),
                        },
                      }}
                      copies={[
                        { label: "Call ID", value: e.id },
                        { label: "Input", value: e.input, hint: "" },
                      ]}
                      row={e}
                      select={{
                        selected: selectedIds.has(e.id),
                        toggle: () => selectRow(e.id),
                        similar: e.device
                          ? {
                              label: `Select all from ${e.device}`,
                              run: () =>
                                setSelectedIds(
                                  (prev) =>
                                    new Set([
                                      ...prev,
                                      ...shownRows
                                        .filter((x) => x.device === e.device)
                                        .map((x) => x.id),
                                    ]),
                                ),
                            }
                          : undefined,
                      }}
                      selection={{
                        count: selectedIds.size,
                        summary: "Export, copy or clear them",
                        actions: [
                          {
                            label: `Export ${selectedIds.size} as CSV`,
                            icon: <Download aria-hidden="true" />,
                            onSelect: () => exportRows("csv"),
                          },
                          {
                            label: `Copy ${selectedIds.size} call IDs`,
                            icon: <Copy aria-hidden="true" />,
                            onSelect: () =>
                              void navigator.clipboard?.writeText([...selectedIds].join("\n")),
                          },
                        ],
                        clear: () => setSelectedIds(new Set()),
                      }}
                    >
                      <div
                        role="button"
                        tabIndex={0}
                        aria-label={`${e.tool}, ${e.device ?? "no device"}, ${e.risk}, ${formatMs(e.durationMs)}, ${e.isError ? "failed" : "ok"}, ${clock(e.ts)}`}
                        className="monitor-row cj-row"
                        style={style}
                        data-dim={dimmed}
                        data-call-id={e.id}
                        data-outcome={e.isError ? "failed" : "ok"}
                        data-failed={(e.isError && inspected?.id !== e.id) || undefined}
                        data-selected={inspected?.id === e.id || undefined}
                        onClick={() => void inspect(e)}
                        onKeyDown={(ev) => {
                          if (
                            ev.target === ev.currentTarget &&
                            (ev.key === "Enter" || ev.key === " ")
                          ) {
                            ev.preventDefault();
                            void inspect(e);
                          }
                        }}
                      >
                        <span className="jt-marker" aria-hidden="true" />
                        <span
                          className="monitor-check"
                          onPointerDown={(ev) => {
                            shiftHeldRef.current = ev.shiftKey;
                          }}
                          onClick={(ev) => ev.stopPropagation()}
                        >
                          <Checkbox
                            aria-label="Select call (Shift-click selects a range)"
                            checked={selectedIds.has(e.id)}
                            onCheckedChange={() => selectRow(e.id)}
                          />
                        </span>
                        <span
                          data-col="time"
                          className="text-muted-foreground font-mono text-[12px]"
                        >
                          {clock(e.ts)}
                        </span>
                        <span
                          data-col="tool"
                          className="p truncate font-mono text-[12px]"
                          title={`${e.tool} · call ID ${e.id}`}
                        >
                          {e.tool}
                        </span>
                        <span data-col="risk">
                          <RiskBadge risk={e.risk} short />
                        </span>
                        <span
                          data-col="device"
                          className="jt-badge"
                          title={e.device ?? "No device"}
                        >
                          {e.device ?? "—"}
                        </span>
                        <span
                          data-col="duration"
                          className="fr-duration text-fg-secondary text-right tabular-nums"
                          title="Scaled to the matching calls’ P95 duration"
                        >
                          {e.durationMs > 0 && (
                            <i
                              aria-hidden="true"
                              style={{
                                width: `${Math.min(100, (100 * e.durationMs) / (feedSummary.p95 || 1))}%`,
                              }}
                            />
                          )}
                          {formatMs(e.durationMs)}
                        </span>
                        <span data-col="result" className="flex min-w-0 items-center gap-2">
                          <StatusDot tone={e.isError ? "bad" : "good"} />
                          <span
                            className={cn(
                              "truncate",
                              e.isError ? "text-destructive" : "text-fg-secondary",
                            )}
                          >
                            {displayDatesInText(
                              e.isError ? (e.error ?? "Failed") : e.reason || e.output || "OK",
                            )}
                          </span>
                        </span>
                        <RowMore />
                      </div>
                    </RowMenu>
                  )}
                </CallJournal>
              )}
              <div className="monitor-foot">
                <PhoneSwitch
                  phone={
                    <span className="flex-1 tabular-nums">
                      {num(shownRows.length)} of {num(journal.length)}
                    </span>
                  }
                >
                  <span className="tabular-nums">
                    Showing {num(shownRows.length)} of {num(journal.length)} in memory
                  </span>
                  <span className="flex-1" />
                  <span>Need an older call?</span>
                </PhoneSwitch>
                <button
                  type="button"
                  className="text-brand font-medium hover:underline"
                  aria-expanded={lookupOpen}
                  onClick={() => setLookupOpen((o) => !o)}
                >
                  Find by call ID
                </button>
              </div>
              {lookupOpen && (
                <div className="border-t px-5 py-4">
                  <ToolCallLookup onFound={setSelected} />
                </div>
              )}
            </div>
            {inspected && (showVeyr || journal.some((row) => row.id === inspected.id)) && (
              <FeedInspector
                event={inspected}
                onClose={() => setInspected(null)}
                onOpenFull={() => setSelected(inspected)}
                nav={(() => {
                  const at = shownRows.findIndex((x) => x.id === inspected.id);
                  if (at < 0) return undefined;
                  return {
                    index: at,
                    total: shownRows.length,
                    onPrev: at > 0 ? () => void inspect(shownRows[at - 1]!) : undefined,
                    onNext:
                      at < shownRows.length - 1
                        ? () => void inspect(shownRows[at + 1]!)
                        : undefined,
                  };
                })()}
                p95={stats?.byTool.find((t) => t.tool === inspected.tool)?.p95Ms ?? null}
                sameTool={journal.filter((x) => x.tool === inspected.tool && x.id !== inspected.id)}
                onPick={(x) => void inspect(x)}
              />
            )}
            <SelectionBar
              count={selectedIds.size}
              noun={selectedIds.size === 1 ? "call" : "calls"}
              actions={[
                {
                  label: "Export CSV",
                  icon: <Download aria-hidden="true" />,
                  onSelect: () => exportRows("csv"),
                },
                {
                  label: "Copy IDs",
                  icon: <Copy aria-hidden="true" />,
                  onSelect: () => void navigator.clipboard?.writeText([...selectedIds].join("\n")),
                },
              ]}
              onClear={() => setSelectedIds(new Set())}
            />
          </div>
        </section>
      )}
    </section>
  );
}
