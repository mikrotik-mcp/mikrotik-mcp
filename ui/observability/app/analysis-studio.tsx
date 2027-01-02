import { displayDateTime } from "../lib/display-date";
import { Select, Segmented, TextArea, Slider, LineHover } from "../kit";
import { useEffect, useMemo, useState } from "react";
import { useLocation } from "@tanstack/react-router";
import {
  Activity,
  StepBack,
  StepForward,
  Pause,
  Play,
  Copy,
  Sparkles,
  Radio,
  History,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTrigger,
  DialogDescription,
  DialogTitle,
} from "../components/ui/dialog";
import { PanelScrollArea } from "./dashboard-scroll";
import { api } from "../services/api";
import { advice, archive, draft, gap, timeline } from "./observations";
import type { BufferMap, Observation } from "./observations";
import type { DevicesPayload, ToolEvent } from "../types";
import type { FlightRecord } from "../../../src/flight-recorder/model";
import "./studio.css";

const time = (at: number) => new Date(at).toLocaleTimeString();
const percent = (n?: number) => (n == null ? "—" : `${Math.round(n)}%`);
function readMotion() {
  try {
    return localStorage.getItem("mt-motion") || "balanced";
  } catch {
    return "balanced";
  }
}
type Props = { fleet: DevicesPayload | null; buffers: BufferMap; events: ToolEvent[] };
export function AnalysisStudio({ fleet, buffers, events }: Props) {
  const selected = useLocation({ select: (l) => l.state.overview?.id });
  const [session, start] = useState<{ device: string; at?: number }>();
  const [motion, choose] = useState(readMotion);
  useEffect(() => {
    document.documentElement.dataset.motion = motion;
    window.dispatchEvent(new Event("dashboard-motion"));
    try {
      localStorage.setItem("mt-motion", motion);
    } catch {}
  }, [motion]);
  useEffect(() => {
    const open = (event: Event) => {
      const { device, at } = (event as CustomEvent).detail ?? {};
      if (typeof device === "string" && Number.isFinite(at)) start({ device, at });
    };
    window.addEventListener("dashboard-replay", open);
    return () => window.removeEventListener("dashboard-replay", open);
  }, []);
  const devices = fleet?.devices.map((d) => d.name) ?? [];
  const current =
    selected && devices.includes(selected) ? selected : fleet?.defaultDevice || devices[0] || "";
  const name = session?.device || current;
  return (
    <Dialog open={!!session} onOpenChange={(show) => start(show ? { device: current } : undefined)}>
      <DialogTrigger asChild>
        <button
          type="button"
          className="ib box lab-trigger"
          title="Time Machine & Copilot"
          aria-label="Time Machine and Copilot"
        >
          <History />
        </button>
      </DialogTrigger>
      <DialogContent className="lab-dialog">
        <div>
          <DialogTitle>Time Machine</DialogTitle>
          <DialogDescription>Router observations · Local copilot</DialogDescription>
        </div>
        <PanelScrollArea orientation="vertical" className="lab-scroll">
          <div className="lab-stack">
            <div className="lab-flex">
              Router
              <Select
                label="Router"
                value={name}
                onChange={(device) => start({ device })}
                options={devices.map((value) => ({ value, label: value }))}
              />
            </div>
            {session && devices.includes(name) ? (
              <Inspector
                key={`${name}:${session.at}`}
                device={name}
                at={session.at}
                samples={buffers.get(name) ?? []}
                events={events}
              />
            ) : (
              <p>No matching router available.</p>
            )}
            <div className="lab-flex">
              Dashboard motion
              <Segmented
                label="Dashboard motion"
                size="sm"
                value={motion}
                onChange={choose}
                options={["Minimal", "Balanced", "Cinematic"].map((label) => ({
                  label,
                  value: label.toLowerCase(),
                }))}
              />
            </div>
            <small>
              Minimal pauses decorative motion. Your system’s reduced motion setting takes priority.
            </small>
          </div>
        </PanelScrollArea>
      </DialogContent>
    </Dialog>
  );
}
function Inspector({
  device,
  at,
  samples,
  events,
}: {
  device: string;
  at?: number;
  samples: Observation[];
  events: ToolEvent[];
}) {
  const [record, set] = useState<Observation[]>([]);
  const [status, notify] = useState("Reading Flight Recorder…");
  const [cursor, seek] = useState(at);
  const [playing, play] = useState(false);
  const [speed, rate] = useState(1);
  const [mark, pin] = useState<Observation>();
  const [frozen, freeze] = useState<Observation[]>();
  useEffect(() => {
    const abort = new AbortController();
    void api<{ recorder: FlightRecord }>(
      `/api/flight-recorder?device=${encodeURIComponent(device)}`,
      abort.signal,
    )
      .then(({ recorder }) => {
        if (abort.signal.aborted) return;
        if (recorder.device !== device) throw new Error("Unexpected recorder device");
        const history = archive(recorder, Date.now());
        set(history);
        notify(history.length ? `${history.length} archived samples` : "No archived samples");
      })
      .catch(() => {
        if (!abort.signal.aborted) notify("Recorder unavailable");
      });
    return () => abort.abort();
  }, [device]);
  const merged = useMemo(() => timeline(samples, record), [samples, record]);
  const list = frozen ?? merged;
  const index = cursor == null ? list.length - 1 : list.findIndex((s) => s.at >= cursor);
  const exact = cursor == null || list[index]?.at === cursor;
  const item = exact ? list[index] : undefined;
  const previous = list[index - 1];
  const first = list[0],
    last = list.at(-1);
  function jump(i: number) {
    play(false);
    if (list[i]) {
      freeze(list);
      seek(list[i]!.at);
    }
  }
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      const next = list[index + 1];
      if (!next) {
        play(false);
        return;
      }
      seek(next.at);
      if (index + 2 >= list.length) play(false);
    }, 1100 / speed);
    return () => clearTimeout(timer);
  }, [playing, index, list, speed]);
  const calls = events.filter(
    (e) => item && e.device === device && e.ts <= item.at && item.at - e.ts < 60000,
  );
  const before = cursor != null && index < 0 ? list.length - 1 : index - 1;
  const after = index < 0 ? list.length : exact ? index + 1 : index;
  return (
    <>
      <div className="lab-flex">
        <span className="lab-stamp">
          {cursor == null ? <Radio /> : <History />}
          {cursor == null ? "Latest" : "Replay"}
        </span>
        <button
          disabled={cursor == null}
          onClick={() => {
            play(false);
            freeze(undefined);
            seek(undefined);
            pin(undefined);
          }}
        >
          Return to live
        </button>
      </div>
      <div className="lab-scope">
        <strong>
          {item
            ? displayDateTime(new Date(item.at))
            : cursor != null
              ? displayDateTime(new Date(cursor))
              : "Waiting for a sample"}
        </strong>
        <small>
          {item
            ? `${item.source} · Received ${time(
                item.received,
              )}${item.received - item.at > 45000 && cursor == null ? " · Last known" : ""}`
            : "No observation at this time"}
        </small>
        <div className="lab-readings">
          {(["cpu", "memory"] as const).map((field) => (
            <div key={field}>
              {field === "cpu" ? "CPU" : "Memory"}
              <b>{percent(item?.[field])}</b>
              {mark && <small>From {percent(mark[field])}</small>}
            </div>
          ))}
          <div>
            Management<b>{item?.reachable == null ? "—" : item.reachable ? "Up" : "Down"}</b>
          </div>
        </div>
        {first && last && (
          <>
            <Trace list={list} index={item ? index : -1} jump={jump} />
            <Slider
              label="Replay sample"
              showLabel={false}
              min={0}
              max={Math.max(1, list.length - 1)}
              format={(v) => (list[v] ? displayDateTime(new Date(list[v]!.at)) : "No observation")}
              value={index < 0 ? list.length - 1 : index}
              disabled={list.length < 2}
              onChange={(n) => jump(Number(n))}
            />
            <div className="lab-flex">
              <small>{time(first.at)}</small>
              <small>
                {list.length} {list.length === 1 ? "sample" : "samples"}
              </small>
              <small>{time(last.at)}</small>
            </div>
            <div className="lab-flex">
              <button
                aria-label="Previous sample"
                disabled={before < 0}
                onClick={() => jump(before)}
              >
                <StepBack />
              </button>
              <button
                aria-label={playing ? "Pause replay" : "Play replay"}
                disabled={list.length < 2}
                onClick={() => {
                  if (!playing) {
                    freeze(list);
                    if (index < 0 || index >= list.length - 1) seek(first.at);
                  }
                  play(!playing);
                }}
              >
                {playing ? <Pause /> : <Play />}
              </button>
              <button
                aria-label="Next sample"
                disabled={after >= list.length}
                onClick={() => jump(after)}
              >
                <StepForward />
              </button>
              <Segmented
                label="Replay speed"
                size="sm"
                value={String(speed)}
                onChange={(v) => rate(Number(v))}
                options={["0.5", "1", "2", "4"].map((value) => ({ value, label: `${value}×` }))}
              />
              <button disabled={!item && !mark} onClick={() => pin(mark ? undefined : item)}>
                {mark ? "Clear" : "Compare"}
              </button>
            </div>
            {mark && (
              <small>
                Baseline · {displayDateTime(new Date(mark.at))} · {mark.source}
              </small>
            )}
          </>
        )}
        {item?.peers?.length ? <Snapshot item={item} device={device} /> : null}
        {item && previous && gap(previous, item) && (
          <p>Gap since {time(previous.at)} · No intervening samples</p>
        )}
        {item && (
          <small>
            {item.links != null
              ? `${item.links} observed links`
              : item.ports
                ? `${item.running} / ${item.ports} interfaces running`
                : "No topology sample"}
            {item.gaps ? ` · ${item.gaps} incomplete fields` : ""}
          </small>
        )}
      </div>
      <small>
        {status} · Tab samples expire after one hour or 360 checks. Refresh clears tab samples.
        Server health history may still be available.
      </small>
      <div className="lab-advice">
        <strong>
          <Sparkles /> Copilot · Local rules
        </strong>
        <p>{advice(item, previous)}</p>
        {item && (
          <>
            <small>
              <Activity />{" "}
              {calls.length
                ? `${calls.filter((e) => e.isError).length} failures in ${
                    calls.length
                  } buffered calls during the preceding minute`
                : "No matching buffered calls in the preceding minute"}
            </small>
            <Draft key={item.at} text={draft(item, previous)} />
          </>
        )}
      </div>
    </>
  );
}
function Snapshot({ item, device }: { item: Observation; device: string }) {
  const peers = item.peers ?? [];
  const height = Math.max(80, peers.length * 23);
  return (
    <figure className="lab-peers">
      <figcaption>
        Topology · {time(item.graphAt!)} · {device}
      </figcaption>
      <svg
        viewBox={`0 0 310 ${height}`}
        aria-label={`Observed peers: ${peers.join(", ")}`}
        role="img"
      >
        <g
          transform={`translate(40 ${height / 2})`}
          stroke="var(--sig)"
          fill="var(--sig-soft)"
          strokeLinejoin="round"
        >
          <path d="M-29 -6 0 -19 29 -6 29 6 0 20 -29 6Z M-29 -6 0 8 29 -6 M0 8V20" />
          <path d="M-6 -7 8 0 M-11 -4 3 3 M-22 3l15 7" strokeWidth="2" />
        </g>
        {peers.map((peer, i) => {
          const y = (height * (i + 0.5)) / peers.length;
          return (
            <g key={peer + i}>
              <path
                d={`M70 ${height / 2} C103 ${height / 2} 108 ${y} 144 ${y}`}
                fill="none"
                stroke="var(--sig)"
                opacity=".55"
              />
              <circle cx="145" cy={y} r="3" fill="var(--sig)" />
              <text x="156" y={y + 4} fill="currentColor" fontSize="12">
                <title>{peer}</title>
                {peer.length > 17 ? `${peer.slice(0, 16)}…` : peer}
              </text>
            </g>
          );
        })}
      </svg>
      {item.links! > peers.length && (
        <small>
          Showing {peers.length} of {item.links} links
        </small>
      )}
    </figure>
  );
}
function Trace({
  list,
  index,
  jump,
}: {
  list: Observation[];
  index: number;
  jump: (i: number) => void;
}) {
  const start = list[0]!.at,
    span = list.at(-1)!.at - start || 1;
  const x = (s: Observation) => 5 + ((s.at - start) * 310) / span;
  return (
    <svg
      className="lab-trace"
      viewBox="0 0 320 100"
      role="img"
      aria-label="CPU in mint, memory in blue. Shaded bands indicate missing samples."
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const pos = ((e.clientX - rect.left) * 320) / rect.width;
        jump(
          list.reduce((i, s, j) => (Math.abs(x(s) - pos) < Math.abs(x(list[i]!) - pos) ? j : i), 0),
        );
      }}
    >
      {[5, 50, 95].map((y) => (
        <path key={y} d={`M5 ${y}h310`} stroke="currentColor" opacity=".1" />
      ))}
      {list.map((s, i) =>
        i > 0 && gap(list[i - 1]!, s) ? (
          <rect
            key={s.at}
            x={x(list[i - 1]!)}
            width={x(s) - x(list[i - 1]!)}
            height="100"
            fill="var(--warning)"
            opacity=".12"
          />
        ) : null,
      )}
      {(["cpu", "memory"] as const).map((field) => {
        const color = field === "cpu" ? "var(--sig)" : "var(--chart-3)";
        return (
          <g key={field} fill={color}>
            <path
              stroke={color}
              fill="none"
              strokeWidth="1.6"
              d={list
                .map((s, i) =>
                  s[field] == null
                    ? ""
                    : `${
                        (!i || list[i - 1]?.[field] == null || gap(list[i - 1]!, s) ? "M" : "L") +
                        x(s)
                      } ${95 - s[field] * 0.9}`,
                )
                .join(" ")}
            />
            {list.map((s, i) =>
              s[field] != null &&
              (index === i || list.length < 45 || !i || gap(list[i - 1]!, s)) ? (
                <circle key={s.at} cx={x(s)} cy={95 - s[field] * 0.9} r={i === index ? 3.5 : 1.6} />
              ) : null,
            )}
          </g>
        );
      })}
      {list[index] && <path d={`M${x(list[index]!)} 0v100`} stroke="currentColor" opacity=".6" />}
      <LineHover
        width={320}
        height={100}
        points={list.map((s) => [x(s), 95 - (s.cpu ?? s.memory ?? 50) * 0.9])}
        label="Resource observations"
        card={(i) => ({
          title: displayDateTime(new Date(list[i]!.at)),
          rows: [
            { label: "CPU", value: percent(list[i]!.cpu) },
            { label: "Memory", value: percent(list[i]!.memory) },
          ],
        })}
      />
    </svg>
  );
}
function Draft({ text }: { text: string }) {
  const [msg, set] = useState("Copy prompt");
  const [value, edit] = useState(text);
  return (
    <details>
      <summary>Review AI prompt</summary>
      <TextArea
        aria-label="Prompt for external review"
        rows={6}
        value={value}
        onChange={(e) => {
          edit(e);
          set("Copy prompt");
        }}
      />
      <button
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            set("Copied");
          } catch {
            set("Select text to copy");
          }
        }}
      >
        <Copy />
        {msg}
      </button>
      <small>Nothing is sent to a model.</small>
    </details>
  );
}
