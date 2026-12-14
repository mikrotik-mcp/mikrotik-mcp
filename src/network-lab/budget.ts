import { z } from "zod";
import { amount, bars, defineLab, label, percent, round } from "./model";
export const budget = defineLab({
  id: "plan_resource_budget",
  group: "Operations",
  title: "Resource budget",
  description:
    "Admit jobs in input order against concurrent slots, per-router CPU estimates and combined throughput. Set MIKROTIK_BANDWIDTH_BUDGET_MBPS on the host for a hard aggregate bandwidth-test reservation limit.",
  schema: z.object({
    limitMbps: amount,
    slots: z.number().int().min(1).max(64),
    cpuLimit: percent,
    jobs: z
      .array(z.object({ name: label, router: label, mbps: amount, cpu: percent.optional() }))
      .max(100),
  }),
  example: {
    limitMbps: 450,
    slots: 3,
    cpuLimit: 80,
    jobs: ["Uplink", "Nightly check", "Archive", "Tunnel"].map((name, i) => ({
      name,
      router: "West",
      mbps: 120 + i * 30,
      cpu: [18, 15, 53, 24][i],
    })),
  },
  analyze({ limitMbps, slots, cpuLimit, jobs }) {
    let used = 0,
      running = 0;
    const cpu = new Map<string, number>();
    const rows = jobs.map((j) => {
      const load = (cpu.get(j.router) ?? 0) + (j.cpu ?? 0);
      const decision =
        running >= slots
          ? "Slots full"
          : used + j.mbps > limitMbps
            ? "Traffic cap"
            : load > cpuLimit
              ? "CPU cap"
              : j.cpu === undefined
                ? "CPU unknown"
                : "Admit";
      if (decision === "Admit") {
        running++;
        used += j.mbps;
        cpu.set(j.router, load);
      }
      return [j.name, j.router, j.mbps, j.cpu ?? null, decision, round(limitMbps - used)];
    });
    return {
      title: `${running} admitted · ${round(used)} Mbps reserved`,
      note: "Planning only. Enter incremental CPU cost. Saved job limits are traffic ceilings. CPU projections are not enforced.",
      columns: ["Job", "Router", "Mbps", "CPU %", "Decision", "Free Mbps"],
      rows,
      chart: bars(
        jobs.map((j) => j.name),
        jobs.map((j) => j.mbps),
        "Mbps",
        "Requests",
      ),
    };
  },
});
