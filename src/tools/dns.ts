/** DNS server, static records, cache, and regexp — `/ip dns`. */
import * as dnsPacket from "dns-packet";
import { isRouterOS6, legacyPrint, routerOSVersion, isRouterOS6Or7172 } from "../core/routeros-v6";
import { z } from "zod";
import { routerOSDurationNanos } from "../core/routeros-time";
import {
  wholeSecondTimer,
  wholeMillisecondTimer,
  routerUint32,
  dnsCacheSize,
  dnsPacketSize,
  dohLimit,
} from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import { dnsResolveCommand } from "../core/dns-resolve";
import type { ToolContext } from "../core/context";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  extractCreatedId,
  readBackUnavailable,
  quoteValue,
  looksLikeError,
  isEmpty,
  Cmd,
  quoted,
} from "../core/routeros";

import { projectedRecords } from "./_projected-rows";
import {
  canonicalAddress,
  interfaceNameError,
  readSettingsValues,
  readRowValues,
  referenceCondition,
  rowId,
} from "./_row-operation";
import { dnsForwarderTools, doh, hiddenDohCheck } from "./_dns-forwarders";

export const dnsTtl = wholeSecondTimer("1d");
export const dnsTimers = {
  "address-list-extra-time": wholeSecondTimer("0s"),
  "cache-max-ttl": wholeSecondTimer("1w"),
  "query-server-timeout": wholeMillisecondTimer(1),
  "query-total-timeout": wholeMillisecondTimer(1),
  "doh-timeout": wholeMillisecondTimer(0),
};
const serverAddress = z.string().refine((value) => {
  const [ip, vrf, ...rest] = value.split("@");
  return (
    !rest.length &&
    (vrf === undefined || /^[^,;@\p{Cc}]+$/u.test(vrf)) &&
    (z.ipv4().safeParse(ip).success || z.ipv6().safeParse(ip).success)
  );
}, "Use an IPv4 or IPv6 address with an optional @vrf suffix.");

const recordType = z.enum(["A", "AAAA", "CNAME", "NS", "MX", "TXT", "SRV", "FWD", "NXDOMAIN"]);
const dnsNumber = z.number().int().min(0).max(65535).optional();
const staticField = z.enum([
  "name",
  "regexp",
  "type",
  "address",
  "cname",
  "ns",
  "forward-to",
  "match-subdomain",
  "address-list",
  "mx-preference",
  "mx-exchange",
  "text",
  "srv-priority",
  "srv-weight",
  "srv-port",
  "srv-target",
  "ttl",
  "comment",
  "disabled",
]);
const recordFields = {
  name: z.string().trim().optional(),
  regexp: z.string().optional(),
  type: recordType.optional(),
  address: z.union([z.ipv4(), z.ipv6()]).optional(),
  cname: z.string().min(1).optional(),
  ns: z.string().min(1).optional().describe("Name server FQDN for an NS-type record"),
  forward_to: z
    .string()
    .optional()
    .describe("FWD resolver or forwarder name. An empty string resets the override."),
  match_subdomain: z
    .boolean()
    .optional()
    .describe("Also match subdomains of a literal name. Incompatible with regexp."),
  address_list: z
    .string()
    .optional()
    .describe("Add resolved addresses to this firewall address-list"),
  mx_preference: dnsNumber,
  mx_exchange: z.string().min(1).optional(),
  text: z.string().optional(),
  srv_priority: dnsNumber,
  srv_weight: dnsNumber,
  srv_port: dnsNumber,
  srv_target: z.string().min(1).optional(),
  ttl: dnsTtl.optional(),
  comment: z.string().optional(),
  disabled: z.boolean().optional(),
};
const cacheFilters = {
  exact_name: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("Exact DNS cache hostname, combined with any answer filter."),
  all_records: z.boolean().optional().describe("Read /ip dns cache all, including answer data."),
  answer: z.string().min(1).optional().describe("Exact answer data. Implies all_records."),
  answer_prefix: z
    .string()
    .min(1)
    .optional()
    .describe("Literal answer prefix, e.g. 192.0.2. or 2001:db8:. Implies all_records."),
};

/** Match the same answer set for cache inspection and utilization counts. */
function cacheRead(a: z.infer<z.ZodObject<typeof cacheFilters>>, count: boolean) {
  if (a.answer !== undefined && a.answer_prefix !== undefined)
    throw new Error("Choose answer or answer_prefix.");
  const all = a.all_records || a.answer !== undefined || a.answer_prefix !== undefined;
  const cmd = new Cmd(all ? "/ip dns cache all print" : "/ip dns cache print").raw(
    count ? "count-only" : all ? "detail" : undefined,
  );
  if (a.exact_name) cmd.raw("where").set("name", a.exact_name);
  const clause = a.exact_name ? "and" : "where";
  if (a.answer !== undefined) cmd.raw(clause).set("data", a.answer);
  if (a.answer_prefix !== undefined) {
    const literal = a.answer_prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    cmd.raw(clause).raw(`data~${quoted(`^${literal}`)}`);
  }
  return cmd.build();
}

type StaticRecord = z.infer<z.ZodObject<typeof recordFields>>;
const clearable = z.enum([
  "address_list",
  "address-list",
  "comment",
  "text",
  "forward_to",
  "forward-to",
  "name",
  "regexp",
]);

function recordCommand(cmd: Cmd, record: StaticRecord) {
  for (const key of Object.keys(recordFields) as (keyof StaticRecord)[]) {
    const value = record[key];
    if (value === undefined) continue;
    const field = key.replaceAll("_", "-");
    if (typeof value === "boolean") cmd.bool(field, value);
    // RouterOS accepts forward-to="" but retains the previous resolver.
    else cmd.set(field, key === "forward_to" && value === "" ? "0.0.0.0" : value);
  }
  return cmd.build();
}

function invalidRecord(a: StaticRecord, creating = false) {
  if (a.regexp && a.match_subdomain)
    return "Error: match_subdomain requires a literal name. Remove it when using regexp.";
  if (a.name && a.regexp) return "Error: Provide a DNS name or regexp, not both.";
  const kinds = new Set([a.type]);
  if (a.address) kinds.add(a.address.includes(":") ? "AAAA" : "A");
  if (a.cname !== undefined) kinds.add("CNAME");
  if (a.ns !== undefined) kinds.add("NS");
  if (a.forward_to !== undefined) kinds.add("FWD");
  if (a.mx_exchange !== undefined || a.mx_preference !== undefined) kinds.add("MX");
  if (a.text !== undefined) kinds.add("TXT");
  if (
    a.srv_target !== undefined ||
    a.srv_priority !== undefined ||
    a.srv_weight !== undefined ||
    a.srv_port !== undefined
  )
    kinds.add("SRV");
  kinds.delete(undefined);
  if (kinds.size > 1) return "Error: Supply data for only one DNS record type.";
  if (!creating) return;
  const [type] = kinds;
  if (!type) return "Error: Supply a DNS record type or record data.";
  if ((type === "AAAA" || type === "A") && !a.address) return "Error: Supply address.";
  if (type === "CNAME" && !a.cname) return "Error: Supply cname.";
  if (type === "NS" && !a.ns) return "Error: Supply ns.";
  if (type === "MX" && !a.mx_exchange) return "Error: Supply mx_exchange.";
  if (type === "SRV" && !a.srv_target) return "Error: Supply srv_target.";
}

type DnsFields = Record<string, string | number | boolean>;
function dnsFields(input: Record<string, string | number | boolean | undefined>) {
  const result: DnsFields = {};
  for (const [key, value] of Object.entries(input))
    if (value !== undefined && key !== "copy_from" && key !== "place_before")
      result[key.replaceAll("_", "-")] = value;
  return result;
}

/** Preserve DNS record type rules on generic reset, including zero-valued MX and SRV fields. */
export function staticDnsReset(fields: DnsFields) {
  const values: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(fields)) {
    const numeric = ["mx-preference", "srv-port", "srv-priority", "srv-weight"].includes(key);
    values[key.replaceAll("-", "_")] =
      numeric && typeof value === "string" && /^(?:0|[1-9]\d*)$/.test(value)
        ? Number(value)
        : key === "ttl" && typeof value === "number"
          ? String(value)
          : value;
  }
  const parsed = z.object(recordFields).safeParse(values);
  if (!parsed.success)
    return `Error: Invalid DNS ${String(parsed.error.issues[0]?.path[0])}. Check the record fields and timer precision.`;
  const error = invalidRecord(parsed.data);
  if (error) return error;
  if (fields.disabled === undefined)
    return "Error: Specify disabled. A bare DNS reset enables the record.";
  if (fields.name !== undefined && fields.name !== parsed.data.name)
    return "Error: Supply a DNS name without surrounding spaces.";
  if ((fields.name === "" && !fields.regexp) || (fields.regexp === "" && !fields.name))
    return "Error: Supply the replacement name or regexp.";
  // The old selector survives reset unless explicitly cleared.
  if (fields.regexp) fields.name = "";
  if (fields.name) fields.regexp = "";
  if (fields["forward-to"] === "") fields["forward-to"] = "0.0.0.0";
}

export async function resolverError(ctx: ToolContext, fields: DnsFields) {
  const newer = [
    "mdns-repeat-ifaces",
    "address-list-extra-time",
    "doh-timeout",
    "doh-max-concurrent-queries",
    "doh-max-server-connections",
    "vrf",
  ].find((key) => fields[key] !== undefined);
  if (newer && (await isRouterOS6(ctx)))
    return `Error: This RouterOS version lacks ${newer} on /ip/dns.`;
  const servers = fields.servers;
  if (servers !== undefined && servers !== "") {
    if (
      typeof servers !== "string" ||
      !servers.split(",").every((s) => serverAddress.safeParse(s).success)
    )
      return "Error: Supply comma-separated IP addresses with optional @vrf suffixes.";
    if (servers.includes("@") && isRouterOS6Or7172(await routerOSVersion(ctx.device)))
      return "Error: Per-server @vrf suffixes are unavailable on this RouterOS release.";
  }
  if (fields["mdns-repeat-ifaces"]) {
    for (const name of String(fields["mdns-repeat-ifaces"]).split(",")) {
      if (await interfaceNameError(ctx, name))
        return "Error: Supply exact interface names for mdns-repeat-ifaces.";
    }
  }
  const url = fields["use-doh-server"];
  if (url !== undefined && url !== "" && !doh.safeParse(url).success)
    return "Error: Supply a public HTTPS resolver URL.";
}

function listAddress(value: string) {
  const [host, vrf] = value.split("@");
  return canonicalAddress(host!) + (vrf === undefined ? "" : `@${vrf}`);
}

function dnsMatches(key: string, value: string | number | boolean, saved: string) {
  const expected = String(value);
  if (expected === saved) return true;
  if (key === "ttl" || Object.hasOwn(dnsTimers, key)) {
    const nanos = routerOSDurationNanos(expected);
    return nanos !== null && nanos === routerOSDurationNanos(saved);
  }
  if (key === "forward-to" && (expected === "" || expected === "0.0.0.0"))
    return saved === "" || saved === "0.0.0.0";
  if (key === "address" || key === "forward-to")
    return canonicalAddress(expected) === canonicalAddress(saved);
  if (key === "servers" || key === "dns-servers")
    return (
      expected.split(",").map(listAddress).join(";") === saved.split(";").map(listAddress).join(";")
    );
  if (key === "mdns-repeat-ifaces" || key === "doh-servers")
    return expected.replaceAll(",", ";") === saved;
  return false;
}

/** Check the requested DNS fields on the device. Never include resolver URLs or TXT values in errors. */
export async function verifyDns(
  ctx: ToolContext,
  menu: "/ip/dns" | "/ip/dns/static" | "/ip/dns/forwarders",
  fields: DnsFields,
  id?: string,
) {
  const keys: string[] = [];
  const path = menu === "/ip/dns/static" ? "/ip dns static" : "/ip dns forwarders";
  const find = new Cmd(`${path} find where`).opt(".id", id);
  if (menu === "/ip/dns/static") find.raw("and !dynamic");
  for (const [key, value] of Object.entries(fields)) {
    if (key === "copy-from" || key === "place-before") continue;
    if (key === "comment" || key === "regexp" || key === "text")
      find.raw("and").raw(referenceCondition(key, String(value)));
    else if (key === "match-subdomain" && value === false) find.raw("and !match-subdomain");
    else keys.push(key);
  }
  if (!keys.length && menu === "/ip/dns") return;
  const saved =
    menu === "/ip/dns"
      ? await readSettingsValues(ctx, "/ip dns", keys)
      : id
        ? await readRowValues(ctx, path, find, keys)
        : undefined;
  const failed = keys.filter((k, i) => !saved || !dnsMatches(k, fields[k]!, saved[i]!));
  // v6 omits the default A type even for explicit A records.
  if (
    saved &&
    failed.length === 1 &&
    failed[0] === "type" &&
    fields.type === "A" &&
    saved[keys.indexOf("type")] === "" &&
    (await isRouterOS6(ctx))
  )
    return;
  if (
    saved &&
    menu === "/ip/dns/forwarders" &&
    failed.length === 1 &&
    failed[0] === "verify-doh-cert" &&
    saved[keys.indexOf("verify-doh-cert")] === ""
  )
    return hiddenDohCheck;
  if (!saved || failed.length)
    return `Error: DNS settings unconfirmed${id ? ` for ID ${id}` : ""}${saved && failed.length ? ` (${failed.join(", ")})` : ""}. Inspect the configuration before retrying.`;
}

async function addDnsStatic(
  a: StaticRecord & { copy_from?: string; place_before?: string },
  ctx: ToolContext,
): Promise<string> {
  const selector = a.regexp || a.name;
  if (!selector) return "Error: Provide a DNS name or regexp.";
  if ((a.address_list !== undefined || a.match_subdomain !== undefined) && (await isRouterOS6(ctx)))
    return "Error: RouterOS 6 lacks address-list and match-subdomain on static DNS records.";
  const invalid = invalidRecord(a, !a.copy_from);
  if (invalid) return invalid;
  ctx.info(`Adding static DNS entry: ${selector}`);
  const cmd = new Cmd("/ip dns static add")
    .opt("copy-from", a.copy_from)
    .opt("place-before", a.place_before);
  const result = await executeMikrotikCommand(`:put [${recordCommand(cmd, a)}]`, ctx);
  const id = extractCreatedId(result);
  if (!id)
    return looksLikeError(result)
      ? `Failed to add static DNS entry: ${result}`
      : "Error: DNS creation returned no stable ID. Check list_dns_static before retrying.";
  const details = await executeMikrotikCommand(
    new Cmd("/ip dns static print detail where").set(".id", id).build(),
    ctx,
  ).catch(() => "");
  if (readBackUnavailable(details))
    return `Static DNS entry added with ID ${id}. Details unavailable.`;
  const error = await verifyDns(ctx, "/ip/dns/static", dnsFields(a), id);
  if (error) return error;
  return `Static DNS entry added successfully with ID ${id}:\n\n${details}`;
}

async function updateDnsStatic(
  a: StaticRecord & { entry_id: string; unset?: z.infer<typeof clearable>[] },
  ctx: ToolContext,
): Promise<string> {
  ctx.info(`Updating static DNS entry: entry_id=${a.entry_id}`);
  const { entry_id, unset, ...record } = a;
  for (const key of unset ?? []) {
    const field =
      key === "address-list" ? "address_list" : key === "forward-to" ? "forward_to" : key;
    if (record[field] !== undefined) return `Error: Cannot set and clear ${field} together.`;
    record[field] = "";
  }
  if (!Object.values(record).some((value) => value !== undefined)) return "No updates specified.";
  if ((record.name === "" && !record.regexp) || (record.regexp === "" && !record.name))
    return "Error: Supply the replacement name or regexp in the same update.";
  if (
    (record.address_list !== undefined || record.match_subdomain !== undefined) &&
    (await isRouterOS6(ctx))
  )
    return "Error: RouterOS 6 lacks address-list and match-subdomain on static DNS records.";
  // The old match flag survives set and prevents switching to a regexp.
  if (record.name === "" && record.regexp && !(await isRouterOS6(ctx)))
    record.match_subdomain ??= false;
  const invalid = invalidRecord(record);
  if (invalid) return invalid;
  const cmd = recordCommand(new Cmd("/ip dns static set").set("numbers", entry_id), record);
  const result = await executeMikrotikCommand(cmd, ctx);

  if (looksLikeError(result)) return `Failed to update static DNS entry: ${result}`;

  const details = await executeMikrotikCommand(
    new Cmd("/ip dns static print detail where").set(".id", entry_id).build(),
    ctx,
  ).catch(() => "");
  if (readBackUnavailable(details))
    return `Update sent for DNS entry ${entry_id}. Read-back unavailable. Check list_dns_static before retrying.`;
  const error = await verifyDns(ctx, "/ip/dns/static", dnsFields(record), entry_id);
  if (error) return error;
  return `Static DNS entry updated successfully:\n\n${details}`;
}

export const dnsTools: ToolModule = [
  ...dnsForwarderTools,
  defineTool({
    name: "set_dns_servers",
    title: "Configure DNS Resolver Settings",
    annotations: WRITE,
    description:
      "Configures the DNS resolver (`/ip dns set`) — sets upstream server IPs, enables or disables " +
      "forwarding client queries to this router (allow_remote_requests), tunes cache limits " +
      "(cache_size in KiB, cache_max_ttl, max_udp_packet_size, max_concurrent_queries), and " +
      "optionally switches to DNS-over-HTTPS (doh_server URL, verify_doh_cert; use_doh=false turns it off). " +
      "ONLY the settings you give are changed: a setting you leave out keeps its value on the router. " +
      '`servers` is a LIST of addresses, e.g. ["1.1.1.1","8.8.8.8"]; it replaces the whole list. ' +
      "Use this when you need to CHANGE which servers the router queries or how its resolver behaves. " +
      "To read current settings without changing them use get_dns_settings. " +
      "Returns the updated `/ip dns print` output after applying changes.",
    inputSchema: {
      mdns_repeat_ifaces: z
        .string()
        .trim()
        .optional()
        .describe("Comma-separated interface names. Empty text clears mDNS repetition."),
      address_list_extra_time: dnsTimers["address-list-extra-time"].optional(),

      servers: z
        .array(serverAddress)
        .optional()
        .describe(
          'Ordered upstream IPs, optionally with @vrf, e.g. ["192.0.2.1@main","2001:db8::1"]. Use [] to clear the static list. Leave out to keep the servers.',
        ),
      allow_remote_requests: z
        .boolean()
        .optional()
        .describe(
          "Whether the router answers DNS queries from clients. Leave out to keep the current value: turning it off stops DNS for every client that uses the router as its resolver.",
        ),
      max_udp_packet_size: dnsPacketSize
        .optional()
        .describe("Maximum UDP DNS message size in bytes."),
      max_concurrent_queries: routerUint32
        .optional()
        .describe("Maximum simultaneous DNS queries. Zero can prevent resolution."),
      max_concurrent_tcp_sessions: routerUint32
        .optional()
        .describe("Maximum number of simultaneous TCP DNS sessions"),
      query_server_timeout: dnsTimers["query-server-timeout"].optional(),
      query_total_timeout: dnsTimers["query-total-timeout"].optional(),
      cache_size: dnsCacheSize
        .optional()
        .describe("Resolver cache in KiB, including adlist entries."),
      cache_max_ttl: dnsTimers["cache-max-ttl"].optional(),
      use_doh: z
        .boolean()
        .optional()
        .describe(
          "false turns DNS-over-HTTPS off (clears the DoH server). true needs doh_server. Leave out to keep DoH as it is.",
        ),
      doh_server: z
        .union([doh, z.literal("")])
        .optional()
        .describe("DNS-over-HTTPS server URL. Giving it turns DoH on."),
      verify_doh_cert: z
        .boolean()
        .optional()
        .describe("Whether the DoH server's certificate is checked. Leave out to keep the value."),
      doh_max_server_connections: dohLimit
        .optional()
        .describe("Maximum concurrent connections to the DoH server"),
      doh_max_concurrent_queries: dohLimit
        .optional()
        .describe("Maximum concurrent queries over DoH"),
      doh_timeout: dnsTimers["doh-timeout"].optional(),
      vrf: z
        .string()
        .optional()
        .describe(
          "VRF in which the resolver answers remote clients. Use address@vrf in servers for upstream routing.",
        ),
    },
    async handler(a, ctx) {
      if (a.use_doh === true && !a.doh_server)
        return "Not run: use_doh=true needs doh_server (the DoH URL). Nothing was changed.";
      if (a.use_doh === false && a.doh_server)
        return "Not run: use_doh=false turns DoH off, but doh_server was given too. Give one of them. Nothing was changed.";

      // Only what the caller gave is written. A setting that is left out keeps
      // its value on the router: this tool once reset allow-remote-requests to
      // "no" on every call, which stops DNS for the clients of the router.
      const cmd = new Cmd("/ip dns set");
      if (a.servers !== undefined) cmd.set("servers", a.servers.join(","));
      if (a.mdns_repeat_ifaces !== undefined) cmd.set("mdns-repeat-ifaces", a.mdns_repeat_ifaces);
      cmd
        .bool("allow-remote-requests", a.allow_remote_requests)
        .opt("max-udp-packet-size", a.max_udp_packet_size)
        .opt("max-concurrent-queries", a.max_concurrent_queries)
        .opt("max-concurrent-tcp-sessions", a.max_concurrent_tcp_sessions)
        .opt("query-server-timeout", a.query_server_timeout)
        .opt("query-total-timeout", a.query_total_timeout)
        .opt("address-list-extra-time", a.address_list_extra_time)
        .opt("cache-size", a.cache_size)
        .opt("cache-max-ttl", a.cache_max_ttl)
        .opt("vrf", a.vrf);

      if (a.use_doh === false || a.doh_server === "") cmd.set("use-doh-server", "");
      cmd
        .opt("use-doh-server", a.doh_server)
        .bool("verify-doh-cert", a.verify_doh_cert)
        .opt("doh-max-server-connections", a.doh_max_server_connections)
        .opt("doh-max-concurrent-queries", a.doh_max_concurrent_queries)
        .opt("doh-timeout", a.doh_timeout);

      const command = cmd.build();
      if (command === "/ip dns set")
        return "Not run: no setting was given. Give at least one, for example servers. Nothing was changed.";
      const { use_doh, doh_server, servers, ...rest } = a;
      const fields = dnsFields({
        ...rest,
        servers: servers?.join(","),
        use_doh_server: use_doh === false ? "" : doh_server,
      });
      const problem = await resolverError(ctx, fields);
      if (problem) return problem;
      ctx.info("Updating DNS resolver settings");
      const result = await executeMikrotikCommand(command, ctx);

      if (looksLikeError(result)) return `Failed to update DNS settings: ${result}`;

      const error = await verifyDns(ctx, "/ip/dns", fields);
      if (error) return error;
      const details = await executeMikrotikCommand("/ip dns print", ctx);
      return `DNS settings updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "get_dns_settings",
    title: "Get DNS Resolver Settings",
    annotations: READ,
    description:
      "Reads the current DNS resolver configuration (`/ip dns print`) — upstream server IPs, " +
      "allow-remote-requests flag, cache-size, cache-max-ttl, max-udp-packet-size, " +
      "max-concurrent-queries, and DNS-over-HTTPS settings. " +
      "To change these settings use set_dns_servers. " +
      "For cache entry counts and utilization metrics use get_dns_cache_statistics. " +
      "Returns the full `/ip dns print` settings block.",
    async handler(_a, ctx) {
      ctx.info("Getting DNS settings");
      const result = await executeMikrotikCommand("/ip dns print", ctx);
      return isEmpty(result) ? "Unable to retrieve DNS settings." : `DNS SETTINGS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_dns_static",
    title: "Add DNS Static Record",
    annotations: WRITE,
    description:
      "Creates a static DNS record in `/ip dns static` — the local override table that answers " +
      "DNS queries before upstream resolvers are consulted. Use address for A or AAAA, cname for CNAME, ns for NS, " +
      "mx_exchange for MX, text for TXT, srv_target for SRV or forward_to for FWD. NXDOMAIN needs no data. " +
      "MX preference and SRV priority, weight and port may be omitted or set to zero. " +
      "A regexp replaces the name for wildcard hostname matching — for a simpler regexp-only " +
      "interface use add_dns_regexp instead. " +
      "To inspect existing records use list_dns_static. " +
      "Returns the created entry's full detail including its `.id`.",
    inputSchema: {
      ...recordFields,
      name: z.string().trim().min(1).optional(),
      regexp: z.string().min(1).optional(),
      copy_from: rowId.optional(),
      place_before: rowId.optional(),
    },
    handler: addDnsStatic,
  }),

  defineTool({
    name: "list_dns_static",
    title: "List DNS Static Records",
    annotations: READ,
    description:
      "Lists static DNS records from `/ip dns static print` — the local resolver override table. " +
      "Supports optional filters: name_filter (substring match on hostname), address_filter " +
      '(substring match on IP), type_filter (exact record type, e.g. "A", "CNAME", "MX"), ' +
      "disabled_only (only disabled entries), regexp_only (only regexp-pattern entries). " +
      "Use forwarding_fields or forward_to to see explicit forward-to and match-subdomain values. Inspect named groups with list_dns_forwarders. " +
      "Use count_only with the same filters to return just the number of matches. " +
      "To retrieve full field detail for one specific entry by `.id` use get_dns_static. " +
      "Returns a table of all matching static DNS records with their `.id` values.",
    inputSchema: {
      name_filter: z.string().optional(),
      address_filter: z.string().optional(),
      type_filter: recordType.optional(),
      exact_name: z
        .string()
        .min(1)
        .optional()
        .describe("Exact hostname, without regex interpretation."),
      count_only: z
        .boolean()
        .optional()
        .describe("Return just the filtered record count, including zero."),
      forward_to: z
        .string()
        .min(1)
        .optional()
        .describe("Exact FWD target IP or named resolver group. Implies forwarding_fields."),
      forwarding_fields: z
        .boolean()
        .optional()
        .describe("Project ID, name, regexp, type, forward-to, match-subdomain and disabled."),
      disabled_only: z.boolean().default(false),
      regexp_only: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Listing static DNS entries with filters: name=${a.name_filter}`);

      const filters: string[] = [];
      if (a.exact_name) filters.push(`name=${quoted(a.exact_name)}`);
      if (a.name_filter) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.address_filter) filters.push(`address~${quoted(a.address_filter)}`);
      if (a.type_filter) filters.push(`type=${quoted(a.type_filter)}`);
      if (a.disabled_only) filters.push("disabled=yes");
      if (a.regexp_only) filters.push('regexp~"."');
      if (a.forward_to) filters.push(`forward-to=${quoted(a.forward_to)}`);
      const where = filters.length ? `where ${filters.join(" and ")}` : undefined;
      if (a.count_only) {
        const count = await executeMikrotikCommand(
          new Cmd("/ip dns static print count-only").raw(where).build(),
          ctx,
        );
        return /^\d+$/.test(count.trim())
          ? count.trim()
          : "Error: Unable to count static DNS entries.";
      }
      if (a.forwarding_fields || a.forward_to) {
        const rows = await projectedRecords(
          new Cmd("/ip dns static print as-value")
            .set("proplist", "name,regexp,type,forward-to,match-subdomain,disabled")
            .raw(where),
          [".id", "name", "regexp", "type", "forward-to", "match-subdomain", "disabled"],
          ctx,
        );
        if (!rows) return "Error: Could not read static DNS forwarding fields.";
        return rows.length
          ? JSON.stringify(rows)
          : "No static DNS entries found matching the criteria.";
      }

      const read = new Cmd("/ip dns static print detail show-ids").raw(where).build();
      const result = await executeMikrotikCommand(
        (await isRouterOS6(ctx)) ? legacyPrint(read) : read,
        ctx,
      );
      return isEmpty(result)
        ? "No static DNS entries found matching the criteria."
        : `STATIC DNS ENTRIES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_dns_static",
    title: "Get DNS Static Record Detail",
    annotations: READ,
    description:
      "Retrieves full detail of a single static DNS record (`/ip dns static print detail where .id=…`). " +
      "Use when you need all field values for one known entry rather than a table of all records. " +
      "The `entry_id` is the `.id` returned by list_dns_static. " +
      "For a table of all records (or to search by name/address/type) use list_dns_static. " +
      "Returns full detail by default. Supply fields for selected RouterOS properties, including forward-to. An empty value is distinct from a missing record.",
    inputSchema: {
      entry_id: rowId,
      fields: z
        .array(staticField)
        .min(1)
        .max(staticField.options.length)
        .optional()
        .describe(
          "Explicit property names, e.g. forward-to and match-subdomain. The ID is always included.",
        ),
    },
    async handler(a, ctx) {
      ctx.info(`Getting static DNS entry details: entry_id=${a.entry_id}`);
      if (a.fields) {
        const rows = await projectedRecords(
          new Cmd("/ip dns static print as-value")
            .set("proplist", [...new Set(a.fields)].join(","))
            .raw("where")
            .set(".id", a.entry_id),
          [".id", ...new Set<string>(a.fields)],
          ctx,
        );
        if (rows?.length === 0) return `Static DNS entry with ID '${a.entry_id}' not found.`;
        if (rows?.length !== 1 || rows[0][".id"].toUpperCase() !== a.entry_id.toUpperCase())
          return "Error: Could not verify selected static DNS properties.";
        return JSON.stringify(rows[0]);
      }
      const result = await executeMikrotikCommand(
        `/ip dns static print detail where .id=${quoteValue(a.entry_id)}`,
        ctx,
      );
      return isEmpty(result)
        ? `Static DNS entry with ID '${a.entry_id}' not found.`
        : `STATIC DNS ENTRY DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "update_dns_static",
    title: "Update DNS Static Record",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies fields on an existing static DNS record (`/ip dns static set`) — can update the " +
      "hostname (name), record-type data (address, cname, mx_preference, mx_exchange, text, srv " +
      "fields), ttl, comment, disabled state, or regexp pattern. Clear comment, text, address_list or forward_to " +
      "with an empty string. To switch between name and regexp, clear one and supply the other together. " +
      "The `entry_id` is the `.id` from list_dns_static. " +
      "To activate or deactivate without touching other fields use enable_dns_static or " +
      "disable_dns_static. " +
      "Returns the updated entry's full detail.",
    inputSchema: {
      ...recordFields,
      entry_id: rowId,
      unset: z
        .array(clearable)
        .optional()
        .describe("Clear optional data. To clear name or regexp, also provide its replacement."),
    },
    handler: updateDnsStatic,
  }),

  defineTool({
    name: "remove_dns_static",
    title: "Remove DNS Static Record",
    annotations: DESTRUCTIVE,
    description:
      "Permanently deletes a static DNS record from `/ip dns static` — verifies the entry exists " +
      "first via a count-only check, then runs `/ip dns static remove`. " +
      "The `entry_id` is the `.id` from list_dns_static. " +
      "To temporarily suppress a record without deleting it use disable_dns_static. " +
      "Returns confirmation of deletion, or a not-found message if the ID does not exist.",
    inputSchema: { entry_id: rowId },
    async handler(a, ctx) {
      ctx.info(`Removing static DNS entry: entry_id=${a.entry_id}`);

      const count = await executeMikrotikCommand(
        `/ip dns static print count-only where .id=${quoteValue(a.entry_id)}`,
        ctx,
      );
      if (count.trim() === "0") return `Static DNS entry with ID '${a.entry_id}' not found.`;
      if (count.trim() !== "1")
        return "Error: Could not verify a single DNS record. Nothing removed.";

      const result = await executeMikrotikCommand(
        new Cmd("/ip dns static remove").set("numbers", a.entry_id).build(),
        ctx,
      );
      if (looksLikeError(result)) return `Failed to remove static DNS entry: ${result}`;

      const check = new Cmd("/ip dns static print count-only where").set(".id", a.entry_id);
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
        return "Error: DNS removal unconfirmed. Read the record before retrying.";
      return `Static DNS entry with ID '${a.entry_id}' removed successfully.`;
    },
  }),

  defineTool({
    name: "enable_dns_static",
    title: "Enable DNS Static Record",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Re-activates a disabled static DNS record (`/ip dns static set disabled=no`) so it " +
      "participates in local DNS resolution again. " +
      "The `entry_id` is the `.id` from list_dns_static. " +
      "To suppress a record temporarily use disable_dns_static. " +
      "To permanently delete use remove_dns_static. " +
      "Returns the updated entry's full detail.",
    inputSchema: { entry_id: rowId },
    handler: (a, ctx) => updateDnsStatic({ entry_id: a.entry_id, disabled: false }, ctx),
  }),

  defineTool({
    name: "disable_dns_static",
    title: "Disable DNS Static Record",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Deactivates a static DNS record (`/ip dns static set disabled=yes`) without deleting it — " +
      "the entry is retained but ignored during resolution. " +
      "The `entry_id` is the `.id` from list_dns_static. " +
      "To re-activate use enable_dns_static. " +
      "To permanently delete use remove_dns_static. " +
      "Returns the updated entry's full detail.",
    inputSchema: { entry_id: rowId },
    handler: (a, ctx) => updateDnsStatic({ entry_id: a.entry_id, disabled: true }, ctx),
  }),

  defineTool({
    name: "get_dns_cache",
    title: "Get DNS Cache Entries",
    annotations: READ,
    description:
      "Lists all hostnames currently held in the router's DNS resolver cache (`/ip dns cache print`). " +
      "Use to inspect what the router has already resolved and what is available without re-querying " +
      "upstream servers. " +
      "For summary statistics (cache-size, cache-used, cache-max-ttl, total entry count) use " +
      "get_dns_cache_statistics. " +
      "To clear the cache use flush_dns_cache. " +
      "Use all_records for answers, answer for an exact match or answer_prefix for a literal prefix.",
    inputSchema: cacheFilters,
    async handler(a, ctx) {
      ctx.info("Getting DNS cache");
      const result = await executeMikrotikCommand(cacheRead(a, false), ctx);
      if (looksLikeError(result)) return "Error: DNS cache read failed.";
      return isEmpty(result) ? "DNS cache is empty." : `DNS CACHE:\n\n${result}`;
    },
  }),

  defineTool({
    name: "flush_dns_cache",
    title: "Flush DNS Cache",
    annotations: DESTRUCTIVE,
    description:
      "Clears all cached DNS entries from the router's resolver (`/ip dns cache flush`) — forces " +
      "the router to re-query upstream servers for all subsequent lookups. " +
      "Use after changing upstream servers or adding static records to evict stale cached responses. " +
      "To inspect the cache before flushing use get_dns_cache. " +
      "Returns confirmation of the flush.",
    async handler(_a, ctx) {
      ctx.info("Flushing DNS cache");
      const result = await executeMikrotikCommand("/ip dns cache flush", ctx);
      return result.trim() ? `Flush result: ${result}` : "DNS cache flushed successfully.";
    },
  }),

  defineTool({
    name: "get_dns_cache_statistics",
    title: "Get DNS Cache Statistics",
    annotations: READ,
    description:
      "Reports DNS cache utilization metrics — extracts cache-size, cache-used, and cache-max-ttl " +
      "from `/ip dns print`, then appends the live count of cached entries from " +
      "`/ip dns cache print count-only`. " +
      "Use to assess cache utilization without listing every entry. Works on RouterOS v6 and v7 " +
      "(there is no `/ip dns cache print stats` command). " +
      "To see all cached entries use get_dns_cache. " +
      "To change cache-size or cache-max-ttl use set_dns_servers. " +
      "Cache settings are global. Filter the count by answer or answer_prefix, as in get_dns_cache.",
    inputSchema: cacheFilters,
    async handler(a, ctx) {
      ctx.info("Getting DNS cache statistics");
      const read = cacheRead(a, true);
      // RouterOS exposes cache stats on the DNS settings, not as a cache sub-command.
      const settings = await executeMikrotikCommand("/ip dns print", ctx);
      if (looksLikeError(settings)) return `Failed to get DNS cache statistics: ${settings}`;
      if (isEmpty(settings)) return "Unable to retrieve DNS cache statistics.";

      // Keep just the cache-related fields (cache-size, cache-used, cache-max-ttl).
      const cacheLines = settings.split("\n").filter((l) => l.toLowerCase().includes("cache"));
      const stats = cacheLines.length ? cacheLines.join("\n") : settings.trim();

      // Add the live count of cached entries.
      const count = (await executeMikrotikCommand(read, ctx)).trim();
      if (
        looksLikeError(count) ||
        ((a.exact_name || read.includes("cache all")) && !/^\d+$/.test(count))
      )
        return "Error: DNS cache count unavailable.";
      const entryLine = /^\d+$/.test(count) ? `cached-entries: ${count}\n` : "";

      return `DNS CACHE STATISTICS:\n\n${entryLine}${stats}`;
    },
  }),

  defineTool({
    name: "add_dns_regexp",
    title: "Add DNS Regexp Static Record",
    annotations: WRITE,
    description:
      "Creates a regexp-pattern static DNS record (`/ip dns static add`) that matches any hostname " +
      "satisfying the given regular expression and resolves it to a fixed IP address (IPv4 or IPv6) — useful for " +
      "wildcard domains, captive portals, or ad-blocking. " +
      "Simplified interface requiring only `regexp` (RouterOS regex) and `address` (IPv4 or IPv6), plus " +
      "optional `ttl` (default 1d), `comment`, and `disabled`. " +
      "For full record-type support (CNAME, MX, SRV, TXT) " +
      "use add_dns_static. " +
      "Returns the created entry's full detail including its `.id`.",
    inputSchema: {
      regexp: z.string().trim().min(1),
      place_before: rowId.optional(),
      address: recordFields.address.unwrap(),
      ttl: dnsTtl.default("1d"),
      comment: z.string().optional(),
      disabled: z.boolean().default(false),
    },
    handler: (a, ctx) =>
      addDnsStatic(
        {
          address: a.address,
          regexp: a.regexp,
          place_before: a.place_before,
          ttl: a.ttl,
          comment: a.comment,
          disabled: a.disabled,
        },
        ctx,
      ),
  }),

  defineTool({
    name: "test_doh_endpoint",
    title: "Test a DNS-over-HTTPS Resolver From the Router",
    annotations: WRITE,
    description:
      "Send one in-memory DNS wire POST to an approved HTTPS resolver using RouterOS fetch with certificate verification, no redirects and no DNS configuration changes. Reports elapsed milliseconds including SSH, HTTP status, DNS response code and answer count. Requires RouterOS fetch status codes and :convert.",
    inputSchema: {
      url: z
        .string()
        .url()
        .max(2048)
        .describe(
          "HTTPS endpoint without credentials, query or fragment, e.g. https://resolver.example/dns-query",
        ),
      name: z.hostname().max(253).describe("DNS name to query"),
      type: z.enum(["A", "AAAA"]).default("A"),
      destination_ip: z
        .union([z.ipv4(), z.ipv6()])
        .optional()
        .describe(
          "Connect to this address while preserving the URL hostname for SNI and verification",
        ),
      timeout_seconds: z.number().int().min(1).max(10).default(5),
    },
    async handler(a, ctx) {
      const url = new URL(a.url);
      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        /[?#\\\s@]/.test(a.url) ||
        !z.hostname().safeParse(url.hostname).success ||
        z.ipv4().safeParse(url.hostname).success
      )
        return "Error: Use an approved HTTPS hostname without credentials, query or fragment.";
      const wire = dnsPacket
        .encode({
          id: 0,
          type: "query",
          flags: dnsPacket.RECURSION_DESIRED,
          questions: [{ name: a.name, type: a.type }],
        })
        .toString("hex");
      const timeout = `${a.timeout_seconds}s`;
      const fetch = new Cmd("/tool fetch")
        .set("url", url.href)
        .opt("address", a.destination_ip)
        .set("check-certificate", "yes")
        .set("http-max-redirect-count", 0)
        .set("duration", timeout)
        .set("idle-timeout", timeout)
        .set("output", "user")
        .raw("as-value")
        .set("http-method", "post")
        .set(
          "http-header-field",
          "Content-Type:application/dns-message,Accept:application/dns-message",
        )
        .raw(`http-data=[:convert "${wire}" from=hex to=raw]`)
        .build();
      const command = `:local dohResult [${fetch}]; :put (($dohResult->"status")."|".($dohResult->"code")."|".[:convert ($dohResult->"data") to=hex])`;
      const start = performance.now();
      let reply: string;
      try {
        reply = // Keep the WRITE permission gate for outbound traffic. This fileless request
          // needs the one-shot channel timeout and must not stall a Safe Mode session.
          (
            await executeMikrotikCommand(
              command,
              { ...ctx, risk: "READ" },
              { maxMs: a.timeout_seconds * 1000 + 2000 },
            )
          ).trim();
      } catch (error) {
        reply = error instanceof Error ? error.message : "failed";
      }
      const elapsed_ms = Math.round(performance.now() - start);
      const [status, code, data] = reply.split("|");
      const http_status =
        Number(status === "finished" ? code : reply.match(/\bstatus (\d{3})\b/i)?.[1]) || null;
      const fail = (reason: string) =>
        `Error: ${reason} (elapsed_ms=${elapsed_ms}, http_status=${http_status ?? "unavailable"})`;
      if (status !== "finished") {
        if (/certificate|name verification|SSL:|TLS handshake/i.test(reply))
          return fail("TLS verification failed");
        if (
          /timeout|timed out|^(requesting|connecting|downloading|resolving)\|/i.test(reply) ||
          (!reply && elapsed_ms >= a.timeout_seconds * 1000)
        )
          return fail("DoH timeout");
        return fail("DoH transfer failed or unsupported");
      }
      if (!http_status || http_status < 200 || http_status >= 300)
        return fail("Missing or unsuccessful HTTP status");
      try {
        if (
          !data ||
          data.length < 24 ||
          data.length > 131070 ||
          data.length % 2 ||
          !/^[a-f0-9]+$/i.test(data)
        )
          return fail("Malformed DNS response");
        const buf = Buffer.from(data, "hex");
        const packet = dnsPacket.decode(buf);
        const q = packet.questions?.[0];
        if (
          dnsPacket.decode.bytes !== buf.length ||
          packet.id !== 0 ||
          !packet.flag_qr ||
          packet.flag_tc ||
          buf[2]! & 0x78 ||
          packet.questions?.length !== 1 ||
          !q ||
          q.name.toLowerCase() !== a.name.toLowerCase() ||
          q.type !== a.type ||
          q.class !== "IN"
        )
          return fail("Malformed or mismatched DNS response");
        return JSON.stringify({
          elapsed_ms,
          http_status,
          rcode: buf[3]! & 15,
          answer_count: packet.answers?.length,
        });
      } catch {
        return fail("Malformed DNS response");
      }
    },
  }),
  defineTool({
    name: "test_dns_query",
    title: "Test DNS Resolution From Router",
    annotations: READ,
    description:
      "Resolves a hostname using the router's own DNS resolver (`:put [:resolve ...]`) — tests what address " +
      "the router itself would obtain for a given name. Optionally directs the query to a specific " +
      'upstream `server` (IP). `type` is "A" (IPv4 only, default), "AAAA" (IPv6 only), ' +
      '"ANY" (IPv4 then IPv6 fallback), or "ANY6" (IPv6 then IPv4 fallback). ' +
      "Returns one resolved IP address, not all DNS records; MX queries are not supported. " +
      "Use to verify DNS reachability, that a static record override is active, or that DoH is " +
      "working — all from the router's perspective, not from a client behind it. " +
      "Queries with an explicit server are not cached by RouterOS.",
    inputSchema: {
      name: z.string().trim().min(1).describe("DNS name to resolve, e.g. example.com"),
      server: z.string().trim().min(1).optional().describe("Optional DNS server IP address"),
      type: z.enum(["A", "AAAA", "ANY", "ANY6"]).default("A"),
    },
    async handler(a, ctx) {
      ctx.info(`Testing DNS query: name=${a.name}, type=${a.type}`);

      const typeMap = { A: "ipv4", AAAA: "ipv6", ANY: "any", ANY6: "any6" } as const;
      const type = typeMap[a.type as keyof typeof typeMap];
      const result = await executeMikrotikCommand(
        dnsResolveCommand(
          a.name,
          a.server,
          type === "ipv4" && (await isRouterOS6(ctx)) ? undefined : type,
        ),
        ctx,
      );
      if (looksLikeError(result)) return `Failed to resolve ${a.name}: ${result}`;
      return isEmpty(result)
        ? `Failed to resolve ${a.name}`
        : `DNS QUERY RESULT for ${a.name}:\n\n${result}`;
    },
  }),

  defineTool({
    name: "export_dns_config",
    title: "Export DNS Configuration to File",
    annotations: WRITE,
    description:
      "Exports the full DNS configuration (resolver settings and static records) to a RouterOS " +
      "script file on the router's flash storage (`/ip dns export file=<filename>`). " +
      "The router appends `.rsc` to the filename automatically; defaults to `dns_config.rsc`. " +
      "The exported file can be imported on another RouterOS device to replicate DNS configuration. " +
      "To read current settings as structured output without writing a file use get_dns_settings. " +
      "To list static records use list_dns_static. " +
      "Returns the filename of the exported `.rsc` file on the router.",
    inputSchema: { filename: z.string().optional() },
    async handler(a, ctx) {
      ctx.info("Exporting DNS configuration");

      const filename = a.filename || "dns_config";
      const result = await executeMikrotikCommand(
        `/ip dns export file=${quoteValue(filename)}`,
        ctx,
      );
      return result.trim()
        ? `Export result: ${result}`
        : `DNS configuration exported to ${filename}.rsc`;
    },
  }),
];
