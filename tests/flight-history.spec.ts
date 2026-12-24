import { it, expect } from "vite-plus/test";
import { history } from "../src/flight-recorder/history";
it("replays completed observations and preserves gaps", () => {
  const samples = [1, 3, 5].map((at) => ({
    at,
    finishedAt: at + 1,
    interfaces: [],
    gaps: at === 3 ? ["offline"] : [],
    reachable: true,
    inventory: { arp: at === 3 ? [] : [{ mac: "AA" }] },
  }));
  const h = history(samples, 2, 5, "aa");
  expect(h.timeline).toHaveLength(2);
  expect(h.timeline[1]).toMatchObject({
    gaps: ["offline"],
    noLongerObserved: h.timeline[0]?.observed,
  });
  expect(history(samples, 0, 1).baseline).toBeNull();
});
