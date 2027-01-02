import { IpDatabaseSettings } from "./ip-database-settings";
import { LoadingState } from "../../components/loading-state";
import { api } from "../../services/api";
import { HelpCircle, Pencil } from "lucide-react";
import { DEFAULT_FEED_LIMIT, FEED_LIMITS } from "../../lib/prefs";
import {
  MonitorButton,
  MonitorPanel,
  MonitorSelect,
  PageIntro,
} from "../../components/monitoring-ui";
import { ConfigHistoryPanel, FieldGuidePanel } from "./config-panels";
import { ConfigEditor } from "./config-editor";
import { selectConfigScope } from "../../../../src/config-device-draft";
import { FEED_CAP, num, sval } from "../../lib/format";
import { JsonView } from "../../components/highlight";
import { Sheet } from "../../components/sheet";
import { useDashboard } from "../../hooks/use-dashboard";
import { useState } from "react";
export function ConfigRoute() {
  const [guideOpen, setGuideOpen] = useState(false);
  const {
    config,
    meta,
    editingConfig,
    setEditingConfig,
    mcp,
    dash,
    ssh,
    attacks,
    schedules,
    flows,
    setConfig,
    feedLimit,
    setFeedLimit,
  } = useDashboard();
  return config ? (
    <section className="config-page flex min-w-0 flex-col gap-[18px]">
      <PageIntro
        eyebrow="Server settings"
        heading="Configuration"
        tone="good"
        status={
          <>
            <b>Loaded</b>
            <span>from the server · secrets redacted</span>
          </>
        }
        lead="Review the active server settings. Preview edits before saving and confirm them to prevent automatic rollback."
        actions={
          <>
            <MonitorButton
              variant="ghost"
              onClick={() => setGuideOpen(true)}
              title="Every config option, documented from the schema"
              icon={<HelpCircle aria-hidden="true" />}
            >
              Field guide
            </MonitorButton>
            <MonitorButton
              disabled={editingConfig}
              onClick={() => setEditingConfig(true)}
              title="Edit the config with validation, a diff and safe-apply"
              icon={<Pencil aria-hidden="true" />}
            >
              {editingConfig ? "Editing…" : "Edit config"}
            </MonitorButton>
          </>
        }
      />
      <section className="glass config-summary" aria-label="Configuration summary">
        <dl>
          <div>
            <dt>Transport</dt>
            <dd>{sval(mcp.transport)}</dd>
          </div>
          <div>
            <dt>Read-only</dt>
            <dd>{config.readOnly ? "Yes" : "No"}</dd>
          </div>
          <div>
            <dt>Dashboard</dt>
            <dd>
              {sval(dash.host)}:{sval(dash.port)}
            </dd>
          </div>
          <div>
            <dt>Bun workers</dt>
            <dd>
              {meta?.workers
                ? `${meta.workers.active} / ${meta.workers.limit}${Number(dash.maxWorkers) ? "" : " auto"} · ${meta.workers.queued} queued`
                : Number(dash.maxWorkers) || "auto"}
            </dd>
          </div>
        </dl>
        <div className="config-chips">
          {(
            [
              ["Capture", dash.captureBody ? "on" : "off"],
              ["S3", config.s3 ? "configured" : "off"],
              ["SSH pool", ssh.keepAlive !== false ? "on" : "off"],
              ["Alerts", config.alerts ? "on" : "off"],
              ["Attacks", attacks.enabled ? sval(attacks.mode) : "off"],
              ["Schedules", schedules.enabled ? "on" : "off"],
              ["Flows", flows.enabled ? `udp/${sval(flows.port)}` : "off"],
            ] as const
          ).map(([k, v]) => (
            <span key={k} className="monitor-chip" data-off={v === "off" || undefined}>
              <span className="text-faint">{k}</span> {v}
            </span>
          ))}
        </div>
      </section>
      <MonitorPanel
        title="Edit configuration"
        description="Draft changes, check the diff, then save with an undo window."
      >
        {editingConfig ? (
          <ConfigEditor
            initial={config}
            onClose={() => {
              setEditingConfig(false);
            }}
            onReload={() => {
              void api<Record<string, unknown>>("/api/config")
                .then(setConfig)
                .catch(() => {});
            }}
          />
        ) : (
          <div className="flex flex-col gap-3">
            <details className="config-json">
              <summary>Server configuration (secrets redacted)</summary>
              <JsonView value={selectConfigScope(config, "server")} maxHeight={340} />
            </details>
            <p className="monitor-hint">
              Router connections, credentials and order are managed on the{" "}
              <a className="config-link" href="#devices">
                Devices page
              </a>
              . This editor only changes server settings.
            </p>
          </div>
        )}
      </MonitorPanel>
      <IpDatabaseSettings />
      <div className="config-bottom">
        <MonitorPanel
          title="Version history"
          description="Point-in-time snapshots. Diff or restore any of them."
          flush
        >
          <ConfigHistoryPanel
            onRestored={() =>
              void api<Record<string, unknown>>("/api/config")
                .then(setConfig)
                .catch(() => {})
            }
          />
        </MonitorPanel>
        <MonitorPanel title="Dashboard preferences">
          <div className="flex flex-col gap-2.5">
            <div className="monitor-fl config-fl-select">
              <span className="monitor-label">Live Feed rows</span>
              <MonitorSelect
                label="Live Feed rows"
                value={String(feedLimit)}
                onChange={(v) => void setFeedLimit(Number(v))}
                options={FEED_LIMITS.map((n) => ({
                  value: String(n),
                  label: `${num(n)} rows${n === DEFAULT_FEED_LIMIT ? " (default)" : ""}`,
                }))}
              />
              <span className="monitor-hint">
                How many matching calls the feed draws. Up to {num(FEED_CAP)} stay in memory either
                way.
              </span>
            </div>
            <span className="monitor-hint">
              Saved to <span className="font-mono">dashboard.feedLimit</span>
            </span>
          </div>
        </MonitorPanel>
      </div>

      {guideOpen && (
        <Sheet
          title="Field guide"
          subtitle="Every config option, documented from the schema"
          onClose={() => setGuideOpen(false)}
        >
          <FieldGuidePanel />
        </Sheet>
      )}
    </section>
  ) : (
    <LoadingState label="Loading configuration" layout="form" />
  );
}
