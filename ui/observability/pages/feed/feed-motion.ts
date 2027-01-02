import { useCallback, useLayoutEffect, useRef } from "react";
import type { ToolEvent } from "../../types";

/** Consume stream arrivals once, after React commits the matching rows. Filters, reloads and navigation never replay them. */
export function useFeedMotion(feed: ToolEvent[]) {
  const panel = useRef<HTMLElement>(null);
  const pending = useRef(new WeakSet<ToolEvent>());
  const mark = useCallback((event: ToolEvent) => {
    pending.current.add(event);
  }, []);
  useLayoutEffect(() => {
    const batch = pending.current;
    pending.current = new WeakSet();
    if (
      !panel.current ||
      document.hidden ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const ids = new Set(feed.filter((e) => batch.has(e)).map((e) => e.id));
    if (!ids.size) return;
    const rows = Array.from(panel.current.querySelectorAll<HTMLElement>("[data-call-id]")).slice(
      0,
      24,
    );
    // The browser anchors a scrolled journal. Do not animate rows out from under the reader.
    if (
      rows[0] &&
      rows[0].getBoundingClientRect().bottom <
        (panel.current.closest(".shell-page-viewport")?.getBoundingClientRect().top ?? 0)
    )
      return;
    if (ids.size > 12) return;
    let offset = 0;
    for (const row of rows) {
      if (!row.animate) continue;
      if (ids.has(row.dataset.callId!)) {
        offset += row.offsetHeight;
        const color = row.dataset.outcome === "failed" ? "var(--destructive)" : "var(--success)";
        const sheen = {
          backgroundImage: `linear-gradient(110deg, transparent 40%,color-mix(in srgb,${color} 16%,transparent) 50%,transparent 60%)`,
          backgroundSize: "300% 100%",
        };
        row.animate(
          [
            {
              ...sheen,
              backgroundPosition: "100% 0%",
              clipPath: "inset(0 0 100% 0)",
              opacity: 0.25,
              transform: "translateY(-13px)",
              backgroundColor: `color-mix(in srgb,${color} 24%,transparent)`,
            },
            {
              ...sheen,
              backgroundPosition: "68% 0%",
              clipPath: "inset(0 0 0% 0)",
              opacity: 1,
              transform: "translateY(0)",
              backgroundColor: `color-mix(in srgb,${color} 13%,transparent)`,
              offset: 0.26,
            },
            {
              ...sheen,
              backgroundPosition: "0% 0%",
              clipPath: "inset(0 0 0% 0)",
              opacity: 1,
              transform: "translateY(0)",
              backgroundColor: "transparent",
            },
          ],
          { id: "feed-arrival", duration: 1060, easing: "ease-out" },
        );
      } else if (offset > 0) {
        row.animate([{ translate: `0 -${Math.min(offset, 96)}px` }, { translate: "0 0" }], {
          id: "feed-displace",
          duration: 245,
          easing: "cubic-bezier(.2,.8,.25,1)",
        });
      }
    }
  }, [feed]);
  return { panel, mark };
}
