import { test, expect } from "vite-plus/test";
import { chooseExit } from "../../src/service-routing/model";
import type { RoutingPolicy } from "../../src/service-routing/model";
test("healthy exits never switch without separate opt-in and recent paired measurements", () => {
  const now = 1000000;
  const p = {
    state: "active",
    activeTable: "a",
    tables: ["a", "b"],
    primary: "a",
    failuresBeforeSwitch: 3,
    armedUntil: now + 1,
    cooldownSeconds: 120,
    samples: ["a", "b"].flatMap((table) =>
      [1, 2, 3].map((i) => ({
        at: now - i * 1000,
        table,
        state: "pass",
        elapsedMs: table === "a" ? 160 : 90,
      })),
    ),
  } as RoutingPolicy;
  expect(chooseExit(p, now)).toBeUndefined();
  p.optimizeLatency = true;
  expect(chooseExit(p, now)).toBe("b");
  expect(chooseExit(p, now + 1)).toBeUndefined();
  p.samples[3].state = "unknown";
  expect(chooseExit(p, now)).toBeUndefined();
});
