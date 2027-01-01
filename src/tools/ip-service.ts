import { isRouterOS6, legacyPrint, tlsVersionError } from "../core/routeros-v6";
import { projectedRows } from "./_projected-rows";
import { fetchKv } from "../utils/safe-exec";
/**
 * IP management services — `/ip service`.
 *
 * The built-in management service ports (telnet, ftp, www, ssh, www-ssl, api,
 * api-ssl, winbox). Useful for hardening: restrict ports/source addresses or
 * disable the insecure services (telnet/ftp/www).
 */
import { z } from "zod";
import { tlsVersion, portNumber } from "../core/schema";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolContext } from "../core/context";
import { DANGEROUS, WRITE_IDEMPOTENT, WRITE, READ, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  looksLikeError,
  isEmpty,
  portConflictError,
  parseItemId,
  commandRejection,
  commandUnsupported,
  Cmd,
  quoted,
} from "../core/routeros";

/**
 * Select exactly the ONE configurable `/ip service` row for a name.
 *
 * A bare `[find name="telnet"]` can match more than one row: RouterOS also
 * carries dynamic service entries (flagged `D`), and handing `set`/`disable`
 * two ids makes the device reject the whole command with
 * `failure: this is configured elsewhere (/ip/service/set *0 = telnet)`.
 * That failure is indistinguishable at a glance from a port collision, so it
 * used to surface as a bogus "that port is already used by …" message and
 * blocked hardening outright. `and !dynamic` narrows to the static row; when no
 * dynamic row exists it selects the same single row as before.
 */
const staticService = (name: string): string => `[find name=${quoted(name)} and !dynamic]`;

export const serviceSessions = z.int().min(1).max(1000);
const serviceFilters = {
  show_ids: z
    .boolean()
    .optional()
    .describe("Include the stable .id used by reset_routeros_properties."),
  static_only: z.boolean().optional().describe("Exclude dynamic listeners and client connections."),
};

/** Identify configurable service rows even when a dynamic listener shares a name. */
async function serviceDetails(
  ctx: { device?: string },
  a: { name?: string; show_ids?: boolean; static_only?: boolean },
) {
  const cmd = new Cmd("/ip service print detail");
  if (a.show_ids) cmd.raw("show-ids");
  if (a.name !== undefined) cmd.raw("where").set("name", a.name);
  if (a.static_only) cmd.raw(a.name === undefined ? "where !dynamic" : "and !dynamic");
  const read = cmd.build();
  return a.show_ids && (await isRouterOS6(ctx)) ? legacyPrint(read) : read;
}

const webModules = z.enum([
  "index-plain",
  "webfig-plain",
  "graphs-plain",
  "rest-plain",
  "crl-plain",
  "scep-plain",
  "acme-plain",
  "index-secure",
  "webfig-secure",
  "graphs-secure",
  "rest-secure",
]);
const webSettings = z
  .partialRecord(webModules, z.boolean())
  .refine((v) => Object.keys(v).length > 0);
async function readWebSettings(ctx: ToolContext) {
  const raw = await executeMikrotikCommand(
    new Cmd("/ip service webserver print as-value").jsonResult(true),
    ctx,
  ).catch(commandRejection);
  if (raw === undefined) return "Error: Webserver settings read failed. Check connectivity.";
  if (commandUnsupported(raw)) return "Error: Webserver settings are unavailable on this router.";
  if (looksLikeError(raw)) return "Error: RouterOS rejected the webserver settings read.";
  try {
    const data = JSON.parse(raw);
    return webSettings.parse(
      Object.fromEntries(
        webModules.options.filter((k) => Object.hasOwn(data, k)).map((k) => [k, data[k]]),
      ),
    );
  } catch {
    return "Error: Invalid webserver settings response.";
  }
}

const backend = z.object({
  "ip-address": z.union([z.ipv4(), z.ipv6()]),
  port: portNumber(),
  certificate: z
    .string()
    .min(1)
    .max(255)
    .regex(/^[^\p{C}]+$/u),
});
const reverseProxyPage = (includeBackend?: boolean) =>
  z.object({
    rows: z
      .array(
        z.object({
          id: z.string().regex(/^\*[0-9a-f]{1,16}$/i),
          sni: z
            .string()
            .max(253)
            .regex(/^[^\p{C}\s]*$/u),
          disabled: z.boolean(),
          ...(includeBackend ? backend.shape : {}),
        }),
      )
      .max(50),
    total: z.number().int().nonnegative(),
  });

export const ipServiceTools: ToolModule = [
  defineTool({
    name: "get_webserver_settings",
    title: "Get RouterOS Webserver Modules",
    annotations: READ,
    description:
      "Read the supported /ip service webserver modules for plain HTTP and HTTPS independently of parent listeners. Missing settings are unavailable.",
    inputSchema: {},
    async handler(_, ctx) {
      const settings = await readWebSettings(ctx);
      return typeof settings === "string" ? settings : JSON.stringify(settings);
    },
  }),
  defineTool({
    name: "update_webserver_settings",
    title: "Update RouterOS Webserver Modules",
    annotations: DANGEROUS,
    description:
      "Change selected /ip service webserver modules only. Disabling WebFig or REST can cut access. Enabling plain HTTP can expose management traffic. Verify alternate access first. Does not change listener settings.",
    inputSchema: {
      settings: webSettings.describe(
        "One or more module names from get_webserver_settings mapped to enabled booleans.",
      ),
      confirm_access: z.literal(true).describe("Confirm alternate access and intended exposure."),
    },
    async handler({ settings, confirm_access }, ctx) {
      if (!confirm_access) throw new Error("Confirm alternate access first.");
      const changes = Object.entries(webSettings.parse(settings));
      const before = await readWebSettings(ctx);
      if (typeof before === "string") return before;
      const cmd = new Cmd("/ip service webserver set");
      for (const [field, enabled] of changes) {
        if (!Object.hasOwn(before, field)) return `Error: Unsupported webserver module ${field}`;
        cmd.bool(field, enabled);
      }
      const reply = await executeMikrotikCommand(cmd.build(), ctx).catch(commandRejection);
      if (reply && looksLikeError(reply)) return "Error: RouterOS rejected the webserver change.";
      const after = await readWebSettings(ctx);
      const expected = { ...before, ...settings };
      if (
        typeof after === "string" ||
        webModules.options.some((key) => after[key] !== expected[key])
      )
        return "Error: Webserver settings unconfirmed. Check get_webserver_settings before retrying.";
      return JSON.stringify(after);
    },
  }),
  defineTool({
    name: "add_reverse_proxy_record",
    title: "Add HTTPS Reverse Proxy SNI Record",
    annotations: WRITE,
    description:
      "Add one /ip reverse-proxy SNI record for an exact DNS host, IP backend and certificate name. Defaults to disabled. Enabling may expose the backend through an existing listener. No listener changes.",
    inputSchema: {
      sni: z
        .hostname()
        .min(1)
        .max(253)
        .refine((value) => !/^[\d.]+$/.test(value), "Expected a DNS host name.")
        .toLowerCase(),
      ip_address: backend.shape["ip-address"],
      port: portNumber(),
      certificate: backend.shape.certificate.describe("Installed certificate name or none."),
      disabled: z.boolean().default(true),
    },
    async handler(a, ctx) {
      const find = new Cmd("/ip reverse-proxy find where").set("sni", a.sni);
      const add = new Cmd("/ip reverse-proxy add")
        .set("sni", a.sni)
        .set("ip-address", a.ip_address)
        .set("port", a.port)
        .set("certificate", a.certificate)
        .bool("disabled", a.disabled);
      const raw = await executeMikrotikCommand(
        `:if ([:len [${find.build()}]]=0) do={ :put [${add.build()}] } else={ :put "exists" }`,
        ctx,
      ).catch((error) => commandRejection(error) ?? "");
      if (raw.trim() === "exists") return "Error: This SNI already exists.";
      if (looksLikeError(raw)) return "Error: RouterOS rejected the reverse proxy record.";
      const id = parseItemId(raw);
      const uncertain =
        "Error: Reverse proxy addition unconfirmed. Check list_reverse_proxy_records with include_backend before retrying.";
      if (!id?.startsWith("*")) return uncertain;
      const verify = new Cmd("/ip reverse-proxy print count-only where")
        .set(".id", id)
        .raw("and")
        .set("sni", a.sni)
        .raw("and")
        .set("ip-address", a.ip_address)
        .raw("and")
        .set("port", a.port)
        .raw("and")
        .set("certificate", a.certificate)
        .raw("and")
        .bool("disabled", a.disabled);
      const count = await executeMikrotikCommand(verify.build(), ctx).catch(() => "");
      return count.trim() === "1" ? `Reverse proxy record ${id} verified.` : uncertain;
    },
  }),
  defineTool({
    name: "inspect_management_access",
    title: "Inspect bridge ports and management service restrictions",
    annotations: READ,
    description:
      "Read one bridge, its ports, global bridge firewall settings and one static IP service. Use preflight_management_access to evaluate proposed reachability. Preview create_bridge_filter_rule, create_filter_rule, create_nat_rule, create_mangle_rule or set_ip_service with preview=true. Keep each returned stable ID for removal in the same table.",
    inputSchema: { bridge: z.string().trim().min(1), service: z.string().trim().min(1) },
    async handler(a, ctx) {
      const bridge = await projectedRows(
        new Cmd("/interface bridge print"),
        [".id", "name", "vlan-filtering", "pvid", "protocol-mode", "disabled"],
        ctx,
        new Cmd("where").set("name", a.bridge),
      );
      if (bridge?.length !== 1) return "Error: Bridge missing or unavailable.";
      const settings = await fetchKv("/interface bridge settings print", ctx);
      const ports = await projectedRows(
        new Cmd("/interface bridge port print"),
        [".id", "interface", "pvid", "frame-types", "ingress-filtering", "disabled"],
        ctx,
        new Cmd("where").set("bridge", a.bridge),
      );
      const serviceWhere = new Cmd("where").set("name", a.service).raw("and !dynamic");
      const fields = [".id", "name", "port", "disabled", "vrf"];
      const read = (key: string) =>
        projectedRows(new Cmd("/ip service print"), [...fields, key], ctx, serviceWhere);
      const current = await read("address");
      const services =
        current?.[0]?.address === undefined ? ((await read("available-from")) ?? current) : current;
      const service = services?.length === 1 ? services[0] : undefined;
      return JSON.stringify({
        bridge: bridge[0],
        settings: Object.keys(settings).length ? settings : "unavailable",
        ports: ports ?? "unavailable",
        service: service ?? "unavailable",
        allowed_sources: service?.address ?? service?.["available-from"] ?? "unavailable",
      });
    },
  }),
  defineTool({
    name: "list_reverse_proxy_records",
    title: "List HTTPS Reverse Proxy SNI Records",
    annotations: READ,
    description:
      "Inventory the selected router's /ip/reverse-proxy SNI records. Set disabled=false to select enabled records or true for disabled records. Use count_only=true to return just the filtered count. Otherwise return up to 50 records per page with stable ID, SNI and disabled state. Use include_backend to include ip-address, port and certificate. Comments are omitted. Use list_ip_services separately for listener state.",
    inputSchema: {
      disabled: z
        .boolean()
        .optional()
        .describe("Select only disabled or only enabled SNI records. Omit for all."),
      count_only: z.boolean().optional().describe("Read only the number of matching records."),
      include_backend: z
        .boolean()
        .optional()
        .describe("Include backend IP, port and certificate reference."),
      offset: z
        .number()
        .int()
        .min(0)
        .max(1_000_000)
        .optional()
        .describe("Start of the 50-record page. Defaults to zero."),
    },
    async handler({ disabled, count_only, offset = 0, include_backend }, ctx) {
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000)
        throw new Error("Invalid reverse proxy offset.");
      const filter = new Cmd("")
        .raw(disabled === undefined ? undefined : "where")
        .bool("disabled", disabled)
        .build()
        .trim();
      const find = new Cmd("/ip/reverse-proxy/find").raw(filter).build();
      const count = new Cmd("/ip/reverse-proxy/print count-only").raw(filter).build();
      // Fetch only the requested fields for the selected IDs inside the router.
      // In particular, the plain count command never even reads their SNI.
      const details = include_backend
        ? ';"ip-address"=[:tostr [/ip/reverse-proxy/get $id ip-address]];"port"=[/ip/reverse-proxy/get $id port];"certificate"=[:tostr [/ip/reverse-proxy/get $id certificate]]'
        : "";
      const page = `{ :local ids [${find}]; :local rows [:toarray ""]; :foreach id in=[:pick $ids ${offset} ${offset + 50}] do={ :local sni [/ip/reverse-proxy/get $id sni]; :local off [/ip/reverse-proxy/get $id disabled]; :set ($rows->[:len $rows]) {"id"=[:tostr $id];"sni"=[:tostr $sni];"disabled"=$off${details}}; }; :put [:serialize to=json options=json.no-string-conversion value={"rows"=$rows;"total"=[:len $ids]}]; }`;
      let raw: string;
      try {
        raw = (
          await executeMikrotikCommand(count_only ? count : page, ctx, { maxMs: 6000 })
        ).trim();
      } catch {
        throw new Error("Cannot read reverse proxy records on this router.");
      }
      if (commandUnsupported(raw))
        throw new Error("The reverse proxy menu is unavailable on this router.");
      if (count_only) {
        const total = Number(raw);
        if (!/^\d+$/.test(raw) || !Number.isSafeInteger(total))
          throw new Error("Invalid reverse proxy count.");
        return { text: JSON.stringify({ count: total }), structuredContent: { count: total } };
      }
      try {
        const data = reverseProxyPage(include_backend).parse(JSON.parse(raw));
        if (data.rows.length !== Math.max(0, Math.min(50, data.total - offset)))
          throw new Error("Incomplete page");
        const end = offset + data.rows.length;
        const result = { ...data, nextOffset: end < data.total ? end : null };
        return { text: JSON.stringify(result), structuredContent: result };
      } catch {
        throw new Error(
          "Could not read the reverse proxy page. Check RouterOS support and refresh the inventory.",
        );
      }
    },
  }),
  defineTool({
    name: "list_ip_services",
    title: "List IP Management Services",
    annotations: READ,
    description:
      "Lists all built-in router management services (`/ip service`) — telnet, ftp, www, ssh, www-ssl, api, api-ssl, winbox — with their port, allowed source subnets, certificate, and enabled/disabled state. Use this to audit which management protocols are exposed before hardening. Returns `/ip service print detail` including the configured max-sessions ceiling. For a single service's detail use `get_ip_service`.",
    inputSchema: serviceFilters,
    async handler(a, ctx) {
      ctx.info("Listing IP services");
      const result = await executeMikrotikCommand(await serviceDetails(ctx, a), ctx);
      return isEmpty(result) ? "No IP services found." : `IP SERVICES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "get_ip_service",
    title: "Get IP Management Service Details",
    annotations: READ,
    description:
      "Retrieves full detail for a single router management service (`/ip service print detail`) — port, allowed source subnets, TLS certificate, and enabled/disabled state. Accepts a service name such as `ssh`, `www`, `winbox`, `api`, `api-ssl`, `telnet`, `ftp`, or `www-ssl`. To view all services at once use `list_ip_services`; to change the service use `set_ip_service`.",
    inputSchema: {
      ...serviceFilters,
      name: z.string().describe("Service name, e.g. 'ssh', 'www', 'winbox'"),
    },
    async handler(a, ctx) {
      ctx.info(`Getting IP service details: name=${a.name}`);
      const result = await executeMikrotikCommand(await serviceDetails(ctx, a), ctx);
      return isEmpty(result)
        ? `IP service '${a.name}' not found.`
        : `IP SERVICE DETAILS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "set_ip_service",
    title: "Configure IP Management Service",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Updates one or more attributes of a router management service (`/ip service set`) — port number, allowed source subnets (`address`, comma-separated CIDRs), TLS certificate name, or enabled/disabled state (`disabled: true/false`). Accepts a service name such as `ssh`, `winbox`, `api`, or `api-ssl`. Note: two services cannot share a port — if the chosen port is already used by another service the device rejects it (list_ip_services shows current ports). To toggle only the enabled state use `enable_ip_service` or `disable_ip_service` instead. Returns updated service detail on success.",
    inputSchema: {
      preview: z.boolean().optional().describe("Show the exact service edit without applying it"),
      clear_address: z
        .boolean()
        .optional()
        .describe(
          "Explicitly clear address restrictions. This allows all sources permitted by the firewall.",
        ),
      max_sessions: serviceSessions.optional().describe("Concurrent service sessions, 1..1000."),
      tls_version: tlsVersion.optional(),
      available_from: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe(
          "Allowed source prefixes on devices supporting available-from. For older devices use address. To clear restrictions use clear_address.",
        ),
      confirm_ssh_change: z
        .boolean()
        .optional()
        .describe(
          "Review the current SSH service and confirm alternate management access before changing its port, source restrictions, VRF or enabled state.",
        ),

      name: z.string().describe("Service name to update, e.g. 'ssh'"),
      port: portNumber().optional().describe("Listening port"),
      address: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe(
          "Allowed source subnets, comma-separated. Alias of available_from on 7.26. To remove the restriction use clear_address.",
        ),
      disabled: z.boolean().optional().describe("Disable (true) or enable (false) the service"),
      certificate: z.string().optional().describe("Certificate name (for TLS services)"),
      vrf: z.string().optional().describe("VRF the service is bound to (default 'main')"),
    },
    async handler(a, ctx) {
      if (
        (a.tls_version !== undefined || a.certificate !== undefined) &&
        ["telnet", "ftp", "www", "ssh", "winbox", "api"].includes(a.name)
      )
        return "Error: TLS settings apply to www-ssl, api-ssl and reverse-proxy. RouterOS can silently ignore them on other services.";
      if (a.certificate === "none" && a.tls_version?.endsWith("1.3"))
        return "Error: TLS 1.3 requires a service certificate.";
      if (a.clear_address && (a.address !== undefined || a.available_from !== undefined))
        return "Error: Cannot set and clear service restrictions together.";
      if (a.address !== undefined && a.available_from !== undefined)
        return "Error: Choose either address or available_from.";
      if (
        a.name === "ssh" &&
        !a.preview &&
        !a.confirm_ssh_change &&
        (a.port !== undefined ||
          a.clear_address ||
          a.address !== undefined ||
          a.available_from !== undefined ||
          a.vrf !== undefined ||
          a.disabled === true)
      ) {
        const current = await executeMikrotikCommand(
          '/ip service print detail where name="ssh" and !dynamic',
          ctx,
        );
        if (isEmpty(current) || looksLikeError(current))
          return "Error: Could not inspect the SSH service.";
        return `SSH access may be interrupted. Verify alternate access and set confirm_ssh_change=true. Current settings:\n${
          current
        }`;
      }

      ctx.info(`Updating IP service: name=${a.name}`);
      const cmd = new Cmd(`/ip service set ${staticService(a.name)}`)
        .opt("max-sessions", a.max_sessions)
        .opt("tls-version", a.tls_version)
        .opt("available-from", a.available_from)
        .opt("port", a.port)
        .raw(a.clear_address ? 'address=""' : undefined)
        .opt("address", a.address)
        .bool("disabled", a.disabled)
        .opt("certificate", a.certificate)
        .opt("vrf", a.vrf)
        .build();

      if (!cmd.includes("=", cmd.indexOf("]"))) return "No updates specified.";

      if (a.preview) return `Preview: ${cmd}`;
      const tlsError = await tlsVersionError(ctx, a.tls_version, "service");
      if (tlsError) return tlsError;
      const result = await executeMikrotikCommand(cmd, ctx);
      if (looksLikeError(result)) {
        const hint = portConflictError(result, a.port);
        return `Failed to update IP service '${a.name}': ${hint ?? result}`;
      }

      const details = await executeMikrotikCommand(
        `/ip service print detail where name=${quoted(a.name)} and !dynamic`,
        ctx,
      );
      if (isEmpty(details) || looksLikeError(details))
        return "Error: Service update unconfirmed. Verify the static service before retrying.";
      return `IP service updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "enable_ip_service",
    title: "Enable IP Management Service",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Enables a previously disabled router management service (`/ip service enable`). Accepts a service name such as `ssh`, `winbox`, or `api`. To also change the port, source address filter, or certificate use `set_ip_service` instead; to disable a service use `disable_ip_service`.",
    inputSchema: {
      name: z.string().describe("Service name to enable, e.g. 'ssh'"),
    },
    async handler(a, ctx) {
      ctx.info(`Enabling IP service: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/ip service enable ${staticService(a.name)}`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to enable IP service: ${result}`;
      return `IP service '${a.name}' enabled successfully.`;
    },
  }),

  defineTool({
    name: "disable_ip_service",
    title: "Disable IP Management Service",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Disables a router management service (`/ip service disable`) — use this to harden the router by turning off insecure or unused protocols such as `telnet`, `ftp`, or `www`. Accepts a service name. To also change the port, source address filter, or certificate use `set_ip_service` instead; to re-enable a service use `enable_ip_service`.",
    inputSchema: {
      name: z.string().describe("Service name to disable, e.g. 'telnet'"),
    },
    async handler(a, ctx) {
      ctx.info(`Disabling IP service: name=${a.name}`);
      const result = await executeMikrotikCommand(
        `/ip service disable ${staticService(a.name)}`,
        ctx,
      );
      if (looksLikeError(result)) return `Failed to disable IP service: ${result}`;
      return `IP service '${a.name}' disabled successfully.`;
    },
  }),
];
