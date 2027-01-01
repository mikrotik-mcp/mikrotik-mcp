import { isIP } from "node:net";
import { resolveDeviceName, getDevice } from "../core/runtime";
import { isMacTelnetDevice } from "../core/transport";
import { assertDeviceAccess } from "../core/scoped-access";
import {
  bandwidthCommand,
  bandwidthPacketSize,
  bandwidthRate,
  bandwidthTxLimit,
  BandwidthJobSchema,
} from "../bandwidth/model";
import {
  copyEventRow,
  eventCopySource,
  inspectArguments,
  eventScriptError,
  eventScriptsMatch,
} from "./_checked-write";
import {
  confirmScripts,
  adapterMac,
  dataPath,
  reservedFile,
  sshFingerprint,
  eventScriptName,
  portNumber,
  tlsVersion,
  trafficPortName,
  trafficIpProtocol,
  trafficMacProtocol,
  unsetProperties,
} from "../core/schema";
import { routerOSDurationNanos } from "../core/routeros-time";
import { rowId } from "./_row-operation";
import { monitorJSON, probeOutput } from "./_monitor";
import { throughputAddress, throughputOptions, runThroughput } from "./_throughput";
import type { ToolContext } from "../core/context";
import { peekCapabilities } from "../core/capability-cache";
import { tableQueryFields } from "../core/routeros-menus";
import {
  isRouterOS7172,
  netwatchEarlyFields,
  netwatchV6Fields,
  netwatch726Fields,
  legacyPrint,
  routerOSVersion,
  tlsVersionError,
} from "../core/routeros-v6";
/**
 * Network diagnostic & monitoring tools — `/ping`, `/tool ...`.
 *
 * Covers bounded diagnostics (ping, traceroute, bandwidth-test, DNS resolve)
 * plus netwatch host monitoring. Diagnostic runs are bounded by an explicit
 * `count`/`duration` so they terminate instead of streaming indefinitely.
 */
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { dnsResolveCommand } from "../core/dns-resolve";
import { WRITE, READ, DESTRUCTIVE, DANGEROUS, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  looksLikeError,
  isEmpty,
  flattenLiveOutput,
  Cmd,
  quoted,
  quoteValue,
} from "../core/routeros";

/**
 * A ping run ends within this time. Claude apps and other hosts drop a tool call
 * at about 60 s, and the first call to a router can spend 10 s on the connection.
 */
const PING_BUDGET_MS = 40_000;

const pingFields =
  "seq host size ttl time status sent received packet-loss min-rtt avg-rtt max-rtt".split(" ");
const traceFields = "address loss sent last avg best worst std-dev status error".split(" ");

/** RouterOS JSON rounds native ping times to whole seconds. Preserve both a single reply and a list. */
function pingJSON(cmd: Cmd) {
  return new Cmd(`:local rows [${cmd.raw("as-value").build()}];`)
    .raw(":foreach i,row in=$rows do={")
    .raw(':if ([:typeof $row]="time") do={ :set ($rows->$i) [:tostr $row] };')
    .raw(
      ':if ([:typeof $row]="array") do={ :foreach k,v in=$row do={ :if ([:typeof $v]="time") do={ :set ($rows->$i->$k) [:tostr $v] } } } };',
    )
    .raw(":put [:serialize to=json options=json.no-string-conversion value=$rows]")
    .build();
}

/** Resolve address suffixes before RouterOS can silently override a separate selector. */
function resolveProbeTarget(
  address: string,
  {
    interface: iface,
    vrf,
    src_address,
    size,
  }: { interface?: string; vrf?: string; src_address?: string; size?: number },
) {
  const [host, ...selectors] = address.split(/(?=[%@])/);
  if (!host || /^[%@]/.test(host)) return "Error: Supply a destination before the selectors.";
  let zone: string | undefined;
  let table: string | undefined;
  for (const selector of selectors) {
    const value = selector.slice(1);
    if (!value || value.trim() !== value) return "Error: Supply a complete interface or VRF name.";
    if (selector.startsWith("%")) {
      if (zone || (iface && iface !== value)) return "Error: Conflicting or repeated interface.";
      zone = value;
    } else {
      if (table || (vrf && vrf !== value)) return "Error: Conflicting or repeated VRF.";
      table = value;
    }
  }
  const family = isIP(host);
  if (family === 6 && /^fe[89ab][0-9a-f]:/i.test(host) && !zone && !iface)
    return "Error: Link-local IPv6 requires an outgoing interface.";
  if (family && src_address && isIP(src_address) !== family)
    return "Error: Source and destination must use the same IP family.";
  if (family === 6 && size !== undefined && size < 48)
    return "Error: IPv6 probes require at least 48 bytes.";
  return { host, family, iface: zone ?? iface, vrf: table ?? vrf };
}

/** Match complete names before probing, since RouterOS can expand a prefix to an unrelated link. */
export function scopedProbe(
  command: string,
  iface: string | undefined,
  vrf: string | undefined,
  v6: boolean,
) {
  const checks: string[] = [];
  if (iface) {
    const find = new Cmd("/interface find where");
    if (rowId.safeParse(iface).success) find.set(".id", iface);
    else find.raw(`name=${quoted(iface)}`);
    checks.push(`[:len [${find.build()}]]=1`);
  }
  if (vrf && !(v6 && vrf === "main")) {
    const find = v6
      ? new Cmd("/ip route vrf find where").raw(`[:tostr $"routing-mark"]=${quoted(vrf)}`)
      : new Cmd("/ip vrf find where").raw(`name=${quoted(vrf)}`);
    checks.push(`[:len [${find.build()}]]=1`);
  }
  if (!checks.length) return command;
  return new Cmd(`:if (${checks.join(" && ")}) do={`)
    .raw(command)
    .raw('} else={ :put "error: use the exact interface and VRF names" }')
    .build();
}

// RouterOS truncates probe timings to field-specific ticks before storing them.
function probeTime(min: bigint, max: bigint, tick: bigint, description: string) {
  return z
    .string()
    .trim()
    .min(1)
    .max(128, { abort: true })
    .refine((value) => {
      const time = routerOSDurationNanos(value);
      return time !== null && time >= min && time <= max && time % tick === 0n;
    }, description)
    .describe(description)
    .optional();
}
const ms = 1_000_000n;
const second = 1000n * ms;
export const traceOptions = {
  src_address: z.union([z.ipv4(), z.ipv6()]).optional(),
  interface: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "Exact outgoing interface. Required for link-local IPv6 unless supplied with %interface.",
    ),
  vrf: z.string().trim().min(1).optional().describe("Exact VRF name or RouterOS 6 routing mark."),
  protocol: z.enum(["icmp", "udp"]).optional(),
  port: z
    .number()
    .int()
    .min(0)
    .max(65535)
    .optional()
    .describe("UDP destination port (default 33434). Setting a port selects UDP. Omit for ICMP."),
  max_hops: z.number().int().min(1).max(255).optional(),
  timeout: probeTime(
    10n * ms,
    3n * second,
    ms,
    "Wait per probe, 10ms to 3s in whole milliseconds.",
  ),
  size: z.number().int().min(28).max(65535).optional(),
  dscp: z.number().int().min(0).max(63).optional(),
  do_not_fragment: z.boolean().optional(),
};
type TraceOptions = z.infer<z.ZodObject<typeof traceOptions>> & {
  count?: number;
  duration?: string;
  freeze_frame_interval?: string;
  use_dns?: boolean;
  proplist?: string[];
  as_value?: boolean;
  without_paging?: boolean;
};

/** Keep standalone traces and the paired trace_path probes on the same link and VRF. */
export async function prepareTrace(address: string, a: TraceOptions, ctx: ToolContext) {
  const target = resolveProbeTarget(address, a);
  if (typeof target === "string") return target;
  if (a.port !== undefined && a.protocol === "icmp")
    return "Error: A destination port requires UDP. Omit port for ICMP.";
  const { host, iface, vrf } = target;
  const output = a.proplist || a.as_value || a.without_paging;
  const version =
    vrf || output || a.do_not_fragment !== undefined || (a.size ?? 0) > 1500
      ? await routerOSVersion(ctx.device)
      : peekCapabilities(ctx.device)?.version;
  const v6 = version?.major === 6;
  if (v6 && output)
    return "Error: RouterOS 6 traceroute requires plain output. Omit proplist, as_value and without_paging.";
  if (v6 && a.do_not_fragment) return "Error: RouterOS 6 traceroute lacks do-not-fragment.";
  if (v6 && a.size !== undefined && a.size > 1500)
    return "Error: RouterOS 6 traceroute accepts up to 1500 bytes.";
  if (version?.major === 7 && version.minor <= 17 && a.proplist?.includes("error"))
    return "Error: This RouterOS version lacks the traceroute error column.";
  const cmd = new Cmd(`/tool traceroute ${quoteValue(host)}`)
    .opt("count", a.count)
    .opt("duration", a.duration)
    .opt("freeze-frame-interval", a.freeze_frame_interval)
    .opt("src-address", a.src_address)
    .opt("interface", iface)
    .opt(v6 ? "routing-table" : "vrf", vrf)
    .opt("protocol", a.port !== undefined ? "udp" : a.protocol)
    .opt("port", a.port)
    .opt("max-hops", a.max_hops)
    .opt("timeout", a.timeout)
    .opt("size", a.size)
    .opt("dscp", a.dscp)
    .switch("do-not-fragment", v6 ? undefined : a.do_not_fragment)
    .bool("use-dns", a.use_dns);
  return { ...target, cmd, v6 };
}
const probeMax = 4_294_967_295n * 10n * ms;
const latency = probeTime(
  0n,
  4_294_967_295n * 1000n,
  1000n,
  "Use 0..4294967295 whole microseconds, e.g. 1us or 200ms.",
);
const currentProbeTimers = {
  interval: probeTime(
    second,
    probeMax,
    10n * ms,
    "RouterOS 7 probe interval from 1s to 71w2h27m52s950ms in 10ms steps, e.g. 00:00:10.",
  ),
  timeout: probeTime(
    10n * ms,
    4n * 7n * 86400n * second,
    10n * ms,
    "RouterOS 7 probe timeout from 10ms to 4w in 10ms steps. Cannot exceed interval.",
  ),
};
const legacyProbeTimers = {
  interval: probeTime(
    second,
    4_294_967_295n * second,
    second,
    "RouterOS 6 requires 1..4294967295 whole seconds.",
  ),
  timeout: probeTime(
    0n,
    4_294_967_295n * ms,
    ms,
    "RouterOS 6 accepts 0..4294967295 whole milliseconds.",
  ),
};
// The device is resolved after schema parsing. Reject values invalid on both generations here.
function probeTimer(key: keyof typeof currentProbeTimers) {
  const modern = currentProbeTimers[key].unwrap();
  const legacy = legacyProbeTimers[key].unwrap();
  const hint = `${modern.description} ${legacy.description}`;
  return z
    .string()
    .trim()
    .min(1)
    .max(128)
    .refine((v) => modern.safeParse(v).success || legacy.safeParse(v).success, hint)
    .optional()
    .describe(hint);
}
const probeOptions = {
  interval: probeTimer("interval"),
  timeout: probeTimer("timeout"),
  test_script: eventScriptName
    .optional()
    .describe("Existing script to run after each probe. Requires confirm_scripts."),
  confirm_scripts: confirmScripts,
  type: z.enum(["simple", "icmp", "tcp-conn", "http-get", "https-get", "dns"]).optional(),
  name: z.string().trim().min(1).optional(),
  dns_server: z.union([z.ipv4(), z.ipv6()]).optional(),
  record_type: z.enum(["A", "AAAA", "MX", "NS"]).optional(),
  http_host: z
    .string()
    .regex(/^[^\s/]+$/)
    .optional(),
  http_path: z
    .string()
    .regex(/^\/[^\s]*$/)
    .optional()
    .describe(
      "HTTP request path starting with /. Verified on the router and omitted from public readback. Do not include secrets.",
    ),
  sni: z
    .string()
    .regex(/^[^\s/:]+$/)
    .optional(),
  thr_fail_count: z.number().int().min(1).max(4294967295).optional(),
  thr_resolve_time: latency,
  http_codes: z
    .string()
    .trim()
    .refine(
      (value) =>
        value.split(",").every((part) => {
          const range = /^([1-5]\d{2})(?:-([1-5]\d{2}))?$/.exec(part.trim());
          return range !== null && (!range[2] || range[1] <= range[2]);
        }),
      "Expected codes or ascending ranges from 100 to 599.",
    )
    .describe("Comma-separated HTTP status codes or ranges, e.g. 200-299,304.")
    .optional(),
  check_certificate: z.boolean().optional(),
  certificate: z.string().trim().min(1).optional(),
  packet_count: z.number().int().min(1).max(1000).optional(),
  packet_interval: probeTime(
    20n * ms,
    probeMax,
    10n * ms,
    "Packet interval from 20ms to 71w2h27m52s950ms in 10ms steps.",
  ),
  packet_size: z
    .number()
    .int()
    .min(50)
    .max(65535)
    .optional()
    .describe("ICMP packet size in bytes. RouterOS 7.17.2 accepts 54..1400."),
  thr_loss_percent: z.number().min(0).max(100).multipleOf(0.1).optional(),
  thr_loss_count: z.number().int().min(0).max(4294967295).optional(),
  thr_avg: latency,
  thr_jitter: latency,
  thr_max: latency,
  thr_stdev: latency,
  startup_delay: probeTime(
    0n,
    3600n * second,
    second,
    "Startup delay from 0s to 1h in whole seconds.",
  ),
  start_delay: probeTime(0n, 3600n * second, 10n * ms, "Start delay from 0s to 1h in 10ms steps."),
  thr_http_time: latency,
  thr_tcp_conn_time: probeTime(
    0n,
    30n * second,
    1000n,
    "TCP connection threshold from 0s to 30s in whole microseconds.",
  ),
  early_failure_detection: z.boolean().optional(),
  early_success_detection: z.boolean().optional(),
  ignore_initial_up: z.boolean().optional(),
  ignore_initial_down: z.boolean().optional(),
  ttl: z.number().int().min(1).max(255).optional(),
  accept_icmp_time_exceeded: z.boolean().optional(),
};
type ProbeOptions = { [K in keyof typeof probeOptions]?: z.infer<(typeof probeOptions)[K]> };
function probeError(
  a: ProbeOptions & {
    host: string;
    new_host?: string;
    unset?: string[];
    port?: number;
  },
  version: Awaited<ReturnType<typeof routerOSVersion>>,
) {
  const legacy = version?.major === 6;
  const timers = legacy ? legacyProbeTimers : currentProbeTimers;
  for (const field of ["interval", "timeout"] as const) {
    const parsed = timers[field].safeParse(a[field]);
    if (!parsed.success) return `Error: Netwatch ${field}. ${parsed.error.issues[0]?.message}`;
  }
  if (legacy) {
    if (!isIP(a.host) || (a.new_host !== undefined && !isIP(a.new_host)))
      return "Error: Netwatch on RouterOS 6 requires IP addresses.";
    const supported = new Set(
      "host id new_host type interval timeout disabled up_script down_script comment confirm_scripts unset".split(
        " ",
      ),
    );
    const invalid = Object.entries(a).some(([k, v]) => v !== undefined && !supported.has(k));
    if (
      invalid ||
      (a.type && a.type !== "simple") ||
      a.unset?.some(
        (k) => !["up-script", "down-script", "comment"].includes(k.replaceAll("_", "-")),
      )
    )
      return "Error: RouterOS 6 only supports simple Netwatch probes. Set interval and timeout explicitly. Only comment and up/down scripts can be cleared.";
    return;
  }
  if (a.port !== undefined && !["tcp-conn", "http-get", "https-get"].includes(a.type ?? ""))
    return "Error: Netwatch port requires tcp-conn, http-get or https-get.";
  if (a.type === "dns") {
    const target = (a.new_host ?? a.host).split("@", 1)[0];
    if (!target || isIP(target) || /[:/\s]/.test(target))
      return "Error: A DNS probe requires a DNS name, optionally followed by @VRF.";
  }
  if (
    a.interval &&
    a.timeout &&
    routerOSDurationNanos(a.interval)! < routerOSDurationNanos(a.timeout)!
  )
    return "Error: Netwatch interval must be at least the timeout.";
  if ((a.dns_server || a.record_type || a.thr_resolve_time) && a.type !== "dns")
    return "Error: DNS settings require type=dns.";
  if (
    (a.http_codes || a.thr_http_time || a.http_host || a.http_path) &&
    a.type !== "http-get" &&
    a.type !== "https-get"
  )
    return "Error: HTTP settings require an HTTP probe type.";
  if (a.sni && a.type !== "https-get") return "Error: SNI requires type=https-get.";
  if ((a.certificate || a.check_certificate !== undefined) && a.type !== "https-get")
    return "Error: Certificate settings require type=https-get.";
  if (
    Object.keys(a).some(
      (k) =>
        /^(packet_|thr_(loss|avg|jitter|max|stdev)|early_|ttl|accept_icmp)/.test(k) &&
        a[k as keyof ProbeOptions] !== undefined,
    ) &&
    a.type !== "icmp"
  )
    return "Error: Packet settings require type=icmp.";
  if (a.thr_tcp_conn_time && a.type !== "tcp-conn")
    return "Error: TCP timing requires type=tcp-conn.";
  const early =
    a.early_failure_detection !== undefined ||
    a.early_success_detection !== undefined ||
    netwatchEarlyFields.some((k) => a.unset?.includes(k));
  const size = a.packet_size;
  if ((early || (size !== undefined && (size < 54 || size > 1400))) && isRouterOS7172(version))
    return early
      ? "Error: RouterOS 7.17.2 lacks early failure and success detection."
      : "Error: Netwatch packet-size must be 54..1400 bytes on RouterOS 7.17.2.";
  const newer = ["http_host", "http_path", "sni", "thr_fail_count", "thr_resolve_time"];
  if (
    newer.some((k) => a[k as keyof ProbeOptions] !== undefined) ||
    a.unset?.some((k) => newer.includes(k.replaceAll("-", "_")))
  ) {
    if (version && (version.major < 7 || (version.major === 7 && version.minor < 26)))
      return "Error: Selected Netwatch options require RouterOS 7.26 or later.";
  }
}
const resetHook = eventScriptName.or(z.literal("")).default("");
const probeReset = z
  .strictObject({
    ...probeOptions,
    host: z.string().trim().min(1),
    type: probeOptions.type.unwrap(),
    name: z.string().optional(),
    disabled: z.literal(true),
    port: portNumber().optional(),
    src_address: z.union([z.ipv4(), z.ipv6()]).optional(),
    comment: z.string().optional(),
    up_script: resetHook,
    down_script: resetHook,
    test_script: resetHook,
  })
  .omit({ confirm_scripts: true });

/** Keep the probe offline while replacing thresholds and binding reviewed event scripts. */
export async function prepareNetwatchReset(
  ctx: ToolContext,
  properties: Record<string, string | number | boolean>,
  confirmed?: boolean,
) {
  const result = probeReset.safeParse(
    Object.fromEntries(Object.entries(properties).map(([k, v]) => [k.replaceAll("-", "_"), v])),
  );
  if (!result.success) {
    const issue = result.error.issues[0]!;
    return `Error: Netwatch ${issue.path.join(".").replaceAll("_", "-")} — ${issue.message}. Supply host, type and disabled=true.`;
  }
  const a = result.data;
  const version = await routerOSVersion(ctx.device);
  if (version?.major === 6) return "Error: RouterOS 6 lacks Netwatch reset. Use update_netwatch.";
  if (a.type === "https-get" && (!a.check_certificate || !a.certificate))
    return "Error: Specify check-certificate=true and certificate (or none) for an HTTPS reset.";
  const hooks = {
    "up-script": a.up_script,
    "down-script": a.down_script,
    "test-script": a.test_script,
  };
  const error =
    probeError(a, version) ??
    (await eventScriptError(ctx, Object.values(hooks).filter(Boolean), confirmed, true));
  if (error) return error;
  if (a.http_codes) a.http_codes = a.http_codes.replace(/\s/g, "");
  for (const [k, v] of Object.entries(a)) properties[k.replaceAll("_", "-")] = v;
  return async (id: string) => {
    if (!(await eventScriptsMatch(ctx, "/tool netwatch", id, hooks)))
      return "Error: Netwatch script bindings unconfirmed. Verify the row before retrying.";
  };
}

function applyProbe(cmd: Cmd, a: ProbeOptions, legacy: boolean) {
  return cmd
    .opt("type", legacy ? undefined : a.type)
    .opt("name", a.name)
    .opt("test-script", a.test_script)
    .opt("dns-server", a.dns_server)
    .opt("record-type", a.record_type)
    .opt("http-codes", a.http_codes?.replace(/\s/g, ""))
    .opt("http-host", a.http_host)
    .opt("http-path", a.http_path)
    .opt("sni", a.sni)
    .opt("thr-fail-count", a.thr_fail_count)
    .opt("thr-resolve-time", a.thr_resolve_time)
    .bool("check-certificate", a.check_certificate)
    .opt("certificate", a.certificate)
    .opt("packet-count", a.packet_count)
    .opt("packet-interval", a.packet_interval)
    .opt("packet-size", a.packet_size)
    .opt("thr-loss-percent", a.thr_loss_percent)
    .opt("thr-loss-count", a.thr_loss_count)
    .opt("thr-avg", a.thr_avg)
    .opt("thr-jitter", a.thr_jitter)
    .opt("thr-max", a.thr_max)
    .opt("thr-stdev", a.thr_stdev)
    .opt("startup-delay", a.startup_delay)
    .opt("start-delay", a.start_delay)
    .opt("thr-http-time", a.thr_http_time)
    .opt("thr-tcp-conn-time", a.thr_tcp_conn_time)
    .bool("early-failure-detection", a.early_failure_detection)
    .bool("early-success-detection", a.early_success_detection)
    .bool("ignore-initial-up", a.ignore_initial_up)
    .bool("ignore-initial-down", a.ignore_initial_down)
    .opt("ttl", a.ttl)
    .bool("accept-icmp-time-exceeded", a.accept_icmp_time_exceeded);
}

// HTTP paths can contain query tokens. Compare on-device without returning the path.
function checkProbeHttp(check: Cmd, a: ProbeOptions) {
  if (a.http_path) check.raw("and").set("http-path", a.http_path);
  if (a.http_host) check.raw("and").set("http-host", a.http_host);
  if (a.sni) check.raw("and").set("sni", a.sni);
}
const probeTarget = {
  host: z.string().trim().min(1).describe("Exact current host as listed on the router"),
  id: rowId.optional().describe("Stable .id from list_netwatch. Required for duplicate hosts."),
};

async function probeId(a: { host: string; id?: string }, ctx: ToolContext) {
  const find = new Cmd("/tool netwatch find where").set("host", a.host);
  if (a.id) find.raw("and").set(".id", a.id);
  const raw = (
    await executeMikrotikCommand(new Cmd(":put").raw(`[${find.build()}]`).build(), ctx)
  ).trim();
  if (!raw) return "Error: Netwatch entry not found.";
  if (!rowId.safeParse(raw).success || (a.id && a.id.toLowerCase() !== raw.toLowerCase()))
    return "Error: Expected one Netwatch entry. Refresh list_netwatch and supply the matching ID.";
  return raw;
}

// Project on the device so script bodies never enter replies or traces.
async function readProbes(
  ctx: ToolContext,
  filter: { host?: string; id?: string; host_filter?: string },
  detail = true,
) {
  const version = await routerOSVersion(ctx.device);
  const modern = version && (version.major > 7 || (version.major === 7 && version.minor >= 26));
  const fields =
    version?.major === 6
      ? detail
        ? netwatchV6Fields.join(",")
        : "host,status,interval,timeout,disabled"
      : detail
        ? ["comment", ...tableQueryFields["/tool/netwatch"].split(",")]
            .filter(
              (field) =>
                (modern || !netwatch726Fields.includes(field)) &&
                !(isRouterOS7172(version) && netwatchEarlyFields.some((k) => k === field)),
            )
            .join(",")
        : "name,host,type,status,interval,timeout,disabled";
  const cmd = new Cmd(
    detail ? "/tool netwatch print detail show-ids" : "/tool netwatch print show-ids",
  );
  if (version?.major !== 6) cmd.set("proplist", fields);
  if (filter.host || filter.id || filter.host_filter) {
    cmd.raw("where");
    if (filter.host_filter) cmd.raw(`host~${quoted(filter.host_filter)}`);
    else {
      if (filter.host) cmd.set("host", filter.host);
      if (filter.host && filter.id) cmd.raw("and");
      cmd.opt(".id", filter.id);
    }
  }
  return executeMikrotikCommand(
    version?.major === 6 ? legacyPrint(cmd.build(), `.id,${fields}`) : cmd.build(),
    ctx,
  );
}

function torchAddress(schema: z.ZodType<string>, description: string) {
  return z
    .union([
      schema,
      z
        .string()
        .max(64)
        .regex(/^!/)
        .refine((v) => schema.safeParse(v.slice(1)).success),
    ])
    .optional()
    .describe(`${description} Prefix with ! to exclude.`);
}
const torchIPv4 = z.union([z.ipv4(), z.cidrv4()]);
const torchIPv6 = z.union([z.ipv6(), z.cidrv6()]);
const udpPacketSize = z
  .union([
    bandwidthPacketSize,
    z
      .string()
      .regex(/^[1-9]\d{1,4}-[1-9]\d{1,4}$/)
      .refine((value) => {
        const [min, max] = value.split("-").map(Number);
        return min >= 52 && min <= max && max <= 64000;
      }, "Expected an ordered range from 52 to 64000 bytes."),
  ])
  .optional()
  .describe(
    "Whole UDP/IP packet length in bytes, or a range such as 128-512. UDP only. Defaults to 1500.",
  );
function txBps(value: string | number) {
  return typeof value === "number" ? value : bandwidthRate(`${value}bps`);
}
const txLimit = z
  .union([
    bandwidthTxLimit,
    z
      .string()
      .max(16)
      .regex(/^[1-9]\d{0,11}[kKMG]?$/)
      .refine((v) => bandwidthTxLimit.safeParse(txBps(v)).success),
  ])
  .default(10_000_000);
const bandwidthInput = z.object({
  ...throughputOptions("bandwidth-test"),
  address: throughputAddress,
  duration: z.number().int().min(1).max(60).default(5).describe("Test duration in seconds."),
  direction: z.enum(["receive", "transmit", "both"]).default("receive"),
  protocol: BandwidthJobSchema.shape.protocol,
  local_udp_tx_size: udpPacketSize,
  remote_udp_tx_size: udpPacketSize,
  local_tx_speed: txLimit.describe(
    "Client transmit cap in bits/s, 1 to 100G. Accepts k, M or G suffixes. Default 10M.",
  ),
  remote_tx_speed: txLimit.describe(
    "Server transmit cap in bits/s, 1 to 100G. Accepts k, M or G suffixes. Default 10M.",
  ),
  connection_count: BandwidthJobSchema.shape.connectionCount.describe(
    "TCP connections or UDP streams. Defaults to one.",
  ),
  random_data: BandwidthJobSchema.shape.randomData.describe(
    "Use incompressible data at additional CPU cost.",
  ),
  interval: BandwidthJobSchema.shape.reportIntervalSeconds.describe(
    "Report interval in seconds with millisecond precision.",
  ),
  user: z
    .string()
    .min(1)
    .max(32)
    .optional()
    .describe("Server user with test and winbox permissions."),
  password: z.string().max(32).optional().describe("Password for the server user."),
});

const publicFields = {
  ip: z.union([z.ipv4(), z.ipv6()]),
  country: z.string().regex(/^[A-Za-z]{2}$/),
  country_code: z.string().regex(/^[A-Za-z]{2}$/),
  status: z.union([
    z.enum(["ok", "success", "fail", "error", "healthy", "up", "down"]),
    z.number().int().min(100).max(599),
  ]),
  success: z.boolean(),
  ok: z.boolean(),
  count: z.number().int().nonnegative(),
  code: z.number().int().min(100).max(599),
};
const jsonFields = z.array(z.object(publicFields).keyof()).min(1).max(8);

const transferFields = ["status", "downloaded", "uploaded", "total", "duration"] as const;
/** Keep transfer statistics separate from response bodies and headers. */
function transferColumns<T extends string>(fields: readonly T[]) {
  return z
    .array(z.enum(fields))
    .min(1)
    .max(fields.length)
    .refine((keys) => new Set(keys).size === keys.length, "Choose distinct transfer columns.")
    .optional()
    .describe(
      "Select transfer metadata. Size counters are rounded KiB. Saved files also report verified size_bytes.",
    );
}
const completeTransfer = z
  .literal(false)
  .optional()
  .describe("A confirmed transfer must wait for completion. Omit once.");

const fetchInput = z.object({
  without_paging: z.boolean().optional().describe("Disable console paging."),
  proplist: transferColumns([...transferFields, "code"]),
  as_value: z
    .boolean()
    .optional()
    .describe("Return transfer metadata as JSON. File saves include exact size_bytes."),
  once: z
    .boolean()
    .optional()
    .describe(
      "Read one progress snapshot. It may stop at connecting before the server receives a request. Omit for a completed check.",
    ),
  check_certificate: z
    .literal(true)
    .optional()
    .describe("HTTPS only. Certificate validation is always enabled."),
  http_max_redirect_count: z
    .literal(0)
    .optional()
    .describe("Follow no redirects. Check the final authorized endpoint directly."),
  json_fields: jsonFields
    .optional()
    .describe(
      "For an authorized public HTTPS GET only, select top-level diagnostic fields from JSON up to 32 KiB. No response body or scripts are returned.",
    ),
  url: z
    .url()
    .max(2048)
    .optional()
    .describe("HTTP or HTTPS endpoint without embedded credentials, query or fragment"),
  mode: z
    .enum(["http", "https"])
    .optional()
    .describe("Required with a separate address instead of a URL."),
  address: z
    .string()
    .min(1)
    .max(318)
    .regex(/^[^%\s]+$/)
    .optional()
    .describe(
      "Destination IP or hostname with optional @VRF. With url, use @VRF or an approved IP optionally followed by @VRF. Use bare IPv6 here.",
    ),
  port: portNumber("Destination port. Must match any explicit URL port.").optional(),
  host: z
    .hostname()
    .max(253)
    .optional()
    .describe(
      "Virtual host and HTTPS certificate name for a separate address. With a custom hostname in a VRF, use an IP@VRF destination.",
    ),
  src_path: z
    .string()
    .max(2048)
    .regex(/^\/[^?#\\\s]*$/)
    .optional()
    .describe(
      "Absolute remote path without query or fragment. Only with separate mode and address.",
    ),
  http_percent_encoding: z
    .boolean()
    .optional()
    .describe("Ask RouterOS to percent-encode the request path."),
  duration_seconds: z
    .number()
    .int()
    .min(1)
    .max(10)
    .default(10)
    .describe("Total transfer limit in seconds."),
  idle_timeout: z
    .union([z.number().int().min(1).max(604800), z.literal("none")])
    .default(5)
    .describe("Idle timeout in seconds or none. The total transfer limit still applies."),
  tls_version: tlsVersion.optional(),
  method: z.enum(["get", "head"]).default("get"),
  src_address: z
    .union([z.ipv4(), z.ipv6()])
    .optional()
    .describe("Local IPv4 or IPv6 source address."),
  ip_type: z
    .enum(["any", "ipv4", "ipv6"])
    .optional()
    .describe("Address family for DNS resolution."),
  http_version: z
    .enum(["http1_1", "http2", "http2-forced"])
    .optional()
    .describe("HTTP/2 requires x86, CHR or ARM64. Use http2-forced to disallow fallback."),
});
/** Require the independently verified server key on router-originated connections. */
export function sshHostChecks(host: string, fingerprint?: string) {
  // Trusted subnets exempt the peer even when the per-command ignore switch is off.
  const checks = [
    "([/ip ssh get known-hosts-validation]=true)",
    "([:len [/ip ssh get known-hosts-trusted-subnets]]=0)",
  ];
  if (fingerprint) {
    const pin = new Cmd("/ip ssh known-hosts find where").set("host", host);
    checks.push(
      `([:len [${pin.build()}]]=1)`,
      `([:len [${pin.raw("and").set("fingerprint", fingerprint).build()}]]=1)`,
    );
  }
  return checks;
}

export const ordinaryFile = dataPath.refine(
  (path) => !reservedFile.test(path) && !path.endsWith("."),
  "Expected an ordinary data file.",
);
const httpsRequest = fetchInput
  .pick({
    check_certificate: true,
    http_max_redirect_count: true,
    proplist: true,
    as_value: true,
    without_paging: true,
    duration_seconds: true,
    idle_timeout: true,
    tls_version: true,
    src_address: true,
    ip_type: true,
    http_version: true,
  })
  .extend({
    url: z
      .string()
      .url()
      .max(2048)
      .describe("Exact HTTPS URL including any custom port. No credentials, query or fragment."),
    address: fetchInput.shape.address.describe(
      "Optional approved destination IP, IP@VRF or @VRF. Include it in confirm_request.",
    ),
    method: z.enum(["get", "head", "post", "put", "patch", "delete"]),
    output: z
      .enum(["none", "file"])
      .optional()
      .describe("Default none. File output requires a new dst_path. Omit when using keep_result."),
    dst_path: ordinaryFile
      .optional()
      .describe(
        "Save the response at a new relative file path under an existing directory. Implies output=file. Check free space first.",
      ),
    keep_result: z
      .boolean()
      .optional()
      .describe(
        "Deprecated RouterOS alternative to output. True requires dst_path. Do not combine with output.",
      ),
    once: completeTransfer,
    confirm_request: z
      .string()
      .max(2650)
      .describe(
        "Repeat uppercase method, exact URL and optional address separated by spaces. To save a file append file and the exact dst_path, e.g. GET https://example.org/status file reports/status.txt",
      ),
    http_data: z
      .string()
      .max(65536)
      .refine(
        (v) => !v.includes("\0") && Buffer.byteLength(v) <= 65536,
        "Use up to 64 KiB of UTF-8 text without NUL.",
      )
      .optional()
      .describe(
        "Request body for POST, PUT or PATCH. RouterOS defaults to application/x-www-form-urlencoded.",
      ),
    http_content_encoding: z
      .enum(["gzip", "deflate"])
      .optional()
      .describe("Compress the supplied non-empty POST or PUT body."),
    http_header_field: z
      .array(
        z.strictObject({
          name: z.enum([
            "Accept",
            "Accept-Language",
            "Cache-Control",
            "Content-Type",
            "Content-Language",
            "If-Match",
            "If-None-Match",
            "If-Modified-Since",
            "If-Unmodified-Since",
            "Idempotency-Key",
            "X-Request-ID",
          ]),
          value: z
            .string()
            .min(1)
            .max(2048)
            .regex(/^[\x20-\x5B\x5D-\x7E]+$/),
        }),
      )
      .min(1)
      .max(11)
      .optional()
      .describe(
        "Distinct request headers. Use printable ASCII without backslashes. Commas are escaped automatically.",
      ),
    certificate: z
      .string()
      .min(1)
      .max(255)
      .regex(/^\P{Cc}+$/u)
      .optional()
      .describe(
        "Name of a valid installed client certificate with private key for mutual TLS. Server verification remains on.",
      ),
    http_auth_scheme: z
      .enum(["basic", "digest"])
      .optional()
      .describe(
        "Supply together with user and password. Basic sends credentials on the first request.",
      ),
    user: z
      .string()
      .min(1)
      .max(255)
      .regex(/^[^:\p{Cc}]+$/u)
      .optional(),
    password: z
      .string()
      .min(1)
      .max(1024)
      .regex(/^\P{Cc}+$/u)
      .optional(),
  });

function requestError(a: z.infer<typeof httpsRequest>, url: URL) {
  if (url.protocol !== "https:") return "Use HTTPS for requests with data or authentication.";
  // Avoid applying an authenticated change to a path shortened by URL normalization.
  const path = a.url.slice(a.url.indexOf("://") + 3).replace(/^[^/]*/, "") || "/";
  if (path !== url.pathname)
    return "Use the final, percent-encoded HTTPS path without dot segments.";
  if (a.output !== undefined && a.keep_result !== undefined)
    return "Use output or keep_result, never both.";
  if (a.dst_path && (a.output === "none" || a.keep_result === false || a.method === "head"))
    return "A response file requires a body-capable method and file output.";
  if (!a.dst_path && (a.output === "file" || a.keep_result))
    return "Supply a new dst_path for file output.";
  const target = [a.method.toUpperCase(), a.url, a.address, a.dst_path && "file", a.dst_path]
    .filter(Boolean)
    .join(" ");
  if (a.confirm_request !== target)
    return "Confirm the method, URL, any destination address and file path.";
  if (a.http_data !== undefined && !["post", "put", "patch"].includes(a.method))
    return "http_data requires POST, PUT or PATCH.";
  if (a.http_content_encoding && (!a.http_data || !["post", "put"].includes(a.method)))
    return "Compression requires a non-empty POST or PUT body.";
  const auth = [a.user, a.password, a.http_auth_scheme];
  if (auth.some(Boolean) && !auth.every(Boolean))
    return "Supply user, password and http_auth_scheme together.";
  if (
    a.http_header_field &&
    new Set(a.http_header_field.map((h) => h.name)).size !== a.http_header_field.length
  )
    return "Supply each header only once.";
}

async function applyHttpsRequest(cmd: Cmd, a: z.infer<typeof httpsRequest>, ctx: ToolContext) {
  if (a.certificate) {
    const find = new Cmd("/certificate print count-only where")
      .set("name", a.certificate)
      .raw("and private-key=yes and !expired and !revoked");
    if ((await executeMikrotikCommand(find.build(), ctx)).trim() !== "1")
      return "Error: Expected one valid installed certificate with a private key.";
    cmd.set("certificate", a.certificate);
  }
  if (a.http_header_field) {
    // RouterOS splits on commas after the console has unescaped the string.
    const headers = a.http_header_field
      .map((h) => `${h.name}:${h.value.replaceAll(",", "\\,")}`)
      .join(",");
    cmd.set("http-header-field", headers);
  }
  if (a.http_data !== undefined) cmd.raw(`http-data=${quoted(a.http_data)}`);
  cmd
    .opt("http-content-encoding", a.http_content_encoding)
    .opt("http-auth-scheme", a.http_auth_scheme);
  if (a.user && a.password) cmd.raw(`user=${quoted(a.user)}`).raw(`password=${quoted(a.password)}`);
}

const fetchMetadata = z.object({
  status: z.literal("finished"),
  code: z.number().int().min(200).max(299),
  downloaded: z.number().int().nonnegative().optional(),
  uploaded: z.number().int().nonnegative().optional(),
  total: z.number().int().nonnegative().optional(),
  duration: z
    .string()
    .regex(/^[0-9:.]+$/)
    .optional(),
});

const fileMetadata = fetchMetadata.partial({ code: true });
const fetchProgress = fileMetadata.extend({
  status: z.enum(["none", "connecting", "requesting", "downloading", "uploading"]),
});

/** Project only public counters after checking completion and any file promotion. */
function transferReceipt(
  meta: z.infer<typeof fileMetadata> | z.infer<typeof fetchProgress>,
  columns: string[] | undefined,
  structured: boolean,
  bytes?: number,
) {
  const selected = columns
    ? Object.fromEntries(Object.entries(meta).filter(([key]) => columns.includes(key)))
    : meta;
  const receipt = bytes === undefined ? selected : { ...selected, size_bytes: bytes };
  if (structured) return JSON.stringify(receipt);
  return (
    Object.entries(receipt)
      .map(
        ([k, v]) =>
          `${k}: ${String(v)}${["downloaded", "uploaded", "total"].includes(k) ? "KiB" : ""}`,
      )
      .join("\n") || "Transfer finished. No selected counters were returned."
  );
}

/** A progress sample is only valid for a check without credentials or a file destination. */
async function fetchResult(
  cmd: Cmd,
  ctx: ToolContext,
  {
    path,
    structured,
    fileGuard,
    proplist,
    once,
  }: {
    path?: string;
    structured: boolean;
    fileGuard?: string;
    proplist?: string[];
    once?: boolean;
  },
) {
  // Even a single requested counter must not hide a partial transfer or an HTTP error.
  if (proplist)
    cmd.set(
      "proplist",
      [...new Set([...proplist, "status", ...(fileGuard ? [] : ["code"])])].join(","),
    );
  if (once) cmd.raw("once");
  const parent = path?.slice(0, path.lastIndexOf("/") + 1) ?? "";
  const temp = path ? `${parent}fetch-${crypto.randomUUID()}.part` : undefined;
  const target = new Cmd("/file find where").opt("name", path).build();
  const staged = new Cmd("/file find where").opt("name", temp).build();
  if (temp && !dataPath.safeParse(temp).success)
    return "Error: The destination directory path is too long for a temporary file.";
  if (temp) cmd.set("dst-path", temp);
  const request = cmd.raw("as-value").jsonResult(true);
  const transfer = new Cmd(":if (");
  if (fileGuard) transfer.raw(fileGuard).raw(path ? "and" : undefined);
  if (path) {
    if (parent) {
      const dir = new Cmd("/file find where")
        .set("name", parent.slice(0, -1))
        .raw("and (type=directory or type=disk)");
      transfer.raw(`([:len [${dir.build()}]]=1) and`);
    }
    transfer.raw(`([:len [${target}]]=0) and ([:len [${staged}]]=0)`);
  }
  const guarded = path || fileGuard;
  if (guarded) transfer.raw(") do={").raw(request).raw('} else={ :put "occupied" }');
  const uncertain = path
    ? `Error: Download unconfirmed. Inspect the destination and ${temp!.slice(parent.length)} in the same directory before retrying.`
    : fileGuard
      ? "Error: Upload unconfirmed. Check the remote file before retrying."
      : "Error: HTTP request unconfirmed. Verify the destination before retrying.";
  try {
    const raw = (
      await executeMikrotikCommand(guarded ? transfer.build() : request, ctx, { maxMs: 15000 })
    ).trim();
    if (fileGuard && raw === "occupied")
      return "Error: Check the file path, source size and any required SSH pin and host validation settings. No transfer started.";
    if (path && raw === "occupied")
      return "Error: Expected an existing parent and unused file path. No request sent.";
    const data: unknown = JSON.parse(raw);
    if (once) {
      const progress = fetchProgress.safeParse(data);
      if (progress.success) return transferReceipt(progress.data, proplist, structured);
    }
    const meta = (fileGuard ? fileMetadata : fetchMetadata).parse(data);
    if (!path) return transferReceipt(meta, proplist, structured);
    // Fetch can overwrite a destination created during the request. Rename only
    // a finished sibling transfer and verify exact bytes, not rounded KiB.
    const save = new Cmd(":do { :local incoming")
      .raw(`[${staged} and type!=directory and type!=disk];`)
      .raw(`:if (([:len $incoming]=1) and ([:len [${target}]]=0)) do={`)
      .raw(":local bytes [/file get $incoming size]; /file set numbers=$incoming")
      .set("name", path)
      .raw(`; :if (([:len [${target} and size=$bytes and type!=directory and type!=disk]]=1)`)
      .raw(`and ([:len [${staged}]]=0)) do={ :put $bytes } } }`);
    const bytes = (await executeMikrotikCommand(save.build(), ctx)).trim();
    if (!/^\d+$/.test(bytes) || !Number.isSafeInteger(Number(bytes))) return uncertain;
    return structured || proplist
      ? transferReceipt(meta, proplist, structured, Number(bytes))
      : `HTTPS ${meta.code} finished. Saved and verified ${bytes} bytes at the confirmed destination.`;
  } catch {
    return uncertain;
  }
}

async function fetchFields(cmd: Cmd, fields: z.infer<typeof jsonFields>, ctx: ToolContext) {
  const keys = fields.map((key) => quoted(key)).join(";");
  const script = new Cmd(":do { :local reply")
    .raw(`[${cmd.raw("as-value").build()}];`)
    .raw(
      ':if ((($reply->"status")!="finished") || ([:tonum ($reply->"code")]<200) || ([:tonum ($reply->"code")]>=300) || ([:len ($reply->"data")]>32768)) do={ :error "invalid" };',
    )
    .raw(
      ':local obj [:deserialize from=json options=json.no-string-conversion value=($reply->"data")]; :local selected [:toarray ""];',
    )
    .raw(
      `:foreach k in={${keys}} do={ :local v ($obj->$k); :if (([:typeof $v]="array") || ([:len [:tostr $v]]>64)) do={ :error "invalid" }; :set ($selected->$k) $v };`,
    )
    .raw(
      ':put [:serialize to=json options=json.no-string-conversion value=$selected] } on-error={ :put "failed" }',
    );
  try {
    const raw = await executeMikrotikCommand(script.build(), ctx, { maxMs: 15000 });
    const data = z.record(z.string(), z.unknown()).parse(JSON.parse(raw));
    return JSON.stringify(
      Object.fromEntries(fields.map((key) => [key, publicFields[key].parse(data[key])])),
    );
  } catch {
    return "Error: Could not verify requested public JSON fields. Check HTTPS, HTTP status, response size, field types and RouterOS JSON support.";
  }
}

async function fetchFromRouter(
  a: z.infer<typeof fetchInput> | z.infer<typeof httpsRequest>,
  ctx: ToolContext,
) {
  const advanced = "confirm_request" in a;
  const probe = advanced ? undefined : a;
  const url = a.url ? new URL(a.url) : undefined;
  if (advanced && url) {
    const error = requestError(a, url);
    if (error) return `Error: ${error}`;
  }
  const [address = "", vrf, extra] = a.address?.split("@") ?? [];
  if (extra !== undefined || (vrf !== undefined && !/^[A-Za-z0-9_.-]{1,63}$/.test(vrf)))
    return "Error: Expected a single @VRF suffix in address.";
  const ip = isIP(address);
  const urlFamily = isIP(url?.hostname.replace(/^\[|\]$/g, "") ?? "");
  if (url && a.url) {
    const authority = /^https?:\/\/([^/?#]+)/i.exec(a.url)?.[1];
    if (!authority || authority.includes("@") || /[\s\\?#]/.test(a.url) || url.port === "0")
      return "Error: Expected a plain HTTP(S) endpoint without credentials, query or fragment.";
    const port = /:(\d+)$/.exec(authority)?.[1];
    if (port && probe?.port && Number(port) !== probe?.port)
      return "Error: Conflicting URL and destination ports.";
    if (probe?.src_path || probe?.host || (probe?.mode && `${probe?.mode}:` !== url.protocol))
      return "Error: Use the URL for the host, path and protocol.";
    // URL.hostname canonicalizes IPv6 and includes the brackets.
    const pinnedHost = ip === 6 ? new URL(`http://[${address}]`).hostname : address;
    if (address && (!ip || (urlFamily && pinnedHost !== url.hostname)))
      return "Error: With a URL use @VRF or an IP consistent with the URL destination.";
  } else if (
    !probe?.mode ||
    !address ||
    (!ip && (/^[0-9.]+$/.test(address) || !z.hostname().safeParse(address).success))
  ) {
    return "Error: Provide a URL or mode and destination address.";
  }
  const https = url ? url.protocol === "https:" : probe?.mode === "https";
  if (a.check_certificate && !https) return "Error: check_certificate requires HTTPS.";
  if (probe?.json_fields && (a.once || a.proplist || a.as_value === false))
    return "Error: json_fields requires a complete JSON response. Omit once, proplist and as_value=false.";
  if (a.once && a.proplist && !a.proplist.includes("status"))
    return "Error: Include status in proplist for a progress snapshot.";
  if (probe?.json_fields && (!https || a.method !== "get" || !url))
    return "Error: json_fields requires an HTTPS URL and GET.";
  if (a.tls_version && !https) return "Error: tls_version requires HTTPS.";
  // CHR 7.25 resolves hostname@vrf as one DNS name. Keep the DNS name in url.
  const dnsVrf = !url && !ip && vrf;
  if (dnsVrf && probe?.host && probe?.host.toLowerCase() !== address.toLowerCase())
    return "Error: Use IP@VRF with a separate virtual host.";
  // 7.26rc4 rejects a separate src-path as a conflicting URI path, even without url.
  const authority = probe?.host ?? (ip === 6 ? `[${address}]` : address);
  const endpoint = url?.href ?? `${probe?.mode}://${authority}${probe?.src_path ?? "/"}`;
  const destination = ip || urlFamily;
  const source = a.src_address ? isIP(a.src_address) : 0;
  const family = a.ip_type === "ipv4" ? 4 : a.ip_type === "ipv6" ? 6 : 0;
  if (new Set([source, destination, family].filter(Boolean)).size > 1)
    return "Error: Source, destination and ip_type must use the same address family.";
  const tlsError = await tlsVersionError(ctx, a.tls_version, "fetch");
  if (tlsError) return tlsError;
  const cmd = new Cmd("/tool fetch")
    .opt("url", endpoint)
    .opt("mode", probe?.mode)
    .opt("address", dnsVrf ? `@${vrf}` : url || ip || probe?.host ? a.address : undefined)
    .opt("port", probe?.port)
    .bool("http-percent-encoding", probe?.http_percent_encoding)
    .set("http-method", a.method)
    .set("http-max-redirect-count", 0)
    .set("duration", `${a.duration_seconds}s`)
    .set("idle-timeout", a.idle_timeout === "none" ? "none" : `${a.idle_timeout}s`)
    .opt(
      "output",
      advanced && a.keep_result !== undefined
        ? undefined
        : advanced && a.dst_path
          ? "file"
          : probe?.json_fields
            ? "user"
            : "none",
    )
    .bool("keep-result", advanced ? a.keep_result : undefined)
    .opt("src-address", a.src_address)
    .opt("ip-type", a.ip_type)
    .opt("http-version", a.http_version)
    .switch("without-paging", a.without_paging || undefined);
  if (https) cmd.set("check-certificate", "yes").opt("tls-version", a.tls_version);
  if (probe?.json_fields) return fetchFields(cmd, probe.json_fields, ctx);
  let result: string;
  try {
    if (advanced) {
      const error = await applyHttpsRequest(cmd, a, ctx);
      if (error) return error;
    }
    const path = advanced ? a.dst_path : undefined;
    if (path || a.as_value || a.proplist || a.once)
      return fetchResult(cmd, ctx, {
        path,
        structured: a.as_value === true,
        proplist: a.proplist,
        once: a.once,
      });
    result = flattenLiveOutput(await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 15000 }));
  } catch {
    return advanced
      ? "Error: HTTPS request unconfirmed. Verify the destination before retrying."
      : "Error: HTTP transfer failed. Check connectivity, endpoint settings and certificate trust.";
  }
  const status = result.match(/^[ \t]*status:.*$/gim)?.at(-1);
  if (looksLikeError(result) || !status || !/^\s*status:\s*finished\s*$/i.test(status))
    return advanced
      ? "Error: HTTPS request unconfirmed. Verify the destination before retrying."
      : "Error: RouterOS did not confirm a completed HTTP transfer.";
  const code = result
    .match(/^[ \t]*code:[ \t]*\d{3}[ \t]*$/gim)
    ?.at(-1)
    ?.trim()
    .slice(-3);
  if (code && !code.startsWith("2")) return `Error: Endpoint returned HTTP ${code}.`;
  return result
    .split(/\r?\n/)
    .filter((line) =>
      /^\s*(?:status:\s*finished|(?:downloaded|total|duration|uploaded):\s*[\d.]+[a-z\d.: ]*|code:\s*\d{3})\s*$/i.test(
        line,
      ),
    )
    .join("\n");
}

const torchPing = z.strictObject({
  device: z.string().trim().min(1),
  address: z.union([z.ipv4(), z.ipv6()]),
  count: z.number().int().min(1).max(5).default(3),
});

// Time the markers emitted by the routers, excluding SSH connection setup.
async function sampleWithPing(
  command: string,
  duration: number,
  probe: z.infer<typeof torchPing>,
  ctx: ToolContext,
) {
  const local = resolveDeviceName(ctx.device);
  const remote = resolveDeviceName(probe.device);
  if (local === remote) throw new Error("Choose a different router for the ping.");
  assertDeviceAccess([local], "torch_interface", "READ");
  assertDeviceAccess([remote], "ping", "READ");
  if (ctx.tools && !ctx.tools.shape("ping")) throw new Error("Ping is unavailable.");
  if ([local, remote].some((d) => isMacTelnetDevice(getDevice(d))))
    throw new Error("Coordinated samples require SSH.");
  const cancel = new AbortController();
  const signal = ctx.signal ? AbortSignal.any([ctx.signal, cancel.signal]) : cancel.signal;
  signal.throwIfAborted();
  const timer = setTimeout(() => cancel.abort(), (duration + 15) * 1000);
  const origin = performance.now();
  const elapsed = () => Math.round(performance.now() - origin);
  async function measure(device: string, cmd: string, onStart?: () => void) {
    let startMs: number | undefined, endMs: number | undefined;
    let pending = "";
    const raw = await executeMikrotikCommand(
      `:put "MCP_BEGIN"; ${cmd}; :put "MCP_END"`,
      { ...ctx, device, sshOnly: true },
      {
        signal,
        maxMs: (duration + 5) * 1000,
        onData(chunk) {
          pending = pending + chunk;
          if (startMs === undefined && pending.includes("MCP_BEGIN")) {
            startMs = elapsed();
            if (!signal.aborted) onStart?.();
          }
          if (pending.includes("MCP_END")) endMs ??= elapsed();
          pending = pending.slice(-9);
        },
      },
    ).catch(() => undefined);
    const output =
      raw === undefined
        ? ""
        : flattenLiveOutput(raw.replace(/^MCP_(?:BEGIN|END)\r?$/gm, "")).trim();
    const complete =
      startMs !== undefined && endMs !== undefined && raw !== undefined && !looksLikeError(output);
    return { device, startMs, endMs, complete, output };
  }
  let pingRun: ReturnType<typeof measure> | undefined;
  try {
    const torch = await measure(local, command, () => {
      const ping = new Cmd(`/ping ${quoteValue(probe.address)}`)
        .set("count", probe.count)
        .set("interval", "250ms");
      pingRun = measure(remote, ping.build());
    });
    if (!torch.complete) cancel.abort();
    const ping = await pingRun;
    const complete = torch.complete && ping?.complete && !signal.aborted;
    const overlapMs = complete
      ? Math.max(0, Math.min(torch.endMs!, ping.endMs!) - Math.max(torch.startMs!, ping.startMs!))
      : null;
    const status = !complete ? "incomplete" : overlapMs ? "overlap" : "missed";
    return {
      text: JSON.stringify({ torch, ping: ping ?? null, overlapMs, status }),
      isError: !complete,
    };
  } finally {
    clearTimeout(timer);
    cancel.abort();
  }
}

export const networkToolTools: ToolModule = [
  defineTool({
    name: "torch_interface",
    title: "Sample Interface Traffic with Torch",
    annotations: READ,
    description:
      "Run a bounded RouterOS Torch sample on one interface. Optionally supply ping to probe from a second SSH router during the sample. Reports observed start/end offsets in ms and overlap, missed or incomplete. Overlap does not prove packet capture. Shows live flow addresses, ports and rates. " +
      "Torch suspends FastTrack and IP fast path during sampling. Hardware-offloaded flows may be absent. Use mac_protocol to restrict the address family. A port filter alone still shows flows without ports.",
    inputSchema: {
      interface: z.string().min(1),
      ping: torchPing
        .optional()
        .describe(
          "Bounded ICMP probe from another authorized SSH device, started after the Torch command begins.",
        ),
      ip_protocol: z
        .union([trafficIpProtocol, z.number().int().min(0).max(255)])
        .optional()
        .describe("IP protocol name, number or any."),
      port: z
        .union([z.number().int().min(1).max(65535), trafficPortName])
        .optional()
        .describe("One port on either end of a flow, RouterOS service name or any."),
      src_address: torchAddress(torchIPv4, "Far-side IPv4 host or prefix."),
      dst_address: torchAddress(torchIPv4, "Other end of the IPv4 flow, host or prefix."),
      src_address6: torchAddress(torchIPv6, "Far-side IPv6 host or prefix."),
      dst_address6: torchAddress(torchIPv6, "Other end of the IPv6 flow, host or prefix."),
      mac_protocol: z
        .union([trafficMacProtocol, z.number().int().min(1536).max(65535)])
        .optional()
        .describe(
          "MAC protocol name or decimal EtherType. Use ip for IPv4, ipv6 for IPv6 or any for both.",
        ),
      vlan_id: z
        .union([z.number().int().min(0).max(4095), z.literal("any")])
        .optional()
        .describe("Match a tag on the parent interface. VLAN interfaces receive untagged frames."),
      dscp: z.union([z.number().int().min(0).max(63), z.literal("any")]).optional(),
      cpu: z
        .union([z.literal("any"), z.number().int().min(0).max(999)])
        .optional()
        .describe(
          "Use any to group by CPU. Numeric values also showed other cores on CHR 7.26rc4.",
        ),
      duration_seconds: z.number().int().min(1).max(15).default(5),
      freeze_frame_interval: z
        .number()
        .min(0.02)
        .max(30)
        .multipleOf(0.001)
        .optional()
        .describe(
          "Seconds between updates, shorter than duration_seconds. Defaults to 0.5 for a one-second sample.",
        ),
      proplist: z
        .array(
          z.enum(
            "cpu dscp dst-address dst-port ip-protocol mac-protocol rx rx-packets src-address src-port tx tx-packets vlan-id".split(
              " ",
            ),
          ),
        )
        .min(1)
        .max(13)
        .optional()
        .describe("Limit output to selected columns."),
      as_value: z
        .boolean()
        .optional()
        .describe("Return the final sample as JSON on RouterOS with :serialize support."),
      without_paging: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const mac = a.mac_protocol;
      const both = mac === undefined || mac === "any";
      const ipv4 = both || mac === "ip" || mac === 0x0800;
      const ipv6 = both || mac === "ipv6" || mac === 0x86dd;
      const ip = ipv4 || ipv6;
      const icmp = a.ip_protocol === "icmp" || a.ip_protocol === 1;
      const icmp6 = a.ip_protocol === "icmpv6" || a.ip_protocol === 58;
      if (
        (!ipv4 && (a.src_address || a.dst_address || icmp)) ||
        (!ipv6 && (a.src_address6 || a.dst_address6 || icmp6))
      )
        throw new Error("Address family conflicts with mac_protocol.");
      if (!ip && (a.ip_protocol !== undefined || a.port !== undefined || a.dscp !== undefined))
        throw new Error("IP protocol, port and DSCP require IP traffic.");
      if ((icmp || icmp6) && a.port !== undefined && a.port !== "any")
        throw new Error("ICMP does not use ports. Select TCP or UDP to filter by port.");
      const interval = a.freeze_frame_interval ?? (a.duration_seconds === 1 ? 0.5 : undefined);
      if (interval !== undefined && interval >= a.duration_seconds)
        throw new Error("Frame interval must be shorter than the sampling duration.");
      const cmd = new Cmd("/tool torch")
        .set("interface", a.interface)
        .set("duration", `${a.duration_seconds}s`)
        .opt("ip-protocol", a.ip_protocol)
        .opt("port", a.port)
        .opt("src-address", a.src_address)
        .opt("dst-address", a.dst_address)
        .opt("src-address6", a.src_address6)
        .opt("dst-address6", a.dst_address6)
        .opt("mac-protocol", mac)
        .opt("vlan-id", a.vlan_id)
        .opt("dscp", a.dscp)
        .opt("cpu", a.cpu)
        .opt(
          "freeze-frame-interval",
          interval === undefined ? undefined : `${Math.round(interval * 1000)}ms`,
        )
        .opt("proplist", a.proplist?.join(","))
        .switch("without-paging", a.without_paging || undefined);
      // Torch enables both families by default and rejects incompatible classifiers.
      if (!ipv4) cmd.switch("src-address", false).switch("dst-address", false);
      if (!ipv6) cmd.switch("src-address6", false).switch("dst-address6", false);
      if (!ip) cmd.switch("ip-protocol", false).switch("port", false).switch("dscp", false);
      const command = a.as_value
        ? `:put [:serialize to=json options=json.no-string-conversion value=[${cmd.build()} as-value]]`
        : cmd.build();
      if (a.ping) return sampleWithPing(command, a.duration_seconds, a.ping, ctx);
      const raw = await executeMikrotikCommand(command, ctx, {
        maxMs: (a.duration_seconds + 5) * 1000,
      });
      if (looksLikeError(raw)) return { text: raw, isError: true };
      return flattenLiveOutput(raw) || "Torch returned no flow data during this sample.";
    },
  }),
  defineTool({
    name: "ping",
    title: "Ping Host via Router",
    annotations: READ,
    description:
      "Test reachability from the router with ICMP, ARP, IPv6 Neighbor Discovery or MAC ping. A MAC target without an interface probes every interface. " +
      "Output is a single bounded run of `count` packets (1–100, default 4); it does not stream continuously. " +
      "A run is kept under 40 seconds, because hosts drop a tool call near 60 seconds ('No result received'): " +
      "with no `interval`, a long run sends its packets closer together and says so; an `interval` that makes the run longer is refused. " +
      "Optional `interface` pins egress to a specific interface; `src_address` sets the source IP for the probe. " +
      "Returns packet statistics (sent/received/loss/RTT) or a failure message if unreachable. " +
      "For hop-by-hop path discovery use `traceroute`; for throughput measurement use `bandwidth_test`.",
    inputSchema: {
      vrf: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe(
          "Exact VRF name or use @vrf on the destination. Maps to routing-table on RouterOS 6.",
        ),
      ttl: z.number().int().min(1).max(255).optional(),
      dscp: z.number().int().min(0).max(63).optional(),
      arp_ping: z
        .boolean()
        .optional()
        .describe("Use ARP on the local IPv4 subnet. Requires an interface."),
      nd_ping: z
        .boolean()
        .optional()
        .describe(
          "Use Neighbor Discovery for an on-link IPv6 destination. Requires an interface and nd-ping support.",
        ),

      ...probeOutput(pingFields),
      address: z
        .string()
        .trim()
        .min(1)
        .describe(
          "IPv4, IPv6, DNS name or MAC. Use %interface to select a link, for example fe80::1%ether2 or 02:00:00:00:00:05%bridge. Optional @vrf.",
        ),
      count: z
        .number()
        .int()
        .min(1)
        .max(100)
        .default(4)
        .describe("Number of echo requests (1-100)"),
      interface: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe(
          "Exact outgoing interface. Required for ARP, ND and IPv6 link-local targets unless supplied with %interface.",
        ),
      src_address: z.union([z.ipv4(), z.ipv6()]).optional().describe("Source IP to ping from"),
      size: z.number().int().min(28).max(65535).optional().describe("Packet size in bytes"),
      do_not_fragment: z
        .boolean()
        .optional()
        .describe("Set IPv4 Don't Fragment (DF) flag for Path MTU discovery (e.g. size=1472)"),
      interval: probeTime(
        10n * ms,
        5n * second,
        ms,
        "Time between packets in whole milliseconds from 10ms to 5s. Default 1s.",
      ),
    },
    async handler(a, ctx) {
      if (a.arp_ping && a.nd_ping) return "Error: Choose either ARP or ND ping.";
      const target = resolveProbeTarget(a.address, a);
      if (typeof target === "string") return target;
      const { host, iface, vrf, family } = target;
      if ((a.arp_ping || a.nd_ping) && !iface)
        return "Error: ARP and ND ping require an outgoing interface.";
      if ((a.arp_ping || a.nd_ping) && adapterMac.safeParse(host).success)
        return "Error: Omit ARP and ND for MAC ping.";
      if (a.arp_ping && family === 6) return "Error: ARP ping needs an IPv4 destination.";
      if (a.nd_ping && family === 4) return "Error: ND ping needs an IPv6 destination.";

      ctx.info(`Pinging ${a.address} (count=${a.count})`);
      const asked = a.interval ? Number(routerOSDurationNanos(a.interval)) / 1e6 : undefined;
      if (asked !== undefined && asked < 10) return "Not run: interval must be 10ms or more.";
      if (asked !== undefined && a.count * asked > PING_BUDGET_MS)
        return (
          `Not run: ${a.count} packets every ${a.interval} take ${Math.ceil((a.count * asked) / 1000)} s. ` +
          `A run must end within ${PING_BUDGET_MS / 1000} s, or the host drops the call before the result arrives. ` +
          `Use count ${Math.floor(PING_BUDGET_MS / asked)} or less, or interval ${Math.floor(PING_BUDGET_MS / a.count)}ms or less.`
        );
      // No interval given and the default 1 s is too slow for this count: send the packets closer together.
      const fitted =
        asked === undefined && a.count * 1000 > PING_BUDGET_MS
          ? Math.floor(PING_BUDGET_MS / a.count)
          : undefined;
      // Output-only requests must not turn a bounded ping into a capability probe.
      const version =
        vrf || a.nd_ping || a.do_not_fragment === false
          ? await routerOSVersion(ctx.device)
          : peekCapabilities(ctx.device)?.version;
      const v6 = version?.major === 6;
      if (v6 && (a.proplist || a.as_value || a.without_paging))
        return "Error: RouterOS 6 ping requires plain output. Omit proplist, as_value and without_paging.";
      if (a.nd_ping && version && (v6 || (version.major === 7 && version.minor < 25))) {
        if (
          v6 ||
          version.minor <= 17 ||
          !(await inspectArguments("/tool/ping", ctx))?.has("nd-ping")
        )
          return "Error: This RouterOS version does not advertise nd-ping.";
      }
      const cmd = new Cmd(`/ping ${quoteValue(host)}`)
        .set("count", a.count)
        .opt(v6 ? "routing-table" : "vrf", vrf)
        .opt("ttl", a.ttl)
        .opt("dscp", a.dscp)
        .bool("arp-ping", a.arp_ping)
        .flag("nd-ping", a.nd_ping)
        .opt(
          "interval",
          fitted !== undefined ? `${fitted}ms` : asked !== undefined ? `${asked}ms` : undefined,
        )
        .opt("interface", iface)
        .opt("src-address", a.src_address)
        .opt("size", a.size)
        .switch("do-not-fragment", v6 ? a.do_not_fragment || undefined : a.do_not_fragment)
        .opt("proplist", a.proplist?.join(","))
        .switch("without-paging", a.without_paging || undefined);
      // Cap the read so an unreachable host can't hang, and never wait past the host's own limit.
      const result = flattenLiveOutput(
        await executeMikrotikCommand(
          scopedProbe(a.as_value ? pingJSON(cmd) : cmd.build(), iface, vrf, v6),
          ctx,
          {
            maxMs: Math.min(a.count * Math.max(1500, asked ?? 0) + 6000, PING_BUDGET_MS + 8000),
          },
        ),
      );
      if (looksLikeError(result)) return `Failed to ping ${a.address}: ${result}`;
      if (isEmpty(result)) return `No response from ${a.address}.`;
      const note =
        fitted !== undefined
          ? `\n\nNote: ${a.count} packets at the default 1 s take longer than ${PING_BUDGET_MS / 1000} s, so they were sent every ${fitted}ms. Give \`interval\` to choose the spacing.`
          : "";
      const output = a.as_value
        ? monitorJSON(result, a.proplist ?? [".id", ...pingFields], "", "sparse-table")
        : result;
      return output
        ? `PING ${a.address}:\n\n${output}${note}`
        : "Error: Invalid ping JSON response.";
    },
  }),

  defineTool({
    name: "traceroute",
    title: "Traceroute to Host",
    annotations: READ,
    description:
      "Traces the network path to a target host hop by hop (`/tool traceroute`) — use to diagnose routing problems or identify where packets are dropped between the router and a destination. " +
      "Stop at the requested count or duration, whichever comes first. With neither, run three rounds. " +
      "Set `use_dns=true` to resolve hop addresses to hostnames. " +
      "Returns a hop-by-hop list with RTTs, or an error if the command fails. " +
      "For simple reachability checks use `ping`; for throughput measurement use `bandwidth_test`.",
    inputSchema: {
      ...traceOptions,
      duration: probeTime(
        ms,
        30n * second,
        ms,
        "Limit the run to 1ms through 30s in whole milliseconds. A round may take longer.",
      ),
      freeze_frame_interval: probeTime(
        20n * ms,
        30n * second,
        ms,
        "Console refresh period, 20ms through 30s in whole milliseconds.",
      ),
      ...probeOutput(traceFields),
      address: z
        .string()
        .trim()
        .min(1)
        .describe("Target host or IP with optional %interface and @vrf suffixes."),
      count: z
        .number()
        .int()
        .min(1)
        .max(20)
        .optional()
        .describe("Number of rounds (1–20). Defaults to 3 unless duration is set."),
      use_dns: z.boolean().optional().describe("Resolve hop addresses to names"),
    },
    async handler(a, ctx) {
      const count = a.count ?? (a.duration ? undefined : 3);
      const trace = await prepareTrace(a.address, { ...a, count }, ctx);
      if (typeof trace === "string") return trace;
      const { cmd, iface, vrf, v6 } = trace;
      ctx.info(`Tracerouting ${a.address}`);
      cmd
        .opt("proplist", a.proplist?.join(","))
        .switch("without-paging", a.without_paging || undefined);
      // traceroute keeps probing per hop and rarely self-terminates over exec —
      // cap the read generously, then flatten the live redraw.
      const result = flattenLiveOutput(
        await executeMikrotikCommand(
          scopedProbe(
            a.as_value ? cmd.raw("as-value").jsonResult(true) : cmd.build(),
            iface,
            vrf,
            v6,
          ),
          ctx,
          { maxMs: 30_000 + (count ?? 3) * 3000 },
        ),
      );
      if (looksLikeError(result)) return `Failed to traceroute ${a.address}: ${result}`;
      if (isEmpty(result)) return `No route information for ${a.address}.`;
      const output = a.as_value
        ? monitorJSON(result, a.proplist ?? [".id", ...traceFields], "", "sparse-table")
        : result;
      return output
        ? `TRACEROUTE ${a.address}:\n\n${output}`
        : "Error: Invalid traceroute JSON response.";
    },
  }),

  defineTool({
    name: "bandwidth_test",
    title: "Run Bandwidth Test",
    annotations: { ...WRITE, openWorldHint: true },
    description:
      "Measure throughput between authorized RouterOS peers with /tool bandwidth-test. Consumes bandwidth and CPU. Defaults to a 5-second TCP receive test, one stream and 10 Mbps per sender. Use transmit for client upload or both for bidirectional traffic. UDP sizes include the IP header. Requires an enabled bandwidth server.",
    inputSchema: bandwidthInput.shape,
    async handler(input, ctx) {
      const a = bandwidthInput.parse(input);
      if (
        a.protocol !== "udp" &&
        (a.local_udp_tx_size !== undefined || a.remote_udp_tx_size !== undefined)
      )
        return "Error: UDP packet sizes require protocol=udp.";
      if (a.password !== undefined && !a.user)
        return "Error: A bandwidth server password requires a user.";
      if (a.interval > a.duration) return "Error: Report interval exceeds the test duration.";
      const cmd = bandwidthCommand(
        {
          destinationAddress: a.address,
          durationSeconds: a.duration,
          direction: a.direction,
          protocol: a.protocol,
          reportIntervalSeconds: a.interval,
          localTxBps: bandwidthTxLimit.parse(txBps(a.local_tx_speed)),
          remoteTxBps: bandwidthTxLimit.parse(txBps(a.remote_tx_speed)),
          localUdpTxSize: a.local_udp_tx_size ?? 1500,
          remoteUdpTxSize: a.remote_udp_tx_size ?? 1500,
          connectionCount: a.connection_count,
          randomData: a.random_data,
        },
        a.user ? { username: a.user, password: a.password ?? "" } : undefined,
      );
      ctx.info(
        `Bandwidth test to ${a.address} (duration=${a.duration}s, direction=${a.direction})`,
      );
      return runThroughput("bandwidth-test", new Cmd(cmd), a, a.duration * 1000, ctx);
    },
  }),

  defineTool({
    name: "resolve_dns",
    title: "Resolve DNS Name on Device",
    annotations: READ,
    description:
      "Resolves a DNS hostname to an IP address (`[:resolve]`) using the RouterOS device's configured system resolver — use to verify that DNS resolution works correctly from the router's own perspective. " +
      "The optional `server` IP directs the query to that DNS server instead of the system resolver; explicit-server queries are not cached by RouterOS. " +
      "Returns the resolved IP address string, or an error if resolution fails. " +
      "For managing static DNS entries on the device use `add_dns_static`.",
    inputSchema: {
      name: z.string().trim().min(1).describe("DNS name to resolve, e.g. 'example.com'"),
      type: z
        .enum(["ipv4", "ipv6", "any", "any6"])
        .optional()
        .describe("Request an address family. Omit to keep the RouterOS default."),
      server: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe("Specific DNS server IP to query; defaults to the system resolver"),
    },
    async handler(a, ctx) {
      ctx.info(`Resolving DNS name ${a.name}`);
      const result = await executeMikrotikCommand(dnsResolveCommand(a.name, a.server, a.type), ctx);
      if (looksLikeError(result)) return `Failed to resolve ${a.name}: ${result}`;
      return isEmpty(result)
        ? `Failed to resolve ${a.name}: the router returned no address.`
        : `DNS RESOLVE ${a.name}:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_netwatch",
    title: "Add Netwatch Host Monitor",
    annotations: WRITE,
    description:
      "Creates a host-monitoring entry (`/tool netwatch add`) that probes a host at a set interval and runs RouterOS scripts on up/down state transitions — use to trigger automated responses (e.g. failover scripts) when a host becomes reachable or unreachable. " +
      "`interval` and `timeout` accept RouterOS time strings (e.g. `'00:00:10'`). " +
      "Use inline RouterOS commands for up_script and down_script or pass saved script names with confirm_scripts=true. test_script requires a reviewed saved script name. RouterOS 6 supports simple probes with an IP address and up/down hooks. " +
      "Copies require a new name and disabled=true. Use confirmed saved scripts for any replacement hooks. Copies return the verified ID. Other adds return public details by the created ID, confirmed by a follow-up `/tool netwatch print detail` lookup. " +
      "To view existing entries use `list_netwatch`; to inspect one entry's detail use `get_netwatch`; to delete use `remove_netwatch`.",
    inputSchema: {
      host: z
        .string()
        .trim()
        .min(1)
        .describe(
          "Host to monitor. For type=dns use a DNS name such as example.org or example.org@main.",
        ),
      ...probeOptions,
      copy_from: eventCopySource,
      port: portNumber()
        .optional()
        .describe("Specify type=tcp-conn, http-get or https-get to set the port."),
      src_address: z.string().optional().describe("Source address for the probe"),
      up_script: z
        .string()
        .optional()
        .describe("Inline command or confirmed saved script name to run when the host comes up"),
      down_script: z
        .string()
        .optional()
        .describe("Inline command or confirmed saved script name to run when the host goes down"),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Adding netwatch for host ${a.host}`);
      const version = await routerOSVersion(ctx.device);
      const error = probeError(a, version);
      if (error) return error;
      const cmd = applyProbe(
        new Cmd("/tool netwatch add").set("host", a.host),
        a.copy_from ? { ...a, test_script: undefined } : a,
        version?.major === 6,
      )
        .opt("port", a.port)
        .opt("src-address", a.src_address)
        .opt("interval", a.interval)
        .opt("timeout", a.timeout)
        .opt("up-script", a.copy_from ? undefined : a.up_script)
        .opt("down-script", a.copy_from ? undefined : a.down_script)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled);
      if (a.copy_from)
        return copyEventRow(ctx, "/tool netwatch", cmd, a, {
          host: a.host,
          type: a.type,
          interval: a.interval,
          timeout: a.timeout,
          port: a.port,
          "http-host": a.http_host,
          "http-path": a.http_path,
          sni: a.sni,
        });
      const invalid = await eventScriptError(
        ctx,
        [
          a.test_script,
          ...[a.up_script, a.down_script].filter((v) => eventScriptName.safeParse(v).success),
        ],
        a.confirm_scripts,
        true,
      );
      if (invalid) return invalid;
      const id = (
        await executeMikrotikCommand(new Cmd(":put").raw(`[${cmd.build()}]`).build(), ctx).catch(
          () => "",
        )
      ).trim();
      if (looksLikeError(id)) return "Error: RouterOS rejected Netwatch creation.";
      if (!rowId.safeParse(id).success)
        return "Error: Netwatch creation unconfirmed. Refresh before retrying.";
      if (a.http_path || a.http_host || a.sni) {
        const check = new Cmd("/tool netwatch print count-only where").set(".id", id);
        checkProbeHttp(check, a);
        if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
          return "Error: Netwatch HTTP settings unconfirmed. Verify the created probe before retrying.";
      }
      const details = await readProbes(ctx, { id }).catch(() => "");
      return isEmpty(details) ||
        looksLikeError(details) ||
        !(await eventScriptsMatch(ctx, "/tool netwatch", id, {
          "test-script": a.test_script,
          "up-script": a.up_script,
          "down-script": a.down_script,
        }))
        ? "Error: Netwatch creation unconfirmed. Refresh before retrying."
        : `Netwatch entry added successfully: ${id}\n\n${details}`;
    },
  }),

  defineTool({
    name: "list_netwatch",
    title: "List Netwatch Host Monitor Entries",
    annotations: READ,
    description:
      "Returns all netwatch host-monitoring entries (`/tool netwatch print`) — use to review which hosts are being probed and their current up/down status. " +
      "Optionally filter by partial hostname with `host_filter`. " +
      "Returns probe summaries with stable IDs, or a message if no entries match. " +
      "For a single entry's full configuration detail use `get_netwatch`; to create an entry use `add_netwatch`; to delete one use `remove_netwatch`.",
    inputSchema: {
      host_filter: z.string().optional().describe("Partial host match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing netwatch entries");
      const result = await readProbes(ctx, a, false);
      if (looksLikeError(result)) return "Error: Unable to list Netwatch entries.";
      return isEmpty(result)
        ? "No netwatch entries found matching the criteria."
        : `NETWATCH:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_netwatch",
    title: "Get Netwatch Entry Detail",
    annotations: READ,
    description:
      "Returns public Netwatch probe details by exact host. Supply an ID to select one of several probes for that host. Includes HTTP Host and TLS SNI on 7.26+. Excludes HTTP paths and script bodies.",
    inputSchema: probeTarget,
    async handler(a, ctx) {
      const result = await readProbes(ctx, a);
      if (looksLikeError(result)) return "Error: Unable to read Netwatch entries.";
      return isEmpty(result)
        ? `Netwatch entry for '${a.host}' not found.`
        : `NETWATCH DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "remove_netwatch",
    title: "Remove Netwatch Host Monitor Entry",
    annotations: DESTRUCTIVE,
    description:
      "Remove one Netwatch probe and its associated hooks. Requires the exact host and, for duplicate hosts, the stable ID from list_netwatch.",
    inputSchema: probeTarget,
    async handler(a, ctx) {
      const id = await probeId(a, ctx);
      if (!id.startsWith("*")) return id;
      const result = await executeMikrotikCommand(
        new Cmd("/tool netwatch remove").set("numbers", id).build(),
        ctx,
      );
      if (looksLikeError(result)) return "Error: RouterOS rejected Netwatch removal.";
      const check = new Cmd("/tool netwatch print count-only where").set(".id", id);
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
        return "Error: Removal unconfirmed. Check list_netwatch before retrying.";
      return `Netwatch entry ${id} removed successfully.`;
    },
  }),
  defineTool({
    name: "fetch_from_router",
    title: "Check an HTTP Endpoint From the Router",
    annotations: { ...WRITE, openWorldHint: true },
    description:
      "Run one bounded RouterOS /tool fetch GET or HEAD from the router. Provide a URL or separate mode, address and optional src_path. Reports transfer status and rounded KiB counts by default. Use proplist for metadata or json_fields for selected public HTTPS GET response fields. A once snapshot does not confirm delivery. No file, full body output, credential, query string or redirect support. HTTPS verifies the certificate. Use an authorized endpoint. For headers, authentication or writes use send_routeros_https_request.",
    inputSchema: fetchInput.shape,
    handler: (input, ctx) => fetchFromRouter(fetchInput.parse(input), ctx),
  }),
  defineTool({
    name: "transfer_router_file",
    title: "Transfer one data file with RouterOS Fetch",
    annotations: { ...DANGEROUS, openWorldHint: true },
    description:
      "Use /tool fetch for one authorized SFTP or FTP transfer or a TFTP download. Prefer SFTP with a verified host pin. FTP and TFTP are plaintext, including FTP credentials. Downloads require an unused destination. Uploads can overwrite remote files. Verify the remote file separately. Never put credentials in the reason or retry an uncertain transfer automatically.",
    inputSchema: {
      mode: z.enum(["sftp", "ftp", "tftp"]),
      proplist: transferColumns(transferFields),
      without_paging: fetchInput.shape.without_paging,
      once: completeTransfer,
      address: z
        .union([z.ipv4(), z.ipv6()])
        .describe("Exact server IP, without a scheme, port or VRF."),
      port: fetchInput.shape.port,
      src_path: ordinaryFile.describe(
        "Relative path on the server for downloads, on the router for uploads.",
      ),
      dst_path: ordinaryFile.describe(
        "Relative path on the router for downloads, on the server for uploads.",
      ),
      upload: z
        .boolean()
        .default(false)
        .describe("Upload from RouterOS. May replace the remote file. Unsupported with TFTP."),
      expected_size_bytes: z
        .number()
        .int()
        .nonnegative()
        .optional()
        .describe("For uploads only. Confirm the current local source size in bytes."),
      ascii: z.boolean().optional().describe("ASCII transfer for FTP or TFTP. Omit for SFTP."),
      user: httpsRequest.shape.user,
      password: httpsRequest.shape.password,
      expected_fingerprint: sshFingerprint
        .optional()
        .describe(
          "Required for SFTP. Independently verified RouterOS known-hosts fingerprint for this server.",
        ),
      sftp_known_hosts_ignore: z
        .literal(false)
        .optional()
        .describe("SFTP only. Host verification must stay enabled."),
      acknowledge_plaintext: z
        .boolean()
        .optional()
        .describe(
          "Required true for FTP and TFTP. Use only non-sensitive data on a trusted network.",
        ),
      duration_seconds: fetchInput.shape.duration_seconds,
      idle_timeout: fetchInput.shape.idle_timeout,
      confirm_request: z
        .string()
        .describe(
          "Repeat DOWNLOAD or UPLOAD-REPLACE followed by mode, IP, port, src_path and dst_path separated by spaces. Default ports are 22 for SFTP, 21 for FTP, 69 for TFTP.",
        ),
    },
    async handler(a, ctx) {
      const port = a.port ?? (a.mode === "sftp" ? 22 : a.mode === "ftp" ? 21 : 69);
      if (
        a.confirm_request !==
        [
          a.upload ? "UPLOAD-REPLACE" : "DOWNLOAD",
          a.mode,
          a.address,
          port,
          a.src_path,
          a.dst_path,
        ].join(" ")
      )
        return "Error: Confirm the exact direction, protocol, destination server, port and paths.";
      if (a.upload !== (a.expected_size_bytes !== undefined))
        return "Error: Confirm the exact local source size for uploads only.";
      if (a.mode === "tftp" && (a.upload || a.user || a.password))
        return "Error: TFTP supports unauthenticated downloads only.";
      if (Boolean(a.user) !== Boolean(a.password))
        return "Error: Supply both the transfer user and password.";
      const checks: string[] = [];
      if (a.mode === "sftp") {
        if (!a.expected_fingerprint || !a.user || a.ascii !== undefined || a.acknowledge_plaintext)
          return "Error: SFTP requires credentials and a verified host fingerprint. Omit ASCII and plaintext options.";
        checks.push(...sshHostChecks(a.address, a.expected_fingerprint));
      } else if (
        !a.acknowledge_plaintext ||
        a.expected_fingerprint ||
        a.sftp_known_hosts_ignore !== undefined
      )
        return "Error: Acknowledge the plaintext transfer and omit SFTP options.";
      if (a.upload) {
        const source = new Cmd("/file find where")
          .set("name", a.src_path)
          .raw("and type!=directory and type!=disk and")
          .set("size", a.expected_size_bytes!);
        checks.push(`([:len [${source.build()}]]=1)`);
      }
      const host = isIP(a.address) === 6 ? `[${a.address}]` : a.address;
      const remote = a.upload ? a.dst_path : a.src_path;
      const cmd = new Cmd("/tool fetch")
        .set("url", `${a.mode}://${host}:${port}/${remote}`)
        .bool("upload", a.upload)
        .opt("src-path", a.upload ? a.src_path : undefined)
        .opt("output", a.upload ? undefined : "file")
        .opt("user", a.user)
        .opt("password", a.password)
        .bool("ascii", a.ascii)
        .bool("sftp-known-hosts-ignore", a.mode === "sftp" ? false : undefined)
        .set("duration", `${a.duration_seconds}s`)
        .set("idle-timeout", a.idle_timeout === "none" ? "none" : `${a.idle_timeout}s`)
        .switch("without-paging", a.without_paging || undefined);
      return fetchResult(cmd, ctx, {
        path: a.upload ? undefined : a.dst_path,
        structured: true,
        proplist: a.proplist,
        fileGuard: checks.join(" and ") || "true",
      });
    },
  }),
  defineTool({
    name: "send_routeros_https_request",
    title: "Send one confirmed HTTPS request from the router",
    annotations: { ...DANGEROUS, openWorldHint: true },
    description:
      "Use /tool fetch for one authorized HTTPS request with optional request headers, client certificate, authentication or text body. POST, PUT, PATCH and DELETE can change remote data. Confirm the exact method and destination. Never include secrets in the reason. No redirects or inline response bodies. To save the response, confirm a new dst_path under an existing directory. Allow space for the transfer. Failed downloads may leave a .part file. Check the destination before retrying. For an ordinary GET or HEAD probe use fetch_from_router.",
    inputSchema: httpsRequest.shape,
    handler: (input, ctx) => fetchFromRouter(httpsRequest.parse(input), ctx),
  }),
  defineTool({
    name: "update_netwatch",
    title: "Update a Netwatch Probe",
    annotations: WRITE,
    description:
      "Edit a single existing /tool netwatch probe by exact host and optional stable id for duplicate hosts. Specify type for type-specific parameters. Set timing, source, port, comment or disabled. Set up_script, down_script or test_script to a reviewed saved script name with confirm_scripts=true, or clear them with unset. Enabling a probe may trigger its scripts. Refuses ambiguous hosts.",
    inputSchema: {
      ...probeOptions,
      ...probeTarget,
      up_script: eventScriptName.optional(),
      down_script: eventScriptName.optional(),
      new_host: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe("Replacement host. The host input identifies the existing probe."),
      unset: unsetProperties,
      port: portNumber()
        .optional()
        .describe("Specify type=tcp-conn, http-get or https-get to set the port."),
      src_address: z.string().trim().min(1).optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const version = await routerOSVersion(ctx.device);
      const error = probeError(a, version);
      if (error) return error;
      const cmd = new Cmd("/tool netwatch set");
      const before = cmd.build();
      applyProbe(cmd, a, version?.major === 6)
        .opt("host", a.new_host)
        .opt("up-script", a.up_script)
        .opt("down-script", a.down_script);
      cmd
        .opt("port", a.port)
        .opt("src-address", a.src_address)
        .opt("interval", a.interval)
        .opt("timeout", a.timeout)
        .bool("disabled", a.disabled);
      if (a.comment !== undefined) cmd.set("comment", a.comment);
      for (const raw of a.unset ?? []) {
        const key = raw.replaceAll("-", "_");
        if (
          ![
            "src_address",
            "port",
            "comment",
            "up_script",
            "down_script",
            ...Object.keys(probeOptions).filter(
              (k) => k !== "type" && k !== "name" && k !== "confirm_scripts",
            ),
          ].includes(key) ||
          a[key as keyof typeof a] !== undefined
        )
          return "Error: Unsupported or conflicting Netwatch unset field.";
      }
      // CHR rejects !comment on Netwatch. An explicit empty string removes it.
      if (a.unset?.includes("comment")) cmd.set("comment", "");
      const clear: string[] = a.unset?.map((k: string) => k.replaceAll("_", "-")) ?? [];
      if (version?.major === 6) {
        for (const field of ["up-script", "down-script"])
          if (clear.includes(field)) cmd.set(field, "");
      } else cmd.unset(clear.filter((key) => key !== "comment"));
      if (cmd.build() === before) return "Error: No changes requested.";
      const invalid = await eventScriptError(
        ctx,
        [a.up_script, a.down_script, a.test_script],
        a.confirm_scripts,
        true,
      );
      if (invalid) return invalid;
      const id = await probeId(a, ctx);
      if (!id.startsWith("*")) return id;
      const result = await executeMikrotikCommand(cmd.set("numbers", id).build(), ctx).catch(
        () => undefined,
      );
      if (result === undefined)
        return "Error: Netwatch update unconfirmed. Refresh before retrying.";
      if (looksLikeError(result)) return "Error: Netwatch update rejected.";
      const check = new Cmd("/tool netwatch print count-only where")
        .set(".id", id)
        .raw("and")
        .set("host", a.new_host ?? a.host);
      checkProbeHttp(check, a);
      if (a.unset?.includes("comment")) check.raw("and !comment");
      if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
        return "Error: Netwatch update unconfirmed. Refresh before retrying.";
      if (
        !(await eventScriptsMatch(ctx, "/tool netwatch", id, {
          "up-script": clear.includes("up-script") ? "" : a.up_script,
          "down-script": clear.includes("down-script") ? "" : a.down_script,
          "test-script": clear.includes("test-script") ? "" : a.test_script,
        }))
      )
        return "Error: Probe script change unconfirmed. Verify the row before retrying.";
      return `Netwatch update accepted for ${id}. Verify with get_netwatch.`;
    },
  }),
];
