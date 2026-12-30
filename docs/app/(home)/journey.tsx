"use client";

import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { architectureMotion } from "./architecture-motion";
import { prepareBoot } from "./boot";
import { clamp, followScroll, framing, timeline } from "./flight";
import type { View } from "./flight";
import s from "./journey.module.css";

const sections = [
  ["intro", "Introduction", 0],
  ["request", "Inside MCP", 1],
  ["install-the-plugin", "Connect", 4],
  ["experience", "Experience", 6],
  ["explore", "Explore", 8],
  ["architecture", "Architecture", 10],
  ["finale", "Your network", 11],
] as const;

function Stage() {
  return (
    <div className={s.stage} data-stage="">
      <div className={s.mount} data-mount="" aria-hidden="true">
        <div className={s.composition}>
          <div className={s.poster} />

          <svg className={s.guides} data-guides="" viewBox="0 0 1000 750" fill="none">
            <path d="M248 98 H340 L412 221" />
            <circle cx="412" cy="221" r="4" />
            <path d="M675 685 H495 L380 552" />
            <circle cx="380" cy="552" r="4" />
          </svg>
          <div className={s.tag}>RouterOS</div>
          <div className={s.port}>ether1</div>
        </div>
        <div className={s.caption}>
          <i /> <span data-detail="" />
        </div>
      </div>
      <div className={s.measure} data-mobile="" aria-hidden="true" />
    </div>
  );
}

export function Journey({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current!;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const portrait = matchMedia(
      "(max-width: 760px), (max-width: 980px) and (orientation: portrait)",
    );
    const header = document.querySelector<HTMLElement>("[data-landing-header]");
    const stage = el.querySelector<HTMLElement>("[data-stage]")!;
    const mount = stage.querySelector<HTMLElement>("[data-mount]")!;
    const windows = Array.from(el.querySelectorAll<HTMLElement>("[data-passage]"));
    const caption = stage.querySelector<HTMLElement>("[data-detail]")!;
    const titles = ["01  /  ether1", "02  /  System board", "03  /  Processor"];
    let view: View;
    let releaseAt = 0;
    const landmarks = [
      "#intro",
      "#request",
      "#response",
      "[data-clients]",
      "#install-the-plugin",
      "#manual-configuration",
      "#experience",
      "#overview",
      "#explore",
      "#labs",
      "#architecture",
      "#finale",
    ].map((selector) => el.querySelector<HTMLElement>(selector)!);
    const demo = el.querySelector<HTMLElement>("[data-route]")!;
    const rail = el.querySelector<HTMLElement>("[data-rail]")!;
    const marks = Array.from(rail.children) as HTMLElement[];
    const chapters = sections.map(([, , index]) => index);
    let limit = 0;
    let rest = 0;
    const canvas = document.createElement("canvas");
    const events = new AbortController();
    const boot = prepareBoot(reduced, events.signal);
    const map = architectureMotion(el, events.signal, measure, request);
    const guides = stage.querySelector<SVGSVGElement>("[data-guides]")!;
    const lines = guides.querySelectorAll("path");
    const dots = guides.querySelectorAll("circle");
    let studio: ReturnType<typeof import("./studio").createStudio> | undefined;
    let disposed = false,
      lost = false,
      loading = false,
      frame = 0,
      previous = 0;
    let x = 0,
      y = 0,
      destX = 0,
      destY = 0,
      route = 0,
      slowFrames = 0,
      fastFrames = 0,
      quality = 0;
    let clock = 0,
      idle = 0,
      dirty = true;
    let stops: number[] = [];
    let velocity = 0;
    let direct = true;
    let lastNavigation = 0;
    let scrollPosition = 0;
    let lastScroll = -1,
      lastFlight = -1;
    let lastProgress = -1,
      lastRoute = -1;
    let chapter: HTMLElement | null = null;
    const orientation = matchMedia("(orientation: portrait)");
    let upright = orientation.matches;
    let lastY = -1;
    // A restored location owns the initial camera pose, even if the 3D module loads late.
    const nav = performance.getEntriesByType("navigation")[0] as
      | PerformanceNavigationTiming
      | undefined;
    let welcome =
      boot.pending &&
      (!location.hash || location.hash === "#intro") &&
      scrollY < 2 &&
      nav?.type !== "back_forward" &&
      !reduced.matches;
    let started = false,
      takeover = 0,
      startPose = 0;
    const reveal = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        reveal.unobserve(entry.target);
        if (
          !reduced.matches &&
          !direct &&
          performance.now() - lastNavigation > 120 &&
          entry.boundingClientRect.top > innerHeight * 0.38
        ) {
          entry.target.setAttribute("data-arrive", "");
        }
      }
    });
    el.querySelectorAll("[data-type]").forEach((node) => reveal.observe(node));

    function navigate() {
      lastNavigation = performance.now();
      direct = true;
      release();
    }

    // Native anchor navigation also accounts for scroll-margin and section padding.
    function goalIndex(index: number, positions: number[], value: number) {
      return positions[index + 1] - value < 28 ? index + 1 : index;
    }
    function request() {
      clearTimeout(idle);
      if (!frame && !disposed && !document.hidden) frame = requestAnimationFrame(update);
    }
    function release() {
      if (welcome) {
        takeover = started && !boot.pending ? performance.now() : 0;
        welcome = false;
      }
      request();
    }
    function scroll() {
      if (!rail.hasAttribute("data-active")) rail.setAttribute("data-active", "");
      clearTimeout(rest);
      rest = window.setTimeout(() => rail.removeAttribute("data-active"), 480);
      release();
    }
    function move(event: PointerEvent) {
      if (event.pointerType !== "mouse" || reduced.matches || !studio) return;
      destX = (event.clientX / innerWidth) * 2 - 1;
      destY = (event.clientY / innerHeight) * 2 - 1;
      request();
    }
    function leave() {
      destX = destY = 0;
      request();
    }
    function finishIntro() {
      delete el.dataset.intro;
      el.style.removeProperty("--intro");
      stage.style.clipPath = "";
    }
    function detach() {
      if (el.hasAttribute("data-intro")) finishIntro();
      stage.removeAttribute("data-live");
      canvas.remove();
    }
    function fail() {
      if (disposed) return;
      boot.fail();
      lost = true;
      stage.setAttribute("data-static", "");
      measure();
      detach();
      studio?.dispose();
      studio = undefined;
    }
    async function init() {
      if (loading || lost) return;
      loading = true;
      try {
        const gl = canvas.getContext("webgl2", {
          alpha: true,
          antialias: true,
          powerPreference: "low-power",
        });
        if (!gl) {
          fail();
          return;
        }
        const { createStudio } = await import("./studio");
        if (disposed) return;
        studio = createStudio(canvas, gl);
        // Refresh the dock even if the deep link has already settled.
        measure();
      } catch {
        fail();
      } finally {
        loading = false;
      }
    }
    function update(time: number) {
      frame = 0;
      if (disposed || document.hidden) return;
      const rotated = upright !== orientation.matches;
      const passage =
        rotated && view
          ? view.passages.findIndex(
              ({ top, bottom }) => lastY >= top && lastY <= bottom - view.height,
            )
          : -1;
      const old = passage >= 0 ? view.passages[passage] : null;
      const fraction = old
        ? (lastY - old.top) / Math.max(1, old.bottom - old.top - view.height)
        : 0;
      if (rotated) {
        upright = orientation.matches;
        dirty = direct = true;
        if (!old) chapter?.scrollIntoView({ block: "start", behavior: "instant" });
      }
      const layoutChanged = dirty;
      if (dirty || scrollY !== lastY) {
        if (dirty) {
          boot.measure();
          const bar = Number.parseFloat(getComputedStyle(el).getPropertyValue("--bar"));
          const offset = portrait.matches
            ? stage.querySelector<HTMLElement>("[data-mobile]")!.offsetHeight
            : 0;
          view = {
            bar,
            width: stage.clientWidth,
            height: stage.clientHeight,
            column: el.clientWidth,
            mobile: offset,
            passages: windows.map((node) => {
              const rect = node.getBoundingClientRect();
              return { top: scrollY + rect.top - bar, bottom: scrollY + rect.bottom - bar };
            }),
          };
          if (old) {
            const next = view.passages[passage];
            scrollTo({
              top: next.top + fraction * (next.bottom - next.top - view.height),
              behavior: "instant",
            });
          }
          map.layout(view, reduced.matches || lost);
          lastScroll = -1;
          const top = bar + offset;
          const room = innerHeight - top;
          releaseAt = el.getBoundingClientRect().bottom + scrollY - bar - view.height;
          limit = Math.max(1, document.documentElement.scrollHeight - innerHeight);
          stops = [];
          landmarks.forEach((section, i) => {
            const box = section.getBoundingClientRect();
            const inset = i === 3 ? (room - box.height) * 0.48 : i === 9 ? room * 0.1 : 0;
            const y = scrollY + box.top - top - inset;
            const aim = i === 0 ? 0 : i === landmarks.length - 1 ? Math.min(y, limit) : y;
            stops.push(Math.max(aim, (stops[i - 1] ?? -1) + 1));
          });
          dirty = false;
        }
        const i = Math.max(
          0,
          stops.findLastIndex((stop) => stop <= scrollY),
        );
        const current =
          scrollY >= limit - 1
            ? chapters.length - 1
            : Math.max(
                0,
                chapters.findLastIndex((index) => stops[index] <= scrollY + 48),
              );
        marks.forEach((mark, idx) => {
          if (idx === current) mark.setAttribute("aria-current", "location");
          else mark.removeAttribute("aria-current");
        });
        const from = stops[chapters[current]];
        const to = stops[chapters[current + 1]];
        const cursor = current + (to ? clamp((scrollY - from) / (to - from)) : 0);
        rail.style.setProperty("--read", `${(cursor * 100) / (chapters.length - 1)}%`);
        rail.style.setProperty("--cursor", String(cursor));
        if (lastY !== scrollY) chapter = landmarks[goalIndex(i, stops, scrollY)];
        if ((scrollY - lastY) * velocity < 0) velocity = 0;
        lastY = scrollY;
      }
      const target = demo.dataset.route === "B" ? 1 : 0;
      const still = reduced.matches || lost;
      const dt = previous ? Math.min(time - previous, 80) : 16;
      previous = time;
      const follow = 1 - Math.exp(-dt / 92);
      // Only explicit navigation restores the camera immediately. Fast
      // scrolling and direction changes still follow the continuous track.
      if (direct || still || boot.pending || !stage.hasAttribute("data-live")) {
        scrollPosition = scrollY;
        velocity = 0;
      } else {
        const next = followScroll(scrollPosition, velocity, scrollY, idle ? Math.min(dt, 17) : dt);
        scrollPosition = next.position;
        velocity = next.velocity;
      }
      const progress = timeline(stops, scrollPosition);
      const frameView = framing(view, scrollPosition, progress);
      const opacity = map.update(
        view,
        frameView,
        scrollPosition,
        !!studio && !lost && !reduced.matches,
      );
      direct = false;
      if (
        lastFlight !== map.flight ||
        lastScroll !== scrollPosition ||
        lastProgress !== progress ||
        lastRoute !== target
      ) {
        lastScroll = scrollPosition;
        lastFlight = map.flight;
        mount.style.opacity = String(opacity);
        lastProgress = progress;
        lastRoute = target;
        const { x, y, width, height, top, bottom, wide, take } = frameView;
        header?.style.setProperty("--retract", `${-100 * frameView.immersive}%`);
        const vars = stage.style;
        vars.setProperty("--x", `${x}px`);
        vars.setProperty("--y", `${y}px`);
        vars.setProperty("--width", `${width}px`);
        vars.setProperty("--height", `${height}px`);
        vars.setProperty("--hold", `${Math.max(0, scrollY - releaseAt)}px`);
        vars.setProperty("--top", `${top}px`);
        vars.setProperty("--bottom", `${view.height - bottom}px`);
        vars.setProperty("--shadeTop", String(frameView.shadeTop));
        vars.setProperty("--shadeBottom", String(frameView.shadeBottom));
        vars.setProperty("--labels", String(clamp(1 - progress * 5) * (1 - wide)));
        vars.setProperty("--title", String(clamp((wide - 0.92) * 12.5)));
        if (caption.textContent !== titles[take]) caption.textContent = titles[take];
        const pose =
          progress >= 5.4 && progress < 6.7
            ? target
              ? "b"
              : "a"
            : (progress >= 1.6 && progress < 3.65) || (progress >= 6.7 && progress < 10.65)
              ? "open"
              : "closed";
        if (stage.dataset.pose !== pose) stage.dataset.pose = pose;
      }
      if (reduced.matches || lost) {
        welcome = false;
        detach();
        return;
      }
      if (!studio) {
        void init();
        return;
      }
      if (!canvas.isConnected) mount.append(canvas);
      clock += dt * 0.001;
      // Use separate thresholds to prevent oscillation. Account for the
      // intentional 24 ms idle timeout when estimating spare frame time.
      const cost = dt - (idle ? 24 : 0);
      slowFrames = cost > 36 ? slowFrames + 1 : Math.max(0, slowFrames - 1);
      fastFrames = cost < 23 ? fastFrames + 1 : Math.max(0, fastFrames - 3);
      if ((quality < 2 && slowFrames >= 15) || (quality > 0 && fastFrames >= 65)) {
        quality += slowFrames >= 15 ? 1 : -1;
        studio.quality(quality);
        fastFrames = slowFrames = 0;
      }
      x += (destX - x) * follow;
      y += (destY - y) * follow;

      route += (target - route) * follow;
      if (!started && !boot.pending) welcome = false;
      started = true;
      if (welcome && !boot.pending) startPose = clamp(startPose + dt / 2650);
      const enter = welcome
        ? startPose
        : takeover
          ? 1 - (1 - startPose) * (1 - clamp((time - takeover) / 480)) ** 3
          : 1;
      if (enter < 1) {
        const fade = clamp((enter - 0.69) / 0.28);
        const reveal = fade * fade * (3 - 2 * fade);
        el.dataset.intro = fade > 0 ? "reveal" : "chip";
        el.style.setProperty("--intro", String(reveal));
        stage.style.clipPath = view.mobile
          ? `inset(${-view.bar + (view.bar + frameView.top) * reveal}px 0 ${(view.height - frameView.bottom) * reveal}px)`
          : "";
      } else if (el.hasAttribute("data-intro")) {
        finishIntro();
      }
      const ratio =
        Math.min(
          Math.max(1.3, devicePixelRatio),
          portrait.matches ? 2.4 : 2,
          3072 / view.width,
          Math.sqrt(3850000 / (view.width * (view.height + view.bar))),
        ) * (quality === 2 ? 0.85 : 1);
      studio.resize(view.width, view.height + view.bar, ratio);
      try {
        studio.draw({
          frame: frameView,
          illuminated: map.illuminated,
          flight: map.flight,
          returning: map.returning,
          clock,
          progress,
          portrait: portrait.matches,
          enter,
          logoSize: boot.logoSize,
          pointerX: x,
          pointerY: y,
          route,
        });
        if (!portrait.matches && progress < 0.3) {
          studio.anchors().forEach(({ x, y }, i) => {
            lines[i].setAttribute(
              "d",
              `M${i === 0 ? "248 98" : "675 685"} H${i === 0 ? x - 94 : x + 100} L${x} ${y}`,
            );
            dots[i].setAttribute("cx", String(x));
            dots[i].setAttribute("cy", String(y));
          });
        }
        if (!stage.hasAttribute("data-live")) {
          stage.toggleAttribute("data-covered", boot.pending);
          stage.setAttribute("data-live", "");
        }
        boot.drawn(!layoutChanged && map.ready);
      } catch {
        fail();
        return;
      }
      idle = 0;
      if (
        enter < 1 ||
        velocity !== 0 ||
        scrollPosition !== scrollY ||
        Math.abs(target - route) > 0.001 ||
        Math.abs(destX - x) + Math.abs(destY - y) > 0.002
      )
        request();
      else idle = window.setTimeout(request, 24);
    }
    function measure() {
      dirty = true;
      request();
    }
    const size = new ResizeObserver(measure);
    size.observe(el);
    landmarks.forEach((node) => size.observe(node));
    windows.forEach((node) => size.observe(node));
    size.observe(stage);
    const observer = new MutationObserver(() => {
      if (!reduced.matches) demo.setAttribute("data-changed", "");
      request();
    });
    observer.observe(demo, { attributes: true, attributeFilter: ["data-route"] });
    const opts = { passive: true, signal: events.signal };
    window.addEventListener("scroll", scroll, opts);
    window.addEventListener("hashchange", navigate, opts);
    window.addEventListener("popstate", navigate, opts);
    window.addEventListener(
      "pageshow",
      (event) => {
        if (event.persisted) navigate();
        else measure();
      },
      opts,
    );
    window.addEventListener("resize", measure, opts);
    orientation.addEventListener("change", release, opts);
    window.addEventListener("pointermove", move, opts);
    el.addEventListener("pointerleave", leave, opts);
    el.addEventListener(
      "focusin",
      (event) => {
        if (event.target instanceof HTMLElement && event.target.matches(":focus-visible"))
          navigate();
      },
      opts,
    );
    document.addEventListener("visibilitychange", request, opts);
    canvas.addEventListener("webglcontextlost", fail, opts);
    reduced.addEventListener("change", measure, opts);
    request();
    return () => {
      disposed = true;
      header?.style.removeProperty("--retract");
      stage.removeAttribute("data-static");
      events.abort();
      cancelAnimationFrame(frame);
      clearTimeout(rest);
      clearTimeout(idle);
      reveal.disconnect();
      size.disconnect();
      observer.disconnect();
      detach();
      studio?.dispose();
    };
  }, []);
  return (
    <div className={s.journey} ref={root}>
      <nav aria-label="On this page" className={s.rail} data-rail="">
        {sections.map(([id, label]) => (
          <a
            key={id}
            href={`#${id}`}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button)
                return;
              const section = document.getElementById(id);
              if (!section) return;
              event.preventDefault();
              if (location.hash !== `#${id}`) history.pushState(history.state, "", `#${id}`);
              section.scrollIntoView({
                behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
                  ? "instant"
                  : "smooth",
              });
            }}
            aria-label={label}
          >
            <span>{label}</span>
          </a>
        ))}
      </nav>
      <Stage />
      {children}
    </div>
  );
}
