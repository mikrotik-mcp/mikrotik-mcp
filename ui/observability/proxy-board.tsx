import { Fragment, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { api } from "./api";
import { MonitorEmpty, RouterPicker } from "./monitoring-ui";
import type { DevicesPayload } from "./types";

export function useProxyRead<T>(url: string, revision: number, interval: number) {
  const [result, setResult] = useState<{ url: string; data?: T; error?: string }>({ url });
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const data = await api<T>(url, controller.signal);
        if (!controller.signal.aborted) setResult({ url, data });
      } catch (e) {
        if (!controller.signal.aborted)
          setResult((previous) => ({
            url,
            data: previous.url === url ? previous.data : undefined,
            error: e instanceof Error ? e.message : "Could not read router.",
          }));
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(read, interval);
      }
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [url, revision, interval]);
  return result.url === url ? result : { url };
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
  if (!device) return <MonitorEmpty title={devices ? "No enabled routers" : "Loading routers"} />;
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
