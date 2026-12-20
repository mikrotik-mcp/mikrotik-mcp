import { useId, useState } from "react";
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Check,
  CircleSlash,
  FileKey2,
  Gauge,
  GitMerge,
  Infinity as InfinityIcon,
  Layers,
  LockKeyhole,
  Minus,
  PauseCircle,
  RotateCcw,
  Route,
  SlidersHorizontal,
  Sparkles,
  Upload,
  UserCheck,
  UsersRound,
} from "lucide-react";
import type { PortalProtocol, PortalUserRule } from "../../../../src/observability/portal-access";
import { NumberInput, RadioCards, Slider, Switch } from "../../kit";
import { MonitorButton } from "../../components/monitoring-ui";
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

const POOL_PRESETS = [
  { label: "∞", title: "Unlimited router pool", value: "" },
  { label: "10", title: "10 router-wide", value: "10" },
  { label: "25", title: "25 router-wide", value: "25" },
  { label: "50", title: "50 router-wide", value: "50" },
  { label: "100", title: "100 router-wide", value: "100" },
] as const;

function accountPresets(maxLimit: number, globalLimit: number, isOverride: boolean) {
  const presets: { label: string; title: string; value: string }[] = [];
  if (isOverride) {
    presets.push({
      label: `Inherit (${globalLimit})`,
      title: `Inherit router default (${globalLimit})`,
      value: "",
    });
  }
  if (maxLimit === 1) {
    presets.push(
      { label: "Paused (0)", title: "Pause new issuance", value: "0" },
      { label: "1 active", title: "Allow 1 active per account", value: "1" },
    );
    return presets;
  }
  const steps = [0, 1, 2, 5, 10, maxLimit].filter(
    (v, i, arr) => v <= maxLimit && arr.indexOf(v) === i,
  );
  for (const step of steps) {
    presets.push({
      label: step === 0 ? "Pause" : String(step),
      title: step === 0 ? "Pause new issuance (0)" : `Allow up to ${step} per account`,
      value: String(step),
    });
  }
  return presets;
}

function capTone(
  used: number,
  limit: number | null,
  paused: boolean,
): "ok" | "warn" | "full" | "idle" {
  if (paused) return "warn";
  if (limit === null) return "idle";
  if (limit === 0 || used >= limit) return "full";
  if (used / limit >= 0.8) return "warn";
  return "ok";
}

function PoolGaugeRing({
  used,
  limit,
  tone,
}: {
  used: number;
  limit: number | null;
  tone: "ok" | "warn" | "full" | "idle";
}) {
  const radius = 21;
  const circumference = 2 * Math.PI * radius;
  const ratio = limit === null ? 0 : limit === 0 ? 1 : Math.min(1, used / limit);
  const dashOffset = circumference * (1 - ratio);
  return (
    <div className="cap-ring" data-tone={tone} aria-hidden="true">
      <svg viewBox="0 0 52 52" width="52" height="52">
        <circle className="cap-ring-track" cx="26" cy="26" r={radius} />
        <circle
          className="cap-ring-fill"
          cx="26"
          cy="26"
          r={radius}
          strokeDasharray={circumference}
          strokeDashoffset={limit === null ? circumference * 0.72 : dashOffset}
        />
      </svg>
      <span className="cap-ring-value">
        {limit === null ? <InfinityIcon size={15} /> : `${Math.round(ratio * 100)}%`}
      </span>
    </div>
  );
}

const SHORT_UNITS: Record<PortalProtocol, string> = {
  mtproxy: "links",
  whatsapp: "links",
  socks5: "conns",
  wireguard: "peers",
  openvpn: "certs",
};

function formatCapShort(value: string, shared: boolean, globalLimit: number) {
  if (value === "") return shared ? "∞" : `Inherit (${globalLimit})`;
  return value === "0" ? "0 (paused)" : value;
}

function SlotStrip({
  count,
  max,
  paused,
  disabled,
  onPick,
}: {
  count: number;
  max: number;
  paused: boolean;
  disabled: boolean;
  onPick: (next: number) => void;
}) {
  const slots = Math.min(max, 12);
  const filled = paused ? 0 : Math.min(slots, Math.max(0, count));
  return (
    <div
      className="cap-slots"
      data-paused={paused}
      role="group"
      aria-label="Interactive slot meter"
    >
      {Array.from({ length: slots }, (_, idx) => {
        const target = idx + 1;
        return (
          <button
            key={idx}
            type="button"
            className="cap-slot"
            data-filled={idx < filled}
            disabled={disabled}
            title={`Set limit to ${target}`}
            aria-label={`Set limit to ${target}`}
            onClick={() => onPick(target)}
          />
        );
      })}
      {max > 12 && count > 12 && <span className="cap-slots-more">+{count - 12}</span>}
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
  const unit = SHORT_UNITS[protocol];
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
  const allowEmpty = shared || username !== null;
  const max = shared ? undefined : limits.maxLimit;
  const valid =
    value === ""
      ? allowEmpty
      : Number.isSafeInteger(n) && n >= 0 && (max === undefined || n <= max);
  const dirty = value !== initial;
  const previewLimit = value === "" ? null : valid ? n : null;
  const effectiveAccountLimit = shared
    ? null
    : previewLimit !== null
      ? previewLimit
      : limits.globalLimit;
  const paused = !shared && effectiveAccountLimit === 0;
  const tone = shared
    ? capTone(limits.capacity.used, previewLimit, false)
    : paused
      ? "warn"
      : username !== null && previewLimit !== null
        ? "ok"
        : "idle";
  const disabled = !canEdit || busy;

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
  const presets = shared
    ? POOL_PRESETS
    : accountPresets(limits.maxLimit, limits.globalLimit, username !== null);

  const poolFillPct =
    shared && previewLimit !== null && previewLimit > 0
      ? Math.min(100, Math.round((limits.capacity.used / previewLimit) * 100))
      : shared && previewLimit === 0
        ? 100
        : 0;

  return (
    <form
      className="cap-card"
      data-kind={shared ? "pool" : username === null ? "default" : "override"}
      data-tone={tone}
      data-dirty={dirty}
      onSubmit={async (e) => {
        e.preventDefault();
        if (valid && dirty && !disabled)
          await save(shared ? "capacity" : "quota", {
            ...(shared ? {} : { username }),
            limit: value === "" ? null : n,
          });
      }}
    >
      <div className="cap-card-top">
        <div className="cap-card-meta">
          <span className="cap-eyebrow">
            {shared ? (
              <>
                <Layers size={12} aria-hidden="true" />
                <span>Router pool</span>
              </>
            ) : username === null ? (
              <>
                <SlidersHorizontal size={12} aria-hidden="true" />
                <span>Per-account default</span>
              </>
            ) : (
              <>
                <UserCheck size={12} aria-hidden="true" />
                <span>Account override</span>
              </>
            )}
          </span>
          <label htmlFor={fieldId} className="cap-card-label">
            <strong>{title}</strong>
            <span>{help}</span>
          </label>
        </div>
        {shared ? (
          <PoolGaugeRing used={limits.capacity.used} limit={previewLimit} tone={tone} />
        ) : (
          <div className="cap-readout" data-tone={tone}>
            <b>{paused ? <PauseCircle size={18} aria-hidden="true" /> : effectiveAccountLimit}</b>
            <span>
              {paused
                ? "Paused"
                : username !== null && value === ""
                  ? "Inherited"
                  : `of ${limits.maxLimit} max`}
            </span>
          </div>
        )}
      </div>

      {shared ? (
        <div className="cap-telemetry-stack">
          <div className="cap-bar-track" data-tone={tone} aria-hidden="true">
            <span
              className="cap-bar-fill"
              data-unlimited={previewLimit === null}
              style={{ width: `${previewLimit === null ? 100 : poolFillPct}%` }}
            />
          </div>
          <div className="cap-telemetry">
            <span>
              <b>{limits.capacity.used}</b> active
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {previewLimit === null ? (
                "Unlimited ceiling"
              ) : (
                <>
                  <b>{Math.max(0, previewLimit - limits.capacity.used)}</b> remaining
                </>
              )}
            </span>
            {previewLimit !== null && limits.capacity.used > previewLimit && (
              <span className="cap-over-badge">
                +{limits.capacity.used - previewLimit} over cap
              </span>
            )}
          </div>
        </div>
      ) : (
        <SlotStrip
          count={effectiveAccountLimit ?? 0}
          max={limits.maxLimit}
          paused={paused}
          disabled={disabled}
          onPick={(target) => setValue(String(target))}
        />
      )}

      {!shared && limits.maxLimit > 1 && (
        <div className="cap-slider-wrap">
          <Slider
            label={title}
            showLabel={false}
            min={0}
            max={limits.maxLimit}
            step={1}
            value={effectiveAccountLimit ?? 0}
            marks={["0", String(Math.round(limits.maxLimit / 2)), String(limits.maxLimit)]}
            disabled={disabled}
            onChange={(next) => {
              if (typeof next === "number") setValue(String(next));
            }}
          />
        </div>
      )}

      <div className="cap-presets" role="group" aria-label={`Quick presets for ${title}`}>
        {presets.map((preset) => {
          const active = value === preset.value;
          return (
            <button
              key={preset.label}
              type="button"
              className="cap-chip"
              data-active={active}
              title={preset.title}
              disabled={disabled}
              onClick={() => setValue(preset.value)}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      <div className="cap-deck-row" data-has-clear={allowEmpty && value !== ""}>
        <NumberInput
          id={fieldId}
          className="cap-step"
          label={title}
          allowEmpty={allowEmpty}
          step={1}
          min={0}
          max={max}
          unit={value === "" ? (shared ? "unlimited" : "inherited") : unit}
          invalid={!valid}
          value={value === "" ? null : valid ? n : null}
          placeholder={shared ? "∞" : username === null ? "0" : `${limits.globalLimit}`}
          disabled={disabled}
          onChange={(next) => setValue(next === null ? "" : String(next))}
        />
        {allowEmpty && value !== "" && (
          <button
            type="button"
            className="cap-deck-clear"
            disabled={disabled}
            title={shared ? "Set unlimited" : `Inherit router default (${limits.globalLimit})`}
            aria-label={shared ? "Set unlimited" : "Inherit router default"}
            onClick={() => setValue("")}
          >
            {shared ? <InfinityIcon size={15} /> : <GitMerge size={14} />}
          </button>
        )}
      </div>

      <div className="cap-footer">
        <div className="cap-footer-status">
          {!valid ? (
            <span className="cap-err">
              {max !== undefined ? `Enter 0–${max}` : "Enter a whole number"}
            </span>
          ) : dirty ? (
            <span className="cap-delta">
              <span>{formatCapShort(initial, shared, limits.globalLimit)}</span>
              <ArrowRight size={11} aria-hidden="true" />
              <b>{formatCapShort(value, shared, limits.globalLimit)}</b>
            </span>
          ) : (
            <small className="cap-footnote">
              {shared
                ? `Caps total ${noun.plural} across all accounts.`
                : `Max ${limits.maxLimit} per account · keeps existing ${noun.plural}.`}
            </small>
          )}
        </div>
        <div className="cap-actions">
          {dirty && (
            <MonitorButton
              type="button"
              size="sm"
              disabled={disabled}
              onClick={() => setValue(initial)}
              title="Reset unsaved value"
            >
              <RotateCcw size={13} />
              Reset
            </MonitorButton>
          )}
          <MonitorButton
            type="submit"
            variant={dirty ? "primary" : undefined}
            size="sm"
            disabled={disabled || !valid || !dirty}
          >
            Save cap
          </MonitorButton>
        </div>
      </div>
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
  compact = false,
}: {
  protocol: PortalProtocol;
  limits: MatrixPolicyLimits;
  username: string | null;
  canEdit: boolean;
  busy: boolean;
  save: Save;
  compact?: boolean;
}) {
  const noun = resourceNouns[protocol];
  const Icon = username === null ? Gauge : SlidersHorizontal;
  const overrideCount = limits.overrides.length;
  return (
    <div
      className={compact ? "policy-limits policy-limits-compact" : "policy-limits"}
      aria-label={`${labels[protocol]} issuance limits`}
    >
      {!compact && (
        <div className="policy-limits-head">
          <div className="policy-file-head">
            <span className="policy-limits-badge" aria-hidden="true">
              <Icon size={17} />
            </span>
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
          <div className="policy-limits-summary">
            <span className="cap-stat-pill">
              <Sparkles size={12} aria-hidden="true" />
              {limits.capacity.limit === null
                ? `${limits.capacity.used} active · ∞ pool`
                : `${limits.capacity.used}/${limits.capacity.limit} pool`}
            </span>
            {overrideCount > 0 && username === null && (
              <span className="cap-stat-pill" data-tone="accent">
                {overrideCount} {overrideCount === 1 ? "custom account" : "custom accounts"}
              </span>
            )}
          </div>
        </div>
      )}
      <div className="cap-grid">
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
