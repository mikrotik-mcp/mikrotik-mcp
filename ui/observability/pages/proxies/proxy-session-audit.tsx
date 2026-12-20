import { useEffect, useRef, useState } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { connectionDuration } from "../../../../src/core/openvpn-sessions-model";
import type { ProxySessionAuditPage } from "../../../../src/observability/proxy-session-store";
import type { ProxyProtocol } from "../../../../src/observability/proxy-usage-history";
import { CountryFlag } from "../../components/country-flag";
import { bytes } from "../../lib/format";
import { DetailList, RowDrawer, RowMenu, RowMore } from "../../kit";
import {
  MonitorButton,
  MonitorNote,
  MonitorPanel,
  StatusBadge,
} from "../../components/monitoring-ui";
import { useProxyRead } from "./proxy-board";
import { ProxyWaiting } from "./proxy-overview";

const pageSize = 50;
const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
const statusMessage = {
  waiting: "Waiting for the relay’s first session audit sample.",
  unavailable: "The latest session audit sample is unavailable.",
  unsupported: "The configured relay does not provide per-connection audit records.",
  unconfigured: "Session auditing is not configured for this router and protocol.",
} as const;
const stateLabel = {
  active: "Connected",
  closed: "Closed",
  interrupted: "Interrupted",
  unknown: "Unknown",
} as const;
type AuditRow = ProxySessionAuditPage["rows"][number];
function sessionDuration(row: AuditRow) {
  const seconds = ((row.endedAt ?? row.lastSeenAt) - row.startedAt) / 1000;
  const prefix = row.state === "unknown" || row.state === "interrupted" ? "At least " : "";
  return prefix + connectionDuration(seconds);
}
function SessionLocation({ row }: { row: AuditRow }) {
  const { location, locationPending } = row;
  const place = [location?.city, location?.country].filter(Boolean).join(", ");
  return (
    <span className="proxy-session-location">
      {location?.countryCode && <CountryFlag code={location.countryCode} />}
      {place ||
        (!location?.countryCode &&
          (locationPending ? "Looking up location…" : "Location unavailable"))}
    </span>
  );
}

export function ProxySessionAudit({
  device,
  protocol,
}: {
  device: string;
  protocol: ProxyProtocol;
}) {
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const retriedPage = useRef("");
  const query = new URLSearchParams({
    device,
    protocol,
    limit: String(pageSize),
    offset: String(offset),
  });
  const pageUrl = `/api/proxy-sessions?${query}`;
  const { data, error } = useProxyRead<ProxySessionAuditPage>(pageUrl, revision, 15_000, {
    retainOnError: false,
    onFailure: () => setSelectedId(null),
  });
  const pendingLocation = data?.rows.some((row) => row.locationPending);
  useEffect(() => {
    if (!pendingLocation || retriedPage.current === pageUrl) return;
    const timer = setTimeout(() => {
      retriedPage.current = pageUrl;
      setRevision((n) => n + 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [pageUrl, pendingLocation]);
  const message = data && data.status !== "collecting" ? statusMessage[data.status] : null;
  const selected = data?.rows.find((row) => row.id === selectedId);
  const unnamed = protocol === "whatsapp" ? "Shared IP" : "Unknown user";
  return (
    <MonitorPanel
      title="Session audit"
      description="One row per connection. Transfer is measured from the client’s perspective. IP locations are approximate."
      extra={
        <MonitorButton size="sm" onClick={() => setRevision((n) => n + 1)}>
          Refresh
        </MonitorButton>
      }
    >
      {error && (
        <MonitorNote tone="bad" role="alert">
          {error}
        </MonitorNote>
      )}
      {!data && !error && <ProxyWaiting title="Loading session records…" />}
      {message && (
        <MonitorNote tone="warn" role="status">
          {message}
        </MonitorNote>
      )}
      {data && data.rows.length > 0 && (
        <ScrollArea
          orientation="both"
          type="auto"
          viewportProps={{
            className: "proxy-table-wrap",
            tabIndex: 0,
            role: "region",
            "aria-label": "Session audit table",
          }}
        >
          <table className="proxy-table proxy-session-table">
            <thead>
              <tr>
                <th scope="col">User</th>
                <th scope="col">Source IP</th>
                <th scope="col">Location</th>
                <th scope="col">Connected at</th>
                <th scope="col">Status</th>
                <th scope="col">Duration</th>
                <th scope="col">Download</th>
                <th scope="col">Upload</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => {
                const endpoint = row.endedAt ?? row.lastSeenAt;
                const duration = sessionDuration(row);
                const partial = row.state === "unknown" || row.state === "interrupted";
                const username = row.username ?? unnamed;
                return (
                  <RowMenu
                    key={row.id}
                    title={username}
                    sub={row.sourceIp}
                    onOpen={() => setSelectedId(row.id)}
                    cells={{
                      user: { value: username },
                      ip: { value: row.sourceIp, kind: "ip" },
                      started: { value: timestamp.format(row.startedAt), kind: "time" },
                      duration: { value: duration, kind: "duration" },
                    }}
                    copies={[
                      { label: "Source IP", value: row.sourceIp },
                      { label: "Session ID", value: row.id },
                    ]}
                  >
                    <tr
                      tabIndex={0}
                      data-selected={selectedId === row.id || undefined}
                      onClick={() => setSelectedId(row.id)}
                      onKeyDown={(event) => {
                        if (
                          event.target !== event.currentTarget ||
                          (event.key !== "Enter" && event.key !== " ")
                        )
                          return;
                        event.preventDefault();
                        setSelectedId(row.id);
                      }}
                    >
                      <th scope="row" data-col="user">
                        <bdi>{username}</bdi>
                      </th>
                      <td data-col="ip">
                        <bdi dir="ltr">{row.sourceIp}</bdi>
                      </td>
                      <td>
                        <SessionLocation row={row} />
                      </td>
                      <td data-col="started">
                        <time dateTime={new Date(row.startedAt).toISOString()}>
                          {timestamp.format(row.startedAt)}
                        </time>
                      </td>
                      <td>
                        <StatusBadge
                          tone={row.state === "active" ? "good" : partial ? "warn" : "default"}
                        >
                          {stateLabel[row.state]}
                        </StatusBadge>
                      </td>
                      <td
                        data-col="duration"
                        title={`${row.endedAt == null ? "Last observed" : "Ended"} ${timestamp.format(endpoint)}`}
                      >
                        {duration}
                      </td>
                      <td data-col="download">{bytes(row.downloadBytes)}</td>
                      <td data-col="upload">{bytes(row.uploadBytes)}</td>
                      <td>
                        <RowMore />
                      </td>
                    </tr>
                  </RowMenu>
                );
              })}
            </tbody>
          </table>
        </ScrollArea>
      )}
      {data && !data.rows.length && !message && (
        <ProxyWaiting title={offset ? "No records on this page" : "No sessions recorded yet"} />
      )}
      {data && (
        <div className="proxy-audit-footer">
          {data.sampledAt != null && (
            <span>
              Last sample{" "}
              <time dateTime={new Date(data.sampledAt).toISOString()}>
                {timestamp.format(data.sampledAt)}
              </time>
            </span>
          )}
          {(data.total > pageSize || offset > 0) && (
            <nav aria-label="Session audit pages">
              <span>
                {data.rows.length
                  ? `${offset + 1}–${offset + data.rows.length} of ${data.total}`
                  : `${data.total} sessions`}
              </span>
              <MonitorButton
                size="sm"
                disabled={offset === 0}
                onClick={() => setOffset((n) => Math.max(0, n - pageSize))}
              >
                Previous
              </MonitorButton>
              <MonitorButton
                size="sm"
                disabled={offset + pageSize >= data.total}
                onClick={() => setOffset((n) => n + pageSize)}
              >
                Next
              </MonitorButton>
            </nav>
          )}
        </div>
      )}
      {selected && (
        <RowDrawer
          open
          onClose={() => setSelectedId(null)}
          label="Connection details"
          title={<bdi>{selected.username ?? unnamed}</bdi>}
          meta={<bdi dir="ltr">{selected.sourceIp}</bdi>}
          rowKey={selected.id}
          storageKey="proxy-session-audit"
        >
          <DetailList
            items={[
              { label: "Status", value: stateLabel[selected.state] },
              { label: "Location", value: <SessionLocation row={selected} /> },
              { label: "Connected at", value: timestamp.format(selected.startedAt) },
              { label: "Last observed", value: timestamp.format(selected.lastSeenAt) },
              ...(selected.endedAt != null
                ? [{ label: "Ended at", value: timestamp.format(selected.endedAt) }]
                : []),
              { label: "Duration", value: sessionDuration(selected), mono: true },
              {
                label: "Download",
                value: `${selected.downloadBytes.toLocaleString()} B`,
                mono: true,
              },
              { label: "Upload", value: `${selected.uploadBytes.toLocaleString()} B`, mono: true },
              { label: "Session ID", value: selected.id, mono: true },
            ]}
          />
        </RowDrawer>
      )}
    </MonitorPanel>
  );
}
