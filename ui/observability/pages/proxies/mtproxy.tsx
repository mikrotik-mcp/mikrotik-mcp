import { displayDateTime } from "../../lib/display-date";
import { useState } from "react";
import type { ReactNode } from "react";
import { Activity, CalendarClock, RefreshCw, ShieldCheck } from "lucide-react";
import { MonitorNote, MonitorPanel, MonitorTabs } from "../../components/monitoring-ui";
import { ProxyDevice, useProxyRead } from "./proxy-board";
import { ProxyHeader, ProxyWaiting } from "./proxy-overview";
import { ProxySessionAudit } from "./proxy-session-audit";
import { ProxyUsage } from "./proxy-usage";
import type { DevicesPayload } from "../../types";

interface MtService {
  configured: boolean;
  maxCredentialHours?: number;
  sync?: {
    status: "ok" | "waiting" | "checking" | "error" | "restricted";
    intervalSeconds: number;
    lastCheckedAt: string | null;
    revoked: number;
  };
}

const syncLabel = {
  ok: "Synchronized",
  checking: "Checking",
  waiting: "Waiting for check",
  restricted: "Limited access",
  error: "Check failed",
};

export function MtProxyView({ devices }: { devices: DevicesPayload | null }) {
  return (
    <ProxyDevice devices={devices}>
      {(device, picker) => <MtProxyWorkspace device={device} picker={picker} />}
    </ProxyDevice>
  );
}

function MtProxyWorkspace({ device, picker }: { device: string; picker: ReactNode }) {
  const [tab, setTab] = useState<"usage" | "service" | "audit">("usage");
  const { data, error } = useProxyRead<MtService>(
    `/api/mtproxy/users?device=${encodeURIComponent(device)}`,
    0,
    30_000,
    { retainOnError: false },
  );
  const sync = data?.sync;
  return (
    <section className="proxy-workspace" data-protocol="mtproxy">
      <ProxyHeader
        protocol="mtproxy"
        device={device}
        picker={picker}
        state={
          error
            ? "Management API unavailable"
            : !data
              ? "Reading relay"
              : data.configured
                ? "Management API connected"
                : "No managed relay"
        }
        tone={error ? "warn" : data?.configured ? "good" : "default"}
      />
      <MonitorTabs
        label="Telegram MTProxy views"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "usage", label: "Overview" },
          { value: "service", label: "Relay status" },
          { value: "audit", label: "Audit" },
        ]}
      />
      {error && (
        <MonitorNote role="alert" tone="bad">
          {error}
        </MonitorNote>
      )}
      {tab === "usage" && <ProxyUsage device={device} protocol="mtproxy" />}
      {tab === "audit" && <ProxySessionAudit device={device} protocol="mtproxy" />}
      {tab === "service" && (
        <MonitorPanel
          title="User Manager synchronization"
          description="The relay checks User Manager for disabled and deleted accounts."
        >
          {!data ? (
            <ProxyWaiting title="Waiting for relay information" />
          ) : !data.configured ? (
            <ProxyWaiting title="No managed MTProxy relay on this router" />
          ) : (
            <dl className="proxy-relay-details">
              <div>
                <dt>
                  <ShieldCheck />
                  Account check
                </dt>
                <dd>{sync ? syncLabel[sync.status] : "Unavailable"}</dd>
              </div>
              <div>
                <dt>
                  <RefreshCw />
                  Check interval
                </dt>
                <dd>{sync ? `${sync.intervalSeconds} s` : "—"}</dd>
              </div>
              <div>
                <dt>
                  <CalendarClock />
                  Last check
                </dt>
                <dd>{sync?.lastCheckedAt ? displayDateTime(new Date(sync.lastCheckedAt)) : "—"}</dd>
              </div>
              <div>
                <dt>
                  <Activity />
                  Maximum link lifetime
                </dt>
                <dd>{data.maxCredentialHours != null ? `${data.maxCredentialHours} h` : "—"}</dd>
              </div>
            </dl>
          )}
        </MonitorPanel>
      )}
    </section>
  );
}
