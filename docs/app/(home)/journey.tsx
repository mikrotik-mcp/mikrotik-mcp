"use client";

import { createScope, createTimeline, onScroll, stagger } from "animejs";
import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import s from "./journey.module.css";

export function Journey({ children }: { children: ReactNode }) {
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    const scope = createScope({
      root,
      mediaQueries: {
        reduceMotion:
          "(prefers-reduced-motion: reduce), (max-height: 680px) and (max-width: 760px)",
      },
    }).add((self) => {
      if (self?.matches.reduceMotion || !root.current) return;

      // The three stops share one reversible timeline. Native scrolling owns the clock.
      createTimeline({
        autoplay: onScroll({
          target: root.current,
          enter: "top top",
          leave: "bottom bottom",
          sync: true,
        }),
        defaults: { ease: "inOutCubic" },
      })
        .add("[data-link]", { strokeDashoffset: [0, -1800], duration: 2000, ease: "linear" }, 0)
        .add("[data-orbit]", { rotate: [0, 100], duration: 2000, ease: "linear" }, 0)
        .add("[data-label]", { opacity: [1, 0], y: -16, duration: 230 }, 80)
        .add("[data-casing]", { y: [0, -143], duration: 640 }, 135)
        .add("[data-base]", { y: [0, 92], duration: 620 }, 145)
        .add("[data-posts]", { opacity: [0, 1], duration: 300 }, 360)
        .add("[data-trace]", { strokeDashoffset: [1, 0], delay: stagger(16), duration: 320 }, 490)
        .add("[data-scan]", { opacity: [0, 0.9, 0], x: [14, 346], duration: 520 }, 410)
        .add("[data-chip]", { opacity: [0, 1], scale: [0.5, 1], duration: 310 }, 690)
        .add("[data-casing]", { opacity: [1, 0], y: -290, duration: 420 }, 1070)
        .add("[data-posts]", { opacity: 0, duration: 220 }, 1130)
        .add("[data-board]", { y: [0, 78], duration: 460 }, 1120)
        .add("[data-projection]", { opacity: [0, 1], scaleY: [0.1, 1], duration: 320 }, 1260)
        .add("[data-scope]", { opacity: [0, 1], y: [96, 0], duration: 420 }, 1280)
        .add("[data-graph]", { strokeDashoffset: [1, 0], duration: 480, ease: "outCubic" }, 1430)
        .add("[data-rate]", { opacity: [0, 1], y: [10, 0], duration: 170 }, 1730);
    });
    return () => scope.revert();
  }, []);

  return (
    <section
      data-journey=""
      ref={root}
      className={s.story}
      aria-label="From a question to a RouterOS response"
    >
      {children}
    </section>
  );
}
