import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { ArrowUpRight, Images, KeyRound, MessageCircle, Play, QrCode, Square } from "lucide-react";
import type { WhatsAppUsageHistory } from "../../../../src/observability/proxy-usage-history";
import type { WhatsAppService } from "../../../../src/observability/whatsapp-routes";
import { postJson } from "../../services/api";
import { protocolAccessHash } from "../../routing/navigation";
import { bytes, num } from "../../lib/format";
import { DetailList } from "../../kit";
import {
  Metric,
  MetricStrip,
  MonitorButton,
  MonitorDialog,
  MonitorNote,
  MonitorPanel,
  MonitorTabs,
  PageIntro,
  Segmented,
} from "../../components/monitoring-ui";
import { ProxyDevice, useProxyRead } from "./proxy-board";
import { ProxyWaiting } from "./proxy-overview";
import { ProxyHistoryBars, ProxyUsage } from "./proxy-usage";
import { ProxySessionAudit } from "./proxy-session-audit";
import type { HistoryPeriod, MetricView } from "./proxy-usage";
import type { DevicesPayload } from "../../types";
import { verifiedPortal, WhatsAppConnection } from "../alerts/whatsapp-connection";
import "./whatsapp-proxy.css";

type Channel = "chat" | "media";
const channelNames = { chat: "Chat", media: "Media" };
const channelOptions = [
  { value: "all", label: "Both channels" },
  { value: "chat", label: "Chat" },
  { value: "media", label: "Media" },
] as const;
const guide = "https://mikrotik-mcp.usestrict.dev/docs/dashboard/whatsapp-proxy";

function RelayChannels({
  endpoint,
  live,
}: {
  endpoint: NonNullable<WhatsAppService["endpoint"]>;
  live: WhatsAppUsageHistory["live"];
}) {
  return (
    <dl className="wa-channels" aria-label="Upstream TCP health by channel">
      {(["chat", "media"] as const).map((channel) => {
        const sample = live?.[channel];
        const up = sample?.backendUp;
        const Icon = channel === "chat" ? MessageCircle : Images;
        const port = channel === "chat" ? endpoint.chatPort : endpoint.mediaPort;
        return (
          <div
            key={channel}
            data-channel={channel}
            data-health={up === true ? "up" : up === false ? "down" : "unknown"}
          >
            <dt>
              <span className="wa-channel-symbol">
                <Icon aria-hidden="true" size={18} />
              </span>
              <span>
                {channelNames[channel]}
                <small>TCP {port}</small>
              </span>
            </dt>
            <dd>
              <span className="wa-track" aria-hidden="true" />
              <span>
                <b>
                  {up === true
                    ? "Upstream reachable"
                    : up === false
                      ? "Upstream down"
                      : "Health unknown"}
                </b>
                <small>
                  {sample ? `${num(sample.activeConnections)} active` : "Awaiting live sample"}
                </small>
              </span>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function RelayService({
  data,
  device,
  refresh,
  loadFailed,
}: {
  data: WhatsAppService;
  device: string;
  refresh: () => void;
  loadFailed: boolean;
}) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const lock = useRef(false);
  async function apply(action: "start" | "stop") {
    if (lock.current || loadFailed || !data.capabilities[action]) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await postJson<{ ok?: boolean; error?: string }>(
        `/api/whatsapp/service?device=${encodeURIComponent(device)}`,
        { action },
      );
      if (!result.ok || result.error)
        throw new Error(result.error || "The router did not confirm the change.");
      setConfirm(false);
      setNotice(action === "stop" ? "Stop requested." : "Start requested.");
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The relay could not be updated.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const container = data.container;
  if (!container)
    return (
      <ProxyWaiting title="Container unavailable">
        Check the configured container name and your access to this router.
      </ProxyWaiting>
    );
  const running = container.state
    .toLowerCase()
    .split(/[,\s]+/)
    .includes("running");
  const stopped = container.state
    .toLowerCase()
    .split(/[,\s]+/)
    .includes("stopped");
  return (
    <MonitorPanel
      title="Router container"
      description="Stopping the relay disconnects both chat and media."
      extra={
        <div className="flex flex-wrap gap-2">
          <MonitorButton
            icon={<Play size={14} />}
            disabled={loadFailed || !stopped || !data.capabilities.start || busy}
            onClick={() => void apply("start")}
          >
            Start relay
          </MonitorButton>
          <MonitorButton
            icon={<Square size={14} />}
            disabled={loadFailed || !running || !data.capabilities.stop || busy}
            onClick={() => {
              setError("");
              setConfirm(true);
            }}
          >
            Stop relay
          </MonitorButton>
        </div>
      }
    >
      <DetailList
        items={[
          { label: "Container", value: container.name, mono: true },
          { label: "State", value: container.state || "Unknown" },
          { label: "Interface", value: container.interface || "Unavailable", mono: true },
          {
            label: "Usage collection",
            value: data.metricsConfigured ? "Configured" : "Unconfigured",
          },
        ]}
      />
      {notice && <MonitorNote role="status">{notice}</MonitorNote>}
      {error && !confirm && (
        <MonitorNote tone="bad" role="alert">
          {error}
        </MonitorNote>
      )}
      {confirm && (
        <MonitorDialog
          open
          confirm
          title="Stop WhatsApp Proxy?"
          description={`Active chat and media connections through ${container.name} on ${device} will disconnect.`}
          closeDisabled={busy}
          onOpenChange={(open) => {
            if (!open && !busy) setConfirm(false);
          }}
          footer={
            <>
              <MonitorButton disabled={busy} onClick={() => setConfirm(false)}>
                Cancel
              </MonitorButton>
              <MonitorButton
                variant="danger"
                disabled={loadFailed || !running || !data.capabilities.stop || busy}
                onClick={() => void apply("stop")}
              >
                {busy ? "Stopping…" : "Stop relay"}
              </MonitorButton>
            </>
          }
        >
          {error && (
            <div className="monitor-dialog-body">
              <MonitorNote role="alert" tone="bad">
                {error}
              </MonitorNote>
            </div>
          )}
        </MonitorDialog>
      )}
    </MonitorPanel>
  );
}

function WhatsAppWorkspace({ device, picker }: { device: string; picker: ReactNode }) {
  const [tab, setTab] = useState<"usage" | "service" | "audit">("usage");
  const [revision, setRevision] = useState(0);
  const [days, setDays] = useState<HistoryPeriod>(7);
  const [channel, setChannel] = useState<"all" | Channel>("all");
  const [measure, setMeasure] = useState<MetricView>("traffic");
  const [share, setShare] = useState(false);
  const { data: service, error: serviceError } = useProxyRead<WhatsAppService>(
    `/api/whatsapp/service?device=${encodeURIComponent(device)}`,
    revision,
    30_000,
    { retainOnError: false },
  );
  const params = new URLSearchParams({ device, days: String(days), channel });
  const { data: history, error: historyError } = useProxyRead<WhatsAppUsageHistory>(
    `/api/whatsapp/usage?${params}`,
    revision,
    30_000,
  );
  const measured = !!history?.series.length;

  const endpoint = service?.configured ? service.endpoint : undefined;
  const containerState = service?.container?.state;
  const running = containerState
    ?.toLowerCase()
    .split(/[,\s]+/)
    .includes("running");
  const live =
    running && !serviceError && !historyError && history?.status === "collecting"
      ? history.live
      : null;
  const portal = serviceError || !running ? null : verifiedPortal(service);
  const totals = measured ? history.totals : null;

  return (
    <section className="proxy-workspace" data-protocol="whatsapp">
      <div className="proxy-hero wa-hero">
        <PageIntro
          eyebrow="Users & VPN"
          verdict={
            <>
              WhatsApp <span>Proxy</span>
            </>
          }
          small
          tone={serviceError ? "warn" : running ? "good" : "default"}
          status={
            serviceError
              ? "Router status unavailable"
              : !service
                ? "Reading router"
                : !service.configured
                  ? "No managed relay"
                  : containerState || "Container status unavailable"
          }
          lead={endpoint ? <bdi className="proxy-address">{endpoint.host}</bdi> : undefined}
          controls={
            <>
              {picker}
              {portal && endpoint && (
                <MonitorButton
                  variant="primary"
                  icon={<QrCode size={16} />}
                  onClick={() => setShare(true)}
                >
                  Connect a phone
                </MonitorButton>
              )}
              <a className="proxy-radius-link" href={protocolAccessHash(device, "whatsapp")}>
                <KeyRound aria-hidden="true" />
                RADIUS protocol access
                <ArrowUpRight aria-hidden="true" />
              </a>
            </>
          }
          aside={endpoint && <RelayChannels endpoint={endpoint} live={live} />}
        />
      </div>
      {serviceError && (
        <MonitorNote role="alert" tone="bad">
          {serviceError}
        </MonitorNote>
      )}
      {service && !service.configured && (
        <ProxyWaiting title="Configure WhatsApp Proxy for this router">
          Register the relay container, its public endpoint and the chat and media ports in the
          device configuration.{" "}
          <a className="wa-link" href={guide}>
            Setup guide
          </a>
        </ProxyWaiting>
      )}
      {service?.configured && !portal && !serviceError && (
        <MonitorNote tone="warn">
          Waiting for the access portal. Check that the relay is running, its access mount is
          read-only and its managed snapshot is current.
        </MonitorNote>
      )}
      <>
        <MonitorTabs
          label="WhatsApp Proxy views"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: "usage", label: "Overview" },
            { value: "service", label: "Relay details" },
            { value: "audit", label: "Audit" },
          ]}
        />
        {tab === "audit" && <ProxySessionAudit device={device} protocol="whatsapp" />}
        {tab === "service" && service?.configured && (
          <RelayService
            data={service}
            device={device}
            loadFailed={!!serviceError}
            refresh={() => setRevision((value) => value + 1)}
          />
        )}
        {tab === "service" && !service?.configured && (
          <ProxyWaiting title="No managed relay on this router" />
        )}
        {tab === "usage" && (
          <>
            <ProxyUsage device={device} protocol="whatsapp" period={{ days, onChange: setDays }} />
            <h2 className="wa-channel-heading">Chat and media channels</h2>
            <div className="wa-history-controls">
              <Segmented
                label="History channel"
                value={channel}
                onChange={setChannel}
                options={[...channelOptions]}
              />
            </div>
            {historyError && (
              <MonitorNote tone="bad" role="alert">
                {historyError}
                {history && " Showing the last recorded channel measurements."}
              </MonitorNote>
            )}
            {history?.status === "unavailable" && (
              <MonitorNote tone="warn">
                Current measurements are unavailable.
                {history.lastSampleAt &&
                  ` Last sample: ${new Date(history.lastSampleAt).toLocaleString()}.`}
              </MonitorNote>
            )}
            <MetricStrip label="Recorded channel totals" minCell={120}>
              <Metric
                label="Upload"
                value={totals?.uploadBytes != null ? bytes(totals.uploadBytes) : "—"}
              />
              <Metric
                label="Download"
                value={totals?.downloadBytes != null ? bytes(totals.downloadBytes) : "—"}
              />
              <Metric
                label="Connections"
                value={totals?.connections != null ? num(totals.connections) : "—"}
                hint="Connection starts"
              />
              <Metric
                label="Peak concurrent"
                value={totals ? num(totals.peakActive) : "—"}
                hint="At a recorded sample"
              />
            </MetricStrip>
            <MonitorPanel
              title={
                channel === "all" ? "Chat and media activity" : `${channelNames[channel]} activity`
              }
              description="Traffic totals are recorded by channel and shared across WhatsApp clients."
              extra={
                <Segmented
                  value={measure}
                  onChange={setMeasure}
                  label="Chart metric"
                  options={[
                    { value: "traffic", label: "Traffic" },
                    { value: "connections", label: "Connections" },
                  ]}
                />
              }
            >
              {measured ? (
                <ProxyHistoryBars data={history} view={measure} />
              ) : (
                <ProxyWaiting
                  title={
                    history?.status === "unconfigured"
                      ? "Usage collection is off"
                      : history?.status === "unavailable" || historyError
                        ? "No recorded measurements in this window"
                        : history
                          ? "Waiting for recorded traffic"
                          : "Loading traffic history"
                  }
                >
                  {history?.status === "unconfigured"
                    ? "Set the device’s usage directory and mount it on the relay to start recording."
                    : "The first sample sets the baseline for subsequent measurements."}
                </ProxyWaiting>
              )}
            </MonitorPanel>
          </>
        )}
      </>
      {share && portal && endpoint && (
        <WhatsAppConnection
          endpoint={endpoint}
          portal={portal}
          leaseSeconds={service?.leaseSeconds}
          onClose={() => setShare(false)}
        />
      )}
    </section>
  );
}

export function WhatsAppProxyView({ devices }: { devices: DevicesPayload | null }) {
  return (
    <ProxyDevice devices={devices}>
      {(device, picker) => <WhatsAppWorkspace device={device} picker={picker} />}
    </ProxyDevice>
  );
}
