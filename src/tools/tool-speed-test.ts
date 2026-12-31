/** Speed test — `/tool speed-test`. */
import { z } from "zod";
import { WRITE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd } from "../core/routeros";
import { measurementTime } from "../core/schema";
import { routerOSDurationNanos } from "../core/routeros-time";
import { throughputAddress, throughputOptions, runThroughput } from "./_throughput";

export const speedTestTools: ToolModule = [
  defineTool({
    name: "speed_test",
    title: "Run RouterOS Speed Test",
    annotations: { ...WRITE, openWorldHint: true },
    description:
      "Test latency, jitter and TCP/UDP throughput in both directions between authorized RouterOS peers. This can saturate the link and consume CPU. Each of five phases runs for duration seconds, plus pauses. Use once or sample_duration for an early sample. Check status before interpreting results.",
    inputSchema: {
      ...throughputOptions("speed-test"),
      address: throughputAddress,
      duration: z
        .int()
        .min(5)
        .max(60)
        .default(10)
        .describe("Seconds per phase (RouterOS test-duration)."),
      sample_duration: measurementTime(20, 300000).describe(
        "Optional overall observation limit (RouterOS duration), 20ms to 5m. May end before all phases finish.",
      ),
      interval: measurementTime(20, 30000).describe("Reporting interval from 20ms to 30s."),
      connection_count: z
        .int()
        .min(1)
        .max(255)
        .optional()
        .describe("Parallel TCP connections. RouterOS defaults to 20 or the CPU count if higher."),
      user: z.string().min(1).optional().describe("Username for the target device"),
      password: z.string().optional().describe("Password for the target device"),
    },
    async handler(a, ctx) {
      if (a.password !== undefined && !a.user)
        return "Error: A speed test password requires a user.";
      if (a.once && a.sample_duration) return "Error: Choose once or sample_duration.";
      const windowMs = a.sample_duration
        ? Number(routerOSDurationNanos(a.sample_duration)) / 1e6
        : a.duration * 5000;
      const step = a.interval ? Number(routerOSDurationNanos(a.interval)) / 1e6 : 0;
      if (!Number.isInteger(windowMs) || !Number.isInteger(step))
        return "Error: Use whole milliseconds for test timing.";
      if (step > windowMs) return "Error: Report interval exceeds the measurement window.";
      ctx.info(`Speed test to ${a.address} (test-duration=${a.duration}s)`);
      const cmd = new Cmd("/tool speed-test")
        .set("address", a.address)
        .set("test-duration", `${a.duration}s`)
        .opt("connection-count", a.connection_count)
        .opt("user", a.user)
        .opt("password", a.password)
        .opt("duration", a.sample_duration)
        .opt("interval", a.interval);
      return runThroughput("speed-test", cmd, a, windowMs, ctx);
    },
  }),
];
