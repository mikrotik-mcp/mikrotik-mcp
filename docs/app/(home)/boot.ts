// The server-rendered cover starts before hydration. Count that time too.
export function prepareBoot(reduced: MediaQueryList, signal: AbortSignal) {
  const cover = document.querySelector<HTMLElement>("[data-boot]")!;
  const logo = cover.querySelector("svg")!;
  let logoSize = 0;
  const nav = performance.getEntriesByType("navigation")[0] as
    | PerformanceNavigationTiming
    | undefined;
  const short = nav?.type === "reload" || !!location.hash || scrollY > 1;
  const elapsed = Number(cover.getAnimations()[0]?.currentTime ?? 0);
  const origin = performance.now() - elapsed;
  let pending =
    !cover.hidden &&
    !reduced.matches &&
    nav?.type !== "back_forward" &&
    getComputedStyle(cover).display !== "none" &&
    elapsed < 6000;
  let deadline = 0;
  let cleanup = 0;
  let previous = "";

  function hide() {
    cover.hidden = true;
    cover.dataset.boot = "done";
    clearTimeout(deadline);
    clearTimeout(cleanup);
  }
  function release(instant = false) {
    pending = false;
    clearTimeout(deadline);
    if (instant || reduced.matches) {
      hide();
      return;
    }
    cover.dataset.boot = "exit";
    cleanup = window.setTimeout(hide, short ? 310 : 510);
  }
  if (!pending) hide();
  else {
    cover.toggleAttribute("data-short", short);
    deadline = window.setTimeout(() => release(true), 6000 - elapsed);

    window.addEventListener("pagehide", () => release(true), { signal });
    reduced.addEventListener("change", () => release(true), { signal });
  }
  signal.addEventListener("abort", () => {
    clearTimeout(deadline);
    clearTimeout(cleanup);
  });
  return {
    // The chip engraving occupies 512 units of the 800-unit SVG.
    get logoSize() {
      return logoSize;
    },
    measure() {
      if (pending) logoSize = (logo.getBoundingClientRect().width * 512) / 800;
    },
    get pending() {
      return pending;
    },
    fail() {
      if (pending) release(true);
    },
    drawn(layoutReady: boolean) {
      if (!pending) return;
      const current = [
        scrollY,
        innerWidth,
        innerHeight,
        document.documentElement.scrollHeight,
      ].join();
      const stable = layoutReady && document.fonts.status === "loaded";
      if (stable && current === previous && (short || performance.now() - origin >= 1500))
        release();
      previous = stable ? current : "";
    },
  };
}
