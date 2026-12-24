import { it, expect } from "vite-plus/test";
import { correlate } from "../src/automation/logs";
import { logEvidence } from "../src/flight-recorder/model";
it("anchors windows and drops message bodies", () => {
  const results = correlate(
    [3000, 1000, 2000].map((at) => logEvidence({ message: "link down sensitive" }, at)),
    1,
  );
  expect(results.groups.map((g) => g.events.length)).toEqual([2, 1]);
  expect(results.recurring[0][1]).toBe(3);
  expect(JSON.stringify(results)).not.toContain("sensitive");
});
