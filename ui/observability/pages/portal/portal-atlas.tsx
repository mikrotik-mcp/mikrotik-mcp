import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  Cable,
  ChevronRight,
  ExternalLink,
  KeyRound,
  MessageCircle,
  Network,
  RefreshCw,
  Router,
  Send,
  SlidersHorizontal,
  UsersRound,
} from "lucide-react";
import { z } from "zod";
import type { PortalProtocol } from "../../../../src/observability/portal-access";
import type { PortalAtlasAnalytics } from "../../../../src/observability/portal-atlas-analytics";
import { postJson } from "../../services/api";
import { TextInput } from "../../kit";
import { bytes } from "../../lib/format";
import {
  MonitorButton,
  MonitorEmpty,
  MonitorNote,
  MonitorPanel,
  MonitorSelect,
  MonitorTabs,
  PageIntro,
  Segmented,
  StatusBadge,
} from "../../components/monitoring-ui";
import { protocolAccessHash } from "../../routing/navigation";
import { usePortalMatrixPolicies } from "./portal-access-matrix";
import { PortalAtlasSetup } from "./portal-atlas-setup";
import { matrixProtocolLabels, matrixProtocols } from "./portal-matrix-model";
import { PortalOperationsPanel } from "./portal-operations";
import { ProxyDevice, useProxyRead } from "../proxies/proxy-board";
import { ProxyHistoryBars } from "../proxies/proxy-usage";
import type { DevicesPayload } from "../../types";
import "./portal-atlas.css";

const protocolIcons = {
  openvpn: KeyRound,
  wireguard: Cable,
  socks5: Network,
  mtproxy: Send,
  whatsapp: MessageCircle,
};
const windows = [
  { value: 1, label: "Today" },
  { value: 7, label: "7d" },
  { value: 30, label: "30d" },
  { value: 90, label: "90d" },
];
const options = matrixProtocols.map((value) => ({ value, label: matrixProtocolLabels[value] }));
const gatewaySchema = z.object({
  publicUrl: z.url({ protocol: /^https$/ }).nullable(),
  revision: z.number().int().nonnegative(),
  canEdit: z.boolean(),
  bridge: z.object({
    configured: z.boolean(),
    listening: z.boolean(),
    transport: z.enum(["https", "http"]).nullable(),
    port: z.number().nullable(),
  }),
});
type Gateway = z.infer<typeof gatewaySchema>;
const sample = z.object({
  ts: z.number(),
  downloadBytes: z.number().nonnegative(),
  uploadBytes: z.number().nonnegative(),
});
const analyticsSchema = z.object({
  from: z.number(),
  asOf: z.number(),
  protocols: z.record(
    z.enum(matrixProtocols),
    z.object({
      status: z.enum(["empty", "measured", "restricted", "unavailable"]),
      series: z.array(sample),
    }),
  ),
});
const dayMs = 86_400_000;
const dayLabel = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

function AtlasAnalytics({
  device,
  revision,
  manage,
}: {
  device: string;
  revision: number;
  manage: (p: PortalProtocol) => void;
}) {
  const [days, setDays] = useState(7);
  const query = new URLSearchParams({ device, days: String(days) });
  const read = useProxyRead<unknown>(`/api/portal-admin/analytics?${query}`, revision, 60_000, {
    retainOnError: false,
  });
  const result = read.data === undefined ? undefined : analyticsSchema.safeParse(read.data);
  const data = result?.data;
  const error =
    read.error ?? (result && !result.success ? "Unexpected analytics response." : undefined);
  return (
    <section className="atlas-traffic" aria-label="Portal traffic analytics">
      <div className="atlas-heading">
        <h2>
          <Activity size={18} aria-hidden="true" />
          Traffic analytics
        </h2>
        <Segmented label="Analytics period" value={days} options={windows} onChange={setDays} />
      </div>
      {error ? (
        <MonitorNote role="alert" tone="bad">
          {error}
        </MonitorNote>
      ) : data ? (
        <AtlasTraffic data={data} manage={manage} />
      ) : (
        <MonitorEmpty compact title="Loading traffic measurements…" />
      )}
    </section>
  );
}

function AtlasTraffic({
  data,
  manage,
}: {
  data: PortalAtlasAnalytics;
  manage: (p: PortalProtocol) => void;
}) {
  const days = new Map<number, z.infer<typeof sample>>();
  const services = matrixProtocols.map((protocol) => {
    const report = data.protocols[protocol];
    let download = 0,
      upload = 0;
    for (const entry of report.series) {
      download += entry.downloadBytes;
      upload += entry.uploadBytes;
      const bucket = days.get(entry.ts) ?? { ts: entry.ts, downloadBytes: 0, uploadBytes: 0 };
      bucket.downloadBytes += entry.downloadBytes;
      bucket.uploadBytes += entry.uploadBytes;
      days.set(entry.ts, bucket);
    }
    return { protocol, status: report.status, download, upload };
  });
  const download = services.reduce((sum, row) => sum + row.download, 0);
  const upload = services.reduce((sum, row) => sum + row.upload, 0);
  const measured = services.filter((row) => row.status === "measured").length;
  const total = download + upload;
  return (
    <div className="atlas-traffic-grid">
      <section className="atlas-chart-card" aria-label="Recorded transfer">
        <div className="atlas-section-line">
          <h3>Recorded transfer</h3>
          <span>
            {dayLabel.format(data.from)} – {dayLabel.format(data.asOf)} UTC
          </span>
        </div>
        <strong className="atlas-byte-count">{measured ? bytes(total) : "—"}</strong>
        <dl className="atlas-directions">
          <div>
            <dt>
              <ArrowDownLeft size={15} />
              Download
            </dt>
            <dd>{measured ? bytes(download) : "—"}</dd>
          </div>
          <div>
            <dt>
              <ArrowUpRight size={15} />
              Upload
            </dt>
            <dd>{measured ? bytes(upload) : "—"}</dd>
          </div>
        </dl>
        {days.size ? (
          <ProxyHistoryBars
            view="traffic"
            data={{
              from: data.from,
              to: data.asOf,
              bucketMs: dayMs,
              series: [...days.values()],
              totals: { downloadBytes: download, uploadBytes: upload, connections: null },
            }}
          />
        ) : (
          <MonitorEmpty compact title="No account traffic measurements in this window" />
        )}
        <p className="atlas-caption">
          Named RADIUS accounts · {measured} of {services.length} services with samples
        </p>
      </section>
      <section className="atlas-services" aria-label="Transfer by service">
        <h3>Transfer by service</h3>
        <ul>
          {services.map(({ protocol, status, download: down, upload: up }) => {
            const Icon = protocolIcons[protocol];
            const seen = status === "measured";
            const ratio = total ? (down + up) / total : 0;
            const empty =
              status === "restricted"
                ? "Outside scope"
                : status === "unavailable"
                  ? "Unavailable"
                  : "No samples";
            return (
              <li key={protocol} data-protocol={protocol}>
                <button
                  type="button"
                  className="atlas-service-link"
                  onClick={() => manage(protocol)}
                >
                  <span className="atlas-service-icon">
                    <Icon size={17} aria-hidden="true" />
                  </span>
                  <span className="atlas-service-label">
                    <b>{matrixProtocolLabels[protocol]}</b>
                    <span>{seen ? `↓ ${bytes(down)} · ↑ ${bytes(up)}` : empty}</span>
                    {seen && (
                      <span className="atlas-track" aria-hidden="true">
                        <i style={{ width: `${(ratio * 100).toFixed(2)}%` }} />
                      </span>
                    )}
                  </span>
                  <span className="atlas-share">
                    {seen && total > 0
                      ? Intl.NumberFormat(undefined, {
                          style: "percent",
                          maximumFractionDigits: 1,
                        }).format(ratio)
                      : "—"}
                  </span>
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

function GatewaySettings({
  data,
  error,
  device,
  refresh,
}: {
  data?: Gateway;
  error?: string;
  device: string;
  refresh: () => void;
}) {
  const [form, setForm] = useState<{ url: string; revision: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean }>();
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form || !data?.canEdit || busy || error) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      const result = await postJson<{ ok?: boolean; error?: string }>(
        `/api/portal-admin/gateway?device=${encodeURIComponent(device)}`,
        { revision: form.revision, publicUrl: form.url.trim() || null },
      );
      if (!result.ok) throw new Error(result.error || "Could not save this shortcut.");
      setFeedback({ message: "Portal shortcut saved.", error: false });
      setForm(null);
    } catch (cause) {
      setFeedback({
        message: cause instanceof Error ? cause.message : "Could not save this shortcut.",
        error: true,
      });
    } finally {
      setBusy(false);
      refresh();
    }
  }
  return (
    <MonitorPanel
      title="Gateway settings"
      description="The private bridge connects this MCP process to the portal gateway."
    >
      {error ? (
        <MonitorNote role="alert" tone="bad">
          {error}
        </MonitorNote>
      ) : data ? (
        <div className="atlas-gateway">
          <dl className="atlas-config-list">
            <div>
              <dt>Private bridge</dt>
              <dd>
                <StatusBadge
                  tone={
                    data.bridge.listening ? "good" : data.bridge.configured ? "warn" : "default"
                  }
                >
                  {data.bridge.listening
                    ? "Listening"
                    : data.bridge.configured
                      ? "Configured · not listening"
                      : "Not configured"}
                </StatusBadge>
              </dd>
            </div>
            <div>
              <dt>Bridge transport</dt>
              <dd>
                {[data.bridge.transport?.toUpperCase(), data.bridge.port]
                  .filter(Boolean)
                  .join(" · ") || "—"}
              </dd>
            </div>
            <div>
              <dt>Portal shortcut</dt>
              <dd>
                {data.publicUrl ? (
                  <a
                    className="atlas-link"
                    href={data.publicUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {data.publicUrl}
                    <ExternalLink size={13} />
                  </a>
                ) : (
                  "Not set"
                )}
              </dd>
            </div>
          </dl>
          <p className="atlas-caption">
            Bridge status is local to this MCP process. Public gateway reachability is checked
            separately during setup.
          </p>
          {data.canEdit &&
            (form ? (
              <form onSubmit={save} className="atlas-shortcut-form">
                <label htmlFor="atlas-public-url">Public HTTPS origin</label>
                <TextInput
                  id="atlas-public-url"
                  type="url"
                  autoComplete="url"
                  placeholder="https://portal.example.net"
                  value={form.url}
                  maxLength={512}
                  onChange={(url) => setForm({ ...form, url })}
                />
                <p className="atlas-caption">
                  Changes the dashboard shortcut. Configure DNS, certificates and the bridge
                  listener on the deployment.
                </p>
                {form.revision !== data.revision && (
                  <MonitorNote tone="warn">
                    The shortcut changed. Cancel and reopen the editor to review its current value.
                  </MonitorNote>
                )}
                <div className="atlas-actions">
                  <MonitorButton type="submit" disabled={busy || form.revision !== data.revision}>
                    {busy ? "Saving…" : "Save shortcut"}
                  </MonitorButton>
                  <MonitorButton
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setForm(null)}
                  >
                    Cancel
                  </MonitorButton>
                </div>
              </form>
            ) : (
              <MonitorButton
                size="sm"
                icon={<SlidersHorizontal size={14} />}
                onClick={() => {
                  setForm({ url: data.publicUrl ?? "", revision: data.revision });
                  setFeedback(undefined);
                }}
              >
                Edit portal shortcut
              </MonitorButton>
            ))}
          {feedback && (
            <MonitorNote
              tone={feedback.error ? "bad" : "good"}
              role={feedback.error ? "alert" : "status"}
            >
              {feedback.message}
            </MonitorNote>
          )}
        </div>
      ) : (
        <MonitorEmpty compact title="Reading gateway settings…" />
      )}
    </MonitorPanel>
  );
}

type Tab = "overview" | "management" | "setup";
const tabs: { value: Tab; label: string }[] = [
  { value: "overview", label: "Overview" },
  { value: "management", label: "Service management" },
  { value: "setup", label: "Gateway & setup" },
];

function AtlasWorkspace({ device, picker }: { device: string; picker: ReactNode }) {
  const [tab, setTab] = useState<Tab>("overview");
  const [protocol, setProtocol] = useState<PortalProtocol>("openvpn");
  const [account, setAccount] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((r) => r + 1);
  const { columns } = usePortalMatrixPolicies(device, revision);
  const gateway = useProxyRead<unknown>(
    `/api/portal-admin/gateway?device=${encodeURIComponent(device)}`,
    revision,
    30_000,
    { retainOnError: false },
  );
  const parsed = gateway.data === undefined ? undefined : gatewaySchema.safeParse(gateway.data);
  const gatewayError =
    gateway.error ?? (parsed && !parsed.success ? "Unexpected gateway response." : undefined);
  const info = parsed?.data;
  const readable = matrixProtocols.flatMap((p) =>
    columns[p].view && !columns[p].error ? [columns[p].view] : [],
  );
  const pending = readable.reduce((total, view) => total + view.pending.length, 0);
  const column = columns[protocol];
  const owners = column.accounts.filter((row) => !row.identityChanged).map((row) => row.username);
  function manage(p: PortalProtocol) {
    setAccount(null);
    setProtocol(p);
    setTab("management");
  }
  return (
    <section className="atlas-workspace">
      <PageIntro
        eyebrow="Users & VPN"
        heading="Portal Atlas"
        lead="Account traffic, connection credentials and gateway settings."
        actions={
          <>
            {picker}
            {info?.publicUrl && (
              <a
                className="atlas-link"
                href={info.publicUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open portal <ExternalLink size={14} />
              </a>
            )}
            <MonitorButton
              size="sm"
              icon={<RefreshCw size={14} />}
              aria-label="Refresh Portal Atlas"
              onClick={refresh}
            >
              Refresh
            </MonitorButton>
          </>
        }
      />
      <MonitorTabs label="Portal Atlas views" value={tab} onChange={setTab} tabs={tabs} />
      {tab === "overview" && (
        <>
          <div className="atlas-summary">
            <div>
              <UsersRound aria-hidden="true" />
              <div>
                <span>RADIUS accounts</span>
                <strong>{readable[0]?.accounts.length ?? "—"}</strong>
              </div>
            </div>
            <div>
              <SlidersHorizontal aria-hidden="true" />
              <div>
                <span>Managed service policies</span>
                <strong>
                  {readable.length
                    ? `${readable.filter((v) => v.adopted).length} / ${readable.length}`
                    : "—"}
                </strong>
              </div>
            </div>
            <div>
              <RefreshCw aria-hidden="true" />
              <div>
                <span>Pending policy changes</span>
                <strong>{readable.length ? pending : "—"}</strong>
              </div>
            </div>
            <button type="button" onClick={() => setTab("setup")}>
              <Router aria-hidden="true" />
              <div>
                <span>Private MCP bridge</span>
                <strong>
                  {info
                    ? info.bridge.listening
                      ? "Listening"
                      : info.bridge.configured
                        ? "Stopped"
                        : "Not configured"
                    : gatewayError
                      ? "Unavailable"
                      : "Reading…"}
                </strong>
              </div>
              <ChevronRight size={15} />
            </button>
          </div>
          {!readable.length && columns.openvpn.error && (
            <MonitorNote tone="warn" role="status">
              RADIUS policies are unavailable on {device}. {columns.openvpn.error} Check that User
              Manager is installed and the dashboard can read its accounts.
            </MonitorNote>
          )}
          {readable.length > 0 &&
            readable.length < matrixProtocols.length &&
            columns.openvpn.accounts.length > 0 && (
              <p className="atlas-caption">
                Policy counts cover {readable.length} of {matrixProtocols.length} readable services.
              </p>
            )}
          <AtlasAnalytics device={device} revision={revision} manage={manage} />
          <a className="atlas-link atlas-policy-link" href={protocolAccessHash(device, protocol)}>
            <SlidersHorizontal size={15} />
            Open the RADIUS access matrix
            <ArrowUpRight size={15} />
          </a>
        </>
      )}
      {tab === "management" && (
        <>
          <div className="atlas-management">
            <MonitorSelect
              label="Service to manage"
              options={options}
              value={protocol}
              onChange={(p) => {
                const next = matrixProtocols.find((item) => item === p);
                if (next) manage(next);
              }}
            />
            <a className="atlas-link" href={protocolAccessHash(device, protocol)}>
              <SlidersHorizontal size={15} />
              Manage access policy
              <ArrowUpRight size={15} />
            </a>
          </div>
          {column.error && (
            <MonitorNote tone="warn" role="status">
              {column.error}
            </MonitorNote>
          )}
          <PortalOperationsPanel
            key={`${protocol}-${revision}`}
            device={device}
            protocol={protocol}
            accounts={owners}
            account={account}
            selectAccount={setAccount}
            canEdit={!!column.view?.canEdit && !column.error}
            title={matrixProtocolLabels[protocol]}
          />
        </>
      )}
      {tab === "setup" && (
        <>
          <GatewaySettings data={info} error={gatewayError} device={device} refresh={refresh} />
          <PortalAtlasSetup />
        </>
      )}
    </section>
  );
}

export function PortalAtlasView({ devices }: { devices: DevicesPayload | null }) {
  if (devices && !devices.devices.some((item) => !item.disabled)) {
    return (
      <section className="atlas-workspace">
        <PageIntro
          eyebrow="Users & VPN"
          heading="Portal Atlas"
          lead="Add an enabled router to manage the portal and view its usage."
        />
        <PortalAtlasSetup />
      </section>
    );
  }
  return (
    <ProxyDevice devices={devices}>
      {(device, picker) => <AtlasWorkspace device={device} picker={picker} />}
    </ProxyDevice>
  );
}
