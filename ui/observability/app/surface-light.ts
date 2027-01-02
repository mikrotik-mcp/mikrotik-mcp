const surfaces = [
  "button",
  "a[href]",
  "summary",
  '[role="button"]',
  '[role="tab"]',
  '[role="option"]',
  '[role="menuitem"]',
  '[role="radio"]',
  ".monitor-row",
  ".ops-list-item",
  ".monitor-metric",
  ".memory-fact",
  ".kit-input",
  ".kit-trigger",
  ".monitor-search",
  ".pal-in",
  ".kit-menu-item",
  ".monitor-panel",
  ".ops-panel",
  '[data-slot="card"]',
  ".ax-directory header",
].join(",");

/** One non-interactive light travels between surfaces, including portalled menus. */
export function installSurfaceLight() {
  const motion = matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)");
  const light = document.createElement("div");
  light.className = "surface-light";
  light.setAttribute("aria-hidden", "true");
  const beam = document.createElement("div");
  light.append(beam);
  document.body.append(light);
  const controller = new AbortController();
  const options = { signal: controller.signal, passive: true, capture: true };
  let frame = 0;
  let leave = 0;
  let active: Element | null = null;
  let target: Element | null = null;
  let x = 0,
    y = 0;
  let keyboard = false;

  function clear() {
    window.clearTimeout(leave);
    leave = 0;
    cancelAnimationFrame(frame);
    frame = 0;
    active = target = null;
    light.removeAttribute("data-lit");
  }
  function paint() {
    frame = 0;
    if (
      !target?.isConnected ||
      motion.matches ||
      document.documentElement.dataset.motion === "minimal"
    ) {
      clear();
      return;
    }
    const rect = target.getBoundingClientRect();
    if (!rect.width || !rect.height) return clear();
    if (active !== target) {
      const style = getComputedStyle(target);
      const previous = active?.getBoundingClientRect();
      const nearby =
        previous &&
        Math.abs(rect.left - previous.left) < 420 &&
        Math.abs(rect.top - previous.top) < 180 &&
        Math.abs(rect.width - previous.width) < 240;
      light.style.transitionProperty = nearby ? "opacity, transform, width, height" : "opacity";
      light.style.borderRadius = style.borderRadius;
      light.style.setProperty(
        "--light-color",
        style.getPropertyValue("--section-ink") || "var(--sig)",
      );
      active = target;
    }
    light.style.width = `${rect.width}px`;
    light.style.height = `${rect.height}px`;
    light.style.transform = `translate3d(${rect.left}px,${rect.top}px,0)`;
    const dx = keyboard ? rect.width / 2 : x - rect.left;
    const dy = keyboard ? rect.height / 2 : y - rect.top;
    beam.style.transform = `translate3d(${dx}px,${dy}px,0)`;
    light.dataset.lit = "";
  }
  function queue(event: PointerEvent | FocusEvent) {
    if (motion.matches || document.documentElement.dataset.motion === "minimal") return clear();
    if (event instanceof PointerEvent) {
      if (event.pointerType === "touch" || event.buttons) return clear();
      x = event.clientX;
      y = event.clientY;
      keyboard = false;
    } else {
      if (!(event.target instanceof Element && event.target.matches(":focus-visible"))) return;
      keyboard = true;
    }
    target = event.target instanceof Element ? event.target.closest(surfaces) : null;
    if (!target) {
      cancelAnimationFrame(frame);
      frame = 0;
      if (active && !leave) leave = window.setTimeout(clear, 90);
      return;
    }
    if (
      target.closest(
        ':disabled, [aria-disabled="true"], .network-lens, [data-tab-track], .dv-tabs-container, [inert], .shell-sidebar:not([data-state="mobile"])',
      )
    )
      return clear();
    window.clearTimeout(leave);
    leave = 0;
    if (!frame) frame = requestAnimationFrame(paint);
  }
  document.addEventListener("pointermove", queue, options);
  document.addEventListener("focusin", queue, options);
  document.addEventListener("pointerleave", clear, { signal: controller.signal });
  document.addEventListener("scroll", clear, options);
  document.addEventListener("keydown", clear, options);
  document.addEventListener("click", clear, options);
  window.addEventListener("blur", clear, options);
  window.addEventListener("resize", clear, options);
  window.addEventListener("hashchange", clear, options);
  motion.addEventListener("change", clear, options);
  return () => {
    clear();
    controller.abort();
    light.remove();
  };
}
