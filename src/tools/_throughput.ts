import { isIP } from "node:net";
import { z } from "zod";
import { parseBandwidthResult, bandwidthRate } from "../bandwidth/model";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { Cmd, flattenLiveOutput, looksLikeError } from "../core/routeros";
import { throughputFields } from "../core/routeros-menus";
import { parseKeyValues } from "../core/routeros-parse";
import { routerOSDurationNanos } from "../core/routeros-time";
import { isRouterOS6 } from "../core/routeros-v6";
import { redactSecrets } from "../utils/redact-secrets";
import { monitorOptions, probeOutput } from "./_monitor";

/** Accept scoped IPv6 destinations only when the router can identify the link. */
function bandwidthEndpoint(value: string) {
  const [target, vrf, extra] = value.split("@");
  if (extra !== undefined || vrf === "") return false;
  const [host, scope, rest] = target.split("%");
  if (rest !== undefined || scope === "") return false;
  if (isIP(host) === 6) return !!scope || !/^fe[89ab][0-9a-f]:/i.test(host);
  return (
    scope === undefined &&
    (isIP(host) === 4 || (!/^[\d.]+$/.test(host) && z.hostname().safeParse(host).success))
  );
}
export const throughputAddress = z
  .string()
  .trim()
  .min(1)
  .max(320)
  .regex(/^[^\p{Cc}]+$/u)
  .refine(bandwidthEndpoint, "Use an IP address or hostname. Link-local IPv6 requires %interface.")
  .describe(
    "Authorized RouterOS bandwidth server. Include %interface for link-local IPv6, for example fe80::1%ether2.",
  );

type Measurement = keyof typeof throughputFields;

/** Limit each test to the public columns reported by its own CLI menu. */
export function throughputOptions(kind: Measurement) {
  return {
    ...probeOutput(throughputFields[kind]),
    once: z
      .boolean()
      .optional()
      .describe("Take one early sample. It may show connection setup or zero rates."),
    freeze_frame_interval: monitorOptions.freeze_frame_interval,
  };
}

type Options = z.infer<z.ZodObject<ReturnType<typeof throughputOptions>>> & {
  direction?: "receive" | "transmit" | "both";
  sample_duration?: string;
  address: string;
  user?: string;
  password?: string;
};

const phases = ["ping", "tcp download", "tcp upload", "udp download", "udp upload"];
const rates = ["tcp-download", "tcp-upload", "udp-download", "udp-upload"];

/** Verify the final phase and its rates even when the caller requests fewer columns. */
export async function runThroughput(
  kind: Measurement,
  cmd: Cmd,
  a: Options,
  windowMs: number,
  ctx: ToolContext,
) {
  const bandwidth = kind === "bandwidth-test";
  const speed = kind === "speed-test";
  const partial = !!a.once || !!a.sample_duration;
  const refresh = a.freeze_frame_interval
    ? Number(routerOSDurationNanos(a.freeze_frame_interval)) / 1e6
    : undefined;
  if (refresh && (!Number.isInteger(refresh) || refresh > windowMs))
    return "Error: Use a whole-millisecond refresh within the measurement window.";
  const required = bandwidth
    ? [
        "status",
        ...(!a.once && a.direction !== "receive" ? ["tx-total-average"] : []),
        ...(!a.once && a.direction !== "transmit" ? ["rx-total-average"] : []),
      ]
    : speed
      ? ["status", ...(partial ? [] : rates)]
      : [];
  // A selected snapshot needs private verification columns removed before presentation.
  const snapshot = a.as_value || !!a.proplist;
  const legacyPing = kind === "ping-speed" && snapshot && (await isRouterOS6(ctx));
  const fields = a.proplist && [...new Set([...a.proplist, ...required])];
  cmd
    .raw(a.once ? "once" : undefined)
    .opt("freeze-frame-interval", a.freeze_frame_interval)
    .raw(a.without_paging ? "without-paging" : undefined)
    .opt("proplist", legacyPing ? undefined : fields?.join(","));
  const label = bandwidth ? "bandwidth test" : speed ? "speed test" : "ping-speed";
  const failure = `Error: Failed to run ${label}. Check the target, device mode and requested fields.`;
  try {
    if (snapshot) cmd.raw("as-value");
    // RouterOS 6 has neither :serialize nor proplist. Read both counters in one run.
    const raw = await executeMikrotikCommand(
      legacyPing
        ? new Cmd(`:put [:tostr [${cmd.build()}]]`).build()
        : snapshot
          ? cmd.jsonResult(true)
          : cmd.build(),
      ctx,
      { maxMs: (a.once ? 0 : windowMs) + (speed ? 15000 : 12000) },
    );
    if (!raw.trim()) return `Error: No ${label} results from the server.`;
    if (looksLikeError(raw)) return failure;
    const output = flattenLiveOutput(raw);
    if (!snapshot && a.password && output.includes(a.password)) return failure;
    let row: Record<string, unknown>;
    if (legacyPing) {
      const pair = /^average=(\d+);current=(\d+)$/.exec(output);
      if (!pair) return failure;
      row = { average: Number(pair[1]), current: Number(pair[2]) };
    } else
      row = snapshot
        ? z.record(z.string(), z.unknown()).parse(JSON.parse(raw))
        : parseKeyValues(output.split(/(?=^[ \t]*status:)/m).at(-1)!);
    if (bandwidth) {
      if (a.once) {
        if (!["connecting", "running", "done testing"].includes(String(row.status))) return failure;
      } else if (snapshot) {
        if (
          row.status !== "done testing" ||
          required.slice(1).some((key) => !z.number().nonnegative().safeParse(row[key]).success)
        )
          return failure;
      } else {
        const result = parseBandwidthResult(raw, a.direction!);
        if (result.status !== "ok") return `Error: Failed to run bandwidth test. ${result.message}`;
      }
    } else if (speed) {
      if (row.status === "done") {
        if (
          !partial &&
          rates.some(
            (key) =>
              typeof row[key] !== "string" || bandwidthRate(row[key].split(/\s+/)[0]) === null,
          )
        )
          return failure;
      } else if (!partial || !phases.includes(String(row.status))) return failure;
    } else if (
      !["current", "average"].some((key) =>
        snapshot
          ? z.number().nonnegative().safeParse(row[key]).success
          : bandwidthRate(String(row[key])) !== null,
      )
    )
      return failure;
    if (snapshot) {
      const columns = (a.proplist ?? throughputFields[kind]).filter((key) =>
        Object.hasOwn(row, key),
      );
      if (!columns.length) return failure;
      const data = Object.fromEntries(columns.map((key) => [key, row[key]]));
      const selected = JSON.stringify(data, (_, value: unknown) => {
        if (typeof value !== "string") return value;
        if (a.password && value.includes(a.password)) throw new Error("Unexpected credential echo");
        return redactSecrets(value);
      });
      if (a.as_value) return selected;
      const safe: Record<string, unknown> = JSON.parse(selected);
      return Object.entries(safe)
        .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
        .join("\n");
    }
    const title = bandwidth ? "BANDWIDTH TEST" : speed ? "SPEED TEST" : `PING SPEED (${a.address})`;
    return `${title}${partial ? " SAMPLE" : ""}:\n\n${output}`;
  } catch {
    return failure;
  }
}
