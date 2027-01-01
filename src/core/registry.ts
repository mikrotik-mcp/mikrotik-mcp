/**
 * Tool declaration + registration layer.
 */
import { publishLiveEvent } from "./live-events";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { toJsonSchemaCompat } from "@modelcontextprotocol/sdk/server/zod-json-schema-compat.js";
import type { ZodRawShape } from "zod";
import { z } from "zod";
import type { SendLog, ToolAccess, ToolContext } from "./context";
import { createContext } from "./context";
import { containsRawParserError, indicatesFailure } from "./routeros";
import { buildRecordsView } from "./routeros-parse";
import { buildReportView, REPORT_VIEW_META, reportViewForTool } from "./report-views";
import type { UiLink } from "./ui-meta";
import { compactJsonOutput } from "../utils/toon";
import { toolUiMeta, uiViewUri } from "./ui-meta";
import type { DeviceDirectoryEntry } from "./runtime";
import {
  getConfig,
  resolveDeviceName,
  resolvedTarget,
  tryResolveDeviceName,
  unknownDeviceMessage,
} from "./runtime";
import { evaluateAccess, getAccessPolicy, recordDenial } from "./access";
import { evaluateRbac } from "../transport/auth";
import { deviceBinding } from "./managed-credentials";
import { consumeElicited, checkApproval, needsApproval } from "./approvals";
import type { ToolRequires } from "./capability";
import { explainUnmet } from "./capability";
import { getCapabilities, peekCapabilities } from "./capability-cache";
import { describeChange, newEntries, readHistory } from "./write-verify";
import { logger } from "../logger";
import type { ToolCallLog } from "../observability/event";
import { redact, redactAuditText, riskOf } from "../observability/event";
import { recordToolToMemory } from "../memory/auto-record";
import { emitAlertEvent } from "../alerts/engine";
import { memoryWaitResult } from "../embeddings/setup";
import { trackCall } from "../observability/active-calls";
import { taskLink } from "../observability/task-sessions";
import { getEventStore, isRecording, recordToolCall } from "../observability/recorder";
import { recordOtelSpan } from "../observability/otel";

/**
 * Read tools whose names start with one of these verbs render their output in
 * the generic `records` MCP App view automatically (a table for lists, detail
 * cards for a single record). This is what gives every `list_*`/`get_*` base
 * tool an interactive UI without each handler opting in by hand — the registry
 * attaches the view and derives `structuredContent` from the handler's text.
 */
const AUTO_RECORDS_VERB = /^(list|get|show|print)_/;

/**
 * Permissive output schema attached to MCP App tools. The ext-apps
 * examples always pair `_meta.ui` with an `outputSchema` so the host recognises
 * the tool as a structured-output widget and reliably delivers
 * `structuredContent` to the view. Our app-view payloads vary by tool, so this
 * is an open object (`additionalProperties` allowed) that validates any payload
 * without stripping it.
 */
const UI_OUTPUT_SCHEMA = z.object({}).passthrough();

/**
 * The effective UI view for a tool: an explicit `ui` always wins; otherwise a
 * read tool with a matching verb gets the shared `records` view. `visibility`
 * includes `app` so the rendered view can call the tool back to refresh.
 */
export function effectiveUi(def: { name: string; annotations: ToolAnnotations; ui?: UiLink }): {
  ui: UiLink | undefined;
  auto: boolean;
} {
  if (def.ui) return { ui: def.ui, auto: false };
  const report = reportViewForTool(def.name);
  if (report) return { ui: { resourceUri: uiViewUri(report), visibility: ["model"] }, auto: true };
  if (def.annotations.readOnlyHint === true && AUTO_RECORDS_VERB.test(def.name)) {
    return { ui: { resourceUri: uiViewUri("records"), visibility: ["model", "app"] }, auto: true };
  }
  return { ui: undefined, auto: false };
}

/**
 * The pinned core set: always in `tools/list`, first, in this order, whatever
 * the module filter or surface mode. These are the tools a client needs to reach
 * everything else (the gateway) and to get out of trouble (Safe Mode, history).
 */
export const PINNED_TOOLS: readonly string[] = [
  "find_tools",
  "describe_tool",
  "invoke_tool",
  "get_access_scope",
  "safe_mode_status",
  "rollback_safe_mode",
  "enable_safe_mode",
  "commit_safe_mode",
  "get_tool_call",
  "submit_feedback",
  "find_feedback",
  "update_feedback",
  "veyr_next_observation",
];
const PINNED = new Set(PINNED_TOOLS);

/** One tool as bound to one MCP server: what a direct call validates and runs. */
interface BoundTool {
  shape: ZodRawShape | undefined;
  callback: (
    args: Record<string, unknown>,
    extra?: { signal?: AbortSignal },
  ) => Promise<CallToolResult>;
  /** False in `core` surface mode: the tool is not in `tools/list`, but it runs by name. */
  listed: boolean;
  schema?: Record<string, unknown>;
}

/** Per-server tool table. A process may hold several servers (one per HTTP session). */
const boundTools = new WeakMap<McpServer, Map<string, BoundTool>>();

function boundOf(server: McpServer): Map<string, BoundTool> {
  let map = boundTools.get(server);
  if (!map) {
    map = new Map();
    boundTools.set(server, map);
  }
  return map;
}

/** What `tools/list` publishes when a tool takes no input (mirrors the SDK). */
const EMPTY_INPUT_SCHEMA = { type: "object", properties: {} };

/**
 * The gateway's view of a server's tools. Schema and execution come from the
 * same bound entry a direct call uses, so they cannot drift apart.
 */
/** False for a tool that `core` surface mode keeps out of `tools/list`. It still runs by name. */
export function isListedTool(server: McpServer, name: string): boolean {
  return boundOf(server).get(name)?.listed !== false;
}

export function toolAccess(
  server: McpServer,
  surface: "full" | "core",
  signal?: AbortSignal,
): ToolAccess {
  const bound = boundOf(server);
  return {
    run: (name, args) => bound.get(name)?.callback(args, signal ? { signal } : undefined),
    shape: (name) => {
      const tool = bound.get(name);
      return tool ? (tool.shape ?? {}) : undefined;
    },
    schema: (name) => {
      const tool = bound.get(name);
      if (!tool) return undefined;
      // Same converter and options as the SDK's `tools/list` handler.
      tool.schema ??= tool.shape
        ? (toJsonSchemaCompat(z.object(tool.shape) as never, {
            strictUnions: true,
            pipeStrategy: "input",
          }) as Record<string, unknown>)
        : EMPTY_INPUT_SCHEMA;
      return tool.schema;
    },
    direct: (name) => (surface === "core" ? bound.get(name)?.listed === true : PINNED.has(name)),
  };
}

export type InvocationExample = Record<
  string,
  | string
  | string[]
  | boolean
  | number
  | { field: string; operator?: string; value: string | boolean }[]
>;

/**
 * Build an `invoke_tool` example that works across host tool surfaces.
 * Keep placeholders for required fields without a known catalog value.
 */
export function invokeCall(
  name: string,
  schema?: Record<string, unknown>,
  examples?: Readonly<InvocationExample>,
): string {
  const required = Array.isArray(schema?.required) ? (schema.required as string[]) : [];
  const properties = (schema?.properties ?? {}) as Record<string, { type?: string }>;
  // A list is shown as a list, so the call is not pasted with a plain string.
  const keys = new Set([...required, ...Object.keys(examples ?? {})]);
  const args = Object.fromEntries(
    [...keys].map((key) => {
      const value = examples && Object.hasOwn(examples, key) ? examples[key] : `<${key}>`;
      return [key, properties[key]?.type === "array" && !Array.isArray(value) ? [value] : value];
    }),
  );
  return `invoke_tool ${JSON.stringify({ name, arguments: args })}`;
}

/**
 * snake_case words. One-word tool names (`ping`, `traceroute`) are left out on
 * purpose: they are ordinary words in router output and would match constantly.
 */
const TOOL_NAME_TOKEN = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g;
const MAX_HINTED_TOOLS = 4;

/**
 * Tool output and error text often name another tool ("call X next"). When the
 * client may not have X in its tool list, that is a dead end. This returns one
 * line with a ready-to-run `invoke_tool` call for each such tool, or undefined
 * when every tool named is directly callable. Applied to every result in one
 * place, so no handler can produce an unreachable hint.
 */
export function unreachableToolHint(
  text: string,
  tools: ToolAccess,
  self: string,
): string | undefined {
  const named = [...new Set(text.match(TOOL_NAME_TOKEN) ?? [])].filter(
    (name) =>
      name !== self &&
      tools.shape(name) !== undefined &&
      !tools.direct(name) &&
      !text.includes(`"name":"${name}"`), // already given as an invoke_tool call
  );
  if (named.length === 0) return undefined;
  const calls = named
    .slice(0, MAX_HINTED_TOOLS)
    .map((name) => invokeCall(name, tools.schema(name)));
  return `↳ Not in your tool list? Same checks and audit through: ${calls.join(" · ")}`;
}

/** Options threaded into every tool registration. */
export interface RegisterOptions {
  taskOwner?: string;
  requester?: string;
  /**
   * `full` (default) lists every tool. `core` lists only {@link PINNED_TOOLS}
   * plus `coreTools`; every other tool still runs, by its own name or through
   * `invoke_tool`. Use `core` for hosts that load only part of a large list.
   */
  surface?: "full" | "core";
  /** Extra tool names to list in `core` surface mode. */
  coreTools?: string[];
  sendLog?: SendLog;
  /** Configured device KEYS; when more than one, a `device` selector is injected. */
  deviceNames?: string[];
  /**
   * Extra accepted values for the `device` selector — a device's free-text
   * label (`description`, e.g. "Ali Home") so the AI can target it by the
   * friendly name as well as its config key. Resolved back to the key by
   * {@link resolveDeviceName}. Does NOT affect the single-vs-multi decision.
   */
  deviceAliases?: string[];
  /**
   * Human-facing directory of every device (key → label → target), used to make
   * the `device` selector's description unambiguous so the model can tell
   * similarly-named routers apart and never substitute one for another.
   */
  deviceDirectory?: DeviceDirectoryEntry[];
  /**
   * Emit MCP App view metadata (`_meta.ui`) on tools. Default true. Set false for
   * hosts whose tool discovery hides/deprioritises tools that carry App/
   * `openai/outputTemplate` metadata — without it, every `list_*`/`get_*` read
   * tool gains the auto-records view and some clients then surface only the
   * (metadata-free) write tools. Disabling makes reads plain, surfacing tools.
   */
  appViews?: boolean;
  /**
   * Read-only mode: register only tools annotated `readOnlyHint`. Used to
   * withhold every write/destructive tool from a publicly-exposed surface (e.g.
   * a ChatGPT Apps connector) until authentication is in place.
   */
  readOnly?: boolean;
  /**
   * Optional RBAC roles bound to this MCP server session (set by HTTP OAuth/JWT
   * authentication). When present, every non-dispatcher tool call is checked
   * against `evaluateRbac(roles, tool, risk)` before any device I/O.
   */
  rbacRoles?: Array<"viewer" | "vpn-operator" | "firewall-admin" | "operator" | "admin">;
}

/**
 * Build the `device` selector's description. When a device directory is
 * available it lists each router as `key ("label") → host:port [default]` so the
 * model can tell similarly-named devices apart (e.g. "Ali Home" @ 45.87.6.144 vs
 * "home" @ 192.168.7.1) and is explicitly told to match the user's wording
 * exactly and never substitute one device for another.
 */
function deviceSelectorDescription(
  selectorNames: string[],
  directory?: DeviceDirectoryEntry[],
): string {
  if (directory && directory.length > 0) {
    const rows = directory
      .map(
        (d) =>
          `• ${d.key}${d.label && d.label !== d.key ? ` ("${d.label}")` : ""} → ${d.target}${
            d.isDefault ? " [default]" : ""
          }`,
      )
      .join("\n");
    return (
      "Which configured MikroTik device to run this on. Pass the EXACT config key (or its label) " +
      "that matches the user's wording — these are different physical routers in different places, " +
      "so never substitute one for another, and never swap in a different endpoint, country, or " +
      'role than the user named (e.g. "Ali Home" is NOT "home"; a Netherlands VPS is NOT a Germany ' +
      "VPS). If the user's wording does not map to EXACTLY one row below, ask which device instead " +
      "of guessing. Devices known at startup:\n" +
      `${rows}\n` +
      "This list is a startup snapshot — devices can be added at runtime (e.g. from the dashboard), " +
      "so call list_mikrotik_devices for the authoritative current set if a name isn't listed here. " +
      "Omit only when the user did not name a device (uses the default)."
    );
  }
  return (
    `Which configured MikroTik device to run this on. Known at startup: ${selectorNames.join(", ")} ` +
    "(a config key or its label). The set can change at runtime — use list_mikrotik_devices for the " +
    "current authoritative list. Omit to use the default device."
  );
}

// ── Behaviour presets (MCP §Tool Annotations) ──────────────────────────────
/** Read-only, side-effect free, repeatable. */
export const READ: ToolAnnotations = {
  readOnlyHint: true,
  idempotentHint: true,
  openWorldHint: false,
};
/** Creates/changes state; not inherently destructive; not idempotent. */
export const WRITE: ToolAnnotations = {
  destructiveHint: false,
  openWorldHint: false,
};
/** Changes state but converges to the same result if repeated (set/enable/disable). */
export const WRITE_IDEMPOTENT: ToolAnnotations = {
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
/** Removes/replaces state; repeating is safe (the target is already gone). */
export const DESTRUCTIVE: ToolAnnotations = {
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
};
/** High blast radius and not safely repeatable (restore, import, factory setup). */
export const DANGEROUS: ToolAnnotations = {
  destructiveHint: true,
  openWorldHint: false,
};

/**
 * A handler may return plain text (the common case — wrapped as the model-facing
 * result) or a structured payload. `structuredContent` is the data an MCP App
 * view renders; `text` remains the fallback shown to the model and to text-only
 * hosts, so UI is always additive.
 */
export interface ToolResult {
  text: string;
  structuredContent?: Record<string, unknown>;
  /** Explicit outcome for evidence readers whose successful output can quote historical errors. */
  isError?: boolean;
  /**
   * A finished result of ANOTHER tool's direct-call pipeline, returned as is.
   * Only the tool gateway sets it: that call was already guarded, recorded and
   * given its own Tool call ID, so this call must not record or stamp it again.
   */
  passthrough?: CallToolResult;
  /**
   * `false` = do not append the "not in your tool list" hint line. For a
   * result whose text already says how to run every tool it names.
   */
  hint?: false;
}

export type HandlerOutput = string | ToolResult;

export interface ToolDef<Shape extends ZodRawShape> {
  /** Stable tool id exposed to MCP clients. */
  name: string;
  /** Short human-readable display name shown in compact tool lists. */
  title: string;
  /** Full description — this is the prompt the model reads to decide when to call. */
  description: string;
  /** One of the risk presets above. */
  annotations: ToolAnnotations;
  /** Zod raw shape describing the tool's parameters. */
  inputSchema?: Shape;
  /**
   * Optional MCP App view: links this tool to a `ui://…` HTML resource the host
   * renders inline. When set, the tool should return `structuredContent` for the
   * view (it still returns `text` for non-UI hosts).
   */
  ui?: UiLink;
  /**
   * When true, skip the multi-device `device` selector injection for this tool.
   * Use for server-introspection tools that never contact a RouterOS device.
   */
  noDevice?: boolean;
  /**
   * When true, a write by this tool changes the MCP host only (its memory
   * database, for one), never the router. The registry then does not read the
   * router's change log around the call: there is nothing there to confirm,
   * and the read costs an SSH round trip.
   */
  hostOnly?: boolean;
  /**
   * What this tool needs from the device — a RouterOS version floor, a package,
   * a wireless stack, a board, a device-mode permission.
   *
   * Omit it unless the tool genuinely cannot run everywhere; the large majority
   * of the catalog is universal, and a spurious requirement hides a working tool.
   * Declaring it does two things: the description is annotated when the device is
   * known to be unsupported, and the call is guarded so an unsupported invocation
   * returns a clear reason instead of a RouterOS parser error.
   */
  requires?: ToolRequires;
  /**
   * True for `invoke_tool` only. The access policy is then evaluated for the
   * delegated tool (its own risk and device) instead of for the dispatcher,
   * so a read-only scope can still read through the gateway and a write is
   * still judged as the write it is.
   */
  dispatcher?: boolean;
  /** Reject an unsuitable operation after access checks, before approval or device I/O. */
  preflight?: (args: Record<string, unknown>, ctx: ToolContext) => string | undefined;
  /** Handler returning the result shown to the model (text, or text + structured data). */
  handler: (args: any, ctx: ToolContext) => Promise<HandlerOutput> | HandlerOutput;
}

export interface RegisterableTool {
  name: string;
  title: string;
  annotations: ToolAnnotations;
  inputSchema?: ZodRawShape;
  description: string;
  /** Server-only tools do not participate in device access checks. */
  noDevice?: boolean;
  /** Present when the tool renders an MCP App view. */
  ui?: UiLink;
  /** Device requirements, if the tool declared any. */
  requires?: ToolRequires;
  /** True for `invoke_tool`: guards apply to the delegated tool. */
  dispatcher?: boolean;
  /**
   * The raw handler (pre-`device`-injection, pre-validation). Exposed so the
   * tool-gateway dispatcher (`invoke_tool`) can run any tool by name through its
   * own Zod schema + handler — the precise alternative to the raw-CLI escape
   * hatch. Normal registration never touches this; it goes through `register`.
   */
  handler: (args: any, ctx: ToolContext) => Promise<HandlerOutput> | HandlerOutput;
  register: (server: McpServer, opts?: RegisterOptions) => void;
}

/** Warn once per process, not once per tool — 819 identical lines helps nobody. */
let warnedMultiDeviceFilter = false;

/**
 * What listing-time gating should do for one tool.
 *
 * Returns `{hide}` to omit the tool entirely and `{prefix}` to prepend a reason
 * to its description. **Both require an already-resolved probe**: tool
 * descriptions are registered once at startup and cannot await I/O, so a cold
 * cache yields `{}` and the tool lists exactly as it always did. That is the
 * safe direction — a missing probe must never hide a working tool.
 *
 * Because of that, `annotate`/`filter` take effect on the *next* registration
 * after a probe exists (a server reload), while the call-time guard works
 * immediately. The guard is the safety net; this is presentation.
 */
export function gatingDecision(
  requires: ToolRequires | undefined,
  multiDevice: boolean,
): { hide?: boolean; prefix?: string } {
  if (!requires) return {};
  const mode = getConfig().mcp.capabilityGating;
  if (mode === "off") return {};

  // A probe that hasn't resolved yet is "no information", never "unsupported".
  const caps = peekCapabilities();
  if (!caps) return {};

  const unmet = explainUnmet(caps, requires);
  if (!unmet) return {};

  // `filter` is single-device only: with several routers the tool list is
  // global while capabilities are per-device, so hiding a tool unsupported on
  // the default device would remove it for every other device too.
  if (mode === "filter") {
    if (!multiDevice) return { hide: true };
    if (!warnedMultiDeviceFilter) {
      warnedMultiDeviceFilter = true;
      logger.warn(
        "capabilityGating=filter is ignored in multi-device mode (the tool list is global, " +
          "capabilities are per-device) — falling back to annotate.",
      );
    }
  }
  return { prefix: `[unavailable on this device: ${unmet}]` };
}

/**
 * The named HTML entities a model reaches for when it "helpfully" escapes text.
 *
 * Deliberately narrow: only the five that stand for characters RouterOS accepts
 * verbatim. A numeric-entity sweep or a broad `&\w+;` pattern would flag values
 * that are legitimately about markup, and the point is to catch escaping the
 * caller did not intend, not to police the content of comments.
 */
const HTML_ENTITIES = /&(amp|lt|gt|quot|#0?39|apos);/i;

/**
 * Find a write argument carrying HTML-escaped text, returning an actionable
 * message naming the field — or `undefined` when everything is clean.
 *
 * Only string values are inspected, one level deep; nothing in the tool surface
 * nests user text deeper than that.
 */
function htmlEscapedArgument(args: Record<string, unknown>): string | undefined {
  for (const [key, value] of Object.entries(args)) {
    if (typeof value !== "string") continue;
    const hit = value.match(HTML_ENTITIES);
    if (!hit) continue;
    return (
      `'${key}' contains HTML-escaped text (${hit[0]}). RouterOS stores it literally, so the ` +
      `value would be saved with "${hit[0]}" in it and every later exact lookup ` +
      `(e.g. [find comment="…"]) would fail to match. Send the character itself ` +
      `(&, <, >, ", ') — quoting and escaping for the console is handled automatically.`
    );
  }
  return undefined;
}

export const auditReason = z
  .string()
  .describe(
    "Your rationale for performing this high-impact action — explain in one concise " +
      "sentence why this operation is necessary. Logged for audit and accountability.",
  );

export function withAuditReason(
  shape: ZodRawShape | undefined,
  annotations: ToolAnnotations,
): ZodRawShape | undefined {
  if (riskOf(annotations) !== "DANGEROUS") return shape;
  return { ...shape, reason: auditReason };
}

export function defineTool<Shape extends ZodRawShape>(def: ToolDef<Shape>): RegisterableTool {
  return {
    name: def.name,
    title: def.title,
    description: def.description,
    annotations: def.annotations,
    inputSchema: def.inputSchema,
    noDevice: def.noDevice,
    ui: def.ui,
    requires: def.requires,
    dispatcher: def.dispatcher,
    handler: def.handler,
    register(server: McpServer, opts: RegisterOptions = {}) {
      const { sendLog, deviceNames, deviceAliases, deviceDirectory, appViews } = opts;
      const surface = opts.surface ?? "full";
      const listed =
        surface === "full" || PINNED.has(def.name) || (opts.coreTools ?? []).includes(def.name);
      // The single-vs-multi decision is keyed on the device COUNT, never the
      // enum size — a lone device that happens to have a label must not gain a
      // selector. Tools that opt out via `noDevice` never get the selector.
      const multiDevice = !def.noDevice && !!deviceNames && deviceNames.length > 1;
      // Resolve the view once: explicit `ui` or the auto `records` view for reads.
      // When App views are disabled, no tool carries `_meta.ui` — read tools
      // become plain tools so hosts that hide App-metadata tools still surface them.
      const { ui, auto } = appViews === false ? { ui: undefined, auto: false } : effectiveUi(def);

      // When more than one device is configured, every tool gains an optional
      // `device` selector so the AI can target a specific router per call. It
      // accepts both config keys AND friendly labels (descriptions); both resolve
      // to a key in resolveDeviceName/getDevice. Single-device setups are untouched.
      //
      // It is a `string`, NOT an enum, ON PURPOSE: the device set is MUTABLE at
      // runtime (a device added from the dashboard calls setConfig live), but tool
      // schemas are registered once at startup. A frozen enum would reject a newly
      // added device with a schema error before the handler runs — and MCP clients
      // cache schemas, so even a reload wouldn't refresh it. A string defers
      // validation to call time, where getDevice() checks the LIVE config and
      // throws a clear "Unknown device" for a genuinely unknown name. The known
      // devices are still listed in the description as a hint.
      const selectorNames =
        multiDevice && deviceNames ? [...new Set([...deviceNames, ...(deviceAliases ?? [])])] : [];
      let inputSchema: ZodRawShape | undefined =
        multiDevice && !def.name.startsWith("veyr_")
          ? {
              ...def.inputSchema,
              device: z
                .string()
                .optional()
                .describe(deviceSelectorDescription(selectorNames, deviceDirectory)),
            }
          : def.inputSchema;

      const risk = riskOf(def.annotations);

      // Listing-time gating. Descriptions are fixed when the server starts and
      // cannot await a probe, so this consults only an ALREADY-RESOLVED probe
      // (`peekCapabilities`). A cold cache means no information — every tool
      // lists normally, which is the safe direction. See `gatingDecision`.
      const gate = gatingDecision(def.requires, multiDevice);
      if (gate.hide) return; // `filter` mode, single device, known unsupported

      // The gateway advertises worst-case risk. Only the target can require an audit reason.
      if (!def.dispatcher) inputSchema = withAuditReason(inputSchema, def.annotations);
      const execute = async (
        args: Record<string, unknown>,
        ctx: ToolContext,
        timing: { handlerStart?: number; handlerEnd?: number },
      ): Promise<CallToolResult> => {
        // Peel injected selectors off before handing args to the handler.
        const { device, reason, ...rest } = args as { device?: unknown; reason?: unknown };
        const selector = typeof device === "string" ? device : undefined;

        // Fail-closed device targeting. The `device` argument is a free-form
        // string by design (the device set is mutable at runtime, tool schemas
        // are not), so an unknown name is caught HERE — before the access-policy
        // check, the capability probe, the device stamp, or any connection.
        // Everything below this line may assume `selector` names a real,
        // enabled device. Validated eagerly rather than left to the connector so
        // a name that is never used to open a connection (a tool that only reads
        // cached state) still reports the typo instead of quietly using the
        // default router.
        if (!def.noDevice && selector !== undefined && !tryResolveDeviceName(selector)) {
          const text = `Error: ${unknownDeviceMessage(selector)}`;
          logger.error(text);
          sendLog?.("error", text);
          return { content: [{ type: "text", text }], isError: true };
        }

        // A confirmed write must keep the same device key through approvals and later I/O.
        const bindTarget = risk !== "READ" && !def.noDevice && !def.dispatcher && !def.hostOnly;
        const deviceName = bindTarget ? resolveDeviceName(selector) : selector;
        if (bindTarget) ctx.device = deviceName;

        // Reject HTML-escaped text before it is written to the device. RouterOS
        // stores `&amp;` / `&lt;` / `&quot;` literally, so an escaped comment is
        // silently corrupted AT REST: every later `[find comment="…"]` lookup
        // against the real text misses it, which is why callers end up forced
        // onto fuzzy `~` matching. Caught centrally rather than in each of the
        // ~100 tools that take a `comment`, and only on write — a read filter
        // may legitimately search for the literal string.
        if (risk !== "READ") {
          const escaped = htmlEscapedArgument(rest);
          if (escaped) {
            const text = `Error: ${escaped}`;
            logger.error(text);
            sendLog?.("error", text);
            return { content: [{ type: "text", text }], isError: true };
          }
        }

        // ── RBAC guard (when the session carries authenticated HTTP roles).
        if (opts.rbacRoles && opts.rbacRoles.length > 0 && !def.dispatcher) {
          const rbac = evaluateRbac(opts.rbacRoles, def.name, risk);
          if (!rbac.allowed) {
            const text = `Access denied (RBAC): ${rbac.reason}`;
            logger.warn(text);
            return { content: [{ type: "text", text }], isError: true };
          }
        }

        // ── Access scope. First guard in the chain, before any device I/O and
        // before the capability probe: an out-of-scope call must not be able to
        // open a connection to a router it was never allowed to touch. The
        // device is RESOLVED first so an alias cannot slip past a device
        // allow-list that names config keys.
        const policy = getAccessPolicy();
        if (policy.enabled && !def.dispatcher) {
          const resolvedDevice = def.noDevice ? undefined : resolveDeviceName(deviceName);
          const decision = evaluateAccess(policy, {
            tool: def.name,
            risk,
            device: resolvedDevice,
            now: Date.now(),
          });
          if (!decision.allowed) {
            const text = `Access denied: ${decision.reason}`;
            recordDenial({
              ts: Date.now(),
              tool: def.name,
              risk,
              device: resolvedDevice,
              rule: decision.rule ?? "tool",
              reason: decision.reason ?? text,
            });
            logger.warn(`Access denied for ${def.name}: ${decision.reason}`);
            return { content: [{ type: "text", text }], isError: true };
          }
        }

        // A setup retry must never spend an approval or touch a device.
        const wait = def.name === "task_session" ? undefined : memoryWaitResult();
        if (wait) return wait;

        const refusal = def.preflight?.(rest, ctx);
        if (refusal) return { content: [{ type: "text", text: refusal }], isError: true };

        // ── Human approval. After the access check, before any device I/O: a
        // change that waits for a person must not reach a router. The gateway is
        // skipped; the tool it runs comes through here on its own.
        const approvals = getConfig().approvals;
        if (!def.dispatcher && needsApproval(approvals, risk)) {
          const targetDevice = def.noDevice ? undefined : resolveDeviceName(deviceName);
          const decision = checkApproval(approvals!, {
            requester: opts.requester,
            target: targetDevice ? deviceBinding(getConfig().devices[targetDevice]!) : undefined,
            tool: def.name,
            title: def.title,
            risk,
            device: targetDevice,
            args: rest,
            shownArgs: redact(rest),
            reason: typeof reason === "string" ? redactAuditText(reason).slice(0, 500) : undefined,
          });
          if (!decision.allowed) {
            // If the MCP client supports interactive Elicitation, ask the user
            // right away in a structured confirmation dialog before failing.
            const elicited =
              approvals?.fourEyes || approvals?.persist || !decision.pendingId
                ? undefined
                : await ctx.elicit?.({
                    message: `Confirm ${risk} action "${def.title}" (${def.name})${targetDevice ? ` on device "${targetDevice}"` : ""}?`,
                    requestedSchema: {
                      type: "object",
                      properties: {
                        approved: {
                          type: "boolean",
                          title: "Approve action",
                          description: "Check to authorize this RouterOS change immediately.",
                          default: false,
                        },
                      },
                      required: ["approved"],
                    },
                  });
            if (
              elicited?.action === "accept" &&
              elicited.content?.approved === true &&
              decision.pendingId &&
              consumeElicited(decision.pendingId)
            ) {
              ctx.info(`Approved interactively via MCP Elicitation for ${def.name}`);
            } else {
              logger.info(`Approval needed for ${def.name}`);
              return { content: [{ type: "text", text: decision.text }], isError: true };
            }
          } else {
            ctx.info(`Approved by a person (request ${decision.id})`);
          }
        }

        // For state-changing tools on a multi-device server, stamp the result
        // with the exact router this call hit — per-call proof of targeting so
        // the model can trust writes (the live device map is fixed for the
        // process; it can't silently swap mid-session). Reads stay unstamped.
        const deviceStamp =
          multiDevice && risk !== "READ"
            ? (() => {
                const t = resolvedTarget(deviceName);
                const label = t.label && t.label !== t.key ? ` "${t.label}"` : "";
                const how = selector === undefined ? " — DEFAULT (no device specified)" : "";
                return `↳ executed on device: ${t.key}${label}${how} → ${t.target}`;
              })()
            : null;
        // Outcome shared with memory and alerting; audit recording also covers the guards above.
        const startedAt = Date.now();
        let isErr = false;
        let errMsg: string | undefined;
        // Set when the gateway hands back another tool's finished result.
        let delegated = false;
        try {
          // Capability guard. Runs regardless of `capabilityGating` — listing
          // behaviour is UX, this is the safety net that turns "bad command
          // name" into a sentence naming what the device is missing. A cold
          // cache probes once here and is shared by every concurrent caller.
          if (def.requires) {
            const unmet = explainUnmet(await getCapabilities(deviceName), def.requires);
            if (unmet) {
              const text = `${def.name} is not available on this device: ${unmet}.`;
              ctx.error(text);
              isErr = true;
              errMsg = text;
              return { content: [{ type: "text", text }], isError: true };
            }
          }
          // Read-back: the router's own change log, before and after a tool
          // that can change it. Skipped for gateways, which run another tool.
          const verify =
            risk !== "READ" &&
            !def.noDevice &&
            !def.hostOnly &&
            !def.dispatcher &&
            getConfig().verifyWrites;
          const historyBefore = verify ? await readHistory(ctx) : null;
          timing.handlerStart = Date.now();
          const raw = await def.handler(rest, ctx);
          timing.handlerEnd = Date.now();
          if (typeof raw !== "string" && raw.passthrough) {
            delegated = true;
            ctx.delegated = true;
            return raw.passthrough;
          }
          // Normalize: a plain string is just text; an object may also carry
          // `structuredContent` for an MCP App view.
          const out = typeof raw === "string" ? { text: raw } : raw;
          if (out.hint === false) ctx.noHint = true;
          // Backstop: if a handler returned a raw RouterOS parser error or a
          // flattened "Failed to …:" device-error string, surface it as a real
          // error instead of a success-looking result — so the host and the
          // observability dashboard's status column reflect the failure.
          if (
            out.isError === true ||
            (out.isError !== false &&
              (containsRawParserError(out.text) || indicatesFailure(out.text)))
          ) {
            ctx.error(`Tool reported a failure: ${out.text.trim()}`);
            isErr = true;
            errMsg = out.text.trim();
            return { content: [{ type: "text", text: out.text }], isError: true };
          }
          // For an auto-attached records view, derive structured rows from the
          // handler's text so the table/detail view has data — unless the
          // handler already supplied its own `structuredContent`.
          //
          // The host may preload the advertised view before this result arrives.
          // Omitting structuredContent does not unmount it. Empty/non-tabular
          // results still need a payload: the records view displays its raw text
          // or an explicit empty state. Preserve custom structured contracts.
          if (auto && !out.structuredContent) {
            const report = reportViewForTool(def.name);
            const view = report
              ? buildReportView(report, def.name, def.title, deviceName, out.text)
              : buildRecordsView(def.name, def.title, out.text, new Date().toISOString());
            out.structuredContent = view as unknown as Record<string, unknown>;
          }
          const result: CallToolResult = {
            content: [{ type: "text", text: out.text }],
          };
          // Structured data for the UI view (ignored by text-only hosts).
          if (out.structuredContent) {
            result.structuredContent = out.structuredContent;
          }
          const report = auto && reportViewForTool(def.name);
          if (report && out.structuredContent?.__mikrotikView !== "report") {
            // Preserve pre-existing structured API contracts (fabric/plans).
            // Presentation metadata is available to the App, not added to model text.
            result._meta = {
              [REPORT_VIEW_META]: buildReportView(
                report,
                def.name,
                def.title,
                deviceName,
                out.text,
                out.structuredContent,
              ),
            };
          }
          if (historyBefore) {
            const historyAfter = await readHistory(ctx);
            if (historyAfter)
              result.content.push({
                type: "text",
                text: describeChange(newEntries(historyBefore, historyAfter)),
              });
          }
          if (deviceStamp) result.content.push({ type: "text", text: deviceStamp });
          return result;
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          ctx.error(msg);
          isErr = true;
          errMsg = msg;
          return {
            content: [
              { type: "text", text: `Error: ${msg}` },
              ...(deviceStamp ? [{ type: "text" as const, text: deviceStamp }] : []),
            ],
            isError: true,
          };
        } finally {
          // A delegated call was already recorded by the tool that ran.
          if (!delegated)
            recordToolToMemory({
              tool: def.name,
              device: deviceName,
              deviceScoped: !def.noDevice,
              isError: isErr,
              durationMs: Date.now() - startedAt,
            });
          // Emitted unconditionally, NOT from inside recordToolCall: that one
          // early-returns unless the dashboard is enabled, and alerting must not
          // silently depend on `--dashboard`. A no-op when no engine is
          // installed, and synchronous by contract so it cannot delay the call.
          if (!delegated) {
            const endedAt = Date.now();
            emitAlertEvent({
              kind: "tool_call",
              risk,
              device: deviceName,
              tool: def.name,
              isError: isErr,
              detail: isErr ? errMsg : undefined,
            });
            recordOtelSpan({
              name: `mcp.tool.${def.name}`,
              kind: 2,
              startMs: startedAt,
              endMs: endedAt,
              isError: isErr,
              errorMessage: errMsg,
              attributes: {
                "mcp.tool.name": def.name,
                "mcp.tool.risk": risk,
                ...(deviceName ? { "mikrotik.device": deviceName } : {}),
                ...(ctx.transport ? { "mikrotik.transport": ctx.transport } : {}),
                ...(ctx.callId ? { "mcp.call_id": ctx.callId } : {}),
              },
            });
          }
        }
      };

      // Assign before guards so rejected and failed invocations remain traceable too.
      // Note: when a tool has no `inputSchema`, the MCP SDK calls `callback(extra)`
      // with only 1 argument; when it has `inputSchema`, it calls `callback(args, extra)`.
      type SdkExtra = {
        signal?: AbortSignal;
        _meta?: { progressToken?: string | number };
        sendNotification?: (notification: {
          method: string;
          params?: Record<string, unknown>;
        }) => Promise<void>;
      };
      const callback = async (
        firstArg: Record<string, unknown>,
        secondArg?: SdkExtra,
      ): Promise<CallToolResult> => {
        const looksLikeExtra =
          !inputSchema &&
          !secondArg &&
          firstArg !== null &&
          typeof firstArg === "object" &&
          ("sendNotification" in firstArg || "signal" in firstArg || "requestId" in firstArg);
        const extra: SdkExtra | undefined =
          secondArg ?? (looksLikeExtra ? (firstArg as unknown as SdkExtra) : undefined);
        const args: Record<string, unknown> = looksLikeExtra ? {} : (firstArg ?? {});
        const id = crypto.randomUUID();
        const ts = Date.now();
        const device = typeof args.device === "string" ? args.device : undefined;
        const recordedDevice = def.noDevice
          ? undefined
          : device === undefined
            ? resolveDeviceName()
            : (tryResolveDeviceName(device) ?? device);
        const logs: ToolCallLog[] = [];
        let logSize = 0;
        let logsTruncated = false;
        const progressToken = extra?._meta?.progressToken;
        const ctx = createContext(
          (level, message) => {
            if (isRecording()) {
              const safe = redactAuditText(message);
              if (logs.length < 64 && logSize + safe.length <= 16_384) {
                logs.push({ offsetMs: Date.now() - ts, level, message: safe });
                logSize += safe.length;
              } else logsTruncated = true;
            }
            sendLog?.(level, `[${id}] ${message}`);
          },
          device,
          id,
        );
        ctx.risk = risk;
        ctx.signal = extra?.signal;
        ctx.tools = toolAccess(server, surface, ctx.signal);
        ctx.reportProgress = (progress: number, total?: number, message?: string) => {
          if (progressToken === undefined || !extra?.sendNotification) return;
          const params: Record<string, unknown> = { progressToken, progress };
          if (total !== undefined) params.total = total;
          if (message !== undefined) params.message = redactAuditText(message);
          try {
            void extra
              .sendNotification({ method: "notifications/progress", params })
              .catch(() => {});
          } catch {
            /* progress notifications are best-effort */
          }
        };
        let awaitingInput = false;
        ctx.elicit = async (request) => {
          awaitingInput = true;
          try {
            const caps = server.server.getClientCapabilities?.();
            if (!caps?.elicitation) return null;
            const res = await server.server.elicitInput({
              message: request.message,
              requestedSchema: request.requestedSchema as never,
            });
            return {
              action: res.action,
              content: res.content as Record<string, unknown> | undefined,
            };
          } catch {
            return null;
          } finally {
            awaitingInput = false;
          }
        };
        ctx.reportProgress(0, 100, `Starting ${def.name}`);
        const timing: { handlerStart?: number; handlerEnd?: number } = {};
        let result: CallToolResult;
        const client = server.server?.getClientVersion?.();
        const agent = client?.name?.trim().slice(0, 120);
        const journal = getEventStore()?.tasks;
        const control = def.name === "task_session";
        // Keep chat text out of audit bodies even if the gateway rejects malformed arguments.
        const privatePayload =
          control ||
          def.name === "read_fleet" ||
          def.name.startsWith("veyr_") ||
          (def.dispatcher && typeof args.name === "string" && args.name.trim() === "task_session");
        const link = journal ? taskLink(server, opts.taskOwner, agent ?? "unknown") : undefined;
        ctx.taskOwner = link?.owner;
        if (journal && link && control)
          ctx.taskControl = (input) => {
            const result = journal.control(link, input);
            if (result.current && ctx.tools && input.action !== "start")
              return { ...result, toolMemory: journal.toolMemory(result.current.id, ctx.tools) };
            return result;
          };
        const legacyMonitor = agent === "mcp" && client?.version === "0.1.0";
        const implicit =
          agent &&
          !legacyMonitor &&
          agent.toLowerCase() !== "veyr" &&
          !def.name.startsWith("veyr_") &&
          !def.noDevice &&
          !def.hostOnly &&
          !def.dispatcher;
        let task: ReturnType<NonNullable<typeof journal>["begin"]>;
        if (journal && link && !control) {
          try {
            const discoveryCall = def.name === "find_tools" || def.name === "describe_tool";
            const fallback =
              discoveryCall && agent && !legacyMonitor && agent.toLowerCase() !== "veyr"
                ? "Tool discovery"
                : undefined;
            task = journal.begin(link, fallback, def.name);
            if (task && discoveryCall) ctx.discovery = journal.discovery(server, task.id);
          } catch {
            /* A recorder failure must not block a tool. */
          }
        }
        const commands: { device: string; text: string; at: number }[] = [];
        let commandCount = 0,
          bytes = 0;
        if (journal && link && (task || implicit))
          ctx.recordCommand = (target, message) => {
            if (!task) {
              try {
                task = journal.begin(link, `${def.title} · ${target}`, def.name);
              } catch {
                return;
              }
            }
            commandCount++;
            const safe = redactAuditText(message);
            bytes += Buffer.byteLength(safe);
            if (bytes <= (getConfig().dashboard.maxBodyBytes || 65536))
              commands.push({ device: target, text: safe, at: Date.now() });
          };
        const finish = trackCall(id, {
          tool: def.name,
          device: recordedDevice ?? "Host",
          agent: agent || "MCP",
          at: ts,
          write: risk !== "READ",
          phase: () => (awaitingInput ? "approval" : timing.handlerStart ? "running" : "waiting"),
        });
        try {
          result = await execute(args, ctx, timing);
        } catch (error) {
          // Guards can fail before the handler's own catch block.
          result = {
            content: [
              {
                type: "text",
                text: `Error: ${error instanceof Error ? error.message : String(error)}`,
              },
            ],
            isError: true,
          };
        } finally {
          finish();
          try {
            task?.done();
          } catch {
            /* Recorder may be shutting down. */
          }
        }
        ctx.reportProgress?.(100, 100, `Completed ${def.name}`);
        // The delegated tool's own callback recorded the call and added its ID.
        if (ctx.delegated) return result;
        const output = result.content
          .filter((c) => c.type === "text")
          .map((c) => c.text)
          .join("\n");
        const { device: _device, reason, ...input } = args;
        if (!def.dispatcher) {
          publishLiveEvent(
            {
              kind: "tool",
              tool: def.name,
              risk,
              device: recordedDevice,
              ok: result.isError !== true,
              durationMs: Date.now() - ts,
            },
            server,
          );
        }
        const recorded = recordToolCall(
          {
            tool: def.name,
            title: def.title,
            risk,
            // A display hint only. Never persist arbitrary client names or use them for access control.
            clientSource:
              agent?.toLowerCase() === "veyr"
                ? "veyr"
                : agent === "mcp" && client?.version === "0.1.0"
                  ? undefined
                  : "other",
            device: recordedDevice,
            ts,
            durationMs: Date.now() - ts,
            isError: result.isError === true,
            error: result.isError ? output : undefined,
            taskId: task?.id,
            commands: commands.length ? commands : undefined,
            commandCount: commandCount || undefined,
            args: privatePayload ? {} : input,
            output: privatePayload ? "[redacted]" : output,
            hasStructured: result.structuredContent !== undefined,
            deviceTransport: ctx.transport,
            restFallback: ctx.restFallback,
            reason: typeof reason === "string" ? reason : undefined,
            logs,
            logsTruncated,
            phases: {
              start:
                timing.handlerStart === undefined ? null : Math.max(0, timing.handlerStart - ts),
              end: timing.handlerEnd === undefined ? null : Math.max(0, timing.handlerEnd - ts),
            },
          },
          id,
        );
        if (ctx.tools && !ctx.noHint) {
          const hint = unreachableToolHint(output, ctx.tools, def.name);
          if (hint) result.content.push({ type: "text", text: hint });
        }
        // A client may skip initialization instructions. Guide it once, outside recorded
        // tool output, while keeping the first call and discovery cache on this same task.
        if (task?.created && boundOf(server).get("task_session")?.listed) {
          result.content.push({
            type: "text",
            text: `Automatic session ${task.id}. Call task_session(action="start", id="${task.id}", request=<exact current user request>) to attach the prompt here. If task_session is missing from your list, use invoke_tool with name="task_session" and the same arguments. Send each public update via progress, questions via question, replies via answer, follow-ups via resume, and finish with the full final Markdown as summary. Omit secrets and private reasoning.`,
          });
        }
        result.content.push({
          type: "text",
          text: `Tool call ID: ${id}${recorded ? "" : " (history not saved; recording is disabled or unavailable)"}`,
        });
        result._meta = {
          ...result._meta,
          ...(task ? { "mikrotik/taskSession": task.id } : {}),
          "mikrotik/toolCallId": id,
          "mikrotik/recorded": recorded,
        };
        return result;
      };

      boundOf(server).set(def.name, { shape: inputSchema, callback, listed });
      // Internal fleet and dashboard callers parse JSON. Encode only at the MCP boundary.
      const mcpCallback = async (...args: Parameters<typeof callback>) => {
        const result = await callback(...args);
        const body = result.content[0];
        if (!result.isError && body?.type === "text") body.text = compactJsonOutput(body.text);
        return result;
      };
      // An unlisted tool is registered too. `tools/list` leaves it out (see
      // `isListedTool`), but a call by its own name still runs: a client that
      // kept an older tool list, or that read the name in a `find_tools`
      // answer, must not get "tool not found" for a tool this server has.
      server.registerTool(
        def.name,
        {
          title: def.title,
          description: gate.prefix ? `${gate.prefix} ${def.description}` : def.description,
          inputSchema,
          annotations: { ...def.annotations, title: def.title },
          // When the tool has an MCP App view (explicit, or the auto records view
          // for reads), advertise the `ui://` resource so the host can preload and
          // render it (Claude + ChatGPT compatible).
          ...(ui ? { _meta: toolUiMeta(ui) } : {}),
          // Auto-records reads now also supply structured output for every
          // successful result, including empty rows and plain-text messages.
          ...(ui ? { outputSchema: UI_OUTPUT_SCHEMA } : {}),
        },
        // The SDK derives the callback's arg type from `inputSchema`; our
        // dynamic registry erases that generic, so we assert the known-correct
        // shape here. Runtime behaviour is exactly the validated args object.
        mcpCallback as never,
      );
    },
  };
}

export type ToolModule = RegisterableTool[];

/**
 * Apply one device requirement to every tool in a module.
 *
 * Whole modules share a requirement far more often than individual tools do —
 * every `/container` tool needs the same package, every PoE tool the same
 * hardware. Declaring it once at the module boundary keeps the requirement in a
 * single place instead of repeating it across dozens of definitions where one
 * omission silently loses the guard.
 */
export function withRequires(requires: ToolRequires, tools: ToolModule): ToolModule {
  return tools.map((t) => (t.requires ? t : { ...t, requires }));
}

/** Register every tool from every module, returning the total count. */
export function registerTools(
  server: McpServer,
  modules: ToolModule[],
  opts: RegisterOptions = {},
): number {
  const all = modules.flat();
  const seen = new Set<string>();
  for (const tool of all) {
    if (seen.has(tool.name)) throw new Error(`Duplicate tool name registered: ${tool.name}`);
    seen.add(tool.name);
  }
  // Pinned tools first, in their fixed order, so they lead `tools/list` (and its
  // first page). The sort is stable: every other tool keeps catalog order.
  const rank = (name: string): number => {
    const i = PINNED_TOOLS.indexOf(name);
    return i === -1 ? PINNED_TOOLS.length : i;
  };
  const ordered = [...all].sort((a, b) => rank(a.name) - rank(b.name));
  let count = 0;
  for (const tool of ordered) {
    // In read-only mode, withhold anything that isn't explicitly read-only. The
    // dispatcher stays: with no write tool bound, it can only reach reads.
    if (opts.readOnly && tool.annotations.readOnlyHint !== true && !tool.dispatcher) continue;
    tool.register(server, opts);
    count++;
  }
  return count;
}
