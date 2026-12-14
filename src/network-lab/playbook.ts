import { z } from "zod";
import { defineLab, bars, label, required } from "./model";
const step = z.object({
  task: label,
  verify: label,
  rollback: label.optional(),
  changesState: z.boolean(),
  result: z.enum(["pending", "pass", "fail", "skipped"]),
  onFailure: z.enum(["stop", "continue"]).default("stop"),
});
export const playbook = defineLab({
  id: "review_network_playbook",
  title: "AI playbooks",
  group: "Knowledge",
  description:
    "Rehearse a sequence, check prerequisites and record outcomes. State-changing steps always require separate authorization in the owning workflow.",
  schema: z.object({
    name: label,
    prerequisites: z.array(label).max(32),
    ready: z.boolean(),
    steps: z.array(step).min(1).max(100),
  }),
  example: {
    name: "Restore service quality",
    prerequisites: ["Confirm affected device", "Keep management access"],
    ready: true,
    steps: [
      "Verify actual exit",
      "Measure idle and loaded latency",
      "Review a route change",
      "Recheck client traffic",
    ].map((task, i) => ({
      task,
      verify: [
        "Match the expected provider",
        "Check against the baseline",
        "Confirm a recovery procedure",
        "Compare with the first run",
      ][i],
      rollback: i === 2 ? "Restore prior routing selection" : undefined,
      changesState: i === 2,
      result: i === 0 ? ("pass" as const) : ("pending" as const),
    })),
  },
  analyze({ name, prerequisites, ready, steps }) {
    required(prerequisites.length > 0 || !ready, "Document prerequisites before starting.");
    let hold = !ready,
      done = 0;
    const rows = steps.map((s, i) => {
      const gate = hold
        ? "Blocked"
        : s.result === "pending"
          ? s.changesState
            ? s.rollback
              ? "Needs approval"
              : "Missing rollback"
            : "Next"
          : s.result;
      if (!hold && s.result === "pass") done++;
      if (
        s.result === "pending" ||
        (s.result === "fail" && (s.onFailure === "stop" || s.changesState)) ||
        (s.changesState && s.result === "skipped")
      )
        hold = true;
      return [
        i + 1,
        s.task,
        gate,
        s.verify,
        s.changesState ? "Required" : "Read",
        s.rollback ?? null,
      ];
    });
    return {
      title: `${name} · ${done} / ${steps.length} passed`,
      note: `Prerequisites · ${prerequisites.join(
        " · ",
      )}. This checklist records operator attestations. No tool is invoked.`,
      columns: ["Step", "Action", "State", "Success criterion", "Approval", "Recovery"],
      rows,
      chart: bars(
        rows.map((r) => String(r[1])),
        rows.map((r) => (r[2] === "pass" ? 100 : 0)),
        "%",
        "Progress",
      ),
      details: { name, prerequisites, steps },
    };
  },
});
