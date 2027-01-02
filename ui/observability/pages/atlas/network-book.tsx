import { useId } from "react";
import type { ReactNode } from "react";

// The page curves, printed circuits and stacked leaves share a centre fold.
const leaf = "M0 0 C-34 -40 -104 -23 -169 -61 L-117 -153 C-72 -128 -25 -140 0 -107Z";
const trace = "M-12 -20C-44 -49 -103 -36 -148 -64";
const track = "M-4 0H63L99 19H136L171 38H212";
const stars = Array.from({ length: 68 }, (_, i) => ({
  x: (i * 197) % 512,
  y: (i * i * 19 + 27 * i) % 278,
}));

export function NetworkBook({ topic, collection }: { topic: ReactNode; collection: ReactNode }) {
  const id = useId();
  const paint = (name: string) => `url(#${id}-${name})`;
  return (
    <svg
      viewBox="-36 -10 584 314"
      aria-hidden="true"
      className="kb-book"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <defs>
        {[-1, 1].map((side) => (
          <linearGradient
            key={side}
            color={side === 1 ? "var(--sig)" : "var(--chart-3)"}
            id={`${id}-paper${side}`}
            x1="0"
            x2="1"
            y1="0"
            y2=".65"
          >
            <stop stopColor="currentColor" stopOpacity=".4" />
            <stop offset=".45" stopColor="currentColor" stopOpacity=".1" />
            <stop offset=".9" stopColor="currentColor" stopOpacity=".28" />
            <stop offset="1" stopColor="currentColor" stopOpacity=".72" />
          </linearGradient>
        ))}
        <linearGradient id={`${id}-lid`} x1="0" x2="1" y1="0" y2="1">
          <stop stopColor="var(--sig)" stopOpacity=".85" />
          <stop offset=".46" stopColor="var(--chart-1)" stopOpacity=".45" />
          <stop offset="1" stopColor="var(--chart-3)" stopOpacity=".86" />
        </linearGradient>
        <linearGradient id={`${id}-beam`} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="var(--chart-1)" stopOpacity="0" />
          <stop offset="1" stopColor="var(--sig)" stopOpacity=".32" />
        </linearGradient>
        <pattern id={`${id}-grid`} width="65" height="34" patternUnits="userSpaceOnUse">
          <path
            d="M0 0L65 34M0 34L65 0"
            stroke="var(--chart-1)"
            strokeOpacity=".15"
            strokeWidth=".8"
          />
        </pattern>
      </defs>
      <rect x="0" y="0" width="512" height="294" fill={paint("grid")} />
      {stars.map(({ x, y }, i) => (
        <circle
          key={i}
          cx={x}
          cy={y}
          r={i % 7 === 0 ? 1.4 : 0.75}
          fill={i % 2 ? "var(--sig)" : "var(--chart-3)"}
          opacity={0.35 + (i % 5) * 0.12}
        />
      ))}
      <ellipse
        cx="256"
        cy="155"
        rx="211"
        ry="105"
        stroke="var(--chart-1)"
        strokeDasharray="1 7"
        opacity=".5"
      />
      {[-1, 1].map((side) => (
        <g
          key={side}
          transform={`translate(256 235) scale(${side} 1)`}
          color={side === 1 ? "var(--sig)" : "var(--chart-3)"}
          stroke="currentColor"
        >
          <g transform="translate(-256 -138)" strokeOpacity=".44">
            <path d={track} />
            <path d={track} transform="translate(-25 14)" />
            <path d="M0 114H40L79 92H123M0 132H49L79 115H138" />
            <path d={track} className="kb-packet" />
            <circle cx="63" cy="0" r="3" fill="currentColor" />
            <circle cx="79" cy="92" r="2" fill="currentColor" />
          </g>
          <path
            d="M1 22C-45 -16 -114 -9 -180 -40V-46L-122 -146L1 -98"
            fill="var(--kb-shadow)"
            strokeWidth="2"
          />
          <path d="M1 17C-45 -21 -114 -14 -180 -46" strokeWidth="1.5" />
          {[12, 9, 6, 3, 0].map((y) => (
            <path
              key={y}
              d={leaf}
              transform={`translate(0 ${y})`}
              fill="var(--kb-shadow)"
              strokeOpacity={y ? 0.65 : 1}
            />
          ))}
          <path d={leaf} fill={paint(`paper${side}`)} strokeWidth="1.3" />
          <path d="M-5 -7Q-29 -31 -84 -38M-6 -110L-6 -10M-157 -62L-110 -145" opacity=".64" />
          {Array.from({ length: 10 }, (_, i) => (
            <path
              key={i}
              d={trace}
              transform={`translate(0 ${-i * 8}) scale(${1 - i * 0.035} 1)`}
              strokeOpacity={i === 5 ? 0.09 : 0.4}
              strokeWidth={i === 8 ? 3 : 1}
              strokeDasharray={i % 3 === 0 ? "33 4 22 4 90" : "none"}
            />
          ))}
          <path d="M-42 -47L-27 -110V-160M-81 -79L-108 -103V-136" strokeDasharray="2 4" />
          <circle cx="-42" cy="-47" r="3.5" fill="currentColor" className="kb-light" />
          <circle cx="-81" cy="-79" r="2.5" fill="currentColor" />
        </g>
      ))}
      <path d="M256 130V235" stroke="var(--foreground)" opacity=".8" />
      <path d="M160 199l17 3 -13 40 -7 -10 -10 4Z" fill="var(--sig)" />
      <path d="M185 54L218 189Q256 211 294 189L327 54" fill={paint("beam")} />
      <ellipse
        cx="256"
        cy="184"
        rx="67"
        ry="26"
        stroke="var(--sig)"
        strokeDasharray="3 5"
        opacity=".8"
      />
      <g className="kb-router">
        <g stroke="var(--chart-1)" strokeWidth="1.5">
          <path d="M169 86L242 48L342 96V124L270 163L169 115Z" fill="var(--kb-shadow)" />
          <path d="M169 86L242 48L342 96L270 134Z" fill={paint("lid")} stroke="var(--kb-edge)" />
          <path d="M270 134L342 96V124L270 163Z" fill="var(--chart-3)" fillOpacity=".2" />
          <path d="M270 134V163M176 111L265 154" />
          <path d="M259 71L283 83L259 95L235 83Z" stroke="var(--kb-edge)" opacity=".35" />
          <path
            d="M242 88L263 98M263 98L261 91M263 98L249 99M267 89L246 79M246 79L249 86M246 79L260 78"
            stroke="var(--kb-edge)"
            strokeWidth="2.5"
          />
          {Array.from({ length: 5 }, (_, i) => (
            <g key={i} transform={`translate(${177 + 17 * i} ${95 + 8 * i}) skewY(25)`}>
              <rect
                width="13"
                height="12"
                rx="1"
                fill="var(--console)"
                stroke="var(--sig)"
                strokeWidth=".85"
              />
              <path d="M3 9V7M5 9V7M7 9V7M9 9V7" stroke="var(--warning)" strokeWidth=".7" />
              <path d="M1 15h4" stroke="var(--sig)" className="kb-light" />
            </g>
          ))}
          {Array.from({ length: 12 }, (_, i) => (
            <path key={i} d={`M${282 + i * 4.4} ${135 - i * 2.35}v11`} stroke="var(--chart-3)" />
          ))}
        </g>
      </g>
      {[-1, 1].map((side) => {
        return (
          <g
            key={side}
            transform={`translate(${256 + side * 119} ${side === 1 ? 73 : 63}) skewY(${-side * 16})`}
            color={side === 1 ? "var(--chart-3)" : "var(--sig)"}
          >
            <rect
              x="-20"
              y="-19"
              width="40"
              height="40"
              rx="9"
              stroke="currentColor"
              fill="var(--kb-shadow)"
            />
            <rect x="-20" y="-19" width="40" height="40" rx="9" fill={paint(`paper${-side}`)} />
            <g transform="translate(-12 -11)">{side === 1 ? collection : topic}</g>
          </g>
        );
      })}
    </svg>
  );
}
