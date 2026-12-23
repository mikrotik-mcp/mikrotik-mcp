import s from "./journey.module.css";

const ports = [0, 1, 2, 3, 4];
const top = "matrix(1 .32 .84 -.57 156 302)";
const front = "matrix(1 .32 0 1 156 302)";
const side = "matrix(.84 -.57 0 1 516 417.2)";
const wave =
  "M200 265l28 -8 21 3 21 -12 23 5 19 -31 17 26 19 -6 22 5 30 -9 18 -56 15 44 19 -5 16 24 24 -7 26 -18 13 -49 17 45 16 -14 14 29 28 -12 32 -10";

// Keep each fibre attached to its socket as the chassis separates from the board.
function Fibres() {
  return (
    <g fill="none" strokeLinecap="round">
      {ports.map((i) => {
        const d = `M${206 + i * 65} ${354 + i * 20.8} l-68 46 C${60 + i * 50} ${452 + i * 35} ${-80 + i * 75} ${324 + i * 78} -240 ${500 + i * 68}`;
        return (
          <g key={i} stroke={i === 0 ? "var(--copper)" : "var(--beam)"}>
            <path d={d} opacity=".14" strokeWidth="12" filter="url(#soft)" />
            <path d={d} opacity=".46" strokeWidth="1.6" />
            <path
              d={d}
              data-link=""
              strokeWidth="3"
              strokeDasharray="32 239"
              strokeDashoffset={i * 32}
            />
          </g>
        );
      })}
    </g>
  );
}

export function Signal() {
  return (
    <div className={s.art} aria-hidden="true">
      <svg viewBox="0 0 840 720" className={s.scene} fill="none" strokeLinejoin="round">
        <defs>
          <linearGradient id="titanium" x1="0" x2="1" y1="0" y2="1">
            <stop stopColor="#0d222b" />
            <stop offset=".23" stopColor="#1c343f" />
            <stop offset=".65" stopColor="#39535c" />
            <stop offset="1" stopColor="#142935" />
          </linearGradient>
          <linearGradient id="rim">
            <stop stopColor="#89fff2" />
            <stop offset=".3" stopColor="#205760" />
            <stop offset=".72" stopColor="#509d9e" />
            <stop offset="1" stopColor="#c6fffa" />
          </linearGradient>
          <linearGradient id="hologram" x2="0" y2="1">
            <stop stopColor="#51f8eb" stopOpacity=".02" />
            <stop offset="1" stopColor="#51f8eb" stopOpacity=".68" />
          </linearGradient>
          <pattern id="metal" width="4" height="4" patternUnits="userSpaceOnUse">
            <path d="M0 0h4" stroke="white" opacity=".12" />
          </pattern>
          <pattern id="vents" width="10" height="9" patternUnits="userSpaceOnUse">
            <rect width="7" height="5" rx="2" fill="#030f16" stroke="#698086" strokeWidth=".6" />
          </pattern>
          <pattern id="grid" width="42" height="30" patternUnits="userSpaceOnUse">
            <path d="M0 0H42V30" stroke="#4da9a9" opacity=".35" />
          </pattern>
          <filter id="soft" x="-80%" y="-80%" width="260%" height="260%">
            <feGaussianBlur stdDeviation="6" />
          </filter>
          <g id="terminal">
            <rect width="55" height="42" rx="4" fill="#041016" stroke="#71878d" strokeWidth="2" />
            <path d="M6 6h43v23H36v7H19v-7H6Z" fill="#020508" stroke="#526468" />
            <path d="M12 12h32" stroke="#e0b172" strokeDasharray="2 2" strokeWidth="8" />
            <rect x="3" y="34" width="9" height="4" rx="1" fill="#7cf9ca" />
          </g>
          <g id="mark">
            <path
              d="M0 0v60l40-40 40 40V18"
              stroke="currentColor"
              strokeWidth="10"
              strokeLinecap="round"
            />
            <circle cx="80" cy="0" r="6" fill="currentColor" />
          </g>
        </defs>

        <g transform="translate(420 360) scale(1 .59) rotate(-17)" stroke="var(--beam)">
          <g data-orbit="">
            <circle r="364" opacity=".38" strokeDasharray="2 13" strokeWidth="5" />
            <circle r="390" opacity=".24" strokeDasharray="142 32 6 54" />
            <circle r="447" opacity=".18" />
            <circle r="480" opacity=".14" strokeDasharray="4 32" strokeWidth="9" />
            {[23, 142, 215, 342].map((angle) => (
              <g key={angle} transform={`rotate(${angle}) translate(390 0)`}>
                <circle r="13" opacity=".4" />
                <circle r="5" fill="var(--beam)" />
              </g>
            ))}
          </g>
        </g>
        <g stroke="var(--beam)" opacity=".55">
          {Array.from({ length: 28 }, (_, i) => (
            <path
              key={i}
              strokeWidth=".75"
              d={`M450 310 C${850 + i * 6} ${480 - i * 7} ${710 - i * 3} ${12 + i * 5} 1060 ${100 + i * 9}`}
            />
          ))}
        </g>
        <g data-base="">
          <path
            d="M148 398l372 120 175-118-380-117Z"
            fill="#58e8ef"
            opacity=".16"
            filter="url(#soft)"
          />
          <g transform={side}>
            <rect width="194" height="78" rx="5" fill="#071720" stroke="#43818a" />
            <rect x="20" y="20" width="153" height="42" fill="url(#vents)" />
          </g>
          <g transform={front}>
            <rect width="360" height="78" rx="5" fill="url(#titanium)" stroke="#49797e" />
            <rect width="360" height="78" rx="5" fill="#030f16" opacity=".6" />
            {ports.map((i) => (
              <g key={i} transform={`translate(${22 + i * 65} 15)`}>
                <use href="#terminal" />
                <text x="27" y="56" fontSize="11" fill="#a2c3cc" textAnchor="middle">
                  {i + 1}
                </text>
              </g>
            ))}
          </g>
          <g transform={top}>
            <rect
              width="360"
              height="194"
              rx="5"
              fill="#06151d"
              stroke="url(#rim)"
              strokeWidth="2"
            />
            <rect x="12" y="10" width="336" height="174" rx="4" stroke="#285259" />
          </g>
          <Fibres />
        </g>

        <g data-posts="" opacity="0" stroke="var(--beam)" strokeDasharray="4 5">
          <path d="M174 165v226M515 268v236M659 162v226M320 58v226" />
        </g>
        <g data-board="">
          <g transform={top}>
            <rect
              x="7"
              y="6"
              width="346"
              height="182"
              rx="6"
              fill="#083539"
              stroke="#88ffee"
              strokeWidth="3"
            />
            {Array.from({ length: 12 }, (_, i) => (
              <g key={i} transform={i >= 6 ? "translate(360 194) rotate(180)" : undefined}>
                <path
                  d={`M18 ${23 + 23 * (i % 6)}h72l38 ${52 - 15 * (i % 6)}h30`}
                  pathLength="1"
                  data-trace=""
                  stroke="var(--beam)"
                  strokeWidth="2"
                  strokeDasharray="1"
                />
                <rect
                  x="29"
                  y={15 + 23 * (i % 6)}
                  width="32"
                  height="14"
                  rx="2"
                  fill="#08171b"
                  stroke="#5b938a"
                />
                <circle cx="78" cy={23 + 23 * (i % 6)} r="3" fill="var(--copper)" />
              </g>
            ))}
            <rect
              x="139"
              y="54"
              width="82"
              height="86"
              fill="#0c1a21"
              stroke="#dfae71"
              strokeDasharray="3 3"
              strokeWidth="8"
            />
            <g data-scan="" opacity="0">
              <path d="M0 10v174" stroke="var(--beam)" strokeWidth="20" filter="url(#soft)" />
              <path d="M0 10v174" stroke="white" strokeWidth="2" />
            </g>
            <g data-chip="" opacity="0">
              <rect x="145" y="60" width="70" height="74" fill="var(--beam)" filter="url(#soft)" />
              <rect x="145" y="60" width="70" height="74" fill="#15373b" stroke="var(--beam)" />
              <text
                transform="translate(180 89) scale(1 -1)"
                fill="var(--beam)"
                textAnchor="middle"
                fontSize="22"
              >
                SSH
              </text>
            </g>
          </g>
        </g>
        <g data-casing="">
          <g transform={front}>
            <rect y="-9" width="360" height="10" fill="#15232c" stroke="url(#rim)" />
          </g>
          <g transform={side}>
            <rect y="-9" width="194" height="10" fill="#263e4d" stroke="#537880" />
          </g>
          <g transform="matrix(1 .32 .84 -.57 156 293)">
            <rect
              width="360"
              height="194"
              rx="5"
              fill="url(#titanium)"
              stroke="url(#rim)"
              strokeWidth="2"
            />
            <rect width="360" height="194" rx="5" fill="url(#metal)" />
            {[20, 278].map((x) => (
              <rect key={x} x={x} y="32" width="62" height="134" fill="url(#vents)" />
            ))}
            <g transform="translate(140 73)">
              <use href="#mark" filter="url(#soft)" />
              <use href="#mark" />
            </g>
            {ports.map((i) => (
              <rect
                key={i}
                x={124 + i * 26}
                y="14"
                width="8"
                height="6"
                rx="2"
                fill={i ? "var(--beam)" : "var(--copper)"}
              />
            ))}
          </g>
        </g>
        <g data-label="" fontSize="15" fill="currentColor" letterSpacing="2">
          <path
            d="M264 223l-69-81h-98M606 401l60 72h116"
            fill="none"
            stroke="currentColor"
            opacity=".65"
          />
          <circle cx="264" cy="223" r="4" />
          <circle cx="606" cy="401" r="4" />
          <text x="97" y="130">
            RouterOS
          </text>
          <text x="666" y="497">
            MCP
          </text>
        </g>
        <path data-projection="" opacity="0" d="M173 286h494L420 384Z" fill="url(#hologram)" />
        <g data-scope="" opacity="0">
          <rect
            x="173"
            y="76"
            width="494"
            height="210"
            rx="12"
            fill="#04171d"
            stroke="var(--beam)"
          />
          <rect x="187" y="88" width="464" height="186" fill="url(#grid)" />
          <path
            data-graph=""
            d={wave}
            stroke="var(--beam)"
            pathLength="1"
            strokeDasharray="1"
            strokeWidth="3"
          />
          <g data-rate="" fill="currentColor">
            <text x="199" y="118" fontSize="15" letterSpacing="2">
              ether1 / RX
            </text>
            <text x="196" y="174" fontSize="41">
              82.4 Mb/s
            </text>
            <text x="637" y="118" textAnchor="end" fontSize="14" fill="#b9c9cc">
              SAMPLE
            </text>
            <circle cx="638" cy="214" r="6" fill="var(--copper)" />
          </g>
        </g>
      </svg>
    </div>
  );
}
