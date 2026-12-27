/** Runtime OpenVPN connections, not PPP accounts or retained accounting records. */
export interface OpenVpnSession {
  id: string;
  name: string;
  address: string;
  callerId: string;
  sessionId: string;
  encoding: string;
  radius: boolean;
  uptime: string;
  uptimeSeconds: number | null;
  /** From the client's perspective; null means RouterOS did not report a safe counter. */
  downloadBytes?: number | null;
  uploadBytes?: number | null;
  downloadBytesPerSecond?: number | null;
  uploadBytesPerSecond?: number | null;
  disconnectToken?: string;
  /** Dashboard-only enrichment of callerId; never inferred from the tunnel address. */
  sourceGeo?: {
    status: "pending" | "resolved" | "private" | "unavailable";
    countryCode?: string;
    country?: string;
    region?: string;
    city?: string;
    asn?: string;
    asnOrganization?: string;
    rawAsnOrganization?: string;
    network?: string;
  };
}
export interface OpenVpnSnapshot {
  device: string;
  observedAt: number;
  sessions: OpenVpnSession[];
  canDisconnect: boolean;
}

/** Return a rate only when both observations belong to the same uninterrupted session. */
export function openVpnTrafficRate(
  current: OpenVpnSession,
  previous: OpenVpnSession | undefined,
  seconds: number,
  key: "downloadBytes" | "uploadBytes",
): number | null {
  if (
    !previous ||
    current.id !== previous.id ||
    current.sessionId !== previous.sessionId ||
    current.name !== previous.name ||
    current.uptimeSeconds === null ||
    previous.uptimeSeconds === null ||
    current.uptimeSeconds < previous.uptimeSeconds ||
    seconds <= 0 ||
    current[key] == null ||
    previous[key] == null ||
    current[key] < previous[key]
  )
    return null;
  return (current[key] - previous[key]) / seconds;
}

export { routerOSDurationSeconds as openVpnUptime } from "./routeros-time";

export function connectionDuration(seconds: number | null): string {
  if (seconds === null) return "Unavailable";
  const s = Math.max(0, Math.floor(seconds));
  const days = Math.floor(s / 86400);
  const clock = [Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
  return `${days ? `${days}d ` : ""}${clock}`;
}
