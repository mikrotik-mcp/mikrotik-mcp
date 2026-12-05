import { createContext } from "../core/context";
import { disconnectOpenVpnSession, listOpenVpnSessions } from "../core/openvpn-sessions";
import { getDevice } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { accountMtproxyLinks } from "../mtproxy/service";
import { assertUsageReadable } from "../observability/proxy-usage";
import type { OpenVpnHistoryStore } from "../observability/openvpn-history";
import type { ProxyUsageStore } from "../observability/proxy-usage-history";
import type { PortalProtocol } from "../observability/portal-access";
import { AccountError, assertAccount, readAccountVpnProfile } from "./account-storage";
import { accountWireguardUsage } from "./account-wireguard";

export {
  hasAccountVpnProfile,
  listAccountVpnProfiles,
  setAccountVpnProfile,
} from "./account-storage";
export { startAccountWireguardSampler, syncAccountWireGuardPeer } from "./account-wireguard";
export type { PortalProtocol } from "../observability/portal-access";

interface PortalDevice {
  id: string;
  protocol: PortalProtocol;
  label: string;
  ip: string | null;
  startedAt: number | null;
  downloadBytes: number | null;
  uploadBytes: number | null;
  canDisconnect: boolean;
}
const dayMs = 86_400_000;
const dayStamp = (ts: number) => new Date(ts).toISOString().slice(0, 10);

export async function accountOverview(
  device: string,
  username: string,
  allowed: readonly PortalProtocol[],
  stores: { usage?: ProxyUsageStore; openvpn?: OpenVpnHistoryStore },
  days = 30,
) {
  assertAccount(username);
  if (![1, 7, 30, 90].includes(days)) throw new AccountError(400, "Unsupported reporting window.");
  const now = Date.now();
  const from = Math.floor(now / dayMs) * dayMs - (days - 1) * dayMs;
  const services = [...new Set(allowed)].map((protocol) => ({ protocol }));
  const series = Array.from({ length: days }, (_, n) => ({
    day: dayStamp(from + n * dayMs),
    downloadBytes: 0,
    uploadBytes: 0,
    connections: 0,
  }));
  const devices: PortalDevice[] = [];
  const byProtocol = await Promise.all(
    services.map(async ({ protocol }) => {
      const total = {
        protocol,
        available: false,
        downloadBytes: 0,
        uploadBytes: 0,
        connections: 0,
      };
      type Point = { ts: number; downloadBytes: number; uploadBytes: number; connections?: number };
      let observations: Point[] = [];
      try {
        if (protocol === "wireguard") {
          assertDeviceAccess([device], "list_wireguard_users", "READ");
          const wg = await accountWireguardUsage(device, username, from, now);
          observations = wg.series;
          total.available = wg.series.length > 0;
          if (wg.presence)
            devices.push({
              id: "wireguard",
              protocol,
              label: "WireGuard peer",
              ip: wg.presence.ip,
              startedAt: null,
              downloadBytes: null,
              uploadBytes: null,
              canDisconnect: false,
            });
        } else if (protocol === "openvpn") {
          assertDeviceAccess([device], "list_ovpn_sessions", "READ");
          const historical = stores.openvpn?.seriesForAccount(device, username, from, now);
          observations = historical?.series ?? [];
          total.available = historical?.available ?? false;
          const live = await listOpenVpnSessions(createContext(undefined, device)).catch(
            () => null,
          );
          for (const row of live?.sessions ?? []) {
            if (row.name !== username || !row.radius) continue;
            devices.push({
              id: `openvpn/${row.disconnectToken ?? row.id}`,
              protocol,
              label: "OpenVPN tunnel",
              ip: row.callerId || null,
              startedAt:
                row.uptimeSeconds === null ? null : live!.observedAt - row.uptimeSeconds * 1000,
              downloadBytes: row.downloadBytes ?? null,
              uploadBytes: row.uploadBytes ?? null,
              canDisconnect: !!live?.canDisconnect && !!row.disconnectToken,
            });
          }
        } else {
          assertUsageReadable(device, protocol);
          if (protocol === "whatsapp")
            assertDeviceAccess([device], "list_whatsapp_user_access", "READ");
          const historical = stores.usage?.seriesForAccount(device, protocol, username, from, now);
          observations = historical?.series ?? [];
          total.available = historical?.available ?? false;
          for (const row of stores.usage?.sessions.activeForAccount(
            device,
            protocol,
            username,
            now,
          ) ?? []) {
            devices.push({
              id: `${protocol}/${row.id}`,
              protocol,
              label: "Proxy connection",
              ip: row.sourceIp,
              startedAt: row.startedAt,
              downloadBytes: row.downloadBytes,
              uploadBytes: row.uploadBytes,
              canDisconnect: false,
            });
          }
        }
      } catch {
        /* The other protocols remain available if a collector or its read scope is unavailable. */
      }
      for (const point of observations) {
        const bucket = series[Math.floor((point.ts - from) / dayMs)];
        if (!bucket) continue;
        total.downloadBytes += point.downloadBytes;
        total.uploadBytes += point.uploadBytes;
        total.connections += point.connections ?? 0;
        bucket.downloadBytes += point.downloadBytes;
        bucket.uploadBytes += point.uploadBytes;
        bucket.connections += point.connections ?? 0;
      }
      return total;
    }),
  );
  devices.sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0) || a.id.localeCompare(b.id));
  const usage = {
    days,
    series,
    byProtocol,
    downloadBytes: byProtocol.reduce((sum, p) => sum + p.downloadBytes, 0),
    uploadBytes: byProtocol.reduce((sum, p) => sum + p.uploadBytes, 0),
    connections: byProtocol.reduce((sum, p) => sum + p.connections, 0),
  };
  return { username, services, usage, devices, checkedAt: now };
}

/** The authenticated bridge passes the checked protocol and identity; no user-controlled filenames or router IDs. */
export async function accountProfile(device: string, username: string, protocol: PortalProtocol) {
  assertAccount(username);
  const target = getDevice(device);
  if (protocol === "openvpn" || protocol === "wireguard") {
    const content = await readAccountVpnProfile(device, username, protocol);
    return {
      protocol,
      filename: protocol === "openvpn" ? "client.ovpn" : "client.conf",
      contentType: "text/plain",
      content,
      links: [] as string[],
    };
  }
  if (protocol === "mtproxy") {
    const links = await accountMtproxyLinks(device, username);
    return {
      protocol,
      filename: "telegram-proxy.txt",
      contentType: "text/plain",
      content: `${links.join("\n")}\n`,
      links,
    };
  }
  if (protocol === "whatsapp" && target.whatsapp) {
    const { publicHost, chatPort, mediaPort } = target.whatsapp;
    const params = new URLSearchParams({
      host: publicHost,
      chatPort: String(chatPort),
      mediaPort: String(mediaPort),
      chatTLS: String(chatPort === 443),
    });
    const link = `https://wa.me/proxy?${params.toString()}`;
    const content = `Server: ${publicHost}\nChat port: ${chatPort}\nMedia port: ${mediaPort}\n\n${link}\n`;
    return {
      protocol,
      filename: "whatsapp-proxy.txt",
      contentType: "text/plain",
      content,
      links: [link],
    };
  }
  if (protocol === "socks5" && target.socks5) {
    const { publicHost, publicPort } = target.socks5;
    const content = `Proxy: SOCKS5\nServer: ${publicHost}\nPort: ${publicPort}\nUsername: ${username}\nPassword: Enter your RADIUS password in your client.\n`;
    return {
      protocol,
      filename: "socks5-proxy.txt",
      contentType: "text/plain",
      content,
      links: [] as string[],
    };
  }
  throw new AccountError(404, "The service endpoint is not configured.");
}

export async function revokeAccountDevice(
  device: string,
  username: string,
  id: string,
  allowed: readonly PortalProtocol[],
) {
  assertAccount(username);
  if (!allowed.includes("openvpn") || !id.startsWith("openvpn/"))
    throw new AccountError(403, "Connection management is unavailable.");
  const token = id.slice(8);
  if (!/^[a-f0-9-]{36}$/.test(token)) throw new AccountError(400, "Select a current connection.");
  const result = await disconnectOpenVpnSession(
    { token, confirm: true },
    createContext(undefined, device),
    username,
  );
  if (result.status !== "disconnected" && result.status !== "already-ended")
    throw new AccountError(409, "Refresh to check the selected connection.");
  return { ok: true };
}

/** A portal block closes only authenticated PPP sessions for this exact RADIUS identity. */
export async function disconnectAccountOpenVpn(device: string, username: string) {
  assertAccount(username);
  const ctx = createContext(undefined, device);
  const current = await listOpenVpnSessions(ctx);
  for (const session of current.sessions) {
    if (!session.radius || session.name !== username) continue;
    if (!current.canDisconnect || !session.disconnectToken)
      throw new AccountError(
        409,
        "The active OpenVPN connection cannot currently be verified for disconnect.",
      );
    const result = await disconnectOpenVpnSession(
      { token: session.disconnectToken, confirm: true },
      ctx,
      username,
    );
    if (result.status !== "already-ended" && result.status !== "disconnected")
      throw new AccountError(409, "The OpenVPN disconnect could not be confirmed.");
  }
}
