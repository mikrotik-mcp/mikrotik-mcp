import { tabMotion } from "./tab-motion";

const activeTab =
  ':scope > button:is([aria-selected="true"], [aria-checked="true"], [aria-pressed="true"], [data-state="on"])';

/** React ref for a sliding selection. The host retains its own keyboard and selection semantics. */
export function tabTrack(rail: HTMLElement | null) {
  if (!rail) return;
  rail.dataset.tabTrack = "";
  const light = tabMotion(rail);
  let previous: HTMLElement | null = null;
  function place() {
    if (!rail) return;
    const item = rail.querySelector<HTMLElement>(activeTab);
    light.select(item);
    if (!item || !item.offsetWidth) {
      rail.style.removeProperty("--tab-width");
      previous = null;
      return;
    }
    const { offsetLeft: left, offsetTop: top, offsetWidth: width, offsetHeight: height } = item;
    rail.style.setProperty("--tab-x", `${left}px`);
    rail.style.setProperty("--tab-y", `${top}px`);
    rail.style.setProperty("--tab-width", `${width}px`);
    rail.style.setProperty("--tab-height", `${height}px`);
    const viewport = rail.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
    if (
      item !== previous &&
      viewport &&
      viewport.scrollWidth > viewport.clientWidth &&
      viewport !== rail.closest(".shell-page-viewport")
    ) {
      const area = viewport.getBoundingClientRect();
      const bounds = item.getBoundingClientRect();
      if (bounds.left < area.left + 5) viewport.scrollLeft += bounds.left - area.left - 5;
      else if (bounds.right > area.right - 5) viewport.scrollLeft += bounds.right - area.right + 5;
    }
    previous = item;
  }
  const size = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
  function observe() {
    if (!rail) return;
    size?.disconnect();
    size?.observe(rail);
    for (const child of rail.children) size?.observe(child);
    place();
  }
  observe();
  if (typeof MutationObserver === "undefined")
    return () => {
      size?.disconnect();
      light.dispose();
    };
  const changes = new MutationObserver((records) => {
    if (records.some((r) => r.type === "childList" && r.target === rail)) observe();
    else place();
  });
  changes.observe(rail, {
    attributes: true,
    attributeFilter: ["aria-selected", "aria-checked", "aria-pressed", "data-state"],
    childList: true,
    subtree: true,
  });
  return () => {
    changes.disconnect();
    light.dispose();
    size?.disconnect();
  };
}
