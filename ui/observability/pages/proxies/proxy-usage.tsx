import { useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, ChartNoAxesColumn, UsersRound } from "lucide-react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { ProxyClientDirectory } from "../../../../src/observability/proxy-clients";
import type {
  ProxyProtocol,
  ProxyUsageHistory,
} from "../../../../src/observability/proxy-usage-history";
import { TalkerBars } from "../clients/clients-charts";
import { bytes, num } from "../../lib/format";
import { DetailList, RowDrawer, RowMenu, RowMore, Select } from "../../kit";
import {
  Metric,
  MetricStrip,
  MonitorNote,
  MonitorPanel,
  Segmented,
  StatusBadge,
} from "../../components/monitoring-ui";
import { useProxyRead } from "./proxy-board";
import { ProxyWaiting } from "./proxy-overview";
import { ProxyPresence, proxyNames } from "./proxy-presence";
import { OpenVpnTreemap } from "../openvpn/openvpn-graphics";

export type HistoryPeriod = 1 | 7 | 30 | 90 | "all";
const dayMs = 86_400_000;
export const historyPeriods: { value: HistoryPeriod; label: string }[] = [
  { value: 1, label: "24h" },
  { value: 7, label: "7d" },
  { value: 30, label: "30d" },
  { value: 90, label: "90d" },
  { value: "all", label: "All time" },
];
const config = {
  downloadBytes: { label: "Download", color: "var(--proxy-accent)" },
  uploadBytes: { label: "Upload", color: "var(--chart-4)" },
  bytes: { label: "Transfer", color: "var(--proxy-accent)" },
  connections: { label: "Connections", color: "var(--proxy-accent)" },
  peakActive: { label: "Peak concurrent", color: "var(--chart-3)" },
};
const metricViews = [
  { value: "traffic", label: "Traffic" },
  { value: "connections", label: "Connections" },
] as const;
export type MetricView = (typeof metricViews)[number]["value"];
const displayCount = (value: number | null) => (value === null ? "—" : num(value));
const stamp = (ts: number) =>
  new Date(ts).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const dayStamp = (ts: number, withYear = false) =>
  new Date(ts).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: withYear ? "numeric" : undefined,
    timeZone: "UTC",
  });
const clockStamp = (ts: number) =>
  new Date(ts).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
const quantity = (n: number) =>
  n >= 1000
    ? Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(n)
    : String(n);

/** A missing bucket stays null in the chart. Real samples can legitimately measure zero. */
export function ProxyHistoryBars({
  data,
  view,
}: {
  data: Pick<ProxyUsageHistory, "from" | "to" | "bucketMs"> & {
    series: ({ ts: number } & Partial<ProxyUsageHistory["totals"]>)[];
    totals: Pick<ProxyUsageHistory["totals"], "downloadBytes" | "uploadBytes" | "connections">;
  };
  view: MetricView;
}) {
  const { series, from, to, bucketMs, totals } = data;
  const byTime = new Map(series.map((sample) => [sample.ts, sample]));
  const points: ({ ts: number } & Partial<ProxyUsageHistory["totals"]>)[] = [];
  for (let ts = Math.floor(from / bucketMs) * bucketMs; ts <= to; ts += bucketMs)
    points.push(byTime.get(ts) ?? { ts });
  const directional = totals.downloadBytes !== null && totals.uploadBytes !== null;
  const keys: (keyof typeof config)[] =
    view === "traffic"
      ? directional
        ? ["downloadBytes", "uploadBytes"]
        : ["bytes"]
      : totals.connections !== null
        ? ["connections", "peakActive"]
        : ["peakActive"];
  const unit = view === "traffic" ? bytes : quantity;
  const hourly = bucketMs < dayMs;
  const intervalLabel = hourly
    ? "hour"
    : bucketMs === dayMs
      ? "UTC day"
      : `${bucketMs / dayMs}-day interval (UTC)`;
  const shortLabel = (t: number) =>
    hourly && to - from <= dayMs ? clockStamp(t) : dayStamp(t, to - from >= 365 * dayMs);
  return (
    <div className="proxy-history-plot">
      <div className="proxy-plot-legend">
        {keys.map((key) => (
          <span key={key}>
            <i style={{ background: config[key].color }} />
            {config[key].label}
          </span>
        ))}
      </div>
      <ChartContainer
        config={config}
        className="proxy-time-chart"
        role="group"
        aria-label={`${view === "traffic" ? "Transferred bytes" : "Connections"} per ${intervalLabel}`}
      >
        <BarChart
          data={points}
          margin={{ top: 8, right: 4, bottom: 3, left: 0 }}
          barCategoryGap="22%"
          accessibilityLayer
        >
          <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 5" />
          <XAxis
            dataKey="ts"
            axisLine={false}
            tickLine={false}
            tickMargin={10}
            minTickGap={45}
            tickFormatter={shortLabel}
            tick={{ fill: "var(--muted-foreground)" }}
            fontSize={10}
          />
          <YAxis
            axisLine={false}
            tickLine={false}
            width={66}
            tickMargin={8}
            tickFormatter={unit}
            allowDecimals={false}
            tick={{ fill: "var(--muted-foreground)" }}
            fontSize={10}
          />
          <ChartTooltip
            content={
              <ChartTooltipContent
                labelFormatter={(_label, payload) => {
                  const ts = Number(payload[0]?.payload?.ts);
                  if (!Number.isFinite(ts)) return "";
                  if (hourly) return stamp(ts);
                  return bucketMs === dayMs
                    ? dayStamp(ts, true)
                    : `${dayStamp(ts, true)} – ${dayStamp(Math.min(to, ts + bucketMs - 1), true)} (UTC)`;
                }}
                formatter={(value, key) => (
                  <span className="proxy-chart-tip">
                    {config[key as keyof typeof config]?.label}{" "}
                    <b>{view === "traffic" ? bytes(Number(value)) : num(Number(value))}</b>
                  </span>
                )}
              />
            }
          />
          {keys.map((key) => (
            <Bar
              key={key}
              dataKey={key}
              name={key}
              fill={`var(--color-${key})`}
              stackId={view === "traffic" ? "transfer" : undefined}
              maxBarSize={24}
              isAnimationActive={false}
            />
          ))}
        </BarChart>
      </ChartContainer>
    </div>
  );
}

const statusLabels = {
  collecting: "Recording",
  waiting: "Awaiting sample",
  unavailable: "Collection unavailable",
  unconfigured: "Collection not configured",
};

export function ProxyUsage({
  protocol,
  device,
  period,
}: {
  protocol: ProxyProtocol;
  device: string;
  period?: { days: HistoryPeriod; onChange: (days: HistoryPeriod) => void };
}) {
  const [localPeriod, setLocalPeriod] = useState<HistoryPeriod>(7);
  const days = period?.days ?? localPeriod;
  const setDays = period?.onChange ?? setLocalPeriod;
  const [username, setUsername] = useState("");
  const [inspected, setInspected] = useState<string | null>(null);
  const [view, setView] = useState<MetricView>("traffic");
  const [ranking, setRanking] = useState<"rank" | "share">("rank");
  const timeline = useRef<HTMLHeadingElement>(null);
  const [directoryRevision, setDirectoryRevision] = useState(0);
  const directoryPath = `/api/proxy-clients?${new URLSearchParams({ device, protocol })}`;
  const { data: directory, error: directoryError } = useProxyRead<ProxyClientDirectory>(
    directoryPath,
    directoryRevision,
    30_000,
    { retainOnError: false },
  );
  const params = new URLSearchParams({ device, protocol, days: String(days) });
  if (username) params.set("username", username);
  const { data, error } = useProxyRead<ProxyUsageHistory>(`/api/proxy-usage?${params}`, 0, 30_000, {
    onFailure: (denied) => {
      if (denied) {
        setUsername("");
        setInspected(null);
      }
    },
  });
  const totals = data?.totals;
  const users = [...(data?.users ?? [])].sort(
    (a, b) => b.bytes - a.bytes || a.username.localeCompare(b.username),
  );
  const activeUsers = users.filter((u) => u.bytes || u.connections || u.peakActive);
  const measuredUsers = users.filter((user) => user.bytes > 0);
  const directoryByName = new Map((directory?.users ?? []).map((user) => [user.username, user]));
  function accountStatus(name: string) {
    const user = directoryByName.get(name);
    const historical =
      protocol === "whatsapp" &&
      directory?.eligibilityAvailable &&
      (!user || user.inRadius === false);
    const live =
      directory?.onlineAsOf == null || user?.active === null
        ? "Live status unknown"
        : user?.active
          ? "Connected"
          : "Offline";
    return historical ? `Historical account · ${live}` : live;
  }
  const attributedTotal = measuredUsers.reduce((sum, user) => sum + user.bytes, 0);
  const tiles = measuredUsers.slice(0, 6).map((user) => ({
    name: user.username,
    detail: accountStatus(user.username),
    value: user.bytes,
  }));
  const rest = measuredUsers.slice(6);
  if (rest.length)
    tiles.push({
      name: "Other accounts",
      detail: `${rest.length} accounts`,
      value: rest.reduce((sum, user) => sum + user.bytes, 0),
    });
  const selectedUsers = username ? users.filter((u) => u.username === username) : users;
  const detail = selectedUsers.find((user) => user.username === inspected);
  const status = data?.status;
  const usernames = new Set([...(data?.knownUsers ?? []), ...users.map((user) => user.username)]);
  if (protocol === "whatsapp" && data) {
    for (const user of directory?.users ?? []) usernames.add(user.username);
  } else if (protocol !== "whatsapp" && username) {
    usernames.add(username);
  }
  const names = [...usernames].sort((a, b) => a.localeCompare(b));
  const measuredNames = new Set(users.map((user) => user.username));
  const unmeasured =
    protocol === "whatsapp"
      ? names.filter((name) => (!username || name === username) && !measuredNames.has(name))
      : [];
  const tableCount = selectedUsers.length + unmeasured.length;
  const missingMeasurement = protocol === "whatsapp" && !!username && !selectedUsers.length;
  const samples = Boolean(data?.series.length) && !missingMeasurement;
  const lostSelection =
    protocol === "whatsapp" &&
    !!data &&
    !!(directory || directoryError) &&
    !!username &&
    !usernames.has(username);
  if (lostSelection) setUsername("");
  const options = [
    { value: "", label: "All users" },
    ...names.map((user) => ({ value: user, label: user })),
  ];
  const statusTone =
    status === "collecting" ? "good" : status === "unavailable" ? "warn" : "default";
  const emptyTitle =
    status === "unconfigured"
      ? "Usage collection is not configured"
      : status === "unavailable"
        ? "Usage counters are unavailable"
        : missingMeasurement
          ? "No individual usage recorded in this period"
          : "No measured intervals in this window";
  return (
    <div className="proxy-usage">
      <ProxyPresence
        path={directoryPath}
        data={directory}
        error={directoryError}
        onRefresh={() => setDirectoryRevision((value) => value + 1)}
        protocol={protocol}
        historyUsers={users}
        period={days === "all" ? "All time" : days === 1 ? "Last 24h" : `Last ${days} days`}
        onTrend={(user) => {
          setUsername(user);
          timeline.current?.focus();
        }}
      />
      <div className="proxy-controls">
        <div>
          <h2 ref={timeline} tabIndex={-1}>
            Usage history
          </h2>
          {data && (
            <StatusBadge tone={error ? "warn" : statusTone}>
              {error ? "Last recorded data" : statusLabels[data.status]}
            </StatusBadge>
          )}
        </div>
        <div className="proxy-filters">
          <Select
            value={username}
            options={options}
            onChange={setUsername}
            label="Usage by user"
            leading={<UsersRound />}
            searchable
            size="sm"
          />
          <Segmented
            value={days}
            options={historyPeriods}
            onChange={setDays}
            label="History period"
          />
        </div>
      </div>
      {error && (
        <MonitorNote role="alert" tone="bad">
          {error}
        </MonitorNote>
      )}
      {protocol === "whatsapp" && (
        <div className="proxy-accounting-note">
          <p className="proxy-attribution">
            A connection is assigned to the sole signed-in account on its IP when it opens. The
            overall total also includes shared-IP traffic and earlier channel measurements.
          </p>
          {data?.shared && (
            <p className="proxy-shared-total">
              <b>Shared IPs</b>
              <span>{bytes(data.shared.bytes)} transferred</span>
              {data.shared.connections != null && (
                <span>{num(data.shared.connections)} connections</span>
              )}
            </p>
          )}
        </div>
      )}
      <MetricStrip label="Measured proxy usage" minCell={130}>
        <Metric
          label="Total transfer"
          value={samples && totals ? bytes(totals.bytes) : "—"}
          hint={username ? <bdi>{username}</bdi> : "All users"}
        />
        <Metric
          label="Connections"
          value={samples && totals ? displayCount(totals.connections) : "—"}
          hint={
            samples && totals?.connections === null ? "Counter unavailable" : "Connection starts"
          }
        />
        <Metric
          label="Peak concurrent"
          value={samples && totals ? num(totals.peakActive) : "—"}
          hint="At a recorded sample"
        />
        <Metric
          label={username ? "Last activity" : "Users with activity"}
          value={
            username
              ? selectedUsers[0]?.lastActivityAt
                ? dayStamp(selectedUsers[0].lastActivityAt)
                : "—"
              : samples
                ? num(activeUsers.length)
                : "—"
          }
          hint={username ? "Selected user" : "In this window"}
        />
      </MetricStrip>
      <div className="proxy-chart-grid">
        <MonitorPanel
          className="proxy-timeline"
          title={
            username ? (
              <>
                Activity over time · <bdi>{username}</bdi>
              </>
            ) : (
              "Activity over time"
            )
          }
          description={
            data
              ? data.bucketMs < dayMs
                ? "Hourly measurements"
                : data.bucketMs === dayMs
                  ? "Daily measurements · UTC"
                  : `${data.bucketMs / dayMs}-day intervals (UTC)`
              : undefined
          }
          extra={
            <Segmented
              value={view}
              options={[...metricViews]}
              onChange={setView}
              label="Chart metric"
            />
          }
        >
          {samples && data ? (
            <ProxyHistoryBars view={view} data={data} />
          ) : (
            <ProxyWaiting
              title={
                data ? emptyTitle : error ? "Usage history unavailable" : "Loading usage history…"
              }
            >
              {data &&
                (status === "unavailable"
                  ? "Recording resumes when the counters are reachable."
                  : status === "unconfigured"
                    ? "This router needs a per-user counter source."
                    : missingMeasurement
                      ? null
                      : "The first counter reading sets a baseline for subsequent usage.")}
            </ProxyWaiting>
          )}
          {data?.lastSampleAt != null && !missingMeasurement && (
            <div className="proxy-sample-note" aria-label="Recording coverage">
              <span>
                {data.series.length} {data.series.length === 1 ? "interval" : "intervals"} with
                samples
              </span>
              <span>
                Last sample{" "}
                <time dateTime={new Date(data.lastSampleAt).toISOString()}>
                  {stamp(data.lastSampleAt)}
                </time>
              </span>
              {data.firstSampleAt != null && (
                <span>
                  Recording since{" "}
                  <time dateTime={new Date(data.firstSampleAt).toISOString()}>
                    {stamp(data.firstSampleAt)}
                  </time>
                </span>
              )}
            </div>
          )}
        </MonitorPanel>
        <MonitorPanel
          className="proxy-ranking"
          title="Highest transfer"
          description="Traffic totals for the selected period"
          extra={
            <Segmented
              value={ranking}
              label="User distribution"
              onChange={setRanking}
              options={[
                { value: "rank", label: "Rank" },
                { value: "share", label: "Share" },
              ]}
            />
          }
        >
          {measuredUsers.length && ranking === "share" ? (
            <OpenVpnTreemap
              tiles={tiles}
              total={attributedTotal}
              metric="Transfer"
              formatValue={bytes}
              percent={(value, total) => Math.round((100 * value) / total)}
            />
          ) : measuredUsers.length ? (
            <TalkerBars
              items={measuredUsers.slice(0, 5).map((u) => ({
                key: u.username,
                label: u.username,
                description: accountStatus(u.username),
                value: bytes(u.bytes),
                pct: (100 * u.bytes) / measuredUsers[0].bytes,
                tone: "good",
                tip: {
                  title: u.username,
                  rows: [
                    { label: "Transfer", value: bytes(u.bytes) },
                    { label: "Connections", value: displayCount(u.connections) },
                    { label: "Account status", value: accountStatus(u.username) },
                  ],
                },
              }))}
            />
          ) : (
            <ProxyWaiting
              title={
                data
                  ? "No traffic attributed to individual users in this period"
                  : "Waiting for usage"
              }
            />
          )}
        </MonitorPanel>
      </div>
      <MonitorPanel
        title="Usage by user"
        extra={
          <span className="proxy-unit">
            <ChartNoAxesColumn aria-hidden="true" />
            {tableCount} {tableCount === 1 ? "user" : "users"}
          </span>
        }
        flush
      >
        {tableCount ? (
          <ScrollArea
            type="auto"
            orientation="both"
            viewportProps={{
              className: "proxy-table-wrap",
              tabIndex: 0,
              role: "region",
              "aria-label": "Per-user usage table",
            }}
          >
            <table className="proxy-table">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Account status</th>
                  <th>Total transfer</th>
                  <th>
                    <ArrowDownLeft />
                    Download
                  </th>
                  <th>
                    <ArrowUpRight />
                    Upload
                  </th>
                  <th>Connections</th>
                  <th>Peak concurrent</th>
                  <th>Last activity</th>
                  <th>
                    <span className="sr-only">Row actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {selectedUsers.map((user) => (
                  <RowMenu
                    key={user.username}
                    title={user.username}
                    sub={`${proxyNames[protocol]} usage`}
                    onOpen={() => setInspected(user.username)}
                    copies={[{ label: "Username", value: user.username }]}
                    opens={[
                      {
                        label: "Filter history by this user",
                        onSelect: () => setUsername(user.username),
                      },
                    ]}
                  >
                    <tr
                      tabIndex={0}
                      onClick={() => setInspected(user.username)}
                      onKeyDown={(event) => {
                        if (
                          event.target === event.currentTarget &&
                          (event.key === "Enter" || event.key === " ")
                        ) {
                          event.preventDefault();
                          setInspected(user.username);
                        }
                      }}
                    >
                      <th scope="row">
                        <button
                          type="button"
                          title={`Filter history for ${user.username}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            setUsername(user.username);
                          }}
                        >
                          <bdi>{user.username}</bdi>
                        </button>
                      </th>
                      <td>{accountStatus(user.username)}</td>
                      <td>{bytes(user.bytes)}</td>
                      <td>{user.downloadBytes == null ? "—" : bytes(user.downloadBytes)}</td>
                      <td>{user.uploadBytes == null ? "—" : bytes(user.uploadBytes)}</td>
                      <td>{displayCount(user.connections)}</td>
                      <td>{num(user.peakActive)}</td>
                      <td>{user.lastActivityAt == null ? "—" : stamp(user.lastActivityAt)}</td>
                      <td>
                        <RowMore />
                      </td>
                    </tr>
                  </RowMenu>
                ))}
                {unmeasured.map((name) => (
                  <tr key={name}>
                    <th scope="row">
                      <button
                        type="button"
                        title={`Filter history for ${name}`}
                        onClick={() => setUsername(name)}
                      >
                        <bdi>{name}</bdi>
                      </button>
                    </th>
                    <td>{accountStatus(name)}</td>
                    <td colSpan={7} className="text-muted-foreground">
                      No individual usage recorded in this period
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollArea>
        ) : (
          <ProxyWaiting
            title={
              username
                ? "No usage for this user in the selected window"
                : "No users recorded in this window"
            }
          />
        )}
      </MonitorPanel>
      {detail && (
        <RowDrawer
          open
          onClose={() => setInspected(null)}
          label={`Proxy usage for ${detail.username}`}
          title={<bdi>{detail.username}</bdi>}
          meta={`${proxyNames[protocol]} · ${device} · ${days === "all" ? "All time" : `Last ${days} ${days === 1 ? "day" : "days"}`}`}
        >
          <DetailList
            items={[
              { label: "Account status", value: accountStatus(detail.username) },
              { label: "Total transfer", value: bytes(detail.bytes) },
              {
                label: "Download",
                value:
                  detail.downloadBytes === null
                    ? "Counter unavailable"
                    : bytes(detail.downloadBytes),
              },
              {
                label: "Upload",
                value:
                  detail.uploadBytes === null ? "Counter unavailable" : bytes(detail.uploadBytes),
              },
              { label: "Connection starts", value: displayCount(detail.connections) },
              { label: "Peak concurrent connections", value: num(detail.peakActive) },
              {
                label: "Last activity",
                value:
                  detail.lastActivityAt === null
                    ? "No activity recorded"
                    : stamp(detail.lastActivityAt),
              },
            ]}
          />
        </RowDrawer>
      )}
    </div>
  );
}
