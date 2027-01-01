/**
 * Observability event model — the shape recorded for every MCP tool call the
 * LLM makes against this server, and the helpers that build one safely.
 *
 * The dashboard's interceptor sits at the registry choke point: every tool
 * invocation (input args → output text) becomes one {@link ToolEvent}. Because
 * tool inputs can carry secrets (passwords, private keys, pre-shared keys), we
 * **redact** sensitive fields before anything is persisted or streamed, and we
 * **truncate** large bodies to a configured byte budget.
 *
 * Pure (no `bun:sqlite`, no I/O) so it loads under the Node
 * test runner and is trivially unit-testable.
 */
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { redactContainerInput, redactContainerText } from "../utils/container-redaction";
import { compactJsonOutput } from "../utils/toon";
import { isEventScriptField, redactSecrets } from "../utils/redact-secrets";

/** A bounded diagnostic message, not a complete device-command transcript. */
export interface ToolCallLog {
  offsetMs: number;
  level: "info" | "error";
  message: string;
}

/** Coarse risk class derived from a tool's MCP annotations. */
export type Risk = "READ" | "WRITE" | "WRITE_IDEMPOTENT" | "DESTRUCTIVE" | "DANGEROUS";

/** One recorded tool call: the unit the dashboard streams, stores and charts. */
export interface ToolEvent {
  /** Invocation UUID shared with the MCP response; older records retain their original IDs. */
  id: string;
  /** Epoch milliseconds when the call started. */
  ts: number;
  /** Tool name (e.g. `list_interfaces`). */
  tool: string;
  /** Tool display title. */
  title: string;
  /** Risk class derived from the tool's annotations. */
  risk: Risk;
  /** Target device name, when resolvable. */
  device?: string;
  /** Display hint only. Older events may have no client attribution. */
  taskId?: string;
  commandCount?: number;
  commands?: { device: string; text: string; at: number }[];
  clientSource?: "veyr" | "other";
  /** Transport the call arrived on (`stdio` / `http`). */
  transport?: string;
  /**
   * Which transport carried the DEVICE command — distinct from `transport`
   * above, which is how the MCP client reached this server. A REST-enabled
   * device that fell back reports `ssh` here, with the reason in
   * `restFallback`.
   */
  deviceTransport?: "ssh" | "rest" | "mac-telnet";
  /** Why REST fell back to SSH, when a REST-enabled device did not use it. */
  restFallback?: string;
  /** Wall-clock duration of the handler, in milliseconds. */
  durationMs: number;
  /** True when the result was an error (`isError`) or the handler threw. */
  isError: boolean;
  /** Error message when `isError`, else undefined. */
  error?: string;
  /** JSON of the input arguments after credential masking, possibly truncated. */
  input: string;
  /** Possibly-truncated text output returned to the model. */
  output: string;
  /** Byte length of the full (pre-truncation) output. */
  outputBytes: number;
  /** True when the tool also returned `structuredContent` (drives an MCP App view). */
  hasStructured: boolean;
  /** True when either body was truncated to the byte budget. */
  truncated: boolean;
  /** LLM-provided rationale for dangerous actions (auto-injected audit field). */
  reason?: string;
  /** Absent on records captured before diagnostic logging was introduced. */
  logs?: ToolCallLog[];
  /** Handler boundary offsets in milliseconds, null when the stage was never reached. */
  phases?: { start: number | null; end: number | null };
  logsTruncated?: boolean;
  /** Absent on legacy records whose capture settings are unknown. */
  bodyCaptured?: boolean;
}

/** Map MCP annotations to a coarse risk class (mirrors the registry presets). */
export function riskOf(a: ToolAnnotations | undefined): Risk {
  if (!a) return "WRITE";
  if (a.readOnlyHint) return "READ";
  if (a.destructiveHint) return a.idempotentHint ? "DESTRUCTIVE" : "DANGEROUS";
  return a.idempotentHint ? "WRITE_IDEMPOTENT" : "WRITE";
}

/** Keys whose values are secrets and must never be stored verbatim. */
const CREDENTIAL_KEY =
  /modem[-_]?init|local[-_]?id|dpp[-_]?uri|mtik[-_]?key|management[-_]?protection[-_]?key|socks5[-_]?user|password|passwd|passphrase|secret|paypal[-_]?signature|(?:activation|confirmation)[-_]?code|matching[-_]?id|loid|registration[-_]?id|pon[-_]serial[-_]number|network[-_]?key|\b(?:cak|ckn|pem)\b|eab[-_]?(?:key[-_]?b64|hmac[-_]?key|kid)|tcp[-_]?md5[-_]?key|will[-_]?message|private[-_]?key|auth[-_]?key|encryption[-_]?key|pre[-_]?shared|psk|token|credential|authorization|cookie|api[-_]?key|(?:^|[-_])(?:pass|pwd|pin(?:[-_]number)?)$/i;
/** The marker {@link redact} substitutes for any secret value. */
export const REDACTED = "«redacted»";

/**
 * Deep-clone `value`, replacing any string under a sensitive key with a marker.
 * Arrays and nested objects are walked; non-objects pass through unchanged.
 */
export function redact(value: unknown): unknown {
  return redactValue(value, true);
}

function redactValue(value: unknown, broad: boolean): unknown {
  if (Array.isArray(value)) return value.map((item) => redactValue(item, broad));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const sensitive =
        (k === "write" && typeof v === "string") ||
        k === "cmr_actions" ||
        (k === "serial-number" && typeof v === "string" && v.length > 0) ||
        k === "config_string" ||
        k === "config-string" ||
        k === "init_string" ||
        k === "init-string" ||
        k === "app_definition" ||
        k === "script_source" ||
        isEventScriptField(k) ||
        /^http[-_]path$/i.test(k) ||
        /^action\.http-(?:url|headers|body)$/i.test(k) ||
        CREDENTIAL_KEY.test(k) ||
        (broad && /pass/i.test(k));
      out[k] = sensitive && v != null && v !== "" ? REDACTED : redactValue(v, broad);
    }
    return out;
  }
  return typeof value === "string" ? redactAuditText(value) : value;
}

/** Redact structured and RouterOS credentials before exposing saved diagnostics. */
export function redactAuditText(text: string): string {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object") return JSON.stringify(redact(parsed));
  } catch {
    /* RouterOS output and partial JSON are handled as text below. */
  }
  return redactSecrets(text)
    .replace(
      /(\b(?:sim[-_])?pin(?:[-_]number)?["']?\s*[:=]\s*)("(?:\\[\s\S]|[^"\\])*(?:"|$)|[^\s,;}]+)/gi,
      `$1${REDACTED}`,
    )
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g,
      REDACTED,
    )
    .replace(
      /(?<![\w-])((?:[\w-]*(?:modem[-_]?init|local[-_]?id|dpp[-_]?uri|mtik[-_]?key|management[-_]?protection[-_]?key|socks5[-_]?user|password|passwd|passphrase|secret|paypal[-_]?signature|(?:activation|confirmation)[-_]?code|matching[-_]?id|loid|registration[-_]?id|pon[-_]serial[-_]number|network[-_]?key|\b(?:cak|ckn|pem)\b|eab[-_]?(?:key[-_]?b64|hmac[-_]?key|kid)|tcp[-_]?md5[-_]?key|will[-_]?message|private[-_]?key|auth[-_]?key|encryption[-_]?key|pre[-_]?shared[-_]?key|psk|token|credential|api[-_]?key)[\w-]*)["']?\s*[:=]\s*)("(?:\\[\s\S]|[^"\\])*(?:"|$)|'[^']*(?:'|$)|[^\s,;}]+)/gi,
      `$1${REDACTED}`,
    )
    .replace(/(authorization["']?\s*[:=]\s*["']?(?:bearer|basic)\s+)\S+/gi, `$1${REDACTED}`);
}

function nestedTool(tool: string, args: unknown) {
  if (
    tool === "invoke_tool" &&
    args &&
    typeof args === "object" &&
    "name" in args &&
    typeof args.name === "string"
  )
    return args.name.trim();
  return tool;
}

// Invalid fetch arguments may still be audited. Even an otherwise valid path
// can contain a signed URL, so keep the method and source, never the URL.
function auditInputFor(tool: string, args: unknown): unknown {
  if (tool === "send_router_email" || tool === "send_sms") return REDACTED;
  if (tool === "test_ssh_from_device") return REDACTED;
  if (
    tool === "apply_routeros_row_operation" &&
    args &&
    typeof args === "object" &&
    "request" in args
  ) {
    const r = args.request;
    if (r && typeof r === "object" && "action" in r && r.action === "variable")
      return { ...args, confirm_target: REDACTED, request: { ...r, value: REDACTED } };
  }
  if (
    tool === "reset_routeros_properties" &&
    args &&
    typeof args === "object" &&
    "menu" in args &&
    args.menu === "/system/script" &&
    "properties" in args
  ) {
    const properties = args.properties;
    if (properties && typeof properties === "object" && "source" in properties)
      return { ...args, properties: { ...properties, source: REDACTED } };
  }
  if (tool === "check_snmp_health" && args && typeof args === "object" && "request" in args) {
    const request = args.request;
    if (request && typeof request === "object" && "value" in request)
      return { ...args, request: { ...request, value: REDACTED } };
  }
  if (tool === "memory_record_outcome") return { assessment: REDACTED };
  if (
    (tool === "add_script" || tool === "update_script") &&
    args &&
    typeof args === "object" &&
    "source" in args
  )
    return { ...args, source: REDACTED };
  if ((tool === "add_netwatch" || tool === "update_netwatch") && args && typeof args === "object") {
    const input = { ...args } as Record<string, unknown>;
    for (const key of ["up_script", "down_script", "test_script", "http_path"])
      if (Object.hasOwn(input, key)) input[key] = REDACTED;
    return input;
  }
  if (
    (tool === "manage_bluetooth_peripheral" || tool === "decode_bluetooth_sensor_sample") &&
    args &&
    typeof args === "object"
  ) {
    const input = { ...args } as Record<string, unknown>;
    for (const key of ["data_hex", "data_str", "data_bytes", "mtik_key"])
      if (Object.hasOwn(input, key)) input[key] = REDACTED;
    return input;
  }
  if (
    (tool === "create_router_file" || tool === "manage_router_file") &&
    args &&
    typeof args === "object" &&
    "contents" in args
  )
    return { ...args, contents: REDACTED };
  if (tool === "upload_file" && args && typeof args === "object" && "content_base64" in args)
    return { ...args, content_base64: REDACTED };
  if (tool === "test_doh_endpoint") return { url: REDACTED, name: REDACTED };
  if (
    (tool === "transfer_router_file" ||
      tool === "fetch_from_router" ||
      tool === "send_routeros_https_request") &&
    args &&
    typeof args === "object"
  ) {
    const input = { ...args } as Record<string, unknown>;
    for (const key of [
      "url",
      "address",
      "host",
      "src_path",
      "dst_path",
      "confirm_request",
      "expected_fingerprint",
      "http_data",
      "http_header_field",
      "user",
      "password",
      "certificate",
    ])
      if (Object.hasOwn(input, key)) input[key] = REDACTED;
    return input;
  }
  return redactContainerInput(tool, args);
}

/** Apply the underlying tool's field rules even to a recorded discovery wrapper. */
export function auditArguments(tool: string, args: unknown, broad: boolean): unknown {
  const name = nestedTool(tool, args);
  if (name !== tool && args && typeof args === "object" && "arguments" in args) {
    args = { ...args, arguments: auditInputFor(name, args.arguments) };
  }
  return redactValue(auditInputFor(tool, args), broad);
}

export function auditOutput(tool: string, args: unknown, output: string, isError: boolean) {
  if (!output) return output;
  const name = nestedTool(tool, args);
  if (name === "send_router_email" || name === "send_sms")
    return "Outbound message response omitted from activity history.";
  if (name === "test_ssh_from_device") return "Remote SSH response omitted from activity history.";
  const input =
    name !== tool && args && typeof args === "object" && "arguments" in args
      ? args.arguments
      : args;
  if (
    [
      "memory_recall_operations",
      "memory_find_similar_incidents",
      "memory_session_sketch",
      "memory_export_trajectory",
      "memory_get_evidence",
      "memory_record_outcome",
    ].includes(name) ||
    ([
      "memory_history",
      "memory_review",
      "memory_session_brief",
      "memory_recall",
      "memory_prepare",
    ].includes(name) &&
      input &&
      typeof input === "object" &&
      ("includeEvidence" in input || "includeOperations" in input || "task_id" in input))
  )
    return "Operational evidence omitted. Re-read with current permissions.";
  if ((name === "get_tool_call" || name === "list_tool_calls") && !isError)
    return "History retrieved. Evidence is not duplicated in lookup history; inspect the requested call_id with get_tool_call to apply current access checks.";
  if (name === "manage_bluetooth_peripheral" || name === "decode_bluetooth_sensor_sample")
    return "Peripheral response omitted from activity history.";
  if (name === "list_script_environment")
    return "Script environment omitted from activity history.";
  if (name === "check_snmp_health" && isError)
    return "SNMP request failed. Details omitted from activity history.";
  if (name === "preview_router_file") return "File preview omitted from activity history.";
  if (
    ["add_script", "update_script", "list_scripts", "get_script"].includes(name) ||
    (name === "get_ppp_profile" && !isError)
  )
    return "Script contents omitted from activity history.";
  if (name === "download_file" || name === "upload_file")
    return isError
      ? "File transfer failed. Details omitted from activity history."
      : "File transfer response omitted from activity history.";
  if (
    (name === "transfer_router_file" ||
      name === "fetch_from_router" ||
      name === "send_routeros_https_request" ||
      name === "test_doh_endpoint") &&
    isError
  )
    return "Endpoint check failed. Details omitted from activity history.";
  if (name === "create_client_check")
    return "Client check created. Private invitation omitted from activity history.";
  if (/(?:^|_)container(?:_|$)/.test(name)) {
    if (/^\s*[[{]/.test(output)) {
      try {
        return JSON.stringify(auditArguments(name, JSON.parse(output), false));
      } catch {
        return "[Incomplete container output omitted]";
      }
    }
    output = redactContainerText(output);
  }
  return redactAuditText(output);
}

/** Truncate `text` to `maxBytes` (UTF-16 length proxy), flagging if it was cut. */
export function truncate(text: string, maxBytes: number): { text: string; truncated: boolean } {
  if (maxBytes <= 0 || text.length <= maxBytes) return { text, truncated: false };
  return { text: `${text.slice(0, maxBytes)}…`, truncated: true };
}

/** Options controlling how bodies are captured. */
export interface CaptureOptions {
  /** When false, input/output bodies are dropped (only metadata kept). */
  captureBody: boolean;
  /** Per-body truncation budget. */
  maxBodyBytes: number;
  /** Apply broad field-name masking in addition to the mandatory credential and container filters. */
  redactInput?: boolean;
}

/** Raw inputs the recorder has on hand when a call finishes. */
export interface RawCall {
  tool: string;
  title: string;
  risk: Risk;
  device?: string;
  taskId?: string;
  commandCount?: number;
  commands?: { device: string; text: string; at: number }[];
  clientSource?: "veyr" | "other";
  transport?: string;
  deviceTransport?: "ssh" | "rest" | "mac-telnet";
  restFallback?: string;
  ts: number;
  durationMs: number;
  isError: boolean;
  error?: string;
  args: unknown;
  output: string;
  hasStructured: boolean;
  reason?: string;
  logs?: ToolCallLog[];
  /** Handler boundary offsets in milliseconds, null when the stage was never reached. */
  phases?: { start: number | null; end: number | null };
  logsTruncated?: boolean;
}

/** Build a sanitised {@link ToolEvent} (sans id) from a finished call. */
export function buildEvent(raw: RawCall, id: string, opts: CaptureOptions): ToolEvent {
  const outputBytes = new TextEncoder().encode(raw.output).length;
  let input = "";
  let output = "";
  let truncated = false;
  const logs: ToolCallLog[] = [];
  let logsTruncated = raw.logsTruncated ?? false;
  if (opts.captureBody) {
    let remaining = Math.min(opts.maxBodyBytes > 0 ? opts.maxBodyBytes : 16_384, 16_384);
    for (const entry of raw.logs ?? []) {
      const message = redactAuditText(entry.message);
      const size = new TextEncoder().encode(message).length;
      if (logs.length >= 64 || size > remaining) {
        logsTruncated = true;
        continue;
      }
      logs.push({ ...entry, message });
      remaining -= size;
    }
    const args = auditArguments(raw.tool, raw.args, opts.redactInput !== false);
    const rin = truncate(JSON.stringify(args ?? {}), opts.maxBodyBytes);
    const safe = auditOutput(raw.tool, raw.args, raw.output, raw.isError);
    const rout = truncate(raw.isError ? safe : compactJsonOutput(safe), opts.maxBodyBytes);
    input = rin.text;
    output = rout.text;
    truncated = rin.truncated || rout.truncated;
  }
  return {
    id,
    ts: raw.ts,
    tool: raw.tool,
    title: raw.title,
    risk: raw.risk,
    device: raw.device,
    taskId: raw.taskId,
    commandCount: raw.commandCount,
    commands: opts.captureBody ? raw.commands : undefined,
    clientSource: raw.clientSource,
    transport: raw.transport,
    deviceTransport: raw.deviceTransport,
    restFallback: raw.restFallback ? redactAuditText(raw.restFallback) : undefined,
    durationMs: raw.durationMs,
    isError: raw.isError,
    error: raw.error ? truncate(redactAuditText(raw.error), opts.maxBodyBytes).text : undefined,
    input,
    output,
    outputBytes,
    hasStructured: raw.hasStructured,
    truncated,
    reason: raw.reason ? truncate(redactAuditText(raw.reason), opts.maxBodyBytes).text : undefined,
    phases: raw.phases,
    bodyCaptured: opts.captureBody,
    logs: opts.captureBody ? logs : undefined,
    logsTruncated: opts.captureBody ? logsTruncated : undefined,
  };
}
