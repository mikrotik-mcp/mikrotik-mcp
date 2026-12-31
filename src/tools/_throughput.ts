import { isIP } from "node:net";
import { z } from "zod";
import { parseBandwidthResult, bandwidthRate } from "../bandwidth/model";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { Cmd, flattenLiveOutput, looksLikeError } from "../core/routeros";
import { throughputFields } from "../core/routeros-menus";
import { parseKeyValues } from "../core/routeros-parse";
import { routerOSDurationNanos } from "../core/routeros-time";
import { legacyProjection, legacyRows, routerOSVersion } from "../core/routeros-v6";
import { inspectArguments } from "./_checked-write";
import {
  confirmedLogOptions,
  progressFileCommand,
  progressLogError,
  readFileProgress,
} from "./_diagnostic-file";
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
    ...confirmedLogOptions,
    progress_file: confirmedLogOptions.progress_file.describe(
      "Private .txt sample on the router. Can end the test at connection setup. Omit for a complete measurement. JSON returns a sample receipt.",
    ),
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
const bandwidthPhases = ["connecting", "running", "done testing"];
const rates = ["tcp-download", "tcp-upload", "udp-download", "udp-upload"];

/** Preserve numeric rates and counters when RouterOS 6 has no JSON serializer. */
function legacySample(raw: string, fields: string[]) {
  const rows = legacyRows(raw, fields);
  if (rows.length !== 1) throw new Error("Expected one measurement.");
  const row: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rows[0]!)) {
    if (!value) continue;
    row[key] = /^\d+$/.test(value)
      ? Number(value)
      : key === "random-data" && /^(true|false)$/.test(value)
        ? value === "true"
        : value;
  }
  return row;
}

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
  const logError = progressLogError(a);
  if (logError) return logError;
  const partial = !!a.once || !!a.sample_duration || !!a.progress_file;
  const refresh = a.freeze_frame_interval
    ? Number(routerOSDurationNanos(a.freeze_frame_interval)) / 1e6
    : undefined;
  if (refresh && (!Number.isInteger(refresh) || refresh > windowMs))
    return "Error: Use a whole-millisecond refresh within the measurement window.";
  const required = bandwidth
    ? [
        "status",
        ...(!partial && a.direction !== "receive" ? ["tx-total-average"] : []),
        ...(!partial && a.direction !== "transmit" ? ["rx-total-average"] : []),
      ]
    : speed
      ? ["status", ...(partial ? [] : rates)]
      : [];
  // A selected snapshot needs private verification columns removed before presentation.
  const snapshot = a.as_value || !!a.proplist;
  const version = snapshot || refresh ? await routerOSVersion(ctx.device) : null;
  const legacy = version?.major === 6;
  const fields = a.proplist && [...new Set([...a.proplist, ...required])];
  const check = (fields || refresh) && version?.major === 7 && version.minor < 25;
  const supported = check
    ? await inspectArguments(`/tool/${kind}`, ctx, true).catch(() => undefined)
    : undefined;
  const projectLocally = legacy || (check && !supported?.has("proplist"));
  if (a.progress_file && fields && projectLocally)
    return "Error: Native proplist unavailable for this log. Omit progress_file for local column selection.";
  if (refresh && (legacy || (check && !supported?.has("freeze-frame-interval"))))
    return "Error: Refresh interval unavailable on this router. No traffic sent.";
  cmd
    .raw(a.once ? "once" : undefined)
    .opt("freeze-frame-interval", a.freeze_frame_interval)
    .raw(a.without_paging ? "without-paging" : undefined)
    .opt("proplist", projectLocally ? undefined : fields?.join(","));
  const label = bandwidth ? "bandwidth test" : speed ? "speed test" : "ping-speed";
  const failure = `Error: Failed to run ${label}. Check the target, device mode and requested fields.`;
  try {
    const timeout = { maxMs: (a.once ? 0 : windowMs) + (speed ? 15000 : 12000) };
    if (a.progress_file) {
      const request = progressFileCommand(cmd, a.progress_file, a.append);
      const receipt = (await executeMikrotikCommand(request.build(), ctx, timeout)).trim();
      if (receipt === "guard")
        return "Error: Check the log directory and append mode. No traffic sent.";
      const line = await readFileProgress(
        a.progress_file,
        receipt,
        ctx,
        kind === "ping-speed" ? kind : "throughput",
      );
      const [key, value, extra] = line.split(": ");
      const valid =
        kind === "ping-speed"
          ? (key === "current" || key === "average") && bandwidthRate(value) !== null
          : key === "status" && (bandwidth ? bandwidthPhases : [...phases, "done"]).includes(value);
      if (!valid || extra !== undefined)
        return "Error: Measurement log unconfirmed. Inspect the router before retrying.";
      return a.as_value
        ? JSON.stringify({ file: a.progress_file, sample_only: true, [key]: value })
        : `Sample only. ${line}. Inspect ${a.progress_file} on the router.`;
    }
    if (snapshot) cmd.raw("as-value");
    const projection = fields ?? throughputFields[kind];
    const raw = await executeMikrotikCommand(
      legacy && snapshot
        ? new Cmd(`:local row [${cmd.build()}]; ${legacyProjection(projection)}`).build()
        : snapshot
          ? cmd.jsonResult(true)
          : cmd.build(),
      ctx,
      timeout,
    );
    if (!raw.trim()) return `Error: No ${label} results from the server.`;
    if (looksLikeError(raw)) return failure;
    const output = flattenLiveOutput(raw);
    if (!snapshot && a.password && output.includes(a.password)) return failure;
    const row =
      legacy && snapshot
        ? legacySample(raw, projection)
        : snapshot
          ? z.record(z.string(), z.unknown()).parse(JSON.parse(raw))
          : parseKeyValues(output.split(/(?=^[ \t]*status:)/m).at(-1)!);
    if (bandwidth) {
      if (a.once) {
        if (!bandwidthPhases.includes(String(row.status))) return failure;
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
