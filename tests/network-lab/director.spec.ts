import { pairedAddress, confirmedPairs } from "../../src/network-lab/live/peers";
import { expect, test } from "vite-plus/test";
import { director } from "../../src/network-lab/director";
test("rank service exits and add opt-in latency switching", () => {
  const run = director.run;
  expect(run(director.example).rows[0][0]).toBe("North");
  expect(run({ ...director.example, workload: "Download" }).rows[0][0]).toBe("East");
  expect(run({ ...director.example, asOf: 1 }).rows).toHaveLength(0);
});
test("probes only join unambiguous reciprocal point-to-point assignments", () => {
  expect(pairedAddress("10.0.0.1/30", "10.0.0.0")).toBe("10.0.0.2");
  expect(pairedAddress("10.0.0.1/24", "10.0.0.0")).toBeUndefined();
  const a = { ip: "10.0.0.1", link: "a", device: "home", peer: "10.0.0.2" };
  const b = { ip: a.peer, peer: a.ip, device: "other", link: "b" };
  expect(confirmedPairs([a], [b])).toHaveLength(1);
  expect(confirmedPairs([a], [b, b])).toHaveLength(0);
  expect(confirmedPairs([a], [{ ...b, peer: b.ip }])).toHaveLength(0);
});
test("an unmeasured gateway cannot earn a preference", () => {
  const r = director.run({
    workload: "Browsing",
    asOf: 1000,
    samples: [{ at: 1000, path: "gw", service: "main", health: "unknown" }],
  });
  expect(r.rows[0][2]).toBeNull();
  expect(r.rows[0][4]).toBe("Insufficient evidence");
});

test.each([
  ["Upload", "North"],
  ["Streaming", "East"],
  ["Gaming", "North"],
  ["Calls", "East"],
])("ranks %s only where three complete samples exist", (workload, winner) => {
  const incomplete = {
    path: "unknown",
    service: "Office",
    at: director.example.asOf,
    health: "pass",
  };
  const result = director.run({
    ...director.example,
    workload,
    samples: [
      incomplete,
      ...(Array.isArray(director.example.samples) ? director.example.samples : []),
      { ...incomplete, path: "also unknown" },
    ],
  });
  expect(result.rows[0][0]).toBe(winner);
  expect(result.rows.slice(-2).every((r) => r[4] === "Insufficient evidence")).toBe(true);
});
