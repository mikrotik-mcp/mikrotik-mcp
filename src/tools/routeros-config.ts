import {
  requiredOnCreate,
  rowAddFields,
  rowSetFields,
  globalSetFields,
} from "../core/routeros-config-fields";
import type { ToolContext } from "../core/context";
import { z } from "zod";
import {
  logCount,
  logPort,
  logProtocol,
  logFormat,
  syslogTime,
  syslogFacility,
  syslogSeverity,
  bridgePortPriority,
  mvrpApplicantState,
  mvrpRegistrarState,
  nexthopChoice,
  originateDefault,
  radiusProtocol,
  keyId,
  mqttKeepAlive,
  mqttQos,
  mqttScriptLimit,
  ntpKeyReference,
  portNumber,
  tlsVersion,
} from "../core/schema";
import { routerOSVersion, tlsVersionError } from "../core/routeros-v6";
import { DontFragment, SstpPfs } from "./_interface-options";
import { Cmd, looksLikeError } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { READ, DANGEROUS, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import type { FieldMap, FieldList } from "../core/routeros-config-fields";

function menuOf(map: FieldMap) {
  return z.enum(Object.keys(map) as [string, ...string[]]);
}
const properties = z
  .record(
    z.string().regex(/^(?:[a-z0-9][a-z0-9.-]*|rates-a\/g)$/),
    z.union([z.string().max(4096), z.number().finite(), z.boolean()]),
  )
  .optional()
  .describe(
    "RouterOS field names and scalar values. Omit to inspect available fields. Use booleans for switches.",
  );
const unsetFields = z
  .array(z.string().regex(/^[a-z0-9][a-z0-9.-]*$/))
  .min(1)
  .optional()
  .describe(
    "Exact CLI names from the preview's unset list. Clear an explicit value to inherit settings or restore the device default. Omit these keys from properties.",
  );
// The CLI labels dont-fragment as bool on some tunnels but accepts only no or inherit.
function editEnum(menu: string, key: string) {
  if (menu === "/system/logging/action") {
    if (key === "syslog-facility") return syslogFacility;
    if (key === "syslog-severity") return syslogSeverity;
    if (key === "syslog-time-format") return syslogTime;
    if (key === "remote-protocol") return logProtocol;
    if (key === "remote-log-format") return logFormat;
  }
  if (menu === "/interface/bridge/port") {
    if (key === "priority") return bridgePortPriority;
    if (key === "mvrp-applicant-state") return mvrpApplicantState;
    if (key === "mvrp-registrar-state") return mvrpRegistrarState;
  }
  if (menu === "/routing/bgp/template") {
    if (key === "nexthop-choice") return nexthopChoice;
    if (key === "output.default-originate") return originateDefault;
  }
  if (menu === "/user-manager/router" && key === "protocol") return radiusProtocol;
  if (menu === "/interface/sstp-client") {
    if (key === "tls-version") return tlsVersion;
    if (key === "pfs") return SstpPfs;
  }
  if (
    key === "dont-fragment" &&
    ["/interface/gre6", "/interface/eoipv6", "/interface/ipipv6", "/interface/6to4"].includes(menu)
  )
    return DontFragment;
}

function fieldsOf(spec: FieldList, creating = false) {
  return {
    values: spec.values?.split(" ") ?? [],
    unset: creating ? [] : (spec.unset?.split(" ") ?? []),
    switches: [spec.switches, spec.bare].filter(Boolean).join(" ").split(" ").filter(Boolean),
  };
}
function preview(menu: string, spec: FieldList, creating = false) {
  return JSON.stringify({
    menu,
    ...fieldsOf(spec, creating),
    required_on_create_7_26: creating ? requiredOnCreate[menu]?.split(" ") : undefined,
    note: "Field names only. Check the target RouterOS version for required combinations and valid values. No command executed.",
  });
}
function cli(menu: string) {
  return `/${menu.slice(1).replaceAll("/", " ")}`;
}
const fanTemp = z.int().min(-273).max(65);
const fan = z.enum(["main", "auxiliary"]);
// Generic rows also accept decimal strings for numeric properties.
const numericField = (schema: z.ZodType) =>
  z.preprocess((v) => (typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v), schema);
const fieldChecks: Readonly<Record<string, z.ZodType>> = {
  "/system/logging/action": z
    .object({
      "memory-lines": numericField(logCount),
      "disk-file-count": numericField(logCount),
      "disk-lines-per-file": numericField(logCount),
      "remote-port": numericField(logPort),
    })
    .partial(),
  "/iot/mqtt/brokers": z
    .object({
      port: numericField(portNumber()),
      "keep-alive": numericField(mqttKeepAlive),
      "will-qos": numericField(mqttQos),
      "parallel-scripts-limit": numericField(mqttScriptLimit),
      "will-message": z.string(),
    })
    .partial(),
  "/iot/mqtt/subscriptions": z.object({ qos: numericField(mqttQos) }).partial(),
  "/iot/wiliot/options": z
    .object({
      "token-refresh-handicap": numericField(z.int().min(0).max(4294967295)),
      "pckt-limit": numericField(z.int().min(10).max(1024)),
    })
    .partial(),
  "/system/health/settings": z
    .object({
      "fan-min-speed-percent": z.int().min(0).max(100),
      "fan-target-temp": fanTemp,
      "fan-full-speed-temp": fanTemp,
      "fan-control-interval": z.string().regex(/^(?:[5-9]|[12][0-9]|30)s$/, "Use 5s through 30s."),
      "fan-mode": z.enum(["auto", "manual"]),
      "fan-switch": z.enum(["auto", "on"]),
      "use-fan": fan,
      "use-fan2": fan,
    })
    .partial(),
  "/system/routerboard/settings": z
    .object({
      "baud-rate": z
        .union([z.number(), z.string()])
        .refine(
          (v) =>
            ["115200", "57600", "38400", "19200", "9600", "4800", "2400", "1200"].includes(
              String(v),
            ),
          "Use a supported RouterBOARD serial rate.",
        ),
      "boot-delay": z.string().regex(/^[1-9]s$/, "Use 1s through 9s."),
      "init-delay": z.string().regex(/^[0-9]s$/, "Use 0s through 9s."),
      "enter-setup-on": z.enum(["any-key", "delete-key"]),
    })
    .partial(),
  "/iot/modbus": z
    .object({
      "hardware-port": z.string().trim().min(1),
      "tcp-port": portNumber(),
      timeout: z.int().min(10).max(10000),
      "rx-switch-offset": z.int().nonnegative(),
      "interframe-gap": z.int().nonnegative(),
      "disable-security-rules": z.literal(false),
      disabled: z.boolean(),
    })
    .partial()
    .refine(
      (v) => v.disabled !== false || v["disable-security-rules"] === false,
      "Explicitly set disable-security-rules=false when enabling Modbus.",
    ),
};

function applyFields(
  menu: string,
  cmd: Cmd,
  spec: FieldList,
  changes: NonNullable<z.infer<typeof properties>>,
  unset: string[] = [],
) {
  const { values, switches, unset: clearable } = fieldsOf(spec);
  if (new Set(unset).size !== unset.length) return "Error: Duplicate unset field.";
  for (const key of unset) {
    if (!clearable.includes(key))
      return "Error: Field cannot be unset here. Preview the menu to see supported fields.";
    if (Object.hasOwn(changes, key)) return "Error: Cannot set and unset the same field.";
    cmd.switch(key, false);
  }
  const checked = fieldChecks[menu]?.safeParse(changes);
  if (checked && !checked.success) {
    const issue = checked.error.issues[0]!;
    return `Error: ${issue.path.join(".") || menu} — ${issue.message}`;
  }
  const entries = Object.entries(changes);
  if (!entries.length && !unset.length) return "Error: Supply at least one property.";
  for (const [key, value] of entries) {
    if (spec.bare?.split(" ").includes(key)) {
      if (typeof value !== "boolean" && value !== "yes" && value !== "no")
        return `Error: Expected a boolean for ${key}.`;
      cmd.switch(key, value === true || value === "yes");
    } else if (switches.includes(key)) {
      if (typeof value !== "boolean") return `Error: Expected a boolean for ${key}.`;
      cmd.bool(key, value);
    } else if (values.includes(key)) {
      if (typeof value === "boolean") return `Error: Expected a string or number for ${key}.`;
      cmd.set(key, value);
    } else
      return "Error: Property is unavailable for this menu. Omit properties to inspect accepted fields.";
  }
  return null;
}

const settingsInput = {
  menu: menuOf(globalSetFields),
  unset: unsetFields,
  properties,
  confirm_menu: z
    .string()
    .optional()
    .describe("Repeat the exact menu path to confirm this operation."),
};

const stableId = z.string().regex(/^\*[0-9A-Fa-f]+$/);
const rowInput = {
  menu: menuOf(rowSetFields),
  unset: unsetFields,
  id: stableId.optional().describe("Stable .id, required for changes."),
  properties,
  confirm_target: z
    .string()
    .optional()
    .describe("Confirm by repeating the menu, a space and the stable ID."),
};
async function exists(path: string, id: string, ctx: ToolContext) {
  const count = new Cmd(`${path} print count-only where`).set(".id", id);
  return (await executeMikrotikCommand(count.build(), ctx)).trim() === "1";
}

const createInput = {
  menu: menuOf(rowAddFields),
  properties,
  confirm_menu: z.string().optional().describe("Repeat the selected menu to confirm creation."),
};

const label = z.string().trim().min(1).max(128);
async function ntpSourceError(
  changes: NonNullable<z.infer<typeof properties>>,
  creating: boolean,
  ctx: ToolContext,
) {
  if (
    (creating || changes.address !== undefined) &&
    (typeof changes.address !== "string" || !changes.address.trim())
  )
    return "Error: Supply an NTP server address.";
  if (changes["auth-key"] !== undefined && !ntpKeyReference.safeParse(changes["auth-key"]).success)
    return "Error: Use an existing NTP key ID (1-65535) or none.";
  const min = changes["min-poll"] ?? (creating ? 6 : undefined);
  const max = changes["max-poll"] ?? (creating ? 10 : undefined);
  for (const v of [min, max]) {
    if (v !== undefined && !/^(?:[3-9]|1[0-7])$/.test(String(v)))
      return "Error: NTP poll values must be integers from 3 to 17.";
  }
  if (min === undefined || max === undefined || Number(min) < Number(max)) return;
  // 7.25.3 accepts equal intervals. The 7.26 reference requires strict ordering.
  if (Number(min) === Number(max)) {
    const version = await routerOSVersion(ctx.device);
    if (version && version.major === 7 && version.minor < 26) return;
  }
  return "Error: min-poll must be smaller than max-poll.";
}

const provisionInput = {
  target: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("ipsec"), peer: label, id: label }),
    z.strictObject({ kind: z.literal("ntp"), key_id: keyId }),
    z.strictObject({ kind: z.literal("rip"), chain: label, key_id: keyId.max(255) }),
    z.strictObject({ kind: z.literal("l2tp"), address: z.union([z.cidrv4(), z.cidrv6()]) }),
    z.strictObject({ kind: z.literal("wifi"), group: label }),
    z.strictObject({ kind: z.literal("smb"), name: label }),
    z.strictObject({ kind: z.literal("socks"), name: label }),
    z.strictObject({ kind: z.literal("package_source"), address: z.ipv4(), user: label }),
  ]),
  secret: z
    .string()
    .min(1)
    .max(512)
    .describe("New value for the selected record. Use only a trusted client and transport."),
  confirm_menu: z.string().describe("Repeat the exact slash-separated menu without /add."),
};
const provisionMenus = {
  ipsec: ["/ip/ipsec/key/psk", "key"],
  ntp: ["/system/ntp/key", "key-val"],
  rip: ["/routing/rip/keys", "key"],
  l2tp: ["/ppp/l2tp-secret", "secret"],
  wifi: ["/interface/wifi/security/multi-passphrase", "passphrase"],
  smb: ["/ip/smb/users", "password"],
  socks: ["/ip/socks/users", "password"],
  package_source: ["/system/package/local-update/update-package-source", "password"],
} as const;
const serviceLabel = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/);
const stageServiceInput = {
  request: z.discriminatedUnion("menu", [
    z.strictObject({
      menu: z.literal("/file/sync"),
      address: z.ipv4(),
      user: serviceLabel,
      password: z.string().min(1).max(256),
      local: serviceLabel,
      remote: serviceLabel,
    }),
    z.strictObject({
      menu: z.literal("/port/remote-access"),
      port: serviceLabel,
      local_address: z.ipv4(),
      tcp_port: z.number().int().min(1024).max(65535),
      client: z.ipv4(),
    }),
    z.strictObject({
      menu: z.literal("/snmp/community"),
      name: serviceLabel,
      manager: z.ipv4(),
      authentication_password: z.string().min(12).max(128),
      encryption_password: z.string().min(12).max(128),
    }),
    z.strictObject({
      menu: z.literal("/tool/netinstall"),
      interface: serviceLabel,
      mac: z.string().regex(/^(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/),
      ip: z.ipv4(),
      version: z.string().regex(/^7\.\d{1,3}(?:\.\d{1,3})?$/),
    }),
  ]),
  confirm_menu: z.string(),
};
export const routerConfigTools: ToolModule = [
  defineTool({
    name: "configure_routeros_settings",

    title: "Configure a RouterOS singleton",
    annotations: DANGEROUS,
    description:
      "Change supported global settings, e.g. /user/settings, DHCP server defaults, SNMP, IPv6 ND, Wi-Fi CAP or bridge settings. Use unset to clear listed overrides. First supply only menu to see the allowed properties without device I/O. Confirm the exact menu after operator review. Use seconds with s for fan and boot delays. Fan switch supports auto or on. Review Modbus access rules first and set disable-security-rules=false when enabling it. Modbus timeout is in milliseconds. Boot, cooling and service changes can interrupt access. Never put secrets in these fields.",
    inputSchema: settingsInput,
    async handler(input, ctx) {
      const { menu, properties, unset, confirm_menu } = z.object(settingsInput).parse(input);
      const spec = globalSetFields[menu]!;
      if (properties === undefined && !unset) return preview(menu, spec);
      const changes = properties ?? {};
      if (confirm_menu !== menu) return "Error: Confirm the exact settings menu.";
      const cmd = new Cmd(`${cli(menu)} set`);
      const problem = applyFields(menu, cmd, spec, changes, unset);
      if (problem) return problem;
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      return looksLikeError(result)
        ? "Error: RouterOS rejected the settings."
        : "Settings accepted. Read the menu again to verify effective values.";
    },
  }),
  defineTool({
    name: "edit_routeros_item",

    title: "Edit one existing RouterOS configuration row",
    annotations: DANGEROUS,
    description:
      "Edit only selected properties of one row in a supported menu. For comment, use properties.comment (empty string clears it). For unset, list value-name entries in unset. Supply only menu for supported fields. Check the router and stable .id, then confirm the exact pair. Can disrupt forwarding, services and management access. Excludes free-form scripts and credentials.",
    inputSchema: rowInput,
    async handler(input, ctx) {
      const { menu, id, properties, unset, confirm_target } = z.object(rowInput).parse(input);
      const spec = rowSetFields[menu]!;
      if (properties === undefined && !unset) return preview(menu, spec);
      const changes = properties ?? {};
      if (!id || confirm_target !== `${menu} ${id}`)
        return "Error: Confirm the exact menu and row ID.";
      if (menu === "/system/ntp/client/servers") {
        const error = await ntpSourceError(changes, false, ctx);
        if (error) return error;
      }
      const path = cli(menu);
      for (const [key, value] of Object.entries(changes)) {
        const schema = editEnum(menu, key);
        if (!schema) continue;
        // Preserve the former boolean false spelling for tunnel edits.
        if (schema === DontFragment && value === false) changes[key] = "no";
        const parsed = schema.safeParse(changes[key]);
        if (!parsed.success) return `Error: Expected ${schema.options.join(" or ")} for ${key}.`;
        if (schema === tlsVersion) {
          const error = await tlsVersionError(ctx, parsed.data, "vpn");
          if (error) return error;
        }
      }
      const cmd = new Cmd(`${path} set`).set("numbers", id);
      const problem = applyFields(menu, cmd, spec, changes, unset);
      if (problem) return problem;
      if (!(await exists(path, id, ctx))) return "Error: Expected a single accessible row.";
      if (
        menu === "/ip/hotspot/profile" &&
        changes["rate-limit"] &&
        changes["install-hotspot-queue"] !== true
      ) {
        const check = new Cmd("/ip hotspot profile print count-only where")
          .set(".id", id)
          .raw("and install-hotspot-queue=yes");
        if (
          changes["install-hotspot-queue"] === false ||
          (await executeMikrotikCommand(check.build(), ctx)).trim() !== "1"
        )
          return "Error: Set install-hotspot-queue=true to apply a server rate limit.";
      }
      let raw: string;
      try {
        raw = await executeMikrotikCommand(cmd.build(), ctx);
      } catch (error) {
        if (changes["will-message"] === undefined) throw error;
        return "Error: MQTT broker edit unconfirmed. Check the row before retrying.";
      }
      if (looksLikeError(raw)) return "Error: RouterOS rejected the edit.";
      if (!(await exists(path, id, ctx)))
        return "Error: Row unavailable after edit. Refresh before retrying.";
      return "Edit accepted. Row still present. Read the row to check effective values.";
    },
  }),
  defineTool({
    name: "add_routeros_item",

    title: "Create a single RouterOS configuration row",
    annotations: DANGEROUS,
    description:
      "Create one record in a supported menu such as a DNS forwarder, DHCP option, bridge VLAN or routing table entry. Supply only menu for the allowed fields and known creation requirements from RouterOS 7.26. Check required fields and avoid duplicates before confirming. Scope active HotSpot walled garden rules with a match condition. Does not accept command text, copy-from or arbitrary selectors.",
    inputSchema: createInput,
    async handler(input, ctx) {
      const { menu, properties: changes, confirm_menu } = z.object(createInput).parse(input);
      const spec = rowAddFields[menu]!;
      if (changes === undefined) return preview(menu, spec, true);
      if (confirm_menu !== menu) return "Error: Confirm the exact menu before adding a row.";
      if (menu === "/system/ntp/client/servers") {
        const error = await ntpSourceError(changes, true, ctx);
        if (error) return error;
      }
      const path = cli(menu);
      const cmd = new Cmd(`${path} add`);
      const problem = applyFields(menu, cmd, spec, changes);
      if (problem) return problem;
      if (
        menu === "/ip/hotspot/profile" &&
        changes["rate-limit"] &&
        changes["install-hotspot-queue"] !== true
      )
        return "Error: Set install-hotspot-queue=true to apply a server rate limit.";
      if (menu === "/ip/hotspot" && !String(changes.interface ?? "").trim())
        return "Error: Supply the HotSpot interface.";
      if (
        menu === "/ip/hotspot/walled-garden" &&
        changes.disabled !== true &&
        !["dst-host", "dst-port", "method", "path", "src-address"].some((key) =>
          String(changes[key] ?? "").trim(),
        )
      )
        return "Error: Supply a match condition or create the HotSpot rule disabled.";
      const reply = (
        await executeMikrotikCommand(new Cmd(":put").raw(`[${cmd.build()}]`).build(), ctx)
      ).trim();
      if (looksLikeError(reply))
        return "Error: RouterOS rejected creation. Check the table before retrying.";
      const id = stableId.safeParse(reply);
      if (!id.success || !(await exists(path, id.data, ctx)))
        return "Error: Creation unconfirmed. Check the table before retrying to avoid duplicates.";
      return `Created and verified ${id.data} in ${menu}.`;
    },
  }),
  defineTool({
    name: "provision_routeros_credential",

    title: "Provision one RouterOS credential record",
    annotations: DANGEROUS,
    description:
      "Add one explicit credential on a trusted router. Use confirm_menu /ip/ipsec/key/psk, /system/ntp/key, /routing/rip/keys, /ppp/l2tp-secret, /interface/wifi/security/multi-passphrase, /ip/smb/users, /ip/socks/users or /system/package/local-update/update-package-source. RIP, Wi-Fi, SMB and SOCKS entries start disabled. Other entries may take effect immediately. Secret passes through the MCP client. Do not copy it into the reason or a label. Never retries or prints it.",
    inputSchema: provisionInput,
    async handler(input, ctx) {
      const { target, secret, confirm_menu } = z.object(provisionInput).parse(input);
      const [menu, field] = provisionMenus[target.kind];
      if (confirm_menu !== menu) return "Error: Confirm the exact credential menu.";
      const size = new TextEncoder().encode(secret).length;
      if (target.kind === "rip" && size > 16) return "Error: RIP keys must fit in 16 bytes.";
      if (target.kind === "wifi" && (size < 8 || size > 63))
        return "Error: Wi-Fi passphrases must contain 8 to 63 bytes.";
      const path = cli(menu);
      const cmd = new Cmd(`${path} add`);
      switch (target.kind) {
        case "ipsec":
          cmd.set("peer", target.peer).set("id", target.id);
          break;
        case "ntp":
          cmd.set("key-id", target.key_id);
          break;
        case "rip":
          cmd.set("chain", target.chain).set("key-id", target.key_id).bool("disabled", true);
          break;
        case "l2tp":
          cmd.set("address", target.address);
          break;
        case "wifi":
          cmd.set("group", target.group).bool("disabled", true);
          break;
        case "smb":
          cmd.set("name", target.name).bool("disabled", true).bool("read-only", true);
          break;
        case "socks":
          cmd.set("name", target.name).bool("disabled", true).bool("only-one", true);
          break;
        case "package_source":
          cmd.set("address", target.address).set("user", target.user);
          break;
      }
      try {
        const create = new Cmd(":put").raw(`[${cmd.set(field, secret).build()}]`);
        const raw = (await executeMikrotikCommand(create.build(), ctx)).trim();
        const id = stableId.safeParse(raw);
        if (!looksLikeError(raw) && id.success && (await exists(path, id.data, ctx)))
          return `Verified credential record ${id.data} in ${menu}.`;
      } catch {
        // Transport errors may contain the full command. Suppress them for this operation.
      }
      return "Error: Credential creation unconfirmed. Verify state before retrying.";
    },
  }),
  defineTool({
    name: "configure_routeros_list_source",

    title: "Configure a DNS adlist or certificate revocation list source",
    annotations: DANGEROUS,
    description:
      "Add an HTTPS DNS adlist (SSL verification enabled) or CRL, or replace a CRL URL by ID. Use a trusted public, unsigned URL without credentials or parameters. URLs appear in the router configuration. Confirm the host and operation explicitly. DNS adlists start disabled.",
    inputSchema: {
      action: z.enum(["/ip/dns/adlist/add", "/certificate/crl/add", "/certificate/crl/set"]),
      url: z.string().url().max(1024),
      id: z
        .string()
        .regex(/^\*[0-9A-Fa-f]+$/)
        .optional(),
      confirm_target: z
        .string()
        .describe("Repeat the action path, hostname, and ID if editing, separated by spaces."),
    },
    async handler(a, ctx) {
      const url = new URL(a.url);
      if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash)
        return "Error: Use an HTTPS URL without credentials, query or fragment.";
      const editing = a.action === "/certificate/crl/set";
      const adlist = a.action === "/ip/dns/adlist/add";
      if (
        editing !== (a.id !== undefined) ||
        a.confirm_target !== [a.action, url.hostname, a.id].filter(Boolean).join(" ")
      )
        return "Error: Confirm action, hostname and CRL ID when editing.";
      const menu = adlist ? "/ip dns adlist" : "/certificate crl";
      if (editing && !(await exists(menu, a.id, ctx))) return "Error: CRL ID unavailable.";
      const cmd = new Cmd(menu + (editing ? " set" : " add"))
        .opt("numbers", a.id)
        .set("url", url.href);
      if (adlist) cmd.bool("ssl-verify", true).bool("disabled", true);
      const check = new Cmd(`${menu} print count-only where`).set("url", url.href);
      if (!editing && (await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
        return "Error: Duplicate or inaccessible URL.";
      const raw = await executeMikrotikCommand(cmd.build(), ctx);
      if (editing) check.raw("and").set(".id", a.id);
      if (looksLikeError(raw) || (await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return "Error: List source unconfirmed. Recheck before retrying.";
      return "List URL verified. Check download and validation status separately.";
    },
  }),
  defineTool({
    name: "prepare_routeros_app",

    title: "Prepare native RouterOS app settings or a disabled app",
    annotations: DANGEROUS,
    description:
      "Set disk, LAN bridge and IPv4 address via /app settings instead of the interactive setup wizard, or add a disabled single-service native app from a reviewed tagged image. Requires container package and /app support. No ports, command overrides, mounts or auto-update. Preview by omitting confirm_target. Does not enable device mode or install packages.",
    inputSchema: {
      request: z.discriminatedUnion("action", [
        z.strictObject({
          action: z.literal("setup"),
          disk: z.string().regex(/^[A-Za-z0-9._-]{1,63}$/),
          bridge: z.string().regex(/^[A-Za-z0-9._-]{1,63}$/),
          router_ip: z.ipv4(),
        }),
        z.strictObject({
          action: z.literal("add"),
          name: z.string().regex(/^[a-z][a-z0-9-]{0,40}$/),
          image: z
            .string()
            .max(256)
            .regex(/^[a-z0-9][a-z0-9_.-]*(?:\/[a-z0-9][a-z0-9_.-]*)*:[A-Za-z0-9_][A-Za-z0-9_.-]*$/),
        }),
      ]),
      confirm_target: z.string().optional(),
    },
    async handler(a, ctx) {
      const r = a.request;
      const setup = r.action === "setup";
      const target = setup
        ? ["setup", r.disk, r.bridge, r.router_ip].join(" ")
        : ["add", r.name, r.image].join(" ");
      if (!a.confirm_target)
        return `Preview only. Review the container package and confirm ${target}.`;
      if (a.confirm_target !== target) return "Error: App target changed.";
      const count = async (cmd: Cmd) => (await executeMikrotikCommand(cmd.build(), ctx)).trim();
      if (setup) {
        const disk = new Cmd("/disk print count-only where")
          .set("slot", r.disk)
          .raw("and mounted=yes");
        const bridge = new Cmd("/interface bridge print count-only where").set("name", r.bridge);
        if ((await count(disk)) !== "1" || (await count(bridge)) !== "1")
          return "Error: Verify the mounted disk and LAN bridge.";
        const cmd = new Cmd("/app settings set")
          .set("disk", r.disk)
          .set("lan-bridge", r.bridge)
          .set("router-ip", r.router_ip);
        if (looksLikeError(await executeMikrotikCommand(cmd.build(), ctx)))
          return "Error: App setup rejected.";
        const post = new Cmd("/app settings print as-value").jsonResult(true);
        try {
          const raw = JSON.parse(await executeMikrotikCommand(post, ctx));
          if (
            raw.disk === r.disk &&
            raw["lan-bridge"] === r.bridge &&
            raw["router-ip"] === r.router_ip
          )
            return "App settings verified.";
        } catch {
          /* Return no device properties. */
        }
        return "Error: Settings unconfirmed. Verify app settings manually.";
      }
      const check = new Cmd("/app print count-only where").set("name", r.name);
      if ((await count(check)) !== "0") return "Error: App name already present or unsupported.";
      const yaml = [
        `name: ${JSON.stringify(r.name)}`,
        "services:",
        "  main:",
        `    image: ${JSON.stringify(r.image)}`,
      ].join("\n");
      const cmd = new Cmd("/app add")
        .set("yaml", yaml)
        .bool("disabled", true)
        .bool("auto-update", false);
      const result = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 30000 });
      if (looksLikeError(result) || (await count(check.raw("and disabled=yes"))) !== "1")
        return "Error: Creation unconfirmed. Check app inventory before retrying.";
      return "Disabled app verified. Review image and network access before activation.";
    },
  }),
  defineTool({
    name: "stage_routeros_service",

    title: "Prepare a disabled service entry for review",
    annotations: DANGEROUS,
    description:
      "Add one disabled file sync download, TCP serial service restricted to a single client, read-only private SNMPv3 community for one manager, or Netinstall rule bound to an exact interface and MAC. Check the target service, path, authentication and local access policies separately before enabling anything. No synchronization, listener activation, automatic reboot or installation requested.",
    inputSchema: stageServiceInput,
    async handler(input, ctx) {
      const { request: r, confirm_menu } = z.object(stageServiceInput).parse(input);
      if (confirm_menu !== r.menu) return "Error: Confirm the exact service menu.";
      const menu = cli(r.menu);
      const cmd = new Cmd(`${menu} add`).bool("disabled", true);
      const check = new Cmd(`${menu} print count-only where`);
      try {
        switch (r.menu) {
          case "/file/sync":
            check.set("local-path", r.local);
            cmd
              .set("mode", "download")
              .set("remote-address", r.address)
              .set("local-path", r.local)
              .set("remote-path", r.remote)
              .set("user", r.user)
              .set("password", r.password);
            break;
          case "/port/remote-access":
            if (r.local_address === "0.0.0.0" || r.client === "0.0.0.0")
              return "Error: Specify individual addresses.";
            check.set("tcp-port", r.tcp_port);
            cmd
              .set("port", r.port)
              .set("protocol", "raw")
              .set("tcp-port", r.tcp_port)
              .set("local-address", r.local_address)
              .set("allowed-addresses", `${r.client}/32`);
            break;
          case "/snmp/community":
            if (r.authentication_password === r.encryption_password)
              return "Error: Use distinct authentication and encryption credentials.";
            check.set("name", r.name);
            cmd
              .set("name", r.name)
              .set("addresses", `${r.manager}/32`)
              .set("security", "private")
              .set("authentication-protocol", "SHA256")
              .set("authentication-password", r.authentication_password)
              .set("encryption-protocol", "AES")
              .set("encryption-password", r.encryption_password)
              .bool("read-access", true)
              .bool("write-access", false);
            break;
          case "/tool/netinstall":
            if ((Number.parseInt(r.mac.slice(0, 2), 16) & 1) !== 0 || r.mac === "00:00:00:00:00:00")
              return "Error: Use one unicast hardware address.";
            check.set("mac-address", r.mac);
            cmd
              .set("interface", r.interface)
              .set("mac-address", r.mac)
              .set("ip-range", r.ip)
              .set("version", r.version)
              .set("auto-reboot", "none")
              .bool("install-once", true)
              .bool("keep-old-configuration", true);
            break;
        }
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
          return "Error: Duplicate or inaccessible target.";
        const raw = await executeMikrotikCommand(cmd.build(), ctx);
        if (
          !looksLikeError(raw) &&
          (await executeMikrotikCommand(check.raw("and disabled=yes").build(), ctx)).trim() === "1"
        )
          return "Disabled service entry verified. Review configuration before any activation.";
      } catch {
        /* Suppress sensitive arguments from device errors. */
      }
      return "Error: Creation unconfirmed. Verify state before retrying.";
    },
  }),
  defineTool({
    name: "describe_routeros_fields",
    title: "Discover permitted RouterOS fields",
    annotations: READ,
    description:
      "Read allowed properties and whether each supports unset for a menu and operation without write privileges. Optionally compare live argument names via /console inspect and enrich fields using an installed Rosetta reference. A missing version or constraint means unknown, not unrestricted.",
    inputSchema: {
      menu: menuOf({ ...globalSetFields, ...rowAddFields, ...rowSetFields }),
      operation: z.enum(["add", "set"]),
      field: z.string().optional(),
      live: z.boolean().default(false),
      reference: z.boolean().default(false),
    },
    async handler(a, ctx) {
      const spec =
        a.operation === "add"
          ? rowAddFields[a.menu]
          : (rowSetFields[a.menu] ?? globalSetFields[a.menu]);
      if (!spec) return "Error: Unsupported menu and operation.";
      const { values, switches, unset } = fieldsOf(spec, a.operation === "add");
      const path = `${a.menu}/${a.operation}`;
      const names = [...values, ...switches].filter((k) => a.field === undefined || a.field === k);
      if (!names.length) return "Error: Field is outside this operation's allowlist.";
      let available: Set<string> | undefined;
      if (a.live) {
        const cmd = new Cmd("/console inspect")
          .set("request", "child")
          .set("path", path.slice(1).replaceAll("/", ","))
          .raw("without-paging");
        const reply = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 10000 });
        if (looksLikeError(reply)) return "Error: Could not inspect target fields.";
        available = new Set(
          Array.from(reply.matchAll(/^\s*child\s+(\S+)\s+arg\b/gm), (m) => m[1]!),
        );
        if (!available.size) return "Error: No argument names recognized on this target.";
      }
      const details = new Map<string, { type: string; mandatory: number; since: string | null }>();
      let warning: string | undefined;
      if (a.reference) {
        try {
          const { withLibrary, libraryPath } = await import("../atlas/library");
          const dbPath = libraryPath();
          if (!dbPath) throw new Error("Missing library");
          await withLibrary((db) => {
            const rows = db
              .query(`SELECT f.name,f.raw_type AS type,f.mandatory,
 (SELECT ros_version FROM command_versions WHERE command_path=?||'/'||f.name AND ros_version NOT GLOB '*[a-z]*' ORDER BY CAST(substr(ros_version,3) AS INTEGER),length(ros_version),ros_version LIMIT 1) AS since
 FROM cliref_entries e JOIN cliref_pages p ON p.id=e.page_id JOIN cliref_fields f ON f.entry_id=e.id
 WHERE e.source_path=? AND p.manual_version='7.25' AND f.field_kind='Argument'`)
              .all(path, a.menu.slice(1)) as {
              name: string;
              type: string;
              mandatory: number;
              since: string | null;
            }[];
            for (const r of rows) details.set(r.name, r);
          }, dbPath);
          if (!details.size) warning = "No matching CLI metadata in the installed reference.";
        } catch {
          warning = "Local Rosetta reference unavailable. Showing static field names.";
        }
      }
      return JSON.stringify({
        path,
        warning,
        reference: a.reference ? "7.25 (since is earliest observed stable release)" : undefined,
        fields: names.map((name) => {
          const r = details.get(name);
          const choice = a.operation === "set" ? editEnum(a.menu, name) : undefined;
          return {
            name,
            type: choice ? "string" : switches.includes(name) ? "boolean" : "string | number",
            can_unset: unset.includes(name),
            cli_type: r?.type,
            enum: choice?.options ?? r?.type.match(/^enum \(([^)]+)\)/)?.[1]?.split(" | "),
            since: r?.since,
            required_if: a.operation === "add" && r?.mandatory ? "creation (manual)" : undefined,
            required_on_create_7_26:
              a.operation === "add" && requiredOnCreate[a.menu]?.split(" ").includes(name)
                ? true
                : undefined,
            advertised: available?.has(name),
            sensitive:
              name !== "token-refresh-handicap" &&
              /password|secret|passphrase|private-key|token|key-material|will-message/i.test(name),
          };
        }),
      });
    },
  }),
];
