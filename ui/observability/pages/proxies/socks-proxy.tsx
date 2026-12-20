import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { Settings2 } from "lucide-react";
import { ProxyHeader } from "./proxy-overview";
import { ProxySessionAudit } from "./proxy-session-audit";
import { ProxyUsage } from "./proxy-usage";
import { postJson } from "../../services/api";
import { DetailList, Field, Switch, TextInput } from "../../kit";
import {
  MonitorButton,
  MonitorDialog,
  MonitorEmpty,
  MonitorNote,
  MonitorPanel,
  MonitorTabs,
  StatusBadge,
} from "../../components/monitoring-ui";
import { ProxyDevice, useProxyRead } from "./proxy-board";
import type { DevicesPayload } from "../../types";

interface Container {
  name: string;
  state: string;
  startOnBoot: boolean;
  logging: boolean;
  memoryMax: string;
  memoryCurrent: string;
  interface: string;
  comment: string;
}
interface Service {
  configured: boolean;
  container?: Container;
  endpoint?: { host: string; port: number };
  capabilities: { start: boolean; stop: boolean; settings: boolean };
  radiusServer?: string;
  native?: Record<string, string>;
  routing?: { comment: string; action: string; table?: string; destinationList?: string }[];
}
type Settings = Pick<Container, "startOnBoot" | "logging" | "memoryMax">;
type Action = "start" | "stop" | "settings";
const tabs = [
  { value: "usage", label: "Overview" },
  { value: "service", label: "Service" },
  { value: "paths", label: "Traffic paths" },
  { value: "native", label: "Native RouterOS" },
  { value: "audit", label: "Audit" },
] as const;
type Tab = (typeof tabs)[number]["value"];

export function SocksProxyView({ devices }: { devices: DevicesPayload | null }) {
  return (
    <ProxyDevice devices={devices}>
      {(device, picker) => <SocksWorkspace device={device} picker={picker} />}
    </ProxyDevice>
  );
}
function SocksWorkspace({ device, picker }: { device: string; picker: ReactNode }) {
  const [revision, setRevision] = useState(0);
  const [tab, setTab] = useState<Tab>("usage");
  const path = `/api/socks/service?device=${encodeURIComponent(device)}`;
  const { data, error: loadError } = useProxyRead<Service>(path, revision, 30_000, {
    retainOnError: false,
  });
  const container = data?.container;
  const [action, setAction] = useState<Action | null>(null);
  const [settings, setSettings] = useState<Settings>({
    startOnBoot: false,
    logging: false,
    memoryMax: "",
  });
  const initialSettings = useRef(settings);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  function open(next: Action) {
    if (!container) return;
    setError("");
    setNotice("");
    initialSettings.current = {
      startOnBoot: container.startOnBoot,
      logging: container.logging,
      memoryMax: container.memoryMax,
    };
    setSettings(initialSettings.current);
    setAction(next);
  }
  async function apply() {
    if (!container || !action || lock.current) return;
    const changes: Partial<Settings> = {};
    if (action === "settings") {
      if (settings.startOnBoot !== initialSettings.current.startOnBoot)
        changes.startOnBoot = settings.startOnBoot;
      if (settings.logging !== initialSettings.current.logging) changes.logging = settings.logging;
      if (settings.memoryMax !== initialSettings.current.memoryMax)
        changes.memoryMax = settings.memoryMax.trim();
      if (Object.keys(changes).length === 0) {
        setAction(null);
        return;
      }
    }
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await postJson<{ ok?: boolean; error?: string }>(path, { action, ...changes });
      if (!result.ok || result.error)
        throw new Error(result.error || "The router did not confirm the change.");
      setNotice(
        action === "settings"
          ? "Container settings saved."
          : `${action === "start" ? "Start" : "Stop"} requested. Refresh to check the container state.`,
      );
      setAction(null);
      setRevision((n) => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to update the container.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const navigation = (
    <MonitorTabs label="SOCKS5 management" value={tab} onChange={setTab} tabs={[...tabs]} />
  );
  const running = container?.state
    .toLowerCase()
    .split(/[,\s]+/)
    .includes("running");
  return (
    <section className="proxy-workspace" data-protocol="socks5">
      <ProxyHeader
        protocol="socks5"
        device={device}
        picker={picker}
        state={
          loadError
            ? "Service status unavailable"
            : container?.state || (data ? "No managed listener" : "Reading listener")
        }
        tone={loadError ? "warn" : running ? "good" : "default"}
        endpoint={data?.endpoint}
      />
      {navigation}
      {loadError && (
        <MonitorNote tone="bad" role="alert">
          {loadError}
        </MonitorNote>
      )}
      {notice && <MonitorNote role="status">{notice}</MonitorNote>}
      {tab === "usage" && <ProxyUsage device={device} protocol="socks5" />}
      {tab === "audit" && <ProxySessionAudit device={device} protocol="socks5" />}
      {tab !== "usage" && tab !== "audit" && !data && !loadError && (
        <MonitorEmpty compact title="Reading SOCKS5 configuration…" />
      )}
      {data && tab === "service" && (
        <>
          <MonitorPanel
            title="RADIUS-backed SOCKS5"
            extra={
              <div className="flex flex-wrap gap-2">
                {container && (
                  <StatusBadge tone={running ? "good" : "default"}>
                    {container.state || "Unknown"}
                  </StatusBadge>
                )}
                <MonitorButton
                  size="sm"
                  disabled={!container || !!loadError || !data.capabilities.settings}
                  icon={<Settings2 />}
                  onClick={() => open("settings")}
                >
                  Settings
                </MonitorButton>
              </div>
            }
          >
            {!data.configured || !container ? (
              <MonitorEmpty compact title="No managed SOCKS5 container found" />
            ) : (
              <>
                <DetailList
                  items={[
                    { label: "Container", value: container.name },
                    { label: "Interface", value: container.interface || "Unknown" },
                    { label: "RADIUS server", value: data.radiusServer || "Unknown" },
                    {
                      label: "Start on boot",
                      value: container.startOnBoot ? "Enabled" : "Disabled",
                    },
                    {
                      label: "Container logging",
                      value: container.logging ? "Enabled" : "Disabled",
                    },
                    { label: "Memory in use", value: container.memoryCurrent || "Unknown" },
                    { label: "Memory limit", value: container.memoryMax || "Unknown" },
                  ]}
                />
                <div className="mt-4 flex flex-wrap gap-2">
                  <MonitorButton
                    disabled={!!loadError || !data.capabilities.start || running}
                    onClick={() => open("start")}
                  >
                    Start
                  </MonitorButton>
                  <MonitorButton
                    disabled={!!loadError || !data.capabilities.stop || !running}
                    onClick={() => open("stop")}
                  >
                    Stop
                  </MonitorButton>
                  <MonitorButton variant="ghost" onClick={() => setRevision((n) => n + 1)}>
                    Refresh
                  </MonitorButton>
                </div>
              </>
            )}
          </MonitorPanel>
          {data.configured && (
            <MonitorPanel
              title="Connect from Telegram"
              description="Choose SOCKS5 in Telegram’s proxy settings and enter your User Manager username and password. Plain SOCKS5 sends these credentials in clear text."
            >
              {data.endpoint ? (
                <DetailList
                  items={[
                    { label: "Server", value: data.endpoint.host, mono: true },
                    { label: "Port", value: String(data.endpoint.port), mono: true },
                  ]}
                />
              ) : (
                <MonitorEmpty compact title="Public listener address unavailable" />
              )}
            </MonitorPanel>
          )}
        </>
      )}
      {data && tab === "paths" && (
        <MonitorPanel
          title="Proxy routing rules"
          description="Configured destination matches and routing tables on this router."
        >
          {data.routing?.length ? (
            <div className="divide-y divide-border">
              {data.routing.map((rule, i) => (
                <div key={i} className="grid gap-1 py-3">
                  <strong>{rule.comment || rule.action}</strong>
                  <span className="text-sm text-muted-foreground">
                    {[
                      rule.destinationList && `Destination list ${rule.destinationList}`,
                      rule.action,
                      rule.table && `Table ${rule.table}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <MonitorEmpty
              compact
              title={
                data.routing
                  ? "No matching proxy routing rules reported"
                  : "Proxy routing rules unavailable"
              }
            />
          )}
          <nav
            className="mt-4 flex flex-wrap gap-4 text-sm underline"
            aria-label="Routing management"
          >
            <a href="#service-routing">Manage service routing</a>
            <a href="#address-lists">Manage destination lists</a>
          </nav>
        </MonitorPanel>
      )}
      {data && tab === "native" && (
        <MonitorPanel
          title="Native RouterOS SOCKS"
          description="Settings reported by /ip socks. The RADIUS-backed listener runs in the managed container."
        >
          {data.native && Object.keys(data.native).length ? (
            <DetailList
              items={Object.entries(data.native).map(([label, value]) => ({ label, value }))}
            />
          ) : (
            <MonitorEmpty compact title="Native SOCKS settings unavailable" />
          )}
        </MonitorPanel>
      )}
      {action && (
        <MonitorDialog
          open
          title={
            action === "settings"
              ? "Container settings"
              : action === "stop"
                ? "Stop SOCKS5?"
                : "Start SOCKS5?"
          }
          description={
            action === "stop"
              ? `Stopping ${container?.name} disconnects active proxy clients on ${device}.`
              : `Apply to ${container?.name} on ${device}.`
          }
          confirm={action === "stop"}
          closeDisabled={busy}
          onOpenChange={(isOpen) => {
            if (!isOpen && !busy) setAction(null);
          }}
        >
          <form
            className="monitor-dialog-body grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void apply();
            }}
          >
            {action === "settings" && (
              <>
                <Switch
                  label="Start on boot"
                  checked={settings.startOnBoot}
                  onCheckedChange={(startOnBoot) => setSettings({ ...settings, startOnBoot })}
                />
                <Switch
                  label="Container logging"
                  checked={settings.logging}
                  onCheckedChange={(logging) => setSettings({ ...settings, logging })}
                />
                <Field label="Memory limit" help="Use a RouterOS memory value, for example 192MiB.">
                  <TextInput
                    value={settings.memoryMax}
                    onChange={(memoryMax) => setSettings({ ...settings, memoryMax })}
                    required
                  />
                </Field>
              </>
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
                disabled={busy}
                type="submit"
                variant={action === "stop" ? "danger" : "primary"}
              >
                {busy
                  ? "Applying…"
                  : action === "settings"
                    ? "Save settings"
                    : action === "start"
                      ? "Start container"
                      : "Stop container"}
              </MonitorButton>
            </div>
          </form>
        </MonitorDialog>
      )}
    </section>
  );
}
