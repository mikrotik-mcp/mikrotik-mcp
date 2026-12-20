"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { playAt } from "./films";
import s from "./home.module.css";

export function RouteDemo({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState("A");
  return (
    <section className={s.hero} data-route={route} aria-label="MikroTik MCP">
      {children}
      <div className={s.console}>
        <div className={s.question}>
          <small>Interactive demo</small>
          <strong>Why does my call freeze?</strong>
        </div>
        <div className={s.switches} role="group" aria-label="Preview a route">
          {["A", "B"].map((name) => (
            <button key={name} aria-pressed={route === name} onClick={() => setRoute(name)}>
              Route {name}
            </button>
          ))}
        </div>
        <div className={s.meter} aria-live="polite">
          <small>Mean latency</small>
          <strong>
            {route === "A" ? 186 : 24} <span>ms</span>
          </strong>
        </div>
        <div className={s.probes}>
          <small>Probes received</small>
          <div>
            <i />
            <i />
            <i />
            <i />
            <i /> 5/5
          </div>
        </div>
        <button className={s.replay} onClick={() => playAt(24)}>
          See the test <span>↘</span>
        </button>
      </div>
    </section>
  );
}
