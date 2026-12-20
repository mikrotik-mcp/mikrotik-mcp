import { PanelScrollArea } from "../../app/dashboard-scroll";
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import {
  Cable,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  KeyRound,
  Plus,
  Router,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  CREDENTIAL_SOURCE,
  renameDevice,
  setDraftField,
} from "../../../../src/config-device-draft";
import type { SshKeyOption } from "../../../../src/observability/ssh-key-inventory";
import { api, postJson } from "../../services/api";
import { testDeviceConnection } from "../config/config-connection";
import { DeviceJumpHost, jumpHostIssue } from "./device-jump-host";
import { DeviceAddressesEditor } from "./device-addresses";
import type { ConnectionResult } from "../config/config-connection";
import { clockTime } from "./device-card";
import {
  MonitorButton,
  MonitorDialog,
  MonitorSearch,
  MonitorSwitch,
  Segmented,
  StatusBadge,
  StatusDot,
} from "../../components/monitoring-ui";
import {
  Field as KitField,
  MultiSelect,
  NumberInput,
  SecretInput,
  TextArea,
  TextInput,
} from "../../kit";
import { cn } from "@/lib/utils";

type Draft = Record<string, unknown>;
const text = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";
const REDACTED = "«redacted»";
const STEPS = [
  ["Connection", "Where MCP finds the router"],
  ["Sign in", "Username and key or password"],
  ["Review & test", "Check it, then save"],
] as const;
const HEADINGS = ["Where is the router?", "How does MCP sign in?", "Check it, then save"];
const TRANSPORTS = [
  ["ssh", "SSH", "Port 22, the default"],
  ["rest", "REST + SSH", "HTTPS, falls back to SSH"],
  ["mac", "MAC-Telnet", "Same layer-2 network, no IP"],
] as const;

/** A label over a 36px input, with a hint or an error under it (Kit-Inputs). */
function Field({
  label,
  optional,
  hint,
  error,
  className,
  id,
  children,
}: {
  label: string;
  optional?: boolean;
  hint?: ReactNode;
  error?: string;
  className?: string;
  /** The control's id, so the label names it. */
  id?: string;
  children: ReactNode;
}): ReactNode {
  return (
    <KitField
      label={label}
      optional={optional ? "optional" : undefined}
      help={hint || undefined}
      error={error || undefined}
      className={cn("monitor-fl", className)}
      id={id}
    >
      {children}
    </KitField>
  );
}

/** A secret field: stored values are never shown, new ones can be revealed. */
function SecretField({
  label,
  value,
  optional,
  onChange,
}: {
  label: string;
  value: unknown;
  optional?: boolean;
  onChange: (value: string) => void;
}) {
  const stored = value === REDACTED;
  return (
    <Field label={label} optional={optional}>
      <SecretInput
        value={stored ? "" : text(value)}
        onChange={onChange}
        autoComplete="new-password"
        placeholder={stored ? "Stored securely · leave unchanged" : `Enter ${label.toLowerCase()}`}
      />
    </Field>
  );
}

/** A button that opens the section under it, with a short summary on the right. */
function Disclosure({
  label,
  summary,
  defaultOpen = false,
  children,
}: {
  label: string;
  summary: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}): ReactNode {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        className="dv-disclosure"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
        <span className="flex-1">{label}</span>
        <span className="text-muted-foreground text-[12px]">{summary}</span>
      </button>
      {open && <div className="flex flex-col gap-3">{children}</div>}
    </div>
  );
}

function CopyKey({ text: value, name }: { text: string; name: string }): ReactNode {
  const [copied, setCopied] = useState(false);
  return (
    <MonitorButton
      size="sm"
      variant="ghost"
      aria-label={`Copy public key ${name}`}
      onClick={(e) => {
        e.stopPropagation();
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? "Copied" : "Copy"}
    </MonitorButton>
  );
}

function KeyPicker({ value, onSelect }: { value: string; onSelect: (key: SshKeyOption) => void }) {
  const [data, setData] = useState<{ keys: SshKeyOption[]; warning?: string } | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [version, setVersion] = useState(0);
  const [showCreate, setShowCreate] = useState(false);
  const [keyName, setKeyName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const [created, setCreated] = useState<SshKeyOption | null>(null);
  const createInFlight = useRef(false);
  /** Create on the MCP host, then select only the path in this unsaved device draft. */
  async function createKey() {
    if (createInFlight.current) return;
    createInFlight.current = true;
    setCreating(true);
    setCreateError("");
    try {
      const result = await postJson<{ key?: SshKeyOption; error?: string }>(
        "/api/config/ssh-keys",
        { name: keyName.trim() },
      );
      if (!result.key) throw new Error(result.error || "Could not create the key.");
      const key = result.key;
      setCreated(key);
      setQuery("");
      setError("");
      setData((current) => ({
        ...current,
        keys: [key, ...(current?.keys ?? []).filter((item) => item.path !== key.path)],
      }));
      onSelect(key);
      setShowCreate(false);
      setKeyName("");
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : "Could not create the key.");
    } finally {
      setCreating(false);
      createInFlight.current = false;
    }
  }
  useEffect(() => {
    const abort = new AbortController();
    void api<{ keys: SshKeyOption[]; warning?: string }>("/api/config/ssh-keys", abort.signal)
      .then((result) => {
        if (!abort.signal.aborted) setData(result);
      })
      .catch(() => {
        if (!abort.signal.aborted)
          setError("Could not load public keys. Refresh, or enter a private key path below.");
      });
    return () => abort.abort();
  }, [version]);
  const keys =
    data?.keys.filter((key) =>
      `${key.name} ${key.path} ${key.type} ${key.fingerprint}`
        .toLowerCase()
        .includes(query.toLowerCase()),
    ) ?? [];
  const pick = (key: SshKeyOption) => {
    if (key.usable) onSelect(key);
  };
  return (
    <div className="monitor-fl" aria-label="Public keys on this MCP host" role="group">
      <div className="flex items-center gap-2">
        <span className="monitor-label flex-1">Public keys on this MCP host</span>
        <MonitorButton
          size="sm"
          variant="ghost"
          aria-label="Refresh public keys"
          disabled={creating}
          onClick={() => {
            setData(null);
            setError("");
            setVersion(version + 1);
          }}
        >
          Refresh
        </MonitorButton>
        <MonitorButton
          size="sm"
          disabled={creating}
          aria-expanded={showCreate}
          icon={<Plus aria-hidden="true" />}
          onClick={() => {
            setShowCreate(!showCreate);
            setCreateError("");
          }}
        >
          Create key
        </MonitorButton>
      </div>
      {showCreate && (
        <div className="monitor-note flex-col" role="group" aria-label="Create SSH key">
          <div className="flex w-full items-center gap-2">
            <b className="text-foreground flex-1 font-[510]">New SSH key</b>
            <span className="monitor-chip">RSA · 3072 bit</span>
          </div>
          <Field label="Key name" className="w-full" id="ssh_create_name">
            <TextInput
              mono
              value={keyName}
              onChange={setKeyName}
              disabled={creating}
              placeholder="mikrotik_home"
              autoComplete="off"
            />
          </Field>
          <p className="text-muted-foreground text-[12px]">
            Creates a key pair in the .ssh folder of the MCP host, with no passphrase so MCP can use
            it unattended. Only the owner can read the private file. Existing files are never
            replaced, and the files stay even if you cancel this router.
          </p>
          {createError && (
            <p role="alert" className="monitor-err">
              {createError}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <MonitorButton
              size="sm"
              variant="inverse"
              disabled={creating || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(keyName.trim())}
              onClick={() => void createKey()}
            >
              {creating ? "Generating key…" : "Generate & select key"}
            </MonitorButton>
            <MonitorButton
              size="sm"
              variant="ghost"
              disabled={creating}
              onClick={() => setShowCreate(false)}
            >
              Cancel
            </MonitorButton>
          </div>
        </div>
      )}
      {created && (
        <div className="monitor-note flex-col" data-tone="warn" role="status">
          <b className="text-foreground font-[510]">Public key ready to import</b>
          <code className="w-full font-mono text-[11px] break-all">{created.fingerprint}</code>
          <TextArea
            aria-label="Generated public key"
            readOnly
            mono
            value={created.publicKey}
            onChange={() => {}}
            rows={3}
            className="w-full"
          />
          <CopyKey text={created.publicKey} name={created.name} />
          <p className="text-muted-foreground text-[12px]">
            Save this as {created.name}.pub, upload it in WinBox under Files, then import it under
            System → Users → SSH Keys for the login user. Never upload the private file.
          </p>
          <p className="text-muted-foreground text-[12px]">
            Importing a key can turn off password SSH login for that user. Keep your current session
            open and test the key before you disconnect. Nothing on the router has changed.
          </p>
        </div>
      )}
      {data && data.keys.length > 3 && (
        <MonitorSearch
          label="Search public keys"
          placeholder="Search name, path or fingerprint"
          value={query}
          onChange={setQuery}
        />
      )}
      <div
        role="listbox"
        aria-label="Available public keys"
        aria-busy={!data && !error}
        className="dv-keys"
      >
        {!data && !error && (
          <p role="status" className="text-muted-foreground px-3 py-2.5 text-[12px]">
            Reading public keys…
          </p>
        )}
        {error && (
          <p role="alert" className="monitor-err px-3 py-2.5">
            {error}
          </p>
        )}
        {data && !keys.length && (
          <p className="text-muted-foreground px-3 py-2.5 text-[12px]">
            {query
              ? "No matching public keys."
              : "No public keys yet. Create one above, or enter a private key path below."}
          </p>
        )}
        {keys.map((key) => {
          const selected = value === key.path;
          return (
            <div
              key={key.path}
              role="option"
              aria-selected={selected}
              aria-disabled={!key.usable}
              aria-label={`Use key ${key.name}`}
              tabIndex={key.usable ? 0 : -1}
              className="dv-key"
              onClick={() => pick(key)}
              onKeyDown={(e: KeyboardEvent) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  pick(key);
                }
              }}
            >
              <span className="dv-radio" aria-hidden="true" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-center gap-2">
                  <span className="text-foreground font-mono text-[13px]">{key.name}</span>
                  <span className="monitor-chip">{key.type}</span>
                </span>
                <span className="text-muted-foreground truncate font-mono text-[11px]">
                  {key.usable ? key.fingerprint : "No matching private key next to this file"}
                </span>
                <span
                  className={cn(
                    "truncate font-mono text-[11px]",
                    key.usable ? "text-muted-foreground" : "text-destructive",
                  )}
                >
                  {key.path}.pub
                </span>
              </span>
              <CopyKey text={key.publicKey} name={key.name} />
            </div>
          );
        })}
      </div>
      {data?.warning && (
        <p role="status" className="monitor-hint">
          {data.warning}
        </p>
      )}
      <span className="monitor-hint">
        Add the public key to the router user before you test. Keys with a broken file can't be
        picked.
      </span>
    </div>
  );
}

/** Local form state is committed to the shared safe-apply draft only on explicit acceptance. */
export function DeviceEditor({
  cfg,
  name,
  isNew,
  cloneFrom,
  onApply,
  onSave,
  saveNotice,
  onCancel,
  advanced,
}: {
  cfg: Draft;
  name: string;
  isNew: boolean;
  cloneFrom?: string;
  onApply: (cfg: Draft) => void;
  onSave: (cfg: Draft, newName?: string) => Promise<boolean>;
  saveNotice: string;
  onCancel: () => void;
  advanced: (
    device: Draft,
    onField: (key: string, value: unknown) => void,
    transport: string,
  ) => ReactNode;
}) {
  const devices = cfg.devices as Record<string, Draft>;
  const initial = devices[name];
  const [dev, setDev] = useState(() => structuredClone(initial));
  const [newName, setNewName] = useState(name);
  const [step, setStep] = useState(0);
  const [transport, setTransport] = useState(initial.mac ? "mac" : initial.api ? "rest" : "ssh");
  const [auth, setAuth] = useState(initial.privateKey || initial.keyFilename ? "key" : "password");
  const [keySource, setKeySource] = useState(initial.privateKey ? "inline" : "file");
  const [keyMeta, setKeyMeta] = useState<SshKeyOption | null>(null);
  const [inlineVisible, setInlineVisible] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [discard, setDiscard] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const inFlight = useRef(false);
  const busy = saving || testing;
  const [test, setTest] = useState<(ConnectionResult & { snapshot: string; at: number }) | null>(
    null,
  );
  const content = useRef<HTMLDivElement>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const toTop = () => content.current?.parentElement?.scrollTo?.({ top: 0 });
  const snapshot = JSON.stringify(dev);
  const currentTest = test?.snapshot === snapshot ? test : null;
  const dirty = newName !== name || snapshot !== JSON.stringify(initial);
  const setField = (key: string, value: unknown) => {
    setErrors({});
    setDiscard(false);
    setDev((current) => {
      const next = setDraftField(current, key, value);
      if (key === "keyFilename" && value !== current.keyFilename) delete next.keyPassphrase;
      return next;
    });
  };
  const changeTransport = (value: string) => {
    setTransport(value);
    setErrors({});
    setDev((current) => {
      const next: Draft = { ...current, api: value === "rest" };
      if (value !== "mac")
        for (const key of ["mac", "sourceMac", "macHost", "macPort"]) delete next[key];
      else delete next.fallbackHosts;
      return next;
    });
  };
  const changeAuth = (value: string) => {
    setAuth(value);
    setErrors({});
    if (value === "password")
      setDev(({ privateKey: _key, keyFilename: _file, keyPassphrase: _phrase, ...rest }) => rest);
  };
  const selectKeyFile = (key: SshKeyOption) => {
    setKeySource("file");
    setKeyMeta(key);
    setDev((current) => {
      if (current.keyFilename === key.path && !current.privateKey) return current;
      const { privateKey: _key, keyPassphrase: _phrase, ...rest } = current;
      return { ...rest, keyFilename: key.path };
    });
    setErrors({});
  };
  const validate = (through: number) => {
    const issues: Record<string, string> = {};
    const nn = newName.trim();
    if (!nn) issues.name = "Give this router a name.";
    else if (nn !== name && Object.hasOwn(devices, nn))
      issues.name = `A router named ${nn} already exists. Pick another name.`;
    if (transport === "mac") {
      if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(text(dev.mac)))
        issues.mac = "Enter a MAC address such as 48:A9:8A:C6:42:F7.";
    } else {
      const jumpIssue = jumpHostIssue(dev, devices, name);
      if (jumpIssue) issues.form = jumpIssue;
      if (!text(dev.host).trim() || /[\s/]/.test(text(dev.host)))
        issues.host = "Enter an IP address or hostname, without a URL or spaces.";
      const hosts = [
        text(dev.host),
        ...(Array.isArray(dev.fallbackHosts) ? dev.fallbackHosts : []),
      ];
      if (hosts.some((h) => typeof h !== "string" || !h.trim()))
        issues.host = "Enter every management address or remove the empty row.";
      else if (new Set(hosts.map((h) => h.toLowerCase())).size !== hosts.length)
        issues.host = "Each management address must be unique.";
      if (
        !Number.isInteger(Number(dev.port ?? 22)) ||
        Number(dev.port ?? 22) < 1 ||
        Number(dev.port ?? 22) > 65535
      )
        issues.port = "Use a port from 1 to 65535.";
    }
    if (through > 0) {
      if (!text(dev.username).trim()) issues.username = "Enter the RouterOS username.";
      if (transport !== "mac" && auth === "key") {
        if (keySource === "inline" && !text(dev.privateKey).trim())
          issues.privateKey = "Enter a private key or choose a key file.";
        if (
          keySource === "file" &&
          (!text(dev.keyFilename).trim() || text(dev.keyFilename).trim().endsWith(".pub"))
        )
          issues.keyFilename = "Use the private key path, not the .pub file.";
      }
    }
    setErrors(issues);
    return !Object.keys(issues).length;
  };
  const go = (next: number) => {
    if (inFlight.current) return;
    if (next > step && !validate(next - 1)) return;
    setStep(next);
    setDiscard(false);
    toTop();
  };
  const close = () => {
    if (!inFlight.current) dirty ? setDiscard(true) : onCancel();
  };
  const apply = async (connectAndSave = false) => {
    if (inFlight.current || !validate(2)) return;
    inFlight.current = true;
    setSaving(true);
    if (connectAndSave) setTest(null);
    try {
      const next = renameDevice(
        { ...cfg, devices: { ...devices, [name]: dev } },
        name,
        newName.trim(),
      );
      const result = await postJson<{
        ok: boolean;
        errors?: { path: string; message: string }[];
        error?: string;
      }>("/api/config/validate?scope=devices", next);
      if (!mounted.current) return;
      if (!result.ok) {
        setErrors({
          form:
            result.errors?.map((e) => `${e.path}: ${e.message}`).join(" · ") ||
            result.error ||
            "Validation unavailable. Try again.",
        });
        return;
      }
      if (!connectAndSave) {
        onApply(next);
        return;
      }
      if (!isNew) {
        setStep(2);
        toTop();
      }
      setTesting(true);
      const connection = await testDeviceConnection(
        newName.trim(),
        (next.devices as Record<string, Draft>)[newName.trim()],
        next.devices,
      );
      if (!mounted.current) return;
      setTesting(false);
      setTest({ ...connection, snapshot, at: Date.now() });
      if (!connection.ok) return;
      if (!(await (isNew ? onSave(next, newName.trim()) : onSave(next))) && mounted.current)
        setErrors({
          form: "The connection worked, but the save was not confirmed. Check the saved routers before you try again. Your form is still here.",
        });
    } catch (error) {
      if (mounted.current)
        setErrors({
          form:
            error instanceof Error
              ? error.message
              : connectAndSave
                ? "Connect & save did not finish. Check the saved routers before you try again."
                : "Could not validate the draft. Nothing was saved. Try again.",
        });
    } finally {
      inFlight.current = false;
      if (mounted.current) {
        setSaving(false);
        setTesting(false);
      }
    }
  };
  const probe = async () => {
    if (inFlight.current || !validate(2)) return;
    inFlight.current = true;
    setTesting(true);
    setTest(null);
    if (!isNew) {
      setStep(2);
      toTop();
    }
    const result = await testDeviceConnection(name, dev, { ...devices, [name]: dev });
    inFlight.current = false;
    if (mounted.current) {
      setTest({ ...result, snapshot, at: Date.now() });
      setTesting(false);
    }
  };
  const fieldId = (key: string) => (key === "name" ? "dev_name" : `f_${key}`);
  const input = (key: string, placeholder = "", mono = true) => (
    <TextInput
      mono={mono}
      placeholder={placeholder}
      value={key === "name" ? newName : text(dev[key])}
      invalid={errors[key] ? true : undefined}
      autoComplete="off"
      spellCheck={false}
      onChange={(value) => {
        if (key === "name") {
          setNewName(value);
          setErrors({});
        } else setField(key, value);
      }}
    />
  );

  const hosts = [text(dev.host), ...(Array.isArray(dev.fallbackHosts) ? dev.fallbackHosts : [])];
  const port = text(dev.port) || "22";
  const via = dev.jumpVia ? text(dev.jumpVia) : dev.jumpHost ? "a bastion" : "";
  const route =
    transport === "mac"
      ? "MAC-Telnet · layer 2"
      : `${transport === "rest" ? "REST + SSH" : "SSH"} · port ${port} · ${via ? `via ${via}` : "direct"}`;
  const timeout = Number(dev.timeoutMs ?? 10000) / 1000;
  const signIn =
    transport === "mac" || auth === "password"
      ? "Password"
      : keySource === "inline"
        ? "Inline SSH key"
        : keyMeta && keyMeta.path === text(dev.keyFilename)
          ? `SSH key · ${keyMeta.name} (${keyMeta.type})`
          : "SSH key file";
  const result = testing
    ? {
        tone: "default",
        title: "Connecting to your router…",
        text: "Read-only connection check. No settings are applied.",
      }
    : currentTest
      ? {
          tone: currentTest.ok ? "good" : "bad",
          title: currentTest.ok ? "Connection verified" : "Connection could not be verified",
          text: currentTest.label,
        }
      : {
          tone: "default",
          title: "Not tested yet",
          text: test
            ? "Settings changed. Test again to check this draft."
            : "A test is optional. You can save a router that is offline too.",
        };

  // Field errors show under their field; the rest (and those on another step) go here.
  const shownHere: string[] =
    step === 0
      ? ["name", "mac", "host", "port"]
      : step === 1
        ? ["username", "privateKey", "keyFilename"]
        : [];
  const elsewhere = Object.entries(errors).filter(([key]) => !shownHere.includes(key));

  const addressFields = (
    <>
      {transport === "mac" ? (
        <Field label="MAC address" error={errors.mac} id={fieldId("mac")}>
          {input("mac", "48:A9:8A:C6:42:F7")}
        </Field>
      ) : (
        <div className="monitor-fl">
          <div className="flex items-center gap-2">
            <span className="monitor-label flex-1">
              {isNew ? "Router address" : "Management addresses"}
            </span>
            {!isNew && <span className="monitor-hint">Automatic failover</span>}
          </div>
          <DeviceAddressesEditor
            compact={isNew}
            host={text(dev.host)}
            fallbackHosts={Array.isArray(dev.fallbackHosts) ? dev.fallbackHosts : []}
            invalid={!!errors.host}
            onChange={(host, fallbackHosts) => {
              setDev(({ fallbackHosts: _old, ...current }) => ({
                ...current,
                host,
                ...(fallbackHosts.length ? { fallbackHosts } : {}),
              }));
              setErrors({});
              setDiscard(false);
            }}
          />
          {errors.host && (
            <span role="alert" className="monitor-err">
              {errors.host}
            </span>
          )}
        </div>
      )}
    </>
  );
  const portField = (
    <>
      {transport !== "mac" && (
        <Field label="SSH port" error={errors.port} id={fieldId("port")}>
          <NumberInput
            allowEmpty
            placeholder="22"
            className="tabular-nums"
            value={dev.port == null || dev.port === "" ? null : Number(dev.port)}
            invalid={errors.port ? true : undefined}
            onChange={(value) => setField("port", value ?? "")}
          />
        </Field>
      )}
    </>
  );
  const tagField = (
    <div className="dv-tags">
      <MultiSelect
        label="Tags"
        noun="tag"
        placeholder="Add a tag"
        allowCustom
        value={Array.isArray(dev.tags) ? dev.tags : []}
        options={[
          ...new Set(
            Object.values(devices).flatMap((device) =>
              Array.isArray(device.tags) ? device.tags : [],
            ),
          ),
        ].map((t) => ({ value: t, label: t }))}
        onChange={(tags) => setField("tags", tags)}
        disabled={busy}
      />
    </div>
  );
  const extraSettings = (
    <>
      {transport !== "mac" && (
        <DeviceJumpHost
          device={dev}
          devices={devices}
          name={name}
          disabled={busy}
          onChange={(next) => {
            setDev(next);
            setErrors({});
            setDiscard(false);
          }}
        />
      )}
      <Disclosure label="Connection options" summary={`Timeout ${timeout} s`}>
        {advanced(dev, setField, transport)}
      </Disclosure>
      <div className="flex items-start gap-3">
        <span className="flex flex-1 flex-col">
          <span className="text-foreground text-[13px]">Available to MCP</span>
          <span className="text-muted-foreground text-[12px]">
            Turn off to keep the router in your list without tool access.
          </span>
        </span>
        <MonitorSwitch
          checked={dev.disabled !== true}
          label="Available to MCP"
          onChange={(value) => setField("disabled", !value)}
        />
      </div>
    </>
  );
  const authControls = (
    <>
      <Field label="Username" className="max-w-80" error={errors.username} id={fieldId("username")}>
        {input("username", "admin")}
      </Field>
      {transport !== "mac" && (
        <div className="monitor-fl">
          <span className="monitor-label">Sign in with</span>
          <Segmented
            className="self-start"
            label="Sign in with"
            value={auth}
            options={[
              { value: "password", label: "Password" },
              { value: "key", label: "SSH key" },
            ]}
            onChange={changeAuth}
          />
        </div>
      )}
    </>
  );
  const credentials = (
    <>
      {typeof dev[CREDENTIAL_SOURCE] === "string" && (
        <div className="monitor-note">
          <span>
            <b className="text-foreground font-[510]">Copied credentials.</b> Secrets you leave
            unchanged come from {text(dev[CREDENTIAL_SOURCE])}.
          </span>
        </div>
      )}
      {transport !== "mac" && auth === "key" ? (
        <>
          <KeyPicker
            value={keySource === "file" ? text(dev.keyFilename) : ""}
            onSelect={selectKeyFile}
          />
          {keySource === "file" ? (
            <div className="dv-grid-key">
              <Field
                label="Private key path"
                hint="The private file, not the .pub one."
                error={errors.keyFilename}
                id={fieldId("keyFilename")}
              >
                {input("keyFilename", "~/.ssh/id_ed25519")}
              </Field>
              <SecretField
                label="Key passphrase"
                optional
                value={dev.keyPassphrase}
                onChange={(value) => setField("keyPassphrase", value)}
              />
            </div>
          ) : (
            <div className="monitor-fl">
              <div className="flex items-center gap-2">
                <span className="monitor-label flex-1">Inline private key</span>
                <MonitorButton
                  size="sm"
                  variant="ghost"
                  onClick={() => setInlineVisible(!inlineVisible)}
                >
                  {inlineVisible ? "Hide key" : "Edit key"}
                </MonitorButton>
              </div>
              {inlineVisible ? (
                <TextArea
                  aria-label="Inline private key"
                  mono
                  invalid={errors.privateKey ? true : undefined}
                  value={dev.privateKey === REDACTED ? "" : text(dev.privateKey)}
                  placeholder={
                    dev.privateKey === REDACTED
                      ? "The stored key stays until you paste a new one"
                      : "Paste a PEM or OpenSSH private key"
                  }
                  onChange={(value) => setField("privateKey", value)}
                />
              ) : (
                <span className="monitor-hint">
                  {dev.privateKey ? "The private key is hidden." : "Choose Edit key to paste one."}
                </span>
              )}
              {errors.privateKey && (
                <span role="alert" className="monitor-err">
                  {errors.privateKey}
                </span>
              )}
              <SecretField
                label="Key passphrase"
                optional
                value={dev.keyPassphrase}
                onChange={(value) => setField("keyPassphrase", value)}
              />
            </div>
          )}
          <MonitorButton
            size="sm"
            variant="ghost"
            className="self-start pl-0"
            onClick={() => {
              setKeySource(keySource === "file" ? "inline" : "file");
              setDev(
                ({ privateKey: _key, keyFilename: _file, keyPassphrase: _phrase, ...rest }) => rest,
              );
              setInlineVisible(true);
            }}
          >
            {keySource === "file" ? "Paste a private key instead" : "Use a key file instead"}
          </MonitorButton>
          <Disclosure
            label="Password fallback"
            summary={transport === "rest" ? "Needed for REST" : "Optional for SSH"}
            defaultOpen={transport === "rest"}
          >
            <SecretField
              label="Password"
              value={dev.password}
              onChange={(value) => setField("password", value)}
            />
          </Disclosure>
        </>
      ) : (
        <>
          <SecretField
            label="Password"
            value={dev.password}
            onChange={(value) => setField("password", value)}
          />
          {!isNew && (
            <span className="monitor-hint">Leave the field empty to keep the stored password.</span>
          )}
        </>
      )}
    </>
  );
  const testResult = (
    <div role="status" className="monitor-note dv-result items-center" data-result={result.tone}>
      {result.tone !== "default" && (
        <span className="dv-result-icon" aria-hidden="true">
          {result.tone === "bad" ? <X /> : <Check />}
        </span>
      )}
      <span className="flex flex-1 flex-col">
        <span className="text-foreground font-[510]">{result.title}</span>
        <span className="text-muted-foreground text-[12px]">{result.text}</span>
      </span>
      {currentTest && (
        <span className="text-muted-foreground text-[12px]">
          Tested {clockTime(currentTest.at)}
        </span>
      )}
    </div>
  );

  const footer = discard ? (
    <>
      <span role="alert" className="text-foreground flex-1 text-[13px]">
        Discard the changes in this form?
      </span>
      <MonitorButton size="sm" variant="ghost" onClick={() => setDiscard(false)}>
        Keep editing
      </MonitorButton>
      <MonitorButton size="sm" variant="danger" onClick={onCancel}>
        Discard form
      </MonitorButton>
    </>
  ) : isNew ? (
    <div className="dv-create-actions">
      <MonitorButton size="sm" variant="ghost" disabled={busy} onClick={close}>
        Cancel
      </MonitorButton>
      <MonitorButton size="sm" disabled={busy} onClick={() => void probe()}>
        {testing && !saving ? "Testing…" : "Test connection"}
      </MonitorButton>
      <MonitorButton
        size="sm"
        variant="primary"
        icon={<Cable />}
        disabled={busy}
        onClick={() => void apply(true)}
      >
        {testing && saving ? "Connecting…" : saving ? "Saving…" : "Connect & save"}
      </MonitorButton>
    </div>
  ) : (
    <>
      <MonitorButton size="sm" disabled={busy} onClick={close}>
        Cancel
      </MonitorButton>
      <span className="dv-foot-hint monitor-hint mr-1.5 flex-1 text-right">
        Draft only · not applied
      </span>
      {step > 0 && (
        <MonitorButton size="sm" variant="ghost" disabled={busy} onClick={() => go(step - 1)}>
          Back
        </MonitorButton>
      )}
      {step < 2 ? (
        <MonitorButton
          size="sm"
          variant="primary"
          icon={<ChevronRight aria-hidden="true" />}
          disabled={busy}
          onClick={() => go(step + 1)}
        >
          Continue
        </MonitorButton>
      ) : (
        <>
          <MonitorButton size="sm" disabled={busy} onClick={() => void probe()}>
            {testing && !saving ? "Testing…" : "Test connection"}
          </MonitorButton>
          <MonitorButton size="sm" disabled={busy} onClick={() => void apply()}>
            {isNew ? "Add to draft" : "Update draft"}
          </MonitorButton>
          <MonitorButton
            size="sm"
            variant="inverse"
            disabled={busy}
            onClick={() => void apply(true)}
          >
            {saving ? "Saving…" : "Connect & save"}
          </MonitorButton>
        </>
      )}
    </>
  );

  return (
    <MonitorDialog
      open
      onOpenChange={(open) => {
        if (open) return;
        // An open picker takes Escape first; it must not also close the form.
        const active = document.activeElement;
        if (
          active instanceof HTMLElement &&
          active.getAttribute("role") === "combobox" &&
          active.getAttribute("aria-expanded") === "true"
        )
          return;
        close();
      }}
      eyebrow={isNew ? undefined : "Router setup · edit connection"}
      title={
        isNew ? (
          <span className="dv-create-title">
            <span aria-hidden="true">{cloneFrom ? <Copy /> : <Router />}</span>
            {cloneFrom ? "Clone router" : "Add a router"}
          </span>
        ) : (
          `Edit ${name}`
        )
      }
      description={
        isNew
          ? cloneFrom
            ? `Starting from ${cloneFrom}. Choose a name and connection for the new router.`
            : "The MCP host stores your connection settings and credentials."
          : "Edit the connection, then test or save your changes."
      }
      width={isNew ? 620 : 880}
      dismissible={false}
      closeDisabled={busy}
      footer={footer}
    >
      {isNew ? (
        <fieldset className="dv-create" disabled={busy}>
          <div className="dv-create-block">
            <div className="dv-create-identity">
              <Field label="Device name" error={errors.name} id={fieldId("name")}>
                {input("name", "Branch router", false)}
              </Field>
              <div className="monitor-fl">
                <span className="monitor-label">Protocol</span>
                <Segmented
                  label="Transport"
                  value={transport}
                  options={TRANSPORTS.map(([value, label]) => ({ value, label }))}
                  onChange={changeTransport}
                />
              </div>
            </div>
            <div className={transport === "mac" ? undefined : "dv-create-address"}>
              {addressFields}
              {portField}
            </div>
          </div>
          <section className="dv-create-block dv-create-login" aria-label="Authentication">
            <h3>
              <KeyRound aria-hidden="true" /> Authentication
            </h3>
            <div className="dv-create-identity">{authControls}</div>
            {credentials}
          </section>
          <details className="dv-create-options">
            <summary>
              <SlidersHorizontal aria-hidden="true" /> More options{" "}
              <ChevronDown aria-hidden="true" />
            </summary>
            <div className="dv-create-block">
              <Field label="Description" optional id={fieldId("description")}>
                {input("description", "Office gateway", false)}
              </Field>
              {tagField}
              {extraSettings}
              <MonitorButton
                size="sm"
                className="self-start"
                disabled={busy}
                onClick={() => void apply()}
              >
                Add to draft
              </MonitorButton>
            </div>
          </details>
          {(testing || test) && testResult}
          {errors.form && (
            <div role="alert" className="monitor-note" data-tone="bad">
              {errors.form}
            </div>
          )}
        </fieldset>
      ) : (
        <div ref={content} className="dv-ed">
          <div className="dv-ed-side">
            <PanelScrollArea orientation="horizontal">
              <nav aria-label="Steps" className="flex flex-col gap-1">
                {STEPS.map(([label, sub], index) => (
                  <button
                    type="button"
                    key={label}
                    className="dv-step"
                    disabled={busy}
                    aria-current={step === index ? "step" : undefined}
                    data-done={index < step || undefined}
                    onClick={() => go(index)}
                  >
                    <span className="dv-step-n" aria-hidden="true">
                      {index < step ? <Check /> : `0${index + 1}`}
                    </span>
                    <span className="flex flex-col">
                      <span className="dv-step-label">{label}</span>
                      <span className="dv-step-sub text-muted-foreground text-[12px] leading-4">
                        {sub}
                      </span>
                    </span>
                  </button>
                ))}
              </nav>
            </PanelScrollArea>
            <div className="glass dv-route" aria-label="Connection preview">
              <span className="dv-section">Connection</span>
              <div className="flex flex-col items-start">
                <div className="flex items-center gap-2">
                  <StatusDot tone="good" pulse />
                  <span className="flex flex-col">
                    <span className="text-foreground text-[13px] font-semibold">MCP host</span>
                    <span className="monitor-hint">Credentials stay here</span>
                  </span>
                </div>
                <div className="dv-route-link">
                  <svg width="8" height="41" aria-hidden="true">
                    <line
                      x1="4"
                      y1="2"
                      x2="4"
                      y2="39"
                      stroke="var(--sig)"
                      strokeWidth="2"
                      strokeDasharray="4 4"
                    />
                  </svg>
                  <span className="monitor-hint truncate font-mono">{route}</span>
                </div>
                <div className="flex min-w-0 max-w-full items-center gap-2">
                  <StatusDot tone={currentTest?.ok ? "good" : currentTest ? "bad" : "default"} />
                  <span className="flex min-w-0 flex-col">
                    <span className="text-foreground truncate font-mono text-[13px] font-semibold">
                      {newName.trim() || "New router"}
                    </span>
                    <span className="monitor-hint truncate font-mono">
                      {transport === "mac" ? text(dev.mac) : text(dev.host) || "Router address"}
                    </span>
                  </span>
                </div>
              </div>
            </div>
            <p className="monitor-hint">
              This sets how MCP reaches the router. Nothing on the router changes.
            </p>
          </div>
          <fieldset disabled={busy} className="dv-ed-body">
            <h3 className="text-emphasis text-[16px] leading-[21px] font-semibold">
              {HEADINGS[step]}
            </h3>
            {step === 0 && (
              <>
                <div className="dv-grid-2">
                  <Field label="Device name" error={errors.name} id={fieldId("name")}>
                    {input("name", "home-router", false)}
                  </Field>
                  <Field label="Description" optional id={fieldId("description")}>
                    {input("description", "Home · hAP ax³", false)}
                  </Field>
                </div>
                <div className="monitor-fl">
                  <span className="monitor-label">How MCP connects</span>
                  <div role="radiogroup" aria-label="Transport" className="dv-grid-3">
                    {TRANSPORTS.map(([value, label, hint]) => (
                      <button
                        type="button"
                        key={value}
                        role="radio"
                        aria-checked={transport === value}
                        aria-label={label}
                        className="monitor-choice"
                        onClick={() => changeTransport(value)}
                      >
                        <span className="font-[510]">{label}</span>
                        <small>{hint}</small>
                      </button>
                    ))}
                  </div>
                </div>
                {addressFields}
                <div className={transport === "mac" ? undefined : "dv-grid-port"}>
                  {portField}
                  {tagField}
                </div>
                {extraSettings}
              </>
            )}
            {step === 1 && (
              <>
                {authControls}
                {credentials}
              </>
            )}
            {step === 2 && (
              <>
                <div className="dv-review">
                  <div className="border-border flex items-center gap-2.5 border-b px-4 py-3.5">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-emphasis truncate font-mono text-[14px]">
                        {newName.trim()}
                      </span>
                      {text(dev.description) && (
                        <span className="text-muted-foreground truncate text-[12px]">
                          {text(dev.description)}
                        </span>
                      )}
                    </span>
                    <StatusBadge tone={dev.disabled ? "default" : "good"}>
                      {dev.disabled ? "Off for MCP" : "Ready for draft"}
                    </StatusBadge>
                  </div>
                  <dl className="monitor-facts dv-review-facts px-4 py-3.5">
                    {transport === "mac" ? (
                      <>
                        <dt>MAC address</dt>
                        <dd className="font-mono text-[12px]">{text(dev.mac)}</dd>
                      </>
                    ) : (
                      <>
                        <dt>Address priority</dt>
                        <dd className="font-mono text-[12px]">{hosts.join(" → ")}</dd>
                      </>
                    )}
                    <dt>Connection</dt>
                    <dd>
                      {transport === "mac"
                        ? "MAC-Telnet"
                        : `${transport === "rest" ? "REST + SSH" : "SSH"}, port ${port}${via ? `, via ${via}` : ""}`}
                    </dd>
                    <dt>Username</dt>
                    <dd className="font-mono text-[12px]">{text(dev.username)}</dd>
                    <dt>Sign in</dt>
                    <dd>{signIn}</dd>
                    <dt>Timeout</dt>
                    <dd>{timeout} s</dd>
                    {dev.keyFilename && auth === "key" ? (
                      <>
                        <dt>Private key path</dt>
                        <dd className="font-mono text-[12px]">{text(dev.keyFilename)}</dd>
                      </>
                    ) : null}
                  </dl>
                </div>
                {testResult}
                <p className="text-muted-foreground text-[12px]">
                  The test opens a session and runs one read. It isn't an ICMP ping.
                </p>
                <div className="monitor-note">
                  <span className="text-fg-secondary flex-1">
                    <b className="text-foreground font-[510]">Nothing saved yet.</b>{" "}
                    {isNew ? "Add to draft" : "Update draft"} keeps it in Manage routers until you
                    save there. {saveNotice}
                  </span>
                </div>
              </>
            )}
            {elsewhere.length > 0 && (
              <div role="alert" className="monitor-note flex-col" data-tone="bad">
                {elsewhere.map(([key, message]) => (
                  <span key={key}>{message}</span>
                ))}
              </div>
            )}
          </fieldset>
        </div>
      )}
    </MonitorDialog>
  );
}
