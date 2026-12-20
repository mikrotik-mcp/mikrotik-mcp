import type { ReactNode } from "react";
import { useState } from "react";
import { postJson } from "../../services/api";
import { Power, RefreshCw } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { buttonVariants } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { MonitorButton } from "../monitoring-ui";
interface ReloadResponse {
  ok?: boolean;
  mode?: string;
  count?: number;
  note?: string;
  error?: string;
}

/**
 * Reload or restart the MCP server and report the outcome as a toast.
 *   • soft (`POST /api/reload {}`): re-read the config from disk and apply it
 *     live, with no downtime.
 *   • hard (`{hard:true}`): the process relaunches and rebinds in ~1.5s,
 *     dropping the connection. Callers confirm this first.
 */
export async function reloadServer(hard: boolean): Promise<void> {
  const id = toast.loading(hard ? "Restarting server…" : "Reloading config…");
  try {
    const r = await postJson<ReloadResponse>("/api/reload", { hard });
    if (r?.ok) {
      if (hard) {
        toast.success("Restarting — reconnect shortly", { id, description: r.note });
      } else {
        toast.success(`Config reloaded · ${r.count ?? "?"} device${r.count === 1 ? "" : "s"}`, {
          id,
        });
      }
    } else {
      toast.error(r?.error ?? (hard ? "Restart failed" : "Reload failed"), { id });
    }
  } catch {
    toast.error(`${hard ? "Restart" : "Reload"} failed (server unreachable)`, { id });
  }
}

/**
 * Sidebar server controls: Reload (the config), and Restart behind a confirm
 * dialog. `compact` is the rail's single icon button for Reload.
 */
export function ReloadServerButton({ compact = false }: { compact?: boolean }): ReactNode {
  const [busy, setBusy] = useState(false);

  async function run(hard: boolean): Promise<void> {
    setBusy(true);
    try {
      await reloadServer(hard);
    } finally {
      setBusy(false);
    }
  }

  if (compact)
    return (
      <button
        type="button"
        className="ri"
        aria-label="Reload config"
        title="Re-read the config from disk and apply it live (no downtime)"
        disabled={busy}
        onClick={() => void run(false)}
      >
        <RefreshCw aria-hidden="true" />
      </button>
    );

  return (
    <div className="srv" role="group" aria-label="Server">
      <MonitorButton
        size="sm"
        disabled={busy}
        onClick={() => void run(false)}
        title="Re-read the config from disk and apply it live (no downtime)"
        aria-label="Reload config"
        icon={<RefreshCw aria-hidden="true" />}
      >
        Reload
      </MonitorButton>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <MonitorButton
            size="sm"
            disabled={busy}
            title="Fully restart the server process (relaunches itself, drops the connection briefly)"
            icon={<Power aria-hidden="true" />}
          >
            Restart
          </MonitorButton>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restart the MCP server?</AlertDialogTitle>
            <AlertDialogDescription>
              The server relaunches itself and rebinds the same port(s) in ~1.5s — no external
              supervisor needed. The current connection drops briefly; reconnect after. To pick up a
              newly added device without downtime, use <b>Reload config</b> instead.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: "destructive" })}
              onClick={() => void run(true)}
            >
              Restart
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
