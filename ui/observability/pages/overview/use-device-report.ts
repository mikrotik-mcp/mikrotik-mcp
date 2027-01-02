import { useEffect, useState } from "react";
import { api } from "../../services/api";
import { WINDOWS } from "../../lib/format";
import type { FlowConversation, FlowTimelinePayload, FlowTopPayload, ToolEvent } from "../../types";
import { routerReport } from "./device-metrics";

async function loadReport(
  router: string | undefined,
  address: string | undefined,
  windowMs: number,
  signal: AbortSignal,
) {
  if (router) {
    const data = await routerReport(
      router,
      windowMs,
      Date.now(),
      async (query) => (await api<{ events: ToolEvent[] }>(`/api/events?${query}`, signal)).events,
    );
    return { kind: "router" as const, ...data };
  }
  const window = WINDOWS.find(([, ms]) => ms === windowMs)?.[0];
  if (!window || !address) throw new Error("Missing address or interval");
  const query = new URLSearchParams({ address, window });
  const [top, line, pairs] = await Promise.all([
    api<FlowTopPayload>(`/api/flows/top?${query}`, signal),
    api<FlowTimelinePayload>(`/api/flows/timeline?${query}`, signal),
    api<{ conversations: FlowConversation[]; error?: string }>(
      `/api/flows/conversations?${query}`,
      signal,
    ),
  ]);
  if (top.error || line.error || pairs.error) throw new Error("Flow data unavailable");
  return { kind: "client" as const, top, line, pairs: pairs.conversations };
}

export type DeviceReport = Awaited<ReturnType<typeof loadReport>>;

type Snapshot = { key: string; report?: DeviceReport; error?: boolean; sampledAt?: number };

export function useDeviceReport(
  nodeId: string | null,
  router: string | undefined,
  address: string | undefined,
  windowMs: number,
  paused: boolean,
) {
  const key = JSON.stringify([nodeId, router, address, windowMs]);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (!router && !address) return;
    let timer: ReturnType<typeof setTimeout>;
    let active = true;
    const controller = new AbortController();
    async function poll() {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
        const report = await loadReport(router, address, windowMs, signal);
        if (active) setSnapshot({ key, report, sampledAt: Date.now() });
      } catch {
        if (active)
          setSnapshot((previous) =>
            previous?.key === key ? { ...previous, error: true } : { key, error: true },
          );
      } finally {
        if (active && !paused) timer = setTimeout(tick, 12_000);
      }
    }
    function tick() {
      if (!document.hidden) void poll();
      else timer = setTimeout(tick, 4_000);
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [router, address, key, windowMs, paused, revision]);
  return { ...(snapshot?.key === key ? snapshot : undefined), reload: () => refresh((v) => v + 1) };
}
