import { randomUUID } from "node:crypto";
import { operationsStore } from "../operations/store";
import type { WorkspaceRecord } from "../operations/store";
import type { ToolContext } from "../core/context";
import { resolveDeviceName } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { labGraph, validateLabReport } from "../automation/chr";
import type { LabGraph } from "../automation/chr";
import { runnerConfig, callRunner } from "./runner";
interface Run extends WorkspaceRecord {
  graph: LabGraph;
  binding: string;
}
const kind = "multi-chr";
export async function multiLab(
  input: { graph: unknown; confirm: boolean } | { id: string; stop?: boolean; confirm?: boolean },
  ctx: ToolContext,
) {
  const device = resolveDeviceName(ctx.device);
  const start = "graph" in input;
  const stop = !start && input.stop;
  const tool = start ? "run_lab_regression" : stop ? "stop_lab_regression" : "get_lab_regression";
  assertDeviceAccess([device], tool, start || stop ? "WRITE" : "READ");
  if ((start || stop) && input.confirm !== true)
    throw new Error("Confirm the isolated lab operation.");
  const cfg = runnerConfig(true);
  if (!cfg)
    throw new Error(
      "Configure MIKROTIK_CHR_RUNNER_URL and MIKROTIK_CHR_RUNNER_TOKEN on the server.",
    );
  const store = await operationsStore();
  const run: Run | undefined = start
    ? {
        id: randomUUID(),
        device,
        updatedAt: Date.now(),
        binding: cfg.binding,
        graph: labGraph.parse(input.graph),
      }
    : store.get<Run>(kind, input.id, device);
  if (!run || run.binding !== cfg.binding) throw new Error("Unknown lab or changed runner.");
  if (start) {
    store.prune(kind, device, Date.now() - 86400000);
    store.put(kind, run);
  }
  try {
    const raw = await callRunner(
      start ? "PUT" : stop ? "DELETE" : "GET",
      `/v1/labs/${run.id}`,
      start ? run.graph : undefined,
      true,
    );
    return validateLabReport(run.id, run.graph, raw);
  } catch (e) {
    throw new Error(
      `Lab ${run.id}: ${e instanceof Error ? e.message : "request failed"}. Check status before starting another run.`,
    );
  }
}
