import { Fragment, useEffect, useEffectEvent, useRef, useState } from "react";
import type { ReactNode } from "react";
import { api } from "../../services/api";
import { MonitorEmpty, RouterPicker } from "../../components/monitoring-ui";
import { LoadingState } from "../../components/loading-state";
import type { DevicesPayload } from "../../types";

export function useProxyRead<T>(
  url: string | null,
  revision: number,
  interval: number,
  {
    retainOnError = true,
    onFailure,
  }: { retainOnError?: boolean; onFailure?: (denied: boolean) => void } = {},
) {
  const notifyFailure = useEffectEvent((denied: boolean) => onFailure?.(denied));
  const [result, setResult] = useState<{
    url: string | null;
    data?: T;
    error?: string;
    readRevision?: number;
  }>({ url });
  // An older poll can complete after a confirmed write. Discard its stale snapshot.
  const generation = useRef(0);
  function updateConfirmed(update: (data: T) => T) {
    generation.current++;
    setResult((previous) =>
      previous.url === url && previous.data !== undefined
        ? { url, data: update(previous.data), readRevision: previous.readRevision }
        : previous,
    );
  }
  useEffect(() => {
    if (url === null) return;
    const path = url;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      const started = generation.current;
      try {
        const data = await api<T>(path, controller.signal);
        if (!controller.signal.aborted && started === generation.current)
          setResult({ url, data, readRevision: revision });
      } catch (e) {
        const denied =
          e instanceof Error && "status" in e && (e.status === 401 || e.status === 403);
        if (!controller.signal.aborted && started === generation.current) {
          notifyFailure(denied);
          setResult((previous) => ({
            url,
            data: !denied && retainOnError && previous.url === url ? previous.data : undefined,
            readRevision: revision,
            error: e instanceof Error ? e.message : "Could not read router.",
          }));
        }
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(read, interval);
      }
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [url, revision, interval, retainOnError]);
  return { ...(result.url === url ? result : { url }), updateConfirmed };
}
export function ProxyDevice({
  devices,
  children,
}: {
  devices: DevicesPayload | null;
  children: (device: string, picker: ReactNode) => ReactNode;
}) {
  const [choice, setChoice] = useState("");
  const names = devices?.devices.filter((d) => !d.disabled).map((d) => d.name) ?? [];
  const device = names.includes(choice)
    ? choice
    : (names.find((n) => n === devices?.defaultDevice) ?? names[0]);
  if (!devices) return <LoadingState label="Loading routers" layout="cards" />;
  if (!device)
    return (
      <MonitorEmpty
        title="No enabled routers"
        action={
          <a className="monitor-btn" href="#/devices">
            Open Devices
          </a>
        }
      >
        Enable a router to inspect its proxy settings and traffic.
      </MonitorEmpty>
    );
  const picker = (
    <RouterPicker
      routers={names}
      defaultRouter={devices?.defaultDevice}
      value={device}
      onChange={setChoice}
      label="Proxy router"
    />
  );
  return <Fragment key={device}>{children(device, picker)}</Fragment>;
}
