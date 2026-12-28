import { useId, useState } from "react";
import {
  Activity,
  ChevronRight,
  Play,
  ChevronLeft,
  Box,
  Clock3,
  Globe2,
  KeyRound,
  Network,
  RadioTower,
  RotateCcw,
  ShieldCheck,
  Terminal,
  Wrench,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { StudyReport, sandbox } from "../../../../src/learning/lab";

type Device = "terminal" | "router" | "server" | "cube";
type Station = [label: string, device: Device, note: string];
type Trace = ReturnType<typeof sandbox>;

const paths: Record<string, [Station, Station, Station]> = {
  connect: [
    [
      "AI client",
      "terminal",
      "Claude or Codex starts a local process and exchanges MCP messages over standard input and output.",
    ],
    [
      "MCP server",
      "server",
      "The server publishes tool names, descriptions and schemas. Discovery works without contacting a router.",
    ],
    [
      "Tool catalog",
      "cube",
      "Search by task, then inspect an exact name to learn what the tool accepts and what it can change.",
    ],
  ],
  "first-read": [
    [
      "Operator",
      "terminal",
      "Start with a RouterOS account that has only the required permissions.",
    ],
    [
      "Read-only MCP",
      "server",
      "Restrict the server as well as the router account. Inventory lists configured devices.",
    ],
    [
      "West",
      "router",
      "A resource read checks access to the named router. It establishes nothing about write access.",
    ],
  ],
  dns: [
    [
      "Client",
      "terminal",
      "A successful IP connection narrows the problem. A hostname also needs a DNS answer.",
    ],
    [
      "West",
      "router",
      "Check which upstream servers West uses. A client can use a different resolver.",
    ],
    [
      "Resolver",
      "server",
      "Check both name resolution and the route to the selected upstream server.",
    ],
  ],
  fleet: [
    [
      "West",
      "router",
      "Compare West with East at the same time. A shared private address cannot identify the branch.",
    ],
    ["Inventory", "server", "Use the configured device name to select the intended router."],
    ["East", "router", "Keep the incident and the resource samples tied to East."],
  ],
  wireguard: [
    [
      "Branch",
      "router",
      "Check the local transmit and receive counters on the intended interface.",
    ],
    [
      "wg-west",
      "cube",
      "A handshake indicates peer contact. The tunnel still needs a working data path.",
    ],
    ["Peer", "router", "Check allowed addresses and a return route back to the branch."],
  ],
  "safe-mode": [
    ["Operator", "terminal", "Start from a backup and identify the owner of the current session."],
    ["SSH session", "server", "Safe Mode associates the staged change with a persistent session."],
    [
      "West",
      "router",
      "Verify management access before deciding whether to keep the simulated change.",
    ],
  ],
  capacity: [
    ["Backup", "server", "The running job already reserves 60 Mbps and one slot."],
    ["100 Mbps link", "router", "Account for active reservations before scheduling the next job."],
    [
      "Probe",
      "terminal",
      "An admitted probe fits the planned budget. It does not measure throughput.",
    ],
  ],
  decision: [
    ["11:59:59", "terminal", "The VPN check finishes, but the result has not reached the agent."],
    [
      "12:00:00",
      "cube",
      "The agent chooses the backup. Only information available at this instant can support that choice.",
    ],
    [
      "12:00:01",
      "server",
      "The check arrives. Keep its arrival time distinct from the original observation.",
    ],
  ],
  workflow: [
    ["West", "router", "The router supplies five CPU samples in chronological order."],
    [
      "Trigger",
      "server",
      "Count consecutive samples above the threshold. A lower reading resets the count.",
    ],
    [
      "Preview",
      "cube",
      "A qualifying sample can trigger the preview. No notification leaves the exercise.",
    ],
  ],
};

function Hardware({ device, icon: Icon }: { device: Device; icon: LucideIcon }) {
  const id = useId();
  const paint = (part: string) => `url(#${id}-${part})`;
  return (
    <svg className="ll-machine" viewBox="0 0 180 134" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-lid`} x2="0.85" y2="1">
          <stop stopColor="white" stopOpacity=".93" />
          <stop offset=".44" stopColor="currentColor" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".4" />
        </linearGradient>
        <linearGradient id={`${id}-body`} x2="1" y2=".35">
          <stop stopColor="currentColor" stopOpacity=".36" />
          <stop offset=".6" stopColor="currentColor" stopOpacity=".07" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".24" />
        </linearGradient>
        <linearGradient id={`${id}-glass`} x2=".8" y2="1">
          <stop stopColor="white" stopOpacity=".8" />
          <stop offset=".45" stopColor="currentColor" stopOpacity=".84" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".26" />
        </linearGradient>
        <radialGradient id={`${id}-glow`}>
          <stop stopColor="currentColor" stopOpacity=".54" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="90" cy="96" rx="90" ry="38" fill={paint("glow")} />
      <g stroke="currentColor" strokeLinejoin="round" fill="var(--ll-ink)">
        {device === "terminal" && (
          <>
            <path d="M17 81l86 27 59-19v6l-59 21-86-28Z" />
            <path d="M17 81l57-20 88 28-59 20Z" fill={paint("lid")} />
            <g transform="matrix(1 .32 -1 .35 74 66)" fill="var(--ll-ink)" strokeWidth=".5">
              {Array.from({ length: 5 }, (_, i) => (
                <path
                  key={i}
                  d={`M0 ${i * 5}h70`}
                  stroke="var(--ll-ink)"
                  strokeWidth="4"
                  strokeDasharray="6 1"
                />
              ))}
              <rect x="23" y="26" width="25" height="13" rx="2" fillOpacity=".42" />
            </g>
            <path d="M72 62 65 6l85 24 9 58Z" strokeWidth="3" />
            <g transform="matrix(1 .3 .13 1 69 11)">
              <rect width="77" height="48" rx="2" fill={paint("body")} stroke="none" />
              <path d="M8 11l6 5-6 5m10 0h9" fill="none" strokeWidth="2.6" />
              <path d="M8 30h43m-43 6h27m4 0h9" strokeWidth="2" opacity=".8" />
              <path d="M54 30h12m-58 12h16" stroke="white" opacity=".75" strokeWidth="2" />
            </g>
            <path d="M25 87l10 3" strokeWidth="2" stroke="white" />
          </>
        )}
        {(device === "router" || device === "server") && (
          <>
            {device === "router" &&
              [48, 119].map((x) => (
                <g key={x}>
                  <path d={`M${x} 69V11`} strokeWidth="5" strokeLinecap="round" />
                  <path d={`M${x} 68V14`} strokeWidth="3" stroke="var(--ll-ink)" />
                </g>
              ))}
            {(device === "server" ? [68, 45, 22] : [53]).map((y, i) => (
              <g key={y} transform={`translate(0 ${y})`}>
                <path d="M23 23 81 4l76 18v19L98 61 23 42Z" />
                <path d="M23 23 98 42v19L23 42Z" fill={paint("body")} />
                <path d="m98 42 59-20v19L98 61Z" fill={paint("body")} opacity=".6" />
                <path d="M23 23 81 4l76 18L98 42Z" fill={paint("lid")} />
                <path d="m25 23 73 18 57-19" fill="none" stroke="white" opacity=".75" />
                <g transform="matrix(1 .25 0 1 30 30)">
                  {Array.from({ length: device === "router" ? 5 : 3 }, (_, n) => (
                    <g key={n}>
                      <rect x={n * 11} y="0" width="9" height="7" rx="1" strokeWidth=".65" />
                      <path d={`M${n * 11 + 2} 5h5`} strokeWidth="1.5" stroke="var(--warning)" />
                    </g>
                  ))}
                  <circle cx="60" cy="3" r="2" fill="white" />
                  {device === "server" && (
                    <path
                      d="M37 3h14"
                      strokeWidth="2.5"
                      strokeDasharray={i === 1 ? "4 3" : undefined}
                    />
                  )}
                </g>
                <path d="m107 47 42-14" strokeWidth="7" strokeDasharray="1 3" opacity=".7" />
              </g>
            ))}
            {device === "server" && (
              <g
                transform="matrix(.9 .225 -.9 .306 90 44)"
                fill="none"
                stroke="var(--ll-ink)"
                strokeWidth="4.3"
                strokeLinecap="round"
              >
                <path d="M-16 9V-5a8 8 0 0116 0V9M0-5a8 8 0 0116 0V9" />
              </g>
            )}
            {device === "router" && (
              <path
                d="m65 75 28 7m-20-10 28 7m-20-10 28 7"
                opacity=".65"
                stroke="var(--ll-ink)"
                strokeWidth="2"
              />
            )}
          </>
        )}
        {device === "cube" && (
          <>
            <path d="m28 90 62-22 62 22v8l-62 24-62-24Z" />
            <path d="m28 90 62-22 62 22-62 24Z" fill={paint("body")} />
            <path d="m48 90 42-15 42 15-42 16Z" fill={paint("glow")} />
            <g className="ll-crystal">
              <path d="M48 27 90 10l42 17v50L90 95 48 77Z" fill="var(--ll-ink)" />
              <path d="M48 27 90 10l42 17-42 17Z" fill={paint("lid")} stroke="white" />
              <path d="m48 27 42 17v51L48 77Z" fill={paint("body")} />
              <path d="M90 44 132 27v50L90 95Z" fill={paint("glass")} />
              <path d="M53 39v31l30 13M97 87l29-13V43" fill="none" stroke="white" opacity=".38" />
              <g transform="matrix(1 .4 0 1 57 42)" stroke="white">
                <Icon size={25} strokeWidth={2} />
              </g>
            </g>
          </>
        )}
      </g>
    </svg>
  );
}

function firewallPath(side: string, port: string, trace?: Trace): Station[] {
  const lan = side === "LAN";
  return [
    [
      lan ? "LAN client" : "WAN client",
      "terminal",
      `A new TCP packet enters West from ${lan ? "the bridge" : "ether1"}.`,
    ],
    ["West", "router", trace?.summary ?? "Trace a packet to see which filter chain evaluates it."],
    [
      lan ? "Web host" : "Local service",
      lan ? "server" : "cube",
      `TCP port ${port || "—"} on ${lan ? "a host beyond the router" : "West itself"}. ${trace ? `Verdict: ${trace.verdict}.` : ""}`,
    ],
  ];
}

/** Teaching diagrams describe the task. Only the firewall path represents a simulated packet verdict. */
export function Scene({
  lesson,
  side = "WAN",
  port = "22",
  trace,
}: {
  lesson: StudyReport["lesson"];
  side?: string;
  port?: string;
  trace?: Trace;
}) {
  const [detail, inspect] = useState<number>();
  const stations = lesson.id === "firewall" ? firewallPath(side, port, trace) : paths[lesson.id];
  const icon: Record<string, LucideIcon> = {
    connect: Wrench,
    wireguard: KeyRound,
    decision: Clock3,
    workflow: Activity,
    firewall: ShieldCheck,
  };
  if (!stations) return null;
  const stopped = trace && trace.verdict !== "accept";
  return (
    <div
      className="ll-scene"
      data-verdict={trace?.verdict ?? (lesson.id === "firewall" ? "idle" : "diagram")}
    >
      <div className="ll-terrain">
        <svg
          key={trace?.verdict ?? "base"}
          className="ll-cable"
          aria-hidden="true"
          viewBox="0 0 600 100"
          preserveAspectRatio="none"
        >
          {["M100 44H165L184 29H300", "M300 29H416L435 44H500"].map((d, i) => (
            <g key={d} className={i ? "ll-out" : "ll-in"}>
              <path d={d} pathLength="100" className="ll-wire" />
              <path d={d} pathLength="100" className="ll-beam" />
            </g>
          ))}
        </svg>
        {stations.map(([name, device, note], i) => (
          <button
            type="button"
            className="ll-node"
            key={name}
            aria-pressed={detail === i}
            onClick={() => inspect(detail === i ? undefined : i)}
            aria-label={`Inspect ${name}`}
            title={note}
          >
            <Hardware device={device} icon={icon[lesson.id] ?? Box} />
            <span>{name}</span>
          </button>
        ))}
        {stopped && (
          <span className="ll-stop" aria-label="Packet stopped">
            <X size={14} />
          </span>
        )}
      </div>
      <div className="ll-line ll-legend">
        {detail === undefined ? (
          <button type="button" onClick={() => inspect(0)}>
            <Play size={12} /> Walk through
          </button>
        ) : (
          <div className="ll-controls">
            <button
              type="button"
              aria-label="Previous node"
              disabled={detail === 0}
              onClick={() => inspect(detail - 1)}
            >
              <ChevronLeft size={14} />
            </button>
            <span>
              {detail + 1} / {stations.length}
            </span>
            <button
              type="button"
              onClick={() => inspect(detail === stations.length - 1 ? undefined : detail + 1)}
            >
              {detail === stations.length - 1 ? "Finish" : "Next node"} <ChevronRight size={14} />
            </button>
            <button type="button" aria-label="Close walkthrough" onClick={() => inspect(undefined)}>
              <X size={14} />
            </button>
          </div>
        )}
        <span>Offline · Synthetic data</span>
      </div>
      {detail !== undefined && (
        <p className="ll-explain" key={detail} role="status">
          <strong>{stations[detail][0]}</strong> {stations[detail][2]}
        </p>
      )}
    </div>
  );
}

export const scenarioIcons: Record<string, LucideIcon> = {
  connect: Terminal,
  "first-read": ShieldCheck,
  firewall: Network,
  dns: Globe2,
  fleet: RadioTower,
  wireguard: KeyRound,
  "safe-mode": RotateCcw,
  capacity: Activity,
  decision: Clock3,
  workflow: Box,
};
