import { describe, expect, test } from "vite-plus/test";
import {
  buildFleetGlobeData,
  resolveDeviceLocation,
} from "../../ui/observability/pages/devices/device-globe-data";
import type { DeviceInfo } from "../../ui/observability/types";

function makeDevice(overrides: Partial<DeviceInfo> & { name: string }): DeviceInfo {
  const { name, ...rest } = overrides;
  return {
    name,
    host: "198.51.100.1",
    port: 22,
    username: "admin",
    authMode: "key",
    isDefault: false,
    status: { reachable: true, checkedAt: 1_700_000_000_000, latencyMs: 12 },
    activity: { calls: 0, errors: 0, lastSeen: 0, avgMs: 0 },
    pool: null,
    ...rest,
  };
}

describe("resolveDeviceLocation", () => {
  test("returns null when geo is missing or unknown without coordinates", () => {
    expect(resolveDeviceLocation({ geo: null })).toBeNull();
    expect(resolveDeviceLocation({})).toBeNull();
    expect(
      resolveDeviceLocation({
        geo: { countryCode: "zz", country: "Unknown" },
      }),
    ).toBeNull();
  });

  test("rejects out-of-range or non-finite coordinates and falls back to country centroid", () => {
    expect(
      resolveDeviceLocation({
        geo: {
          countryCode: "nl",
          country: "Netherlands",
          city: "Amsterdam",
          latitude: 95,
          longitude: 4.9,
        },
      }),
    ).toEqual({ location: [52.3676, 4.9041], approximate: true });

    expect(
      resolveDeviceLocation({
        geo: {
          countryCode: "ir",
          country: "Iran",
          latitude: Number.NaN,
          longitude: 51.4,
        },
      }),
    ).toEqual({ location: [35.6892, 51.389], approximate: true });
  });

  test("prefers exact MMDB city coordinates when valid", () => {
    expect(
      resolveDeviceLocation({
        geo: {
          countryCode: "ir",
          country: "Iran",
          city: "Tehran",
          latitude: 35.7219,
          longitude: 51.3347,
        },
      }),
    ).toEqual({ location: [35.7219, 51.3347], approximate: false });
  });
});

describe("buildFleetGlobeData", () => {
  test("handles an empty fleet and unlocated devices cleanly", () => {
    const empty = buildFleetGlobeData([]);
    expect(empty.clusters).toEqual([]);
    expect(empty.markers).toEqual([]);
    expect(empty.arcs).toEqual([]);
    expect(empty.unlocated).toEqual([]);
    expect(empty.countryCount).toBe(0);
    expect(empty.cityCount).toBe(0);

    const lanOnly = buildFleetGlobeData([
      makeDevice({ name: "lan-rb", host: "192.168.88.1", geo: null }),
    ]);
    expect(lanOnly.clusters).toEqual([]);
    expect(lanOnly.unlocated.map((d) => d.name)).toEqual(["lan-rb"]);
  });

  test("groups devices sharing the same country and city into one cluster and elevates worst status", () => {
    const data = buildFleetGlobeData([
      makeDevice({
        name: "home-ax3",
        status: { reachable: true, checkedAt: 1, latencyMs: 8 },
        geo: {
          countryCode: "ir",
          country: "Iran",
          city: "Tehran",
          latitude: 35.6892,
          longitude: 51.389,
        },
      }),
      makeDevice({
        name: "MOM Afranet",
        status: { reachable: false, checkedAt: 1, latencyMs: null },
        geo: {
          countryCode: "ir",
          country: "Iran",
          city: "Tehran",
          latitude: 35.7,
          longitude: 51.4,
        },
      }),
      makeDevice({
        name: "netherlands-v2",
        status: { reachable: true, checkedAt: 1, latencyMs: 54 },
        geo: {
          countryCode: "nl",
          country: "Netherlands",
          city: "Amsterdam",
          latitude: 52.3676,
          longitude: 4.9041,
        },
      }),
      makeDevice({
        name: "Netherlands v3",
        jumpVia: "home-ax3",
        status: { reachable: true, checkedAt: 1, latencyMs: 61 },
        geo: {
          countryCode: "nl",
          country: "Netherlands",
          city: "Amsterdam",
          latitude: 52.37,
          longitude: 4.9,
        },
      }),
    ]);

    expect(data.clusters).toHaveLength(2);
    expect(data.countryCount).toBe(2);
    expect(data.cityCount).toBe(2);

    const tehran = data.clusters.find((c) => c.countryCode === "ir")!;
    expect(tehran.placeLabel).toBe("Tehran, Iran");
    expect(tehran.devices.map((d) => d.name)).toEqual(["home-ax3", "MOM Afranet"]);
    expect(tehran.status).toBe("offline");

    const ams = data.clusters.find((c) => c.countryCode === "nl")!;
    expect(ams.placeLabel).toBe("Amsterdam, Netherlands");
    expect(ams.devices.map((d) => d.name)).toEqual(["netherlands-v2", "Netherlands v3"]);
    expect(ams.status).toBe("online");
    expect(data.markers.find((m) => m.id === tehran.id)?.colorToken).toBe("--destructive");
    expect(data.markers.find((m) => m.id === ams.id)?.colorToken).toBe("--success");

    // Jump hop arc connects Tehran bastion to Amsterdam target
    expect(data.arcs).toHaveLength(1);
    expect(data.arcs[0]!.from).toEqual(tehran.location);
    expect(data.arcs[0]!.to).toEqual(ams.location);
  });

  test("does not create self-arcs when jumpVia and target share the same city cluster", () => {
    const data = buildFleetGlobeData([
      makeDevice({
        name: "bastion",
        geo: {
          countryCode: "de",
          country: "Germany",
          city: "Frankfurt",
          latitude: 50.11,
          longitude: 8.68,
        },
      }),
      makeDevice({
        name: "edge",
        jumpVia: "bastion",
        geo: {
          countryCode: "de",
          country: "Germany",
          city: "Frankfurt",
          latitude: 50.12,
          longitude: 8.69,
        },
      }),
    ]);

    expect(data.clusters).toHaveLength(1);
    expect(data.arcs).toHaveLength(0);
  });
});
