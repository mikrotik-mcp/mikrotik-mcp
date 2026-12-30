import { clamp, mix } from "./flight";
import type { Framing, View } from "./flight";

type Dock = {
  x: number;
  y: number;
  width: number;
  height: number;
};
const smooth = (value: number) => {
  const x = clamp(value);
  return x * x * (3 - 2 * x);
};

// The same static document also runs offline. Exchange geometry and
// playback state only with the embedded copy on this origin.
export function architectureMotion(
  root: HTMLElement,
  signal: AbortSignal,
  measure: () => void,
  redraw: () => void,
) {
  const section = root.querySelector<HTMLElement>("#architecture")!;
  const pin = section.querySelector<HTMLElement>("[data-map-pin]")!;
  const frame = pin.querySelector<HTMLIFrameElement>("iframe")!;
  let dock: Dock | undefined;
  let previous = "";
  let routerSelected = false;
  let u = 0,
    flight = 0,
    previousTime = 0;
  let returning = false,
    dismissed = false,
    wasExpanded = false;
  function dismiss() {
    dismissed = true;
    redraw();
  }
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && flight) dismiss();
    },
    { signal },
  );
  signal.addEventListener("abort", () => {
    pin.inert = false;
    pin.style.opacity = pin.style.pointerEvents = "";
    root.style.removeProperty("--flight");
  });
  let active = false;
  let restored = false;
  function send(message: object) {
    frame.contentWindow?.postMessage(message, location.origin);
  }
  window.addEventListener(
    "message",
    (e) => {
      if (e.origin !== location.origin || e.source !== frame.contentWindow) return;
      if (e.data?.kind === "map-packet" && Number.isFinite(e.data.u)) {
        u = clamp(e.data.u);
        returning = !!e.data.returning;
        redraw();
        return;
      }
      if (e.data?.kind === "map-selection" && typeof e.data.router === "boolean") {
        routerSelected = e.data.router;
        u = 0;
        redraw();
        return;
      }
      if (e.data?.kind !== "map-size") return;
      const d: Dock = e.data;
      if (
        ![d.x, d.y, d.width, d.height].every(Number.isFinite) ||
        d.height < 120 ||
        d.height > 5000 ||
        d.width < 0 ||
        d.width > 4000
      )
        return;
      const resize = !dock || d.height !== dock.height;
      dock = d;
      if (resize) frame.style.setProperty("--map-height", `${d.height}px`);
      measure();
    },
    { signal },
  );
  function ready() {
    u = 0;
    previous = "";
    routerSelected = false;
    send({ kind: "measure-map" });
  }
  frame.addEventListener("load", ready, { signal });
  ready();
  let start = 0;
  let sectionHeight = 0;
  function layout(view: View, reduced: boolean) {
    const pinned = !!dock?.width && !view.mobile && !reduced && pin.offsetHeight <= view.height + 1;
    section.toggleAttribute("data-pin", pinned);
    const rect = section.getBoundingClientRect();
    const inset = view.bar + view.mobile;
    start = scrollY + rect.top - inset;
    sectionHeight = rect.height;
    if (!restored && dock) {
      restored = true;
      if (
        location.hash === "#architecture" &&
        (scrollY < 2 || Math.abs(rect.top - inset) < view.height * 0.45)
      )
        section.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }
  function update(view: View, shot: Framing, y: number, live: boolean) {
    const h = view.height;
    // Measure against the unobscured landing viewport, including the
    // persistent device above the map on portrait screens.
    const near = scrollY >= start - h && scrollY < start + sectionHeight + view.mobile;
    const rect = near ? frame.getBoundingClientRect() : null;
    const inset = view.bar + view.mobile;
    const inside =
      !!rect &&
      Math.min(innerHeight, rect.bottom) - Math.max(inset, rect.top) >=
        Math.min(164, (innerHeight - inset) * 0.33);
    const place = live && !!dock?.width && !view.mobile;
    active = inside && live;
    const key = [live, place, !!view.mobile, inside].join();
    if (key !== previous) {
      previous = key;
      send({
        kind: "map-frame",
        live: place,
        cinematic: live,
        portrait: !!view.mobile,
        active: inside,
      });
    }
    const ahead = start - y;
    const remaining = start + sectionHeight - y;
    const weight =
      smooth((h * 0.92 - ahead) / (h * 0.64)) * smooth((remaining - h * 0.18) / (h * 0.6));
    if (weight > 0 && place && dock) {
      const box = rect ?? frame.getBoundingClientRect();
      const cx = box.left + dock.x,
        cy = box.top + dock.y;
      // Track the actual scaled destination rather than a second proxy model.
      // Cross the diagram's edge on the device side before travelling
      // towards the adjacent chapter. Keep the labels clear on both passes.
      const lateral =
        smooth((h * 0.94 - ahead) / (h * 0.5)) * smooth((remaining - h * 0.11) / (h * 0.42));
      shot.x = mix(shot.x, cx, lateral);
      shot.y = mix(shot.y, cy, weight);
      shot.width = mix(shot.width, dock.width, weight);
      shot.height = shot.restHeight = shot.width * 0.75;
      shot.docking = weight;
    }
    const available = view.mobile
      ? !!rect && rect.top < innerHeight - 160 && rect.bottom > inset + 160
      : weight > 0.94;
    if (!u) dismissed = false;
    const enabled = available && active && !dismissed;
    const aim = enabled ? u : 0;
    // Keep an interrupted flight continuous even if the user scrolls past the map.
    const now = performance.now();
    const maxStep = Math.min(now - previousTime, 60) / 800;
    previousTime = now;
    flight = live ? flight + Math.max(-maxStep, Math.min(maxStep, aim - flight)) : 0;
    if (Math.abs(flight - aim) > 0.0001) redraw();
    const expand = smooth(flight / 0.34);
    const fade = smooth(flight / 0.205);
    if (expand || wasExpanded) {
      pin.inert = fade > 0.9;
      pin.style.opacity = expand ? String(1 - fade) : "";
      pin.style.pointerEvents = fade > 0.9 ? "none" : "";
      root.style.setProperty("--flight", String(expand));
      wasExpanded = !!expand;
    }
    shot.x = mix(shot.x, view.width / 2, expand);
    shot.y = mix(shot.y, shot.fullHeight / 2, expand);
    shot.width = mix(shot.width, view.width, expand);
    shot.height = mix(shot.height, shot.fullHeight, expand);
    shot.restHeight = mix(shot.restHeight, shot.fullHeight, expand);
    shot.top = mix(shot.top, -view.bar, expand);
    shot.bottom = mix(shot.bottom, view.height, expand);
    shot.immersive = Math.max(shot.immersive, expand);
    return view.mobile ? 1 : 1 - weight * Number(!place) * (1 - fade);
  }
  return {
    layout,
    update,
    get ready() {
      return !!dock || scrollY + innerHeight < start;
    },

    get flight() {
      return flight;
    },
    get returning() {
      return returning;
    },
    get illuminated() {
      return active && routerSelected;
    },
  };
}
