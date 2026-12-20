import { useId } from "react";

/** The outer orbit doubles as the progress indicator during a sync. */
export function SyncOrbit({ syncing }: { syncing: boolean }) {
  const id = useId();
  return (
    <svg
      aria-hidden="true"
      className="kb-orbit"
      data-syncing={syncing}
      viewBox="0 0 270 166"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <defs>
        <linearGradient id={id} x1="0" x2="1" y1="0" y2=".25">
          <stop stopColor="var(--sig)" />
          <stop offset=".52" stopColor="var(--chart-1)" />
          <stop offset="1" stopColor="var(--chart-3)" />
        </linearGradient>
        <linearGradient id={`${id}-side`}>
          <stop stopColor="var(--sig)" stopOpacity=".4" />
          <stop offset=".25" stopColor="var(--chart-1)" stopOpacity=".18" />
          <stop offset=".65" stopColor="var(--chart-3)" stopOpacity=".07" />
          <stop offset="1" stopColor="var(--chart-3)" stopOpacity=".45" />
        </linearGradient>
      </defs>
      <g stroke={`url(#${id})`}>
        <g transform="rotate(-17 143 84)">
          <ellipse cx="143" cy="84" rx="112" ry="43" opacity=".3" strokeDasharray="2 5" />
          <ellipse cx="143" cy="84" rx="101" ry="34" opacity=".45" />
          <path d="M42 84a101 34 0 0 1 173-24" strokeWidth="2" />
          <path d="m205 53 10 7-13 1" strokeWidth="2" />
        </g>
        <path
          opacity=".5"
          d="M4 86h48l28-28h41m53 39h28l25 25h45M0 105h38l26 26h46m107-68h26l24-24"
        />
        <ellipse cx="143" cy="121" rx="58" ry="20" opacity=".38" strokeDasharray="3 5" />
        {[96, 73, 50].map((y) => (
          <g key={y} transform={`translate(143 ${y})`}>
            <path d="M-42 0v17a42 15 0 0 0 84 0V0" fill="var(--surface-2)" />
            <path d="M-42 0v17a42 15 0 0 0 84 0V0" fill={`url(#${id}-side)`} />
            <ellipse rx="42" ry="15" fill="var(--surface-2)" />
            <ellipse rx="42" ry="15" fill={`url(#${id})`} fillOpacity=".2" />
            <path d="M-31 18l4 1.5m4 1.3 4 1" stroke="var(--sig)" strokeWidth="2.5" />
            <path d="M22 18v6m4-7v6m4-8v6m4-8v6" stroke="var(--chart-3)" opacity=".8" />
          </g>
        ))}
        <ellipse cx="143" cy="50" rx="34" ry="11" opacity=".6" />
        <path
          d="M124 50l17-6 18 5-17 6zM124 50v4l18 6 17-6v-5m-17 6v5"
          stroke="var(--sig)"
          strokeWidth="1.5"
        />
        <g transform="rotate(-17 143 84)">
          <path d="M244 84a101 34 0 0 1-173 24" strokeWidth="2" />
          <path d="m81 115-10-7 13-1" strokeWidth="2" />
          <ellipse
            className="kb-orbit-signal"
            cx="143"
            cy="84"
            rx="101"
            ry="34"
            pathLength="100"
            stroke="var(--sig)"
            strokeWidth="3"
            strokeDasharray="2 48"
          />
        </g>
      </g>
      <g fill="var(--sig)" className="kb-light">
        <circle cx="52" cy="86" r="2.6" />
        <circle cx="64" cy="131" r="2" />
        <circle cx="227" cy="122" r="2.6" fill="var(--chart-3)" />
        <circle cx="243" cy="63" r="2" fill="var(--chart-3)" />
      </g>
    </svg>
  );
}
