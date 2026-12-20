import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { api, postJson } from "../services/api";
import { MonitorEmpty, MonitorButton } from "./monitoring-ui";
import "../styles/monitoring.css";

import type { Risk } from "../types";
export interface Operation {
  name: string;
  title: string;
  description: string;
  risk: Risk;
  module: string;
  menus?: string[];
}
export interface RouterosCatalog {
  operations: Operation[];
  routers: string[];
  defaultRouter: string;
  tables: string[];
  settings: string[];
}

export interface RouterosResult {
  confirmation?: string;
  summary?: Record<string, unknown>;
  error?: string;
  text?: string;
  callId?: string;
  recorded?: boolean;
}

export async function runRouteros(
  device: string,
  tool: string,
  args: Record<string, unknown>,
  options?: { review?: boolean; confirmation?: string },
): Promise<RouterosResult> {
  try {
    const reply = await postJson<RouterosResult>(
      options?.review ? "/api/routeros/review" : "/api/routeros/run",
      { device, tool, args, confirmation: options?.confirmation },
    );
    if (reply.confirmation || reply.error || typeof reply.text === "string") return reply;
  } catch {
    /* The outcome may be unknown after losing the connection. */
  }
  return { error: "No response. Check activity before retrying." };
}

export function RouterosWorkspace({
  children,
}: {
  children: (
    catalog: RouterosCatalog,
    device: string,
    select: (value: string) => void,
  ) => ReactNode;
}) {
  const [catalog, setCatalog] = useState<RouterosCatalog>();
  const [device, setDevice] = useState("");
  const [failed, setFailed] = useState(false);
  const [revision, retry] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    void api<RouterosCatalog>("/api/routeros/catalog", ctrl.signal)
      .then((data) => {
        if (ctrl.signal.aborted) return;
        setDevice(
          data.routers.includes(data.defaultRouter) ? data.defaultRouter : (data.routers[0] ?? ""),
        );
        setCatalog(data);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true);
      });
    return () => ctrl.abort();
  }, [revision]);
  if (failed)
    return (
      <MonitorEmpty
        title="Could not load RouterOS menus"
        action={
          <MonitorButton
            onClick={() => {
              setFailed(false);
              retry(revision + 1);
            }}
          >
            Retry
          </MonitorButton>
        }
      />
    );
  if (!catalog) return <MonitorEmpty compact title="Loading RouterOS menus…" />;
  if (!device)
    return (
      <MonitorEmpty title="No enabled routers">
        Enable a router in Devices and reopen this page.
      </MonitorEmpty>
    );
  return children(catalog, device, setDevice);
}
