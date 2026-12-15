import { z } from "zod";
import { amount, bars, defineLab, label, percent, round } from "./model";
export const budget = defineLab({
  id: "plan_resource_budget",
  group: "Operations",
  title: "Resource budget",
  description:
    "Admit jobs in input order against concurrent slots, per-router CPU estimates and combined throughput. Set MIKROTIK_BANDWIDTH_BUDGET_MBPS on the host for a hard aggregate bandwidth-test reservation limit.",
  schema: z.object({
    limitMbps: amount.nullable(),
    slots: z.number().int().min(1).max(64),
    cpuLimit: percent,
    jobs: z
      .array(
        z.object({
          name: label,
          router: label,
          mbps: amount,
          cpu: percent.optional(),
          observedCpu: percent.optional(),
          active: z.boolean().optional(),
        }),
      )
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
    const active = jobs.filter((j) => j.active);
    let used = active.reduce((sum, j) => sum + j.mbps, 0),
      running = active.length;
    const cpu = new Map<string, number>();
    const rows = jobs.map((j) => {
      const load = (cpu.get(j.router) ?? j.observedCpu ?? 0) + (j.cpu ?? 0);
      const decision = j.active
        ? "Running"
        : running >= slots
          ? "Slots full"
          : limitMbps !== null && used + j.mbps > limitMbps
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
      return [
        j.name,
        j.router,
        j.mbps,
        j.cpu ?? null,
        decision,
        limitMbps === null ? null : round(limitMbps - used),
        j.observedCpu ?? null,
      ];
    });
    return {
      title: `${running} admitted · ${round(used)} Mbps reserved`,
      note: `${
        limitMbps === null ? "No aggregate traffic limit configured. " : ""
      }Current CPU comes from recent router readings. Supply incremental CPU cost for planning. CPU projections are advisory.`,
      columns: ["Job", "Router", "Mbps", "Added CPU %", "Decision", "Free Mbps", "Current CPU %"],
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
