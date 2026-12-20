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
      <path d={d} stroke="var(--spark)" strokeWidth="2.5" className="ax-pulse" />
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
                d="M25 35l17 12 -17 12M53 62h26"
                fill="none"
                strokeWidth="5"
                stroke="var(--spark)"
                strokeLinecap="round"
              />
            </g>
          ))}
          <g transform="translate(-10 30) scale(.7)">
            <SwitchBox x={166} y={110} />
          </g>
        </g>
      );
    case "knowledge-base":
    case "query-builder":
    case "result-explorer":
      return (
        <g transform="translate(203 43)">
          <Cable d="M-205 34l60 -30 54 27M76 46l44 22 75 -38" />
          {[3, 2, 1, 0].map((n) => (
            <g
              key={n}
              transform={`translate(${id === "result-explorer" ? n * 16 - 20 : 0} ${n * 23})`}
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
                {id === "knowledge-base" ? (
                  <path d="M12 12h24v10H12zM12 32h50M12 42h35M12 52h45" />
                ) : id === "query-builder" ? (
                  <path d="M15 16h47L43 38v15L32 60V38Z" />
                ) : (
                  <path d="M10 10h55v55H10Z M10 28h55M10 46h55M28 10v55M46 10v55" />
                )}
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
            <path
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
              transform="translate(0 1) scale(1 .7)"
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
                <circle r="51" fill="var(--enamel)" fillOpacity=".85" />
                <circle cy="-11" r="12" fill="none" strokeWidth="3" />
                <path d="M-21 22v-6a21 12 0 0 1 42 0v6" strokeWidth="3" fill="none" />
              </g>
            ))
          ) : id === "approval-center" ? (
            <>
              <path
                d="M0 -64L54 -45V-10Q55 40 0 66Q-55 40 -54 -10V-45Z"
                fill="var(--enamel)"
                strokeWidth="2"
              />
              <path d="M-23 -4L-6 13L23 -17" stroke="var(--spark)" strokeWidth="6" fill="none" />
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
              <path d="M0 -10V-24M9 4l12 6M-9 4l-12 6" stroke="var(--spark)" strokeWidth="4" />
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
          ].map(([x, y]) => (
            <g key={x} transform={`translate(${x} ${y})`}>
              <circle r="14" fill="var(--enamel)" stroke="currentColor" />
              <circle r="5" fill="var(--spark)" />
            </g>
          ))}
        </g>
      );
    case "hardware-explorer":
      return (
        <g transform="translate(-76 -6) scale(1.45)">
          <SwitchBox x={200} y={51} />
          <SwitchBox x={200} y={23} />
        </g>
      );
    case "parallel-execution":
    case "atlas":
      return (
        <>
          <Cable d="M0 88l90 45 100-50 105 53 99 -50M86 45l102 51 115 -58" />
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
      aria-hidden="true"
      viewBox="0 0 400 166"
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
