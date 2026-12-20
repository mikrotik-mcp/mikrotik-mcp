import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  Activity,
  Building2,
  Globe2,
  MapPin,
  Network,
  PowerOff,
  Radio,
  Route,
  Terminal,
  WifiOff,
} from "lucide-react";
import { DefaultShowcaseGlobe } from "../../components/ui/globe";
import { CountryFlag } from "../../components/country-flag";
import { buildFleetGlobeData } from "./device-globe-data";
import type { GlobeDeviceCluster } from "./device-globe-data";
import { addressOf, deviceState, jumpOf, transportLine } from "./device-card";
import { lossPct, lossTone } from "./device-loss";
import { formatMs } from "../../components/monitoring-ui";
import type { DeviceInfo } from "../../types";

/** How long a live tool-call pulse stays lit on a router pin/card. */
const PULSE_LIT_MS = 1600;

const STATE_LABEL: Record<GlobeDeviceCluster["status"], string> = {
  online: "Online",
  offline: "Offline",
  pending: "Checking",
  disabled: "Disabled",
};

/** 0–4 signal bars derived from probe latency and reachability. */
function signalLevel(
  state: GlobeDeviceCluster["status"],
  latencyMs: number | null | undefined,
): { bars: number; quality: "good" | "mid" | "slow" | "bad" | "off" } {
  if (state === "offline") return { bars: 0, quality: "bad" };
  if (state === "disabled" || state === "pending") return { bars: 0, quality: "off" };
  if (latencyMs == null) return { bars: 4, quality: "good" };
  if (latencyMs <= 80) return { bars: 4, quality: "good" };
  if (latencyMs <= 180) return { bars: 3, quality: "good" };
  if (latencyMs <= 350) return { bars: 2, quality: "mid" };
  return { bars: 1, quality: "slow" };
}

function SignalBars({
  state,
  latencyMs,
}: {
  state: GlobeDeviceCluster["status"];
  latencyMs: number | null | undefined;
}): ReactNode {
  const { bars, quality } = signalLevel(state, latencyMs);
  return (
    <span
      className="dv-globe-sig"
      data-quality={quality}
      aria-hidden="true"
      title={
        latencyMs != null && state === "online"
          ? `Latency ${formatMs(latencyMs)}`
          : STATE_LABEL[state]
      }
    >
      {[1, 2, 3, 4].map((level) => (
        <span key={level} className="dv-globe-sig-bar" data-lit={level <= bars || undefined} />
      ))}
    </span>
  );
}

function RouterTelemetryCard({
  d,
  active,
  live,
  onSelect,
}: {
  d: DeviceInfo;
  active: boolean;
  live: boolean;
  onSelect: () => void;
}): ReactNode {
  const st = deviceState(d);
  const hasJump = !!jumpOf(d);
  const hasLoss = st === "online" && !!d.loss && lossTone(d.loss.pct) !== "good";
  const latency =
    st === "online" && d.status.latencyMs != null ? formatMs(d.status.latencyMs) : null;

  return (
    <button
      type="button"
      className="dv-globe-router"
      data-active={active || undefined}
      data-status={st}
      data-live={live || undefined}
      onClick={onSelect}
    >
      <span className="dv-globe-router-rail" aria-hidden="true" />

      <div className="dv-globe-router-body">
        <div className="dv-globe-router-top">
          <span className="dv-globe-beacon" data-status={st} aria-hidden="true">
            {st === "online" && <span className="dv-globe-beacon-ring" />}
            {st === "offline" && <span className="dv-globe-beacon-alert" />}
            <span className="dv-globe-beacon-core" />
          </span>

          <span className="dv-globe-router-name truncate">{d.name}</span>

          {d.isDefault && <span className="dv-globe-default-tag">default</span>}

          {live && (
            <span className="dv-globe-live-chip">
              <Radio className="size-2.5" aria-hidden="true" />
              LIVE
            </span>
          )}

          <div className="dv-globe-router-right">
            <SignalBars state={st} latencyMs={d.status.latencyMs} />
            {latency ? (
              <span className="dv-globe-latency">{latency}</span>
            ) : (
              <span className="dv-globe-state-tag" data-status={st}>
                {STATE_LABEL[st]}
              </span>
            )}
          </div>
        </div>

        <div className="dv-globe-chips">
          <span className="dv-globe-chip" data-kind="transport">
            {hasJump ? (
              <Route className="size-3 shrink-0" aria-hidden="true" />
            ) : (
              <Terminal className="size-3 shrink-0" aria-hidden="true" />
            )}
            <span className="truncate">{transportLine(d)}</span>
          </span>

          <span className="dv-globe-chip dv-globe-chip-mono" data-kind="address">
            <Network className="size-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{addressOf(d)}</span>
          </span>

          {d.geo?.asnOrganization && (
            <span className="dv-globe-chip" data-kind="isp">
              <Building2 className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{d.geo.asnOrganization}</span>
            </span>
          )}

          {hasLoss && d.loss && (
            <span className="dv-globe-chip" data-kind="loss">
              <Activity className="size-3 shrink-0" aria-hidden="true" />
              <span>{lossPct(d.loss.pct)} loss</span>
            </span>
          )}

          {st === "online" && latency && (
            <span className="dv-globe-state-tag" data-status="online">
              {STATE_LABEL.online}
            </span>
          )}
        </div>

        {st === "offline" && d.status.error && (
          <div className="dv-globe-router-err truncate">
            <WifiOff className="size-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{d.status.error}</span>
          </div>
        )}
      </div>
    </button>
  );
}

export interface DevicesGlobeProps {
  devices: DeviceInfo[];
  pulses?: Record<string, number>;
  selectedName: string | null;
  onSelectDevice: (name: string) => void;
}

export function DevicesGlobe({
  devices,
  pulses = {},
  selectedName,
  onSelectDevice,
}: DevicesGlobeProps): ReactNode {
  const data = useMemo(() => buildFleetGlobeData(devices), [devices]);

  // Track recent live MCP tool-call pulses without re-mounting the globe.
  const [now, setNow] = useState(() => Date.now());
  const pulseKey = Object.entries(pulses)
    .map(([k, v]) => `${k}:${v}`)
    .join("|");
  useEffect(() => {
    const activeUntil = Object.values(pulses).reduce(
      (max, ts) => Math.max(max, ts + PULSE_LIT_MS),
      0,
    );
    if (activeUntil <= Date.now()) return;
    setNow(Date.now());
    const id = window.setTimeout(
      () => setNow(Date.now()),
      Math.max(50, activeUntil - Date.now() + 20),
    );
    return () => window.clearTimeout(id);
  }, [pulseKey]);

  const activeRouters = useMemo(() => {
    const set = new Set<string>();
    for (const [name, ts] of Object.entries(pulses)) {
      if (now - ts < PULSE_LIT_MS) set.add(name);
    }
    return set;
  }, [pulses, now]);

  const clusterById = useMemo(() => new Map(data.clusters.map((c) => [c.id, c])), [data.clusters]);

  // Focus ONLY when the user explicitly clicks a location/router on the globe or list,
  // so background 30s health refreshes never reset or interrupt the infinite spin.
  const [focusLocation, setFocusLocation] = useState<[number, number] | null>(null);

  const fleetCounts = useMemo(() => {
    let online = 0;
    let offline = 0;
    let disabled = 0;
    let pending = 0;
    let losing = 0;
    for (const d of devices) {
      const st = deviceState(d);
      if (st === "online") {
        online++;
        if (d.loss && lossTone(d.loss.pct) !== "good") losing++;
      } else if (st === "offline") offline++;
      else if (st === "disabled") disabled++;
      else pending++;
    }
    return { online, offline, disabled, pending, losing };
  }, [devices]);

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
        <div className="dv-globe-hud" aria-label="Fleet live status">
          <span className="dv-globe-hud-pill" data-state="online">
            <span className="dv-globe-radar-dot" aria-hidden="true" />
            {fleetCounts.online} online
          </span>
          {fleetCounts.offline > 0 && (
            <span className="dv-globe-hud-pill" data-state="offline">
              <WifiOff className="size-3" aria-hidden="true" />
              {fleetCounts.offline} offline
            </span>
          )}
          {fleetCounts.disabled > 0 && (
            <span className="dv-globe-hud-pill" data-state="disabled">
              <PowerOff className="size-3" aria-hidden="true" />
              {fleetCounts.disabled} disabled
            </span>
          )}
          {fleetCounts.losing > 0 && (
            <span className="dv-globe-hud-pill" data-state="warn">
              {fleetCounts.losing} packet loss
            </span>
          )}
          {activeRouters.size > 0 && (
            <span className="dv-globe-hud-pill" data-state="live">
              <Radio className="size-3" aria-hidden="true" />
              Live call
            </span>
          )}
        </div>

        <DefaultShowcaseGlobe
          className="dv-globe-canvas"
          globeSize={400}
          hideCenterTitle
          hideOrbitText
          markers={data.markers}
          arcs={data.arcs}
          focusLocation={focusLocation}
          renderMarkerLabel={(marker) => {
            const cluster = clusterById.get(marker.id);
            if (!cluster) return null;
            const isSelected = cluster.devices.some((d) => d.name === selectedName);
            const hasLiveCall = cluster.devices.some((d) => activeRouters.has(d.name));
            const onlineInCluster = cluster.devices.filter(
              (d) => deviceState(d) === "online",
            ).length;
            const disabledInCluster = cluster.devices.filter(
              (d) => deviceState(d) === "disabled",
            ).length;
            const primaryDevice = cluster.devices[0];
            return (
              <button
                type="button"
                className="dv-globe-pin"
                data-selected={isSelected || undefined}
                data-status={cluster.status}
                data-live={hasLiveCall || undefined}
                onClick={() => {
                  setFocusLocation(cluster.location);
                  if (primaryDevice) onSelectDevice(primaryDevice.name);
                }}
              >
                <span className="dv-globe-beacon" data-status={cluster.status} aria-hidden="true">
                  {cluster.status === "online" && <span className="dv-globe-beacon-ring" />}
                  {cluster.status === "offline" && <span className="dv-globe-beacon-alert" />}
                  <span className="dv-globe-beacon-core" />
                </span>
                <span className="dv-globe-pin-place">{cluster.city ?? cluster.country}</span>
                <span className="dv-globe-pin-cc">{cluster.countryCode.toUpperCase()}</span>
                <span
                  className="dv-globe-pin-health"
                  data-status={cluster.status}
                  title={`${onlineInCluster}/${cluster.devices.length} online${disabledInCluster ? ` · ${disabledInCluster} disabled` : ""}`}
                >
                  {cluster.devices.length > 1
                    ? `${onlineInCluster}/${cluster.devices.length}`
                    : STATE_LABEL[cluster.status]}
                </span>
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
          <span className="dv-globe-drag-hint">Drag to rotate · click a router to focus</span>
        </div>
      </div>

      <div className="dv-globe-list" aria-label="Router locations">
        {data.clusters.map((cluster) => {
          const clusterSelected = cluster.devices.some((d) => d.name === selectedName);
          const onlineCount = cluster.devices.filter((d) => deviceState(d) === "online").length;
          return (
            <div
              key={cluster.id}
              className="dv-globe-group"
              data-selected={clusterSelected || undefined}
              data-status={cluster.status}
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
                <span className="dv-globe-cluster-ratio" data-status={cluster.status}>
                  {onlineCount}/{cluster.devices.length} active
                </span>
                <span className="dv-globe-coords">
                  {cluster.location[0].toFixed(1)}°, {cluster.location[1].toFixed(1)}°
                </span>
              </div>

              <div className="dv-globe-routers">
                {cluster.devices.map((d) => (
                  <RouterTelemetryCard
                    key={d.name}
                    d={d}
                    active={d.name === selectedName}
                    live={activeRouters.has(d.name)}
                    onSelect={() => {
                      setFocusLocation(cluster.location);
                      onSelectDevice(d.name);
                    }}
                  />
                ))}
              </div>
            </div>
          );
        })}

        {data.unlocated.length > 0 && (
          <div className="dv-globe-unlocated-box">
            <div className="dv-globe-unlocated-head">
              <MapPin className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span>Local / unlocated ({data.unlocated.length})</span>
            </div>
            <div className="dv-globe-routers">
              {data.unlocated.map((d) => (
                <RouterTelemetryCard
                  key={d.name}
                  d={d}
                  active={d.name === selectedName}
                  live={activeRouters.has(d.name)}
                  onSelect={() => onSelectDevice(d.name)}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
