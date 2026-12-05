import { withAccountDb } from "../proxy-portal/account-storage";
import { DashboardInputError } from "./bounded-request";
import { portalProtocols } from "./portal-access";
import type { PortalProtocol } from "./portal-access";
import { assertPortalTelemetry } from "./portal-account-history";
import type { PortalHistoryStores } from "./portal-account-history";
import { portalWireguardSeries } from "./portal-wireguard-history";

type Day = { ts: number; downloadBytes: number; uploadBytes: number };
export type AtlasTraffic = {
  status: "measured" | "empty" | "restricted" | "unavailable";
  series: Day[];
};
export type PortalAtlasAnalytics = {
  from: number;
  asOf: number;
  protocols: Record<PortalProtocol, AtlasTraffic>;
};

/** Summarize only recorded, attributable transfers. Never load session IPs or read from a router. */
export async function portalAtlasAnalytics(
  device: string,
  days: number,
  stores: PortalHistoryStores,
  now = Date.now(),
): Promise<PortalAtlasAnalytics> {
  const day = 86_400_000;
  const from = Math.floor(now / day) * day - (days - 1) * day;
  const protocols = {} as Record<PortalProtocol, AtlasTraffic>;
  for (const protocol of portalProtocols) {
    try {
      assertPortalTelemetry(device, protocol);
      let series: Day[] | undefined;
      if (protocol === "openvpn") {
        series = stores.openvpn?.seriesForAccount(device, null, from, now).series;
      } else if (protocol === "wireguard") {
        series = await withAccountDb((db) => portalWireguardSeries(db, device, null, from, now));
      } else {
        series = stores.usage?.namedAccountSeries(device, protocol, null, from, now).series;
      }
      protocols[protocol] = {
        status: series === undefined ? "unavailable" : series.length ? "measured" : "empty",
        series:
          series?.map(({ ts, downloadBytes, uploadBytes }) => ({
            ts,
            downloadBytes,
            uploadBytes,
          })) ?? [],
      };
    } catch (error) {
      protocols[protocol] = {
        status:
          error instanceof DashboardInputError && error.status === 403
            ? "restricted"
            : "unavailable",
        series: [],
      };
    }
  }
  return { from, asOf: now, protocols };
}
