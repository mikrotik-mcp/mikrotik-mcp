import { expect, test } from "vite-plus/test";
import { placeGlobeLabels } from "../../ui/observability/components/ui/globe-labels";

test.each([260, 400])("separates nearby cities through rotation at %i pixels", (size) => {
  for (let x = 0; x <= size; x += 10) {
    const pins = [133, 127, 145, 115, 139].map((width, i) => ({
      x,
      y: x + (i % 3),
      width,
      height: 22,
    }));
    const boxes = placeGlobeLabels(pins, size, size);
    for (const [i, box] of boxes.entries()) {
      expect(box).toBeDefined();
      if (!box) continue;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(size);
      expect(box.y + box.height).toBeLessThanOrEqual(size);
      for (const other of boxes.slice(0, i)) {
        if (other) expect(Math.abs(other.y - box.y)).toBeGreaterThanOrEqual(28);
      }
    }
  }
});
test("distant cities keep their own positions on the same row", () => {
  const pins = [60, 330].map((x) => ({ x, y: 200, width: 100, height: 22 }));
  expect(placeGlobeLabels(pins, 400, 400).map((b) => b?.y)).toEqual([172, 172]);
});
test("reserves space for the priority pin when the map is full", () => {
  const pin = { x: 60, y: 40, width: 110, height: 22 };
  const boxes = placeGlobeLabels([pin, pin, pin], 120, 70);
  expect(boxes[0]).toBeDefined();
  expect(boxes[2]).toBeUndefined();
});
