import type { ToolContext } from "../core/context";
import { resolveDeviceName } from "../core/runtime";
import { getFeedbackStore } from "./accessor";

/** Keep command arguments, script bodies and router output out of Feedback. */
function operationFor(command: string): string {
  const path = command.match(
    /^(?::put\s*\[\s*)?\/(?:[a-z][a-z0-9-]*[ /\t]+){0,10}?(?:print|get|find|add|set|unset|remove|enable|disable|move|monitor|export|import|run|start|stop|reset|flush|fetch|ping)(?=$|[\s;\]])/i,
  );
  const menu = path?.[0].slice(path[0].indexOf("/")) ?? command.match(/^\/[a-z][a-z0-9/-]*/i)?.[0];
  return menu
    ? menu
        .toLowerCase()
        .replace(/[ /\t]+/g, "/")
        .slice(0, 200)
    : "run_routeros_command";
}

/** Persist the capability gap before dispatch, even if the router later fails. */
export async function recordRawFallback(
  command: string,
  reason: string | undefined,
  ctx: ToolContext,
) {
  const operation = operationFor(command);
  const store = await getFeedbackStore();
  const { issue } = store.submit(
    {
      kind: "missing_tool",
      impact: "degraded",
      operation,
      title:
        operation === "run_routeros_command"
          ? "Missing dedicated tool for a RouterOS script"
          : `Missing dedicated support for ${operation}`,
      detail:
        reason ||
        "No dedicated tool was found for this operation. Review the linked raw CLI call for the missing capability.",
      workaround: "Fallback to `run_routeros_command`.",
      call_id: ctx.callId,
      device: resolveDeviceName(ctx.device),
      tags: ["raw-fallback"],
    },
    "llm",
  );
  return issue.id;
}
