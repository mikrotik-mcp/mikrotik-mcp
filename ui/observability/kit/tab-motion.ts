import { lightSpring } from "../app/light-spring";

let preference: MediaQueryList | undefined;
function allowed() {
  if (typeof matchMedia !== "function") return false;
  preference ??= matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)");
  return document.documentElement.dataset.motion !== "minimal" && !preference.matches;
}

const scenes = new WeakMap<Element, Animation>();
function reveal(node: Element | null) {
  if (!node?.animate || !node.getClientRects().length) return;
  scenes.get(node)?.cancel();
  const animation = node.animate(
    [
      { opacity: 0.48, translate: "0 9px", scale: ".996" },
      { opacity: 1, translate: "0 0", scale: "1" },
    ],
    { duration: 440, easing: "cubic-bezier(.19,1,.28,1)" },
  );
  scenes.set(node, animation);
}

function switchContent(rail: HTMLElement, item: HTMLElement) {
  const id = item.getAttribute("aria-controls");
  if (id && document.getElementById(id)) return reveal(document.getElementById(id));
  const dock = rail.closest(".dv-groupview");
  if (dock) return reveal(dock.querySelector(".dv-content-container"));
  const journal = rail.closest(".jt-layout");
  if (journal) return reveal(journal.querySelector(".jt-viewport"));
  const nav = rail.closest(
    ".nl-analysis, .mset-nav, .ts-mast, .ax-finder, .home-tabs, .page-tabs-scroll",
  );
  const anchor = nav ?? rail.closest("header") ?? rail.closest('[data-slot="scroll-area"]') ?? rail;
  // Animate only the adjacent results, never a page shell or a live toolbar.
  for (
    let parent: Element | null = anchor;
    parent && !parent.matches("main, .shell-page-viewport, [role=dialog]");
    parent = parent.parentElement
  ) {
    const panels = [];
    for (let el = parent.nextElementSibling; el; el = el.nextElementSibling) {
      if (
        el.matches(
          "footer,header:not(.nl-header),nav,button,script,[hidden],[data-slot^=scroll-area-scroll],.sr-only",
        ) ||
        !el.getClientRects().length
      )
        continue;
      if (el.getBoundingClientRect().height < 32) continue;
      panels.push(el);
      if (!nav || panels.length === 3) break;
    }
    if (panels.length) {
      panels.forEach(reveal);
      return;
    }
    if (parent.matches("section, article, .monitor-panel")) return;
  }
}

export function tabMotion(rail: HTMLElement) {
  const spring = lightSpring();
  let active: HTMLElement | null = null,
    hover: HTMLElement | null = null;
  let x = 0,
    y = 0,
    frame = 0;
  function paint(now: number) {
    frame = 0;
    if (!rail.isConnected || !allowed()) return;
    if (hover && (!rail.contains(hover) || !hover.offsetWidth)) hover = null;
    const target = hover ?? active;
    if (!target?.offsetWidth) {
      rail.removeAttribute("data-beam");
      return;
    }
    const box = target.getBoundingClientRect();
    const root = rail.getBoundingClientRect();
    const { position, moving } = spring(
      [
        box.left - root.left + rail.scrollLeft,
        box.top - root.top + rail.scrollTop,
        box.width,
        box.height,
        hover ? x - box.left : box.width * 0.36,
        hover ? y - box.top : box.height * 0.5,
      ],
      now,
      !!hover,
    );
    const [left, top, width, height, bx, by] = position;
    rail.style.setProperty("--beam-offset", `translate3d(${left}px,${top}px,0)`);
    rail.style.setProperty("--beam-width", `${width}px`);
    rail.style.setProperty("--beam-height", `${height}px`);
    rail.style.setProperty("--beam-center", `${bx}px ${by}px`);
    rail.dataset.beam = hover ? "follow" : "home";
    if (moving) schedule();
  }
  function schedule() {
    if (!frame && typeof requestAnimationFrame === "function") frame = requestAnimationFrame(paint);
  }
  function home() {
    hover = null;
    schedule();
  }
  function follow(e: PointerEvent) {
    if (e.pointerType === "touch" || e.buttons || !(e.target instanceof Element)) return;
    const next = e.target.closest<HTMLElement>("button,.dv-tab");
    if (!next || next.matches(":disabled")) return;
    hover = next.closest<HTMLElement>(".dv-tab") ?? next;
    x = e.clientX;
    y = e.clientY;
    schedule();
  }
  rail.addEventListener("pointermove", follow);
  rail.addEventListener("pointerleave", home);
  rail.addEventListener("pointercancel", home);
  rail.addEventListener("keydown", home);
  const viewport = rail.closest('[data-slot="scroll-area-viewport"]');
  viewport?.addEventListener("scroll", home);
  window.addEventListener("blur", home);
  return {
    select(next: HTMLElement | null) {
      if (active && next && active !== next && allowed()) switchContent(rail, next);
      active = next;
      schedule();
    },
    dispose() {
      rail.removeEventListener("pointermove", follow);
      rail.removeEventListener("pointerleave", home);
      rail.removeEventListener("pointercancel", home);
      rail.removeEventListener("keydown", home);
      viewport?.removeEventListener("scroll", home);
      window.removeEventListener("blur", home);
      if (frame) cancelAnimationFrame(frame);
    },
  };
}

export function dockMotion(host: HTMLElement | null) {
  if (!host || typeof MutationObserver === "undefined") return;
  const rails = new Map<HTMLElement, ReturnType<typeof tabMotion>>();
  function sync() {
    if (!host) return;
    for (const [rail, light] of rails)
      if (!host.contains(rail)) {
        light.dispose();
        rails.delete(rail);
      }
    for (const rail of host.querySelectorAll<HTMLElement>(".dv-tabs-container")) {
      const light = rails.get(rail) ?? tabMotion(rail);
      rails.set(rail, light);
      light.select(rail.querySelector(".dv-active-tab"));
    }
  }
  const observer = new MutationObserver((records) => {
    if (
      records.some(
        (r) =>
          r.target instanceof Element &&
          (r.target.closest(".dv-tabs-container") ||
            r.target.matches(".dv-view,.dv-groupview,.dv-tabs-and-actions-container")),
      )
    )
      sync();
  });
  observer.observe(host, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class"],
  });
  sync();
  return () => {
    observer.disconnect();
    rails.forEach((l) => l.dispose());
  };
}
