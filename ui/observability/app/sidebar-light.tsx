import { lightSpring } from "./light-spring";
import { useEffect, useRef } from "react";

const current = '.shell-section-pages [aria-current="page"], .rail-groups [aria-current="page"]';
const fallback = '.section-dock [aria-pressed="true"], .ri.on';

export function SidebarLight() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const light = ref.current;
    const sidebar = light?.parentElement;
    if (!sidebar || !light) return;
    const motion = matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)");
    const beam = light.firstElementChild as HTMLElement;
    let hovered: HTMLElement | null = null;
    let pointerX = 0,
      pointerY = 0;
    let frame = 0;
    const spring = lightSpring();

    function schedule() {
      if (!frame) frame = requestAnimationFrame(move);
    }

    function move(now: number) {
      frame = 0;
      if (
        !light ||
        !sidebar ||
        motion.matches ||
        document.documentElement.dataset.motion === "minimal"
      ) {
        light?.removeAttribute("data-lit");
        return;
      }
      if (!hovered?.isConnected) hovered = null;
      const item = hovered ?? sidebar.querySelector<HTMLElement>(current);
      const viewport = item?.closest('[data-slot="scroll-area-viewport"]') ?? sidebar;
      const bounds = viewport.getBoundingClientRect();
      let box = item?.getBoundingClientRect();
      if (!box?.width || box.bottom <= bounds.top || box.top >= bounds.bottom)
        box = sidebar.querySelector(fallback)?.getBoundingClientRect();
      if (!box?.width) {
        light.removeAttribute("data-lit");
        return;
      }
      const root = sidebar.getBoundingClientRect();
      const goal = [
        box.left - root.left,
        box.top - root.top,
        box.width,
        box.height,
        hovered ? pointerX - box.left : box.width * 0.32,
        hovered ? pointerY - box.top : box.height * 0.5,
      ];
      const { position, moving } = spring(goal, now, !!hovered);
      const [x, y, w, h, bx, by] = position;
      light.style.transform = `translate3d(${x}px,${y}px,0)`;
      light.style.width = `${w}px`;
      light.style.height = `${h}px`;
      beam.style.transform = `translate3d(${bx}px,${by}px,0)`;
      light.dataset.lit = hovered ? "follow" : "rest";
      if (moving) schedule();
    }

    function home() {
      hovered = null;
      schedule();
    }
    function follow(event: PointerEvent) {
      if (event.pointerType === "touch" || event.buttons || !(event.target instanceof Element))
        return;
      const row = event.target.closest<HTMLElement>(
        ".shell-nav-row, .shell-pin-row, button, a[href]",
      );
      if (!row || row.matches(":disabled")) return;
      hovered = row;
      pointerX = event.clientX;
      pointerY = event.clientY;
      schedule();
    }
    const observer = new MutationObserver(schedule);
    observer.observe(sidebar, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-current", "aria-pressed", "hidden", "data-state"],
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-motion"],
    });
    const size = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    size?.observe(sidebar);
    sidebar.querySelectorAll(".sb-scroll, .shell-nav-scroll").forEach((el) => size?.observe(el));
    sidebar.addEventListener("pointermove", follow);
    sidebar.addEventListener("animationend", schedule);
    sidebar.addEventListener("transitionend", schedule);
    sidebar.addEventListener("pointerleave", home);
    sidebar.addEventListener("scroll", home, true);
    sidebar.addEventListener("keydown", home);
    window.addEventListener("blur", home);
    motion.addEventListener("change", home);
    schedule();
    return () => {
      observer.disconnect();
      size?.disconnect();
      sidebar.removeEventListener("pointermove", follow);
      sidebar.removeEventListener("animationend", schedule);
      sidebar.removeEventListener("transitionend", schedule);
      sidebar.removeEventListener("pointerleave", home);
      sidebar.removeEventListener("scroll", home, true);
      sidebar.removeEventListener("keydown", home);
      window.removeEventListener("blur", home);
      motion.removeEventListener("change", home);
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <div ref={ref} className="sidebar-light" aria-hidden="true">
      <div />
    </div>
  );
}
