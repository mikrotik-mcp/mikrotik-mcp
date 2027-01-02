import { useContext, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DashboardContext } from "../../hooks/use-dashboard";
import type { KeyboardEvent, ReactNode } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  Cable,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleSlash,
  Clock3,
  Fingerprint,
  Grid2X2,
  KeyRound,
  ListFilter,
  LockKeyhole,
  MessageCircle,
  Network,
  Power,
  RefreshCw,
  RotateCcw,
  Send,
  Unplug,
  UserRound,
  Users,
} from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { PortalProtocol, PortalUserRule } from "../../../../src/observability/portal-access";
import { DetailList, RowDrawer, RowMenu, RowMore, Switch } from "../../kit";
import {
  MonitorButton,
  MonitorEmpty,
  MonitorNote,
  MonitorSearch,
} from "../../components/monitoring-ui";
import { DirectoryStatus } from "../clients/directory-status";
import {
  matrixProtocolLabels,
  matrixProtocols,
  matrixRows,
  readMatrixColumns,
} from "./portal-matrix-model";
import type { MatrixColumns } from "./portal-matrix-model";
import { useProxyRead } from "../proxies/proxy-board";
import { PortalColumnAction } from "./portal-column-action";
import type { ColumnChange } from "./portal-column-action";
import "./portal-access-matrix.css";

export {
  canEditMatrixCell,
  matrixPolicySchema,
  matrixProtocolLabels,
  matrixProtocolResourceNouns,
} from "./portal-matrix-model";
export type { MatrixPolicyLimits, MatrixPolicyView } from "./portal-matrix-model";

export function usePortalMatrixPolicies(device: string, revision: number) {
  const caps = useContext(DashboardContext)?.capabilities[device];
  // Missing probe data is inconclusive. An explicit refresh can retry after a package change.
  const missing =
    revision === 0 &&
    caps?.packages.includes("routeros") &&
    !caps.packages.includes("user-manager");
  const {
    data,
    error: requestError,
    readRevision,
  } = useProxyRead<unknown>(
    missing ? null : `/api/portal-admin/matrix?device=${encodeURIComponent(device)}`,
    revision,
    30_000,
  );
  const error = missing ? "The last probe found no active User Manager package." : requestError;
  const columns = useMemo(() => readMatrixColumns(data, error), [data, error]);
  return { columns, readRevision };
}

export const matrixProtocolIcons = {
  openvpn: KeyRound,
  wireguard: Cable,
  socks5: Network,
  mtproxy: Send,
  whatsapp: MessageCircle,
};
const cellIcons = {
  allowed: Check,
  blocked: CircleSlash,
  off: Power,
  native: Unplug,
  disabled: LockKeyhole,
  replaced: Fingerprint,
  unknown: CircleSlash,
  stale: Clock3,
};
const filterLabels = {
  all: "All accounts",
  overrides: "Overrides",
  pending: "Pending sync",
} as const;
type Filter = keyof typeof filterLabels;
const pageSize = 40;
type MatrixRow = ReturnType<typeof matrixRows>[number];
const hasOverride = (row: MatrixRow) => matrixProtocols.some((p) => row.cells[p].explicit);
const hasPending = (row: MatrixRow) => matrixProtocols.some((p) => row.cells[p].pending);
export type MatrixEditState = {
  protocol: PortalProtocol;
  username: string;
  phase: "saving" | "refreshing" | "error" | "saved";
  message?: string;
};
type Props = {
  bulkFeedback?: ReactNode;
  onColumnChange: (change: ColumnChange) => void;
  onRuleChange: (protocol: PortalProtocol, username: string, rule: PortalUserRule) => void;
  editState: MatrixEditState | null;
  writesBusy: boolean;
  columns: MatrixColumns;
  protocol: PortalProtocol;
  account: string | null;
  onSelect: (protocol: PortalProtocol, account: string | null) => void;
  onRefresh: () => void;
};

/** The first column stays pinned while the active policy scrolls into the visible part of the grid. */
function revealColumn(viewport: HTMLDivElement, protocol: PortalProtocol) {
  const header = viewport.querySelector(`th[data-protocol="${protocol}"]`)?.getBoundingClientRect();
  const axis = viewport.querySelector(".pam-axis")?.getBoundingClientRect();
  if (!header || !axis || !viewport.clientWidth) return;
  const rightEdge = viewport.getBoundingClientRect().right;
  if (header.left < axis.right) viewport.scrollLeft += header.left - axis.right;
  else if (header.right > rightEdge) viewport.scrollLeft += header.right - rightEdge;
}

function moveCell(
  event: KeyboardEvent<HTMLButtonElement>,
  row: number,
  col: number,
  count: number,
) {
  if (event.altKey || event.metaKey || event.shiftKey) return;
  let nextRow = row;
  let nextCol = col;
  switch (event.key) {
    case "ArrowUp":
      nextRow--;
      break;
    case "ArrowDown":
      nextRow++;
      break;
    case "ArrowLeft":
      nextCol--;
      break;
    case "ArrowRight":
      nextCol++;
      break;
    case "Home":
      nextCol = 0;
      if (event.ctrlKey) nextRow = 0;
      break;
    case "End":
      nextCol = matrixProtocols.length - 1;
      if (event.ctrlKey) nextRow = count - 1;
      break;
    default:
      return;
  }
  event.preventDefault();
  nextRow = Math.max(0, Math.min(count - 1, nextRow));
  nextCol = Math.max(0, Math.min(matrixProtocols.length - 1, nextCol));
  const target = event.currentTarget
    .closest("table")
    ?.querySelector<HTMLButtonElement>(
      `[data-matrix-row="${nextRow}"] [data-matrix-cell="${nextCol}"]`,
    );
  target?.focus();
  const viewport = target?.closest<HTMLDivElement>('[data-slot="scroll-area-viewport"]');
  if (viewport) revealColumn(viewport, matrixProtocols[nextCol]!);
}

export function PortalAccessMatrix({
  columns,
  protocol,
  account,
  onSelect,
  onRefresh,
  onRuleChange,
  onColumnChange,
  bulkFeedback,
  editState,
  writesBusy,
}: Props) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [paging, setPaging] = useState({ page: 0, anchor: account });
  const [inspected, inspect] = useState<string | null>(null);
  const [cursor, setCursor] = useState<{ username: string; protocol: PortalProtocol } | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const helpId = useId();
  const allRows = useMemo(() => matrixRows(columns), [columns]);
  const filterCounts = useMemo(
    () => ({
      all: allRows.length,
      overrides: allRows.filter(hasOverride).length,
      pending: allRows.filter(hasPending).length,
    }),
    [allRows],
  );
  const normalized = query.trim().toLocaleLowerCase();
  const matches = useMemo(
    () =>
      allRows.filter(
        (row) =>
          row.account.username.toLocaleLowerCase().includes(normalized) &&
          (filter === "all" || (filter === "overrides" ? hasOverride(row) : hasPending(row))),
      ),
    [allRows, normalized, filter],
  );
  const totalPages = Math.ceil(matches.length / pageSize);
  const scopeIndex =
    account && account !== paging.anchor
      ? matches.findIndex((row) => row.account.username === account)
      : -1;
  const page = Math.max(
    0,
    Math.min(totalPages - 1, scopeIndex >= 0 ? Math.floor(scopeIndex / pageSize) : paging.page),
  );
  const rows = matches.slice(page * pageSize, (page + 1) * pageSize);
  function showPage(next: number) {
    setPaging({ page: next, anchor: account });
    if (viewportRef.current) viewportRef.current.scrollTop = 0;
  }
  const inspectRow =
    inspected === null ? undefined : allRows.find((row) => row.account.username === inspected);
  const currentCursor =
    cursor && rows.some((r) => r.account.username === cursor.username)
      ? cursor
      : {
          username:
            rows.find((r) => r.account.username === account)?.account.username ??
            rows[0]?.account.username,
          protocol,
        };
  const inPolicy = matrixProtocols.filter(
    (p) => columns[p].view?.adopted && !columns[p].error,
  ).length;
  const unread = matrixProtocols.filter((p) => columns[p].error);
  const ready = matrixProtocols.some((p) => columns[p].view || columns[p].error);
  const verified = matrixProtocols.filter((p) => columns[p].view && !columns[p].error).length;
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const reveal = () => revealColumn(viewport, protocol);
    reveal();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(reveal);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [protocol, ready]);
  return (
    <section className="pam" aria-labelledby={titleId}>
      <header className="pam-head">
        <div className="pam-heading">
          <div className="pam-mark" aria-hidden="true">
            <Grid2X2 size={23} />
          </div>
          <div>
            <h2 id={titleId}>Access matrix</h2>
            <p id={helpId}>
              Use a switch to change access. Select a status for details or a protocol for router
              policy.
            </p>
          </div>
        </div>
        <div className="pam-summary">
          <div
            className="pam-signal"
            role="img"
            aria-label={`${inPolicy} of ${verified} readable protocols centrally managed`}
          >
            {matrixProtocols.map((p) => (
              <i key={p} data-active={columns[p].view?.adopted && !columns[p].error} />
            ))}
          </div>
          <span>
            <b>{verified ? `${inPolicy}/${verified}` : "—"}</b>{" "}
            {verified && verified < 5 ? "readable policies managed" : "centrally managed"}
          </span>
        </div>
      </header>
      <div className="pam-tools">
        <div className="pam-filters" role="group" aria-label="Filter matrix rows">
          {(Object.keys(filterLabels) as Filter[]).map((id) => (
            <button
              type="button"
              key={id}
              aria-pressed={filter === id}
              onClick={() => {
                setFilter(id);
                showPage(0);
              }}
            >
              {filterLabels[id]}
              <span>{filterCounts[id]}</span>
            </button>
          ))}
        </div>
        <div className="pam-search">
          <MonitorSearch
            value={query}
            onChange={(value) => {
              setQuery(value);
              showPage(0);
            }}
            label="Find a matrix account"
            placeholder="Find account…"
          />
          <MonitorButton
            size="sm"
            onClick={onRefresh}
            aria-label="Refresh access matrix"
            title="Refresh access matrix"
          >
            <RefreshCw size={14} />
          </MonitorButton>
        </div>
      </div>
      {ready && unread.length < matrixProtocols.length && (
        <DirectoryStatus
          matches={matches.length}
          total={allRows.length}
          noun="accounts"
          onReset={
            query || filter !== "all"
              ? () => {
                  setQuery("");
                  setFilter("all");
                  showPage(0);
                }
              : undefined
          }
        />
      )}
      {unread.length > 0 && (
        <MonitorNote tone="warn" role="status">
          Policy unavailable for {unread.map((p) => matrixProtocolLabels[p]).join(", ")}.
        </MonitorNote>
      )}
      {bulkFeedback}
      <ScrollArea
        className="pam-scroll"
        orientation="both"
        type="auto"
        viewportProps={{
          ref: viewportRef,
          role: "region",
          "aria-label": "Account and protocol permissions",
          tabIndex: 0,
        }}
      >
        <table className="pam-grid" aria-labelledby={titleId} aria-describedby={helpId}>
          <thead>
            <tr>
              <th scope="col" className="pam-axis">
                <div>
                  <Users size={15} />
                  <span>RADIUS account</span>
                </div>
              </th>
              {matrixProtocols.map((p) => {
                const Icon = matrixProtocolIcons[p];
                const { view, error } = columns[p];
                const sub = error
                  ? "Unavailable"
                  : !view
                    ? "Loading"
                    : !view.adopted
                      ? "Native policy"
                      : !view.enabled
                        ? "Portal off"
                        : view.defaultAllow
                          ? "Default allow"
                          : "Default block";
                const limitBadge = view?.limits
                  ? view.limits.capacity.limit !== null
                    ? `Pool ${view.limits.capacity.used}/${view.limits.capacity.limit} · ${view.limits.globalLimit}/acct`
                    : `${view.limits.globalLimit}/acct · Pool ∞`
                  : null;
                return (
                  <th
                    scope="col"
                    key={p}
                    className="pam-col-head"
                    data-protocol={p}
                    data-current={p === protocol}
                  >
                    <button
                      type="button"
                      className="pam-protocol-select"
                      aria-label={`${matrixProtocolLabels[p]} router policy, ${sub}${limitBadge ? `, ${limitBadge}` : ""}`}
                      aria-pressed={protocol === p && account === null}
                      onClick={() => onSelect(p, null)}
                    >
                      <span className="pam-proto-icon">
                        <Icon size={16} />
                      </span>
                      <strong>{matrixProtocolLabels[p]}</strong>
                      <small>{sub}</small>
                      {limitBadge && <span className="pam-limit-pill">{limitBadge}</span>}
                      <ArrowDownRight className="pam-header-arrow" size={12} />
                    </button>
                    <div
                      className="pam-column-actions"
                      role="group"
                      aria-label={`${matrixProtocolLabels[p]} bulk access`}
                    >
                      {(["allow", "block"] as const).map((rule) => (
                        <PortalColumnAction
                          key={rule}
                          protocol={p}
                          column={columns[p]}
                          rule={rule}
                          busy={writesBusy}
                          onApply={onColumnChange}
                        />
                      ))}
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ account: user, cells }, index) => (
              <RowMenu
                key={user.username}
                title={user.username}
                sub="RADIUS account"
                onOpen={() => inspect(user.username)}
                copies={[{ label: "Username", value: user.username }]}
              >
                <tr data-matrix-row={index} data-current={user.username === account}>
                  <th className="pam-user" scope="row" data-col="username">
                    <div>
                      <button
                        type="button"
                        className="pam-name"
                        aria-label={`Inspect ${user.username} across all protocols`}
                        onClick={() => inspect(user.username)}
                      >
                        <span
                          className="pam-avatar"
                          data-disabled={user.globalDisabled}
                          aria-hidden="true"
                        >
                          {Array.from(user.username).slice(0, 2).join("").toUpperCase()}
                        </span>
                        <strong dir="auto">{user.username}</strong>
                      </button>
                      <RowMore />
                    </div>
                  </th>
                  {matrixProtocols.map((p, col) => {
                    const cell = cells[p];
                    const Icon = cellIcons[cell.state];
                    const selected = p === protocol && user.username === account;
                    const description = `${user.username}, ${matrixProtocolLabels[p]}: ${cell.label} · ${cell.source}${cell.pending ? " · Gateway update pending" : ""}`;
                    const current =
                      currentCursor.username === user.username && currentCursor.protocol === p;
                    const feedback =
                      editState?.username === user.username && editState.protocol === p
                        ? editState
                        : null;
                    const saving = feedback?.phase === "saving" || feedback?.phase === "refreshing";
                    const focus = () => setCursor({ username: user.username, protocol: p });
                    const navigate = (event: KeyboardEvent<HTMLButtonElement>) =>
                      moveCell(event, index, col, rows.length);
                    const resetLabel = `Use ${matrixProtocolLabels[p]} default for ${user.username}`;
                    return (
                      <td key={p} data-col={p} data-current={p === protocol}>
                        <div className="pam-cell-line" data-editable={cell.editable}>
                          <button
                            type="button"
                            className="pam-cell"
                            data-state={cell.state}
                            data-explicit={cell.explicit}
                            data-matrix-cell={col}
                            aria-label={description}
                            title={`View details for ${description}`}
                            aria-pressed={selected}
                            tabIndex={current ? 0 : -1}
                            onFocus={focus}
                            onKeyDown={navigate}
                            onClick={() => onSelect(p, user.username)}
                          >
                            {!cell.editable && (
                              <span className="pam-cell-icon">
                                <Icon size={12} />
                              </span>
                            )}
                            <span className="pam-cell-text">
                              <strong>{cell.label}</strong>
                              <small>{cell.source}</small>
                            </span>
                            {cell.pending && (
                              <Clock3 size={11} className="pam-pending" aria-hidden="true" />
                            )}
                          </button>
                          {cell.editable && (
                            <div className="pam-cell-actions">
                              <Switch
                                checked={cell.state === "allowed"}
                                aria-label={`${matrixProtocolLabels[p]} access for ${user.username}`}
                                busy={saving}
                                disabled={writesBusy}
                                tabIndex={current ? 0 : -1}
                                onFocus={focus}
                                onKeyDown={navigate}
                                onCheckedChange={(checked) =>
                                  onRuleChange(p, user.username, checked ? "allow" : "block")
                                }
                              />
                              {cell.explicit && (
                                <button
                                  type="button"
                                  className="pam-inherit"
                                  aria-label={resetLabel}
                                  title={resetLabel}
                                  disabled={writesBusy}
                                  tabIndex={current ? 0 : -1}
                                  onFocus={focus}
                                  onKeyDown={navigate}
                                  onClick={(event) => {
                                    event.currentTarget
                                      .closest("td")
                                      ?.querySelector<HTMLButtonElement>(".pam-cell")
                                      ?.focus({ preventScroll: true });
                                    onRuleChange(p, user.username, "inherit");
                                  }}
                                >
                                  <RotateCcw size={13} aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                        {feedback && (
                          <small
                            className="pam-edit-feedback"
                            data-phase={feedback.phase}
                            role={feedback.phase === "error" ? "alert" : "status"}
                          >
                            {feedback.message ??
                              {
                                saving: "Saving…",
                                refreshing: "Checking policy…",
                                error: "Update failed.",
                                saved: "Saved.",
                              }[feedback.phase]}
                          </small>
                        )}
                      </td>
                    );
                  })}
                </tr>
              </RowMenu>
            ))}
          </tbody>
        </table>
      </ScrollArea>
      {!rows.length && (
        <div className="pam-empty">
          <MonitorEmpty
            compact
            title={
              !ready
                ? "Reading access matrix…"
                : !allRows.length && unread.length === 5
                  ? "Account policies unavailable"
                  : allRows.length
                    ? "No accounts match your filters"
                    : "No RADIUS accounts"
            }
            icon={<ListFilter size={18} />}
          />
        </div>
      )}
      <footer className="pam-foot">
        <span>
          <UserRound size={12} />{" "}
          {totalPages > 1
            ? `${page * pageSize + 1}–${page * pageSize + rows.length} of ${matches.length} ${matches.length === allRows.length ? "accounts" : "matches"}`
            : `${rows.length} of ${allRows.length} accounts`}
        </span>
        {totalPages > 1 ? (
          <nav className="pam-pages" aria-label="Matrix account pages">
            <MonitorButton
              size="sm"
              aria-label="Previous accounts"
              disabled={page === 0}
              onClick={() => showPage(page - 1)}
            >
              <ChevronLeft size={14} />
            </MonitorButton>
            <span aria-live="polite">
              Page {page + 1} of {totalPages}
            </span>
            <MonitorButton
              size="sm"
              aria-label="Next accounts"
              disabled={page + 1 >= totalPages}
              onClick={() => showPage(page + 1)}
            >
              <ChevronRight size={14} />
            </MonitorButton>
          </nav>
        ) : (
          <span>
            <ArrowUpRight size={12} /> Select a username for all five rules
          </span>
        )}
      </footer>
      {inspectRow && (
        <RowDrawer
          open
          onClose={() => inspect(null)}
          label={`Protocol access for ${inspectRow.account.username}`}
          title={inspectRow.account.username}
          meta="RADIUS account · Protocol access"
          status={{
            tone: inspectRow.account.globalDisabled ? "warn" : "ok",
            label: inspectRow.account.identityChanged
              ? "Replaced identity"
              : inspectRow.account.globalDisabled
                ? "Account disabled"
                : "Account enabled",
          }}
        >
          <DetailList
            items={matrixProtocols.map((p) => ({
              label: matrixProtocolLabels[p],
              value: (
                <button
                  className="pam-drawer-link"
                  type="button"
                  onClick={() => {
                    onSelect(p, inspectRow.account.username);
                    inspect(null);
                  }}
                >
                  {inspectRow.cells[p].label} · {inspectRow.cells[p].source}
                  {inspectRow.cells[p].pending ? " · Pending sync" : ""}
                  <ArrowUpRight size={13} />
                </button>
              ),
            }))}
          />
        </RowDrawer>
      )}
    </section>
  );
}
