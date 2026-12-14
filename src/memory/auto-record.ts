import { resolveDeviceName } from "../core/runtime";
/**
 * Automatic memory recording — bridges tool execution to the knowledge graph.
 *
 * Called from the registry's `finally` block after every tool call. When memory
 * is enabled it:
 *   1. Auto-creates a device entity on first contact (idempotent).
 *   2. Logs the tool call in `memory_activity` so the dashboard and
 *      `memory_read_graph` reflect real activity without explicit AI action.
 *
 * Entirely fire-and-forget — never throws, never slows the tool path.
 */
import { settings } from "../embeddings/runtime";
import { getMemoryStore, isMemoryEnabled } from "./accessor";

export interface ToolMemoryRecord {
  tool: string;
  device?: string;
  deviceScoped?: boolean;
  isError: boolean;
  durationMs: number;
}

/**
 * Record a tool call to the knowledge graph. Safe to call on every invocation —
 * returns immediately when memory is disabled, and swallows all errors.
 */
export function recordToolToMemory(record: ToolMemoryRecord): void {
  if (!isMemoryEnabled() || record.tool.startsWith("memory_") || !settings().autoRecord) return;
  void (async () => {
    try {
      // Resolve before awaiting. A single-device invocation carries no device argument.
      const device = record.deviceScoped ? resolveDeviceName(record.device) : record.device;
      const store = await getMemoryStore();

      // Auto-create a device entity on first contact (INSERT OR IGNORE).
      if (device && !record.isError) {
        store.createEntities([{ name: device, entityType: "device" }]);
      }

      // Log the tool call in the activity table.
      store.logActivity("tool_call", record.tool, {
        device,
        durationMs: record.durationMs,
        isError: record.isError,
      });
    } catch {
      // Observability must never disrupt the tool path.
    }
  })();
}
