import { displayDateTime } from "../../lib/display-date";
import { useEffect, useId, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { api, postJson } from "../../services/api";
import { DateTimePicker, Field, Select, TextInput } from "../../kit";
import {
  MonitorButton,
  MonitorDialog,
  MonitorEmpty,
  MonitorNote,
  MonitorPanel,
  StatusBadge,
} from "../../components/monitoring-ui";
import { useProxyRead } from "./proxy-board";
import { TelegramConnectionReceipt, telegramConnection } from "../alerts/telegram-connection";
import type { TelegramConnection } from "../alerts/telegram-connection";
import { useNow } from "../../hooks/use-now";

interface MtUser {
  username: string;
  enabled: boolean;
  expiresAt: string | null;
}
interface Inventory {
  configured: boolean;
  users: MtUser[];
  maxCredentialHours?: number;
  sync?: {
    intervalSeconds: number;
    status: "waiting" | "checking" | "ok" | "restricted" | "error";
    lastCheckedAt: string | null;
    revoked: number;
    recentRevocations?: { username: string; accountStatus: "disabled" | "deleted"; at: string }[];
    disabled: number;
    deleted: number;
  };
  canIssue: boolean;
  canUpdate: boolean;
  canRotate: boolean;
  canRevoke: boolean;
}
type Action = "issue" | "rotate" | "expiry" | "revoke";
const titles: Record<Action, string> = {
  issue: "Issue personal link",
  rotate: "Rotate secret",
  expiry: "Change expiry",
  revoke: "Revoke access",
};
const hour = 3_600_000;

interface AccountDirectory {
  available: boolean;
  rows: { name?: string; disabled?: string; flags?: string }[];
}

export function RadiusMtproxyAccess({ device }: { device: string }) {
  const [revision, setRevision] = useState(0);
  const path = (action: string) => `/api/mtproxy/${action}?device=${encodeURIComponent(device)}`;
  const { data, error: loadError } = useProxyRead<Inventory>(path("users"), revision, 30_000);
  const [action, setAction] = useState<Action | null>(null);
  const [username, setUsername] = useState("");
  const [expires, setExpires] = useState<Date>();
  const [receipt, setReceipt] = useState<{
    username: string;
    connections: TelegramConnection[];
  } | null>(null);
  const [accounts, setAccounts] = useState<AccountDirectory | null>(null);
  const [directoryError, setDirectoryError] = useState("");
  useEffect(() => {
    if (action !== "issue") return;
    const controller = new AbortController();
    void api<AccountDirectory>(
      `/api/aaa/list/um-users?device=${encodeURIComponent(device)}`,
      controller.signal,
    )
      .then((result) => {
        if (!controller.signal.aborted) setAccounts(result);
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          setDirectoryError(
            cause instanceof Error ? cause.message : "Could not read User Manager accounts.",
          );
      });
    return () => controller.abort();
  }, [action, device]);
  const issued = new Set(data?.users.map((user) => user.username));
  const options = (accounts?.rows ?? [])
    .flatMap((account) => {
      if (!account.name) return [];
      const name = account.name;
      const unavailable =
        account.flags?.includes("X") || ["yes", "true"].includes(account.disabled ?? "");
      const reason = unavailable
        ? "RADIUS account disabled"
        : issued.has(name)
          ? "Link already issued"
          : new TextEncoder().encode(name).length > 35 || /[\p{Cc}]/u.test(name)
            ? "Unsupported MTProxy username"
            : undefined;
      return [{ value: name, label: name, description: reason, disabled: !!reason }];
    })
    .sort((a, b) => a.label.localeCompare(b.label));
  const eligible =
    action !== "issue" ||
    !!directoryError ||
    options.some((account) => account.value === username && !account.disabled);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const expiryId = useId();
  const now = useNow(30_000);
  const maxHours = data?.maxCredentialHours ?? 24;
  const lifetime = maxHours * hour;
  const needsDate = action === "issue" || action === "expiry";
  function edit(next: Action, user?: MtUser) {
    setError("");
    setNotice("");
    setAccounts(null);
    setDirectoryError("");
    setUsername(user?.username ?? "");
    const existing = user?.expiresAt ? Date.parse(user.expiresAt) : Number.NaN;
    const currentTime = Date.now();
    const suggested =
      Math.floor((currentTime + Math.min(lifetime / 2, 12 * hour)) / 60_000) * 60_000;
    setExpires(
      new Date(existing > currentTime && existing < currentTime + lifetime ? existing : suggested),
    );
    setAction(next);
  }
  async function save() {
    if (!action || lock.current || !username.trim() || !eligible) return;
    if (
      needsDate &&
      (!expires || !(expires.getTime() > Date.now() && expires.getTime() <= Date.now() + lifetime))
    ) {
      setError(`Choose a future expiry within the next ${maxHours} hours.`);
      return;
    }
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await postJson<{
        ok?: boolean;
        pending?: boolean;
        links?: string[];
        error?: string;
      }>(path(action), {
        username,
        ...(needsDate && expires ? { expiresAt: expires.toISOString() } : {}),
      });
      if (!result.ok || result.error)
        throw new Error(result.error || "The change could not be confirmed.");
      const connections = (result.links ?? []).flatMap((link) => telegramConnection(link) ?? []);
      if ((action === "issue" || action === "rotate") && connections.length)
        setReceipt({ username, connections });
      setNotice(
        result.pending
          ? "Change saved. Application to the proxy is pending."
          : `Updated access for ${username}.`,
      );
      setAction(null);
      setRevision((n) => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to update access.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="grid min-w-0 gap-5">
      {loadError && (
        <MonitorNote tone="bad" role="alert">
          {loadError}
        </MonitorNote>
      )}
      {notice && <MonitorNote role="status">{notice}</MonitorNote>}
      <MonitorPanel
        title="MTProxy personal links"
        description="User Manager approves issuance, rotation and renewal. To withdraw a link before it expires, revoke it here."
        extra={
          <MonitorButton
            variant="primary"
            icon={<Plus />}
            disabled={!data?.configured || !data.canIssue || !!loadError}
            onClick={() => edit("issue")}
          >
            Issue link
          </MonitorButton>
        }
      >
        {!data ? (
          <MonitorEmpty
            compact
            title={loadError ? "Inventory unavailable" : "Reading personal links…"}
          />
        ) : !data.configured ? (
          <MonitorEmpty compact title="MTProxy is not configured on this router" />
        ) : data.users.length === 0 ? (
          <MonitorEmpty compact title="No personal links issued" />
        ) : (
          <ScrollArea
            type="auto"
            className="aaa-access-list"
            viewportProps={{ tabIndex: 0, role: "region", "aria-label": "MTProxy personal links" }}
          >
            <div className="divide-y divide-border">
              {data.users.map((user) => {
                const expired = user.expiresAt !== null && Date.parse(user.expiresAt) <= now;
                return (
                  <div
                    key={user.username}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div className="min-w-0">
                      <strong className="break-all">{user.username}</strong>
                      <p className="text-sm text-muted-foreground">
                        {user.expiresAt
                          ? `Expires ${displayDateTime(new Date(user.expiresAt))}`
                          : "No expiry recorded"}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone={user.enabled && !expired ? "good" : "default"}>
                        {expired ? "Expired" : user.enabled ? "Enabled" : "Disabled"}
                      </StatusBadge>
                      <MonitorButton
                        size="sm"
                        disabled={!data.canUpdate || !!loadError}
                        onClick={() => edit("expiry", user)}
                      >
                        Change expiry
                      </MonitorButton>
                      <MonitorButton
                        size="sm"
                        disabled={!data.canRotate || !!loadError}
                        onClick={() => edit("rotate", user)}
                      >
                        Rotate secret
                      </MonitorButton>
                      <MonitorButton
                        size="sm"
                        variant="danger"
                        disabled={!data.canRevoke || !!loadError}
                        onClick={() => edit("revoke", user)}
                      >
                        Revoke
                      </MonitorButton>
                    </div>
                  </div>
                );
              })}
            </div>
          </ScrollArea>
        )}
      </MonitorPanel>
      {data?.configured && data.sync && (
        <MonitorPanel
          title="User Manager synchronization"
          description={`While the dashboard is running, it checks for disabled and deleted accounts every ${data.sync.intervalSeconds} seconds.`}
          extra={
            <StatusBadge
              tone={
                data.sync.status === "ok"
                  ? "good"
                  : data.sync.status === "error" || data.sync.status === "restricted"
                    ? "warn"
                    : "default"
              }
            >
              {data.sync.status}
            </StatusBadge>
          }
        >
          <p>
            Last check{" "}
            {data.sync.lastCheckedAt
              ? displayDateTime(new Date(data.sync.lastCheckedAt))
              : "pending"}
          </p>
          {data.sync.lastCheckedAt && (
            <p className="text-sm text-muted-foreground">
              {data.sync.revoked} revoked · {data.sync.disabled} disabled accounts ·{" "}
              {data.sync.deleted} deleted accounts
            </p>
          )}
          {!!data.sync.recentRevocations?.length && (
            <details className="mt-3">
              <summary className="cursor-pointer text-sm">Recent automatic revocations</summary>
              <ScrollArea
                type="auto"
                className="aaa-access-list"
                viewportProps={{
                  tabIndex: 0,
                  role: "region",
                  "aria-label": "Recent automatic revocations",
                }}
              >
                <ul className="mt-2 grid gap-2">
                  {data.sync.recentRevocations.map((item) => (
                    <li
                      key={`${item.username}-${item.at}`}
                      className="flex flex-wrap justify-between gap-2 text-sm"
                    >
                      <strong>{item.username}</strong>
                      <span>Account {item.accountStatus}</span>
                      <time dateTime={item.at}>{displayDateTime(new Date(item.at))}</time>
                    </li>
                  ))}
                </ul>
              </ScrollArea>
            </details>
          )}
        </MonitorPanel>
      )}
      {action && (
        <MonitorDialog
          open
          title={titles[action]}
          onOpenChange={(open) => {
            if (!open && !busy) setAction(null);
          }}
          closeDisabled={busy}
          confirm={action === "revoke" || action === "rotate"}
          description={
            action === "issue"
              ? "Choose the User Manager account that will own this Telegram link."
              : action === "rotate"
                ? `Replace the current link for ${username}. Give the new link to this user.`
                : action === "revoke"
                  ? `Remove the personal proxy credential for ${username}.`
                  : `Set the expiry for ${username}.`
          }
        >
          <form
            className="monitor-dialog-body grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            {action === "issue" && (
              <Field
                label="User Manager username"
                help={
                  directoryError
                    ? `${directoryError} Enter the exact username to verify it on issuance.`
                    : accounts && !accounts.available
                      ? "User Manager is unavailable on this router."
                      : undefined
                }
              >
                {directoryError ? (
                  <TextInput value={username} required autoComplete="off" onChange={setUsername} />
                ) : (
                  <Select
                    label="User Manager username"
                    placeholder={accounts ? "Choose an account" : "Loading accounts…"}
                    options={options}
                    value={username}
                    onChange={setUsername}
                    disabled={!accounts?.available || busy}
                    loading={!accounts}
                    searchable
                    searchPlaceholder="Search usernames"
                    emptyText="No matching User Manager accounts"
                  />
                )}
              </Field>
            )}
            {needsDate && (
              <Field
                label="Expires at"
                id={expiryId}
                help={`Local time. Maximum lifetime on this router is ${maxHours} hours.`}
              >
                <DateTimePicker
                  label="Expires at"
                  id={expiryId}
                  value={expires}
                  onChange={setExpires}
                  min={new Date(now)}
                  max={new Date(now + lifetime)}
                />
              </Field>
            )}
            {error && (
              <MonitorNote tone="bad" role="alert">
                {error}
              </MonitorNote>
            )}
            <div className="flex justify-end gap-2">
              <MonitorButton disabled={busy} onClick={() => setAction(null)}>
                Cancel
              </MonitorButton>
              <MonitorButton
                type="submit"
                variant={action === "revoke" ? "danger" : "primary"}
                disabled={busy || !username.trim() || !eligible}
              >
                {busy ? "Saving…" : titles[action]}
              </MonitorButton>
            </div>
          </form>
        </MonitorDialog>
      )}
      {receipt && <TelegramConnectionReceipt {...receipt} onClose={() => setReceipt(null)} />}
    </section>
  );
}
