import { useRef, useState } from "react";
import { postJson } from "./api";
import { Switch } from "./kit";
import {
  MonitorButton,
  MonitorEmpty,
  MonitorNote,
  MonitorPanel,
  MonitorSearch,
} from "./monitoring-ui";
import { useProxyRead } from "./proxy-board";

type ProxyUser = { username: string; enabled: boolean; globalDisabled: boolean };
type Inventory = { configured: boolean; canEdit: boolean; users: ProxyUser[] };
type Change = { state: "pending" | "saved" | "error"; message: string };

export function SocksUserAccess({ device }: { device: string }) {
  return <ProtocolUserAccess device={device} protocol="socks" />;
}

export function WhatsAppUserAccess({ device }: { device: string }) {
  return <ProtocolUserAccess device={device} protocol="whatsapp" />;
}

function ProtocolUserAccess({
  device,
  protocol,
}: {
  device: string;
  protocol: "socks" | "whatsapp";
}) {
  const label = protocol === "socks" ? "SOCKS5" : "WhatsApp";
  const path = `/api/${protocol}/access?device=${encodeURIComponent(device)}`;
  const [revision, setRevision] = useState(0);
  const { data, error, updateConfirmed } = useProxyRead<Inventory>(path, revision, 30_000);
  const [search, setSearch] = useState("");
  const [changes, setChanges] = useState(new Map<string, Change>());
  const pending = useRef(new Set<string>());
  const filter = search.trim().toLocaleLowerCase();
  const visible =
    data?.users.filter((user) => user.username.toLocaleLowerCase().includes(filter)) ?? [];
  function record(username: string, value: Change) {
    setChanges((previous) => new Map(previous).set(username, value));
  }
  async function change(username: string, enabled: boolean) {
    if (!data?.configured || !data.canEdit || error || pending.current.has(username)) return;
    pending.current.add(username);
    record(username, { state: "pending", message: "Saving access…" });
    try {
      const result = await postJson<{
        ok?: boolean;
        username?: string;
        enabled?: boolean;
        error?: string;
      }>(path, { username, enabled });
      if (!result.ok || result.username !== username || result.enabled !== enabled)
        throw new Error(result.error || "The router did not confirm the requested permission.");
      updateConfirmed((inventory) => ({
        ...inventory,
        users: inventory.users.map((user) =>
          user.username === username ? { ...user, enabled } : user,
        ),
      }));
      record(username, { state: "saved", message: "Change confirmed." });
    } catch (e) {
      record(username, {
        state: "error",
        message: e instanceof Error ? e.message : "Unable to confirm this change.",
      });
    } finally {
      pending.current.delete(username);
      setRevision((value) => value + 1);
    }
  }
  return (
    <MonitorPanel
      title={`${label} user access`}
      description={
        protocol === "whatsapp"
          ? "Allow each account to sign in to the WhatsApp portal. A successful RADIUS login temporarily admits the public IP of the phone. People sharing that IP share the relay access."
          : "Switching off access blocks plain and TLS logins and closes this user’s open SOCKS5 connections. Other users and RADIUS services keep their access. Login also requires an enabled User Manager account."
      }
      extra={
        <MonitorButton size="sm" onClick={() => setRevision((value) => value + 1)}>
          Refresh
        </MonitorButton>
      }
    >
      {error && (
        <MonitorNote tone="bad" role="alert">
          {error}
        </MonitorNote>
      )}
      {!data && !error && <MonitorEmpty compact title={`Reading ${label} access…`} />}
      {data && !data.configured && (
        <MonitorEmpty
          compact
          title={
            protocol === "whatsapp"
              ? "Configure the WhatsApp portal access directory on this router"
              : "Per-user SOCKS5 access is not configured on this router"
          }
        />
      )}
      {data?.configured && (
        <>
          {!data.canEdit && (
            <MonitorNote>You have read-only access to this proxy policy.</MonitorNote>
          )}
          {data.users.length > 0 && (
            <div className="my-3 max-w-sm">
              <MonitorSearch
                value={search}
                onChange={setSearch}
                label={`Filter ${label} users`}
                placeholder="Filter by username"
              />
            </div>
          )}
          {visible.length === 0 ? (
            <MonitorEmpty
              compact
              title={data.users.length ? "No matching usernames" : "No User Manager accounts"}
            />
          ) : (
            <ul className="divide-y divide-border" aria-label={`Individual ${label} permissions`}>
              {visible.map((user) => {
                const status = changes.get(user.username);
                const waiting = status?.state === "pending";
                return (
                  <li key={user.username} className="py-3">
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                      <div className="min-w-0 flex-1">
                        <strong className="break-all">{user.username}</strong>
                        <p className="text-sm text-muted-foreground">
                          {user.globalDisabled
                            ? "Global RADIUS account disabled"
                            : "Global RADIUS account enabled"}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm">{user.enabled ? "Allowed" : "Blocked"}</span>
                        <Switch
                          aria-label={`${label} access for ${user.username}`}
                          checked={user.enabled}
                          busy={waiting}
                          disabled={!data.canEdit || !!error}
                          onCheckedChange={(enabled) => void change(user.username, enabled)}
                        />
                      </div>
                    </div>
                    {status && (
                      <p
                        className={
                          status.state === "error"
                            ? "mt-1 text-sm text-destructive"
                            : "mt-1 text-sm text-muted-foreground"
                        }
                        role={status.state === "error" ? "alert" : "status"}
                      >
                        {status.message}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </MonitorPanel>
  );
}
