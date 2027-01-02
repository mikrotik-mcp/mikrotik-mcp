import { displayDateTime } from "../../lib/display-date";
import { useState, useEffect } from "react";
import type { DeviceInfo, Stats } from "../../types";
import type { FlightRecord } from "../../../../src/flight-recorder/model";
import { api } from "../../services/api";
import { compareBuckets } from "./palette-query";
import type { LocalQuery } from "./palette-query";
import "./palette-preview.css";

export interface PreviewData {
  devices?: DeviceInfo[];
  stats?: Stats | null;
}
const examples = ["CPU > 70%", "Interfaces down", "Compare calls"];
const time = (at: number) => new Date(at).toLocaleTimeString();

function Bars({ values, max }: { values: (number | null)[]; max?: number }) {
  const peak = Math.max(1, max ?? 0, ...values.map((v) => v ?? 0));
  return (
    <span aria-hidden="true" className="pal-bars">
      {values.map((v, i) => (
        <i key={i} style={{ height: v === null ? "0%" : `${Math.max(4, (100 * v) / peak)}%` }} />
      ))}
    </span>
  );
}

function RecordedPorts({ name, up }: { name: string; up: boolean }) {
  const [data, setData] = useState<Pick<FlightRecord, "samples"> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    void api<{ recorder: FlightRecord }>(
      `/api/flight-recorder?device=${encodeURIComponent(name)}`,
      request.signal,
    )
      .then(({ recorder }) => {
        if (request.signal.aborted) return;
        if (recorder.device === name)
          setData({
            samples: recorder.samples
              .slice(-30)
              .map(({ interfaces, at, finishedAt, reachable, gaps }) => ({
                interfaces,
                at,
                finishedAt,
                reachable,
                gaps,
              })),
          });
        else setFailed(true);
      })
      .catch(() => {
        if (!request.signal.aborted) setFailed(true);
      });
    return () => request.abort();
  }, [name]);
  if (failed) return <p>Recording unavailable. Check Flight Recorder access.</p>;
  if (!data) return <p>Reading saved samples…</p>;
  const sample = data.samples.at(-1);
  if (!sample?.interfaces.length) return <p>No recorded interface states for this router.</p>;
  const rows = sample.interfaces.filter((row) => row.running === up);
  return (
    <>
      <b>
        {rows.length} of {sample.interfaces.length} recorded interfaces{" "}
        {up ? "running" : "not running"}
      </b>
      <span>
        {name} · {displayDateTime(new Date(sample.finishedAt))} · Flight Recorder
      </span>
      {sample.gaps.length > 0 && <span>Incomplete sample. Some readings may be missing.</span>}
      <span>{rows.map((row) => row.name).join(" · ")}</span>
      <Bars
        values={data.samples
          .slice(-30)
          .map((s) =>
            s.interfaces.length ? s.interfaces.filter((row) => row.running === up).length : null,
          )}
      />
    </>
  );
}

export function PalettePreview({
  local,
  change,
  devices,
  stats,
}: PreviewData & { local: LocalQuery | null; change: (s: string) => void }) {
  const [name, choose] = useState("");
  const routers = devices?.filter((d) => !d.disabled);
  const filters =
    local?.kind === "limit"
      ? routers?.filter(
          (d) => d.status.reachable === true && (d.status[local.metric] ?? -1) > local.min,
        )
      : null;
  const comparison =
    local?.kind === "compare" && stats ? compareBuckets(stats.series, local.errors) : null;
  const suggestions =
    local?.kind === "compare"
      ? [local.errors ? "Compare calls" : "Compare errors"]
      : local?.kind === "ports"
        ? [local.up ? "Interfaces down" : "Interfaces up"]
        : local
          ? [local.metric === "cpuLoad" ? `RAM > ${local.min}%` : `CPU > ${local.min}%`]
          : examples;
  return (
    <section className="pal-preview" aria-label="Local filters">
      <div className="pal-samples">
        <small>{local ? "Related filter" : "Try a filter"}</small>
        {suggestions.map((s) => (
          <button type="button" key={s} onClick={() => change(s)}>
            {s}
          </button>
        ))}
      </div>
      {local?.kind === "limit" && (
        <div role="status" className="pal-results">
          <b>
            {!routers
              ? "Waiting for router readings…"
              : `${filters?.length} routers above ${local.min}% ${
                  local.metric === "cpuLoad" ? "CPU" : "memory"
                }`}
          </b>
          {routers && (
            <span>
              Latest health checks ·{" "}
              {
                routers.filter((d) => d.status.reachable !== true || d.status[local.metric] == null)
                  .length
              }{" "}
              unavailable
            </span>
          )}
          {filters?.map((d) => (
            <div key={d.name}>
              <strong>{d.name}</strong>
              <Bars max={100} values={(d.history ?? []).map((h) => h[local.metric])} />
              <span>
                {d.status[local.metric]}% ·{" "}
                {d.status.checkedAt ? time(d.status.checkedAt) : "Time unknown"}
              </span>
            </div>
          ))}
        </div>
      )}
      {local?.kind === "compare" && (
        <div role="status" className="pal-results">
          {comparison && stats ? (
            <>
              <b>
                {local.errors ? "Errors" : "Tool calls"} · two halves of the latest{" "}
                {stats.windowMs / 60000} min
              </b>
              <div>
                <span>From {time(stats.series[0].t)}</span>
                <Bars
                  max={Math.max(...comparison.counts)}
                  values={comparison.counts.slice(0, comparison.split)}
                />
                <b>{comparison.first}</b>
              </div>
              <div>
                <span>From {time(stats.series[comparison.split].t)}</span>
                <Bars
                  max={Math.max(...comparison.counts)}
                  values={comparison.counts.slice(comparison.split)}
                />
                <b>{comparison.last}</b>
              </div>
            </>
          ) : (
            <span>Waiting for two comparable intervals…</span>
          )}
        </div>
      )}
      {local?.kind === "ports" && (
        <>
          <div className="pal-samples">
            <small>Read saved states for</small>
            {routers?.map((d) => (
              <button
                key={d.name}
                type="button"
                aria-pressed={name === d.name}
                onClick={() => choose(d.name)}
              >
                {d.name}
              </button>
            ))}
            {!routers?.length && "No enabled routers available."}
          </div>
          {routers?.some((d) => d.name === name) && (
            <div className="pal-results" role="status">
              <RecordedPorts key={name} name={name} up={local.up} />
            </div>
          )}
        </>
      )}
    </section>
  );
}
