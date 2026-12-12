type Pin = { x: number; y: number; width: number; height: number };
const gap = 6;

/** Keep the geographic anchor fixed. Pack visible labels in priority order,
 * taking the nearest available space above or below each marker. */
export function placeGlobeLabels(pins: Pin[], width: number, height: number) {
  const placed: Pin[] = [];
  return pins.map((pin) => {
    const left = Math.max(0, Math.min(pin.x - pin.width / 2, width - pin.width));
    const neighbors = placed.filter(
      (p) => p.x < left + pin.width + gap && left < p.x + p.width + gap,
    );
    const above = pin.y - pin.height - gap;
    const below = pin.y + gap;
    const candidates = [above, below];
    for (const p of neighbors) candidates.push(p.y - gap - pin.height, p.y + p.height + gap);
    let best: Pin | undefined;
    let distance = Infinity;
    for (const top of candidates) {
      if (top < 0 || top + pin.height > height) continue;
      const score = Math.min(Math.abs(top - above), Math.abs(top - below));
      if (score >= distance) continue;
      if (neighbors.some((p) => top < p.y + p.height + gap && p.y < top + pin.height + gap))
        continue;
      best = { ...pin, x: left, y: top };
      distance = score;
    }
    if (best) placed.push(best);
    return best;
  });
}

/** Read all COBE anchor positions before writing transforms, without React updates per frame. */
export function layoutGlobeLabels(layer: HTMLElement) {
  const width = layer.clientWidth;
  const height = layer.clientHeight;
  // COBE writes percentage positions on the canvas wrapper. Nested CSS
  // anchors can resolve to (0,0) in embedded browsers.
  const markers = new Map<string, HTMLElement>();
  for (const point of layer.parentElement!.querySelectorAll<HTMLElement>(
    '[style*="anchor-name"]',
  )) {
    markers.set(point.style.getPropertyValue("anchor-name"), point);
  }
  const visible = [];
  const hidden = [];
  const styles = getComputedStyle(layer);
  for (const anchor of layer.querySelectorAll<HTMLElement>("[data-globe-anchor]")) {
    const id = anchor.dataset.globeAnchor;
    const point = markers.get(`--cobe-${id}`);
    if (!point || !styles.getPropertyValue(`--cobe-visible-${id}`)) {
      hidden.push(anchor);
      continue;
    }
    const label = anchor.lastElementChild as HTMLElement;
    const pin = {
      anchor,
      label,
      x: (Number.parseFloat(point.style.left) * width) / 100,
      y: (Number.parseFloat(point.style.top) * height) / 100,
      width: label.offsetWidth,
      height: label.offsetHeight,
    };
    if (label.querySelector("[data-selected]")) visible.unshift(pin);
    else visible.push(pin);
  }
  const positions = placeGlobeLabels(visible, width, height);
  for (const el of hidden) el.style.visibility = "hidden";
  visible.forEach(({ anchor, label, x, y }, i) => {
    const box = positions[i];
    anchor.style.visibility = box ? "visible" : "hidden";
    if (!box) return;

    const dx = box.x - x;
    const dy = box.y - y;
    label.style.transform = `translate(${box.x}px,${box.y}px)`;
    const line = anchor.firstElementChild as HTMLElement;
    const endX = dx + box.width / 2;
    const endY = dy + (dy < 0 ? box.height : 0);
    line.style.transform = `translate(${x}px,${y}px) rotate(${Math.atan2(endY, endX)}rad) scaleX(${Math.hypot(endX, endY)})`;
  });
}
