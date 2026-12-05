import { PortalOperationsPanel } from "./portal-operations";
import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { z } from "zod";
import {
  ArrowDownToLine,
  FileKey2,
  Globe2,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Users,
} from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { PortalProtocol, PortalUserRule } from "../../src/observability/portal-access";
import { AaaSelect } from "./aaa-ui";
import { postJson } from "./api";
import { Switch } from "./kit";
import {
  MonitorButton,
  MonitorEmpty,
  MonitorNote,
  MonitorPanel,
  MonitorSearch,
  StatusBadge,
} from "./monitoring-ui";
import { useProxyRead } from "./proxy-board";

const labels: Record<PortalProtocol, string> = {
  socks5: "SOCKS5",
  mtproxy: "Telegram MTProxy",
  whatsapp: "WhatsApp Proxy",
  openvpn: "OpenVPN",
  wireguard: "WireGuard",
};
const viewSchema = z.object({
  enabled: z.boolean(),
  defaultAllow: z.boolean(),
  revision: z.number().int().nonnegative(),
  adopted: z.boolean(),
  canEdit: z.boolean(),
  accounts: z.array(
    z.object({
      username: z.string(),
      globalDisabled: z.boolean(),
      identityChanged: z.boolean().optional(),
    }),
  ),
  overrides: z.array(
    z.object({ username: z.string(), rule: z.enum(["inherit", "allow", "block"]) }),
  ),
  pending: z.array(
    z.object({ username: z.string(), enabled: z.number(), issue: z.string().nullish() }),
  ),
  profiles: z.array(z.string()),
});
type View = z.infer<typeof viewSchema>;
type Save = (
  action: "policy" | "retry" | "profile",
  body: Record<string, unknown>,
) => Promise<boolean>;
const overrideOptions = [
  { value: "inherit", label: "Use account default" },
  { value: "allow", label: "Allow" },
  { value: "block", label: "Block" },
];

function GlobalRule({
  view,
  protocol,
  save,
  busy,
}: {
  view: View;
  protocol: PortalProtocol;
  save: Save;
  busy: boolean;
}) {
  const [enabled, setEnabled] = useState(view.enabled);
  const [defaultAllow, setDefault] = useState(view.defaultAllow);
  const overrides = new Map(view.overrides.map((row) => [row.username, row.rule]));
  const allowed = view.accounts.filter((account) => {
    const override = overrides.get(account.username);
    return enabled && !account.globalDisabled && (override ? override === "allow" : defaultAllow);
  }).length;
  const dirty = !view.adopted || enabled !== view.enabled || defaultAllow !== view.defaultAllow;
  return (
    <section className="portal-rule">
      <h3>
        <Globe2 size={17} /> Router-wide policy
      </h3>
      <div className="portal-rule-line">
        <label>Offer {labels[protocol]} in the portal</label>
        <Switch
          checked={enabled}
          onCheckedChange={setEnabled}
          aria-label="Offer protocol in portal"
          disabled={!view.canEdit || busy}
        />
      </div>
      <div className="portal-rule-line">
        <label>Default for RADIUS accounts</label>
        <AaaSelect
          value={defaultAllow ? "allow" : "block"}
          onChange={(v) => setDefault(v === "allow")}
          options={[
            { value: "block", label: "Blocked" },
            { value: "allow", label: "Allowed" },
          ]}
          label="Default account access"
          disabled={!view.canEdit || busy}
        />
      </div>
      <p>
        Saving applies this policy to all {view.accounts.length} current accounts and future RADIUS
        accounts. Turning the protocol off blocks every account, including individual grants.
      </p>
      <div className="portal-preview" role="status" aria-label="Projected access after saving">
        <span>
          <b>{allowed}</b> allowed
        </span>
        <span>
          <b>{view.accounts.length - allowed}</b> blocked
        </span>
      </div>
      <MonitorButton
        variant={enabled ? "primary" : "danger"}
        size="sm"
        disabled={!dirty || !view.canEdit || busy}
        onClick={() =>
          void save("policy", { scope: "global", enabled, defaultAllow, revision: view.revision })
        }
      >
        {enabled ? "Apply to this router" : "Apply and block all"}
      </MonitorButton>
    </section>
  );
}

function UserRule({
  view,
  protocol,
  username,
  save,
  busy,
}: {
  view: View;
  protocol: PortalProtocol;
  username: string;
  save: Save;
  busy: boolean;
}) {
  const initial = view.overrides.find((r) => r.username === username)?.rule ?? "inherit";
  const [rule, setRule] = useState<PortalUserRule>(initial);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const profile = view.profiles.includes(username);
  const vpn = protocol === "openvpn" || protocol === "wireguard";
  const disabled = !view.canEdit || busy;
  async function upload() {
    if (!file || file.size > 262144 || !file.size) {
      setFileError("Choose a non-empty profile smaller than 256 KiB.");
      return;
    }
    try {
      const content = await file.text();
      await save("profile", { username, content });
    } catch {
      setFileError("Could not read the selected file.");
    }
  }
  return (
    <section className="portal-rule">
      <h3>
        <KeyRound size={17} /> {username}
      </h3>
      <div className="portal-rule-line">
        <label>Account override</label>
        <AaaSelect
          label={`Access override for ${username}`}
          value={rule}
          onChange={(v) => setRule(v as PortalUserRule)}
          options={overrideOptions}
          disabled={disabled}
        />
      </div>
      <MonitorButton
        size="sm"
        disabled={disabled || rule === initial}
        onClick={() =>
          void save("policy", { scope: "user", username, rule, revision: view.revision })
        }
      >
        Save account access
      </MonitorButton>
      {vpn && (
        <div className="portal-file">
          <strong>
            <FileKey2 size={16} /> Personal connection profile
          </strong>
          <p>
            {profile
              ? "A profile is assigned to this account."
              : "Assign this user’s client configuration to enable a personal download."}
          </p>
          <label className="sr-only" htmlFor="portal-vpn-profile">
            Personal {labels[protocol]} configuration for {username}
          </label>
          <input
            id="portal-vpn-profile"
            type="file"
            accept={protocol === "openvpn" ? ".ovpn" : ".conf"}
            disabled={disabled}
            onChange={(e) => {
              setFileError("");
              setFile(e.currentTarget.files?.[0] ?? null);
            }}
          />
          <div className="flex flex-wrap gap-2">
            <MonitorButton
              size="sm"
              icon={<ArrowDownToLine size={14} />}
              disabled={!file || disabled}
              onClick={() => void upload()}
            >
              {profile ? "Replace profile" : "Assign profile"}
            </MonitorButton>
            {profile && (
              <MonitorButton
                size="sm"
                variant="danger"
                disabled={disabled}
                onClick={() => void save("profile", { username, content: null })}
              >
                Remove profile
              </MonitorButton>
            )}
          </div>
          {fileError && <p role="alert">{fileError}</p>}
        </div>
      )}
    </section>
  );
}

export function PortalPolicyPanel({
  device,
  protocol,
  unmanagedControls,
}: {
  device: string;
  protocol: PortalProtocol;
  unmanagedControls?: ReactNode;
}) {
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string }>();
  const [search, setSearch] = useState("");
  const [selected, select] = useState("");
  const [operationsUser, setOperationsUser] = useState<string | null>(null);
  const query = `?device=${encodeURIComponent(device)}`;
  const { data, error: readError } = useProxyRead<unknown>(
    `/api/portal-admin/policy${query}&protocol=${protocol}`,
    revision,
    30_000,
  );
  const parsed = useMemo(
    () => (data === undefined ? undefined : viewSchema.safeParse(data)),
    [data],
  );
  const view = parsed?.data;
  const error =
    readError ??
    (parsed && !parsed.success
      ? "Unexpected portal policy response. Refresh the dashboard and check the server version."
      : undefined);
  async function save(action: "policy" | "retry" | "profile", body: Record<string, unknown>) {
    setBusy(true);
    setFeedback(undefined);
    try {
      const result = await postJson<{ ok?: boolean; error?: string }>(
        `/api/portal-admin/${action}${query}`,
        { ...body, protocol },
      );
      if (!result.ok) throw new Error(result.error || "Update could not be verified.");
      setFeedback({
        error: false,
        text: "Saved. The portal will use the updated policy on its next request.",
      });
      return true;
    } catch (e) {
      setFeedback({ error: true, text: e instanceof Error ? e.message : "Update failed." });
      return false;
    } finally {
      setBusy(false);
      setRevision((n) => n + 1);
    }
  }
  const visible =
    view?.accounts.filter((a) => a.username.toLowerCase().includes(search.trim().toLowerCase())) ??
    [];
  const account = visible.find((a) => a.username === selected) ?? visible[0];
  const byName = new Map(view?.overrides.map((r) => [r.username, r.rule]));
  return (
    <>
      <MonitorPanel
        title="Proxy portal access"
        description={`Manage ${labels[protocol]} for the signed-in user at portal.alitorki.ir.`}
        extra={
          <StatusBadge tone={view?.enabled ? "good" : "default"}>
            {view ? (view.enabled ? "Protocol on" : "Protocol off") : "Awaiting policy"}
          </StatusBadge>
        }
      >
        {feedback && (
          <MonitorNote
            role={feedback.error ? "alert" : "status"}
            tone={feedback.error ? "bad" : "good"}
          >
            {feedback.text}
          </MonitorNote>
        )}
        {error && (
          <MonitorNote role="alert" tone="bad">
            {error}
          </MonitorNote>
        )}
        {view && !error ? (
          <>
            <div className="portal-rule-grid">
              <GlobalRule
                key={view.revision}
                view={view}
                protocol={protocol}
                save={save}
                busy={busy}
              />
              <section className="portal-rule portal-account-list">
                <h3>
                  <Users size={17} /> RADIUS accounts <span>{view.accounts.length}</span>
                </h3>
                <MonitorSearch
                  value={search}
                  onChange={setSearch}
                  label="Filter portal accounts"
                  placeholder="Find an account…"
                />
                <ScrollArea
                  className="portal-account-scroll"
                  viewportProps={{ tabIndex: 0, "aria-label": "Portal accounts" }}
                >
                  <ul>
                    {visible.map((a) => {
                      const override = byName.get(a.username);
                      const allowed =
                        !a.globalDisabled &&
                        view.enabled &&
                        (override ? override === "allow" : view.defaultAllow);
                      return (
                        <li key={a.username}>
                          <button
                            type="button"
                            aria-pressed={account?.username === a.username}
                            onClick={() => {
                              select(a.username);
                              setOperationsUser(a.identityChanged ? null : a.username);
                            }}
                          >
                            <span>{a.username}</span>
                            <small>
                              {a.identityChanged
                                ? "Account replaced · choose a unique username"
                                : a.globalDisabled
                                  ? "RADIUS disabled"
                                  : allowed
                                    ? "Allowed"
                                    : "Blocked"}
                            </small>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  {!visible.length && <MonitorEmpty compact title="No matching RADIUS accounts" />}
                </ScrollArea>
              </section>
              {account && (
                <UserRule
                  key={`${account.username}-${view.revision}-${revision}`}
                  view={view}
                  protocol={protocol}
                  username={account.username}
                  save={save}
                  busy={busy}
                />
              )}
            </div>
            {view.pending.length > 0 && (
              <MonitorNote tone="warn">
                <span>
                  {view.pending.length} gateway update{view.pending.length === 1 ? "" : "s"}{" "}
                  pending.{" "}
                  {view.pending
                    .slice(0, 5)
                    .map((x) => x.username)
                    .join(", ")}
                  {view.pending.length > 5 ? "…" : ""}{" "}
                  {view.pending.find((row) => row.issue)?.issue}{" "}
                </span>
                <MonitorButton
                  size="sm"
                  icon={<RefreshCw size={13} />}
                  disabled={!view.canEdit || busy}
                  onClick={() => void save("retry", {})}
                >
                  Retry updates
                </MonitorButton>
              </MonitorNote>
            )}
            <p className="portal-rule-foot">
              <ShieldCheck size={15} />
              {protocol === "openvpn"
                ? "Blocking access removes the download and disconnects the account’s active RADIUS OpenVPN sessions. Route OpenVPN authentication through the portal RADIUS policy endpoint to enforce the decision on reconnect."
                : protocol === "wireguard"
                  ? "Synchronizes the peer linked to each assigned WireGuard profile."
                  : protocol === "mtproxy"
                    ? "Blocking an account revokes its managed Telegram secret. Grants allow personal credential issuance."
                    : "Gateway access is synchronized with the relay. Pending updates are retried every minute."}
            </p>
          </>
        ) : (
          !error && <MonitorEmpty compact title="Reading portal policy…" />
        )}
      </MonitorPanel>
      {view && !error && (
        <PortalOperationsPanel
          key={`${device}:${protocol}`}
          device={device}
          protocol={protocol}
          account={operationsUser}
          selectAccount={(name) => {
            setOperationsUser(name);
            if (name !== null) select(name);
          }}
          title={labels[protocol]}
          accounts={view.accounts.filter((a) => !a.identityChanged).map((a) => a.username)}
          canEdit={view.canEdit}
        />
      )}
      {view && !error && !view.adopted && unmanagedControls}
    </>
  );
}
