import { getDevice } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { withAccountDb } from "../proxy-portal/account-storage";
import { DashboardInputError } from "./bounded-request";
import { getIpGeo } from "./geo";
import type { OpenVpnHistoryStore } from "./openvpn-history";
import { OPENVPN_HISTORY_INTERVAL } from "./openvpn-history";
import type { PortalProtocol } from "./portal-access";
import { assertUsageReadable } from "./proxy-usage";
import type { ProxyUsageStore } from "./proxy-usage-history";

export type PortalHistoryStores = { usage?: ProxyUsageStore; openvpn?: OpenVpnHistoryStore };
type Sample = { ts: number; downloadBytes: number; uploadBytes: number; connections?: number };
interface Connection {
  id: string;
  username: string | null;
  ip: string | null;
  country: string | null;
  city: string | null;
  countryCode: string | null;
  start: number;
  last: number;
  end: number | null;
  status: "active" | "closed" | "interrupted" | "unknown" | "observed" | "ended";
  download: number | null;
  upload: number | null;
}
export interface PortalAccountHistory {
  asOf: number;
  measured: boolean;
  status: string;
  intervalOnly: boolean;
  rows: Connection[];
  total: number;
  pageSize: number;
  series: Sample[];
}
const day = 86_400_000;
const pageSize = 50;

export function assertPortalTelemetry(device: string, protocol: PortalProtocol) {
  try {
    if (protocol === "openvpn") assertDeviceAccess([device], "list_ovpn_sessions", "READ");
    else if (protocol === "wireguard") assertDeviceAccess([device], "list_wireguard_users", "READ");
    else {
      assertUsageReadable(device, protocol);
      if (protocol === "whatsapp")
        assertDeviceAccess([device], "list_whatsapp_user_access", "READ");
    }
  } catch {
    throw new DashboardInputError(
      403,
      "Protocol telemetry is outside the current dashboard scope.",
    );
  }
}

export async function portalAccountHistory(
  device: string,
  protocol: PortalProtocol,
  username: string | null,
  days: number,
  offset: number,
  stores: PortalHistoryStores,
  now = Date.now(),
): Promise<PortalAccountHistory> {
  assertPortalTelemetry(device, protocol);
  const from = Math.floor(now / day) * day - (days - 1) * day;
  const empty: PortalAccountHistory = {
    asOf: now,
    measured: false,
    status: "unavailable",
    intervalOnly: false,
    rows: [],
    total: 0,
    pageSize,
    series: [],
  };
  if (protocol === "openvpn") {
    if (!stores.openvpn) return empty;
    const usage = stores.openvpn.seriesForAccount(device, username, from, now);
    const history = stores.openvpn.report(
      { device, user: username ?? "", from, to: now, offset, radiusOnly: true },
      now,
    );
    return {
      ...empty,
      measured: usage.available,
      series: usage.series,
      status:
        history.coverage && now - history.coverage.last < 3 * OPENVPN_HISTORY_INTERVAL
          ? "collecting"
          : "unavailable",
      total: history.totals.connections,
      rows: history.sessions.map((r) => ({
        id: r.id,
        username: r.user,
        ip: r.ip || null,
        country: r.country || null,
        city: r.city || null,
        countryCode: r.countryCode || null,
        start: r.started,
        last: r.lastSeen,
        end: r.ended,
        status:
          r.ended === null
            ? now - r.lastSeen < 3 * OPENVPN_HISTORY_INTERVAL
              ? "active"
              : "unknown"
            : r.uncertain
              ? "interrupted"
              : "closed",
        download: r.downloadBytes ?? null,
        upload: r.uploadBytes ?? null,
      })),
    };
  }
  if (protocol === "wireguard") {
    const where = `device=? AND started BETWEEN ? AND ?${username === null ? "" : " AND username=?"}`;
    const accounts = username === null ? [] : [username];
    return withAccountDb((db) => {
      const series = db
        .query<Sample, (string | number)[]>(
          `SELECT day ts,SUM(down) downloadBytes,SUM(up) uploadBytes FROM portal_wg_usage WHERE device=? AND day BETWEEN ? AND ? ${username === null ? "" : "AND username=?"} GROUP BY day ORDER BY day`,
        )
        .all(device, from, now, ...accounts);
      const total = db
        .query<{ n: number }, (string | number)[]>(
          `SELECT count(*) n FROM portal_wg_interval WHERE ${where}`,
        )
        .get(device, from, now, ...accounts)!.n;
      const rows = db
        .query<
          {
            id: number;
            username: string;
            ip: string | null;
            started: number;
            lastSeen: number;
            closed: number;
            down: number;
            up: number;
          },
          (string | number)[]
        >(
          `SELECT id,username,ip,started,lastSeen,closed,down,up FROM portal_wg_interval WHERE ${where} ORDER BY started DESC,id DESC LIMIT ? OFFSET ?`,
        )
        .all(device, from, now, ...accounts, pageSize, offset);
      return {
        ...empty,
        measured: series.length > 0,
        status: series.length ? "sampled" : "waiting",
        intervalOnly: true,
        series,
        total,
        rows: rows.map((r) => {
          const geo = r.ip ? getIpGeo(r.ip) : null;
          return {
            id: String(r.id),
            username: r.username,
            ip: r.ip,
            country: geo?.country ?? null,
            city: geo?.city ?? null,
            countryCode: geo?.countryCode ?? null,
            start: r.started,
            last: r.lastSeen,
            end: r.closed ? r.lastSeen : null,
            status: r.closed ? "ended" : now - r.lastSeen < 90_000 ? "observed" : "unknown",
            download: r.down,
            upload: r.up,
          };
        }),
      };
    });
  }
  if (!stores.usage) return empty;
  const target = getDevice(device);
  const configured =
    protocol === "mtproxy"
      ? !!target.mtproxy
      : protocol === "socks5"
        ? !!target.socks5?.accessDirectory
        : !!target.whatsapp?.usageDirectory;
  const usage = stores.usage.namedAccountSeries(device, protocol, username, from, now);
  const history = stores.usage.sessions.report(
    device,
    protocol,
    configured,
    pageSize,
    offset,
    now,
    { from, username: username ?? undefined },
  );
  return {
    ...empty,
    measured: usage.available,
    status: history.status,
    series: usage.series,
    total: history.total,
    rows: history.rows.map((r) => ({
      id: r.id,
      username: r.username,
      ip: r.sourceIp,
      country: r.location?.country ?? null,
      city: r.location?.city ?? null,
      countryCode: r.location?.countryCode ?? null,
      start: r.startedAt,
      last: r.lastSeenAt,
      end: r.endedAt,
      status: r.state,
      download: r.downloadBytes,
      upload: r.uploadBytes,
    })),
  };
}
