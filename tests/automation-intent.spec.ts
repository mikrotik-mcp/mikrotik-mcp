import { it, expect } from "vite-plus/test";
import { intent, validateIntent } from "../src/automation/intent";
it("keeps unavailable metrics distinct from violations", () => {
  const { checks } = intent.parse({
    checks: [
      { metric: "cpu", limit: 75 },
      { metric: "interface", name: "vpn", limit: 1 },
      { metric: "default routes", limit: 1 },
    ],
  });
  expect(
    validateIntent(checks, {
      at: 1,
      finishedAt: 2,
      cpu: 80,
      interfaces: [{ name: "vpn", running: true }],
      gaps: [],
      reachable: true,
    }).map((r) => r.status),
  ).toEqual(["violation", "pass", "unknown"]);
});
