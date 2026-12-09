import { useId, useMemo, useState } from "react";
import "./portal-report.css";
import { z } from "zod";
import { NumberInput, RowDrawer, RowMenu, RowMore, DetailList } from "./kit";
import type { ReactNode } from "react";
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  Cable,
  ChartNoAxesCombined,
  ChevronRight,
  Clock3,
  Eye,
  Gauge,
  History,
  KeyRound,
  ListChecks,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldMinus,
  SlidersHorizontal,
  Unplug,
} from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { PortalProtocol } from "../../src/observability/portal-access";
import type { PortalAccountHistory } from "../../src/observability/portal-account-history";

import { connectionDuration } from "../../src/core/openvpn-sessions-model";
import { postJson } from "./api";
import { CountryFlag } from "./country-flag";
import { bytes } from "./format";
import {
  MonitorButton,
  MonitorEmpty,
  MonitorNote,
  Segmented,
  MonitorSelect,
  StatusBadge,
} from "./monitoring-ui";
import { matrixProtocolResourceNouns as resourceNouns } from "./portal-matrix-model";
import { useProxyRead } from "./proxy-board";
import { ProxyHistoryBars } from "./proxy-usage";

const count = z.number().int().nonnegative();
const timestamp = count.max(8_640_000_000_000_000);
const protocolName = z.enum(["socks5", "mtproxy", "whatsapp", "openvpn", "wireguard"]);
const operationSchema = z.object({
  globalLimit: count,
  maxLimit: count,
  inventoryComplete: z.boolean(),
  pageSize: count.positive(),
  capacity: z.object({ limit: count.nullable(), used: count }),
  counts: z.object({ resources: count, inUse: count, activity: count }),
  overrides: z.array(z.object({ username: z.string(), limit: count })),
  items: z.array(
    z.object({
      id: z.string(),
      username: z.string(),
      protocol: protocolName,
      label: z.string(),
      state: z.enum(["provisioning", "active", "revoking", "revoked", "expired"]),
      createdAt: timestamp,
      expiresAt: timestamp.nullable(),
    }),
  ),
  activity: z.array(
    z.object({
      id: z.string(),
      username: z.string(),
      protocol: protocolName.nullable(),
      action: z.string(),
      actor: z.enum(["user", "admin", "system"]),
      at: timestamp,
      resourceId: z.string().nullable(),
    }),
  ),
});
const historySchema = z.object({
  asOf: timestamp,
  measured: z.boolean(),
  status: z.string(),
  intervalOnly: z.boolean(),
  canDisconnect: z.boolean(),
  total: count,
  pageSize: count.positive(),
  rows: z.array(
    z.object({
      id: z.string(),
      username: z.string().nullable(),
      ip: z.string().nullable(),
      country: z.string().nullable(),
      city: z.string().nullable(),
      countryCode: z.string().nullable(),
      start: timestamp,
      last: timestamp,
      end: timestamp.nullable(),
      status: z.enum(["active", "closed", "interrupted", "unknown", "observed", "ended"]),
      download: count.nullable(),
      upload: count.nullable(),
    }),
  ),
  series: z.array(
    z.object({
      ts: timestamp,
      downloadBytes: count,
      uploadBytes: count,
      connections: count.optional(),
    }),
  ),
});
type Operations = z.infer<typeof operationSchema>;
type Mutation = (action: string, body: Record<string, unknown>) => Promise<boolean>;
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const shortDay = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const dayMs = 86_400_000;
const charged = new Set(["provisioning", "active", "revoking"]);
const names = new Map(
  Object.entries({
    login: "Signed in",
    logout: "Signed out",
    overview: "Account overview delivered",
    "capacity.update": "Changed router-wide capacity",
    "resource.limit": "Reached the issuance limit",
    "profile.open": "Downloaded connection settings",
    "device.revoke": "Disconnected network sessions",
    "network.renew": "Renewed network access",
    "session.revoke": "Revoked a portal session",
    "passkey.enroll": "Added a passkey",
    "passkey.remove": "Removed a passkey",
    "resource.issue": "Created a connection",
    "resource.open": "Opened a connection",
    "resource.revoke": "Revoked a connection",
    "quota.update": "Updated an issuance limit",
  }),
);
function InspectRow({
  title,
  kind,
  details,
  children,
}: {
  title: string;
  kind: string;
  details: { label: string; value: string }[];
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <RowMenu
        title={title}
        sub={kind}
        onOpen={() => setOpen(true)}
        copies={details.map((d) => ({ label: d.label, value: d.value }))}
      >
        <tr
          tabIndex={0}
          aria-label={title}
          onClick={(e) => {
            if (!(e.target as HTMLElement).closest("button,a,input")) setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault();
              setOpen(true);
            }
          }}
        >
          {children}
          <td>
            <RowMore />
          </td>
        </tr>
      </RowMenu>
      {open && (
        <RowDrawer
          open
          onClose={() => setOpen(false)}
          label={kind}
          title={title}
          storageKey="portal-operations"
        >
          <DetailList items={details} />
        </RowDrawer>
      )}
    </>
  );
}

function Table({ label, head, children }: { label: string; head: string[]; children: ReactNode }) {
  return (
    <ScrollArea
      type="auto"
      orientation="both"
      className="portal-ops-table"
      viewportProps={{ tabIndex: 0, role: "region", "aria-label": label }}
    >
      <table className="proxy-table">
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
            <th scope="col">
              <span className="sr-only">Row details</span>
            </th>
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </ScrollArea>
  );
}

function QuotaEditor({
  protocol,
  view,
  username,
  shared = false,
  canEdit,
  busy,
  mutate,
}: {
  protocol: PortalProtocol;
  view: Operations;
  username: string | null;
  shared?: boolean;
  canEdit: boolean;
  busy: boolean;
  mutate: Mutation;
}) {
  const noun = resourceNouns[protocol];
  const local = view.overrides.find((r) => r.username === username)?.limit;
  const initial = shared
    ? view.capacity?.limit == null
      ? ""
      : String(view.capacity.limit)
    : username === null
      ? String(view.globalLimit)
      : local === undefined
        ? ""
        : String(local);
  const [value, setValue] = useState(initial);
  const n = Number(value);
  const valid =
    value === ""
      ? shared || username !== null
      : Number.isSafeInteger(n) && n >= 0 && (shared || n <= view.maxLimit);
  const fieldId = shared ? "portal-pool-limit" : "portal-issue-limit";
  return (
    <form
      className="portal-limit-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (valid && value !== initial && !busy && canEdit)
          await mutate(shared ? "capacity" : "quota", {
            ...(shared ? {} : { username }),
            limit: value === "" ? null : n,
          });
      }}
    >
      <label htmlFor={fieldId}>
        <strong>
          {shared
            ? `All accounts combined (${noun.plural})`
            : username === null
              ? `Default ${noun.plural} per account`
              : `Account ${noun.plural} limit`}
        </strong>
        <span>
          {shared
            ? `${view.capacity?.used ?? 0} ${noun.plural} are in use on this router. Leave blank for unlimited capacity.`
            : username === null
              ? "Applies to accounts that inherit the default. Zero pauses issuance for everyone."
              : `Router default: ${view.globalLimit}. Leave blank to inherit it.`}
        </span>
      </label>
      <NumberInput
        id={fieldId}
        label={shared ? `All accounts combined (${noun.plural})` : `Account ${noun.plural} limit`}
        allowEmpty={shared || username !== null}
        step={1}
        min={0}
        max={shared ? undefined : view.maxLimit}
        value={value === "" ? null : n}
        placeholder={
          shared ? "Unlimited" : username === null ? undefined : `Inherit (${view.globalLimit})`
        }
        disabled={!canEdit || busy}
        onChange={(next) => setValue(next === null ? "" : String(next))}
      />
      <MonitorButton
        type="submit"
        size="sm"
        disabled={!canEdit || busy || !valid || value === initial}
      >
        Save limit
      </MonitorButton>
      <small>
        {shared
          ? `New ${noun.plural} must fit both the router-wide capacity and the account limit.`
          : `Maximum ${view.maxLimit} per account. Lowering a limit preserves existing ${noun.plural}.`}
      </small>
    </form>
  );
}

function CredentialList({
  protocol,
  view,
  username,
  canEdit,
  busy,
  mutate,
}: {
  protocol: PortalProtocol;
  view: Operations;
  username: string | null;
  canEdit: boolean;
  busy: boolean;
  mutate: Mutation;
}) {
  const [revoke, setRevoke] = useState<string | null>(null);
  return (
    <>
      <div className="portal-report-quota-fields">
        {username === null && (
          <QuotaEditor
            key={`capacity-${view.capacity?.limit}`}
            protocol={protocol}
            shared
            view={view}
            username={null}
            canEdit={canEdit}
            busy={busy}
            mutate={mutate}
          />
        )}
        <QuotaEditor
          key={JSON.stringify([
            username,
            view.globalLimit,
            view.overrides.find((o) => o.username === username)?.limit,
          ])}
          {...{ protocol, view, username, canEdit, busy, mutate }}
        />
      </div>
      {view.items.length ? (
        <Table
          label="Issued portal connections"
          head={["Account / connection", "State", "Issued", "Expires", "Control"]}
        >
          {view.items.map((r) => (
            <InspectRow
              key={r.id}
              title={r.label}
              kind="Issued connection"
              details={[
                { label: "Account", value: r.username },
                { label: "Status", value: r.state },
                { label: "Issued", value: dateTime.format(r.createdAt) },
                {
                  label: "Expires",
                  value: r.expiresAt ? dateTime.format(r.expiresAt) : "No expiry",
                },
                { label: "Connection ID", value: r.id },
              ]}
            >
              <th scope="row">
                <bdi>{r.label}</bdi>
                <small>
                  <bdi>{r.username}</bdi>
                </small>
              </th>
              <td>
                <StatusBadge
                  tone={r.state === "active" ? "good" : charged.has(r.state) ? "warn" : "default"}
                >
                  {r.state}
                </StatusBadge>
              </td>
              <td>{dateTime.format(r.createdAt)}</td>
              <td>{r.expiresAt ? dateTime.format(r.expiresAt) : "—"}</td>
              <td>
                {charged.has(r.state) &&
                  r.state !== "revoking" &&
                  (revoke === r.id ? (
                    <div className="flex gap-2">
                      <MonitorButton
                        variant="danger"
                        size="sm"
                        disabled={busy || !canEdit}
                        onClick={async () => {
                          if (await mutate("revoke-issued", { id: r.id, username: r.username }))
                            setRevoke(null);
                        }}
                      >
                        Confirm revoke
                      </MonitorButton>
                      <MonitorButton size="sm" onClick={() => setRevoke(null)}>
                        Cancel
                      </MonitorButton>
                    </div>
                  ) : (
                    <MonitorButton
                      size="sm"
                      variant="ghost"
                      disabled={busy || !canEdit}
                      aria-label={`Revoke ${r.label} for ${r.username}`}
                      onClick={() => setRevoke(r.id)}
                    >
                      Revoke
                    </MonitorButton>
                  ))}
              </td>
            </InspectRow>
          ))}
        </Table>
      ) : (
        <MonitorEmpty compact title="No portal-issued connections in this scope" />
      )}
    </>
  );
}

function Connections({
  data,
  username,
  busy,
  offset,
  setOffset,
  mutate,
}: {
  data: PortalAccountHistory & { canDisconnect: boolean };
  username: string | null;
  busy: boolean;
  offset: number;
  setOffset: (v: number) => void;
  mutate: Mutation;
}) {
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <div className="portal-ops-subhead">
        <h3 className="portal-report-heading">
          <Cable aria-hidden="true" size={17} />
          {data.intervalOnly ? "Observed peer intervals" : "Connection history"}
          <span className="portal-report-tally">{data.total.toLocaleString()}</span>
        </h3>
        {username &&
          data.canDisconnect &&
          (confirm ? (
            <div className="flex gap-2">
              <MonitorButton
                size="sm"
                variant="danger"
                disabled={busy}
                onClick={async () => {
                  if (await mutate("disconnect", { username })) setConfirm(false);
                }}
              >
                Disconnect all for {username}
              </MonitorButton>
              <MonitorButton size="sm" onClick={() => setConfirm(false)}>
                Cancel
              </MonitorButton>
            </div>
          ) : (
            <MonitorButton
              icon={<Unplug size={14} />}
              size="sm"
              disabled={busy}
              onClick={() => setConfirm(true)}
            >
              Disconnect account sessions
            </MonitorButton>
          ))}
      </div>
      {data.intervalOnly && (
        <p className="portal-ops-caption">
          Intervals use sampled WireGuard handshakes and peer counters. Start and end are
          observation times.
        </p>
      )}
      {data.rows.length ? (
        <Table
          label="Account connection details"
          head={[
            "RADIUS account",
            "Source",
            "Started",
            "Last observed",
            "Duration",
            "Status",
            "Download",
            "Upload",
          ]}
        >
          {data.rows.map((r) => (
            <InspectRow
              key={r.id}
              title={r.username ?? "Shared / unassigned"}
              kind="Connection history"
              details={[
                { label: "Source IP", value: r.ip ?? "Unavailable" },
                {
                  label: "Location",
                  value: [r.city, r.country].filter(Boolean).join(", ") || "Unavailable",
                },
                { label: "Started", value: dateTime.format(r.start) },
                { label: "Last observed", value: dateTime.format(r.last) },
                {
                  label: "Download",
                  value: r.download === null ? "Unavailable" : bytes(r.download),
                },
                { label: "Upload", value: r.upload === null ? "Unavailable" : bytes(r.upload) },
                { label: "State", value: r.status },
              ]}
            >
              <th scope="row">
                <bdi>{r.username ?? "Shared / unassigned"}</bdi>
              </th>
              <td>
                <bdi>{r.ip ?? "—"}</bdi>
                <small>
                  {r.countryCode && <CountryFlag code={r.countryCode} />}{" "}
                  {[r.city, r.country].filter(Boolean).join(", ")}
                </small>
              </td>
              <td>{dateTime.format(r.start)}</td>
              <td>{dateTime.format(r.last)}</td>
              <td>{connectionDuration(Math.max(0, ((r.end ?? r.last) - r.start) / 1000))}</td>
              <td>
                <StatusBadge
                  tone={r.status === "active" || r.status === "observed" ? "good" : "default"}
                >
                  {r.status}
                </StatusBadge>
              </td>
              <td>{r.download === null ? "—" : bytes(r.download)}</td>
              <td>{r.upload === null ? "—" : bytes(r.upload)}</td>
            </InspectRow>
          ))}
        </Table>
      ) : (
        <MonitorEmpty
          compact
          title={
            data.measured ? "No connection starts in this window" : "No measurements in this window"
          }
        />
      )}
      {(offset > 0 || data.total > data.pageSize) && (
        <nav aria-label="Portal history pages" className="portal-ops-pages">
          <MonitorButton
            size="sm"
            disabled={!offset}
            onClick={() => setOffset(Math.max(0, offset - data.pageSize))}
          >
            Previous
          </MonitorButton>
          <span>
            {Math.min(offset + 1, data.total)}–{Math.min(data.total, offset + data.rows.length)} of{" "}
            {data.total}
          </span>
          <MonitorButton
            size="sm"
            disabled={offset + data.pageSize >= data.total}
            onClick={() => setOffset(offset + data.pageSize)}
          >
            Next
          </MonitorButton>
        </nav>
      )}
    </>
  );
}

type OperationsProps = {
  device: string;
  protocol: PortalProtocol;
  accounts: string[];
  account: string | null;
  selectAccount: (name: string | null) => void;
  canEdit: boolean;
  title: string;
  syncRevision?: number;
  onLimitsChange?: () => void;
};

const windows = [
  { value: 1, label: "Today" },
  { value: 7, label: "7d" },
  { value: 30, label: "30d" },
  { value: 90, label: "90d" },
];
const eventIcons = new Map(
  Object.entries({
    login: LogIn,
    logout: LogOut,
    overview: Eye,
    "profile.open": Eye,
    "resource.open": Eye,
    "resource.issue": KeyRound,
    "resource.revoke": ShieldMinus,
    "session.revoke": ShieldMinus,
    "passkey.enroll": KeyRound,
    "passkey.remove": ShieldMinus,
    "device.revoke": Unplug,
    "resource.limit": ShieldAlert,
    "network.renew": RefreshCw,
    "quota.update": SlidersHorizontal,
    "capacity.update": Gauge,
  }),
);
function eventTone(action: string) {
  if (action.endsWith(".revoke") || action === "resource.limit") return "warning";
  if (action.endsWith(".update")) return "policy";
  if (action === "login" || action === "resource.issue") return "access";
  return "default";
}

function ReportPages({
  label,
  start,
  pageSize,
  total,
  onChange,
}: {
  label: string;
  start: number;
  pageSize: number;
  total: number;
  onChange: (offset: number) => void;
}) {
  if (!start && total <= pageSize) return null;
  return (
    <nav className="portal-ops-pages" aria-label={label}>
      <MonitorButton
        size="sm"
        disabled={!start}
        onClick={() => onChange(Math.max(0, start - pageSize))}
      >
        Previous
      </MonitorButton>
      <span>
        {Math.min(total, start + 1)}–{Math.min(total, start + pageSize)} of {total}
      </span>
      <MonitorButton
        size="sm"
        disabled={start + pageSize >= total}
        onClick={() => onChange(start + pageSize)}
      >
        Next
      </MonitorButton>
    </nav>
  );
}

function ActivityTimeline({ entries }: { entries: Operations["activity"] }) {
  const [detail, setDetail] = useState<Operations["activity"][number] | null>(null);
  return (
    <>
      <ScrollArea
        type="auto"
        orientation="vertical"
        className="portal-report-feed-scroll"
        viewportProps={{ tabIndex: 0, role: "region", "aria-label": "Portal audit events" }}
      >
        <ol className="portal-report-feed">
          {entries.map((event) => {
            const Icon = eventIcons.get(event.action) ?? ListChecks;
            const name = names.get(event.action) ?? event.action;
            return (
              <li key={event.id}>
                <button
                  type="button"
                  className="portal-report-event"
                  onClick={() => setDetail(event)}
                >
                  <span className="portal-report-event-icon" data-tone={eventTone(event.action)}>
                    <Icon aria-hidden="true" size={14} />
                  </span>
                  <span className="portal-report-event-body">
                    <strong>{name}</strong>
                    <span>
                      <bdi>{event.username || "All accounts"}</bdi> <i aria-hidden="true">·</i>{" "}
                      {event.actor}
                    </span>
                    <time dateTime={new Date(event.at).toISOString()}>
                      {dateTime.format(event.at)}
                    </time>
                  </span>
                  <ChevronRight className="portal-report-event-open" aria-hidden="true" size={14} />
                </button>
              </li>
            );
          })}
        </ol>
      </ScrollArea>
      {detail && (
        <RowDrawer
          open
          onClose={() => setDetail(null)}
          label="Portal activity"
          title={names.get(detail.action) ?? detail.action}
          storageKey="portal-operations"
        >
          <DetailList
            items={[
              { label: "Time", value: dateTime.format(detail.at) },
              { label: "Account", value: detail.username || "All accounts" },
              { label: "Actor", value: detail.actor },
              { label: "Service", value: detail.protocol ?? "Portal" },
              ...(detail.resourceId ? [{ label: "Connection ID", value: detail.resourceId }] : []),
            ]}
          />
        </RowDrawer>
      )}
    </>
  );
}

function TransferReport({ data, days }: { data: PortalAccountHistory; days: number }) {
  const dayEnd = Math.floor(data.asOf / dayMs) * dayMs;
  const from = dayEnd - (days - 1) * dayMs;
  let download = 0;
  let upload = 0;
  let peakDay = 0;
  let peakBytes = 0;
  for (const sample of data.series) {
    download += sample.downloadBytes;
    upload += sample.uploadBytes;
    const transferred = sample.downloadBytes + sample.uploadBytes;
    if (transferred > peakBytes) {
      peakDay = sample.ts;
      peakBytes = transferred;
    }
  }
  const total = download + upload;
  const readout = (n: number) => (data.measured ? bytes(n) : "—");
  return (
    <>
      <div className="portal-report-transfer-head">
        <div>
          <h3 className="portal-report-heading">
            <ChartNoAxesCombined size={17} aria-hidden="true" />
            Data transfer
          </h3>
          <p className="portal-report-range">
            {from === dayEnd
              ? shortDay.format(from)
              : `${shortDay.format(from)} – ${shortDay.format(dayEnd)}`}{" "}
            UTC
          </p>
        </div>
        <StatusBadge
          tone={data.status === "collecting" || data.status === "sampled" ? "good" : "warn"}
        >
          {data.status}
        </StatusBadge>
      </div>
      <div className="portal-report-total">{readout(total)}</div>
      <dl className="portal-report-directions">
        <div>
          <dt>
            <ArrowDownLeft size={14} />
            Download
          </dt>
          <dd>{readout(download)}</dd>
        </div>
        <div>
          <dt>
            <ArrowUpRight size={14} />
            Upload
          </dt>
          <dd>{readout(upload)}</dd>
        </div>
      </dl>
      {data.series.length ? (
        <div className="portal-report-chart">
          <ProxyHistoryBars
            view="traffic"
            data={{
              from,
              to: data.asOf,
              bucketMs: dayMs,
              series: data.series,
              totals: { downloadBytes: download, uploadBytes: upload, connections: null },
            }}
          />
        </div>
      ) : (
        <MonitorEmpty
          compact
          title={
            data.measured ? "No recorded transfer in this window" : "No traffic measurements yet"
          }
        />
      )}
      <div className="portal-report-chart-foot">
        {peakBytes > 0 && days > 1 && (
          <span>
            Peak day <strong>{shortDay.format(peakDay)}</strong> · {bytes(peakBytes)}
          </span>
        )}
        <span>
          <Clock3 size={13} aria-hidden="true" />
          {data.series.length.toLocaleString()} of {days} UTC {days === 1 ? "day" : "days"} with
          samples
        </span>
      </div>
    </>
  );
}

export function PortalOperationsPanel(props: OperationsProps) {
  const [days, setDays] = useState(7);
  const { device, protocol, account, accounts, selectAccount } = props;
  if (account !== null && !accounts.includes(account)) {
    return (
      <MonitorNote tone="warn">
        Reports are unavailable for this account.
        <MonitorButton size="sm" onClick={() => selectAccount(null)}>
          View all accounts
        </MonitorButton>
      </MonitorNote>
    );
  }
  return (
    <OperationsReport
      key={JSON.stringify([device, protocol, account])}
      {...props}
      days={days}
      setDays={setDays}
    />
  );
}

function OperationsReport({
  device,
  protocol,
  accounts,
  account: username,
  selectAccount,
  canEdit,
  title,
  syncRevision = 0,
  onLimitsChange,
  days,
  setDays,
}: OperationsProps & { days: number; setDays: (days: number) => void }) {
  const headingId = useId();
  const [offset, setOffset] = useState(0);
  const [itemOffset, setItemOffset] = useState(0);
  const [activityOffset, setActivityOffset] = useState(0);
  const [rev, setRev] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string }>();
  const q = new URLSearchParams({ device, protocol });
  if (username !== null) q.set("username", username);
  const inventory = useProxyRead<unknown>(
    `/api/portal-admin/operations?${q}&itemsOffset=${itemOffset}&activityOffset=${activityOffset}`,
    rev + syncRevision,
    30_000,
    {
      retainOnError: false,
    },
  );
  const history = useProxyRead<unknown>(
    `/api/portal-admin/history?${q}&days=${days}&offset=${offset}`,
    rev,
    30_000,
    { retainOnError: false },
  );
  async function mutate(action: string, body: Record<string, unknown>) {
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await postJson<{ ok?: boolean; error?: string }>(
        `/api/portal-admin/${action}?device=${encodeURIComponent(device)}`,
        { protocol, ...body },
      );
      if (!result.ok) throw new Error(result.error || "The operation could not be verified.");
      setMessage({
        error: false,
        text:
          action === "disconnect"
            ? "The gateway acknowledged the disconnect request."
            : action === "quota" || action === "capacity"
              ? "Issuance limit saved."
              : "Revocation submitted. Check the connection state below.",
      });
      if (action === "quota" || action === "capacity" || action === "revoke-issued")
        onLimitsChange?.();
      return true;
    } catch (e) {
      setMessage({ error: true, text: e instanceof Error ? e.message : "Update failed." });
      return false;
    } finally {
      setBusy(false);
      setRev((n) => n + 1);
    }
  }
  const metricResponse = useMemo(
    () => (history.data === undefined ? undefined : historySchema.safeParse(history.data)),
    [history.data],
  );
  const inventoryResponse = useMemo(
    () => (inventory.data === undefined ? undefined : operationSchema.safeParse(inventory.data)),
    [inventory.data],
  );
  const metrics = metricResponse?.data;
  const inventoryData = inventoryResponse?.data;
  const historyError =
    history.error ??
    (metricResponse && !metricResponse.success
      ? "Unexpected history response. Refresh after the dashboard upgrade."
      : undefined);
  const inventoryError =
    inventory.error ??
    (inventoryResponse && !inventoryResponse.success
      ? "Unexpected inventory response. Refresh after the dashboard upgrade."
      : undefined);
  return (
    <section className="portal-report" aria-labelledby={headingId}>
      <header className="portal-report-header">
        <div className="portal-report-heading-group">
          <span className="portal-report-heading-icon">
            <Activity aria-hidden="true" size={23} />
          </span>
          <div>
            <h2 id={headingId}>{title} report</h2>
            <p>
              {username === null ? "All RADIUS accounts" : <bdi>{username}</bdi>}{" "}
              <span aria-hidden="true">/</span> <bdi>{device}</bdi>
            </p>
          </div>
        </div>
        <div className="portal-report-controls">
          <MonitorSelect
            value={username === null ? "*" : `u:${username}`}
            label="Operations account"
            options={[
              { value: "*", label: "All accounts" },
              ...accounts.map((x) => ({ value: `u:${x}`, label: x })),
            ]}
            onChange={(v) => selectAccount(v === "*" ? null : v.slice(2))}
          />
          <MonitorButton
            size="sm"
            variant="ghost"
            aria-label="Refresh portal report"
            title="Refresh portal report"
            icon={<RefreshCw size={14} />}
            onClick={() => setRev((n) => n + 1)}
          />
        </div>
      </header>
      {message && (
        <MonitorNote
          role={message.error ? "alert" : "status"}
          tone={message.error ? "bad" : "good"}
        >
          {message.text}
        </MonitorNote>
      )}
      {inventoryError && (
        <MonitorNote role="alert" tone="bad">
          {inventoryError}
        </MonitorNote>
      )}
      {historyError && (
        <MonitorNote role="alert" tone="bad">
          {historyError}
        </MonitorNote>
      )}
      <div className="portal-report-spread">
        <section
          className="portal-report-card portal-report-transfer"
          aria-label="Traffic overview"
        >
          <div className="portal-report-window">
            <Segmented
              value={days}
              label="Traffic window"
              options={windows}
              onChange={(value) => {
                setDays(value);
                setOffset(0);
              }}
            />
          </div>
          {metrics ? (
            <TransferReport data={metrics} days={days} />
          ) : (
            <MonitorEmpty
              compact
              title={historyError ? "Traffic report unavailable" : "Loading traffic report…"}
            />
          )}
        </section>
        <section className="portal-report-card portal-report-activity" aria-label="Portal activity">
          <div className="portal-report-card-head">
            <h3 className="portal-report-heading">
              <History size={17} aria-hidden="true" />
              Portal activity
            </h3>
            {inventoryData && (
              <span className="portal-report-tally">
                {inventoryData.counts.activity.toLocaleString()}
              </span>
            )}
          </div>
          {inventoryData ? (
            <>
              {inventoryData.activity.length ? (
                <ActivityTimeline entries={inventoryData.activity} />
              ) : (
                <MonitorEmpty compact title="No portal events in this scope" />
              )}
              <ReportPages
                label="Activity pages"
                start={activityOffset}
                pageSize={inventoryData.pageSize}
                total={inventoryData.counts.activity}
                onChange={setActivityOffset}
              />
            </>
          ) : (
            <MonitorEmpty
              compact
              title={inventoryError ? "Activity unavailable" : "Loading activity…"}
            />
          )}
        </section>
      </div>
      {metrics && (
        <section
          className="portal-report-card portal-report-records"
          aria-label="Network connections"
        >
          <Connections
            data={metrics}
            username={username}
            busy={busy}
            offset={offset}
            setOffset={setOffset}
            mutate={mutate}
          />
          {protocol === "whatsapp" && username === null && (
            <p className="portal-ops-caption">
              Transfer totals include traffic attributed to RADIUS accounts. Shared-IP connections
              appear as unassigned in the history.
            </p>
          )}
        </section>
      )}
      {inventoryData && (
        <details className="portal-report-card portal-report-limits" open>
          <summary>
            <span className="portal-report-heading">
              <KeyRound size={17} aria-hidden="true" />
              Issued connections &amp; limits
            </span>
            <span className="portal-report-summary-count">
              {inventoryData.counts.inUse.toLocaleString()} in use
            </span>
            <ChevronRight aria-hidden="true" size={17} />
          </summary>
          <div className="portal-report-limits-body">
            {!inventoryData.inventoryComplete && (
              <MonitorNote tone="warn">
                Telegram could not refresh its native inventory. Showing the last known issued
                connections.
              </MonitorNote>
            )}
            <CredentialList
              protocol={protocol}
              view={inventoryData}
              username={username}
              canEdit={canEdit}
              busy={busy}
              mutate={mutate}
            />
            <ReportPages
              label="Issued connection pages"
              start={itemOffset}
              pageSize={inventoryData.pageSize}
              total={inventoryData.counts.resources}
              onChange={setItemOffset}
            />
          </div>
        </details>
      )}
    </section>
  );
}
