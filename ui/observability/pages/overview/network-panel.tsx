import { SearchInput } from "../../kit";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  Monitor,
  Network,
  Pause,
  Play,
  Router,
  Search,
  X,
} from "lucide-react";
import { ScrollArea } from "../../components/ui/scroll-area";
import type { TopologyPayload, TopoNode } from "../../types";
import { MonitorButton, Segmented, StatusDot } from "../../components/monitoring-ui";
import { NetworkScene } from "./network-scene";
import { ResourceTrend } from "./resource-trend";
import type { TrendProps } from "./resource-trend";

interface NetworkProps extends TrendProps {
  replay?: boolean;
  topology: TopologyPayload | null;
  loading: boolean;
  node?: TopoNode;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onShowFlows: (id: string) => void;
  onOpenRouter?: (name: string) => void;
  address?: string;
}

function details(node: TopoNode, topology: TopologyPayload) {
  const links = topology.edges.filter((edge) => edge.from === node.id || edge.to === node.id);
  const peer =
    links[0] &&
    topology.nodes.find((n) => n.id === (links[0].to === node.id ? links[0].from : links[0].to));
  const pct = (value?: number) => (value != null ? `${Math.round(value)}%` : undefined);
  return node.kind === "device"
    ? {
        RouterOS: node.version,
        Host: node.ip,
        CPU: pct(node.cpuLoad),
        Memory: pct(node.memUsedPct),
        Uptime: node.uptime,
      }
    : {
        Address: node.ip,
        MAC: node.mac,
        Via: peer?.label,
        Interface: links[0]?.interface,
        Platform: node.platform,
      };
}

function Directory({
  topology,
  onSelect,
  query,
  setQuery,
}: Pick<NetworkProps, "onSelect"> & {
  topology: TopologyPayload;
  query: string;
  setQuery: (query: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const filtered = topology.nodes.filter((item) =>
    [item.label, item.ip, item.mac, item.identity].some((text) =>
      text?.toLowerCase().includes(query.toLowerCase().trim()),
    ),
  );
  return (
    <>
      <div className="network-title">
        <h2>
          Devices <span>{topology.nodes.length}</span>
        </h2>
        <button
          type="button"
          className="network-icon"
          aria-label="Find device"
          onClick={() => input.current?.focus()}
        >
          <Search size={16} />
        </button>
      </div>
      <div className="network-find" data-filled={!!query} data-large={topology.nodes.length > 5}>
        <SearchInput
          ref={input}
          autoComplete="off"
          spellCheck={false}
          aria-label="Filter devices"
          placeholder="Name, IP or MAC…"
          value={query}
          onChange={setQuery}
        />
        <button
          type="button"
          aria-label="Clear device filter"
          onClick={() => {
            setQuery("");
            input.current?.focus();
          }}
        >
          <X size={15} />
        </button>
      </div>
      <ScrollArea
        className="network-list"
        viewportProps={{ "aria-label": "Network devices", role: "region", tabIndex: 0 }}
      >
        {filtered.map((item) => {
          const managed = item.kind === "device";
          const Icon = managed ? Router : Monitor;
          const reachable = item.reachable;
          return (
            <button
              type="button"
              key={item.id}
              className="network-device"
              data-restore={`node-${item.id}`}
              data-router={managed}
              onClick={() => onSelect(item.id)}
            >
              <span className="device-icon">
                <Icon aria-hidden="true" size={18} />
              </span>
              <span className="network-name">
                <strong>{item.label}</strong>
                <small>{item.ip || item.mac || (managed ? "Router" : "Neighbor")}</small>
              </span>
              {managed ? (
                <span className="device-state">
                  <StatusDot tone={reachable == null ? "default" : reachable ? "good" : "bad"} />
                  {reachable == null ? "Unknown" : reachable ? "Online" : "Offline"}
                </span>
              ) : (
                <ChevronRight className="device-next" size={15} aria-hidden="true" />
              )}
            </button>
          );
        })}
        {!filtered.length && (
          <p className="network-note">
            {query ? "No matching devices." : "No devices discovered."}
          </p>
        )}
      </ScrollArea>
      <a className="network-link" href="#devices">
        Manage routers <ArrowUpRight size={14} />
      </a>
    </>
  );
}

export function NetworkPanel({
  topology,
  loading,
  node,
  selectedId,
  onSelect,
  onOpenRouter,
  onShowFlows,
  address,
  replay,
  cpuHistory,
  cursorAt,
  onCursor,
}: NetworkProps) {
  const [mode, setMode] = useState<"3D" | "Iso" | "2D">("3D");
  const [query, setQuery] = useState("");
  const [paused, setPaused] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const last = useRef(selectedId);
  const fromScene = useRef(false);
  useEffect(() => {
    const previous = last.current;
    last.current = selectedId;
    if (previous === selectedId || !panel.current) return;
    if (selectedId)
      panel.current
        .querySelector<HTMLButtonElement>(".network-back")
        ?.focus({ preventScroll: true });
    else if (previous) {
      const match = fromScene.current
        ? `[data-node-id="${CSS.escape(previous)}"]`
        : `[data-restore="node-${CSS.escape(previous)}"]`;
      panel.current.querySelector<HTMLButtonElement>(match)?.focus({ preventScroll: true });
      fromScene.current = false;
    }
  }, [selectedId]);
  const description =
    node && topology ? Object.entries(details(node, topology)).filter(([, v]) => v) : [];
  return (
    <div
      className="network-board"
      ref={panel}
      onKeyDown={(e) => {
        if (e.key === "Escape" && selectedId && !e.defaultPrevented) onSelect(null);
      }}
    >
      <section className="network-map" aria-label="Network topology">
        <div className="network-title">
          <h2>
            <Network size={16} aria-hidden="true" /> Network topology
          </h2>
          <div>
            <Segmented
              label="Map projection"
              options={
                [
                  { value: "3D", label: "3D" },
                  { value: "Iso", label: "Iso" },
                  { value: "2D", label: "2D" },
                ] as const
              }
              value={mode}
              onChange={setMode}
            />
            <button
              type="button"
              className="network-icon"
              aria-label={paused ? "Resume map animation" : "Pause map animation"}
              title={paused ? "Resume map animation" : "Pause map animation"}
              onClick={() => setPaused((v) => !v)}
            >
              {paused ? <Play /> : <Pause />}
            </button>
            <a
              className="network-icon"
              aria-label="Open topology"
              title="Open topology"
              href="#topology"
            >
              <ArrowUpRight />
            </a>
          </div>
        </div>
        <div className="network-stage">
          {topology?.nodes.length ? (
            <NetworkScene
              topology={topology}
              selectedId={node?.id ?? null}
              onSelect={(id) => {
                fromScene.current = true;
                onSelect(id);
              }}
              paused={paused}
              mode={mode}
              replay={replay}
            />
          ) : (
            <p className="network-note" role="status">
              {loading
                ? "Discovering devices…"
                : topology
                  ? "No devices discovered."
                  : "Topology unavailable. Check the connection."}
            </p>
          )}
        </div>
      </section>
      <section className="network-directory" aria-label="Device directory">
        {selectedId ? (
          <div
            className="network-details"
            key={selectedId}
            onPointerMove={(event) => {
              if (
                event.pointerType !== "mouse" ||
                document.documentElement.dataset.motion === "minimal"
              )
                return;
              const el = event.currentTarget,
                rect = el.getBoundingClientRect();
              el.style.setProperty(
                "--pitch",
                `${1.5 - (3 * (event.clientY - rect.top)) / rect.height}deg`,
              );
              el.style.setProperty(
                "--yaw",
                `${(3 * (event.clientX - rect.left)) / rect.width - 1.5}deg`,
              );
            }}
            onPointerLeave={(event) => {
              event.currentTarget.style.removeProperty("--pitch");
              event.currentTarget.style.removeProperty("--yaw");
            }}
          >
            <button type="button" className="network-back" onClick={() => onSelect(null)}>
              <ArrowLeft size={15} /> All devices
            </button>
            {node ? (
              <>
                <header>
                  <h2>{node.label}</h2>
                  <div className="device-state">
                    <StatusDot
                      tone={node.reachable == null ? "default" : node.reachable ? "good" : "bad"}
                    />
                    {node.reachable == null
                      ? "Status unknown"
                      : node.reachable
                        ? "Online"
                        : "Offline"}{" "}
                    · {node.board || node.platform || "Model unknown"}
                  </div>
                </header>
                {node.kind === "device" && (
                  <ResourceTrend cpuHistory={cpuHistory} cursorAt={cursorAt} onCursor={onCursor} />
                )}
                <dl>
                  {description.map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
                {node.kind === "device" ? (
                  <MonitorButton
                    variant="primary"
                    data-restore="router-page"
                    onClick={() => onOpenRouter?.(node.id)}
                  >
                    Open router <ArrowUpRight size={16} />
                  </MonitorButton>
                ) : address ? (
                  <MonitorButton
                    variant="primary"
                    data-restore="flow-page"
                    onClick={() => onShowFlows(node.id)}
                  >
                    View flows <ArrowUpRight size={16} />
                  </MonitorButton>
                ) : (
                  <a className="network-link" href="#flows">
                    View network flows <ArrowUpRight size={16} />
                  </a>
                )}
              </>
            ) : (
              <p className="network-note">
                {loading ? "Finding device…" : "This device is no longer on the map."}
              </p>
            )}
          </div>
        ) : topology ? (
          <Directory topology={topology} onSelect={onSelect} query={query} setQuery={setQuery} />
        ) : (
          <p className="network-note">
            {loading ? "Loading devices…" : "Device list unavailable."}
          </p>
        )}
      </section>
    </div>
  );
}
