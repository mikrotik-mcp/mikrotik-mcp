import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Box, Laptop, Router, Server, Smartphone } from "lucide-react";
import type { TopologyPayload } from "../../types";
import { activePorts, deviceModel } from "./network-traffic";
import { Pulse, useLinkTraffic } from "./network-pulses";
import { formatBytes } from "../../components/monitoring-ui";
import { hardware } from "./network-hardware";
import type { Machine } from "./network-hardware";
import "./network-scene.css";

interface SceneProps {
  topology: TopologyPayload;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  paused: boolean;
  mode?: "3D" | "Iso" | "2D";
  replay?: boolean;
}

interface Station extends Machine {
  id: string;
  name: string;
  down: boolean;
}

// Keep the default router and its peers in stable slots across health refreshes.
// The adjacent device list exposes the full fleet when there are more than four.
function layout(
  topology: TopologyPayload,
  selectedId: string | null,
  w: number,
  h: number,
): Station[] {
  const { nodes, defaultDevice } = topology;
  const sorted = [...nodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const main =
    sorted.find((n) => n.id === defaultDevice) ?? sorted.find((n) => n.configured) ?? sorted[0];
  if (!main) return [];
  const adjacent = new Set<string>();
  for (const edge of topology.edges) {
    if (edge.from === main.id) adjacent.add(edge.to);
    if (edge.to === main.id) adjacent.add(edge.from);
  }
  const peers = sorted
    .filter((n) => n.id !== main.id)
    .sort((a, b) => Number(adjacent.has(b.id)) - Number(adjacent.has(a.id)));
  const shown = [main, ...peers.slice(0, 3)];
  const picked = peers.find((n) => n.id === selectedId);
  if (picked && !shown.includes(picked)) shown[3] = picked;
  const phone = w < 480;
  const size = Math.min(w * (phone ? 0.37 : 0.285), h * (shown.length === 1 ? 0.76 : 0.53));
  const x = Math.min(w, h * 3);
  const positions = [
    [[0.5, 0.57]],
    [
      [0.29, 0.58],
      [0.745, 0.49],
    ],
    [
      [0.5, 0.4],
      [0.18, 0.79],
      [0.82, 0.79],
    ],
    phone
      ? [
          [0.32, 0.42],
          [0.22, 0.84],
          [0.78, 0.31],
          [0.78, 0.78],
        ]
      : [
          [0.44, 0.52],
          [0.145, 0.74],
          [0.768, 0.315],
          [0.815, 0.815],
        ],
  ][shown.length - 1];
  return shown.map((n, i) => ({
    id: n.id,
    model: deviceModel(n),
    name: n.label || n.id,
    x: w / 2 + (positions[i][0] - 0.5) * x,
    y: positions[i][1] * h,
    size: size * (i ? 0.71 : 1),
    focus: 0,
    hub: i === 0,
    down: n.reachable === false,
    accent: n.reachable === false ? 0xff807b : n.reachable === true ? 0x5fffc9 : 0x53646d,
  }));
}

// One interruptible camera drives labels, links and physical models in the same frame.
function useCamera(
  base: Station[],
  selectedId: string | null,
  still: boolean,
  w: number,
  h: number,
  duration: number,
) {
  const subject = base.find((s) => s.id === selectedId);
  const [pose, setPose] = useState<Record<string, number>>({});
  const current = useRef(pose);
  const id = subject?.id;
  useLayoutEffect(() => {
    const from = current.current;
    const start = performance.now();
    let frame = 0;
    const render = (now: number) => {
      const p = still ? 1 : Math.min(1, Math.max(0, (now - start) / duration));
      const t = p * p * p * (10 + p * (6 * p - 15));
      const weights: Record<string, number> = Object.create(null);
      if (p < 1) for (const [key, value] of Object.entries(from)) weights[key] = value * (1 - t);
      if (id) weights[id] = (weights[id] ?? 0) + t;
      current.current = weights;
      setPose(current.current);
      if (p < 1) frame = requestAnimationFrame(render);
    };
    if (!id && Object.keys(from).length === 0) return;
    if (still) render(start);
    else frame = requestAnimationFrame(render);
    return () => cancelAnimationFrame(frame);
  }, [id, still, duration]);
  return useMemo(() => {
    // Blend the whole composition, including the peripheral nodes. An interrupted
    // flight starts from its current mix, even when the next target is a third node.
    const small = w < 480;
    const shots = base
      .filter((n) => Object.hasOwn(pose, n.id))
      .map((target) => ({
        target,
        weight: pose[target.id],
        peers: base.filter((n) => n !== target).sort((a, b) => a.x - b.x),
      }));
    return base.map((n) => {
      const active = Object.hasOwn(pose, n.id) ? pose[n.id] : 0;
      let { x, y, size } = n;
      for (const { target, weight, peers } of shots) {
        const hero = n === target;
        const index = peers.indexOf(n);
        const right = n.x > w / 2;
        const stacked = peers.filter((p) => p.x > w / 2 === right);
        const row = stacked
          .slice()
          .sort((a, b) => a.y - b.y)
          .indexOf(n);
        const tx = hero ? 0.5 : small ? (index + 1) / (peers.length + 1) : right ? 0.862 : 0.138;
        const ty = hero
          ? small
            ? 0.405
            : 0.585
          : small
            ? 0.86
            : stacked.length === 1
              ? 0.56
              : 0.31 + row * 0.49;
        const scale = hero
          ? Math.min(
              w * (small ? 0.66 : 0.48),
              h *
                (small
                  ? n.model === "phone"
                    ? 0.49
                    : 0.56
                  : n.model === "phone"
                    ? 0.82
                    : n.model === "laptop"
                      ? 0.89
                      : 0.96),
            )
          : Math.min(w * (small ? 0.225 : 0.185), h * 0.37);
        x += weight * (w * tx - n.x);
        y += weight * (h * ty - n.y);
        size += weight * (scale - n.size);
      }
      const margin = Math.max(size * 0.52, Math.min(w * 0.14, 62));
      y -= h * 0.045 * Math.sin(active * Math.PI);
      return {
        ...n,
        focus: active,
        size,
        x: Math.max(margin, Math.min(w - margin, x)),
        y: Math.max(
          size * 0.38 + 42,
          Math.min(
            h - size * (n.model === "phone" ? 0.515 : n.model === "laptop" ? 0.445 : 0.385) - 6,
            y,
          ),
        ),
      };
    });
  }, [base, pose, w, h]);
}

function Machines({ stations, w, h }: { stations: Station[]; w: number; h: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const backup = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<ReturnType<typeof hardware> | null>(null);
  useLayoutEffect(() => {
    const engine = hardware(canvas.current!, backup.current!);
    renderer.current = engine;
    return () => engine.dispose();
  }, []);
  useLayoutEffect(() => {
    const surface = canvas.current!;
    const draw = () => renderer.current?.draw(stations, w, h);
    surface.addEventListener("webglcontextlost", draw);
    draw();
    return () => surface.removeEventListener("webglcontextlost", draw);
  }, [stations, w, h]);
  return (
    <>
      <canvas aria-hidden="true" ref={canvas} />
      <canvas aria-hidden="true" hidden ref={backup} />
    </>
  );
}

export function NetworkScene(props: SceneProps) {
  const { topology, selectedId, onSelect, paused, mode = "3D", replay } = props;
  const root = useRef<HTMLDivElement>(null);
  const uid = useId();
  const [{ w, h }, resize] = useState({ w: 0, h: 0 });
  const [duration, setDuration] = useState(0);
  const [hovered, hover] = useState<string>();
  const [visible, show] = useState(false);
  useLayoutEffect(() => {
    const node = root.current!;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => {
      const motion = document.documentElement.dataset.motion;
      setDuration(query.matches || motion === "minimal" ? 0 : motion === "cinematic" ? 880 : 670);
    };
    const observer = new ResizeObserver(([entry]) => {
      resize({ w: entry.contentRect.width, h: Math.max(0, entry.contentRect.height - 26) });
    });
    const watch = new IntersectionObserver(([entry]) => show(entry.isIntersecting));
    observer.observe(node);
    watch.observe(node);
    sync();
    query.addEventListener("change", sync);
    window.addEventListener("dashboard-motion", sync);
    return () => {
      observer.disconnect();
      watch.disconnect();
      query.removeEventListener("change", sync);
      window.removeEventListener("dashboard-motion", sync);
    };
  }, []);
  const base = useMemo(() => layout(topology, selectedId, w, h), [topology, selectedId, w, h]);
  const live = useLinkTraffic(topology, visible && !replay, paused);
  const traffic = replay ? undefined : live;
  const ports = useMemo(() => activePorts(topology, traffic), [topology, traffic]);
  const still = !duration || paused || !visible;
  const stations = useCamera(base, selectedId, still, w, h, duration);
  const machines = useMemo(
    () => stations.map((n) => ({ ...n, iso: mode === "Iso", ports: n.down ? 0 : ports.get(n.id) })),
    [stations, mode, ports],
  );
  const selected = stations.find((n) => n.id === selectedId);
  const inspected = hovered ?? selectedId;
  const reading =
    inspected && !stations.find((n) => n.id === inspected)?.down
      ? traffic?.get(inspected)
      : undefined;
  const links = useMemo(() => {
    const list = new Map<string, { a: Station; b: Station }>();
    for (const edge of topology.edges) {
      const a = stations.find((n) => n.id === edge.from),
        b = stations.find((n) => n.id === edge.to);
      if (a && b && a !== b) list.set(JSON.stringify([a.id, b.id].sort()), { a, b });
    }
    return [...list];
  }, [stations, topology.edges]);
  return (
    <div
      ref={root}
      className="network-scene"
      data-mode={mode}
      data-still={still}
      role="group"
      aria-label="Network devices"
    >
      {w > 0 && h > 0 && (
        <div className="network-lens">
          <svg width={w} height={h} aria-hidden="true">
            <defs>
              <radialGradient id={`${uid}-light`}>
                <stop offset=".35" stopColor="var(--map-light)" stopOpacity=".4" />
                <stop offset="1" stopColor="var(--map-light)" stopOpacity="0" />
              </radialGradient>
              <pattern
                id={uid}
                width="76"
                height="38"
                patternUnits="userSpaceOnUse"
                patternTransform={`translate(${stations[0].x * 0.35} ${stations[0].y * 0.35}) scale(${1 + 0.4 * stations.reduce((sum, n) => sum + n.focus, 0)})`}
              >
                <path
                  d="M0 0L76 38M76 0L0 38"
                  stroke="var(--map-grid)"
                  strokeOpacity=".12"
                  strokeWidth=".7"
                />
                <circle cx="38" cy="19" r="1.1" fill="var(--map-dot)" fillOpacity=".27" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill={`url(#${uid})`} />
            {links.map(([key, { a, b }], i) => {
              const d = `M${a.x} ${a.y} C${a.x + (b.x - a.x) * 0.5} ${a.y}, ${(a.x + b.x) / 2} ${b.y}, ${b.x} ${b.y}`;
              const faded = inspected && inspected !== a.id && inspected !== b.id;
              const down = a.down || b.down;
              const leaf = traffic?.has(b.id) ? b : a;
              const peer = leaf === a ? b : a;
              const rate = traffic?.get(leaf.id);
              return (
                <g
                  key={key}
                  className="network-wire"
                  opacity={faded ? 0.24 : 1}
                  fill="none"
                  strokeLinecap="round"
                >
                  <path
                    d={d}
                    stroke={down ? "var(--map-warning)" : "var(--map-glow)"}
                    strokeOpacity=".24"
                    strokeWidth="7"
                    style={{ filter: "blur(4px)" }}
                  />
                  <path d={d} stroke="var(--map-channel)" strokeWidth="4" />
                  <path
                    d={d}
                    stroke={down ? "var(--map-offline)" : "var(--map-line)"}
                    strokeDasharray={down ? "3 5" : undefined}
                    strokeOpacity={down || (inspected && !faded) ? 1 : 0.4}
                    strokeWidth={inspected && !faded ? 2 : 1.2}
                  />
                  {!down && rate && rate.sent > 0 && (
                    <Pulse from={leaf} to={peer} bytes={rate.sent} phase={0.2 + 0.65 * i} upload />
                  )}
                  {!down && rate && rate.received > 0 && (
                    <Pulse
                      from={peer}
                      to={leaf}
                      bytes={rate.received}
                      phase={1.7 + 0.65 * i}
                      upload={false}
                    />
                  )}
                </g>
              );
            })}
            {stations.map((n) => (
              <ellipse
                key={n.id}
                cx={n.x}
                cy={n.y + 2}
                rx={n.size * 0.51}
                ry={n.size * 0.25}
                fill="var(--map-shadow)"
                opacity=".8"
                style={{ filter: "blur(8px)" }}
              />
            ))}
            {stations.map(
              (n) =>
                !n.down && (
                  <ellipse
                    key={n.id}
                    cx={n.x}
                    cy={n.y + n.size * 0.1}
                    rx={n.size * 0.69}
                    ry={n.size * 0.31}
                    fill={`url(#${uid}-light)`}
                    opacity={n.focus + (1 - n.focus) * (n.hub ? 0.65 : 0.48)}
                  />
                ),
            )}
            {stations.map(
              (n) =>
                n.focus > 0 && (
                  <g
                    key={n.id}
                    opacity={n.focus}
                    transform={`translate(${n.x} ${n.y + n.size * 0.065}) scale(1 .42)`}
                    fill="none"
                    stroke={n.down ? "var(--map-warning)" : "var(--map-ray)"}
                  >
                    <circle r={n.size * 0.58} opacity=".38" strokeWidth="1.5" />
                    <circle
                      r={n.size * 0.625}
                      pathLength={120}
                      strokeDasharray="1 2"
                      opacity=".48"
                    />
                    <circle
                      r={n.size * 0.58}
                      pathLength={120}
                      strokeDasharray="13 47"
                      strokeWidth="3"
                      className="network-orbit"
                    />
                  </g>
                ),
            )}
          </svg>
          <div className="network-key">
            {traffic ? (
              <>
                <span>Last 60s</span>
                <span>↑ Sent{reading && ` ${formatBytes(reading.sent)}/s`}</span>
                <span>↓ Received{reading && ` ${formatBytes(reading.received)}/s`}</span>
              </>
            ) : replay ? (
              "Historical view · no live flow data"
            ) : (
              "Flow data unavailable"
            )}
          </div>
          {mode !== "2D" && <Machines stations={machines} w={w} h={h} />}
          {stations.map((n) => {
            const active = selected === n;
            const Icon = {
              router: Router,
              server: Server,
              laptop: Laptop,
              phone: Smartphone,
              generic: Box,
            }[n.model];
            const rate = traffic?.get(n.id);
            const hint = `${n.model} model${
              rate && !n.down
                ? ` · Last minute · Sent ${formatBytes(rate.sent)}/s · Received ${formatBytes(rate.received)}/s`
                : ""
            }`;
            const max = Math.min(
              w < 480
                ? w * (0.38 - 0.15 * (1 - n.focus) * stations.reduce((sum, s) => sum + s.focus, 0))
                : w * 0.27,
              n.x * 2 - 12,
              (w - n.x) * 2 - 12,
            );
            return (
              <button
                key={n.id}
                type="button"
                aria-label={n.name}
                aria-pressed={active}
                onPointerEnter={(e) => {
                  if (e.pointerType === "mouse") hover(n.id);
                }}
                onPointerLeave={() => hover(undefined)}
                onFocus={() => hover(n.id)}
                onBlur={() => hover(undefined)}
                aria-description={hint}
                data-model={n.model}
                data-node-id={n.id}
                style={{
                  zIndex: active ? 2 : 1,
                  left: n.x,
                  top: n.y,
                  width: n.size,
                  height: n.size * (n.model === "phone" ? 0.84 : 0.68),
                }}
                onClick={() => onSelect(active ? null : n.id)}
              >
                {mode === "2D" && (
                  <Icon
                    aria-hidden="true"
                    size={Math.min(70, n.size * 0.51)}
                    className="network-flat"
                  />
                )}
                <span
                  style={{
                    maxWidth: max,
                    marginBottom: n.hub ? 3 : 5,
                  }}
                >
                  <i style={{ background: `#${n.accent.toString(16)}` }} />
                  <b>{n.name}</b>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
