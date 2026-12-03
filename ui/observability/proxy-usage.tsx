import { useState } from "react";
import { ArrowDownLeft, ArrowUpRight, ChartNoAxesColumn, UsersRound } from "lucide-react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import type { ProxyProtocol, ProxyUsageHistory } from "../../src/observability/proxy-usage-history";
import { TalkerBars } from "./clients-charts";
import { bytes, num } from "./format";
import { DetailList, RowDrawer, RowMenu, RowMore, Select } from "./kit";
import {
  Metric,
  MetricStrip,
  MonitorNote,
  MonitorPanel,
  Segmented,
  StatusBadge,
} from "./monitoring-ui";
import { useProxyRead } from "./proxy-board";
import { ProxyWaiting } from "./proxy-overview";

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
  uploadBytes: { label: "Upload", color: "var(--warning)" },
  bytes: { label: "Transfer", color: "var(--proxy-accent)" },
  connections: { label: "Connections", color: "var(--proxy-accent)" },
  peakActive: { label: "Peak concurrent", color: "var(--chart-4)" },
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
  data: Pick<ProxyUsageHistory, "from" | "to" | "bucketMs" | "series" | "totals">;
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
    to - from <= dayMs ? clockStamp(t) : dayStamp(t, to - from >= 365 * dayMs);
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

export function ProxyUsage({ protocol, device }: { protocol: ProxyProtocol; device: string }) {
  const [days, setDays] = useState<HistoryPeriod>(7);
  const [username, setUsername] = useState("");
  const [inspected, setInspected] = useState<string | null>(null);
  const [view, setView] = useState<MetricView>("traffic");
  const params = new URLSearchParams({ device, protocol, days: String(days) });
  if (username) params.set("username", username);
  const { data, error } = useProxyRead<ProxyUsageHistory>(`/api/proxy-usage?${params}`, 0, 30_000);
  const totals = data?.totals;
  const users = [...(data?.users ?? [])].sort(
    (a, b) => b.bytes - a.bytes || a.username.localeCompare(b.username),
  );
  const activeUsers = users.filter((u) => u.bytes || u.connections || u.peakActive);
  const selectedUsers = username ? users.filter((u) => u.username === username) : users;
  const detail = selectedUsers.find((user) => user.username === inspected);
  const samples = Boolean(data?.series.length);
  const status = data?.status;
  const options = [
    { value: "", label: "All users" },
    ...users.map((u) => ({ value: u.username, label: u.username })),
  ];
  if (username && !users.some((u) => u.username === username))
    options.push({ value: username, label: username });
  const statusTone =
    status === "collecting" ? "good" : status === "unavailable" ? "warn" : "default";
  const emptyTitle =
    status === "unconfigured"
      ? "Usage collection is not configured"
      : status === "unavailable"
        ? "Usage counters are unavailable"
        : "No measured intervals in this window";
  return (
    <div className="proxy-usage">
      <div className="proxy-controls">
        <div>
          <h2>Usage history</h2>
          {data && <StatusBadge tone={statusTone}>{statusLabels[data.status]}</StatusBadge>}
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
          label={username ? "Last activity" : "Active users"}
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
          title="Activity over time"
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
                    : "The first counter reading sets a baseline for subsequent usage.")}
            </ProxyWaiting>
          )}
          {data?.lastSampleAt != null && (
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
          description="Across all users in this window"
        >
          {activeUsers.some((u) => u.bytes > 0) ? (
            <TalkerBars
              items={activeUsers
                .filter((u) => u.bytes > 0)
                .slice(0, 5)
                .map((u) => ({
                  key: u.username,
                  label: u.username,
                  value: bytes(u.bytes),
                  pct: (100 * u.bytes) / activeUsers[0].bytes,
                  tone: "good",
                  tip: {
                    title: u.username,
                    rows: [
                      { label: "Transfer", value: bytes(u.bytes) },
                      { label: "Connections", value: displayCount(u.connections) },
                    ],
                  },
                }))}
            />
          ) : (
            <ProxyWaiting title={data ? "No user traffic recorded" : "Waiting for usage"} />
          )}
        </MonitorPanel>
      </div>
      <MonitorPanel
        title="Usage by user"
        extra={
          <span className="proxy-unit">
            <ChartNoAxesColumn aria-hidden="true" />
            {selectedUsers.length} {selectedUsers.length === 1 ? "user" : "users"}
          </span>
        }
        flush
      >
        {selectedUsers.length ? (
          <div
            className="proxy-table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Per-user usage table"
          >
            <table className="proxy-table">
              <thead>
                <tr>
                  <th>User</th>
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
                    sub={protocol === "mtproxy" ? "Telegram MTProxy usage" : "SOCKS5 usage"}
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
              </tbody>
            </table>
          </div>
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
          meta={`${protocol === "mtproxy" ? "Telegram MTProxy" : "SOCKS5"} · ${device} · ${days === "all" ? "All time" : `Last ${days} ${days === 1 ? "day" : "days"}`}`}
        >
          <DetailList
            items={[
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
