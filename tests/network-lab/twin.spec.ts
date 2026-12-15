import { expect, test } from "vite-plus/test";
import { twin } from "../../src/network-lab/twin";
test("simulate dual stack failover and path weights", () => {
  const run = twin.run;
  const data = { ...twin.example, offline: ["North"] };
  expect(run(data).rows[1][5]).toBe(100);
  expect(run(data).rows[4][5]).toBeNull();
  expect(run({ ...data, offline: ["Fiber"] }).rows[0][6]).toBe("No route");
});
test("an inactive backup remains uncertain after a simulated outage", () => {
  const data = {
    paths: [
      {
        family: "ipv4",
        client: "test",
        service: "main",
        hops: ["west"],
        priority: 1,
        weight: 1,
        state: "ready",
      },
      {
        family: "ipv4",
        client: "test",
        service: "main",
        hops: ["east"],
        priority: 2,
        weight: 1,
        state: "unknown",
      },
    ],
  };
  expect(twin.run({ ...data, offline: ["west"] }).rows[1][5]).toBeNull();
});
