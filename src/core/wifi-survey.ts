import { randomUUID } from "node:crypto";
import type { ToolContext } from "./context";
import { executeMikrotikCommand } from "./connector";
import { Cmd, looksLikeError } from "./routeros";
import { wifiSurveyColumns } from "./routeros-menus";
import { z } from "zod";
import { redactSecrets } from "../utils/redact-secrets";

const DONE = "MCP-SURVEY-DONE";
const FAILED = "MCP-SURVEY-FAILED";
const PENDING = "MCP-SURVEY-PENDING";

function readFile(file: string): string {
  const find = new Cmd("/file find").set("name", file).build();
  return (
    `:local surveyFiles [${find}]; :if ([:len $surveyFiles] = 0) do={ :put "${PENDING}" } else={ ` +
    `:if ([/file get ($surveyFiles->0) size] > 60000) do={ :error "failure: survey exceeds safe contents read size" }; ` +
    `:put [/file get ($surveyFiles->0) contents] }`
  );
}

/** Require a measured channel and keep only requested column values, including zero load. */
function surveyRows(data: string, columns: readonly string[]) {
  try {
    const raw: unknown = JSON.parse(data);
    const entries = z
      .array(z.record(z.string(), z.unknown()))
      .min(1)
      .parse(Array.isArray(raw) ? raw : [raw]);
    return entries.map((row) => {
      const selected: Record<string, string | number> = {};
      for (const key of columns) {
        const value = row[key];
        if (typeof value === "number" || typeof value === "string") selected[key] = value;
      }
      if (!/^\d{3,5}$/.test(String(selected.channel))) throw new Error("Missing channel");
      return selected;
    });
  } catch {
    return undefined;
  }
}

/** Launch once on the router; reconnect only to read, never to repeat a disruptive scan. */
export async function runWifiSurvey(
  path: string,
  iface: string,
  duration: number,
  ctx: ToolContext,
  options: {
    frequency?: string;
    rounds?: number;
    save_file?: string;
    freeze_frame_interval_ms?: number;
    proplist?: string[];
    as_value?: boolean;
    without_paging?: boolean;
  } = {},
): Promise<string> {
  const base = `mcp-wifi-survey-${randomUUID()}`;
  const report = options.save_file ? `${options.save_file}-${base}.txt` : `${base}.txt`;
  const status = `${base}-status.txt`;
  const scan = new Cmd(`${path} frequency-scan`)
    .set("number", iface)
    .set("duration", `${duration}s`)
    .opt("frequency", options.frequency)
    .opt("rounds", options.rounds)
    .opt(
      "freeze-frame-interval",
      options.freeze_frame_interval_ms && `${options.freeze_frame_interval_ms}ms`,
    )
    .opt(
      "proplist",
      (options.proplist ?? (options.as_value ? wifiSurveyColumns : undefined))?.join(","),
    )
    .raw(options.without_paging ? "without-paging" : undefined);
  // Native save-file writes CSV. For as-value, persist the same scan's JSON before signalling completion.
  const collect = options.as_value
    ? new Cmd(`:local rows [${scan.raw("as-value").build()}]; /file add`)
        .set("name", report)
        .set("type", "file")
        .raw("contents=[:serialize to=json options=json.no-string-conversion value=$rows]")
        .build()
    : scan.set("save-file", report).build();
  // Router-owned execution survives loss of the SSH connection over the scanned radio.
  const script = `:delay 1s; :do { ${collect}; :put "${DONE}" } on-error={ :put "${FAILED}" }`;
  const launch = new Cmd(":execute").set("script", script).set("file", status).build();
  let lastError = "No completed report received";
  try {
    const result = await executeMikrotikCommand(launch, ctx);
    if (looksLikeError(result))
      return `Failed to start Wi-Fi survey: ${redactSecrets(result.trim())}. Scan was not retried.`;
  } catch (error) {
    // The router may have accepted the job before the acknowledgement was lost.
    lastError = redactSecrets(String(error));
  }

  const deadline = Date.now() + (duration + 60) * 1000;
  let response: string | undefined;
  let keep = false;
  let rows: ReturnType<typeof surveyRows>;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    try {
      const state = await executeMikrotikCommand(readFile(status), ctx);
      if (state.includes(FAILED)) {
        response =
          "Failed to survey Wi-Fi channels: router background job failed. Check scan support and file/test permissions. Scan was not retried.";
        break;
      }
      if (!state.split(/\r?\n/).some((line) => line.trim() === DONE)) {
        if (looksLikeError(state)) lastError = redactSecrets(state.trim());
        continue;
      }
      const data = await executeMikrotikCommand(readFile(report), ctx);
      if (data.trim() === PENDING || looksLikeError(data)) {
        lastError = redactSecrets(data.trim());
        continue;
      }
      if (options.as_value) rows = surveyRows(data, options.proplist ?? wifiSurveyColumns);
      const measured = options.as_value
        ? !!rows
        : /^[ \t]*(?:"\d{3,5}"|\d{3,5})(?:[,\t ]|$)/m.test(data);
      keep = measured && !!options.save_file;
      response = measured
        ? `WI-FI CHANNEL SURVEY (${path}):\n\n${data.trim()}`
        : "Failed to survey Wi-Fi channels: completed report contains no channel measurements. A longer scan may be needed; scan was not retried.";
      break;
    } catch (error) {
      lastError = redactSecrets(String(error));
    }
  }
  // Do not delete a job's files while it may still be running or after a failed read.
  if (!response)
    return (
      `Failed to retrieve Wi-Fi survey before the recovery deadline: ${lastError}. ` +
      `Scan was not retried. Preserve/retrieve router files ${report} and ${status}; the job may have completed while disconnected.`
    );
  if (keep && !rows) response += `\nSaved report: ${report}`;
  const warnings: string[] = [];
  for (const file of keep ? [status] : [report, status]) {
    try {
      const selector = new Cmd("/file find").set("name", file).build();
      const result = await executeMikrotikCommand(
        new Cmd("/file remove").raw(`[${selector}]`).build(),
        ctx,
      );
      if (looksLikeError(result)) throw new Error(result);
    } catch {
      warnings.push(
        `Warning: Could not remove temporary router file ${file}. It may need manual cleanup.`,
      );
    }
  }
  if (rows)
    return JSON.stringify({
      rows,
      saved_report: keep ? report : undefined,
      warnings: warnings.length ? warnings : undefined,
    });
  return [response, ...warnings].join("\n");
}
