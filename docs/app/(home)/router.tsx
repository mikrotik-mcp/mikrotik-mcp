import s from "./home.module.css";

const ports = [0, 1, 2, 3, 4];

export function Router() {
  return (
    <svg viewBox="0 0 640 480" className={s.router} aria-hidden="true">
      <defs>
        <linearGradient id="lid" x2="1" y2="1">
          <stop stopColor="#ffffff" />
          <stop offset="1" stopColor="#c9dddf" />
        </linearGradient>
        <linearGradient id="front">
          <stop stopColor="#aec7cb" />
          <stop offset=".75" stopColor="#eef5f2" />
          <stop offset="1" stopColor="#abc1c6" />
        </linearGradient>
        <pattern id="vents" width="7" height="6" patternUnits="userSpaceOnUse">
          <path d="M1 2h3" stroke="#69868a" strokeWidth="2" strokeLinecap="round" />
        </pattern>
        <pattern id="dots" width="14" height="14" patternUnits="userSpaceOnUse">
          <circle cx="7" cy="7" r="1" fill="currentColor" opacity=".22" />
        </pattern>
        <path
          id="pathA"
          d="M155 290 C38 355 40 410 200 410 S486 480 573 355 S442 147 527 92 L703 -20"
        />
        <path id="pathB" d="M216 302 C87 418 322 468 507 354 S555 273 704 270" />
      </defs>
      <rect width="640" height="480" fill="url(#dots)" className={s.dots} />
      <g fill="none" stroke="currentColor" className={s.terrain}>
        {Array.from({ length: 48 }, (_, i) => (
          <path
            key={i}
            d={`M-180 ${390 + i * 4} C15 ${450 + i * 3} -12 ${50 + i * 7} 210 ${140 + i * 6} S430 ${455 + i * 4} 724 ${-100 + i * 9}`}
          />
        ))}
      </g>
      <g fill="none" stroke="currentColor" strokeDasharray="3 5" opacity=".55">
        <path d="M118 160v108m310-48v110m128-210v110M246 60v115" />
      </g>
      {["A", "B"].map((name, i) => (
        <g key={name} className={i ? s.lineB : s.lineA}>
          <g fill="none" stroke="currentColor">
            <use href={`#path${name}`} strokeWidth="10" opacity=".18" />
            <use href={`#path${name}`} strokeWidth="2" />
            <use href={`#path${name}`} className={s.packet} strokeWidth="5" strokeLinecap="round" />
          </g>
          <g transform={i ? "translate(526 342)" : "translate(92 392)"}>
            <circle r="23" fill="white" />
            <circle r="20" fill="currentColor" />
            <text y="6" textAnchor="middle" fill="white" fontSize="18" fontWeight="700">
              {name}
            </text>
          </g>
        </g>
      ))}
      <g className={s.hardware}>
        <g transform="translate(118 252) skewY(11)">
          <rect width="310" height="78" rx="6" fill="url(#front)" />
          <path d="M310 4l128-125v72L310 76" fill="#758f98" />
          <path d="M0 0l128-125h310L310 0Z" fill="#dbe9e7" />
          <path d="M10 -6l118-113h295L305 -6Z" fill="#176963" stroke="#64c8ae" strokeWidth="3" />
          <g transform="matrix(1 0 1 -0.97 20 -10)">
            {ports.map((i) => (
              <g key={i} transform={`translate(${i * 54} 0)`}>
                <path
                  d="M0 0v34l14 14v56M5 0v31l14 14v59M10 0v29l15 15v60"
                  fill="none"
                  stroke="#64b39c"
                  strokeWidth="1.6"
                />
                <rect x="28" y="68" width="19" height="24" fill="#113239" rx="2" />
                <circle cx="34" cy="50" r="4" fill="#e4b46c" />
              </g>
            ))}
            <rect
              x="100"
              y="30"
              width="70"
              height="65"
              fill="#19313c"
              stroke="#d7cc99"
              strokeWidth="6"
              strokeDasharray="2 3"
            />
          </g>
          {ports.map((i) => (
            <g key={i} transform={`translate(${12 + i * 59} 14)`}>
              <rect width="50" height="42" rx="3" fill="#84979b" stroke="white" strokeWidth="2" />
              <path d="M4 5h42v26H34v6H16v-6H4Z" fill="#0b222a" />
              <path d="M11 9h30" stroke="#d7ab65" strokeDasharray="2 2" strokeWidth="6" />
              <rect
                x="2"
                y="34"
                width="9"
                height="5"
                className={i === 0 ? s.ledA : i === 1 ? s.ledB : undefined}
                fill="#50666a"
              />
              <text x="25" y="56" fill="#364b51" fontSize="9" textAnchor="middle">
                {i + 1}
              </text>
            </g>
          ))}
          <rect
            width="88"
            height="38"
            transform="translate(329 -3) skewY(-44)"
            fill="url(#vents)"
          />
        </g>
        <g className={s.cover}>
          <g transform="translate(118 155) skewY(11)">
            <rect width="310" height="23" rx="5" fill="url(#front)" />
            <path d="M310 1l128-125v21L310 21" fill="#89a2ad" />
            <g transform="matrix(1 0 1.024 -1 0 1)">
              <rect width="310" height="125" rx="5" fill="url(#lid)" />
              <rect x="14" y="12" width="57" height="100" fill="url(#vents)" />
              <rect x="239" y="12" width="57" height="100" fill="url(#vents)" />
              <g transform="translate(116 102) scale(.31 -.31)">
                <rect width="256" height="256" rx="64" fill="#f2653d" />
                <path
                  d="M72 176V82L128 138L184 82V140"
                  stroke="white"
                  strokeWidth="18"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  fill="none"
                />
                <circle cx="184" cy="176" r="10" fill="white" />
              </g>
              {ports.map((i) => (
                <circle
                  key={i}
                  cx={115 + 20 * i}
                  cy="11"
                  r="3"
                  className={i === 0 ? s.ledA : i === 1 ? s.ledB : undefined}
                  fill="#92abad"
                />
              ))}
            </g>
          </g>
        </g>
      </g>
      <g fill="currentColor" fontSize="14" fontWeight="600">
        <path
          d="M24 99h56l36 57M435 92l46-39h64"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
        />
        <text x="24" y="89">
          MCP
        </text>
        <text x="481" y="43">
          RouterOS
        </text>
      </g>
    </svg>
  );
}
