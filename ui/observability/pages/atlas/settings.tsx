import { tabTrack } from "../../kit/tab-track";
import { displayDateTime } from "../../lib/display-date";
import { useState } from "react";
import {
  Check,
  Plus,
  X,
  LockKeyhole,
  ShieldCheck,
  Database,
  KeyRound,
  UserRoundCheck,
} from "lucide-react";
import { Field, MultiSelect, NumberInput, Select, Switch, TextInput } from "../../kit";
import { MonitorButton, MonitorNote, StatusBadge } from "../../components/monitoring-ui";
import { ApprovalsPanel } from "../../components/operations/approvals-panel";
import type { AtlasSettings, AtlasAction } from "../../../../src/observability/atlas-settings";
import type { Status } from "./shared";
import type { AtlasId } from "../../routing/atlas-pages";
import { PolicyPreview } from "./policy-preview";
import { atlasRead, options } from "./shared";

export type Controls = {
  settings: AtlasSettings;
  status: Status;
  refresh: (message: string) => void;
};
type Editor = Pick<Controls, "settings" | "refresh">;

function Review({
  settings,
  refresh,
  action,
  disabled = false,
}: { action: AtlasAction; disabled?: boolean } & Editor) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [confirmation, setConfirmation] = useState("");
  const [review, setReview] = useState<{ body: string; message: string }>();
  const body = JSON.stringify(action);
  const ready = review?.body === body;
  const rotate = action.kind === "rotation" && action.targets.length > 0;
  async function save() {
    setBusy(true);
    setError("");
    try {
      const response = await atlasRead<{ message: string; fromFile?: boolean }>(
        "/api/atlas/settings",
        { action, revision: settings.revision, preview: !ready, confirm: confirmation },
      );
      if (!ready) setReview({ body, message: response.message });
      else
        refresh(
          response.message +
            (response.fromFile
              ? ""
              : " Start with the saved config file to keep these settings after a restart."),
        );
    } catch (e) {
      setError(String(e));
      setReview(undefined);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="ax-review">
      {!settings.fromFile && (
        <MonitorNote tone="warn">
          This process uses environment settings. Saved changes need the generated config file on
          the next start.
        </MonitorNote>
      )}
      {ready && <MonitorNote role="status">{review.message}</MonitorNote>}
      {ready && rotate && (
        <Field label="Type ROTATE ON START to confirm">
          <TextInput value={confirmation} onChange={setConfirmation} />
        </Field>
      )}
      {error && (
        <MonitorNote tone="bad" role="alert">
          {error}
        </MonitorNote>
      )}
      <div className="ax-actions">
        <MonitorButton
          disabled={busy || disabled || (ready && rotate && confirmation !== "ROTATE ON START")}
          variant="primary"
          icon={ready ? <Check size={14} /> : undefined}
          onClick={() => void save()}
        >
          {busy ? "Checking…" : ready ? "Save changes" : "Review changes"}
        </MonitorButton>
        {ready && (
          <MonitorButton
            disabled={busy}
            onClick={() => {
              setReview(undefined);
              setConfirmation("");
            }}
          >
            Cancel
          </MonitorButton>
        )}
      </div>
    </div>
  );
}

export function Connection({ settings, status, refresh }: Controls) {
  const [path, setPath] = useState(
    settings.path || (settings.files.length === 1 ? settings.files[0] : ""),
  );
  const [enabled, setEnabled] = useState(!!settings.path);
  return (
    <div className="ax-settings">
      <article>
        <div className="ax-summary">
          <h3>
            <Database size={18} /> Rosetta database
          </h3>
          <Switch label="Use local file" checked={enabled} onCheckedChange={setEnabled} />
        </div>
        {enabled && (
          <>
            {!!settings.files.length && (
              <Field label="Detected databases on this server">
                <Select
                  label="Detected databases"
                  options={options(settings.files)}
                  value={settings.files.includes(path) ? path : ""}
                  onChange={setPath}
                />
              </Field>
            )}
            <Field label="Absolute SQLite path">
              <TextInput value={path} onChange={setPath} placeholder="/data/ros-help.db" />
            </Field>
          </>
        )}
        <p>
          Use an extracted Rosetta file on the MCP server. Library queries are read-only. Fleet
          reads and approvals work independently.
        </p>
        <Review
          settings={settings}
          refresh={refresh}
          action={{ kind: "library", path: enabled ? path : null }}
          disabled={enabled ? !path.trim() : !settings.path}
        />
      </article>
      <article>
        <h3>
          <ShieldCheck size={18} /> MCP tools
        </h3>
        <p>
          Search the library, check snapshots and run parallel reads. Individual router permissions
          still apply.
        </p>
        <code>search_routeros_library</code>
        <code>analyze_upgrade_compatibility</code>
        <code>read_fleet</code>
        <strong>{status.enabled ? "Disable" : "Enable"} the Atlas module</strong>
        <Review
          settings={settings}
          refresh={refresh}
          action={{ kind: "module", enabled: !status.enabled }}
        />
      </article>
    </div>
  );
}

function Policy({ settings, refresh, dual }: Editor & { dual: boolean }) {
  const [policy, setPolicy] = useState({
    ...settings.policy,
    persist: !!settings.policy.persist,
    fourEyes: !!settings.policy.fourEyes,
  });
  const set = (p: Partial<typeof policy>) => setPolicy({ ...policy, ...p });
  const blocked = policy.fourEyes && !settings.jwt;
  return (
    <>
      <div className="ax-settings">
        <article>
          <div className="ax-summary">
            <h3>
              {dual ? <UserRoundCheck size={18} /> : <ShieldCheck size={18} />}
              {dual ? "Independent reviewer" : "Approval policy"}
            </h3>
            {dual ? (
              <Switch
                label="Four eyes"
                checked={policy.fourEyes}
                onCheckedChange={(fourEyes) =>
                  set({ fourEyes, enabled: fourEyes || policy.enabled })
                }
              />
            ) : (
              <Switch
                label="Require approval"
                checked={policy.enabled}
                onCheckedChange={(enabled) =>
                  set({ enabled, fourEyes: enabled && policy.fourEyes })
                }
              />
            )}
          </div>
          {dual ? (
            <>
              <p>
                Require a different administrator with an expiring JWT. A reviewer can approve one
                exact router, tool and set of arguments.
              </p>
              <div className="ax-checks">
                <span>HTTP MCP · issuer and audience</span>
                <StatusBadge tone={settings.jwt ? "good" : "warn"}>
                  {settings.jwt ? "Configured" : "Setup required"}
                </StatusBadge>
              </div>
              {!settings.jwt && (
                <MonitorNote>
                  In{" "}
                  <a className="ax-link" href="#/config">
                    Config Studio
                  </a>
                  , open MCP Server, use HTTP transport and configure JWT authentication, issuer,
                  audience and the trusted JWKS URL. Restart before enabling review.
                </MonitorNote>
              )}
              <a className="ax-link" href="#/approval-center">
                Set risk level and expiry
              </a>
            </>
          ) : (
            <>
              <div className="at-controls">
                <Field label="Minimum risk">
                  <Select
                    label="Minimum risk"
                    value={policy.minRisk}
                    options={options(["WRITE", "DESTRUCTIVE", "DANGEROUS"])}
                    onChange={(v) => set({ minRisk: v as typeof policy.minRisk })}
                  />
                </Field>
                <Field label="Expiry in minutes">
                  <NumberInput
                    value={policy.ttlMinutes}
                    min={1}
                    max={1440}
                    onChange={(v) => set({ ttlMinutes: v ?? 30 })}
                  />
                </Field>
              </div>
              <Field label="Notification channels">
                <MultiSelect
                  label="Notification channels"
                  value={policy.notify}
                  options={options([
                    "slack",
                    "discord",
                    "ntfy",
                    "telegram",
                    "email",
                    "webhook",
                    "mcp",
                  ])}
                  onChange={(v) => set({ notify: v as typeof policy.notify })}
                />
              </Field>
              <Switch
                label="Keep the queue after a restart"
                checked={policy.persist}
                onCheckedChange={(persist) => set({ persist, enabled: persist || policy.enabled })}
              />
              <p>
                {policy.persist
                  ? `Approval key · ${settings.key}`
                  : "In-memory decisions expire when the process ends."}
              </p>
              {settings.policy.fourEyes && (
                <MonitorNote>Disabling approvals also turns off independent review.</MonitorNote>
              )}
            </>
          )}
          <Review
            settings={settings}
            refresh={refresh}
            action={{ kind: "approvals", policy }}
            disabled={blocked}
          />
        </article>
        <PolicyPreview policy={policy} dual={dual} />
      </div>
      {settings.policy.enabled && (!dual || settings.policy.fourEyes) ? (
        <ApprovalsPanel />
      ) : (
        <MonitorNote>
          {dual ? "Independent review is off." : "Approvals are off."} The request queue will appear
          here after activation.
        </MonitorNote>
      )}
    </>
  );
}

function Vault({ settings, refresh }: Editor) {
  const [enabled, setEnabled] = useState(!!settings.vault);
  const [vault, setVault] = useState(
    settings.vault ?? { path: "", group: "MikroTik", secretRef: "env:MIKROTIK_KEEPASS_PASSWORD" },
  );
  return (
    <article>
      <div className="ax-summary">
        <h3>
          <LockKeyhole size={18} /> KeePass inventory
        </h3>
        <Switch label="Import devices" checked={enabled} onCheckedChange={setEnabled} />
      </div>
      <Field label="KDBX file on the server">
        <TextInput
          value={vault.path}
          placeholder="/data/routers.kdbx"
          onChange={(path) => setVault({ ...vault, path })}
        />
      </Field>
      <Field label="Group path">
        <TextInput value={vault.group} onChange={(group) => setVault({ ...vault, group })} />
      </Field>
      <Field label="Master password reference">
        <TextInput
          value={vault.secretRef}
          onChange={(secretRef) => setVault({ ...vault, secretRef })}
        />
      </Field>
      <p>
        Use an existing env:, file: or keyring: reference. Never enter a vault password. The review
        checks the file and counts valid entries before you save.
      </p>
      <Review
        settings={settings}
        refresh={refresh}
        action={{ kind: "vault", vault: enabled ? vault : null }}
        disabled={enabled ? !vault.path.trim() : !settings.vault}
      />
    </article>
  );
}

function Rotation({ settings, status, refresh }: Controls) {
  const [targets, setTargets] = useState(settings.targets);
  const devices = status.devices.filter((d) => !d.disabled && !d.vault);
  const available = devices.filter((d) => !targets.some((t) => t.device === d.name));
  const add = available.find((d) => !d.requirements?.length) ?? available[0];
  const locked = !!settings.owner && settings.owner !== settings.port;
  return (
    <article>
      <div className="ax-summary">
        <h3>
          <KeyRound size={18} /> Dedicated REST users
        </h3>
        <MonitorButton
          size="sm"
          icon={<Plus size={14} />}
          disabled={!add || locked}
          onClick={() => {
            if (add) setTargets([...targets, { device: add.name, username: "" }]);
          }}
        >
          Add account
        </MonitorButton>
      </div>
      <MonitorNote tone="warn">
        Each server start changes the selected passwords. Use exclusive REST users and verify SSH
        recovery first. Other clients using these accounts will lose access.
      </MonitorNote>
      {locked && <p>Manage this plan from port {settings.owner}.</p>}
      {targets.map(({ device, username }, i) => {
        const update = (v: (typeof targets)[number]) =>
          setTargets(targets.map((t, j) => (i === j ? v : t)));
        return (
          <div key={i} className="at-controls">
            <Field label="Router">
              <Select
                label="Router"
                options={options([device, ...available.map((d) => d.name)])}
                value={device}
                onChange={(v) => update({ device: v, username: "" })}
              />
            </Field>
            <Field label="REST username">
              <TextInput value={username} onChange={(v) => update({ device, username: v })} />
            </Field>
            <MonitorButton
              onClick={() => setTargets(targets.filter((_, j) => i !== j))}
              icon={<X size={14} />}
            >
              Remove
            </MonitorButton>
          </div>
        );
      })}
      <p>
        Requires trusted REST TLS and a pinned, key-based SSH account. Remove every account and save
        to disable rotation.{" "}
        <a className="ax-link" href="#/devices">
          Manage routers
        </a>
      </p>
      {(settings.readOnly || settings.policy.enabled) && (
        <MonitorNote tone="warn">
          Rotation is unavailable with read-only mode or approval gates enabled.
        </MonitorNote>
      )}
      <Review
        settings={settings}
        refresh={refresh}
        action={{ kind: "rotation", targets }}
        disabled={
          locked ||
          (targets.length > 0 && (settings.readOnly || settings.policy.enabled)) ||
          targets.some((t) => !t.username.trim()) ||
          (!targets.length && !settings.targets.length)
        }
      />
    </article>
  );
}

export function Governance({ id, ...controls }: Controls & { id: AtlasId }) {
  if (id === "approval-center" || id === "four-eyes-review")
    return <Policy {...controls} dual={id === "four-eyes-review"} />;
  const rotation = id === "password-rotation";
  return (
    <div className="ax-settings">
      {rotation ? <Rotation {...controls} /> : <Vault {...controls} />}
      <Inventory devices={controls.status.devices} rotation={rotation} />
    </div>
  );
}

function Inventory({ devices, rotation }: { devices: Status["devices"]; rotation: boolean }) {
  const [filter, setFilter] = useState("All");
  const matches = (d: Status["devices"][number]) => (rotation ? !d.requirements?.length : d.vault);
  const count = devices.filter(matches).length;
  const yes = rotation ? "Checks passed" : "KeePass",
    no = rotation ? "Needs setup" : "Device config";
  const list = filter === "All" ? devices : devices.filter((d) => matches(d) === (filter === yes));
  const pct = devices.length ? Math.round((count * 100) / devices.length) : 0;
  return (
    <article className="ax-devices">
      <h3>{rotation ? "Device prerequisites" : "Credential sources"}</h3>
      <div className="ax-inventory">
        <div
          role="img"
          aria-label={`${count} of ${devices.length} · ${yes}`}
          className="ax-dial"
          style={{ "--coverage": `${pct}%` } as React.CSSProperties}
        >
          <span>
            {count}
            <small>/ {devices.length}</small>
          </span>
        </div>
        <div>
          <b>{yes}</b>
          <p>
            {rotation
              ? "Device checks only. The server verifies access and account details on review."
              : "The source identifies how the server loads credentials. Passwords stay on the server."}
          </p>
        </div>
      </div>
      <div ref={tabTrack} className="ax-tabs">
        {["All", yes, no].map((key) => (
          <button
            type="button"
            key={key}
            aria-pressed={key === filter}
            onClick={() => setFilter(key)}
          >
            {key} · {key === "All" ? devices.length : key === yes ? count : devices.length - count}
          </button>
        ))}
      </div>
      {list.length === 0 && <p>No routers in this selection.</p>}
      {list.map((d) => (
        <div key={d.name} className="ax-device">
          <div className="ax-summary">
            <b>{d.name}</b>
            <StatusBadge tone={(rotation ? d.rotatedAt : d.vault) ? "good" : "default"}>
              {rotation
                ? d.rotatedAt
                  ? `Rotated ${displayDateTime(new Date(d.rotatedAt))}`
                  : "No rotation"
                : d.vault
                  ? "KeePass"
                  : "Device config"}
            </StatusBadge>
          </div>
          <div className="ax-marks">
            <span data-ok={d.pinned}>{d.pinned ? "SSH pinned" : "No SSH pin"}</span>
            <span data-ok={d.api}>{d.api ? "REST on" : "REST off"}</span>
            {d.disabled && <span>Disabled</span>}
          </div>
          {rotation && (
            <small className="ax-prereqs">
              {d.requirements?.length
                ? `Requires ${d.requirements.join(" · ")}`
                : "Device prerequisites met"}
            </small>
          )}
        </div>
      ))}
    </article>
  );
}
