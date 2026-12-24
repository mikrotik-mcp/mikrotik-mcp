import { useState } from "react";
import { ArrowRight, Check, CircleOff, CornerDownRight, Globe, Route, Server } from "lucide-react";
import type { LabGraph } from "../../../../src/automation/chr";
import type { analyzeFailure } from "../../../../src/automation/topology";

type Paths = ReturnType<typeof analyzeFailure>;

function Appliance({ exit }: { exit: boolean }) {
  return (
    <g strokeLinejoin="round">
      <path d="M-50 13 0 39 50 13 0-13Z" fill="currentColor" opacity=".14" />
      <path
        d="M-42 -5 0 16 42 -5 V9 L0 30 -42 9Z"
        fill="color-mix(in srgb,var(--chart-1) 9%,var(--card))"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path d="M0 16 42 -5 V9 L0 30Z" fill="currentColor" opacity=".16" />
      <path
        d="M-42 -5 0 -26 42 -5 0 16Z"
        fill="color-mix(in srgb,var(--chart-1) 15%,var(--card))"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path d="M-42 -5 0 -26 42 -5 0 16Z" fill="currentColor" opacity=".19" />
      <path d="M-30 -5 0 -20 30 -5 0 10Z" fill="none" stroke="currentColor" opacity=".4" />
      <g
        transform="translate(0 -5) scale(1 .64)"
        stroke="currentColor"
        strokeWidth="2.7"
        fill="none"
        strokeLinecap="round"
      >
        {exit ? <Globe x={-14} y={-14} size={28} /> : <path d="M-16 -5H10L5 -10M16 5H-10L-5 10" />}
      </g>
      {Array.from({ length: 6 }, (_, i) => (
        <path
          key={i}
          d={`M${-37 + i * 5.7} ${1 + i * 2.85}v4`}
          stroke="currentColor"
          opacity={i > 3 ? 0.45 : 1}
          strokeWidth="3"
        />
      ))}
      <path d="M9 18 31 7" stroke="currentColor" strokeWidth="3" strokeDasharray="3 3" />
    </g>
  );
}

export function PathMap({
  graph,
  paths,
  toggle,
}: {
  graph: LabGraph;
  paths: Paths;
  toggle: (name: string) => void;
}) {
  const [picked, pick] = useState("");
  const focus = paths.find((p) => p.source === picked) ?? paths[0];
  const { nodes, links, failed, exit } = graph;
  const order = [...nodes.filter((n) => n !== exit), exit];
  const count = nodes.length;
  // Avoid drawing links straight through intermediate routers on larger graphs.
  const radial =
    count > 5 ||
    (count > 2 && count !== 4 && links.some((link) => link.from === order[0] && link.to === exit));
  const radius = Math.max(190, count * 25);
  const height = radial ? radius * 2 + 165 : count === 5 ? 490 : 374;
  const width = radial ? radius * 2 + 190 : 640;
  function point(name: string) {
    const i = order.indexOf(name);
    if (radial) {
      const angle = (2 * Math.PI * i) / count;
      return {
        x: width / 2 - radius * Math.cos(angle),
        y: height / 2 - 12 - radius * Math.sin(angle),
      };
    }
    if (i === 0 || name === exit) return { x: i === 0 ? 94 : 546, y: height / 2 - 14 };
    return { x: 320, y: height / 2 - 14 + (i - (count - 1) / 2) * (count === 5 ? 148 : 178) };
  }
  const offline = new Set(failed);
  const onRoute = focus.after.path;
  const reachable = paths.filter((p) => p.after.state === "reached").length;
  return (
    <>
      <div className="lab-view">
        <div className="lab-canvas">
          <div className="lab-key">
            <span>Selected path</span>
            <span>Standby</span>
            <span>Down</span>
          </div>
          <svg
            viewBox={`0 0 ${width} ${height}`}
            role="group"
            aria-label="Toggle routers to simulate an outage"
          >
            {links.map(({ from, to }) => {
              const a = point(from),
                b = point(to),
                cut = offline.has(from) || offline.has(to);
              const live = onRoute.some((v, i) => v === from && onRoute[i + 1] === to);
              const dx = b.x - a.x,
                dy = b.y - a.y;
              const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
              return (
                <g
                  key={`${from}:${to}`}
                  className={cut ? "lab-cut" : live ? "lab-live" : "lab-spare"}
                >
                  <path
                    d={`M${a.x} ${a.y}L${b.x} ${b.y}`}
                    stroke="currentColor"
                    strokeWidth={live ? 3 : 2}
                    strokeDasharray={cut ? "6 7" : undefined}
                  />
                  {live && (
                    <path
                      className="lab-signal"
                      d={`M${a.x} ${a.y}L${b.x} ${b.y}`}
                      strokeWidth={4}
                      strokeDasharray="4 60"
                      strokeLinecap="round"
                    />
                  )}
                  <g transform={`translate(${a.x + dx * 0.5},${a.y + dy * 0.5})`}>
                    <circle r={10} fill="var(--card)" stroke="currentColor" />
                    <path
                      d={cut ? "M-3 -3L3 3M-3 3L3 -3" : "M-2 -4L2 0L-2 4"}
                      transform={cut ? undefined : `rotate(${angle})`}
                      stroke="currentColor"
                      strokeWidth={2}
                      fill="none"
                    />
                  </g>
                </g>
              );
            })}
            {nodes.map((name) => {
              const { x, y } = point(name);
              const down = offline.has(name);
              return (
                <g
                  key={name}
                  transform={`translate(${x},${y})`}
                  role="button"
                  tabIndex={0}
                  aria-label={`Toggle ${name} · ${down ? "down" : "up"}`}
                  aria-pressed={down}
                  className={`lab-router ${down ? "lab-cut" : onRoute.includes(name) ? "lab-live" : "lab-idle"}`}
                  onClick={() => toggle(name)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      toggle(name);
                    }
                  }}
                >
                  <title>
                    {name} · {down ? "Restore" : "Simulate outage"}
                  </title>
                  <rect x={-64} y={-45} width={128} height={118} rx={14} fill="transparent" />
                  <Appliance exit={name === exit} />
                  <text
                    y={57}
                    textAnchor="middle"
                    fill="var(--foreground)"
                    fontSize={16}
                    fontWeight={650}
                  >
                    {name.length > 12 ? `${name.slice(0, 11)}…` : name}
                  </text>
                  {down && (
                    <g transform="translate(38 -21)">
                      <circle r={12} fill="var(--card)" stroke="currentColor" strokeWidth={2} />
                      <path d="M-4 -4L4 4M-4 4L4 -4" stroke="currentColor" strokeWidth={2.5} />
                    </g>
                  )}
                </g>
              );
            })}
          </svg>
          <div className="lab-toggles">
            {nodes.map((n) => (
              <button key={n} aria-pressed={offline.has(n)} onClick={() => toggle(n)}>
                {offline.has(n) ? <CircleOff /> : <Check />}
                {n}
              </button>
            ))}
          </div>
        </div>
        <aside className="lab-inspect">
          <div className="studio-line">
            <b>
              <Route size={17} />
              Route inspector
            </b>
            <span className="studio-mono">
              {reachable}/{count} reach exit
            </span>
          </div>
          <div className="lab-source">
            {nodes.map((n) => (
              <button key={n} aria-pressed={focus.source === n} onClick={() => pick(n)}>
                {n}
              </button>
            ))}
          </div>
          <div aria-live="polite">
            <div className="studio-kicker">Baseline</div>
            <div className="lab-inline">
              {focus.before.path.map((n, i) => (
                <span key={i}>
                  {i > 0 && <ArrowRight size={13} />}
                  {n}
                </span>
              ))}
            </div>
            <div className="studio-kicker">After outage</div>
            <ol className="lab-hops">
              {onRoute.map((n, i) => (
                <li key={i} data-down={offline.has(n)}>
                  {offline.has(n) ? <CircleOff /> : n === exit ? <Globe /> : <Server />}
                  <b>{n}</b>
                  <small>
                    {offline.has(n)
                      ? "Offline"
                      : n === exit
                        ? "Exit"
                        : i === 0
                          ? "Source"
                          : `Hop ${i}`}
                  </small>
                </li>
              ))}
            </ol>
            <div className="lab-outcome" data-ok={focus.after.state === "reached"}>
              <CornerDownRight size={16} />
              {focus.after.state} · {focus.changed ? "path changed" : "unchanged"}
            </div>
          </div>
        </aside>
      </div>
      <div className="lab-table">
        <div className="studio-line">
          <h3>Path comparison</h3>
          <span>
            {paths.filter((p) => p.changed).length} of {count} changed
          </span>
        </div>
        <div className="lab-row studio-kicker">
          <span>Source</span>
          <span>Baseline</span>
          <span>After outage</span>
          <span>Result</span>
        </div>
        {paths.map((p) => (
          <button
            key={p.source}
            className="lab-row"
            aria-pressed={p === focus}
            onClick={() => pick(p.source)}
          >
            <b>{p.source}</b>
            <span>{p.before.path.join(" → ")}</span>
            <span>{p.after.path.join(" → ")}</span>
            <strong data-ok={p.after.state === "reached"}>{p.after.state}</strong>
          </button>
        ))}
      </div>
    </>
  );
}
