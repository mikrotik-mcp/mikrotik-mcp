import { useMemo, useState } from "react";
import { z } from "zod";
import { NumberInput, RowDrawer, RowMenu, RowMore, DetailList } from "./kit";
import type { ReactNode } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Cable,
  KeyRound,
  ListChecks,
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
  MonitorPanel,
  MonitorSelect,
  StatusBadge,
} from "./monitoring-ui";
import { useProxyRead } from "./proxy-board";
import { TrafficChart } from "./um-report-charts";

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
const names: Record<string, string> = {
  login: "Signed in",
  logout: "Signed out",
  overview: "Account overview delivered",
  "capacity.update": "Changed router-wide capacity",
  "resource.limit": "Reached the issuance limit",
  "profile.open": "Downloaded connection settings",
  "device.revoke": "Disconnected network sessions",
  "network.renew": "Renewed network access",
  "session.revoke": "Revoked a portal session",
  "resource.issue": "Created a connection",
  "resource.open": "Opened a connection",
  "resource.revoke": "Revoked a connection",
  "quota.update": "Updated an issuance limit",
};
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
  view,
  username,
  shared = false,
  canEdit,
  busy,
  mutate,
}: {
  view: Operations;
  username: string | null;
  shared?: boolean;
  canEdit: boolean;
  busy: boolean;
  mutate: Mutation;
}) {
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
            ? "All accounts combined"
            : username === null
              ? "Default per account"
              : "Account issuance limit"}
        </strong>
        <span>
          {shared
            ? `${view.capacity?.used ?? 0} slots are in use on this router. Leave blank for unlimited capacity.`
            : username === null
              ? "Applies to accounts that inherit the default. Zero pauses issuance for everyone."
              : `Router default: ${view.globalLimit}. Leave blank to inherit it.`}
        </span>
      </label>
      <NumberInput
        id={fieldId}
        label={shared ? "All accounts combined" : "Account issuance limit"}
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
          ? "New connections must fit both the router-wide capacity and the account limit."
          : `Maximum ${view.maxLimit}. Lowering a limit preserves existing connections.`}
      </small>
    </form>
  );
}

function CredentialList({
  view,
  username,
  canEdit,
  busy,
  mutate,
}: {
  view: Operations;
  username: string | null;
  canEdit: boolean;
  busy: boolean;
  mutate: Mutation;
}) {
  const [revoke, setRevoke] = useState<string | null>(null);
  return (
    <>
      {username === null && (
        <QuotaEditor
          key={`capacity-${view.capacity?.limit}`}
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
        {...{ view, username, canEdit, busy, mutate }}
      />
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
  days,
  offset,
  setOffset,
  mutate,
  drawKey,
}: {
  data: PortalAccountHistory & { canDisconnect: boolean };
  username: string | null;
  busy: boolean;
  days: number;
  offset: number;
  setOffset: (v: number) => void;
  mutate: Mutation;
  drawKey: string;
}) {
  const [confirm, setConfirm] = useState(false);
  const end = Math.floor(data.asOf / dayMs) * dayMs;
  const byDay = new Map(data.series.map((s) => [s.ts, s]));
  const series = Array.from({ length: days }, (_, n) => {
    const ts = end - (days - 1 - n) * dayMs;
    return byDay.get(ts) ?? { ts, downloadBytes: 0, uploadBytes: 0 };
  });
  const axis = series.filter(
    (_, i) => i === 0 || i === days - 1 || i % Math.max(1, Math.ceil(days / 5)) === 0,
  );
  return (
    <>
      {["waiting", "unconfigured", "unavailable", "unsupported"].includes(data.status) && (
        <MonitorNote tone="warn">
          The connection collector is {data.status}. Previously recorded measurements are retained.
        </MonitorNote>
      )}
      {data.series.length > 0 && (
        <div className="portal-traffic">
          <div className="portal-traffic-legend" aria-label="Daily transfer chart legend">
            <strong>Daily transfer</strong>
            <span>Download</span>
            <span>Upload</span>
          </div>
          <TrafficChart
            drawKey={drawKey}
            down={series.map((x) => x.downloadBytes)}
            up={series.map((x) => x.uploadBytes)}
            labels={axis.map((x) => shortDay.format(x.ts))}
            label="Recorded daily download and upload"
            card={(i) => ({
              title: shortDay.format(series[i]!.ts),
              sub: byDay.has(series[i]!.ts) ? "Recorded traffic" : "No recorded traffic",
              rows: [
                { label: "Download", value: bytes(series[i]!.downloadBytes), color: "var(--sig)" },
                { label: "Upload", value: bytes(series[i]!.uploadBytes), color: "var(--warning)" },
              ],
            })}
          />
        </div>
      )}
      <div className="portal-ops-subhead">
        <strong>{data.intervalOnly ? "Observed peer intervals" : "Connection history"}</strong>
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
            {offset + 1}–{Math.min(data.total, offset + data.rows.length)} of {data.total}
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

export function PortalOperationsPanel({
  device,
  protocol,
  accounts,
  account,
  selectAccount,
  canEdit,
  title,
}: {
  device: string;
  protocol: PortalProtocol;
  accounts: string[];
  account: string | null;
  selectAccount: (name: string | null) => void;
  canEdit: boolean;
  title: string;
}) {
  const username = account !== null && accounts.includes(account) ? account : null;
  const [mode, setMode] = useState("activity");
  const [days, setDays] = useState(7);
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
    rev,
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
      return true;
    } catch (e) {
      setMessage({ error: true, text: e instanceof Error ? e.message : "Update failed." });
      return false;
    } finally {
      setBusy(false);
      setRev((n) => n + 1);
    }
  }
  const scope = q.toString();
  const [previousScope, setPreviousScope] = useState(scope);
  if (scope !== previousScope) {
    setPreviousScope(scope);
    setOffset(0);
    setItemOffset(0);
    setActivityOffset(0);
    setMessage(undefined);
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
  const readError =
    mode === "traffic"
      ? (history.error ??
        (metricResponse && !metricResponse.success
          ? "Unexpected history response. Refresh after the dashboard upgrade."
          : undefined))
      : (inventory.error ??
        (inventoryResponse && !inventoryResponse.success
          ? "Unexpected inventory response. Refresh after the dashboard upgrade."
          : undefined));
  const total = (key: "downloadBytes" | "uploadBytes") =>
    metrics?.measured ? bytes(metrics.series.reduce((s, r) => s + r[key], 0)) : "—";
  return (
    <MonitorPanel
      className="portal-ops"
      title={`${title} · Portal operations`}
      extra={
        <div className="flex flex-wrap gap-2">
          <MonitorSelect
            value={username === null ? "*" : `u:${username}`}
            label="Operations account"
            options={[
              { value: "*", label: "All accounts" },
              ...accounts.map((x) => ({ value: `u:${x}`, label: x })),
            ]}
            onChange={(s) => {
              selectAccount(s === "*" ? null : s.slice(2));
              setOffset(0);
              setMessage(undefined);
            }}
          />
          <MonitorSelect
            value={String(days)}
            label="Traffic window"
            options={[1, 7, 30, 90].map((d) => ({
              value: String(d),
              label: d === 1 ? "Today" : `${d} days`,
            }))}
            onChange={(v) => {
              setDays(Number(v));
              setOffset(0);
            }}
          />
        </div>
      }
    >
      <div className="portal-ops-stats">
        {[
          {
            icon: <KeyRound />,
            label: "Issued in use",
            v: inventoryData ? inventoryData.counts.inUse : "—",
          },
          {
            icon: <Cable />,
            label: metrics?.intervalOnly ? "Observed intervals" : "Connection starts",
            v: metrics?.measured || metrics?.total ? metrics.total : "—",
          },
          { icon: <ArrowDownToLine />, label: "Download", v: total("downloadBytes") },
          { icon: <ArrowUpFromLine />, label: "Upload", v: total("uploadBytes") },
        ].map((x) => (
          <div key={x.label}>
            {x.icon}
            <span>{x.label}</span>
            <strong>{x.v}</strong>
          </div>
        ))}
      </div>
      {protocol === "whatsapp" && username === null && (
        <p className="portal-ops-caption">
          Transfer totals include traffic attributed to RADIUS accounts. Shared-IP connections
          appear as unassigned in the history.
        </p>
      )}
      <div className="portal-ops-subhead">
        <nav className="portal-ops-tabs" aria-label="Portal operations">
          {[
            ["activity", "Activity"],
            ["credentials", "Connections & limits"],
            ["traffic", "Traffic history"],
          ].map(([value, label]) => (
            <button
              type="button"
              key={value}
              aria-pressed={mode === value}
              onClick={() => setMode(value!)}
            >
              {label}
            </button>
          ))}
        </nav>
        <MonitorButton variant="ghost" size="sm" onClick={() => setRev((n) => n + 1)}>
          Refresh
        </MonitorButton>
      </div>
      {message && (
        <MonitorNote
          role={message.error ? "alert" : "status"}
          tone={message.error ? "bad" : "good"}
        >
          {message.text}
        </MonitorNote>
      )}
      {readError && (
        <MonitorNote role="alert" tone="bad">
          {readError}
        </MonitorNote>
      )}
      {mode === "traffic" && metrics && (
        <Connections
          key={q.toString()}
          {...{
            data: metrics,
            username,
            busy,
            days,
            offset,
            setOffset,
            mutate,
            drawKey: `${q}|${days}`,
          }}
        />
      )}
      {mode === "credentials" && inventoryData && (
        <CredentialList
          key={q.toString()}
          {...{ view: inventoryData, username, canEdit, busy, mutate }}
        />
      )}
      {mode === "activity" &&
        inventoryData &&
        (inventoryData.activity.length ? (
          <Table
            label="Recent account activity"
            head={["Time", "RADIUS account", "Action", "Performed by", "Service"]}
          >
            {inventoryData.activity.map((e) => (
              <InspectRow
                key={e.id}
                title={names[e.action] ?? e.action}
                kind="Portal activity"
                details={[
                  { label: "Time", value: dateTime.format(e.at) },
                  { label: "Account", value: e.username || "All accounts" },
                  { label: "Actor", value: e.actor },
                  { label: "Service", value: e.protocol ?? "Portal" },
                  ...(e.resourceId ? [{ label: "Connection ID", value: e.resourceId }] : []),
                ]}
              >
                <td>{dateTime.format(e.at)}</td>
                <th scope="row">
                  <bdi>{e.username || "All accounts"}</bdi>
                </th>
                <td>
                  <ListChecks size={13} /> {names[e.action] ?? e.action}
                </td>
                <td>{e.actor}</td>
                <td>{e.protocol ?? "Portal"}</td>
              </InspectRow>
            ))}
          </Table>
        ) : (
          <MonitorEmpty compact title="No recorded portal activity in this scope" />
        ))}
      {!(mode === "traffic" ? metrics : inventoryData) && !readError && (
        <MonitorEmpty compact title="Loading portal operations…" />
      )}
      {inventoryData && !inventoryData.inventoryComplete && (
        <MonitorNote tone="warn">
          Telegram could not refresh its native inventory. Showing the last known issued
          connections.
        </MonitorNote>
      )}
      {inventoryData &&
        mode !== "traffic" &&
        (() => {
          const activity = mode === "activity";
          const count = activity ? inventoryData.counts.activity : inventoryData.counts.resources;
          const start = activity ? activityOffset : itemOffset;
          const change = activity ? setActivityOffset : setItemOffset;
          if (count <= inventoryData.pageSize && !start) return null;
          return (
            <nav
              className="portal-ops-pages"
              aria-label={activity ? "Activity pages" : "Issued connection pages"}
            >
              <MonitorButton
                size="sm"
                disabled={start === 0}
                onClick={() => change(Math.max(0, start - inventoryData.pageSize))}
              >
                Previous
              </MonitorButton>
              <span>
                {Math.min(count, start + 1)}–{Math.min(count, start + inventoryData.pageSize)} of{" "}
                {count}
              </span>
              <MonitorButton
                size="sm"
                disabled={start + inventoryData.pageSize >= count}
                onClick={() => change(start + inventoryData.pageSize)}
              >
                Next
              </MonitorButton>
            </nav>
          );
        })()}
    </MonitorPanel>
  );
}
