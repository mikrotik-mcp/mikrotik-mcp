import { z } from "zod";
import type { FlightSample } from "../flight-recorder/model";
export const metrics = [
  "cpu",
  "memory",
  "interface",
  "default routes",
  "management",
  "management ms",
  "login failures",
  "link interruptions",
  "configuration events",
] as const;
export const check = z
  .object({
    metric: z.enum(metrics),
    limit: z.number().int().min(0).max(60000),
    name: z.string().trim().max(100).default(""),
  })
  .refine(
    (a) => a.metric === "management ms" || a.limit <= 100,
    "Maximum 100 except for milliseconds",
  )
  .refine((a) => a.metric !== "interface" || !!a.name, "Specify the interface or tunnel name");
export const intent = z.object({ checks: z.array(check).min(1).max(12) });
export type Check = z.output<typeof check>;
export function validateIntent(checks: Check[], sample?: FlightSample) {
  return checks.map((rule) => {
    const { metric, limit, name } = rule;
    let actual: number | undefined;
    let expected = 1,
      advice = "";
    switch (metric) {
      case "cpu":
      case "memory":
        actual = sample?.[metric];
        expected = limit;
        advice = "Inspect resource history and profile before changing services.";
        break;
      case "interface": {
        const link = sample?.interfaces.find((i) => i.name === name);
        actual = link ? Number(link.running) : undefined;
        advice = "Check carrier, peer state and backup path.";
        break;
      }
      case "management ms":
        actual = sample?.managementMs;
        expected = limit;
        advice = "Inspect management transport latency and resource pressure.";
        break;
      case "login failures":
      case "link interruptions":
      case "configuration events":
        actual = sample?.signals?.[metric];
        expected = limit;
        advice = "Inspect the corresponding recorder events and validate the time window.";
        break;
      case "management":
        actual = sample?.reachable == null ? undefined : Number(sample.reachable);
        advice = "Check the management path from the MCP host.";
        break;
      case "default routes": {
        const routes = sample?.inventory?.["/ip route"];
        if (routes && !sample?.gaps.some((g) => g.startsWith("/ip route")))
          actual = routes.filter(
            (r) =>
              r["dst-address"] === "0.0.0.0/0" &&
              (r["routing-table"] ?? "main") === "main" &&
              (["yes", "true"].includes(r.active) || r.flags?.includes("A")),
          ).length;
        expected = limit;
        advice = "Review gateway health and route distances.";
        break;
      }
    }
    const status =
      actual === undefined
        ? "unknown"
        : (
              ["interface", "management", "default routes"].includes(metric)
                ? actual >= expected
                : actual <= expected
            )
          ? "pass"
          : "violation";
    return {
      rule,
      actual,
      expected,
      status,
      advice:
        status === "pass"
          ? ""
          : status === "unknown"
            ? "Collect a complete sample with the required inventory."
            : advice,
    };
  });
}
