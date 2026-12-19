import { useEffect, useState } from "react";
import { Link2, MessagesSquare, Power, Radio, RefreshCw, ShieldCheck } from "lucide-react";
import { api, postJson } from "./api";
import { MonitorButton, MonitorDialog } from "./monitoring-ui";

const logo = new URL("../../assets/icon.png", import.meta.url).href;
const endpoint = "/api/task-sessions/codex";
const states = {
  pending: [
    "Waiting for Codex",
    "No prompt received yet. If you already approved the hooks, start a new turn.",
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
type Capture = {
  plugin?: boolean;
  canUpgrade?: boolean;
  state: keyof typeof states;
  seen?: number;
  matched?: number;
};

export function SessionCapture() {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Capture>({ state: "checking" });
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(0);

  async function check(action?: "enable" | "disable") {
    setBusy(true);
    try {
      const result = action
        ? await postJson<Capture>(endpoint, { action })
        : await api<Capture>(endpoint);
      setStatus(result);
    } catch {
      setStatus({ state: "error" });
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
      } catch {
        if (!controller.signal.aborted) setStatus({ state: "error" });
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
            {(upgrade || state === "disabled" || state === "incomplete" || state === "failed") && (
              <MonitorButton
                variant="primary"
                icon={<Power />}
                disabled={busy}
                onClick={() => void check("enable")}
              >
                {upgrade ? "Use named plugin" : installed ? "Repair" : "Enable capture"}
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
          {status.plugin || upgrade ? (
            <div className="sc-hook-brand">
              <img src={logo} width={34} height={34} alt="" />
              <div>
                <strong>MikroTik MCP</strong>
                <p>
                  {upgrade
                    ? "Currently listed under user hooks. Switching to the plugin requires a new review."
                    : "Codex plugin · Settings → Hooks"}
                </p>
              </div>
            </div>
          ) : null}
          <p>{detail}</p>
          <ol>
            <li>
              <ShieldCheck size={16} />
              Hook installed <b>{installed && state !== "incomplete" ? "Yes" : "—"}</b>
            </li>
            <li>
              <MessagesSquare size={16} />
              Last Codex turn <b>{status.seen ? new Date(status.seen).toLocaleString() : "—"}</b>
            </li>
            <li>
              <Link2 size={16} />
              Last matched call <b>{matched ? new Date(matched).toLocaleString() : "—"}</b>
            </li>
          </ol>
          <section className="sc-hook-guide" lang="en" dir="ltr" aria-labelledby="codex-hook-guide">
            <h3 id="codex-hook-guide">Set up conversation capture</h3>
            <p>
              In Codex, open <strong>Settings → Hooks</strong>. Find <strong>MikroTik MCP</strong>,
              then review and approve all four hooks.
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
          <p>
            New prompts are held temporarily on this device. Only turns linked to a MikroTik call
            share the prompt and final reply with the local dashboard. No chat history is read.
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
