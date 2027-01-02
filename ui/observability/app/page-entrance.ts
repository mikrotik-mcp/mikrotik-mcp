const cards = [
  ".monitor-head",
  ".ops-header",
  ".monitor-metric",
  ".monitor-panel",
  ".ops-panel",
  ".router-workspace",
  ".network-map",
  ".glass",
  ".memory-fact",
  ".jt-toolbar",
  ".jt-viewport",
  ".ax-directory > section",
  ".nl-results",
  ".nl-board",
  ".ops-list-item",
  '[data-slot="card"]',
  "article",
  "header",
  "figure",
  ".monitor-empty",
].join(",");
const plots =
  'svg[role="img"], canvas, [data-slot="chart"], .recharts-wrapper, .activity-chart, .isl-chart';
const candidates = `${cards},${plots}`;

/** Run once per route, including the first response of asynchronously loaded panels. */
export function enterPage(viewport: HTMLElement) {
  const page = viewport.querySelector("main");
  if (!page?.animate || typeof matchMedia !== "function") return;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  if (reduced.matches || document.documentElement.dataset.motion === "minimal") return;
  const seen = new WeakSet<Element>();
  const animations = new Set<Animation>();
  const mobile = viewport.clientWidth < 640;
  const limit = mobile ? 10 : 18;
  let count = 0;
  let frame = 0;
  const start = performance.now();

  function collect() {
    frame = 0;
    if (!page || count >= limit) return;
    const rect = viewport.getBoundingClientRect();
    const pending = [];
    const elements = page.querySelectorAll(candidates);
    for (const el of elements.length ? elements : page.querySelectorAll(":scope > * > *")) {
      if (
        seen.has(el) ||
        el.closest('[hidden], [role="dialog"], [data-tab-track], .workspace-skeleton')
      )
        continue;
      const plot = el.matches(plots);
      if (el.parentElement?.closest(plot ? plots : cards)) continue;
      const box = el.getBoundingClientRect();
      if (box.top >= rect.bottom || box.bottom <= rect.top || box.width < 90 || box.height < 32)
        continue;
      pending.push({ el, plot, box });
      if (pending.length + count >= limit) break;
    }
    pending.sort(
      (a, b) => Math.round(a.box.top / 12) - Math.round(b.box.top / 12) || a.box.left - b.box.left,
    );
    const elapsed = performance.now() - start;
    for (const { el, plot } of pending) {
      seen.add(el);
      const delay = Math.max(
        0,
        Math.min(290, count++ * (mobile ? 46 : 37)) + (plot ? 65 : 0) - elapsed,
      );
      const animation = el.animate(
        [
          {
            opacity: plot ? 0.12 : 0.28,
            translate: plot ? "0 6px" : mobile ? "0 10px" : "0 16px",
            offset: 0,
          },
          { offset: 1 },
        ],
        {
          id: plot ? "route-plot" : "route-card",
          duration: plot ? 640 : 540,
          delay,
          fill: "backwards",
          easing: "cubic-bezier(.18,.84,.22,1)",
        },
      );
      animations.add(animation);
      animation.onfinish = () => animations.delete(animation);
    }
  }
  collect();
  const observer = new MutationObserver((records) => {
    if (frame || count >= limit) return;
    for (const record of records)
      for (const node of record.addedNodes) {
        if (
          node instanceof Element &&
          (node.matches(candidates) || node.querySelector(candidates))
        ) {
          frame = requestAnimationFrame(collect);
          return;
        }
      }
  });
  observer.observe(page, { childList: true, subtree: true });
  const timer = window.setTimeout(() => observer.disconnect(), 900);
  const events = ["wheel", "pointerdown", "keydown", "touchstart"] as const;
  function stopCollecting() {
    observer.disconnect();
    window.clearTimeout(timer);
    if (frame) cancelAnimationFrame(frame);
    for (const event of events) viewport.removeEventListener(event, stopCollecting, true);
  }
  function stop() {
    stopCollecting();
    for (const animation of animations) animation.cancel();
    animations.clear();
    reduced.removeEventListener("change", stop);
  }
  reduced.addEventListener("change", stop);
  for (const event of events)
    viewport.addEventListener(event, stopCollecting, { capture: true, passive: true });
  return stop;
}
