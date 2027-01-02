import { useId } from "react";
import type { AtlasId } from "../../routing/atlas-pages";

// All drawings use the same 2:1 projection so cables meet the equipment at its ports.
function SwitchBox({ x, y, ports = 6 }: { x: number; y: number; ports?: number }) {
  return (
    <g transform={`translate(${x} ${y})`} stroke="currentColor" strokeLinejoin="round">
      <path d="M-70 0V22L14 64L70 36V14Z" fill="var(--tint)" />
      <path d="M14 42V64L70 36V14" fill="currentColor" fillOpacity=".15" />
      <path d="M-70 0L-14 -28L70 14L14 42Z" fill="var(--enamel)" />
      <path d="M-55 0L-14 -20L55 14L14 34Z" fill="none" strokeOpacity=".4" />
      {Array.from({ length: ports }, (_, i) => (
        <path
          key={i}
          d="M0 0h8v9H0zM1 6h6"
          transform={`translate(${-62 + i * 11} ${10 + i * 5.5}) skewY(26.56)`}
          fill="var(--console)"
        />
      ))}
      {Array.from({ length: 6 }, (_, i) => (
        <path key={i} d="M0 0v9" transform={`translate(${29 + i * 6} ${41 - i * 3})`} />
      ))}
      <path d="M-14 -7l26 13m-33 -9L5 10m-33 -9l26 13" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="61" cy="27" r="2" fill="var(--spark)" />
    </g>
  );
}
function Cable({ d }: { d: string }) {
  return (
    <g fill="none" strokeLinecap="round">
      <path d={d} stroke="currentColor" opacity=".58" />
      <path d={d} stroke="var(--spark)" strokeWidth="2.5" pathLength={100} className="ax-pulse" />
    </g>
  );
}
function Scene({ id }: { id: AtlasId | "atlas" }) {
  switch (id) {
    case "command-explorer":
      return (
        <g>
          <Cable d="M0 124l66 -33 32 16 39 -19M256 64l36 -18 50 25 58 -29M230 125l58 29 106 -53" />
          {[0, 1, 2].map((n) => (
            <g key={n} transform={`translate(${160 + n * 22} ${51 - n * 11}) skewY(20)`}>
              <rect
                width="118"
                height="83"
                rx="8"
                fill={n === 2 ? "var(--enamel)" : "var(--tint)"}
                stroke="currentColor"
              />
              <path d="M0 17H118" stroke="currentColor" />
              {[10, 18, 26].map((x) => (
                <circle key={x} cx={x} cy="9" r="2" fill="currentColor" />
              ))}
              <path
                d="M25 35l17 12 -17 12"
                fill="none"
                strokeWidth="5"
                stroke="var(--spark)"
                strokeLinecap="round"
              />
              {n === 2 && (
                <g stroke="var(--spark)" strokeLinecap="round" strokeWidth="4">
                  <path className="ax-type" pathLength={1} d="M55 48h36" />
                  <path className="ax-caret" d="M99 40v16" />
                </g>
              )}
            </g>
          ))}
          <g transform="translate(-10 30) scale(.7)">
            <SwitchBox x={166} y={110} />
          </g>
        </g>
      );
    case "knowledge-base":
      return (
        <g transform="translate(200 80)" stroke="currentColor" strokeLinejoin="round">
          <Cable d="M-200 -40l60 30h65M85 22h66l48 -24M0 50v20l48 24" />
          <path fill="var(--tint)" d="M-98 -51H98V58H26L0 70L-26 58H-98Z" />
          {[-1, 1].map((side) => (
            <g key={side} transform={`scale(${side} 1)`}>
              <g className="ax-leaf">
                <path fill="var(--enamel)" d="M0 -46Q24 -68 90 -58V48Q28 40 0 62Z" />
                <path
                  stroke="var(--spark)"
                  fill="none"
                  strokeWidth="2"
                  d="M15 -24Q29 -38 73 -33M15 -5Q29 -19 73 -14M15 14Q29 0 73 5M15 33Q29 19 61 24"
                />
              </g>
              <circle cx="140" cy="-10" r="4" fill="var(--spark)" />
            </g>
          ))}
        </g>
      );
    case "query-builder":
      return (
        <g stroke="currentColor">
          <Cable d="M18 82H382" />
          {[0, 1, 2].map((n) => (
            <g key={n} transform={`translate(${84 + n * 116} 82)`}>
              <g
                className="ax-block"
                style={{ "--offset": `${(n - 1) * 25}px` } as React.CSSProperties}
              >
                <rect x="-42" y="-38" width="84" height="76" rx="14" fill="var(--enamel)" />
                <path
                  stroke="var(--spark)"
                  strokeWidth="3"
                  strokeLinejoin="round"
                  fill="none"
                  d={
                    [
                      "M-22 -15h44M-22 0h44M-22 15h44",
                      "M-22 -18h44L5 2v13l-10 5V2Z",
                      "M-20 -20h40v40h-40zM-20 -6h40M-6 -6v26",
                    ][n]
                  }
                />
                {[-42, 42].map((x) => (
                  <circle key={x} cx={x} r="4" fill="var(--spark)" />
                ))}
              </g>
            </g>
          ))}
        </g>
      );
    case "result-explorer":
      return (
        <g transform="translate(203 43)">
          <Cable d="M-205 34l60 -30 54 27M76 46l44 22 75 -38" />
          {[3, 2, 1, 0].map((n) => (
            <g key={n} transform={`translate(${n * 16 - 20} ${n * 23})`}>
              <g
                className="ax-unfold"
                style={
                  {
                    "--dx": `${(1 - n) * 15}px`,
                    "--dy": `${(1 - n) * 18}px`,
                  } as React.CSSProperties
                }
              >
                <path
                  d="M-86 0L0 -41L86 0L0 41Z"
                  stroke="currentColor"
                  fill="var(--enamel)"
                  strokeLinejoin="round"
                />
                <g
                  transform="matrix(.92 .44 -.92 .44 0 -33)"
                  fill="none"
                  stroke="var(--spark)"
                  strokeWidth="2"
                >
                  <path d="M10 10h55v55H10Z M10 28h55M10 46h55M28 10v55M46 10v55" />
                </g>
              </g>
            </g>
          ))}
        </g>
      );
    case "the-dude":
    case "password-rotation":
    case "upgrade-analyzer":
      return (
        <g transform="translate(212 82)">
          {[30, 50, 69, 79].map((r) => (
            <circle
              key={r}
              r={r}
              fill="none"
              stroke="currentColor"
              opacity=".55"
              strokeDasharray={r === 79 ? "1 5" : undefined}
            />
          ))}
          {id === "the-dude" ? (
            <>
              <path d="M-98 0H98M0-82V82" stroke="currentColor" opacity=".5" />
              <path
                className="ax-trace"
                d="M-38 30L22 -33L52 17L8 21Z"
                pathLength={1}
                stroke="var(--spark)"
                fill="none"
                strokeWidth="2"
              />
              <path
                className="ax-sweep"
                d="M0 0L-50-50A70 70 0 0 1 43-55Z"
                fill="var(--enamel)"
                opacity=".7"
              />
              {[
                [-38, 30],
                [22, -33],
                [52, 17],
                [8, 21],
              ].map(([x, y]) => (
                <circle key={x} cx={x} cy={y} r={4} fill="var(--spark)" />
              ))}
            </>
          ) : (
            <g>
              {id === "upgrade-analyzer" && (
                <path
                  className="ax-scanline"
                  stroke="var(--spark)"
                  strokeWidth={2}
                  d="M-58 -48H58"
                />
              )}
              <path
                className={id === "password-rotation" ? "ax-rotate" : undefined}
                stroke="var(--spark)"
                strokeWidth="5"
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
                d={
                  id === "password-rotation"
                    ? "M-15 -13a21 21 0 0 1 34 3l2 5m0-14v14h-14M15 13a21 21 0 0 1-34-3l-2-5m0 14V5h14"
                    : "M0 19v-38m-16 16l16-16 16 16"
                }
              />
              {id === "password-rotation" && (
                <g className="ax-rotate" stroke="var(--spark)" fill="none" strokeWidth={3}>
                  <circle r="7" cx="-7" />
                  <path d="M0 0h14m-4 0v5m4 -5v4" />
                </g>
              )}
            </g>
          )}
          <Cable d="M-215 49l61 -30h62M86 -11h40l50 -25" />
        </g>
      );
    case "video-library":
      return (
        <g transform="translate(204 82)">
          {Array.from({ length: 49 }, (_, i) => (
            <path
              key={i}
              d={`M${(i - 24) * 7} 0v${10 + Math.abs(Math.sin(i * 1.41) * Math.cos(i * 0.21)) * 72}`}
              className="ax-wave"
              style={{ animationDelay: `${(i % 9) * 30}ms` }}
              strokeWidth="3"
              stroke="currentColor"
              strokeLinecap="round"
            />
          ))}
          <circle r="48" stroke="currentColor" fill="var(--enamel)" />
          <path d="M-11 -20L22 0L-11 20Z" fill="var(--spark)" />
        </g>
      );
    case "four-eyes-review":
    case "approval-center":
    case "credential-vault":
      return (
        <g transform="translate(211 81)" stroke="currentColor">
          <Cable d="M-211 -30l82 41h93M46 14h79l53-27" />
          {id === "four-eyes-review" ? (
            [-46, 46].map((x) => (
              <g key={x} transform={`translate(${x} 0)`}>
                <g className="ax-review" style={{ animationDelay: x > 0 ? "270ms" : "0ms" }}>
                  <circle r="51" fill="var(--enamel)" fillOpacity=".85" />
                  <circle cy="-11" r="12" fill="none" strokeWidth="3" />
                  <path d="M-21 22v-6a21 12 0 0 1 42 0v6" strokeWidth="3" fill="none" />
                </g>
              </g>
            ))
          ) : id === "approval-center" ? (
            <>
              <path
                d="M0 -64L54 -45V-10Q55 40 0 66Q-55 40 -54 -10V-45Z"
                fill="var(--enamel)"
                strokeWidth="2"
              />
              <path
                className="ax-trace"
                pathLength={1}
                d="M-23 -4L-6 13L23 -17"
                stroke="var(--spark)"
                strokeWidth="6"
                fill="none"
              />
            </>
          ) : (
            <>
              <rect x="-60" y="-60" width="120" height="120" fill="var(--enamel)" rx="16" />
              <rect x="-49" y="-49" width="98" height="98" rx="8" fill="var(--console)" />
              {[36, 27, 9].map((r) => (
                <circle
                  key={r}
                  r={r}
                  strokeDasharray={r === 27 ? "2 5" : undefined}
                  strokeWidth="3"
                  fill="none"
                />
              ))}
              <g className="ax-lock">
                <path d="M0 -10V-24M9 4l12 6M-9 4l-12 6" stroke="var(--spark)" strokeWidth="4" />
              </g>
            </>
          )}
        </g>
      );
    case "version-intelligence":
      return (
        <g transform="translate(0 6)">
          <Cable d="M0 126L90 81H285L400 24M89 81L170 40H290M165 81L234 115H305" />
          {[
            [90, 81],
            [165, 81],
            [170, 40],
            [290, 40],
            [305, 115],
            [285, 81],
          ].map(([x, y], i) => (
            <g key={x} transform={`translate(${x} ${y})`}>
              <g className="ax-version" style={{ animationDelay: `${i * 85}ms` }}>
                <circle r="14" fill="var(--enamel)" stroke="currentColor" />
                <circle r="5" fill="var(--spark)" />
              </g>
            </g>
          ))}
        </g>
      );
    case "hardware-explorer":
      return (
        <g transform="translate(-55 18) scale(1.275)">
          <g className="ax-board-bottom">
            <SwitchBox x={200} y={51} />
          </g>
          <g className="ax-board-top">
            <SwitchBox x={200} y={23} />
          </g>
        </g>
      );
    case "parallel-execution":
    case "atlas":
      return (
        <>
          {["M195 88L86 45", "M195 88L307 39", "M195 88L89 134", "M195 88L303 134"].map((path) => (
            <Cable key={path} d={path} />
          ))}
          <g transform="scale(.6)">
            <SwitchBox x={146} y={64} />
            <SwitchBox x={512} y={51} />
            <SwitchBox x={148} y={205} />
            <SwitchBox x={505} y={201} />
          </g>
          <SwitchBox x={195} y={60} />
        </>
      );
  }
}
export function Illustration({ id }: { id: AtlasId | "atlas" }) {
  const key = useId();
  return (
    <svg
      className="ax-art"
      data-scene={id}
      aria-hidden="true"
      viewBox="-24 -26 448 218"
      style={{ "--enamel": `url(#${key})` } as React.CSSProperties}
    >
      <defs>
        <linearGradient id={key} x1="0" x2="1" y1="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".95" />
          <stop offset=".48" stopColor="color-mix(in srgb, currentColor 28%, var(--console))" />
          <stop offset="1" stopColor="var(--console)" />
        </linearGradient>
      </defs>
      <Scene id={id} />
    </svg>
  );
}
