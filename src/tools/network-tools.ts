import { tlsVersionError } from "../core/routeros-v6";
/**
 * Network diagnostic & monitoring tools — `/ping`, `/tool ...`.
 *
 * Covers bounded diagnostics (ping, traceroute, bandwidth-test, DNS resolve)
 * plus netwatch host monitoring. Diagnostic runs are bounded by an explicit
 * `count`/`duration` so they terminate instead of streaming indefinitely.
 */
import { z } from "zod";
import { portNumber, tlsVersion, unsetProperties } from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import { dnsResolveCommand } from "../core/dns-resolve";
import { WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  whereClause,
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

const probeOptions = {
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
    .optional(),
  sni: z
    .string()
    .regex(/^[^\s/:]+$/)
    .optional(),
  thr_fail_count: z.number().int().nonnegative().optional(),
  thr_resolve_time: z.string().trim().min(1).optional(),
  http_codes: z.string().trim().min(1).optional(),
  check_certificate: z.boolean().optional(),
  certificate: z.string().trim().min(1).optional(),
  packet_count: z.number().int().min(1).max(1000).optional(),
  packet_interval: z.string().trim().min(1).optional(),
  packet_size: z.number().int().min(1).max(65535).optional(),
  thr_loss_percent: z.number().int().min(0).max(100).optional(),
  thr_loss_count: z.number().int().min(0).max(1000).optional(),
  thr_avg: z.string().trim().min(1).optional(),
  thr_jitter: z.string().trim().min(1).optional(),
  thr_max: z.string().trim().min(1).optional(),
  thr_stdev: z.string().trim().min(1).optional(),
  startup_delay: z.string().trim().min(1).optional(),
  start_delay: z.string().trim().min(1).optional(),
  thr_http_time: z.string().trim().min(1).optional(),
  thr_tcp_conn_time: z.string().trim().min(1).optional(),
  early_failure_detection: z.boolean().optional(),
  early_success_detection: z.boolean().optional(),
  ignore_initial_up: z.boolean().optional(),
  ignore_initial_down: z.boolean().optional(),
  ttl: z.number().int().min(1).max(255).optional(),
  accept_icmp_time_exceeded: z.boolean().optional(),
};
type ProbeOptions = { [K in keyof typeof probeOptions]?: z.infer<(typeof probeOptions)[K]> };
function probeError(a: ProbeOptions) {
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
}
function applyProbe(cmd: Cmd, a: ProbeOptions) {
  return cmd
    .opt("type", a.type)
    .opt("name", a.name)
    .opt("dns-server", a.dns_server)
    .opt("record-type", a.record_type)
    .opt("http-codes", a.http_codes)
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

export const networkToolTools: ToolModule = [
  defineTool({
    name: "torch_interface",
    title: "Sample Interface Traffic with Torch",
    annotations: READ,
    description:
      "Run a bounded RouterOS Torch sample on one interface. Shows live flow addresses, ports and rates. " +
      "Torch temporarily suspends FastTrack and may increase CPU load. Its port filter accepts one TCP or UDP port per sample.",
    inputSchema: {
      interface: z.string().min(1),
      ip_protocol: z.enum(["tcp", "udp", "icmp"]).optional(),
      port: z.number().int().min(1).max(65535).optional(),
      src_address: z.union([z.ipv4(), z.cidrv4()]).optional(),
      dst_address: z.union([z.ipv4(), z.cidrv4()]).optional(),
      duration_seconds: z.number().int().min(1).max(15).default(5),
    },
    async handler(a, ctx) {
      if (a.ip_protocol === "icmp" && a.port !== undefined)
        throw new Error("ICMP does not use ports. Select TCP or UDP to filter by port.");
      const cmd = new Cmd("/tool torch")
        .set("interface", a.interface)
        .set("duration", `${a.duration_seconds}s`)
        .opt("ip-protocol", a.ip_protocol)
        .opt("port", a.port)
        .opt("src-address", a.src_address)
        .opt("dst-address", a.dst_address);
      const raw = await executeMikrotikCommand(cmd.build(), ctx, {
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
      "Sends ICMP echo requests to a target host (`/ping`) from the RouterOS device — use to verify reachability or measure round-trip latency from the router's vantage point. " +
      "Output is a single bounded run of `count` packets (1–100, default 4); it does not stream continuously. " +
      "A run is kept under 40 seconds, because hosts drop a tool call near 60 seconds ('No result received'): " +
      "with no `interval`, a long run sends its packets closer together and says so; an `interval` that makes the run longer is refused. " +
      "Optional `interface` pins egress to a specific interface; `src_address` sets the source IP for the probe. " +
      "Returns packet statistics (sent/received/loss/RTT) or a failure message if unreachable. " +
      "For hop-by-hop path discovery use `traceroute`; for throughput measurement use `bandwidth_test`.",
    inputSchema: {
      vrf: z.string().trim().min(1).optional(),
      ttl: z.number().int().min(1).max(255).optional(),
      dscp: z.number().int().min(0).max(63).optional(),
      arp_ping: z.boolean().optional(),
      nd_ping: z.boolean().optional(),

      as_value: z
        .boolean()
        .optional()
        .describe(
          "Preview /ping as-value rows inline as JSON without storing or running a notification script.",
        ),
      address: z.string().describe("Target host or IP to ping"),
      count: z
        .number()
        .int()
        .min(1)
        .max(100)
        .default(4)
        .describe("Number of echo requests (1-100)"),
      interface: z.string().optional().describe("Outgoing interface"),
      src_address: z.string().optional().describe("Source address to ping from"),
      size: z.number().int().min(28).max(65535).optional().describe("Packet size in bytes"),
      do_not_fragment: z
        .boolean()
        .optional()
        .describe("Set IPv4 Don't Fragment (DF) flag for Path MTU discovery (e.g. size=1472)"),
      interval: z
        .string()
        .regex(/^\d+(?:ms|s)$/, 'Use milliseconds or seconds, for example "200ms" or "1s".')
        .optional()
        .describe('Time between packets, e.g. "200ms" or "1s" (RouterOS default: 1s).'),
    },
    async handler(a, ctx) {
      if (a.arp_ping && a.nd_ping) return "Error: Choose either ARP or ND ping.";

      ctx.info(`Pinging ${a.address} (count=${a.count})`);
      const asked = a.interval
        ? Number.parseInt(a.interval, 10) * (a.interval.endsWith("ms") ? 1 : 1000)
        : undefined;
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
      const cmd = new Cmd(`/ping ${quoteValue(a.address)}`)
        .set("count", a.count)
        .opt("vrf", a.vrf)
        .opt("ttl", a.ttl)
        .opt("dscp", a.dscp)
        .bool("arp-ping", a.arp_ping)
        .bool("nd-ping", a.nd_ping)
        .opt("interval", fitted !== undefined ? `${fitted}ms` : a.interval)
        .opt("interface", a.interface)
        .opt("src-address", a.src_address)
        .opt("size", a.size)
        .raw(a.do_not_fragment ? "do-not-fragment" : undefined)
        .build();
      // Cap the read so an unreachable host can't hang, and never wait past the host's own limit.
      const result = flattenLiveOutput(
        await executeMikrotikCommand(
          a.as_value
            ? `:put [:serialize to=json options=json.no-string-conversion value=[${cmd} as-value]]`
            : cmd,
          ctx,
          {
            maxMs: Math.min(a.count * 1500 + 6000, PING_BUDGET_MS + 8000),
          },
        ),
      );
      if (looksLikeError(result)) return `Failed to ping ${a.address}: ${result}`;
      if (isEmpty(result)) return `No response from ${a.address}.`;
      const note =
        fitted !== undefined
          ? `\n\nNote: ${a.count} packets at the default 1 s take longer than ${PING_BUDGET_MS / 1000} s, so they were sent every ${fitted}ms. Give \`interval\` to choose the spacing.`
          : "";
      return `PING ${a.address}:\n\n${result}${note}`;
    },
  }),

  defineTool({
    name: "traceroute",
    title: "Traceroute to Host",
    annotations: READ,
    description:
      "Traces the network path to a target host hop by hop (`/tool traceroute`) — use to diagnose routing problems or identify where packets are dropped between the router and a destination. " +
      "Output is a bounded run of `count` probes per hop (default 3; keep small to prevent long runtimes). " +
      "Set `use_dns=true` to resolve hop addresses to hostnames. " +
      "Returns a hop-by-hop list with RTTs, or an error if the command fails. " +
      "For simple reachability checks use `ping`; for throughput measurement use `bandwidth_test`.",
    inputSchema: {
      src_address: z.union([z.ipv4(), z.ipv6()]).optional(),
      interface: z.string().trim().min(1).optional(),
      vrf: z.string().trim().min(1).optional(),
      protocol: z.enum(["icmp", "udp"]).optional(),
      port: z.number().int().min(1).max(65535).optional(),
      max_hops: z.number().int().min(1).max(255).optional(),
      timeout: z.string().trim().min(1).optional(),
      size: z.number().int().min(28).max(65535).optional(),
      dscp: z.number().int().min(0).max(63).optional(),
      do_not_fragment: z.boolean().optional(),

      address: z.string().describe("Target host or IP to trace"),
      count: z
        .number()
        .int()
        .min(1)
        .max(20)
        .default(3)
        .describe("Number of probes per hop (1–20; keep small to bound the run)"),
      use_dns: z.boolean().optional().describe("Resolve hop addresses to names"),
    },
    async handler(a, ctx) {
      ctx.info(`Tracerouting ${a.address} (count=${a.count})`);
      const cmd = new Cmd(`/tool traceroute ${quoteValue(a.address)}`)
        .set("count", a.count)
        .opt("src-address", a.src_address)
        .opt("interface", a.interface)
        .opt("vrf", a.vrf)
        .opt("protocol", a.protocol)
        .opt("port", a.port)
        .opt("max-hops", a.max_hops)
        .opt("timeout", a.timeout)
        .opt("size", a.size)
        .opt("dscp", a.dscp)
        .bool("do-not-fragment", a.do_not_fragment)
        .flag("use-dns", a.use_dns)
        .build();
      // traceroute keeps probing per hop and rarely self-terminates over exec —
      // cap the read generously, then flatten the live redraw.
      const result = flattenLiveOutput(
        await executeMikrotikCommand(cmd, ctx, { maxMs: 30_000 + a.count * 3000 }),
      );
      if (looksLikeError(result)) return `Failed to traceroute ${a.address}: ${result}`;
      return isEmpty(result)
        ? `No route information for ${a.address}.`
        : `TRACEROUTE ${a.address}:\n\n${result}`;
    },
  }),

  defineTool({
    name: "bandwidth_test",
    title: "Run Bandwidth Test",
    annotations: READ,
    description:
      "Runs a RouterOS throughput test to a remote host (`/tool bandwidth-test`) — use to measure available bandwidth between the router and a target that must be running the RouterOS bandwidth-test server. " +
      "`direction` controls traffic flow: `receive` (download from server), `transmit` (upload to server), or `both`. " +
      "`duration` (default 5 s) bounds the run so it terminates; it does not run indefinitely. " +
      "`protocol` is `tcp` (default) or `udp`. Supply `user`/`password` if the remote server requires authentication. " +
      "Returns throughput results or a failure message if the remote end is unreachable or not running the bandwidth-test server. " +
      "For reachability checks use `ping`; for path diagnostics use `traceroute`.",
    inputSchema: {
      address: z.string().describe("Target running a bandwidth-test server"),
      duration: z.number().int().min(1).default(5).describe("Test duration in seconds"),
      direction: z.enum(["receive", "transmit", "both"]).default("receive"),
      user: z.string().optional().describe("Username for the bandwidth-test server"),
      password: z.string().optional().describe("Password for the bandwidth-test server"),
      protocol: z.enum(["tcp", "udp"]).default("tcp"),
    },
    async handler(a, ctx) {
      ctx.info(
        `Bandwidth test to ${a.address} (duration=${a.duration}s, direction=${a.direction})`,
      );
      const cmd = new Cmd(`/tool bandwidth-test ${quoteValue(a.address)}`)
        .set("duration", `${a.duration}s`)
        .set("direction", a.direction)
        .set("protocol", a.protocol)
        .opt("user", a.user)
        .opt("password", a.password)
        .build();
      // bandwidth-test streams a live counter and may not close the channel even
      // after `duration` — cap the read at duration + slack and flatten the
      // redraw so the final throughput figures are returned, never a hang.
      const result = flattenLiveOutput(
        await executeMikrotikCommand(cmd, ctx, { maxMs: a.duration * 1000 + 12_000 }),
      );
      if (looksLikeError(result)) return `Failed to run bandwidth test to ${a.address}: ${result}`;
      return isEmpty(result)
        ? `No bandwidth test results for ${a.address}.`
        : `BANDWIDTH TEST:\n\n${result}`;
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
      server: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe("Specific DNS server IP to query; defaults to the system resolver"),
    },
    async handler(a, ctx) {
      ctx.info(`Resolving DNS name ${a.name}`);
      const result = await executeMikrotikCommand(dnsResolveCommand(a.name, a.server), ctx);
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
      "`up_script` and `down_script` are inline RouterOS script strings executed on state change. " +
      "Returns the detail of the created entry, confirmed by a follow-up `/tool netwatch print detail` lookup. " +
      "To view existing entries use `list_netwatch`; to inspect one entry's detail use `get_netwatch`; to delete use `remove_netwatch`.",
    inputSchema: {
      host: z.string().describe("Host to monitor"),
      ...probeOptions,
      port: portNumber().optional().describe("Target port (tcp-conn/http-get types)"),
      src_address: z.string().optional().describe("Source address for the probe"),
      interval: z.string().optional().describe("Probe interval, e.g. '00:00:10'"),
      timeout: z.string().optional().describe("Probe timeout, e.g. '00:00:01'"),
      up_script: z.string().optional().describe("Script to run when the host comes up"),
      down_script: z.string().optional().describe("Script to run when the host goes down"),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Adding netwatch for host ${a.host}`);
      const error = probeError(a);
      if (error) return error;
      const cmd = applyProbe(new Cmd("/tool netwatch add").set("host", a.host), a)
        .opt("port", a.port)
        .opt("src-address", a.src_address)
        .opt("interval", a.interval)
        .opt("timeout", a.timeout)
        .opt("up-script", a.up_script)
        .opt("down-script", a.down_script)
        .opt("comment", a.comment)
        .flag("disabled", a.disabled)
        .build();
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) return `Failed to add netwatch: ${result}`;

      const details = await executeMikrotikCommand(
        `/tool netwatch print detail where host=${quoted(a.host)}`,
        ctx,
      );
      return details.trim()
        ? `Netwatch entry added successfully:\n\n${details}`
        : "Netwatch entry added but unable to verify.";
    },
  }),

  defineTool({
    name: "list_netwatch",
    title: "List Netwatch Host Monitor Entries",
    annotations: READ,
    description:
      "Returns all netwatch host-monitoring entries (`/tool netwatch print`) — use to review which hosts are being probed and their current up/down status. " +
      "Optionally filter by partial hostname with `host_filter`. " +
      "Returns the full netwatch table, or a message if no entries match. " +
      "For a single entry's full configuration detail use `get_netwatch`; to create an entry use `add_netwatch`; to delete one use `remove_netwatch`.",
    inputSchema: {
      host_filter: z.string().optional().describe("Partial host match"),
    },
    async handler(a, ctx) {
      ctx.info("Listing netwatch entries");
      const filters: string[] = [];
      if (a.host_filter) filters.push(`host~${quoted(a.host_filter)}`);
      const result = await executeMikrotikCommand(
        `/tool netwatch print${whereClause(filters)}`,
        ctx,
      );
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
      "Returns full detail for a single netwatch host-monitoring entry (`/tool netwatch print detail where host=`) — use to inspect the current up/down status, probe interval, timeout, and up/down scripts for one monitored host. " +
      "Looks up by exact `host` value (same string used in `add_netwatch`). " +
      "Returns the detailed record, or a not-found message if no entry matches. " +
      "For a summary list of all entries use `list_netwatch`; to delete this entry use `remove_netwatch`.",
    inputSchema: { host: z.string() },
    async handler(a, ctx) {
      ctx.info(`Getting netwatch details for host ${a.host}`);
      const result = await executeMikrotikCommand(
        `/tool netwatch print detail where host=${quoted(a.host)}`,
        ctx,
      );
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
      "Permanently removes a netwatch host-monitoring entry (`/tool netwatch remove [find host=]`) — use to stop monitoring a host and delete its associated up/down scripts. " +
      "Performs a `count-only` existence check first and returns an error if no entry matches the given `host`. " +
      "Takes the exact `host` value (same string used in `add_netwatch`). " +
      "To review entries before deleting use `list_netwatch` or `get_netwatch`.",
    inputSchema: { host: z.string() },
    async handler(a, ctx) {
      ctx.info(`Removing netwatch for host ${a.host}`);
      const count = await executeMikrotikCommand(
        `/tool netwatch print count-only where host=${quoted(a.host)}`,
        ctx,
      );
      if (count.trim() === "0") return `Netwatch entry for '${a.host}' not found.`;

      const result = await executeMikrotikCommand(
        `/tool netwatch remove [find host=${quoted(a.host)}]`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove netwatch: ${result}`;
      return `Netwatch entry for '${a.host}' removed successfully.`;
    },
  }),
  defineTool({
    name: "fetch_from_router",
    title: "Check an HTTP Endpoint From the Router",
    annotations: WRITE,
    description:
      "Run one bounded RouterOS /tool fetch GET or HEAD from the router. Reports transfer status and byte counts only. No file, body output, credential, query string or redirect support. HTTPS verifies the certificate. Use an authorized endpoint.",
    inputSchema: {
      url: z
        .string()
        .url()
        .max(2048)
        .describe("HTTP or HTTPS endpoint without embedded credentials, query or fragment"),
      tls_version: tlsVersion.optional(),
      method: z.enum(["get", "head"]).default("get"),
      src_address: z.ipv4().optional().describe("Optional local IPv4 source address"),
    },
    async handler(a, ctx) {
      const url = new URL(a.url);
      if (
        !["https:", "http:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        /[\s\\]/.test(a.url)
      )
        return "Error: Expected a plain HTTP(S) endpoint without credentials, query or fragment.";
      if (a.tls_version && url.protocol !== "https:") return "Error: tls_version requires HTTPS.";
      const tlsError = await tlsVersionError(ctx, a.tls_version, "fetch");
      if (tlsError) return tlsError;
      const cmd = new Cmd("/tool fetch")
        .set("url", url.href)
        .set("http-method", a.method)
        .set("http-max-redirect-count", 0)
        .set("duration", "10s")
        .set("idle-timeout", "5s")
        .set("output", "none")
        .opt("src-address", a.src_address);
      if (url.protocol === "https:")
        cmd.set("check-certificate", "yes").opt("tls-version", a.tls_version);
      const result = flattenLiveOutput(
        await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 15000 }),
      );
      if (looksLikeError(result) || !/^\s*status:\s*finished\s*$/im.test(result))
        return "Error: RouterOS did not confirm a completed HTTP transfer.";
      return result
        .split(/\r?\n/)
        .filter((line) => /^\s*(?:status|downloaded|total|duration|uploaded):/i.test(line))
        .join("\n");
    },
  }),
  defineTool({
    name: "update_netwatch",
    title: "Update a Netwatch Probe",
    annotations: WRITE,
    description:
      "Edit a single existing /tool netwatch probe by exact host and optional stable id for duplicate hosts. Specify type for type-specific parameters. Set timing, source, port, comment or disabled. Enabling a probe may trigger its existing scripts. Refuses ambiguous hosts.",
    inputSchema: {
      ...probeOptions,
      id: z
        .string()
        .regex(/^\*[0-9A-Fa-f]+$/)
        .optional(),

      unset: unsetProperties,
      host: z.string().trim().min(1),
      port: portNumber().optional(),
      src_address: z.string().trim().min(1).optional(),
      interval: z.string().trim().min(1).optional(),
      timeout: z.string().trim().min(1).optional(),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const error = probeError(a);
      if (error) return error;
      const selector = new Cmd("where").set("host", a.host);
      if (a.id) selector.raw("and").set(".id", a.id);
      const find = a.id
        ? new Cmd("find").raw(selector.build()).build()
        : new Cmd("find").set("host", a.host).build();
      const cmd = new Cmd("/tool netwatch set").raw(`[${find}]`);
      const before = cmd.build();
      applyProbe(cmd, a);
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
            "interval",
            "timeout",
            "comment",
            ...Object.keys(probeOptions).filter((k) => k !== "type"),
          ].includes(key) ||
          a[key as keyof typeof a] !== undefined
        )
          return "Error: Unsupported or conflicting Netwatch unset field.";
      }
      cmd.unset(a.unset);
      if (cmd.build() === before) return "Error: No changes requested.";
      const check = new Cmd("/tool netwatch print count-only").raw(selector.build()).build();
      if ((await executeMikrotikCommand(check, ctx)).trim() !== "1")
        return "Error: Expected one Netwatch entry for this host.";
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(result)) return "Error: Netwatch update rejected.";
      return "Netwatch update accepted. Verify with get_netwatch.";
    },
  }),
];
