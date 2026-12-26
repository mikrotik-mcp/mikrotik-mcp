import { evaluateAccess, getAccessPolicy } from "../core/access";
import { tryResolveDeviceName } from "../core/runtime";
import { redactAuditText } from "./event";
import type { ToolEvent } from "./event";
import type { EventStore } from "./store";

export function historyDenial(event: ToolEvent, policy = getAccessPolicy()) {
  if (!policy.enabled) return;
  const device = event.device ? (tryResolveDeviceName(event.device) ?? event.device) : undefined;
  const { scope } = policy;
  if (!device && (scope.noDevices || scope.devices?.length || scope.denyDevices?.length))
    return "this record has no attributable device under a device-restricted scope.";
  const check = (tool: string) =>
    evaluateAccess(policy, { tool, device, risk: "READ", now: Date.now() });
  const decision = check(event.tool);
  if (!decision.allowed) return decision.reason;
  if (event.tool === "invoke_tool") {
    try {
      const name = JSON.parse(event.input).name;
      if (typeof name === "string" && name && check(name).allowed) return;
    } catch {
      /* Missing or truncated attribution must fail closed. */
    }
    return "the delegated tool is outside this scope or cannot be established from the saved input.";
  }
}

export function callSummary(e: ToolEvent) {
  const input = redactAuditText(e.input);
  return {
    id: e.id,
    task_id: e.taskId,
    ts: new Date(e.ts).toISOString(),
    tool: e.tool,
    device: e.device ?? null,
    outcome: e.isError ? "error" : "ok",
    durationMs: e.durationMs,
    risk: e.risk,
    truncated: e.truncated,
    captured: e.bodyCaptured,
    input: input.length > 300 ? `${input.slice(0, 300)}…` : input,
    error: e.error ? redactAuditText(e.error).slice(0, 200) : null,
  };
}

export function context(store: EventStore, e: ToolEvent, before = 0, after = 0) {
  if (!before && !after) return;
  if (!e.taskId || !e.device) return { before: [], after: [], unavailable: true };
  const nearby = (side: "before" | "after", n: number) => {
    if (!n) return [];
    const rows = store.query({
      taskId: e.taskId,
      device: e.device,
      anchor: { side, ts: e.ts, id: e.id },
      limit: n,
    });
    const visible = rows
      .filter(
        (row) =>
          row.device === e.device &&
          row.taskId === e.taskId &&
          row.id !== e.id &&
          !historyDenial(row),
      )
      .map(callSummary);
    return side === "before" ? visible.reverse() : visible;
  };
  return { before: nearby("before", before), after: nearby("after", after) };
}
