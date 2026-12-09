import type { DeviceInfo } from "./types";
import type { GlobeArcInput, GlobeMarkerInput } from "./components/ui/globe";

/**
 * Fallback geographic centroids `[latitude, longitude]` keyed by ISO 3166-1
 * alpha-2 country code (lowercase). Used only when a device's MMDB geo record
 * has a country code but lacks exact city latitude/longitude coordinates.
 */
const COUNTRY_CENTROIDS: Record<string, [number, number]> = {
  ae: [24.4539, 54.3773],
  at: [48.2082, 16.3738],
  au: [-33.8688, 151.2093],
  be: [50.8503, 4.3517],
  bg: [42.6977, 23.3219],
  br: [-23.5505, -46.6333],
  ca: [43.6532, -79.3832],
  ch: [47.3769, 8.5417],
  cn: [39.9042, 116.4074],
  cz: [50.0755, 14.4378],
  de: [50.1109, 8.6821],
  dk: [55.6761, 12.5683],
  ee: [59.437, 24.7536],
  es: [40.4168, -3.7038],
  fi: [60.1699, 24.9384],
  fr: [48.8566, 2.3522],
  gb: [51.5074, -0.1278],
  gr: [37.9838, 23.7275],
  hk: [22.3193, 114.1694],
  hr: [45.815, 15.9819],
  hu: [47.4979, 19.0402],
  id: [-6.2088, 106.8456],
  ie: [53.3498, -6.2603],
  il: [32.0853, 34.7818],
  in: [19.076, 72.8777],
  ir: [35.6892, 51.389],
  is: [64.1466, -21.9426],
  it: [45.4642, 9.19],
  jp: [35.6762, 139.6503],
  kr: [37.5665, 126.978],
  lt: [54.6872, 25.2797],
  lu: [49.6116, 6.1319],
  lv: [56.9496, 24.1052],
  mx: [19.4326, -99.1332],
  my: [3.139, 101.6869],
  nl: [52.3676, 4.9041],
  no: [59.9139, 10.7522],
  nz: [-36.8509, 174.7645],
  pl: [52.2297, 21.0122],
  pt: [38.7223, -9.1393],
  ro: [44.4268, 26.1025],
  ru: [55.7558, 37.6173],
  sa: [24.7136, 46.6753],
  se: [59.3293, 18.0686],
  sg: [1.3521, 103.8198],
  si: [46.0569, 14.5058],
  sk: [48.1486, 17.1077],
  th: [13.7563, 100.5018],
  tr: [41.0082, 28.9784],
  tw: [25.033, 121.5654],
  ua: [50.4501, 30.5234],
  us: [39.0438, -77.4874],
  vn: [21.0285, 105.8542],
  za: [-26.2041, 28.0473],
};

export type GlobeDeviceStatus = "online" | "offline" | "pending" | "disabled";

export interface GlobeDeviceCluster {
  /** Stable CSS-anchor-safe identifier for cobe (`--cobe-<id>`). */
  id: string;
  countryCode: string;
  country: string;
  city?: string;
  /** Human-readable place label: "City, Country" or "Country". */
  placeLabel: string;
  location: [number, number];
  /** True when coordinates came from the country centroid fallback rather than city MMDB. */
  approximate: boolean;
  devices: DeviceInfo[];
  status: GlobeDeviceStatus;
}

export interface FleetGlobeData {
  clusters: GlobeDeviceCluster[];
  markers: GlobeMarkerInput[];
  arcs: GlobeArcInput[];
  unlocated: DeviceInfo[];
  countryCount: number;
  cityCount: number;
}

function finiteLatLng(lat: unknown, lng: unknown): [number, number] | null {
  if (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  ) {
    return [lat, lng];
  }
  return null;
}

/** Resolve a device's `[latitude, longitude]` from its geo payload or country fallback. */
export function resolveDeviceLocation(
  device: Pick<DeviceInfo, "geo">,
): { location: [number, number]; approximate: boolean } | null {
  const geo = device.geo;
  if (!geo) return null;
  const exact = finiteLatLng(geo.latitude, geo.longitude);
  if (exact) return { location: exact, approximate: false };
  const code = geo.countryCode?.trim().toLowerCase();
  const fallback = code ? COUNTRY_CENTROIDS[code] : undefined;
  return fallback ? { location: fallback, approximate: true } : null;
}

function deviceHealthState(d: DeviceInfo): GlobeDeviceStatus {
  if (d.disabled) return "disabled";
  const hasLive = Boolean(d.endpoints?.connected.length || (d.pool?.pooled && !d.pool.dead));
  if (hasLive || d.status.reachable === true) return "online";
  if (d.status.reachable === false) return "offline";
  return "pending";
}

function clusterStatus(devices: DeviceInfo[]): GlobeDeviceStatus {
  const states = devices.map(deviceHealthState);
  if (states.includes("offline")) return "offline";
  if (states.includes("online")) return "online";
  if (states.includes("pending")) return "pending";
  return "disabled";
}

function statusMarkerColor(status: GlobeDeviceStatus): [number, number, number] {
  switch (status) {
    case "online":
      return [0.22, 0.78, 0.48];
    case "offline":
      return [0.92, 0.32, 0.34];
    case "pending":
      return [0.94, 0.7, 0.24];
    case "disabled":
      return [0.55, 0.58, 0.64];
  }
}

function safeAnchorId(raw: string, index: number): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return `router-${slug || "loc"}-${index}`;
}

/**
 * Group fleet devices by country + city (or rounded coordinates) so routers in the
 * same city share one clean pin instead of overlapping labels on the globe, and
 * draw arcs between routers that connect via a named `jumpVia` bastion in another
 * location.
 */
export function buildFleetGlobeData(devices: DeviceInfo[]): FleetGlobeData {
  const unlocated: DeviceInfo[] = [];
  const groups = new Map<
    string,
    {
      countryCode: string;
      country: string;
      city?: string;
      location: [number, number];
      approximate: boolean;
      devices: DeviceInfo[];
    }
  >();

  for (const d of devices) {
    const resolved = resolveDeviceLocation(d);
    const geo = d.geo;
    if (!resolved || !geo) {
      unlocated.push(d);
      continue;
    }
    const code = geo.countryCode.toLowerCase();
    const city = geo.city?.trim() || undefined;
    const country = geo.country?.trim() || code.toUpperCase();
    const key = city
      ? `${code}:${city.toLowerCase()}`
      : `${code}:${resolved.location[0].toFixed(1)},${resolved.location[1].toFixed(1)}`;
    const existing = groups.get(key);
    if (existing) {
      existing.devices.push(d);
      if (existing.approximate && !resolved.approximate) {
        existing.location = resolved.location;
        existing.approximate = false;
      }
    } else {
      groups.set(key, {
        countryCode: code,
        country,
        city,
        location: resolved.location,
        approximate: resolved.approximate,
        devices: [d],
      });
    }
  }

  const clusters: GlobeDeviceCluster[] = [];
  const clusterByDevice = new Map<string, GlobeDeviceCluster>();
  let index = 0;

  for (const g of groups.values()) {
    const placeLabel = g.city ? `${g.city}, ${g.country}` : g.country;
    const cluster: GlobeDeviceCluster = {
      id: safeAnchorId(`${g.countryCode}-${g.city ?? g.country}`, index++),
      countryCode: g.countryCode,
      country: g.country,
      city: g.city,
      placeLabel,
      location: g.location,
      approximate: g.approximate,
      devices: g.devices,
      status: clusterStatus(g.devices),
    };
    clusters.push(cluster);
    for (const d of g.devices) {
      clusterByDevice.set(d.name, cluster);
    }
  }

  const markers: GlobeMarkerInput[] = clusters.map((c) => ({
    id: c.id,
    location: c.location,
    label: c.city ? `${c.city} · ${c.countryCode.toUpperCase()}` : c.country,
    size: c.devices.length > 1 ? 0.042 : 0.032,
    color: statusMarkerColor(c.status),
  }));

  const arcs: GlobeArcInput[] = [];
  const seenArcs = new Set<string>();
  for (const d of devices) {
    if (!d.jumpVia) continue;
    const from = clusterByDevice.get(d.jumpVia);
    const to = clusterByDevice.get(d.name);
    if (!from || !to || from.id === to.id) continue;
    const pairKey = `${from.id}->${to.id}`;
    if (seenArcs.has(pairKey)) continue;
    seenArcs.add(pairKey);
    arcs.push({
      id: `hop-${arcs.length}`,
      from: from.location,
      to: to.location,
    });
  }

  const countries = new Set(clusters.map((c) => c.countryCode));
  const cities = new Set(
    clusters.filter((c) => c.city).map((c) => `${c.countryCode}:${c.city!.toLowerCase()}`),
  );

  return {
    clusters,
    markers,
    arcs,
    unlocated,
    countryCount: countries.size,
    cityCount: cities.size,
  };
}
