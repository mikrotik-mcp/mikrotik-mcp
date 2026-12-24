import { z } from "zod";
import { topology, analyzeFailure } from "./topology";
import type { RecoveryRun } from "../recovery-lab/model";
export const clabInput = topology.extend({
  name: z.string().regex(/^[a-z][a-z0-9-]{0,30}$/),
  image: z
    .string()
    .max(200)
    .regex(/^[a-z0-9][a-z0-9._/-]*:[A-Za-z0-9_][a-zA-Z0-9_.-]*$/),
});
export function generateLab(input: z.input<typeof clabInput>) {
  const a = clabInput.parse(input);
  analyzeFailure(a);
  const ports = new Map<string, number>();
  function endpoint(n: string) {
    const port = (ports.get(n) ?? 1) + 1;
    ports.set(n, port);
    return `${n}:ether${port}`;
  }
  return {
    name: a.name,
    topology: {
      nodes: Object.fromEntries(a.nodes.map((n) => [n, { kind: "mikrotik_ros", image: a.image }])),
      links: a.links.map(({ from, to }) => ({ endpoints: [endpoint(from), endpoint(to)] })),
    },
  };
}
export const REQUIRED_CHECKS = [
  "authenticated-boot",
  "import",
  "configuration-readback",
  "reboot-persistence",
  "isolation",
] as const;
export function compareRuns(
  before: Pick<RecoveryRun, "result" | "commandSha256">,
  after: Pick<RecoveryRun, "result" | "commandSha256">,
) {
  return {
    sameCommands: before.commandSha256 === after.commandSha256,
    checks: REQUIRED_CHECKS.map((name) => {
      const a = before.result?.checks.find((c) => c.name === name)?.state ?? "unknown";
      const b = after.result?.checks.find((c) => c.name === name)?.state ?? "unknown";
      return { name, before: a, after: b, regression: a === "pass" && b === "fail" };
    }),
  };
}
