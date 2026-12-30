// The orbit (in studio.ts) describes the device. This track describes where the
// camera aims on the page. All distances use CSS pixels, independent of GPU scale.
export interface Passage {
  top: number;
  bottom: number;
}
export interface View {
  bar: number;
  width: number;
  height: number;
  column: number;
  mobile: number;
  passages: Passage[];
}

export const clamp = (n: number) => Math.min(1, Math.max(0, n));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
// Follow one scroll coordinate with a critically damped spring. The exact
// solution for a fixed target stays stable when the display rate changes.
export function followScroll(position: number, velocity: number, goal: number, ms: number) {
  const lag = position - goal;
  const rate = 0.023;
  const slope = velocity + rate * lag;
  const decay = Math.exp(-rate * ms);
  const residual = (lag + slope * ms) * decay;
  if (Math.abs(residual) < 0.08 && Math.abs(velocity) < 0.004)
    return { position: goal, velocity: 0 };
  return { position: goal + residual, velocity: (velocity - rate * slope * ms) * decay };
}

// Hermite interpolation in scroll space keeps the speed continuous even when
// adjacent chapters have very different heights.
export function timeline(stops: number[], y: number) {
  if (y <= stops[0]) return 0;
  const i = stops.findLastIndex((stop) => stop <= y);
  if (i === stops.length - 1) return i;
  const span = stops[i + 1] - stops[i];
  const t = (y - stops[i]) / span;
  const a = i === 0 ? 1 : (2 * span) / (stops[i + 1] - stops[i - 1]);
  const b = i === stops.length - 2 ? 0 : (2 * span) / (stops[i + 2] - stops[i]);
  return i + t * (a + t * (3 - 2 * a - b + t * (a + b - 2)));
}

function ease(n: number) {
  const t = clamp(n);
  return t * t * (3 - 2 * t);
}

export function framing(view: View, scroll: number, p: number) {
  const { width: w, height: h, column, mobile, passages } = view;
  let side = 1,
    wide = 0,
    take = 0,
    travel = 0,
    shadeTop = 0,
    shadeBottom = 0;
  // Ease out of the reading column only once the outgoing copy clears the centre.
  for (const [i, passage] of passages.entries()) {
    const start = passage.top;
    const end = passage.bottom - h;
    if (passage.bottom === start) {
      if (scroll >= start - h * 0.5) side = -side;
      continue;
    }
    if (scroll < start - h) break;
    if (scroll >= end + h) {
      side = -side;
      continue;
    }
    take = i;
    const lead = mobile ? h - mobile : h * 0.58;
    const tail = mobile ? h - mobile : h * 0.52;
    shadeTop =
      ease((scroll - start + h * 0.65) / (h * 0.25)) *
      (1 - ease((scroll - start + h * 0.19) / (h * 0.2)));
    shadeBottom =
      ease((scroll - end) / (h * 0.14)) * (1 - ease((scroll - end - h * 0.27) / (h * 0.22)));
    const enter = ease((scroll - start + lead) / lead);
    const leave = ease((scroll - end) / tail);
    wide = enter * (1 - leave);
    travel = ease((scroll - start + lead * 0.78) / (end - start + (lead + tail) * 0.78));
    side *= 1 - enter - leave;
    if (wide > 0) break;
  }
  const compact = ease((p - 2.1) / 0.9);
  const end = ease(p - 10);
  const first = 1 - ease(p * 1.7);
  const frameWidth = mobile
    ? Math.min(mobile * 1.16, w * 0.96)
    : Math.min(column * 0.65, (h - 48) * 1.42);
  const small = mobile ? frameWidth : frameWidth * (1 - compact * 0.31 + end * 0.03);
  const x = w * 0.5 + (mobile ? 0 : column * side * (0.222 + compact * 0.064));
  const heroTop = mobile ? Math.max(0, Math.min(h - mobile, passages[0].top) - scroll) : 0;
  const mobileBottom = Math.min(h, heroTop + mobile);
  const y = mobile
    ? mix(heroTop + mobile * 0.5, (heroTop + h) * 0.5, wide)
    : h * 0.5 -
      h * 0.12 * shadeBottom * wide -
      (h > 560 ? 44 : 0) * first +
      end * Math.min(66, h * 0.085) -
      Math.sin(p * Math.PI) * h * 0.034 * (1 - wide);
  const immersive = ease((wide - 0.34) / 0.66);
  const restHeight = small / (mobile ? 1.16 : 4 / 3);
  return {
    x,
    y: y + view.bar * (1 - immersive * 0.5),
    immersive,
    width: mix(small, w, wide),
    restHeight,
    docking: 0,
    fullHeight: h + view.bar,
    height: mix(restHeight, h, wide) + view.bar * immersive,
    wide,
    take,
    travel,
    shadeTop: mobile ? 0 : shadeTop,
    shadeBottom: mobile ? 0 : shadeBottom,
    top: heroTop - view.bar * immersive,
    bottom: mobile ? mix(mobileBottom, h, wide) : h,
  };
}
export type Framing = ReturnType<typeof framing>;
