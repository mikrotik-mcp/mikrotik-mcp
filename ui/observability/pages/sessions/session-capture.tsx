import { displayDateTime } from "../../lib/display-date";
import { useEffect, useState } from "react";
import { Link2, MessagesSquare, Power, Radio, RefreshCw, ShieldCheck } from "lucide-react";
import { api, postJson } from "../../services/api";
import { MonitorButton, MonitorDialog } from "../../components/monitoring-ui";

const logo = new URL("../../../../assets/icon.png", import.meta.url).href;
const endpoint = "/api/task-sessions/codex";
const states = {
  pending: [
    "Waiting for Codex",
    "No prompt received yet. Check Settings → Hooks for modified commands after an update. Review them, then start a new turn.",
  ],
  listening: [
    "Listening",
    "Codex has sent a hook event. Run a MikroTik tool in a new turn to verify message capture.",
  ],
  stale: [
    "No recent activity",
    "No Codex turn seen in 24 hours. Review /hooks in Codex and send a new request to check the connection.",
  ],
  verified: ["Verified", "A Codex turn matched a recorded MikroTik tool call on this host."],
  disabled: [
    "Off",
    "Enable capture to install the local Codex hooks. Review them in /hooks before use.",
  ],
  unavailable: [
    "Unavailable",
    "Open the local dashboard on the machine running Codex. Check that Codex connects to this MikroTik MCP server.",
  ],
  other: [
    "Another recorder",
    "Codex is linked to a different events database. Manage capture from that dashboard.",
  ],
  incomplete: [
    "Repair needed",
    "Some hook entries or files are missing. Repair the installation and review it in /hooks.",
  ],
  failed: [
    "Capture failed",
    "The last hook failed. Check access to the local events database, then retry.",
  ],
  blocked: [
    "Setup blocked",
    "Check Codex hook settings and file permissions. Inline hook settings and disabled hooks are preserved.",
  ],
  error: [
    "Check failed",
    "Could not access the local hook configuration. Check the dashboard version and permissions.",
  ],
  checking: ["Checking…", "Reading the local hook configuration."],
} as const;
const reasons = {
  local:
    "Start MCP with --dashboard-host 127.0.0.1 and open the dashboard on the Mac or PC running Codex. A container cannot install hooks on the host.",
  database: "Use a persistent dashboard database to link Codex messages to tool calls.",
  readOnly: "This MCP server is in read-only mode. Capture requires a writable dashboard.",
  config:
    "No local Codex config.toml found. Run Codex and MCP as the same user with the same CODEX_HOME.",
  connection: "No enabled MikroTik connection in Codex matches this MCP server.",
  configRead: "Could not read Codex config.toml. Check its permissions and TOML syntax.",
  hookRead: "Could not read the hook configuration. Check hooks.json and file permissions.",
  cli: "The Codex CLI is needed to manage the installed plugin. Check the MCP service’s PATH.",
  conflict:
    "Another marketplace already uses the name mikrotik-local. Its settings were preserved.",
  write:
    "Could not save hooks. Check write access to CODEX_HOME and wait for any other installation to finish.",
  bundle: "The capture script could not be loaded. Reinstall the MikroTik MCP package.",
  plugin:
    "Codex could not finish plugin setup. Check the installed plugins and update the Codex CLI before retrying.",
  auth: "Check the dashboard token and reload this page.",
} as const;
type Capture = {
  endpoint?: string;
  plugin?: boolean;
  canUpgrade?: boolean;
  captureUpdates?: boolean;
  updateAvailable?: boolean;
  reason?: keyof typeof reasons;
  state: keyof typeof states;
  seen?: number;
  matched?: number;
};

function captureError(error: unknown): Capture {
  const status = (error as { status?: number } | null)?.status;
  if (status === 403) return { state: "unavailable", reason: "local" };
  return { state: "error", reason: status === 401 ? "auth" : undefined };
}

export function SessionCapture() {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Capture>({ state: "checking" });
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(0);

  async function check(action?: "enable" | "disable", captureUpdates?: boolean) {
    setBusy(true);
    try {
      const result = action
        ? await postJson<Capture>(endpoint, { action, captureUpdates })
        : await api<Capture>(endpoint);
      setStatus(result?.state ? result : { state: "error" });
    } catch (error) {
      setStatus(captureError(error));
    } finally {
      setBusy(false);
      setChecked(Date.now());
    }
  }

  useEffect(() => {
    if (open) return;
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const result = await api<Capture>(endpoint, controller.signal);
        if (!controller.signal.aborted) setStatus(result);
      } catch (error) {
        if (!controller.signal.aborted) setStatus(captureError(error));
      } finally {
        if (!controller.signal.aborted) setChecked(Date.now());
      }
    };
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      window.removeEventListener("focus", refresh);
    };
  }, [open]);
  const { state, matched } = status;
  const [label, detail] = states[state] ?? states.error;
  const installed = ["pending", "listening", "verified", "incomplete", "failed", "stale"].includes(
    state,
  );
  const upgrade = installed && status.canUpgrade;
  const needsSetup = status.reason === "config" || status.reason === "connection";
  return (
    <>
      <MonitorButton
        size="sm"
        icon={<Radio className="sc-hook-icon" data-state={state} />}
        onClick={() => {
          setOpen(true);
          void check();
        }}
      >
        Codex · {label}
      </MonitorButton>
      <MonitorDialog
        open={open}
        onOpenChange={setOpen}
        width={520}
        title="Conversation capture"
        description="Codex · MikroTik MCP"
        closeDisabled={busy}
        footer={
          <div className="sc-hook-actions">
            <MonitorButton icon={<RefreshCw />} disabled={busy} onClick={() => void check()}>
              Check status
            </MonitorButton>
            {installed && (
              <MonitorButton disabled={busy} variant="ghost" onClick={() => void check("disable")}>
                Disable
              </MonitorButton>
            )}
            {(status.updateAvailable ||
              upgrade ||
              state === "disabled" ||
              state === "incomplete" ||
              state === "failed") && (
              <MonitorButton
                variant="primary"
                icon={<Power />}
                disabled={busy}
                onClick={() => void check("enable")}
              >
                {status.updateAvailable
                  ? "Update hooks"
                  : upgrade
                    ? "Use named plugin"
                    : installed
                      ? "Repair"
                      : "Enable capture"}
              </MonitorButton>
            )}
          </div>
        }
      >
        <div className="monitor-dialog-body sc-hook">
          <div className="sc-hook-status">
            <Radio className="sc-hook-icon" data-state={state} size={19} />
            <strong>{label}</strong>
            <small>{checked ? `Checked ${new Date(checked).toLocaleTimeString()}` : ""}</small>
          </div>
          {installed ? (
            <div className="sc-hook-brand">
              <img src={logo} width={34} height={34} alt="" />
              <div>
                <strong>MikroTik MCP</strong>
                <p>
                  {status.plugin
                    ? "Codex plugin · Settings → Hooks"
                    : "User hooks · CODEX_HOME/hooks.json"}
                </p>
              </div>
            </div>
          ) : null}
          <p role="status">{(status.reason && reasons[status.reason]) || detail}</p>
          <ol>
            <li>
              <ShieldCheck size={16} />
              Hook installed <b>{installed && state !== "incomplete" ? "Yes" : "—"}</b>
            </li>
            <li>
              <MessagesSquare size={16} />
              Last Codex turn <b>{status.seen ? displayDateTime(new Date(status.seen)) : "—"}</b>
            </li>
            <li>
              <Link2 size={16} />
              Last matched call <b>{matched ? displayDateTime(new Date(matched)) : "—"}</b>
            </li>
          </ol>
          {needsSetup ? (
            <section className="sc-hook-guide" lang="en" dir="ltr">
              <h3>Connect Codex first</h3>
              <p>
                Open <strong>Codex</strong> in the ChatGPT desktop sidebar if available, or use
                Codex CLI. Regular ChatGPT chats do not trigger these hooks.
              </p>
              <p>
                In Codex, add or enable the MCP server <code>MikroTik</code>
                {status.endpoint ? (
                  <>
                    {" "}
                    at <code>{status.endpoint}</code>
                  </>
                ) : (
                  <> using this local server’s connection settings</>
                )}
                . Then select <strong>Check status</strong> and <strong>Enable capture</strong>.
              </p>
            </section>
          ) : installed ? (
            <section
              className="sc-hook-guide"
              lang="en"
              dir="ltr"
              aria-labelledby="codex-hook-guide"
            >
              <h3 id="codex-hook-guide">Set up conversation capture</h3>
              <p>
                In Codex, open <strong>Settings → Hooks</strong>.{" "}
                {installed && !status.plugin
                  ? "Look under user hooks for the MikroTik MCP commands in mikrotik-mcp-sessions."
                  : "Find MikroTik MCP."}{" "}
                Review and approve all four hooks.
              </p>
              <ul>
                {["UserPromptSubmit", "PostToolUse", "Stop", "Interrupt"].map((event) => (
                  <li key={event}>
                    <code>{event}</code>
                  </li>
                ))}
              </ul>
              <p>
                Ask Codex to run a MikroTik tool, such as checking your router’s clock. Return to{" "}
                <a href="#sessions" onClick={() => setOpen(false)}>
                  Sessions
                </a>
                , open <strong>Codex</strong> and select <strong>Check status</strong>.{" "}
                <strong>Verified</strong> means the request was linked to a tool call.
              </p>
            </section>
          ) : null}
          {installed && (
            <section className="sc-hook-guide" lang="en" dir="ltr">
              <h3>Public progress messages</h3>
              <p>
                For new turns matched to MikroTik, read only newly appended local transcript records
                at MikroTik tool calls and when the turn ends. Only visible assistant messages are
                saved. Temporary chats may have no transcript.
              </p>
              <MonitorButton
                disabled={busy}
                aria-pressed={!!status.captureUpdates}
                onClick={() => void check("enable", !status.captureUpdates)}
              >
                {status.captureUpdates ? "Stop capturing progress" : "Capture public progress"}
              </MonitorButton>
            </section>
          )}
          <p>
            New prompts are held temporarily on this device. Only turns linked to a MikroTik call
            share the prompt and final reply with the local dashboard.
          </p>
          <p>
            For live updates, questions and answers, the client can also use{" "}
            <code>task_session</code>.
          </p>
        </div>
      </MonitorDialog>
    </>
  );
}
