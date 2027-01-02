import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../services/api";
import type { FlowTimelinePayload, TopologyPayload } from "../../types";
import { endpointTraffic } from "./network-traffic";

export function useLinkTraffic(topology: TopologyPayload, visible: boolean, paused: boolean) {
  const [sample, setSample] = useState<{ data: FlowTimelinePayload; scope: string }>();
  const scope = JSON.stringify([topology.nodes.map((n) => [n.id, n.ip, n.mac]), topology.edges]);
  useEffect(() => {
    if (!visible || paused) return;
    const controller = new AbortController();
    let timer: number;
    async function update() {
      try {
        if (document.hidden) return;
        const data = await api<FlowTimelinePayload>(
          "/api/flows/timeline?window=5m&dimension=conversation&topN=100",
          AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        );
        if (!controller.signal.aborted) setSample(data.error ? undefined : { data, scope });
      } catch {
        if (!controller.signal.aborted) setSample(undefined);
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(update, 5000);
      }
    }
    void update();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [visible, paused, scope]);
  return useMemo(
    () => (sample?.scope === scope ? endpointTraffic(topology, sample.data) : undefined),
    [sample, topology, scope],
  );
}

type Position = { x: number; y: number };
export function Pulse({
  from,
  to,
  bytes,
  upload,
  phase,
}: {
  from: Position;
  to: Position;
  bytes: number;
  upload: boolean;
  phase: number;
}) {
  const root = useRef<SVGGElement>(null);
  const energy = Math.min(1, Math.log2(1 + bytes / 128) / 6);
  // Change playback rate without resetting the distance already travelled.
  useEffect(() => {
    const group = root.current;
    for (const animation of group?.getAnimations({ subtree: true }) ?? [])
      animation.updatePlaybackRate(0.52 + energy * 1.94);
  }, [energy]);
  const dx = to.x - from.x,
    dy = to.y - from.y;
  const offset = 7 / Math.max(1, Math.hypot(dx, dy));
  const mid = (to.x + from.x) / 2 - dy * offset;
  const d = `M${from.x} ${from.y} C${mid} ${from.y + dx * offset},${mid} ${to.y + dx * offset},${to.x} ${to.y}`;
  return (
    <g
      ref={root}
      className="network-pulse"
      data-direction={upload ? "sent" : "received"}
      opacity={0.5 + energy * 0.5}
    >
      <path d={d} stroke="currentColor" opacity=".29" strokeWidth="1" />
      {[14, 7, 2].map((span, i) => (
        <path
          key={span}
          d={d}
          className="network-packet"
          pathLength={100}
          stroke={i === 2 ? "white" : "currentColor"}
          strokeWidth={1 + energy * 2 + i * 0.38}
          opacity={[0.28, 0.68, 1][i]}
          strokeDasharray={`${span} ${100 / (1 + Math.floor(energy * 2)) - span}`}
          style={{ animationDelay: `-${phase + (14 - span) * 0.032}s` }}
        />
      ))}
    </g>
  );
}
