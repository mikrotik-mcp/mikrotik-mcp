import { displayDateTime } from "../lib/display-date";
import { useEffect, useState } from "react";
import { Asterisk, Orbit, RefreshCw, ChartNoAxesColumn, Terminal } from "lucide-react";
import type { Account } from "../../../src/observability/subscriptions";
import { MonitorButton } from "./monitoring-ui";

function countdown(seconds: number | null, now: number) {
  if (!seconds) return "Reset unknown";
  const mins = Math.ceil((seconds * 1000 - now) / 60000);
  if (mins <= 0) return "Refresh usage";
  return `Resets in ${mins >= 1440 ? `${Math.floor(mins / 1440)}d ` : ""}${Math.floor(
    (mins % 1440) / 60,
  )}h ${mins % 60}m`;
}

export function SubscriptionCard({
  provider,
  data,
  error,
  refresh,
}: {
  provider: Account["provider"];
  data?: Account;
  error: string;
  refresh: () => Promise<void>;
}) {
  const [details, expand] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const codex = provider === "ChatGPT";
  const Icon = codex ? Orbit : Asterisk;
  const cli = codex ? "codex" : "claude";
  const account = data?.provider === provider && !error ? data : undefined;
  const status = account?.status ?? (error ? "Local access unavailable" : "Checking account…");
  const windows = account?.windows ?? [];
  return (
    <article className="sub-card" data-provider={provider} aria-label={`${provider} subscription`}>
      <div className="me-line">
        <Icon className="sub-logo" size={22} />
        <strong>{provider}</strong>
        <span className="sub-plan">{account?.plan ?? status}</span>
        <MonitorButton
          variant="ghost"
          size="sm"
          aria-label={`Refresh ${provider} usage`}
          disabled={busy || (!data && !error)}
          onClick={async () => {
            setBusy(true);
            try {
              await refresh();
              tick(Date.now());
            } finally {
              setBusy(false);
            }
          }}
        >
          <RefreshCw size={15} className={busy ? "animate-spin" : ""} />
        </MonitorButton>
        <MonitorButton
          variant="ghost"
          size="sm"
          aria-label={`${provider} usage details`}
          aria-expanded={details}
          onClick={() => expand(!details)}
        >
          <ChartNoAxesColumn size={17} />
        </MonitorButton>
      </div>
      {windows.map(({ minutes, left, reset }, i) => {
        const label =
          minutes === 10080 ? "Weekly" : minutes % 60 ? `${minutes}m` : `${minutes / 60}h`;
        return (
          <div key={i}>
            <div className="me-line">
              <strong>{+left.toFixed(1)}%</strong> {label} left{" "}
              <span
                className="sub-reset"
                title={reset ? displayDateTime(new Date(reset * 1000)) : undefined}
              >
                {countdown(reset, now)}
              </span>
            </div>
            <div
              role="meter"
              aria-label={`${label} remaining`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={left}
              className="sub-meter"
            >
              <div
                style={{
                  width: `${left}%`,
                  background: left <= 10 ? "var(--destructive)" : "var(--sub-color)",
                }}
              />
            </div>
            {details && (
              <small>
                {+(100 - left).toFixed(1)}% used{" "}
                {reset ? ` · ${displayDateTime(new Date(reset * 1000))}` : ""}
              </small>
            )}
          </div>
        );
      })}
      {!windows.length && (
        <span role="status">
          {status === "Signed in"
            ? "Signed in · Usage unavailable"
            : status === "API key"
              ? "API key login · No plan detected"
              : status === "Missing CLI"
                ? `Install ${cli} on this host`
                : status === "Sign in"
                  ? codex
                    ? "Run codex login in your terminal"
                    : "Run claude auth login in your terminal"
                  : status}
        </span>
      )}
      {details && (
        <div className="sub-info">
          <Terminal size={15} />{" "}
          <span>
            Use your plan in a terminal with{" "}
            <code>
              {status === "Signed in" ? cli : codex ? "codex login" : "claude auth login"}
            </code>
            . Usage is cached for 30 seconds.
          </span>
        </div>
      )}
    </article>
  );
}
