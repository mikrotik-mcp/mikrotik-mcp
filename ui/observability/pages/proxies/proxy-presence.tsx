import { useRef, useState } from "react";
import { ChartNoAxesCombined, Radio, Unplug, UserRound } from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { ProxyClientDirectory } from "../../../../src/observability/proxy-clients";
import type {
  ProxyProtocol,
  ProxyUsageHistory,
} from "../../../../src/observability/proxy-usage-history";
import { postJson } from "../../services/api";
import { bytes, num } from "../../lib/format";
import { SearchInput } from "../../kit";
import {
  MonitorButton,
  MonitorDialog,
  MonitorNote,
  MonitorPanel,
  Segmented,
  StatusBadge,
  Ticker,
  useStaggerIn,
} from "../../components/monitoring-ui";
import { DirectoryStatus } from "../clients/directory-status";
import { OpenVpnRadar } from "../openvpn/openvpn-graphics";
import { ProxyWaiting } from "./proxy-overview";

export const proxyNames = { socks5: "SOCKS5", mtproxy: "Telegram MTProxy", whatsapp: "WhatsApp" };
const hubNames = { socks5: "SOCKS", mtproxy: "MT", whatsapp: "WA" };
type Filter = "online" | "eligible" | "all";
const count = (value: number) => num(Math.round(value));

function emptyDirectory(
  data: ProxyClientDirectory | undefined,
  readError: string | undefined,
  filter: Filter,
  query: string,
) {
  if (readError) return "Directory unavailable";
  if (!data) return "Loading users…";
  if (!data.configured) return "User monitoring is not configured";
  if (filter === "online" && data.onlineAsOf == null) return "Awaiting live account data";
  if (filter === "eligible" && !data.eligibilityAvailable) return "Access information unavailable";
  if (query) return "No matching accounts";
  if (filter === "eligible") return "No accounts with access";
  if (filter === "all") return "No accounts reported";
  return data.sharedActive ? "No individually attributed connections" : "No users connected";
}

export function ProxyPresence({
  protocol,
  path,
  data,
  error,
  onRefresh,
  historyUsers,
  period,
  onTrend,
}: {
  protocol: ProxyProtocol;
  path: string;
  data?: ProxyClientDirectory;
  error?: string;
  onRefresh: () => void;
  historyUsers: ProxyUsageHistory["users"];
  period: string;
  onTrend: (username: string) => void;
}) {
  const [filter, setFilter] = useState<Filter>(protocol === "whatsapp" ? "all" : "online");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(12);
  const [target, setTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [writeError, setWriteError] = useState("");
  const [confirmed, setConfirmed] = useState<{ username: string; sample: number | null } | null>(
    null,
  );
  const lock = useRef(false);
  const list = useRef<HTMLUListElement>(null);
  const directoryFilters = useRef<HTMLDivElement>(null);
  if (error && (target !== null || confirmed !== null || writeError)) {
    setTarget(null);
    setConfirmed(null);
    setWriteError("");
  }
  const accounts = data?.users ?? [];
  const online = accounts
    .filter((user) => (user.active ?? 0) > 0)
    .sort((a, b) => b.active! - a.active! || a.username.localeCompare(b.username));
  const eligible = accounts.filter((user) => user.eligible === true);
  const sampled = data?.onlineAsOf != null && !error;
  const sharedActive = data?.sharedActive ?? 0;
  const sessionCount = online.reduce((sum, user) => sum + (user.active ?? 0), sharedActive);
  const query = search.trim().toLowerCase();
  const rows = (
    filter === "online" ? (sampled ? online : []) : filter === "eligible" ? eligible : accounts
  ).filter((user) => user.username.toLowerCase().includes(query));
  const traffic = new Map(historyUsers.map((user) => [user.username, user.bytes]));
  const snapshot = data?.onlineAsOf;
  const canKick = (user: ProxyClientDirectory["users"][number]) =>
    sampled &&
    data?.canDisconnect &&
    user.canDisconnect &&
    !(confirmed && confirmed.username === user.username && confirmed.sample === snapshot);
  const targetRow = accounts.find((user) => user.username === target);
  useStaggerIn(list, ":scope > li:nth-child(-n + 8)", `${filter}/${rows.length > 0}`);

  async function disconnect() {
    if (!targetRow || !canKick(targetRow) || lock.current) return;
    lock.current = true;
    setBusy(true);
    setWriteError("");
    try {
      const result = await postJson<{ ok?: boolean; error?: string }>(path, {
        username: targetRow.username,
      });
      if (result.ok !== true)
        throw new Error(result.error || "The relay could not confirm the disconnect.");
      setConfirmed({ username: targetRow.username, sample: snapshot ?? null });
      setTarget(null);
      onRefresh();
    } catch (reason) {
      setWriteError(
        reason instanceof Error ? reason.message : "The disconnect could not be confirmed.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="proxy-presence">
      <MonitorPanel
        title="Live connections"
        className="proxy-live"
        extra={
          <StatusBadge tone={sampled ? "good" : "default"} pulse={sampled && sessionCount > 0}>
            {sampled ? "Sampled" : error ? "Unavailable" : data ? "Awaiting sample" : "Loading"}
          </StatusBadge>
        }
      >
        <div className="proxy-live-counts">
          <div>
            <strong>{sampled ? <Ticker value={online.length} format={count} /> : "—"}</strong>
            <span>Users online</span>
          </div>
          <div>
            <strong>{sampled ? <Ticker value={sessionCount} format={count} /> : "—"}</strong>
            <span>Connections</span>
          </div>
          <div>
            <strong>
              {data?.eligibilityAvailable && !error ? (
                <Ticker value={eligible.length} format={count} />
              ) : (
                "—"
              )}
            </strong>
            <span>With access</span>
          </div>
        </div>
        {sampled && (
          <OpenVpnRadar
            hub={hubNames[protocol]}
            protocol={proxyNames[protocol]}
            showCounterStatus={false}
            nodes={online.map((user) => ({
              label: user.username,
              sessions: user.active!,
              status: "ok",
            }))}
          />
        )}
        <p className="proxy-live-stamp">
          <Radio aria-hidden="true" />
          {snapshot != null ? (
            <>
              <span>Last sample</span>{" "}
              <time dateTime={new Date(snapshot).toISOString()}>
                {new Date(snapshot).toLocaleTimeString()}
              </time>
            </>
          ) : data?.configured === false ? (
            "Live monitoring is not configured"
          ) : (
            "Waiting for a connection sample"
          )}
        </p>
        {sharedActive > 0 && sampled && (
          <p className="proxy-attribution">
            {num(sharedActive)} connections share an authorized IP across accounts.
          </p>
        )}
        {sampled && online.length > 0 && (
          <MonitorButton
            size="sm"
            onClick={() => {
              setFilter("online");
              setSearch("");
              setLimit(12);
              directoryFilters.current?.querySelector("button")?.focus();
            }}
          >
            View connected users
          </MonitorButton>
        )}
      </MonitorPanel>
      <MonitorPanel
        className="proxy-directory"
        title="User directory"
        extra={
          <SearchInput
            size="sm"
            label="Search proxy users"
            placeholder="Find a user…"
            value={search}
            onChange={(value) => {
              setSearch(value);
              setLimit(12);
            }}
          />
        }
      >
        <div ref={directoryFilters}>
          <Segmented
            label="Users to display"
            value={filter}
            options={[
              { value: "online", label: "Connected" },
              { value: "eligible", label: "With access" },
              { value: "all", label: "All listed" },
            ]}
            onChange={(next) => {
              setFilter(next);
              setLimit(12);
            }}
          />
        </div>
        {data &&
          (filter === "online" ? sampled : filter !== "eligible" || data.eligibilityAvailable) && (
            <DirectoryStatus
              matches={rows.length}
              total={accounts.length}
              noun="accounts"
              onReset={
                search || filter !== "all"
                  ? () => {
                      setSearch("");
                      setFilter("all");
                      setLimit(12);
                    }
                  : undefined
              }
            />
          )}
        {error && (
          <MonitorNote tone="warn" role="alert">
            {error}
          </MonitorNote>
        )}
        {data && !data.eligibilityAvailable && !error && (
          <p className="proxy-attribution">RADIUS access information is unavailable.</p>
        )}
        {data && confirmed && (
          <MonitorNote role="status">
            Disconnect confirmed for <bdi>{confirmed.username}</bdi>.
            {confirmed.sample === snapshot && " Waiting for the next connection sample."}
          </MonitorNote>
        )}
        {rows.length ? (
          <ScrollArea
            type="auto"
            className="proxy-directory-scroll"
            viewportProps={{ tabIndex: 0, role: "region", "aria-label": "User directory list" }}
          >
            <ul className="proxy-client-list" ref={list} aria-label="Proxy users">
              {rows.slice(0, limit).map((user) => {
                const amount = traffic.get(user.username);
                const active = sampled ? user.active : null;
                return (
                  <li key={user.username} data-online={active != null && active > 0}>
                    <span className="proxy-user-symbol" aria-hidden="true">
                      <UserRound />
                    </span>
                    <div className="proxy-user-info">
                      <bdi>{user.username}</bdi>
                      <span>
                        {active == null
                          ? "Activity unknown"
                          : active > 0
                            ? `${num(active)} active ${active === 1 ? "connection" : "connections"}`
                            : "Offline"}
                        {" · "}
                        {user.inRadius === false
                          ? "Historical account"
                          : user.eligible === true
                            ? "Access granted"
                            : user.eligible === false
                              ? "Access disabled"
                              : "Access unknown"}
                      </span>
                      {protocol === "whatsapp" && active != null && active > 0 && (
                        <span>
                          {user.recentBytes == null
                            ? "Awaiting a transfer sample"
                            : `${bytes(user.recentBytes)} transferred since the previous sample`}
                        </span>
                      )}
                    </div>
                    <div className="proxy-user-traffic">
                      <b>{amount == null ? "—" : bytes(amount)}</b>
                      <small>{period}</small>
                    </div>
                    <MonitorButton
                      size="sm"
                      variant="ghost"
                      className="proxy-row-icon"
                      icon={<ChartNoAxesCombined />}
                      aria-label={`View usage for ${user.username}`}
                      title="View usage"
                      onClick={() => onTrend(user.username)}
                    />
                    {user.canDisconnect && (
                      <MonitorButton
                        size="sm"
                        variant="ghost"
                        className="proxy-row-icon proxy-kick"
                        icon={<Unplug />}
                        disabled={!canKick(user) || busy}
                        aria-label={`Disconnect ${user.username}`}
                        title="Disconnect"
                        onClick={() => {
                          setWriteError("");
                          setTarget(user.username);
                        }}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </ScrollArea>
        ) : (
          <ProxyWaiting title={emptyDirectory(data, error, filter, query)} />
        )}
        {rows.length > limit && (
          <MonitorButton size="sm" onClick={() => setLimit((n) => n + 24)}>
            Show more users ({num(rows.length - limit)})
          </MonitorButton>
        )}
      </MonitorPanel>
      {data && target !== null && (
        <MonitorDialog
          open
          confirm
          title={`Disconnect ${target}?`}
          eyebrow={proxyNames[protocol]}
          description={
            protocol === "whatsapp"
              ? "This ends this account’s portal leases. The user can sign in again. Connections on an IP shared with another authorized account can continue."
              : "This closes the user’s connections to this relay. Their existing credentials can reconnect."
          }
          closeDisabled={busy}
          onOpenChange={(open) => {
            if (!open && !busy) setTarget(null);
          }}
          footer={
            <>
              <MonitorButton disabled={busy} onClick={() => setTarget(null)}>
                Cancel
              </MonitorButton>
              <MonitorButton
                variant="danger"
                disabled={busy || !targetRow || !canKick(targetRow)}
                onClick={() => void disconnect()}
              >
                {busy ? "Disconnecting…" : "Disconnect user"}
              </MonitorButton>
            </>
          }
        >
          {writeError && (
            <MonitorNote role="alert" tone="bad">
              {writeError}
            </MonitorNote>
          )}
        </MonitorDialog>
      )}
    </div>
  );
}
