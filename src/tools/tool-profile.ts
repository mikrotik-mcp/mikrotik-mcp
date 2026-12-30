/** CPU profiler — `/tool profile`. */
import { isRouterOS6 } from "../core/routeros-v6";
import { fixedReadFields } from "../core/routeros-menus";
import { monitorJSON, monitorOptions } from "./_monitor";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { READ, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { looksLikeError, isEmpty, Cmd } from "../core/routeros";

export const profileTools: ToolModule = [
  defineTool({
    name: "profile_cpu",
    title: "Sample CPU Usage by Process",
    annotations: READ,
    description:
      "Sample CPU usage by RouterOS process. Omit cpu or use total for average load across cores. " +
      "Use all for a per-core breakdown or a zero-based index for one core. " +
      "Single-core routers have only the default view. Allow several frames for process data.",
    inputSchema: {
      duration: z.number().int().min(1).default(5).describe("Sampling duration in seconds."),
      cpu: z
        .union([z.number().int().nonnegative(), z.string().regex(/^(?:total|all|0|[1-9]\d*)$/)])
        .optional()
        .describe(
          "total (default), all, or a zero-based CPU index as an integer or decimal string.",
        ),
      without_paging: monitorOptions.without_paging,
      as_value: z
        .boolean()
        .optional()
        .describe("RouterOS 7. Return the final process sample as JSON with native usage values."),
      freeze_frame_interval: z
        .number()
        .min(0.02)
        .max(30)
        .multipleOf(0.001)
        .optional()
        .describe("Seconds between frames, in millisecond increments. Must not exceed duration."),
    },
    async handler(a, ctx) {
      if (a.freeze_frame_interval !== undefined && a.freeze_frame_interval > a.duration)
        return "Error: Frame interval exceeds the sampling duration.";
      if ((a.as_value || a.without_paging) && (await isRouterOS6(ctx)))
        return "Error: Omit as_value and without_paging for RouterOS 6 CPU profiling.";
      let cpu = a.cpu;
      if (cpu !== undefined) {
        const count = Number(
          await executeMikrotikCommand(":put [/system resource get cpu-count]", ctx),
        );
        if (!Number.isSafeInteger(count) || count < 1) return "Error: Could not verify CPU count.";
        if (cpu !== "total" && cpu !== "all" && Number(cpu) >= count)
          return "Error: CPU index must be smaller than the CPU count.";
        // Single-core RouterOS rejects the cpu parameter even for total and 0.
        if (count === 1) cpu = undefined;
      }
      ctx.info(`Profiling CPU (duration=${a.duration}s)`);
      const cmd = new Cmd("/tool profile")
        .set("duration", `${a.duration}s`)
        .opt("cpu", cpu)
        .opt(
          "freeze-frame-interval",
          a.freeze_frame_interval === undefined
            ? undefined
            : `${String(Math.round(a.freeze_frame_interval * 1000))}ms`,
        )
        .raw(a.without_paging ? "without-paging" : undefined)
        .raw(a.as_value ? "as-value" : undefined);
      const result = await executeMikrotikCommand(
        a.as_value ? cmd.jsonResult(true) : cmd.build(),
        ctx,
      );
      if (a.as_value)
        return monitorJSON(
          result,
          fixedReadFields["/tool/profile"]!.values.split(" "),
          "Error: CPU sample unavailable. Verify RouterOS version and sampling options.",
          "table",
        );
      if (looksLikeError(result)) return `Failed to profile CPU: ${result}`;
      return isEmpty(result)
        ? "CPU profiling completed; no data returned."
        : `CPU PROFILE:\n\n${result}`;
    },
  }),
];
