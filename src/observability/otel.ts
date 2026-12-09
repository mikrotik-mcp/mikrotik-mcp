/**
 * Lightweight, zero-dependency OpenTelemetry (OTLP/HTTP JSON) tracer for
 * MikroTik MCP tool calls and RouterOS transport spans.
 *
 * When `OTEL_EXPORTER_OTLP_ENDPOINT` (or `configureOtel({ endpoint })`) is set,
 * completed spans are batched and exported as standard OTLP/HTTP JSON
 * (`v1/traces`) compatible with Jaeger, Grafana Tempo, Honeycomb, and Datadog.
 * When unconfigured, all tracing calls are zero-allocation no-ops.
 */
import { randomBytes } from "node:crypto";
import { logger } from "../logger";
import { VERSION, SERVER_NAME } from "../version";

export interface OtelConfig {
  /** OTLP/HTTP base URL or full `/v1/traces` URL. Empty disables export. */
  endpoint?: string;
  /** Optional `service.name` resource attribute (default: `mikrotik-mcp`). */
  serviceName?: string;
  /** Optional extra HTTP headers (e.g. Authorization / API key). */
  headers?: Record<string, string>;
  /** Max spans queued before flushing (default 32). */
  batchSize?: number;
}

export interface TraceSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: 1 | 2 | 3; // 1=INTERNAL, 2=SERVER, 3=CLIENT
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: Record<string, string | number | boolean>;
  status: { code: 0 | 1 | 2; message?: string }; // 0=UNSET, 1=OK, 2=ERROR
}

let activeConfig: OtelConfig | null = null;
const buffer: TraceSpan[] = [];
const MAX_BUFFER = 512;

function toOtlpAttributes(attrs: Record<string, string | number | boolean>) {
  return Object.entries(attrs).map(([key, value]) => {
    if (typeof value === "boolean") return { key, value: { boolValue: value } };
    if (typeof value === "number") {
      return Number.isInteger(value)
        ? { key, value: { intValue: String(value) } }
        : { key, value: { doubleValue: value } };
    }
    return { key, value: { stringValue: String(value) } };
  });
}

function resolveTracesUrl(endpoint: string): string {
  const clean = endpoint.replace(/\/+$/, "");
  return clean.endsWith("/v1/traces") ? clean : `${clean}/v1/traces`;
}

/** Configure OpenTelemetry export (pass `null` or empty endpoint to disable). */
export function configureOtel(cfg: OtelConfig | null): void {
  if (!cfg?.endpoint?.trim()) {
    activeConfig = null;
    buffer.length = 0;
    return;
  }
  activeConfig = {
    endpoint: cfg.endpoint.trim(),
    serviceName: cfg.serviceName?.trim() || SERVER_NAME,
    headers: cfg.headers,
    batchSize: cfg.batchSize ?? 32,
  };
}

/** Auto-configure from `OTEL_EXPORTER_OTLP_ENDPOINT` if not already set. */
export function isOtelEnabled(): boolean {
  if (activeConfig === null && process.env.OTEL_EXPORTER_OTLP_ENDPOINT) {
    configureOtel({
      endpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
      serviceName: process.env.OTEL_SERVICE_NAME || SERVER_NAME,
    });
  }
  return Boolean(activeConfig?.endpoint);
}

/** Build an OTLP/HTTP JSON payload for a batch of spans. */
export function buildOtlpPayload(spans: TraceSpan[], serviceName = SERVER_NAME) {
  return {
    resourceSpans: [
      {
        resource: {
          attributes: toOtlpAttributes({
            "service.name": serviceName,
            "service.version": VERSION,
          }),
        },
        scopeSpans: [
          {
            scope: { name: SERVER_NAME, version: VERSION },
            spans: spans.map((s) => ({
              traceId: s.traceId,
              spanId: s.spanId,
              ...(s.parentSpanId ? { parentSpanId: s.parentSpanId } : {}),
              name: s.name,
              kind: s.kind,
              startTimeUnixNano: s.startTimeUnixNano,
              endTimeUnixNano: s.endTimeUnixNano,
              attributes: toOtlpAttributes(s.attributes),
              status: s.status,
            })),
          },
        ],
      },
    ],
  };
}

/** Flush buffered spans to the configured OTLP/HTTP endpoint. */
export async function flushOtelSpans(): Promise<number> {
  if (!activeConfig?.endpoint || buffer.length === 0) return 0;
  const batch = buffer.splice(0, buffer.length);
  const url = resolveTracesUrl(activeConfig.endpoint);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...activeConfig.headers,
      },
      body: JSON.stringify(buildOtlpPayload(batch, activeConfig.serviceName)),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      logger.debug(`[otel] OTLP export HTTP ${res.status}`);
    }
    return batch.length;
  } catch (e) {
    logger.debug(`[otel] OTLP export failed: ${e instanceof Error ? e.message : String(e)}`);
    return 0;
  }
}

/**
 * Record a completed span (e.g. a tool invocation or device command).
 * Returns the recorded span when OTel is enabled, or `null` when disabled.
 */
export function recordOtelSpan(input: {
  name: string;
  kind?: 1 | 2 | 3;
  startMs: number;
  endMs: number;
  attributes?: Record<string, string | number | boolean>;
  isError?: boolean;
  errorMessage?: string;
  traceId?: string;
  parentSpanId?: string;
}): TraceSpan | null {
  if (!isOtelEnabled()) return null;
  const span: TraceSpan = {
    traceId: input.traceId ?? randomBytes(16).toString("hex"),
    spanId: randomBytes(8).toString("hex"),
    parentSpanId: input.parentSpanId,
    name: input.name,
    kind: input.kind ?? 2,
    startTimeUnixNano: `${BigInt(Math.max(0, Math.floor(input.startMs))) * 1_000_000n}`,
    endTimeUnixNano: `${BigInt(Math.max(0, Math.floor(input.endMs))) * 1_000_000n}`,
    attributes: input.attributes ?? {},
    status: input.isError ? { code: 2, message: input.errorMessage?.slice(0, 256) } : { code: 1 },
  };
  if (buffer.length >= MAX_BUFFER) buffer.shift();
  buffer.push(span);
  if (buffer.length >= (activeConfig?.batchSize ?? 32)) {
    void flushOtelSpans();
  }
  return span;
}

/** Return buffered span count (useful in tests). */
export function pendingOtelSpanCount(): number {
  return buffer.length;
}
