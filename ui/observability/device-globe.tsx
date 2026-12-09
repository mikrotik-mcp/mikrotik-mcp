import { useMemo } from "react";
import type { ReactNode } from "react";
import { Globe2, MapPin } from "lucide-react";
import { DefaultShowcaseGlobe } from "./components/ui/globe";
import { CountryFlag } from "./country-flag";
import { buildFleetGlobeData } from "./device-globe-data";
import type { GlobeDeviceCluster } from "./device-globe-data";
import { deviceState } from "./device-card";
import { StatusDot } from "./monitoring-ui";
import type { Tone } from "./monitoring-ui";
import type { DeviceInfo } from "./types";

const STATUS_TONE: Record<GlobeDeviceCluster["status"], Tone> = {
  online: "good",
  offline: "bad",
  pending: "warn",
  disabled: "default",
};

export interface DevicesGlobeProps {
  devices: DeviceInfo[];
  selectedName: string | null;
  onSelectDevice: (name: string) => void;
}

export function DevicesGlobe({
  devices,
  selectedName,
  onSelectDevice,
}: DevicesGlobeProps): ReactNode {
  const data = useMemo(() => buildFleetGlobeData(devices), [devices]);

  const clusterById = useMemo(() => new Map(data.clusters.map((c) => [c.id, c])), [data.clusters]);

  const focusLocation = useMemo<[number, number] | null>(() => {
    if (selectedName) {
      const match = data.clusters.find((c) => c.devices.some((d) => d.name === selectedName));
      if (match) return match.location;
    }
    return data.clusters[0]?.location ?? null;
  }, [data.clusters, selectedName]);

  if (!data.clusters.length) {
    return (
      <div className="dv-globe-empty">
        <Globe2 className="size-5 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0">
          <div className="font-medium text-foreground text-sm">
            No public router locations resolved yet
          </div>
          <p className="mt-0.5 text-muted-foreground text-xs">
            Devices using private LAN IPs or MAC-Telnet cannot be placed on the world map. Public IP
            routers appear here automatically once GeoIP resolves.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="dv-globe-layout">
      <div className="dv-globe-stage">
        <DefaultShowcaseGlobe
          className="dv-globe-canvas"
          globeSize={380}
          hideCenterTitle
          hideOrbitText
          markers={data.markers}
          arcs={data.arcs}
          focusLocation={focusLocation}
          renderMarkerLabel={(marker) => {
            const cluster = clusterById.get(marker.id);
            if (!cluster) return null;
            const isSelected = cluster.devices.some((d) => d.name === selectedName);
            const primaryDevice = cluster.devices[0];
            return (
              <button
                type="button"
                className="dv-globe-pin"
                data-selected={isSelected || undefined}
                data-status={cluster.status}
                onClick={() => {
                  if (primaryDevice) onSelectDevice(primaryDevice.name);
                }}
              >
                <StatusDot tone={STATUS_TONE[cluster.status]} />
                <span className="dv-globe-pin-place">{cluster.city ?? cluster.country}</span>
                <span className="dv-globe-pin-cc">{cluster.countryCode.toUpperCase()}</span>
                {cluster.devices.length > 1 && (
                  <span className="dv-globe-pin-count">×{cluster.devices.length}</span>
                )}
              </button>
            );
          }}
        />
        <div className="dv-globe-caption">
          <span>
            {data.clusters.reduce((n, c) => n + c.devices.length, 0)} mapped · {data.countryCount}{" "}
            {data.countryCount === 1 ? "country" : "countries"}
            {data.cityCount > 0
              ? ` · ${data.cityCount} ${data.cityCount === 1 ? "city" : "cities"}`
              : ""}
          </span>
          <span className="dv-globe-drag-hint">Drag to rotate · click a location to focus</span>
        </div>
      </div>

      <div className="dv-globe-list" aria-label="Router locations">
        {data.clusters.map((cluster) => {
          const clusterSelected = cluster.devices.some((d) => d.name === selectedName);
          return (
            <div
              key={cluster.id}
              className="dv-globe-group"
              data-selected={clusterSelected || undefined}
            >
              <div className="dv-globe-group-head">
                <CountryFlag code={cluster.countryCode} />
                <div className="min-w-0 flex-1">
                  <div className="dv-globe-place truncate">{cluster.city ?? cluster.country}</div>
                  <div className="dv-globe-country truncate">
                    {cluster.city ? cluster.country : "Country centroid"}
                    {cluster.approximate ? " · approx." : ""}
                  </div>
                </div>
                <span className="dv-globe-coords">
                  {cluster.location[0].toFixed(1)}°, {cluster.location[1].toFixed(1)}°
                </span>
              </div>

              <div className="dv-globe-routers">
                {cluster.devices.map((d) => {
                  const st = deviceState(d);
                  const active = d.name === selectedName;
                  return (
                    <button
                      key={d.name}
                      type="button"
                      className="dv-globe-router"
                      data-active={active || undefined}
                      onClick={() => onSelectDevice(d.name)}
                    >
                      <StatusDot tone={STATUS_TONE[st]} />
                      <span className="truncate font-mono text-xs">{d.name}</span>
                      {d.geo?.asnOrganization && (
                        <span className="dv-globe-asn truncate">{d.geo.asnOrganization}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}

        {data.unlocated.length > 0 && (
          <div className="dv-globe-unlocated">
            <MapPin className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="text-muted-foreground text-xs">
              {data.unlocated.length} {data.unlocated.length === 1 ? "router" : "routers"} without
              public GeoIP: {data.unlocated.map((d) => d.name).join(", ")}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
