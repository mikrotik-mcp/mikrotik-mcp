import { useState, useMemo, useEffect, useContext } from "react";
import { DashboardContext } from "../../hooks/use-dashboard";
import { History, MapPin } from "lucide-react";

import { PanelScrollArea } from "../../app/dashboard-scroll";
import { MonitorPanel, MonitorButton } from "../../components/monitoring-ui";
import { DefaultShowcaseGlobe } from "../../components/ui/globe";
import type { AttackIncident, AttackSource, AttackResponse } from "../../types";
import "./incident-trace.css";

type Location = [number, number];
export function incidentLocation(record: unknown): Location | null {
  if (!record || typeof record !== "object") return null;
  const { latitude, longitude } = record as { latitude?: number; longitude?: number };
  return typeof latitude === "number" &&
    typeof longitude === "number" &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180
    ? [latitude, longitude]
    : null;
}

function displayTime(ts: number) {
  return new Date(ts).toLocaleString("en-GB", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
}

function useLightMap() {
  const [light, set] = useState(true);
  useEffect(() => {
    if (!window.matchMedia) return;
    const media = window.matchMedia("(max-width: 760px), (prefers-reduced-motion: reduce)");
    const refresh = () =>
      set(
        media.matches ||
          document.documentElement.dataset.motion === "minimal" ||
          !window.WebGLRenderingContext,
      );
    refresh();
    media.addEventListener("change", refresh);
    const observer = new MutationObserver(refresh);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-motion"],
    });
    return () => {
      media.removeEventListener("change", refresh);
      observer.disconnect();
    };
  }, []);
  return light;
}

function TraceMap({
  point,
  source,
  target,
}: {
  point: Location;
  source: string;
  target: Location | null;
}) {
  const minimal = useLightMap();
  const [flat, showFlat] = useState(false);
  const markers = useMemo(
    () => [
      {
        id: "selected-source",
        location: point,
        label: "Estimated origin",
        size: 0.06,
        colorToken: "--destructive" as const,
      },
    ],
    [point],
  );
  return (
    <div className="trace-map">
      {minimal || flat ? (
        <div className="trace-grid" aria-hidden="true">
          <MapPin
            style={{ left: `${(point[1] + 180) / 3.6}%`, top: `${(90 - point[0]) / 1.8}%` }}
          />
        </div>
      ) : (
        <DefaultShowcaseGlobe
          className="trace-globe"
          globeSize={248}
          markers={markers}
          arcs={target ? [{ id: "log-association", from: point, to: target }] : []}
          focusLocation={point}
          hideOrbitText
          hideCenterTitle
        />
      )}
      <span>
        {source} · estimated {point[0].toFixed(2)}°, {point[1].toFixed(2)}°
        {target && !minimal && !flat && " · Link shows log association only."}
      </span>
      {!minimal && (
        <MonitorButton size="sm" variant="ghost" onClick={() => showFlat(!flat)}>
          {flat ? "Show globe" : "Use static map"}
        </MonitorButton>
      )}
    </div>
  );
}

export function IncidentTrace({
  incidents,
  sources,
  responses,
  selected,
  pick,
  open,
  routers,
  now,
}: {
  incidents: AttackIncident[];
  sources: AttackSource[];
  responses: AttackResponse[];
  selected?: string;
  pick: (id: string) => void;
  open: (id: string) => void;
  routers: string[];
  now: number;
}) {
  const newest = useMemo(() => [...incidents].sort((a, b) => b.lastTs - a.lastTs), [incidents]);
  const incident = newest.find((i) => i.id === selected) ?? newest[0];
  const [eventIndex, choose] = useState<{ incident: AttackIncident; index: number }>();
  const evidence = useMemo(
    () => [...incident.evidence].sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0)),
    [incident],
  );
  const index = eventIndex?.incident === incident ? eventIndex.index : 0;
  const row = evidence[index];
  const geo = sources.find((s) => s.source === incident.source)?.geo;
  const point = useMemo(() => incidentLocation(geo), [geo]);
  const known = row ? row.device : incident.devices.length === 1 ? incident.devices[0] : undefined;
  const time = row ? row.ts : incident.lastTs;
  const canReplay =
    known &&
    incident.devices.includes(known) &&
    routers.includes(known) &&
    time !== null &&
    Number.isFinite(time) &&
    time > 0;
  const related = responses.filter(
    (r) =>
      r.incidentId === incident.id &&
      r.source === incident.source &&
      (!known || r.devices.includes(known)),
  );
  const count = evidence.filter((e) =>
    /\b(?:login failure|failed login|authentication failed)\b/i.test(e.message),
  ).length;

  const dashboard = useContext(DashboardContext);
  const confirmedPath =
    !!row &&
    !incident.spoofableOnly &&
    incident.source &&
    row.message.match(/\bfrom\s+([^\s,;]+)/i)?.[1] === incident.source &&
    !!known;
  return (
    <MonitorPanel
      title="Incident timeline"
      description="Saved router logs · last 7 days. Timing alone does not establish cause."
    >
      <div className="trace-layout">
        <PanelScrollArea className="trace-index" orientation="vertical">
          <div role="group" aria-label="Select an incident">
            {newest.map((i) => (
              <button
                type="button"
                className="trace-row"
                key={i.id}
                aria-pressed={i === incident}
                onClick={() => {
                  pick(i.id);
                  choose(undefined);
                }}
              >
                <span>
                  {displayTime(i.lastTs)} · {i.severity}
                </span>
                <b>{i.source || "Configuration change"}</b>
                <span>{i.devices.join(", ")}</span>
              </button>
            ))}
          </div>
        </PanelScrollArea>
        <div className="trace-view">
          <div aria-live="polite" className="trace-detail">
            <strong>{incident.narrative}</strong>
            <span>
              {count} failed sign-in lines in {evidence.length} saved log entries
            </span>
            <span>Detectors · {incident.detectors.join(", ") || "Unknown"}</span>
            {confirmedPath ? (
              <b className="trace-path">
                {incident.source} → {known} · observed in log
              </b>
            ) : (
              <b>Router · {known || incident.devices.join(", ") || "Unknown"}</b>
            )}
            <span>
              {geo
                ? `Estimated location · ${[geo.city, geo.country].filter(Boolean).join(", ")}`
                : "No source location recorded"}
            </span>
            {related.length === 0 ? (
              <span>No linked response in this history.</span>
            ) : (
              related.map((r) => (
                <span key={r.id}>
                  {r.action} · {r.list || "No list recorded"} ·{" "}
                  {r.revokedAt
                    ? "revoked"
                    : !r.ok
                      ? "failed"
                      : r.expiresAt && r.expiresAt <= now
                        ? "expired"
                        : "applied"}{" "}
                  · {displayTime(r.ts)}
                </span>
              ))
            )}
          </div>
          {evidence.length > 0 && (
            <PanelScrollArea className="trace-events" orientation="horizontal">
              <div role="group" aria-label="Select a recorded event">
                {evidence.map((e, j) => (
                  <button
                    type="button"
                    className="trace-row"
                    key={j}
                    aria-pressed={j === index}
                    onClick={() => choose({ incident, index: j })}
                  >
                    <b>{e.ts ? displayTime(e.ts) : "Time unknown"}</b>
                    <span>
                      {e.device} · {e.detector}
                    </span>
                  </button>
                ))}
              </div>
            </PanelScrollArea>
          )}
          <div className="trace-actions">
            {canReplay ? (
              <MonitorButton
                icon={<History aria-hidden="true" />}
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent("dashboard-replay", { detail: { device: known, at: time } }),
                  )
                }
              >
                Replay {displayTime(time)}
              </MonitorButton>
            ) : (
              <span>Replay needs a known router and timestamp.</span>
            )}
            <MonitorButton variant="ghost" onClick={() => open(incident.id)}>
              Inspect evidence
            </MonitorButton>
          </div>
        </div>
        {point && (
          <TraceMap
            point={point}
            source={incident.source}
            target={
              confirmedPath
                ? incidentLocation(dashboard?.devices?.devices.find((d) => d.name === known)?.geo)
                : null
            }
          />
        )}
      </div>
    </MonitorPanel>
  );
}
