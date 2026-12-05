import { PortalOperationsPanel } from "./portal-operations";
import { useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  ArrowDownToLine,
  FileKey2,
  Globe2,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  ChartNoAxesCombined,
  ChevronDown,
} from "lucide-react";
import type { PortalProtocol, PortalUserRule } from "../../src/observability/portal-access";
import { AaaSelect } from "./aaa-ui";
import { postJson } from "./api";
import { Switch } from "./kit";
import { MonitorButton, MonitorNote } from "./monitoring-ui";
import {
  PortalAccessMatrix,
  matrixProtocolLabels as labels,
  usePortalMatrixPolicies,
} from "./portal-access-matrix";
import type { MatrixPolicyView as View } from "./portal-access-matrix";

type Save = (
  action: "policy" | "retry" | "profile",
  body: Record<string, unknown>,
) => Promise<boolean>;
const overrideOptions = [
  { value: "inherit", label: "Inherit protocol default" },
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
    return (
      enabled &&
      !account.globalDisabled &&
      (override === "allow" || (override !== "block" && defaultAllow))
    );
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
  const accountDisabled = view.accounts.find((row) => row.username === username)?.globalDisabled;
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
      {accountDisabled ? (
        <p>
          This RADIUS account is disabled. Its saved override takes effect only while the account is
          enabled.
        </p>
      ) : !view.enabled ? (
        <p>
          The portal is off for {labels[protocol]}. Enabling the router policy is required for an
          account grant to take effect.
        </p>
      ) : null}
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

function PolicyInspector({
  device,
  protocol,
  account,
  view,
  expanded,
  onToggle,
  onRefresh,
  onReport,
}: {
  device: string;
  protocol: PortalProtocol;
  account: string | null;
  view: View;
  expanded: boolean;
  onToggle: () => void;
  onRefresh: () => void;
  onReport: () => void;
}) {
  const panelId = useId();
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string }>();
  async function save(action: "policy" | "retry" | "profile", body: Record<string, unknown>) {
    if (saving.current || !view.canEdit) return false;
    saving.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      const result = await postJson<{ ok?: boolean; error?: string }>(
        `/api/portal-admin/${action}?device=${encodeURIComponent(device)}`,
        { ...body, protocol },
      );
      if (!result.ok) throw new Error(result.error || "Update could not be verified.");
      setFeedback({
        error: false,
        text: "Saved. The portal will apply the change on the next request.",
      });
      return true;
    } catch (e) {
      setFeedback({ error: true, text: e instanceof Error ? e.message : "Update failed." });
      return false;
    } finally {
      saving.current = false;
      setBusy(false);
      onRefresh();
    }
  }

  return (
    <section className="portal-selection" aria-label="Selected access policy">
      <div className="portal-selection-head">
        <button
          type="button"
          className="portal-selection-trigger"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={onToggle}
        >
          <span className="portal-selection-glyph">
            <SlidersHorizontal size={18} />
          </span>
          <span className="portal-selection-caption">
            <small>{account === null ? "Router policy" : "Account policy"}</small>
            <strong>
              {labels[protocol]} <span aria-hidden="true">/</span> {account ?? "All accounts"}
            </strong>
          </span>
          <ChevronDown size={16} className="portal-selection-chevron" aria-hidden="true" />
        </button>
        <MonitorButton size="sm" icon={<ChartNoAxesCombined size={15} />} onClick={onReport}>
          View report
        </MonitorButton>
      </div>
      <div hidden={!expanded} id={panelId} className="portal-selection-body">
        {account === null ? (
          <GlobalRule key={view.revision} view={view} protocol={protocol} save={save} busy={busy} />
        ) : (
          <UserRule
            key={view.revision}
            view={view}
            protocol={protocol}
            username={account}
            save={save}
            busy={busy}
          />
        )}
        <p className="portal-rule-foot">
          <ShieldCheck size={15} />
          {protocol === "openvpn"
            ? "Blocking access removes the download and disconnects active RADIUS OpenVPN sessions."
            : protocol === "wireguard"
              ? "Changes apply to the peer linked to the assigned WireGuard profile."
              : protocol === "mtproxy"
                ? "Blocking an account revokes its managed Telegram credentials."
                : "Gateway changes are synchronized with the relay."}
        </p>
      </div>
      {view.pending.length > 0 && (
        <MonitorNote tone="warn">
          <span>
            {view.pending.length} gateway update{view.pending.length === 1 ? "" : "s"} pending.{" "}
            {view.pending
              .slice(0, 5)
              .map((r) => r.username)
              .join(", ")}
            {view.pending.length > 5 ? "…" : ""} {view.pending.find((r) => r.issue)?.issue}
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
      {feedback && (
        <MonitorNote
          role={feedback.error ? "alert" : "status"}
          tone={feedback.error ? "bad" : "good"}
        >
          {feedback.text}
        </MonitorNote>
      )}
    </section>
  );
}

export function PortalPolicyPanel({
  device,
  protocol,
  selectProtocol,
  unmanagedControls,
}: {
  device: string;
  protocol: PortalProtocol;
  selectProtocol: (next: PortalProtocol) => void;
  unmanagedControls?: ReactNode;
}) {
  const [revision, setRevision] = useState(0);
  const [selection, setSelection] = useState<{
    protocol: PortalProtocol;
    account: string | null;
    expanded: boolean;
  }>();
  const columns = usePortalMatrixPolicies(device, revision);
  const { view, error } = columns[protocol];
  const current = selection?.protocol === protocol ? selection : undefined;
  const account = current?.account ?? null;
  const owner = view?.accounts.find((row) => row.username === account);
  const canInspect = account === null || (owner !== undefined && !owner.identityChanged);
  const report = useRef<HTMLDivElement>(null);
  function refresh() {
    setRevision((n) => n + 1);
  }
  function select(next: PortalProtocol, name: string | null, expanded: boolean) {
    setSelection({ protocol: next, account: name, expanded });
    if (protocol !== next) selectProtocol(next);
  }
  return (
    <div className="portal-access-workspace">
      <PortalAccessMatrix
        columns={columns}
        protocol={protocol}
        account={account}
        onSelect={(next, name) => select(next, name, true)}
        onRefresh={refresh}
      />
      {view && !error && !canInspect && (
        <MonitorNote tone="warn" role="status">
          This account is no longer available under its original RADIUS identity. Select another
          account in the matrix.
        </MonitorNote>
      )}
      {view && !error && canInspect && (
        <>
          <PolicyInspector
            key={JSON.stringify([protocol, account])}
            device={device}
            protocol={protocol}
            account={account}
            view={view}
            expanded={current?.expanded ?? false}
            onToggle={() => select(protocol, account, !current?.expanded)}
            onRefresh={refresh}
            onReport={() => {
              report.current?.focus({ preventScroll: true });
              report.current?.scrollIntoView?.({ block: "start" });
            }}
          />
          <div
            className="portal-report-target"
            ref={report}
            tabIndex={-1}
            aria-label={`${labels[protocol]} report`}
          >
            <PortalOperationsPanel
              key={protocol}
              device={device}
              protocol={protocol}
              account={account}
              selectAccount={(name) => select(protocol, name, false)}
              title={labels[protocol]}
              accounts={view.accounts.filter((a) => !a.identityChanged).map((a) => a.username)}
              canEdit={view.canEdit}
            />
          </div>
          {!view.adopted && unmanagedControls}
        </>
      )}
    </div>
  );
}
