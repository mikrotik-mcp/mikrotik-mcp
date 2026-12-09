import { useId, useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  CircleSlash,
  FileKey2,
  Gauge,
  GitMerge,
  LockKeyhole,
  Minus,
  Route,
  SlidersHorizontal,
  Upload,
  UsersRound,
} from "lucide-react";
import type { PortalProtocol, PortalUserRule } from "../../src/observability/portal-access";
import { NumberInput, RadioCards, Switch } from "./kit";
import { MonitorButton } from "./monitoring-ui";
import {
  matrixProtocolLabels as labels,
  matrixProtocolResourceNouns as resourceNouns,
} from "./portal-matrix-model";
import type { MatrixPolicyLimits, MatrixPolicyView } from "./portal-matrix-model";

export type Save = (
  action: "policy" | "retry" | "profile" | "quota" | "capacity",
  body: Record<string, unknown>,
) => Promise<boolean>;

type EditorProps = {
  view: MatrixPolicyView;
  protocol: PortalProtocol;
  busy: boolean;
  save: Save;
};

const choices = {
  inherit: { label: "Inherit default", icon: GitMerge },
  allow: { label: "Allow", icon: Check },
  block: { label: "Block", icon: CircleSlash },
};

function RuleChoices({
  label,
  value,
  onChange,
  disabled,
  override = false,
  allowDisabled = false,
}: {
  label: string;
  value: PortalUserRule;
  onChange: (rule: PortalUserRule) => void;
  disabled: boolean;
  override?: boolean;
  allowDisabled?: boolean;
}) {
  const options: PortalUserRule[] = override ? ["inherit", "allow", "block"] : ["allow", "block"];
  return (
    <fieldset className="policy-choices" disabled={disabled}>
      <legend>{label}</legend>
      <RadioCards
        className="policy-options"
        label={label}
        value={value}
        onChange={onChange}
        options={options.map((key) => {
          const { icon: Icon, label: title } = choices[key];
          return {
            value: key,
            title,
            icon: <Icon size={15} />,
            disabled: disabled || (key === "allow" && allowDisabled),
          };
        })}
      />
    </fieldset>
  );
}

function draftStatus(dirty: boolean, canEdit: boolean, busy: boolean) {
  if (busy) return "Updating…";
  if (!canEdit) return "Read-only access";
  return dirty ? "Unsaved changes" : "No changes";
}

function AccessChange({ delta }: { delta: number }) {
  const count = Math.abs(delta);
  const Icon = delta > 0 ? ArrowUpRight : delta < 0 ? ArrowDownRight : Minus;
  let label = "Current accounts keep their access";
  if (delta > 0) label = count === 1 ? "1 account gains access" : `${count} accounts gain access`;
  if (delta < 0) label = count === 1 ? "1 account loses access" : `${count} accounts lose access`;
  return (
    <div
      className="policy-impact-change"
      data-tone={delta > 0 ? "allow" : delta < 0 ? "block" : "neutral"}
    >
      <Icon size={14} aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}

function PolicyLimitField({
  protocol,
  limits,
  username,
  shared = false,
  canEdit,
  busy,
  save,
}: {
  protocol: PortalProtocol;
  limits: MatrixPolicyLimits;
  username: string | null;
  shared?: boolean;
  canEdit: boolean;
  busy: boolean;
  save: Save;
}) {
  const fieldId = useId();
  const noun = resourceNouns[protocol];
  const local = limits.overrides.find((row) => row.username === username)?.limit;
  const initial = shared
    ? limits.capacity.limit == null
      ? ""
      : String(limits.capacity.limit)
    : username === null
      ? String(limits.globalLimit)
      : local === undefined
        ? ""
        : String(local);
  const [value, setValue] = useState(initial);
  const n = Number(value);
  const valid =
    value === ""
      ? shared || username !== null
      : Number.isSafeInteger(n) && n >= 0 && (shared || n <= limits.maxLimit);
  const title = shared
    ? `Router-wide ${noun.plural} cap`
    : username === null
      ? `Default ${noun.plural} per account`
      : `Account ${noun.plural} limit`;
  const help = shared
    ? `${limits.capacity.used} active on this router. Leave blank for unlimited router capacity.`
    : username === null
      ? limits.maxLimit === 1
        ? `Applies to accounts inheriting the default (0 pauses issuance, 1 allows an active ${noun.singular}).`
        : `Applies to accounts inheriting the default (0–${limits.maxLimit}). Zero pauses new issuance.`
      : `Router default: ${limits.globalLimit}. Leave blank to inherit it.`;
  return (
    <form
      className="portal-limit-form policy-limit-card"
      onSubmit={async (e) => {
        e.preventDefault();
        if (valid && value !== initial && !busy && canEdit)
          await save(shared ? "capacity" : "quota", {
            ...(shared ? {} : { username }),
            limit: value === "" ? null : n,
          });
      }}
    >
      <label htmlFor={fieldId}>
        <strong>{title}</strong>
        <span>{help}</span>
      </label>
      <NumberInput
        id={fieldId}
        label={title}
        allowEmpty={shared || username !== null}
        step={1}
        min={0}
        max={shared ? undefined : limits.maxLimit}
        value={value === "" ? null : n}
        placeholder={
          shared ? "Unlimited" : username === null ? undefined : `Inherit (${limits.globalLimit})`
        }
        disabled={!canEdit || busy}
        onChange={(next) => setValue(next === null ? "" : String(next))}
      />
      <MonitorButton
        type="submit"
        size="sm"
        disabled={!canEdit || busy || !valid || value === initial}
      >
        Save cap
      </MonitorButton>
      <small>
        {shared
          ? `Caps total portal-issued ${noun.plural} across all RADIUS accounts on this router.`
          : `Max ${limits.maxLimit} per account. Lowering a limit keeps existing ${noun.plural}.`}
      </small>
    </form>
  );
}

export function PolicyLimits({
  protocol,
  limits,
  username,
  canEdit,
  busy,
  save,
}: {
  protocol: PortalProtocol;
  limits: MatrixPolicyLimits;
  username: string | null;
  canEdit: boolean;
  busy: boolean;
  save: Save;
}) {
  const noun = resourceNouns[protocol];
  const Icon = username === null ? Gauge : SlidersHorizontal;
  return (
    <div className="policy-limits" aria-label={`${labels[protocol]} issuance limits`}>
      <div className="policy-file-head">
        <Icon size={18} aria-hidden="true" />
        <div>
          <strong>
            {username === null
              ? `Portal issuance caps (${noun.plural})`
              : `Account issuance cap (${noun.plural})`}
          </strong>
          <p>
            {username === null
              ? `Set the maximum ${noun.plural} users can create on this router and per RADIUS account.`
              : `Override how many active ${noun.plural} ${username} can hold at once.`}
          </p>
        </div>
      </div>
      <div className="portal-report-quota-fields">
        {username === null && (
          <PolicyLimitField
            key={`capacity-${protocol}-${limits.capacity.limit}`}
            protocol={protocol}
            limits={limits}
            username={null}
            shared
            canEdit={canEdit}
            busy={busy}
            save={save}
          />
        )}
        <PolicyLimitField
          key={JSON.stringify([
            protocol,
            username,
            limits.globalLimit,
            limits.overrides.find((row) => row.username === username)?.limit,
          ])}
          protocol={protocol}
          limits={limits}
          username={username}
          canEdit={canEdit}
          busy={busy}
          save={save}
        />
      </div>
    </div>
  );
}

export function GlobalRule({ view, protocol, save, busy }: EditorProps) {
  const [enabled, setEnabled] = useState(view.enabled);
  const [defaultAllow, setDefault] = useState(view.defaultAllow);
  const overrides = new Map(view.overrides.map((row) => [row.username, row.rule]));
  const total = view.accounts.length;
  let granted = 0;
  let inherited = 0;
  for (const account of view.accounts) {
    if (account.globalDisabled || account.identityChanged) continue;
    const rule = overrides.get(account.username) ?? "inherit";
    if (rule === "allow") granted++;
    if (rule === "inherit") inherited++;
  }
  const accessCount = (on: boolean, defaultGrant: boolean) =>
    on ? granted + (defaultGrant ? inherited : 0) : 0;
  const allowed = accessCount(enabled, defaultAllow);
  const dirty = !view.adopted || enabled !== view.enabled || defaultAllow !== view.defaultAllow;
  const delta =
    view.adopted && dirty ? allowed - accessCount(view.enabled, view.defaultAllow) : null;
  const disabled = !view.canEdit || busy;
  return (
    <section className="policy-editor" data-scope="router">
      <div className="policy-controls">
        <div className="policy-row">
          <div className="policy-label">
            <strong>Portal availability</strong>
            <small>Offer {labels[protocol]} in the portal.</small>
          </div>
          <Switch
            checked={enabled}
            onCheckedChange={setEnabled}
            aria-label="Offer protocol in portal"
            disabled={disabled}
          />
        </div>
        <RuleChoices
          label="Default for RADIUS accounts"
          value={defaultAllow ? "allow" : "block"}
          onChange={(v) => setDefault(v === "allow")}
          disabled={disabled}
        />
        <div className="policy-actions">
          <MonitorButton
            variant={enabled ? "primary" : "danger"}
            size="sm"
            disabled={!dirty || disabled}
            onClick={() =>
              void save("policy", {
                scope: "global",
                enabled,
                defaultAllow,
                revision: view.revision,
              })
            }
          >
            {enabled ? "Apply to this router" : "Apply and block all"}
          </MonitorButton>
          <small>
            {!view.adopted && view.canEdit && !busy
              ? "Saving replaces the native gateway policy"
              : draftStatus(dirty, view.canEdit, busy)}
          </small>
        </div>
      </div>
      <aside className="policy-impact" role="status" aria-label="Projected access after saving">
        <div className="policy-impact-heading">
          <UsersRound size={16} aria-hidden="true" />
          <h3>Access after saving</h3>
        </div>
        <div className="policy-counts">
          <span data-tone="allow">
            <b>{allowed}</b>
            <small>Allowed</small>
          </span>
          <span data-tone="block">
            <b>{total - allowed}</b>
            <small>Blocked</small>
          </span>
        </div>
        <div className="policy-meter" aria-hidden="true">
          <i data-tone="allow" style={{ flexGrow: allowed }} />
          <i data-tone="block" style={{ flexGrow: total - allowed }} />
        </div>
        {delta !== null && <AccessChange delta={delta} />}
        <p className="policy-impact-copy">
          {enabled ? (
            <>
              New accounts start {defaultAllow ? "allowed" : "blocked"}.{" "}
              {granted === 0
                ? "Individual account rules take precedence."
                : `${granted} ${granted === 1 ? "account has an individual grant" : "accounts have individual grants"}.`}
            </>
          ) : (
            "Turning off the protocol blocks portal access for every account, including individual grants."
          )}
        </p>
      </aside>
      {view.limits && (
        <PolicyLimits
          protocol={protocol}
          limits={view.limits}
          username={null}
          canEdit={view.canEdit}
          busy={busy}
          save={save}
        />
      )}
    </section>
  );
}

function accountPreview(
  view: MatrixPolicyView,
  account: MatrixPolicyView["accounts"][number] | undefined,
  rule: PortalUserRule,
) {
  if (!account || account.identityChanged)
    return {
      tone: "warn",
      label: account ? "Identity replaced" : "Account unavailable",
      detail: "The original RADIUS account is no longer available for a grant.",
    };
  if (account.globalDisabled)
    return {
      tone: "warn",
      label: "RADIUS disabled",
      detail: "The account must be enabled in RADIUS before this rule can grant access.",
    };
  if (!view.adopted && rule === "inherit")
    return {
      tone: "neutral",
      label: "Gateway managed",
      detail: "The gateway manages access until a router-wide portal policy is applied.",
    };
  if (!view.enabled)
    return {
      tone: "neutral",
      label: "Portal off",
      detail: "This rule takes effect when the protocol is enabled on the router.",
    };
  const allowed = rule === "inherit" ? view.defaultAllow : rule === "allow";
  return {
    tone: allowed ? "allow" : "block",
    label: allowed ? "Allowed" : "Blocked",
    detail:
      rule === "inherit"
        ? "This account follows the router default."
        : "This account has its own access rule.",
  };
}

export function UserRule({
  view,
  protocol,
  username,
  save,
  busy,
}: EditorProps & { username: string }) {
  const initial = view.overrides.find((row) => row.username === username)?.rule ?? "inherit";
  const [rule, setRule] = useState<PortalUserRule>(initial);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const profileInput = useId();
  const profile = view.profiles.includes(username);
  const vpn = protocol === "openvpn" || protocol === "wireguard";
  const disabled = !view.canEdit || busy;
  const account = view.accounts.find((row) => row.username === username);
  const decision = accountPreview(view, account, rule);
  const Icon =
    decision.tone === "allow" ? Check : decision.tone === "block" ? CircleSlash : LockKeyhole;
  async function upload() {
    if (!file || file.size > 262144 || !file.size) {
      setFileError("Choose a non-empty profile of 256 KiB or less.");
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
    <section className="policy-editor" data-scope="account">
      <div className="policy-controls">
        <RuleChoices
          label="Account override"
          value={rule}
          onChange={setRule}
          disabled={disabled}
          override
          allowDisabled={account?.identityChanged}
        />
        <div className="policy-actions">
          <MonitorButton
            size="sm"
            variant="primary"
            disabled={disabled || rule === initial}
            onClick={() =>
              void save("policy", { scope: "user", username, rule, revision: view.revision })
            }
          >
            Save account access
          </MonitorButton>
          <small>{draftStatus(rule !== initial, view.canEdit, busy)}</small>
        </div>
      </div>
      <aside className="policy-impact" role="status" aria-label="Account access preview">
        <div className="policy-impact-heading">
          <Route size={16} aria-hidden="true" />
          <h3>Access after saving</h3>
        </div>
        <div className="policy-decision" data-tone={decision.tone}>
          <Icon size={20} aria-hidden="true" />
          <strong>{decision.label}</strong>
        </div>
        <p className="policy-impact-copy">{decision.detail}</p>
      </aside>
      {vpn && (
        <div className="policy-file">
          <div className="policy-file-head">
            <FileKey2 size={19} aria-hidden="true" />
            <div>
              <strong>Personal connection profile</strong>
              <p>
                {profile
                  ? "A profile is assigned to this account."
                  : "Assign a client configuration for this account to download."}
              </p>
            </div>
          </div>
          <div className="policy-file-controls">
            <label className="sr-only" htmlFor={profileInput}>
              Personal {labels[protocol]} configuration for {username}
            </label>
            <input
              id={profileInput}
              type="file"
              accept={protocol === "openvpn" ? ".ovpn" : ".conf"}
              disabled={disabled}
              onChange={(e) => {
                setFileError("");
                setFile(e.currentTarget.files?.[0] ?? null);
              }}
            />
            <MonitorButton
              size="sm"
              icon={<Upload size={14} />}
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
      {view.limits && (
        <PolicyLimits
          protocol={protocol}
          limits={view.limits}
          username={username}
          canEdit={view.canEdit}
          busy={busy}
          save={save}
        />
      )}
    </section>
  );
}
