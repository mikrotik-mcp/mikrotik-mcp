import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";

// RouterOS "once" can return the initial progress row. Poll the status
// without restarting the vendor check or repeating a write.
export async function checkUpdates(ctx: ToolContext) {
  let result = await executeMikrotikCommand("/system package update check-for-updates once", ctx);
  const pending = /status:\s*(?:finding out|checking)/i;
  for (let i = 0; i < 16 && pending.test(result); i++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    result = await executeMikrotikCommand("/system package update print", ctx);
  }
  return result;
}
