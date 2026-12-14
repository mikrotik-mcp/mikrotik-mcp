import { z } from "zod";
import { defineLab, label, required, round, groups } from "./model";
import { diagram } from "./dependencies";
const route = z.object({
  client: label,
  family: z.enum(["ipv4", "ipv6"]),
  service: label,
  hops: z.array(label).min(1).max(16),
  priority: z.number().int().min(0).max(255),
  weight: z.number().int().min(1).max(65535),
  state: z.enum(["ready", "unavailable", "unknown"]),
});
export const twin = defineLab({
  id: "simulate_network_twin",
  title: "Digital twin",
  group: "Routing",
  description:
    "Rehearse loss of routers or links across declared IPv4 and IPv6 service paths. Lower priorities win. Equal-priority weights estimate new connection shares.",
  schema: z.object({
    paths: z.array(route).min(1).max(300),
    offline: z.array(label).max(128).default([]),
  }),
  example: {
    offline: [],
    paths: ["ipv4" as const, "ipv6" as const].flatMap((family) =>
      ["North", "West", "East"].map((hop, i) => ({
        client: "Home",
        family,
        service: "Media",
        hops: ["Fiber", hop, "Transit"],
        priority: i === 2 ? 2 : 1,
        weight: i === 0 ? 2 : 1,
        state: family === "ipv6" && i === 1 ? ("unknown" as const) : ("ready" as const),
      })),
    ),
  },
  analyze({ paths, offline }) {
    const names = [...new Set(paths.flatMap((p) => [p.client, ...p.hops]))];
    required(names.length <= 200, "Use up to 200 distinct nodes.");
    required(
      paths.every((p) => new Set([p.client, ...p.hops]).size === 1 + p.hops.length),
      "A path contains a loop.",
    );
    required(
      offline.every((n) => names.includes(n)),
      "Unknown offline node.",
    );
    const nodes = names.map((name) => ({
      name,
      kind: offline.includes(name)
        ? "Offline"
        : paths.some((p) => p.client === name)
          ? "Source"
          : "Hop",
      requires: [
        ...new Set(
          paths.flatMap((p) => {
            const chain = [p.client, ...p.hops],
              i = chain.indexOf(name);
            return i < 0 ||
              i === chain.length - 1 ||
              offline.includes(name) ||
              offline.includes(chain[i + 1]) ||
              p.state !== "ready"
              ? []
              : [chain[i + 1]];
          }),
        ),
      ],
    }));
    const rows = groups(paths, (p) => JSON.stringify([p.client, p.service, p.family])).flatMap(
      ([, choices]) => {
        function distribute(down: string[]) {
          const available = choices.filter(
            (p) => ![p.client, ...p.hops].some((h) => down.includes(h)),
          );
          const best = Math.min(
            ...available.filter((p) => p.state === "ready").map((p) => p.priority),
          );
          const uncertain = available.some((p) => p.state === "unknown" && p.priority <= best);
          const active = available.filter((p) => p.state === "ready" && p.priority === best);
          const total = active.reduce((a, p) => a + p.weight, 0);
          return choices.map((p) =>
            !available.includes(p) || p.state === "unavailable"
              ? 0
              : uncertain
                ? null
                : active.includes(p)
                  ? round((100 * p.weight) / total)
                  : 0,
          );
        }
        const before = distribute([]),
          after = distribute(offline);
        return choices.map((p, i) => [
          p.client,
          p.service,
          p.family,
          p.hops.join(" → "),
          before[i],
          after[i],
          after.every((x) => x === 0)
            ? "No route"
            : after[i] === null
              ? "Unknown"
              : after[i] === 0
                ? "Inactive"
                : "Selected",
        ]);
      },
    );
    return {
      title: `${offline.length} offline · ${paths.length} candidate paths`,
      note: "Model of declared paths only. Unknown health can prevent a verdict. Weights estimate connection shares, not throughput, packet filtering or session survival.",
      columns: ["Client", "Service", "Family", "Path", "Before %", "After %", "Outcome"],
      rows,
      chart: diagram(nodes),
    };
  },
});
