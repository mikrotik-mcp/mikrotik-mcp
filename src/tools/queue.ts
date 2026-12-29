/**
 * Queues — `/queue type`, `/queue tree`, `/queue simple`.
 *
 * Covers queue types (qdiscs), hierarchical queue trees, and simple per-target
 * rate-limit queues, each with the full create/list/get/update/remove lifecycle
 * (trees and simple queues additionally expose enable/disable).
 */
import { resolveSingleRowId } from "./_row-operation";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import { parseItemId } from "./_resolve-rule-id";
import { unsetProperties } from "../core/schema";
import { exactByteCount } from "../core/routeros-parse";
import { routerOSDurationNanos } from "../core/routeros-time";
import { prepareRename, replacementName } from "./_checked-write";
import { z } from "zod";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  hasConsoleError,
  looksLikeError,
  isEmpty,
  Cmd,
  quoted,
  quoteValue,
  whereClause,
} from "../core/routeros";

/**
 * Shared "create, then verify" flow: when RouterOS echoes a new `.id` (`*N` or a
 * bare number) re-print by id, otherwise fall back to a lookup by name
 */
async function verifyCreate(
  result: string,
  path: string,
  name: string,
  label: string,
  ctx: ToolContext,
): Promise<string> {
  if (result.trim()) {
    const id = parseItemId(result);
    if (id) {
      const details = await executeMikrotikCommand(`${path} print detail where .id=${id}`, ctx);
      if (details.trim()) return `${label} created successfully:\n\n${details}`;
      return `${label} created with ID: ${id}`;
    }
    if (looksLikeError(result)) return `Failed to create ${label.toLowerCase()}: ${result}`;
  }
  const details = await executeMikrotikCommand(
    `${path} print detail where name=${quoted(name)}`,
    ctx,
  );
  if (details.trim()) return `${label} created successfully:\n\n${details}`;
  return `${label} creation completed but unable to verify.`;
}

const uint32 = 4294967295;
function scaledValue(raw: string) {
  if (raw.length > 64) return;
  if (/^0x[\da-f]+$/i.test(raw)) return BigInt(raw);
  if (!/^\d+(?:\.\d+)?[kKMGTP]?$/.test(raw)) return;
  const value = exactByteCount(raw);
  return value === undefined ? undefined : BigInt(value);
}
function queueCount(min: number, max = uint32) {
  const text = z
    .string()
    .trim()
    .refine((raw) => {
      const value = scaledValue(raw);
      return value !== undefined && value >= min && value <= max;
    }, `Expected a whole count from ${min} to ${max}.`);
  return z.union([z.int().min(min).max(max), text]).optional();
}
// RouterOS truncates 1.5MiB to 1MiB before scaling. Send an exact byte count.
function memoryBytes(text: string) {
  if (text.length > 64) return;
  if (/^0x[\da-f]+$/i.test(text)) return BigInt(text).toString();
  const m = /^(\d+(?:\.\d+)?)(?:([kKMG])(?:iB?)?)?$/.exec(text);
  if (!m) return;
  return exactByteCount(m[1]! + (m[2] ? `${m[2]}i` : ""));
}
const memoryLimit = z
  .string()
  .trim()
  .refine((v) => {
    const bytes = memoryBytes(v);
    return bytes !== undefined && BigInt(bytes) <= uint32;
  }, "Expected 0..4294967295 whole bytes.")
  .overwrite((v) => memoryBytes(v) ?? v)
  .describe("Whole bytes or binary units such as 1536KiB or 1.5MiB. Maximum 4294967295 bytes.")
  .optional();

const pcqSize = z
  .union([
    z.uint32().positive(),
    z
      .string()
      .trim()
      .max(64)
      .regex(/^(?:0x[\da-fA-F]+|\d+(?:[kK](?:iB)?)?)$/)
      .refine((v) => {
        const count = Number(v.replace(/[kK](?:iB)?$/, ""));
        return count >= 1 && count <= uint32;
      }),
  ])
  .describe("PCQ queue size in KiB, e.g. 50 or 50KiB.")
  .optional();

function queueTime(unit: "s" | "us", min = 0, max = uint32) {
  const scale = unit === "s" ? 1000000000n : 1000n;
  const hint = `Use ${min}..${max} whole ${unit === "s" ? "seconds" : "microseconds"} in RouterOS duration syntax.`;
  return z
    .string()
    .trim()
    .refine((v) => {
      const ns = routerOSDurationNanos(v);
      return (
        ns !== null && ns % scale === 0n && ns >= BigInt(min) * scale && ns <= BigInt(max) * scale
      );
    }, hint)
    .describe(hint);
}
const microseconds = queueTime("us").optional();
// The maximum unsigned CE threshold is the unset sentinel.
const ceThreshold = queueTime("us", 0, uint32 - 1).optional();
const burstTime = queueTime("s");
const bucket = z
  .string()
  .trim()
  .regex(/^(?:\d+(?:\.\d{0,3}0*)?|\.\d{1,3}0*)$/)
  .refine((v) => Number(v) <= 10)
  .describe("Token bucket multiplier from 0 to 10 in steps of 0.001.");
function queueRate(max: bigint) {
  const hint = `Whole bits per second through ${max}. Use e.g. 512k, 2.5M or 1G.`;
  return z
    .string()
    .trim()
    .refine((raw) => {
      const n = scaledValue(raw);
      return n !== undefined && n <= max;
    }, hint)
    .describe(hint);
}
const rate = queueRate(9223372036854775807n);
const pcqRate = queueRate(4294967295n).optional();
function choices(values: string[]) {
  const hint = `Comma-separated values from ${values.join(", ")}. Use an empty string to clear.`;
  return z
    .string()
    .refine((v) => !v || v.split(",").every((x) => values.includes(x)), hint)
    .describe(hint)
    .optional();
}
const queueLimits = {
  pfifo_limit: queueCount(1),
  bfifo_limit: queueCount(1000),
  sfq_perturb: queueCount(0),
  sfq_allot: queueCount(0, 32767),
  red_limit: queueCount(0),
  red_min_threshold: queueCount(0),
  red_max_threshold: queueCount(0),
  red_burst: queueCount(0),
  red_avg_packet: queueCount(1, 65535),
  mq_pfifo_limit: queueCount(1),
  codel_limit: queueCount(0),
  fq_codel_limit: queueCount(0),
  fq_codel_quantum: queueCount(0),
  fq_codel_flows: queueCount(0),
  pcq_limit: pcqSize,
  pcq_total_limit: pcqSize,
};

const QueueKind = z.enum([
  "codel",
  "cake",
  "fq-codel",
  "sfq",
  "red",
  "pcq",
  "pfifo",
  "bfifo",
  "mq-pfifo",
  "none",
]);
function canonicalFlow(value?: string) {
  if (value === "host") return "hosts";
  if (value === "flow") return "flows";
  if (value === "none") return "flowblind";
  return value;
}
const CakeRttScheme = z.enum([
  "none",
  "datacentre",
  "lan",
  "metro",
  "regional",
  "internet",
  "oceanic",
  "satellite",
  "interplanetary",
]);
const CakeAtm = z.enum(["none", "atm", "ptm"]);
const CakeFlowmode = z.enum([
  "hosts",
  "flows",
  "flowblind",
  "srchost",
  "dsthost",
  "triple-isolate",
  "dual-srchost",
  "dual-dsthost",
  "host",
  "flow",
  "none",
]);
const CakeDiffserv = z.enum(["precedence", "besteffort", "diffserv3", "diffserv4", "diffserv8"]);
const CakeAckFilter = z.enum(["filter", "aggressive", "none"]);

const queueTypeOptions = {
  ...queueLimits,
  cake_rtt_scheme: CakeRttScheme.optional(),
  codel_ce_threshold: ceThreshold,
  codel_ecn: z.boolean().optional(),
  codel_interval: microseconds,
  codel_target: microseconds,
  fq_codel_ce_threshold: ceThreshold,
  fq_codel_ecn: z.boolean().optional(),
  fq_codel_memlimit: memoryLimit,
  cake_flowmode: CakeFlowmode.optional(),
  cake_nat: z.boolean().optional(),
  cake_overhead: z.number().int().min(-64).max(256).optional(),
  cake_mpu: z.number().int().min(0).max(256).optional(),
  cake_diffserv: CakeDiffserv.optional(),
  cake_ack_filter: CakeAckFilter.optional(),
  cake_rtt: microseconds,
  cake_wash: z.boolean().optional(),
  cake_overhead_scheme: choices([
    "bridged-llcsnap",
    "bridged-ptm",
    "bridged-vcmux",
    "conservative",
    "docsis",
    "ether-vlan",
    "ethernet",
    "ipoa-llcsnap",
    "ipoa-vcmux",
    "pppoa-llc",
    "pppoa-vcmux",
    "pppoe-llcsnap",
    "pppoe-ptm",
    "pppoe-vcmux",
    "raw",
    "via-ethernet",
  ]),
  cake_bandwidth: rate.optional(),
  cake_atm: CakeAtm.optional().describe("Link-layer ATM/PTM compensation"),
  cake_autorate_ingress: z.boolean().optional().describe("Automatic ingress rate estimation"),
  cake_memlimit: memoryLimit,
  pcq_rate: pcqRate,
  pcq_classifier: choices(["src-address", "dst-address", "src-port", "dst-port"]),
  pcq_burst_rate: pcqRate,
  pcq_burst_threshold: pcqRate,
  pcq_burst_time: queueTime("s", 1).optional(),
  pcq_src_address_mask: z
    .number()
    .int()
    .min(0)
    .max(32)
    .optional()
    .describe("IPv4 src classifier mask bits (0-32)"),
  pcq_dst_address_mask: z
    .number()
    .int()
    .min(0)
    .max(32)
    .optional()
    .describe("IPv4 dst classifier mask bits (0-32)"),
  pcq_src_address6_mask: z
    .number()
    .int()
    .min(0)
    .max(128)
    .optional()
    .describe("IPv6 src classifier mask bits (0-128)"),
  pcq_dst_address6_mask: z
    .number()
    .int()
    .min(0)
    .max(128)
    .optional()
    .describe("IPv6 dst classifier mask bits (0-128)"),
  fq_codel_target: microseconds,
  fq_codel_interval: microseconds,
};

// RouterOS accepts another algorithm's fields but omits them from the saved row.
export async function queueTypeIssue(
  options: Record<string, unknown>,
  kind: string | undefined,
  ctx: ToolContext,
  source?: string,
) {
  const parameters = Object.keys(options).filter(
    (k) => Object.hasOwn(queueTypeOptions, k) && options[k] !== undefined,
  );
  if (!parameters.length) return;
  const read = async (key: string) => {
    const cmd = new Cmd("/queue type get").set("number", source!).set("value-name", key);
    const raw = (
      await executeMikrotikCommand(`:put ("value=" . [:tostr [${cmd.build()}]])`, ctx).catch(
        () => "",
      )
    ).trim();
    return raw.startsWith("value=") ? raw.slice(6) : undefined;
  };
  const selected = kind ?? (source ? await read("kind") : undefined);
  if (!selected || !QueueKind.safeParse(selected).success)
    return "Error: Cannot verify queue kind. Specify the algorithm explicitly.";
  const wrong = parameters.find((k) => !k.startsWith(`${selected.replaceAll("-", "_")}_`));
  if (wrong) return `Error: ${wrong} is not a ${selected} parameter. No change sent.`;
  if (selected !== "cake") return;
  // A selected scheme wins even when RouterOS reports a successful manual override.
  for (const [scheme, clear, fields] of [
    ["cake_rtt_scheme", "none", ["cake_rtt"]],
    ["cake_overhead_scheme", "", ["cake_overhead", "cake_mpu", "cake_atm"]],
  ] as const) {
    if (!fields.some((k) => options[k] !== undefined)) continue;
    const mode = options[scheme] ?? (source ? await read(scheme.replaceAll("_", "-")) : clear);
    if (mode !== clear && mode !== "")
      return `Error: Clear ${scheme} with ${JSON.stringify(clear)} to use manual values. No change sent.`;
  }
}

export const queueTypeChoices = {
  kind: QueueKind.options,
  "cake-rtt-scheme": CakeRttScheme.options,
  "cake-atm": CakeAtm.options,
  "cake-flowmode": CakeFlowmode.options.filter((value) => canonicalFlow(value) === value),
  "cake-diffserv": CakeDiffserv.options,
  "cake-ack-filter": CakeAckFilter.options,
};

export const pairedFields = new Set([
  "priority",
  "max-limit",
  "limit-at",
  "burst-limit",
  "burst-threshold",
  "burst-time",
  "bucket-size",
  "queue",
]);
export const queuePairValue = z
  .string()
  .trim()
  .regex(/^[^/]+(?:\/[^/]+)?$/);
export const queuePriority = z
  .string()
  .regex(/^[1-8](?:\/[1-8])?$/)
  .describe(
    "Upload/download priority, e.g. 1/4. One priority applies to both directions (1 highest, 8 lowest).",
  );
function directional(schema: z.ZodString) {
  return queuePairValue
    .refine(
      (value) => value.split("/").every((part) => schema.safeParse(part).success),
      schema.description!,
    )
    .describe(`Upload/download pair or one value for both directions. ${schema.description}`);
}
export const queueBandwidth = directional(rate);
const treeOptions = {
  max_limit: rate.optional(),
  limit_at: rate.optional(),
  burst_limit: rate.optional(),
  burst_threshold: rate.optional(),
  burst_time: burstTime.optional(),
  bucket_size: bucket.optional(),
};
const simpleOptions = {
  max_limit: queueBandwidth.optional(),
  limit_at: queueBandwidth.optional(),
  burst_limit: queueBandwidth.optional(),
  burst_threshold: queueBandwidth.optional(),
  burst_time: directional(burstTime).optional(),
  bucket_size: directional(bucket).optional(),
  total_max_limit: rate.optional(),
  total_limit_at: rate.optional(),
  total_burst_limit: rate.optional(),
  total_burst_threshold: rate.optional(),
  total_burst_time: burstTime.optional(),
  total_bucket_size: bucket.optional(),
};
// Reset takes raw CLI names. Reuse the same parsers and unit conversions as add and set.
export function normalizeQueueReset(
  menu: string,
  properties: Record<string, string | number | boolean>,
) {
  const schemas: Record<string, z.ZodType> =
    menu === "/queue/simple"
      ? simpleOptions
      : menu === "/queue/tree"
        ? treeOptions
        : queueTypeOptions;
  for (const [key, value] of Object.entries(properties)) {
    const name = key.replaceAll("-", "_");
    if (!Object.hasOwn(schemas, name)) continue;
    if (typeof value === "number" && !Number.isSafeInteger(value) && !key.endsWith("bucket-size"))
      return "Error: Supply whole numbers or exact quantities as strings.";
    const schema = schemas[name]!;
    // The generic field validator supplies the enum checks and messages.
    if (Object.hasOwn(queueTypeChoices, key)) continue;
    let parsed = schema.safeParse(value);
    if (!parsed.success && typeof value === "number") parsed = schema.safeParse(String(value));
    if (
      !parsed.success &&
      typeof value === "string" &&
      /^-?\d+$/.test(value) &&
      Number.isSafeInteger(Number(value))
    )
      parsed = schema.safeParse(Number(value));
    if (!parsed.success) return `Error: Invalid ${key}. ${parsed.error.issues[0]?.message}`;
    properties[key] = parsed.data as string | number | boolean;
  }
}

// Only dst, target and time support native !field. Other clears need explicit values.
const typeClears = {
  cake_rtt_scheme: "none",
  cake_overhead_scheme: "",
  pcq_classifier: "",
  codel_ce_threshold: "4294967295us",
  fq_codel_ce_threshold: "4294967295us",
  cake_memlimit: "0",
  cake_autorate_ingress: "no",
};
const treeClears = {
  comment: "",
  packet_mark: "",
  burst_limit: "0",
  burst_threshold: "0",
  burst_time: "0s",
};
const simpleClears = {
  comment: "",
  packet_marks: "",
  dst: null,
  target: null,
  time: null,
  burst_limit: "0/0",
  burst_threshold: "0/0",
  burst_time: "0s/0s",
  total_burst_limit: "0",
  total_burst_threshold: "0",
  total_burst_time: "0s",
};
function queueUnset(values: object) {
  return unsetProperties.describe(
    `Clear specific fields using their RouterOS syntax. Supported fields: ${Object.keys(values).join(", ")}.`,
  );
}
function clearQueueFields(
  cmd: Cmd,
  input: Record<string, unknown> & { unset?: string[] },
  defaults: Record<string, string | null>,
) {
  const cleared: Record<string, string | null> = {};
  for (const raw of input.unset ?? []) {
    const key = raw.replaceAll("-", "_");
    if (!Object.hasOwn(defaults, key))
      return `Error: Cannot unset ${raw}. Specify the new value directly.`;
    if (input[key] !== undefined) return `Error: Cannot set and clear ${raw} together.`;
    const field = key.replaceAll("_", "-"),
      value = defaults[key] ?? null;
    if (value === null) cmd.unset([field]);
    else cmd.set(field, value);
    cleared[key] = value;
  }
  return cleared;
}

// RouterOS requires both directions even for symmetric settings.
export function queuePair(value: string | undefined) {
  return value === undefined || value.includes("/") ? value : `${value}/${value}`;
}

const treeStats = z
  .boolean()
  .optional()
  .describe("Read live rate, byte, packet and drop counters with /queue tree print stats.");

export const queueTools: ToolModule = [
  // ── Queue Types ───────────────────────────────────────────────
  defineTool({
    name: "create_queue_type",
    title: "Create Queue Type (Qdisc)",
    annotations: WRITE,
    description:
      "Creates a named queue discipline (`/queue type`) — the algorithm (cake, codel, fq-codel, sfq, red, pcq, pfifo, bfifo, mq-pfifo, none) that controls how packets within a queue are scheduled and dropped. Queue types are referenced by name in `create_queue_tree` and `create_simple_queue` via their `queue` parameter. `kind` selects the discipline; remaining params are per-discipline options (e.g. cake_flowmode, cake_nat, pcq_rate, pcq_classifier, fq_codel_target). For hierarchical bandwidth shaping use `create_queue_tree`; for flat per-target rate limiting use `create_simple_queue`. Returns details of the created queue type.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      name: z.string().trim().min(1),
      kind: QueueKind.optional().describe("Defaults to cake. Copies inherit the source kind."),
      ...queueTypeOptions,
    },
    async handler(a, ctx) {
      const kind = a.kind ?? (a.copy_from ? undefined : "cake");
      const problem = await queueTypeIssue(a, kind, ctx, a.copy_from);
      if (problem) return problem;
      ctx.info(`Creating queue type: name=${a.name}, kind=${kind ?? "inherited"}`);
      const cmd = new Cmd("/queue type add")
        .set("name", a.name)
        .opt("kind", kind)
        // CAKE parameters
        .opt("cake-flowmode", canonicalFlow(a.cake_flowmode))
        .bool("cake-nat", a.cake_nat)
        .opt("cake-overhead", a.cake_overhead)
        .opt("cake-mpu", a.cake_mpu)
        .opt("cake-diffserv", a.cake_diffserv)
        .opt("cake-ack-filter", a.cake_ack_filter)
        .opt("cake-rtt", a.cake_rtt)
        .bool("cake-wash", a.cake_wash)
        .opt("cake-overhead-scheme", a.cake_overhead_scheme)
        .opt("cake-bandwidth", a.cake_bandwidth)
        .opt("cake-atm", a.cake_atm)
        .bool("cake-autorate-ingress", a.cake_autorate_ingress)
        .opt("cake-memlimit", a.cake_memlimit)
        // PCQ parameters
        .opt("cake-rtt-scheme", a.cake_rtt_scheme)
        .opt("codel-ce-threshold", a.codel_ce_threshold)
        .bool("codel-ecn", a.codel_ecn)
        .opt("codel-interval", a.codel_interval)
        .opt("codel-limit", a.codel_limit)
        .opt("codel-target", a.codel_target)
        .opt("fq-codel-ce-threshold", a.fq_codel_ce_threshold)
        .bool("fq-codel-ecn", a.fq_codel_ecn)
        .opt("fq-codel-flows", a.fq_codel_flows)
        .opt("fq-codel-memlimit", a.fq_codel_memlimit)
        .opt("mq-pfifo-limit", a.mq_pfifo_limit)
        .opt("pcq-rate", a.pcq_rate)
        .opt("pcq-limit", a.pcq_limit)
        .opt("pcq-classifier", a.pcq_classifier)
        .opt("pcq-total-limit", a.pcq_total_limit)
        .opt("pcq-burst-rate", a.pcq_burst_rate)
        .opt("pcq-burst-threshold", a.pcq_burst_threshold)
        .opt("pcq-burst-time", a.pcq_burst_time)
        .opt("pcq-src-address-mask", a.pcq_src_address_mask)
        .opt("pcq-dst-address-mask", a.pcq_dst_address_mask)
        .opt("pcq-src-address6-mask", a.pcq_src_address6_mask)
        .opt("pcq-dst-address6-mask", a.pcq_dst_address6_mask)
        // PFIFO/BFIFO parameters
        .opt("pfifo-limit", a.pfifo_limit)
        .opt("bfifo-limit", a.bfifo_limit)
        // SFQ parameters
        .opt("sfq-perturb", a.sfq_perturb)
        .opt("sfq-allot", a.sfq_allot)
        // FQ-CoDel parameters
        .opt("fq-codel-limit", a.fq_codel_limit)
        .opt("fq-codel-quantum", a.fq_codel_quantum)
        .opt("fq-codel-target", a.fq_codel_target)
        .opt("fq-codel-interval", a.fq_codel_interval)
        // RED parameters
        .opt("red-limit", a.red_limit)
        .opt("red-min-threshold", a.red_min_threshold)
        .opt("red-max-threshold", a.red_max_threshold)
        .opt("red-burst", a.red_burst)
        .opt("red-avg-packet", a.red_avg_packet);
      if (a.copy_from) return addVerifiedRow("/queue type", cmd, ctx, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      return verifyCreate(result, "/queue type", a.name, "Queue type", ctx);
    },
  }),

  defineTool({
    name: "list_queue_types",
    title: "List Queue Types (Qdiscs)",
    annotations: READ,
    description:
      "Lists all queue disciplines (`/queue type print`) configured on the device. Use `name_filter` (substring match) or `kind_filter` (exact kind) to narrow results. Returns all built-in and custom queue type entries. Use `get_queue_type` for full detail on a single entry. To list scheduling hierarchies use `list_queue_trees`; to list per-target rate limits use `list_simple_queues`.",
    inputSchema: {
      name_filter: z.string().optional(),
      kind_filter: z.string().optional(),
    },
    async handler(a, ctx) {
      ctx.info("Listing queue types");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.kind_filter) filters.push(`kind=${quoteValue(a.kind_filter)}`);

      let cmd = "/queue type print";
      if (filters.length) cmd += ` where ${filters.join(" ")}`;

      const result = await executeMikrotikCommand(cmd, ctx);
      return isEmpty(result)
        ? "No queue types found matching the criteria."
        : `QUEUE TYPES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_queue_type",
    title: "Get Queue Type Detail",
    annotations: READ,
    description:
      "Retrieves full detail for a single queue discipline (`/queue type print detail where name=...`). Resolves the `name` referenced in `create_queue_tree` or `create_simple_queue` via the `queue` field. Returns all parameters of that type, or a not-found message. Use `list_queue_types` to discover available names.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting queue type details: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/queue type print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return isEmpty(result)
        ? `Queue type '${a.name}' not found.`
        : `QUEUE TYPE DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_queue_type",
    title: "Update Queue Type Settings",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies one queue discipline by stable ID after resolving its current name. Supports renaming (`new_name`) and changing CoDel, FQ-CoDel, SFQ, FIFO, RED, CAKE or PCQ parameters (cake_flowmode, cake_nat, cake_overhead, pcq_rate, pcq_classifier, etc.). Use kind to switch the algorithm in place. This affects all queues using this type and can reset algorithm-specific parameters. Returns updated detail; if no parameters are provided returns 'No updates specified.' Use `get_queue_type` to confirm current values first.",
    inputSchema: {
      name: z.string().trim().min(1),
      new_name: replacementName,
      kind: QueueKind.optional(),
      ...queueTypeOptions,
      unset: queueUnset(typeClears),
    },
    async handler(a, ctx) {
      ctx.info(`Updating queue type: name=${a.name}`);
      const base = "/queue type set";
      const cmd = new Cmd(base)
        .opt("kind", a.kind)
        .opt("name", a.new_name)
        .opt("cake-flowmode", canonicalFlow(a.cake_flowmode))
        .bool("cake-nat", a.cake_nat)
        .opt("cake-overhead", a.cake_overhead)
        .opt("cake-mpu", a.cake_mpu)
        .opt("cake-diffserv", a.cake_diffserv)
        .opt("cake-ack-filter", a.cake_ack_filter)
        .opt("cake-rtt", a.cake_rtt)
        .bool("cake-wash", a.cake_wash)
        .opt("cake-overhead-scheme", a.cake_overhead_scheme)
        .opt("cake-bandwidth", a.cake_bandwidth)
        .opt("cake-atm", a.cake_atm)
        .bool("cake-autorate-ingress", a.cake_autorate_ingress)
        .opt("cake-memlimit", a.cake_memlimit)
        .opt("cake-rtt-scheme", a.cake_rtt_scheme)
        .opt("codel-ce-threshold", a.codel_ce_threshold)
        .bool("codel-ecn", a.codel_ecn)
        .opt("codel-interval", a.codel_interval)
        .opt("codel-limit", a.codel_limit)
        .opt("codel-target", a.codel_target)
        .opt("fq-codel-ce-threshold", a.fq_codel_ce_threshold)
        .bool("fq-codel-ecn", a.fq_codel_ecn)
        .opt("fq-codel-flows", a.fq_codel_flows)
        .opt("fq-codel-memlimit", a.fq_codel_memlimit)
        .opt("mq-pfifo-limit", a.mq_pfifo_limit)
        .opt("fq-codel-limit", a.fq_codel_limit)
        .opt("fq-codel-quantum", a.fq_codel_quantum)
        .opt("fq-codel-target", a.fq_codel_target)
        .opt("fq-codel-interval", a.fq_codel_interval)
        .opt("sfq-perturb", a.sfq_perturb)
        .opt("sfq-allot", a.sfq_allot)
        .opt("pfifo-limit", a.pfifo_limit)
        .opt("bfifo-limit", a.bfifo_limit)
        .opt("red-limit", a.red_limit)
        .opt("red-min-threshold", a.red_min_threshold)
        .opt("red-max-threshold", a.red_max_threshold)
        .opt("red-burst", a.red_burst)
        .opt("red-avg-packet", a.red_avg_packet)
        .opt("pcq-rate", a.pcq_rate)
        .opt("pcq-limit", a.pcq_limit)
        .opt("pcq-classifier", a.pcq_classifier)
        .opt("pcq-total-limit", a.pcq_total_limit)
        .opt("pcq-burst-rate", a.pcq_burst_rate)
        .opt("pcq-burst-threshold", a.pcq_burst_threshold)
        .opt("pcq-burst-time", a.pcq_burst_time)
        .opt("pcq-src-address-mask", a.pcq_src_address_mask)
        .opt("pcq-dst-address-mask", a.pcq_dst_address_mask)
        .opt("pcq-src-address6-mask", a.pcq_src_address6_mask)
        .opt("pcq-dst-address6-mask", a.pcq_dst_address6_mask);
      const cleared = clearQueueFields(cmd, a, typeClears);
      if (typeof cleared === "string") return cleared;

      if (cmd.build() === base) return "No updates specified.";

      const id = await resolveSingleRowId("/queue type", "name", a.name, undefined, ctx);
      if (!id) return "Error: Expected one queue type with this name.";
      const problem = await queueTypeIssue({ ...a, ...cleared }, a.kind, ctx, id);
      if (problem) return problem;
      const result = await executeMikrotikCommand(cmd.set("numbers", id).build(), ctx);
      if (looksLikeError(result)) return `Failed to update queue type: ${result}`;

      const lookupName = a.new_name ?? a.name;
      const details = await executeMikrotikCommand(
        new Cmd("/queue type print detail where")
          .set(".id", id)
          .raw("and")
          .set("name", lookupName)
          .build(),
        ctx,
      );
      if (isEmpty(details) || looksLikeError(details))
        return "Error: Queue type update unconfirmed. Inspect the type before retrying.";
      if (a.kind !== undefined) {
        const check = new Cmd("/queue type print count-only where")
          .set(".id", id)
          .raw("and")
          .set("kind", a.kind);
        const match = await executeMikrotikCommand(check.build(), ctx).catch(() => "");
        if (match.trim() !== "1")
          return "Error: Queue algorithm change unconfirmed. Inspect the type before retrying.";
      }
      return `Queue type updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_queue_type",
    title: "Remove Queue Type",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes a named queue discipline (`/queue type remove [find name=...]`). Will fail if the type is still referenced by an active queue tree or simple queue — remove those references first. Built-in types (e.g. 'default', 'default-small') cannot be removed. Returns a success or error message.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing queue type: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/queue type remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove queue type: ${result}`;
      return `Queue type '${a.name}' removed successfully.`;
    },
  }),

  // ── Queue Trees ───────────────────────────────────────────────
  defineTool({
    name: "create_queue_tree",
    title: "Create Queue Tree Entry",
    annotations: WRITE,
    description:
      "Creates a hierarchical bandwidth-shaping node (`/queue tree add`) attached to a `parent` interface or another queue tree entry — the HTB-style tree for multi-level QoS. Use this when you need nested queues with shared bandwidth pools and packet-mark-based classification (marks produced by mangle tools). `max_limit` caps peak throughput (e.g. '10M', '512k', '1G'); `limit_at` guarantees minimum bandwidth; `priority` sets preemption order (1 highest, 8 lowest); `queue` names the qdisc from `create_queue_type`. For flat per-IP/CIDR rate limiting without a hierarchy use `create_simple_queue` instead. Returns the created entry's detail.",
    inputSchema: {
      ...treeOptions,
      copy_from: addSelectors.copy_from,
      name: z.string(),
      parent: z.string().describe('Interface name e.g. "ether1" or parent queue name'),
      queue: z.string().optional(),
      packet_mark: z.string().optional(),
      priority: z.number().int().min(1).max(8).optional().describe("1 (highest) – 8 (lowest)"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Creating queue tree: name=${a.name}, parent=${a.parent}`);
      const cmd = new Cmd("/queue tree add")
        .set("name", a.name)
        .set("parent", a.parent)
        .opt("queue", a.queue)
        .opt("packet-mark", a.packet_mark)
        .opt("max-limit", a.max_limit)
        .opt("limit-at", a.limit_at)
        .opt("burst-limit", a.burst_limit)
        .opt("burst-threshold", a.burst_threshold)
        .opt("burst-time", a.burst_time)
        .opt("bucket-size", a.bucket_size)
        .opt("priority", a.priority)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      if (a.copy_from) return addVerifiedRow("/queue tree", cmd, ctx, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      return verifyCreate(result, "/queue tree", a.name, "Queue tree", ctx);
    },
  }),

  defineTool({
    name: "list_queue_trees",
    title: "List Queue Tree Entries",
    annotations: READ,
    description:
      "Lists all hierarchical queue tree nodes (`/queue tree print`) on the device. Supports filtering by `name_filter` (substring match), `parent_filter` (exact interface or parent queue name), `disabled_only`, and `invalid_only`. Use stats=true for live rate, bytes and drops. Returns the shaping hierarchy by default; use `get_queue_tree` for full detail on one node. For flat per-target rate-limiting queues use `list_simple_queues`.",
    inputSchema: {
      stats: treeStats,
      name_filter: z.string().optional(),
      parent_filter: z.string().optional(),
      disabled_only: z.boolean().default(false),
      invalid_only: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info("Listing queue trees");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.parent_filter) filters.push(`parent=${quoted(a.parent_filter)}`);
      if (a.disabled_only) filters.push("disabled=yes");
      if (a.invalid_only) filters.push("invalid=yes");

      const cmd = new Cmd("/queue tree print")
        .raw(a.stats ? "stats" : undefined)
        .raw(whereClause(filters).trim() || undefined);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (hasConsoleError(result)) return { isError: true, text: "Failed to read queue trees." };
      return isEmpty(result)
        ? "No queue trees found matching the criteria."
        : `QUEUE TREES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_queue_tree",
    title: "Get Queue Tree Entry Detail",
    annotations: READ,
    description:
      "Retrieves full detail for a single queue tree node (`/queue tree print detail where name=...`). Use stats=true for live rate, bytes and drops. Returns all attributes by default including bandwidth limits, parent, packet-mark, priority, qdisc reference, and enabled state, or a not-found message. Use `list_queue_trees` to discover names and `update_queue_tree` to modify. For simple per-target queues use `get_simple_queue`.",
    inputSchema: { name: z.string(), stats: treeStats },
    async handler(a, ctx) {
      ctx.info(`Getting queue tree details: name=${a.name}`);
      const result = await executeMikrotikCommand(
        new Cmd("/queue tree print")
          .raw(a.stats ? "stats" : "detail")
          .raw(`where name=${quoted(a.name)}`)
          .build(),
        ctx,
      );
      if (hasConsoleError(result)) return { isError: true, text: "Failed to read queue tree." };
      return isEmpty(result)
        ? `Queue tree '${a.name}' not found.`
        : `QUEUE TREE DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_queue_tree",
    title: "Update Queue Tree Entry",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing queue tree node (`/queue tree set [find name=...]`). Accepts `new_name`, `parent`, `queue` (qdisc reference from `create_queue_type`), `packet_mark`, bandwidth params (`max_limit`, `limit_at`, `burst_limit`, `burst_threshold` as RouterOS rate strings e.g. '10M', '512k', '1G'; `burst_time` e.g. '8s'), `priority` (1 highest – 8 lowest), `comment`, and `disabled`. Returns updated detail; if no parameters are specified returns 'No updates specified.' Use `get_queue_tree` to confirm current state before updating. For simple per-target queues use `update_simple_queue`.",
    inputSchema: {
      ...treeOptions,
      unset: queueUnset(treeClears),
      name: z.string(),
      new_name: replacementName,
      parent: z.string().optional(),
      queue: z.string().optional(),
      packet_mark: z.string().optional(),
      priority: z.number().int().min(1).max(8).optional().describe("1 (highest) – 8 (lowest)"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Updating queue tree: name=${a.name}`);
      const rename = await prepareRename("/queue tree", a, ctx);
      if (typeof rename === "string") return rename;
      const base = rename?.base ?? `/queue tree set [find name=${quoted(a.name)}]`;
      const builder = new Cmd(base)
        .opt("name", a.new_name)
        .opt("parent", a.parent)
        .opt("queue", a.queue)
        .opt("max-limit", a.max_limit)
        .opt("limit-at", a.limit_at)
        .opt("burst-limit", a.burst_limit)
        .opt("burst-threshold", a.burst_threshold)
        .opt("burst-time", a.burst_time)
        .opt("bucket-size", a.bucket_size)
        .opt("priority", a.priority)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      if (a.packet_mark !== undefined) builder.set("packet-mark", a.packet_mark);
      const cleared = clearQueueFields(builder, a, treeClears);
      if (typeof cleared === "string") return cleared;
      const cmd = builder.build();

      if (cmd === base) return "No updates specified.";
      if (rename) return rename.write(cmd);
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update queue tree: ${result}`;

      const details = await executeMikrotikCommand(
        `/queue tree print detail where name=${quoted(a.name)}`,
        ctx,
      );
      if (isEmpty(details) || looksLikeError(details))
        return "Error: Queue update unconfirmed. Verify state before retrying.";
      return `Queue tree updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_queue_tree",
    title: "Remove Queue Tree Entry",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes a queue tree node (`/queue tree remove [find name=...]`). Child nodes that reference this entry as their `parent` will become invalid — remove or reparent them first. Returns a success or error message. Use `list_queue_trees` to identify the name. For simple per-target queues use `remove_simple_queue`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing queue tree: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/queue tree remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove queue tree: ${result}`;
      return `Queue tree '${a.name}' removed successfully.`;
    },
  }),

  defineTool({
    name: "enable_queue_tree",
    title: "Enable Queue Tree Entry",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Re-activates a disabled queue tree node (`/queue tree set [find name=...] disabled=no`). Restores the node's bandwidth-shaping rules in the hierarchy without modifying any other parameters. Returns the updated detail. To deactivate use `disable_queue_tree`. For simple per-target queues use `enable_simple_queue`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Enabling queue tree: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/queue tree set [find name=${quoted(a.name)}] disabled=no`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to enable queue tree: ${result}`;

      const details = await executeMikrotikCommand(
        `/queue tree print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `Queue tree enabled:\n\n${details}`;
    },
  }),

  defineTool({
    name: "disable_queue_tree",
    title: "Disable Queue Tree Entry",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Deactivates a queue tree node without removing it (`/queue tree set [find name=...] disabled=yes`). Suspends that node's bandwidth constraints while preserving its configuration; re-activate with `enable_queue_tree`. Returns the updated detail. For simple per-target queues use `disable_simple_queue`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Disabling queue tree: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/queue tree set [find name=${quoted(a.name)}] disabled=yes`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to disable queue tree: ${result}`;

      const details = await executeMikrotikCommand(
        `/queue tree print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `Queue tree disabled:\n\n${details}`;
    },
  }),

  // ── Simple Queues ─────────────────────────────────────────────
  defineTool({
    name: "create_simple_queue",
    title: "Create Simple Queue",
    annotations: WRITE,
    description:
      "Creates a flat per-target rate-limiting entry (`/queue simple add`) that shapes traffic for a specific IP address, CIDR subnet, or interface — the quickest way to cap upload/download bandwidth without building a queue tree hierarchy. `target` is the IP/CIDR or interface (e.g. '192.168.1.0/24', 'ether1'); `max_limit` caps bandwidth as 'UL/DL' or a single value (e.g. '10M/10M', '5M'); `limit_at` guarantees minimum bandwidth; `burst_limit`, `burst_threshold`, `burst_time` (e.g. '8s') allow short-term speed above `max_limit`; `queue` names the qdisc from `create_queue_type`. For packet-mark-based multi-level shaping use `create_queue_tree` instead. Returns the created entry's detail.",
    inputSchema: {
      ...simpleOptions,
      total_queue: z.string().trim().min(1).optional(),
      total_priority: z.number().int().min(1).max(8).optional(),
      ...addSelectors,
      name: z.string(),
      target: z.string().describe('IP/CIDR or interface e.g. "192.168.1.0/24" or "ether1"'),
      dst: z.string().optional(),
      queue: queuePairValue
        .optional()
        .describe("Upload/download queue types. A single name applies to both."),
      parent: z.string().optional(),
      priority: queuePriority.optional(),
      packet_marks: z.string().optional(),
      time: z
        .string()
        .optional()
        .describe('Active time/days e.g. "0s-1d,sun,mon,tue,wed,thu,fri,sat"'),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Creating simple queue: name=${a.name}, target=${a.target}`);
      const cmd = new Cmd("/queue simple add")
        .set("name", a.name)
        .set("target", a.target)
        .opt("dst", a.dst)
        .opt("max-limit", queuePair(a.max_limit))
        .opt("limit-at", queuePair(a.limit_at))
        .opt("burst-limit", queuePair(a.burst_limit))
        .opt("burst-threshold", queuePair(a.burst_threshold))
        .opt("burst-time", queuePair(a.burst_time))
        .opt("bucket-size", queuePair(a.bucket_size))
        .opt("queue", queuePair(a.queue))
        .opt("total-max-limit", a.total_max_limit)
        .opt("total-limit-at", a.total_limit_at)
        .opt("total-queue", a.total_queue)
        .opt("total-priority", a.total_priority)
        .opt("total-burst-limit", a.total_burst_limit)
        .opt("total-burst-time", a.total_burst_time)
        .opt("total-burst-threshold", a.total_burst_threshold)
        .opt("total-bucket-size", a.total_bucket_size)

        .opt("parent", a.parent)
        .opt("priority", queuePair(a.priority))
        .opt("packet-marks", a.packet_marks)
        .opt("time", a.time)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      if (a.copy_from || a.place_before) return addVerifiedRow("/queue simple", cmd, ctx, a);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      return verifyCreate(result, "/queue simple", a.name, "Simple queue", ctx);
    },
  }),

  defineTool({
    name: "list_simple_queues",
    title: "List Simple Queues",
    annotations: READ,
    description:
      "Lists all per-target rate-limiting entries (`/queue simple print`) on the device. Supports filtering by `name_filter` (substring match), `target_filter` (substring match on IP/interface), `disabled_only`, and `invalid_only`. Returns all matching simple queue entries. Use `get_simple_queue` for full detail on a single entry. For the hierarchical shaping tree use `list_queue_trees`.",
    inputSchema: {
      name_filter: z.string().optional(),
      target_filter: z.string().optional(),
      disabled_only: z.boolean().default(false),
      invalid_only: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info("Listing simple queues");
      const filters: string[] = [];
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.target_filter) filters.push(`target~${quoted(a.target_filter)}`);
      if (a.disabled_only) filters.push("disabled=yes");
      if (a.invalid_only) filters.push("invalid=yes");

      let cmd = "/queue simple print";
      if (filters.length) cmd += ` where ${filters.join(" ")}`;

      const result = await executeMikrotikCommand(cmd, ctx);
      return isEmpty(result)
        ? "No simple queues found matching the criteria."
        : `SIMPLE QUEUES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_simple_queue",
    title: "Get Simple Queue Detail",
    annotations: READ,
    description:
      "Retrieves full detail for a single simple queue entry (`/queue simple print detail where name=...`). Returns target, bandwidth limits, burst parameters, qdisc reference, and enabled state, or a not-found message. Use `list_simple_queues` to discover names. For hierarchical queue nodes use `get_queue_tree`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting simple queue details: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/queue simple print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return isEmpty(result)
        ? `Simple queue '${a.name}' not found.`
        : `SIMPLE QUEUE DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_simple_queue",
    title: "Update Simple Queue",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing per-target rate-limiting entry (`/queue simple set [find name=...]`). Accepts `new_name`, `target` (IP/CIDR or interface e.g. '192.168.1.0/24', 'ether1'), `dst`, bandwidth params (`max_limit`, `limit_at`, `burst_limit`, `burst_threshold` as 'UL/DL' or single value e.g. '10M/10M', '5M'; `burst_time` e.g. '8s'), `queue` (qdisc reference), `parent`, `priority` (1 highest – 8 lowest), `packet_marks`, `comment`, and `disabled`. Returns updated detail; if no parameters are provided returns 'No updates specified.' Use `get_simple_queue` to confirm current state first. For hierarchical queue nodes use `update_queue_tree`.",
    inputSchema: {
      ...simpleOptions,
      total_queue: z.string().trim().min(1).optional(),
      total_priority: z.number().int().min(1).max(8).optional(),

      unset: queueUnset(simpleClears),
      name: z.string(),
      new_name: replacementName,
      target: z
        .string()
        .optional()
        .describe('IP/CIDR or interface e.g. "192.168.1.0/24" or "ether1"'),
      dst: z.string().optional(),
      queue: queuePairValue
        .optional()
        .describe("Upload/download queue types. A single name applies to both."),
      parent: z.string().optional(),
      priority: queuePriority.optional(),
      packet_marks: z.string().optional(),
      time: z
        .string()
        .optional()
        .describe('Active time/days e.g. "0s-1d,sun,mon,tue,wed,thu,fri,sat"'),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      ctx.info(`Updating simple queue: name=${a.name}`);
      const rename = await prepareRename("/queue simple", a, ctx);
      if (typeof rename === "string") return rename;
      const base = rename?.base ?? `/queue simple set [find name=${quoted(a.name)}]`;
      const builder = new Cmd(base)
        .opt("name", a.new_name)
        .opt("target", a.target)
        .opt("dst", a.dst)
        .opt("max-limit", queuePair(a.max_limit))
        .opt("limit-at", queuePair(a.limit_at))
        .opt("burst-limit", queuePair(a.burst_limit))
        .opt("burst-threshold", queuePair(a.burst_threshold))
        .opt("burst-time", queuePair(a.burst_time))
        .opt("bucket-size", queuePair(a.bucket_size))
        .opt("queue", queuePair(a.queue))
        .opt("total-max-limit", a.total_max_limit)
        .opt("total-limit-at", a.total_limit_at)
        .opt("total-queue", a.total_queue)
        .opt("total-priority", a.total_priority)
        .opt("total-burst-limit", a.total_burst_limit)
        .opt("total-burst-time", a.total_burst_time)
        .opt("total-burst-threshold", a.total_burst_threshold)
        .opt("total-bucket-size", a.total_bucket_size)
        .opt("parent", a.parent)
        .opt("priority", queuePair(a.priority))
        .opt("time", a.time)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      if (a.packet_marks !== undefined) builder.set("packet-marks", a.packet_marks);
      const cleared = clearQueueFields(builder, a, simpleClears);
      if (typeof cleared === "string") return cleared;
      const cmd = builder.build();

      if (cmd === base) return "No updates specified.";
      if (rename) return rename.write(cmd);
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to update simple queue: ${result}`;

      const details = await executeMikrotikCommand(
        `/queue simple print detail where name=${quoted(a.name)}`,
        ctx,
      );
      if (isEmpty(details) || looksLikeError(details))
        return "Error: Queue update unconfirmed. Verify state before retrying.";
      return `Simple queue updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_simple_queue",
    title: "Remove Simple Queue",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes a simple queue entry (`/queue simple remove [find name=...]`). Removes the per-target rate limit for that IP/CIDR or interface. Returns a success or error message. Use `list_simple_queues` to identify the name. For hierarchical queue nodes use `remove_queue_tree`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing simple queue: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/queue simple remove [find name=${quoted(a.name)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove simple queue: ${result}`;
      return `Simple queue '${a.name}' removed successfully.`;
    },
  }),

  defineTool({
    name: "enable_simple_queue",
    title: "Enable Simple Queue",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Re-activates a disabled simple queue entry (`/queue simple set [find name=...] disabled=no`). Restores the per-target bandwidth shaping without altering any other parameters. Returns the updated detail. To deactivate use `disable_simple_queue`. For hierarchical queue nodes use `enable_queue_tree`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Enabling simple queue: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/queue simple set [find name=${quoted(a.name)}] disabled=no`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to enable simple queue: ${result}`;

      const details = await executeMikrotikCommand(
        `/queue simple print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `Simple queue enabled:\n\n${details}`;
    },
  }),

  defineTool({
    name: "disable_simple_queue",
    title: "Disable Simple Queue",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Deactivates a simple queue entry without removing it (`/queue simple set [find name=...] disabled=yes`). Suspends the per-target rate limit while preserving its configuration; re-activate with `enable_simple_queue`. Returns the updated detail. For hierarchical queue nodes use `disable_queue_tree`.",
    inputSchema: { name: z.string() },
    async handler(a, ctx) {
      ctx.info(`Disabling simple queue: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/queue simple set [find name=${quoted(a.name)}] disabled=yes`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to disable simple queue: ${result}`;

      const details = await executeMikrotikCommand(
        `/queue simple print detail where name=${quoted(a.name)}`,
        ctx,
      );
      return `Simple queue disabled:\n\n${details}`;
    },
  }),
];
