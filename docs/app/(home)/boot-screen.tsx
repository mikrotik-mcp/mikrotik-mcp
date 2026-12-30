import { bonds, markPath } from "./engraving";
import s from "./boot.module.css";

export function BootScreen() {
  return (
    <div
      data-boot="pending"
      className={s.screen}
      role="status"
      aria-label="Loading MikroTik MCP&hellip;"
    >
      <div className={s.core} aria-hidden="true">
        <svg viewBox="-144 0 800 512" fill="none" stroke="currentColor">
          {[0, 1].map((side) => (
            <g key={side} transform={side ? "translate(512 0) scale(-1 1)" : undefined}>
              {bonds.map(({ path, x, y }, i) => (
                <g key={path}>
                  <path d={path} opacity=".16" />
                  <path
                    className={s.pulse}
                    d={path}
                    pathLength="100"
                    style={{ animationDelay: `${300 + Math.abs(i - 3) * 42 + side * 25}ms` }}
                  />
                  <circle cx={x} cy={y} r="2" fill="currentColor" stroke="none" />
                </g>
              ))}
            </g>
          ))}
          <g strokeLinecap="round" strokeLinejoin="round">
            <path className={s.mark} d={markPath} pathLength="100" strokeWidth="22" />
            <circle className={s.dot} cx="365" cy="302" r="14" fill="currentColor" />
          </g>
          <text x="256" y="398" textAnchor="middle" stroke="none" fill="currentColor">
            MikroTik MCP
          </text>
        </svg>
      </div>
    </div>
  );
}
