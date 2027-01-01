import { poolPrefixCondition } from "./ipv6-pool";
/** Fixed read projections from the RouterOS 7.25.3 and 7.26 trees and model-specific CLI reference.
 * Keep CLI fields and scope local. Do not select secrets, scripts or payloads.
 */
import { dhcpAssignmentCondition } from "./_dhcp-options";
import {
  routerOSVersion,
  x86Health,
  legacyBridgeOption82,
  legacyBridgeInterval,
  netwatchEarlyFields,
  netwatchV6Fields,
  netwatch726Fields,
  bgpFamilyField,
  missingBgp7172,
  missingLinkFields,
  tePath,
  mappingPaths,
  mappingDirection,
  isTeMenu,
  isLinkMenu,
  mdbPortField,
  legacyVteps,
  legacyBgpVpn,
  vxlanVrfField,
  vrrpGroupField,
  missingIoT7172,
  isRouterOS6Or7172,
  missingPoolFields,
  missingAddressFields,
  isDhcpServiceMenu,
  dhcpRowTables,
  dhcpMenuError,
  modbusTimingFields,
  isRouterOS7172,
  ripAfi,
  isRouterOS6,
  legacyProjection,
  legacyRows,
} from "../core/routeros-v6";
import { z } from "zod";
import { monitorOptions } from "./_monitor";
import { inspectFieldNames } from "./_checked-write";
import { routerOSDurationNanos } from "../core/routeros-time";
import { filePrintInput, filePrintOptions } from "../core/file-print";
import { parseRouterOSJson } from "../core/routeros-parse";
import {
  counterInterval,
  isManagerQuantity,
  managerQuantity,
  profileAmount,
  profilePrice,
} from "../core/user-manager-fields";
import { tableFilters } from "../core/table-where";
import {
  addressLiteral,
  referenceCondition,
  listCondition,
  namedReferenceCondition,
  jobScriptCondition,
  sharedLeaseCondition,
  leaseAddressCondition,
  matcherCondition,
} from "./_row-operation";
import {
  inventoryItemName,
  dhcpNetworkPrefix,
  dhcpCodeFields,
  dhcpCodeNumber,
  dhcpAddressList,
  accountingStatus,
  validDhcpStatus,
  dhcpClientWireStatus,
  tableFilter,
  supportsTableFilter,
} from "../core/schema";
import { Cmd, looksLikeError, quoted } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { READ, defineTool } from "../core/registry";
import type { ToolContext } from "../core/context";
import type { ToolModule } from "../core/registry";

import {
  settingsFields,
  summaryFields,
  inventoryFields,
  valueSourceMenus,
  tableQueryFields,
  lookupColumns,
  legacyMemoryFields,
  containerFields7172,
  statusOnlyFlags,
  tableSummaryFields,
  defaultScripts,
  menuPrintModes,
  settingsOidMenus,
  printSummaries,
  printSelectors,
  printModes,
  inventorySelectorKey,
  filterById,
  rowId,
  fileId,
  validId,
  tableOrder,
  settingsGetFields,
} from "../core/routeros-menus";
import { resetFields } from "../core/routeros-config-fields";
export { inventoryFields };

type Menu = keyof typeof tableQueryFields;
const commonFlags = new Set(
  "default disabled dynamic inactive invalid managed running slave".split(" "),
);
const routeFlags = new Set(
  "active bgp bgp-mpls-vpn bgp-net blackhole connect dhcp ecmp evpn filtered hw-offloaded is-is isis ldp-address ldp-mapping modem ospf rip slaac static suppress-hw-offload unreachable vpn".split(
    " ",
  ),
);

const legacyFields: Partial<Record<Menu, string>> = {
  "/interface/ethernet/pon": "name,status",
  "/routing/stats/memory": legacyMemoryFields,
};

// These columns fail the entire print on 7.17.2, even with no matching rows.
const unavailable7172: Partial<Record<Menu, readonly string[]>> = {
  "/interface/vxlan": [
    "arp-accept",
    "bridge",
    "bridge-pvid",
    "checksum",
    "hw",
    "hw-offloaded",
    "learning",
    "rem-csum",
    "ttl",
  ],
  "/routing/gmp": ["comment"],
  "/routing/rule": ["chain", "realm", "vrf"],
  "/routing/ospf/neighbor": ["interface"],
  "/routing/ospf/interface": ["disabled", "interface", "auth", "auth-id", "passive"],
  ...missingBgp7172,
  "/routing/bgp/advertisements": ["igp-metric", "otc"],
  "/routing/route": ["bgp.session"],
  ...missingIoT7172,
  "/iot/bluetooth/scanners/advertisements": ["legacy", "phy", "phy-secondary"],
  "/iot/lora": [...missingIoT7172["/iot/lora"], "version"],
  "/iot/mqtt/brokers": [...missingIoT7172["/iot/mqtt/brokers"], "Will message enabled"],
  "/tool/netwatch": netwatchEarlyFields,
};

const unavailable6: Partial<Record<Menu, readonly string[]>> = {
  "/routing/bgp/instance": ["vrf", "always-compare-med", "multipath", "inactive"],
  "/mpls/interface": ["input"],
  "/mpls/ldp/interface": ["afi"],
  "/mpls/ldp/local-mapping": ["vrf"],
  "/mpls/ldp/remote-mapping": ["vrf"],
  "/mpls/ldp/accept-filter": ["vrf"],
  "/mpls/ldp/advertise-filter": ["vrf"],
  "/ip/route": ["suppress-hw-offload"],
  "/ipv6/route": ["suppress-hw-offload"],
  "/routing/rule": ["chain", "realm", "vrf", "min-prefix", "default", "inactive"],
  "/routing/ospf/neighbor": ["area", "timeout", "virtual", "dynamic"],
  "/routing/ospf/lsa": [
    "dynamic",
    "self-originated",
    "flushing",
    "wraparound",
    "link",
    "link-instance-id",
  ],
};

const since726: Partial<Record<Menu, readonly string[]>> = {
  "/system/resource/hardware": ["overcurrent"],
  "/app": ["check-update-result"],
  "/container": ["check-update-result", "dynamic"],
  "/cmr/device": [
    "controller",
    "inactive",
    "pending",
    "remote-pending",
    "stale",
    "upgrade-available",
  ],
  "/cmr/upgrade": ["dynamic"],
  "/cmr/upgrade/job": ["disabled"],
  "/routing/bgp/evpn/esi": ["inactive"],
  "/iot/lora": ["ftime-mode"],
  "/ipv6/pool": ["address-lists"],
  "/tool/netwatch": netwatch726Fields,
  "/user-manager/user/group": ["allowed-auth-methods", "offered-eap-methods"],
  "/interface/bridge": ["dhcp-snooping-option82-policy", "dhcp-snooping-vlan-ids"],
  "/interface/dot1x/client": ["check-certificate"],
  "/interface/wifi": ["datapath.batman-adv"],
  "/interface/wifi/easymesh/bss": ["branch-utilization", "ieee-chan", "opclass", "primary-chan"],
  "/interface/wifi/easymesh/sta": ["backhaul"],
  "/interface/lte": ["apn-profile"],
  "/interface/wifi/configuration": ["datapath.batman-adv"],
  "/interface/wifi/datapath": ["batman-adv"],
  "/interface/wifi/network": ["datapath.batman-adv"],
  "/ip/ipsec/mode-config": ["address6", "address6-pool"],
  "/routing/route": ["rpki-aspa"],
  "/interface/ethernet": ["equipment-id", "hw-version", "omcc-version", "sw-version", "vendor-id"],
  "/interface/ethernet/switch/port": ["egress-rate", "ingress-rate"],
  "/interface/ethernet/switch/port-isolation": ["current-forwarding-override"],
};

const menus = Object.keys(tableQueryFields) as [Menu, ...Menu[]];

const maxFields = 64;
const selection = z
  .array(z.string().min(1))
  .min(1)
  .max(maxFields)
  .optional()
  .describe("Public columns to return. Omit for defaults on menus without dedicated summaries.");
const valueInput = {
  config: z
    .boolean()
    .optional()
    .describe(
      "Use print config on Wi-Fi, CMR, IGMP proxy interface, apptraffic and device mode menus that support it. For get or find use values instead.",
    ),
  value_name: z
    .string()
    .min(1)
    .describe("Read one public CLI field via get. A table requires id. Omit fields and filters.")
    .optional(),
  as_string: z.boolean().optional().describe("Request RouterOS as-string formatting for get."),
  as_string_value: z
    .boolean()
    .optional()
    .describe("Request RouterOS as-string-value formatting for get."),
  values: z
    .enum(["all", "config"])
    .optional()
    .describe(
      "For get or find on Wi-Fi, Wi-Fi configuration/dashboard settings, CMR alerts/upgrades, apptraffic, IGMP proxy interfaces and device mode only.",
    ),
};

type ValueInput = z.infer<z.ZodObject<typeof valueInput>> & {
  menu: string;
  fields?: string[];
  id?: string;
};

// CHR casts values such as 64512:148 to time before JSON serialization.
// Wi-Fi accepts kilometers and stores whole meters.
function wifiDistanceKey(menu: string) {
  if (menu === "/interface/wifi/configuration") return "distance";
  if (["/interface/wifi", "/interface/wifi/network/radio", "/cmr/wifi/radio"].includes(menu))
    return "configuration.distance";
}

// CAPsMAN uses kHz for native primary frequency arrays. Secondary channels already use MHz.
function capsFrequencyKey(menu: string) {
  if (menu === "/caps-man/channel") return "frequency";
  if (menu.startsWith("/caps-man/")) return "channel.frequency";
}

const meshDelayField = "hwmp-rann-propagation-delay";

/** RouterOS 6 has no as-string on mesh get. Keep missing or unfamiliar values intact. */
function meshDelaySeconds(ticks: string) {
  return /^\d{1,3}$/.test(ticks) ? String(Number(ticks) / 100) : ticks;
}

function displayedTextField(menu: string, field: string) {
  // Native queue scalars are in thousandths. Simple queue pairs already include the decimal.
  if (menu === "/queue/tree") return field === "bucket-size";
  if (menu === "/queue/simple") return field === "total-bucket-size";
  // Mesh uses hundredths of a second and legacy wireless stores kHz instead of MHz.
  if (menu === "/interface/mesh") return field === meshDelayField;
  if (menu === "/interface/wireless/channels") return field === "frequency" || field === "width";
  if (menu === "/routing/route") return field === "dst-address";
  if (menu === "/routing/ospf/instance") return field === "domain-id";
  if (menu === "/interface/vpls") return field === "vpls-id";
  if (menu === "/routing/bgp/vpls")
    return ["rd", "export-route-targets", "import-route-targets", "current-peers"].includes(field);
  return (
    (menu === "/routing/bgp/evpn" || menu === "/routing/bgp/vpn") &&
    ["rd", "export.route-targets", "import.route-targets"].includes(field)
  );
}

// healthcheck-status includes arbitrary stdout after the result. Only emit known states.
function healthSummary(expression: string) {
  return `:local hc [:tostr ${expression}]; :local brief "unknown"; :if ([:len $hc]=0) do={ :set brief "" }; :if ($hc~"^good(,|\\$)") do={ :set brief "good" }; :if ($hc~"^failed( |,|\\$)") do={ :set brief "failed" }`;
}
function healthState(value: unknown) {
  return value === "good" || value === "failed" || value === "" ? value : "unknown";
}

// CHR get omits inherited CAPsMAN properties, proxy cache values and latency counters.
async function usePrintedRow(a: ValueInput, ctx: ToolContext) {
  if (a.menu === "/routing/stats/memory" && a.as_string === undefined && !a.as_string_value)
    return isRouterOS7172(await routerOSVersion(ctx.device));
  if (a.menu === "/caps-man/actual-interface-configuration")
    return a.as_string === undefined && a.as_string_value === undefined;
  return (
    (a.menu === "/ip/proxy/cache-contents" ||
      a.menu === "/tool/traffic-generator/stats/latency-distribution") &&
    !(await isRouterOS6(ctx))
  );
}

/** Use the same native table for individual values and paged inventory reads. */
async function inventoryPath(menu: string, ctx: ToolContext) {
  if (menu === "/routing/rule" && (await isRouterOS6(ctx))) return "/ip route rule";
  if (menu === "/mpls/settings" && (await isRouterOS6(ctx))) return "/mpls";
  if (isTeMenu(menu)) return tePath(menu, await isRouterOS6(ctx));
  const direction = mappingDirection(menu);
  if (direction) return mappingPaths[direction][(await isRouterOS6(ctx)) ? 1 : 0];
  return `/${menu.slice(1).replaceAll("/", " ")}`;
}

async function readValue(a: ValueInput, available: string[], ctx: ToolContext, column?: string) {
  const path = await inventoryPath(a.menu, ctx);
  const find = a.id ? new Cmd(`${path} find where`).set(".id", a.id) : undefined;
  const exists = find?.build();
  if (find && a.value_name && statusOnlyFlags[a.menu]?.includes(a.value_name)) {
    if (a.fields || a.config || a.values || a.as_string || a.as_string_value)
      return "Error: This status flag only accepts id and value_name.";
    const flagged = find.raw("and").switch(a.value_name, true).build();
    const query = `:if ([:len [${exists}]] = 1) do={ :put ([:len [${flagged}]] = 1) }`;
    const value = (
      await executeMikrotikCommand(query, ctx, { maxMs: 10000 }).catch(() => "")
    ).trim();
    if (value !== "true" && value !== "false") return "Error: Cannot verify row status.";
    return JSON.stringify({ menu: a.menu, id: a.id, values: { [a.value_name]: value } });
  }
  if (!a.value_name || !available.includes(a.value_name) || a.fields || a.config)
    return "Error: Select one public value_name without fields for get.";
  if (a.values && !valueSourceMenus.has(a.menu)) return "Error: This menu does not support values.";
  if (
    (a.menu === "/tool/e-mail" && a.value_name === "tls-version") ||
    (a.menu === "/tr069-client" && a.value_name === "vrf")
  ) {
    const version = await routerOSVersion(ctx.device);
    if (version && (version.major < 7 || (version.major === 7 && version.minor < 26)))
      return `Error: ${a.value_name} in ${a.menu} requires RouterOS 7.26 or later.`;
  }
  const price = a.menu === "/user-manager/profile" && a.value_name === "price";
  const display =
    (a.menu === "/openflow" && ["controllers", "passive-port"].includes(a.value_name)) ||
    (a.menu === "/system/resource/irq" && a.value_name === "cpu");
  const asString =
    a.as_string ??
    (!a.as_string_value &&
      (price || display || displayedTextField(a.menu, a.value_name)) &&
      !(a.menu === "/routing/ospf/instance" && (await isRouterOS6(ctx))));
  const legacyDelay =
    asString &&
    a.menu === "/interface/mesh" &&
    a.value_name === meshDelayField &&
    (await isRouterOS6(ctx));
  const get = new Cmd(`${path} get`)
    .opt("number", a.id)
    .set("value-name", column ?? a.value_name)
    .opt("values", a.values)
    .raw(asString && !legacyDelay ? "as-string" : undefined)
    .raw(a.as_string_value ? "as-string-value" : undefined);
  // CHR returns an empty value for both missing rows and unset properties.
  const health = a.menu === "/container" && a.value_name === "healthcheck-status";
  const read =
    column === "routing-mark" && a.menu === "/ipv6/route"
      ? ':put "value=main"'
      : health
        ? `${healthSummary(`[${get.build()}]`)}; :put ("value=" . $brief)`
        : `:put ("value=" . [:tostr [${get.build()}]])`;
  const legacyLsa = a.menu === "/routing/ospf/lsa" && (await isRouterOS6(ctx));
  const printedRow =
    a.id && legacyLsa
      ? new Cmd(`${path} print as-value detail where`).set(".id", a.id).build()
      : a.id && (await usePrintedRow(a, ctx))
        ? new Cmd(`${path} print as-value`)
            .set("proplist", a.value_name)
            .raw("where")
            .set(".id", a.id)
            .build()
        : undefined;
  const query = printedRow
    ? `:do { :local rows [${printedRow}]; :if ([:len $rows]=1) do={ :put ("value=" . [:tostr ([:pick $rows 0]->${quoted(column ?? a.value_name)})]) } }`
    : exists
      ? `:if ([:len [${exists}]] = 1) do={ ${read} }`
      : read;
  const raw = await executeMikrotikCommand(query, ctx, { maxMs: 10000 }).catch(() => "");
  if (!raw.startsWith("value=")) {
    if (a.menu === "/interface/ethernet" && a.value_name === "switch")
      return "Error: Check the Ethernet ID and switch hardware. CHR does not expose this field.";
    return "Error: Value unavailable. Check the row, field and menu support.";
  }
  let value = raw.slice(6).replace(/\r?\n$/, "");
  if (legacyDelay) value = meshDelaySeconds(value);
  if (column === "routing-mark" && a.value_name === "routing-table" && !value) value = "main";
  if (a.menu === "/system/health" && !a.id && !value)
    return "Error: No reading for this x86 sensor. Check state and the available hardware.";
  if (
    a.value_name === wifiDistanceKey(a.menu) &&
    a.as_string === undefined &&
    a.as_string_value === undefined &&
    /^\d+$/.test(value)
  )
    value = String(Number(value) / 1000);
  if (
    a.value_name === capsFrequencyKey(a.menu) &&
    a.as_string === undefined &&
    a.as_string_value === undefined &&
    /^\d+(?:;\d+)*$/.test(value)
  )
    value = value
      .split(";")
      .map((khz) => Number(khz) / 1000)
      .join(",");
  return JSON.stringify({
    menu: a.menu,
    id: a.id,
    values: { [a.value_name]: health ? healthState(value) : value },
  });
}

const idInput = z.union([z.string().regex(rowId), z.string().regex(fileId)]);

/** Resolve exact names in one read. Keep only a single stable ID per name, in input order. */
async function resolveInventoryItems(menu: Menu, selectors: string[], ctx: ToolContext) {
  const names = selectors.filter((item) => !validId(menu, item));
  if (!names.length) return selectors;
  const path = menu.replaceAll("/", " ").trimStart();
  const list = names.map((name) => quoted(name)).join(";");
  const command = new Cmd(
    `:foreach selName in={${list}} do={ :local matches [/${path} find where name=$selName]; :put ("id=" . [:tostr $matches]) }`,
  );
  const raw = await executeMikrotikCommand(command.build(), ctx, { maxMs: 10000 }).catch(() => "");
  const lines = raw.trim().split(/\r?\n/);
  if (
    lines.length !== names.length ||
    lines.some((line) => !line.startsWith("id=") || !validId(menu, line.slice(3)))
  )
    return;
  let index = 0;
  const ids = selectors.map((item) =>
    validId(menu, item) ? item : inventorySelectorKey(lines[index++]!.slice(3)),
  );
  if (new Set(ids).size === ids.length) return ids;
}

const inventoryInput = {
  ...valueInput,
  ...filePrintInput,
  get_all: z
    .boolean()
    .optional()
    .describe(
      "Get one row without value-name. Supply id, item_name or a unique find condition. Returns public fields only. Omit print options and string formatting.",
    ),
  value_name: valueInput.value_name.describe(
    "Read one public CLI field via get. Supply id, item_name or a single-match where or filters selector. Omit fields.",
  ),
  as_string: valueInput.as_string.describe(
    "Request RouterOS as-string formatting for get. User Manager profile price defaults to the displayed amount. Set false for raw hundredths of the price or Mesh RANN delay, raw kHz on wireless channels, or raw thousandths on queue tree bucket-size and simple queue total-bucket-size. OpenFlow controllers, passive-port and IRQ cpu default to their CLI spelling. On /caps-man/actual-interface-configuration, omit formatting options for inherited values or set false for the native get result.",
  ),
  ids_only: z
    .boolean()
    .optional()
    .describe(
      "Use find to return one page of stable row IDs and total count without reading row contents.",
    ),
  fields: selection,
  entry_type: z
    .enum(["static", "dynamic", "all", "active", "inactive"])
    .optional()
    .describe(
      "Select configured or dynamic rules before pagination. On /certificate only, active or inactive selects RouterOS certificate rows and excludes templates. IPv6 supports static and dynamic only in NAT. Omit for the default listing.",
    ),
  chain: z
    .string()
    .min(1)
    .max(255)
    .optional()
    .describe(
      "Exact chain on bridge filter/NAT, IPv4 firewall tables or IPv6 filter. Omit a separate chain filter.",
    ),
  print_mode: z
    .enum(printModes)
    .optional()
    .describe(
      "Select a supported RouterOS print view. Use basic or advanced on legacy /interface/wireless only. Use stats for interface and firewall counters, stats-detail for expanded device counters, or bytes, packets, rate or status where available. For Kid Control devices use activity for current rates or stats for rates, idle time and byte counters. On switch QoS ports use stats for traffic, usage for buffers or pfc for priority flow control. Use active for DHCP lease and binding columns, including waiting rows. Use oid for local SNMP object identifiers instead of values. Use fast-path for OpenFlow counters or per-cpu-count for IRQ distribution. Select individual queue fields for more detail. Print rows only.",
    ),
  from: z
    .array(z.union([idInput, inventoryItemName]))
    .min(1)
    .max(100)
    .optional()
    .describe(
      "Print up to 100 distinct stable IDs or exact unique names in input order before pagination. Use full paths for files. Omit id and item_name.",
    ),
  item_name: inventoryItemName
    .optional()
    .describe(
      "For get, resolve one exact, unique name on a table with a public name column. Supply value_name or get_all and omit id.",
    ),
  id: idInput
    .optional()
    .describe("Match one stable .id before pagination. Use from to select several IDs."),
  filters: z
    .array(tableFilter)
    .min(1)
    .max(8)
    .optional()
    .describe(
      "Public conditions before pagination. Supply text even for numbers. Compare durations by elapsed time (24h equals 1d). For /queue/simple burst-time use upload/download, e.g. 1m/2m. Both directions must match. != negates the pair. Omit operator for boolean flags. For /user-manager/session, a status string matches one received message (start, stop, interim, close-acked or expired). Otherwise use a string for field=value, true for the bare field or false for !field. A missing flag can match !field but not field=no.",
    ),
  where: z
    .string()
    .min(1)
    .max(4096)
    .optional()
    .describe(
      "Public RouterOS conditions without the where keyword. Use up to eight filters, parentheses, !, and, or, &&, || and group tests =true or =false. Omit filters and filter_logic. No scripts or substitutions.",
    ),
  filter_logic: z
    .enum(["and", "or"])
    .optional()
    .describe(
      "Use 'and' (default) for all conditions or 'or' for any condition. Other selectors such as id and from always restrict the whole group.",
    ),
  order_by: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Sort by up to three comma-separated public fields, e.g. mtu,-pvid,name. Prefix each descending field with -. Page sorting requires selected fields. Use order_scope=table to sort before pagination.",
    ),
  order_scope: z
    .enum(["page", "table"])
    .optional()
    .describe(
      "Use table on RouterOS 7.24+ for native order-by across the filtered table before pagination. The router must sort all matching keys.",
    ),
  group_by: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Group by one public field on RouterOS 7.17+. Use count_only to page groups or ids_only to page IDs across groups. Each count covers the entire group.",
    ),
  menu: z.enum(menus),
  offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(100).default(25),
  count_only: z.boolean().default(false),
};
// as-value can return ordinary CPU and memory values even with oid. proplist also suppresses OIDs.
const oidValue = /^\.1\.3\.6\.1(?:\.\d{1,10}){1,124}$/;
async function oidLines(body: string, ctx: ToolContext) {
  const cmd = new Cmd(`:do { ${body}; :put "end-oid" }`);
  const raw = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 15000 }).catch(() => "");
  const lines = raw.trim().split(/\r?\n/);
  return lines.pop() === "end-oid" && !looksLikeError(raw) ? lines : undefined;
}

async function oidPage(
  a: z.infer<z.ZodObject<typeof inventoryInput>>,
  base: string,
  pageSelection: string,
  ctx: ToolContext,
) {
  const error = "Error: Cannot verify the OID page. Check menu support and refresh the table.";
  const data = await oidLines(
    `${pageSelection}; :put [:len $ids]; :if ([:len $page]>0) do={ :put [:tostr $page]; ${base} print oid show-ids without-paging !comments from=$page }`,
    ctx,
  );
  if (!data) return error;
  const [count, page, ...lines] = data;
  const total = Number(count),
    ids = page?.split(";") ?? [];
  if (
    !count ||
    !/^\d+$/.test(count) ||
    !Number.isSafeInteger(total) ||
    ids.length !== Math.min(a.limit, Math.max(0, total - a.offset)) ||
    ids.some((id) => !rowId.test(id)) ||
    new Set(ids).size !== ids.length
  )
    return error;
  const rows: Record<string, string>[] = [];
  const fields = new Set([".id"]);
  let row: Record<string, string> | undefined;
  for (const line of lines) {
    const parts = line.trim().split(/\s+/);
    if (parts[0]?.startsWith("*")) {
      if (parts[0] !== ids[rows.length]) return error;
      row = { ".id": parts[0] };
      rows.push(row);
    }
    if (!row) continue;
    for (const part of parts) {
      const m = /^([a-zA-Z][\w./-]*)=(\S+)$/.exec(part);
      if (!m || !oidValue.test(m[2]!) || (a.fields && !a.fields.includes(m[1]!))) continue;
      row[m[1]!] = m[2]!;
      fields.add(m[1]!);
    }
  }
  if (rows.length !== ids.length) return error;
  return JSON.stringify({
    menu: a.menu,
    total,
    offset: a.offset,
    next: a.offset + rows.length < total ? a.offset + rows.length : null,
    fields: [...fields],
    rows,
  });
}

function relativeName(name: string, prefix: string) {
  if (!name.startsWith(prefix)) throw new Error("File outside requested directory");
  return name.slice(prefix.length);
}

// RouterOS count-only overwrites the group named "total". Keep the native
// show-ids buckets and count on-device so even that label survives.
async function groupedPage(
  a: z.infer<z.ZodObject<typeof inventoryInput>>,
  base: string,
  where: string,
  ctx: ToolContext,
  column: string,
  prelude: string,
  view: string,
  filePrefix: string,
) {
  const read = new Cmd(`${base} print as-value show-ids`)
    .raw(view.trim())
    .set("group-by", column)
    .raw(where.trim())
    .build();
  const end = a.offset + a.limit;
  const entry = a.ids_only ? `"ids"=[:pick $bucket $skip (${end} - $cursor)];` : "";
  const command = new Cmd(
    `:do { ${prelude}:local data [${read}]; :local page [:toarray ""]; :local cursor 0; :foreach label,bucket in=$data do={ :local n [:len $bucket]; :local finish ($cursor + ${a.ids_only ? "$n" : "1"}); :if ($cursor < ${end} && $finish > ${a.offset}) do={ :local skip 0; :if ($cursor < ${a.offset}) do={ :set skip (${a.offset} - $cursor) }; :set ($page->[:len $page]) {${entry}"value"=[:tostr $label];"count"=$n} }; :set cursor $finish }; :put [:serialize to=json options=json.no-string-conversion value={"groups"=$page;"total"=$cursor}] }`,
  ).build();
  const raw = await executeMikrotikCommand(command, ctx, { maxMs: 15000 }).catch(() => "");
  try {
    const { groups, total } = z
      .object({
        total: z.int().nonnegative(),
        groups: z
          .array(
            z.object({
              value: z.string(),
              count: z.int().positive(),
              ids: a.ids_only
                ? z
                    .array(z.string().refine((id) => validId(a.menu, id)))
                    .min(1)
                    .max(a.limit)
                : z.never().optional(),
            }),
          )
          .max(a.limit),
      })
      .parse(JSON.parse(raw));
    const received = groups.reduce((n, g) => n + (g.ids?.length ?? 1), 0);
    if (
      received !== Math.min(a.limit, Math.max(0, total - a.offset)) ||
      groups.some((g) => g.ids && g.ids.length > g.count)
    )
      return "Error: Incomplete group page. Refresh the table.";
    if (filePrefix && a.group_by === "name") {
      for (const group of groups) group.value = relativeName(group.value, filePrefix);
    }
    return JSON.stringify({
      menu: a.menu,
      group_by: a.group_by,
      unit: a.ids_only ? "ids" : "groups",
      total,
      offset: a.offset,
      next: end < total ? end : null,
      groups,
    });
  } catch {
    return "Error: Grouped print unavailable. Check RouterOS version, menu and field.";
  }
}

// RouterOS 7.26 time fields without a standard duration suffix. A generic
// "-time" match would include build, creation and last-link timestamps.
const durationNames = new Set(
  `age idle-time host-dead-time dhcpv6-lease-time wifi-log-time expires-after status-autorefresh
  cache-max-ttl address-list-extra-time store-leases-disk lease-time bootp-lease-time delay-threshold
  preferred valid validity life-time reachable-time dhcpv4-expires-after expires-in max-fresh-time
  channel-time connected-time last-activity on-fail-retry-time disconnected-more-than starts-in run-time
  pause-left session-time-left trial-uptime-limit trial-uptime-reset uptime-limit from-time till-time
  rate-limit-burst-time-rx rate-limit-burst-time-tx loop-protect-disable-time hwmp-preq-waiting-time
  ageing-time hello-time max-message-age last-topology-change mlag-heartbeat lldp-ttl cloud-rtt
  last-handshake persistent-keepalive client-keepalive refresh-time keepalive-time keepalive-timer
  hold-time remote.hold-time restart-timer adjacency min-rx min-tx remote-min-rx remote-min-tx required-min-rx
  process-time kernel-time cur-busy cur-calc cur-time max-busy max-calc max-time sched stop-time
  active-time controller-busy-time critical-temperature-time warning-temperature-time power-on-time
  discard-time flush-time read-time wait-time write-time offline-time offline-after min-runtime
  ping-start-after-boot reformat-hold-button reformat-hold-button-max preboot-etherboot
  route-index-delay-max route-index-delay-min latency-distribution-max
  rtt-avg rtt-jitter rtt-max rtt-min rtt-stdev http-resp-time resolve-time tcp-connect-time
  thr-avg thr-http-time thr-jitter thr-max thr-resolve-time thr-stdev thr-tcp-conn-time`.split(
    /\s+/,
  ),
);

/** The same key can be a duration, date or packet header in different menus. */
function isDurationField(menu: string, key: string) {
  switch (key) {
    case "expires":
      return menu === "/certificate/scep-server/otp" || menu === "/routing/rpki/session";
    case "last-update":
      return menu === "/routing/rip/neighbor";
    case "last-seen":
      return [
        "/ip/dhcp-server/lease",
        "/dude/ros/lease",
        "/ip/ipsec/active-peers",
        "/ipv6/dhcp-relay/routes",
        "/ipv6/dhcp-server/binding",
        "/zerotier/controller/member",
      ].includes(menu);
    case "ttl":
      return menu.startsWith("/ip/dns/");
    case "timestamp":
      return menu === "/routing/stats/pcap";
    case "latency":
      return menu === "/zerotier/peer";
  }
  return (
    durationNames.has(key) ||
    /(?:^|[.-])(?:timeout|interval|period|lifetime|deadline|delay|duration|uptime|mac-caching|interim-update|group-key-update|transition-time|transition-threshold-time|allow-signal-out-of-range|burst-time|codel-target|codel-ce-threshold|cake-rtt)$/.test(
      key,
    )
  );
}

/** Older RouterOS compares quoted durations by spelling. Some timers also return text or nil. */
function timeCondition(menu: string, key: string, operator: string, value: string) {
  const field = `$${quoted(key)}`;
  const op = operator === "!=" ? "=" : operator;
  const compare = (source: string, duration: string) =>
    `([:totime ${source}]${op}[:totime ${quoted(duration)}])`;
  let condition: string;
  if (menu === "/queue/simple" && key === "burst-time") {
    const pair = value.split("/");
    if (pair.length !== 2 || !pair.every(validFilterDuration)) return;
    const split = `[:find ${field} "/"]`;
    const upload = compare(`[:pick ${field} 0 ${split}]`, pair[0]!);
    const download = compare(`[:pick ${field} (${split}+1) [:len ${field}]]`, pair[1]!);
    condition = `(${upload} && ${download})`;
  } else {
    if (!isDurationField(menu, key) && !(menu === "/system/scheduler" && key === "start-time"))
      return;
    if (!validFilterDuration(value)) return;
    // 7.17.2 converts empty values to zero. On all tested releases nil sorts before a time.
    condition = `([:len [:tostr ${field}]]>0 && [:typeof [:totime ${field}]]="time" && ${compare(field, value)})`;
  }
  return operator === "!=" ? `!${condition}` : condition;
}

function validFilterDuration(value: string) {
  const ns = routerOSDurationNanos(value);
  return ns !== null && ns <= 9223372036854775807n;
}

function projectFields(menu: string, fields: string[], source: "item" | "values") {
  const names = fields.map(quoted).join(";");
  // RouterOS JSON drops fractional seconds and renders long durations as dates in January 1970.
  // Leave calendar timestamps and non-time values (e.g. "disabled") alone.
  const durations = fields.filter((key) => isDurationField(menu, key));
  const formatTime = durations.length
    ? `; :foreach duration in={${durations.map(quoted).join(";")}} do={ :if ([:typeof ($selected->$duration)]="time") do={ :set ($selected->$duration) [:tostr ($selected->$duration)] } }`
    : "";
  // RouterOS JSON drops /128 even though find distinguishes ip6-prefix from ip6.
  return `:local selected [:toarray ""]; :foreach field in={${names}} do={ :if ([:typeof ($${source}->$field)]!="nil" && [:typeof ($${source}->$field)]!="nothing") do={ :set ($selected->$field) ($${source}->$field); :if ([:typeof ($selected->$field)]="ip6-prefix") do={ :set ($selected->$field) [:tostr ($selected->$field)] } } }${formatTime}`;
}
const settingsInput = {
  ...valueInput,
  get_all: z
    .boolean()
    .optional()
    .describe(
      "Use get without value-name. Return only public settings. Omit print options, fields and string formatting.",
    ),
  print_mode: z
    .literal("oid")
    .optional()
    .describe(
      "Display local SNMP OIDs where supported. Omit get and config inputs. Use fields to select OID names.",
    ),
  fields: selection,
  menu: z.enum(
    Object.keys(settingsGetFields) as [
      keyof typeof settingsGetFields,
      ...(keyof typeof settingsGetFields)[],
    ],
  ),
};
const defaultConfigInput = {
  view: z.enum(["default", ...defaultScripts]),
  value_name: z
    .enum(defaultScripts)
    .optional()
    .describe("Select a script with get. A subview accepts only its own field."),
  as_string: valueInput.as_string,
  as_string_value: valueInput.as_string_value,
};

const metadataFields = {
  "/user/ssh-keys/private/print": tableSummaryFields["/user/ssh-keys/private"],
  "/container/log/print": "container,time",
  "/iot/mqtt/subscriptions/monitor-data": "broker,time",
  "/system/ntp/monitor-peers": "address,delay,offset,jitter,stratum",
} as const;
const metadataInput = {
  action: z.enum([
    "/user/ssh-keys/private/print",
    "/container/log/print",
    "/iot/mqtt/subscriptions/monitor-data",
    "/system/ntp/monitor-peers",
  ]),
  limit: z.number().int().min(1).max(50).default(10),
  proplist: z
    .array(z.enum(summaryFields["/system/ntp"]!.values.split(" ")))
    .min(1)
    .max(12)
    .optional()
    .describe(
      "NTP only. Choose distinct metrics. Defaults to address, delay, offset, jitter and stratum.",
    ),
  duration: monitorOptions.duration.describe("NTP only. Collect for 20ms through 5s, default 3s."),
  freeze_frame_interval: monitorOptions.freeze_frame_interval.describe(
    "NTP only. Set the display refresh from 20ms through 30s.",
  ),
  without_paging: monitorOptions.without_paging.describe("NTP only. Disable console paging."),
  as_value: monitorOptions.as_value.describe(
    "NTP only. Return a JSON array by default. Use false for one line per peer with the same field and row limits.",
  ),
  count_only: z
    .boolean()
    .default(false)
    .describe("Return just the total for a print action, without reading key or log details."),
};
export const inventoryTools: ToolModule = [
  defineTool({
    name: "read_routeros_table",
    title: "Read a RouterOS Inventory Table",
    annotations: READ,
    description:
      "Read public fields and .id values from a supported RouterOS table. BGP advertisements on v7 return rows without IDs. Filter by peer or IP destination and omit get, id and from. For numeric L2VPN destinations use list_bgp_advertisements with detail=true. Time-coerced dst values return null with a warning. On /routing/route use dst-address for exact route distinguishers and afi=ip or afi=ipv6 for IP families. For find use ids_only with optional where filters. Select owner on /system/scheduler, by on /system/history or script and policy on /system/script/job. Job script equality uses the complete name or a saved script ID. For get supply value_name for one field or get_all for the public row, with id, item_name or a find condition (where or filters) matching exactly one row. Container healthcheck-status returns good, failed, empty or unknown without command output. Use healthy or unhealthy for filters and groups. Use exact flag names including HTTPS, DHCP, AH, ESP and downloading/extracting. For private-key on certificate or IPsec RSA rows, HotSpot mac-cookie, OpenVPN tls-auth and tls-crypt, and active IPsec peer ppk, only boolean status is available by id and value_name. No key or cookie values are read. BGP rd and route targets use text by default to avoid time conversion. Use fields for print proplist, from for selected stable IDs, and print_mode=stats for traffic counters. Menus with dedicated summaries require explicit selectors. Includes User Manager payments, routing tables, DNS cache metadata, Dude inventory, bridge MST, VXLAN VTEPs, DNS adlists and forwarders, HotSpot, DHCP options, routing, Wi-Fi, container layers, switch host/VLAN tables, switch QoS ports and profiles, powerline, PTP, BFD key metadata, EVPN and optional packages. Use the exact slash-separated menu enum. Results are projections, not full configurations. Missing package or device support returns an error.",
    inputSchema: inventoryInput,
    handler: async function readTable(
      input: z.infer<z.ZodObject<typeof inventoryInput>>,
      ctx,
    ): Promise<string> {
      const a = z.object(inventoryInput).parse(input);
      if (a.filter_logic && !a.filters) return "Error: Supply filters with filter_logic.";
      const get = Boolean(a.value_name || a.get_all);
      if (
        a.get_all &&
        (a.value_name ||
          a.fields ||
          a.config ||
          a.as_string !== undefined ||
          a.as_string_value !== undefined)
      )
        return "Error: Use get_all without value_name, fields, config or string formatting.";
      const filteredGet = Boolean(get && (a.where || a.filters));
      if (filteredGet && (a.id || a.item_name))
        return "Error: Use a find condition without id or item_name for get.";
      const expression =
        a.where !== undefined
          ? tableFilters(a.where, lookupColumns(a.menu, tableQueryFields[a.menu]), a.menu)
          : undefined;
      if (a.where !== undefined) {
        if (!expression || a.filters || a.filter_logic || (expression.id && (a.id || a.from)))
          return "Error: Supply a valid public where expression without filters, filter_logic or conflicting selectors.";
        a.filters = expression.filters;
        if (expression.id) a.id = expression.id;
        if (expression.matchAny) a.filter_logic = "or";
      }
      // CHR loses NPK metadata and matches no package filters under relative paths.
      const packageInfo =
        a.relative &&
        a.path &&
        (a.fields?.some((k) => k.startsWith("package-")) ||
          a.filters?.some(({ field }) => field.startsWith("package-")) ||
          a.group_by?.startsWith("package-") ||
          a.order_by?.includes("package-"));
      const directory = packageInfo ? a.path!.split("/").filter(Boolean).join("/") : "";
      const filePrefix = directory ? `${directory}/` : "";
      const fileOptions = filePrintOptions(filePrefix ? { ...a, relative: false } : a);
      if (
        fileOptions &&
        (a.menu !== "/file" ||
          get ||
          a.as_string !== undefined ||
          a.as_string_value !== undefined ||
          a.values)
      )
        return "Error: Use path, recursive, relative and show_hidden only with /file print.";
      if (fileOptions && (await isRouterOS6(ctx)))
        return "Error: File listing options require RouterOS 7.";
      if (a.id && !validId(a.menu, a.id)) return "Error: Invalid ID for this menu.";
      if (a.item_name && (!get || a.id || a.from))
        return "Error: Use item_name with value_name or get_all, without id or from.";
      const from = a.from?.map(inventorySelectorKey);
      if (
        from &&
        (a.id ||
          (a.ids_only && !a.group_by) ||
          get ||
          filterById.has(a.menu) ||
          from.some((item) => item.startsWith("*") && !validId(a.menu, item)) ||
          new Set(from).size !== from.length)
      )
        return "Error: Use distinct supported IDs or exact names for print, without id, get or find.";
      if (a.config && ((a.ids_only && !a.group_by) || !valueSourceMenus.has(a.menu)))
        return "Error: Use config only with print on a supported menu.";
      if (
        a.print_mode &&
        (!menuPrintModes[a.menu]?.includes(a.print_mode) ||
          a.as_string !== undefined ||
          a.as_string_value !== undefined ||
          get ||
          a.config ||
          a.ids_only ||
          a.count_only ||
          a.group_by)
      )
        return "Error: Choose a print mode supported by this menu and omit get, config, count and ID-only options.";
      if (
        a.menu === "/container" &&
        (a.group_by === "healthcheck-status" ||
          a.filters?.some((f) => f.field === "healthcheck-status") ||
          (a.order_scope === "table" && a.order_by?.includes("healthcheck-status")))
      )
        return "Error: Use healthy or unhealthy flags to filter, group or sort containers on the router.";
      const selectors = printSelectors[a.menu];
      if (
        (a.entry_type &&
          (!selectors?.includes(a.entry_type) ||
            (a.menu !== "/certificate" && a.filters?.some((f) => f.field === "dynamic")))) ||
        (a.chain &&
          (!selectors?.includes("chain") || a.filters?.some((f) => f.field === "chain"))) ||
        ((a.entry_type || a.chain) && (get || (a.ids_only && !a.group_by)))
      )
        return "Error: Use supported entry_type and chain selectors only with print. Omit duplicate filters.";
      const igmpTemplates = a.menu === "/routing/pimsm/igmp-interface-template";
      if (a.menu === "/system/health" && (await x86Health(ctx.device)))
        return "Error: x86 health has no sensor rows. Use read_routeros_settings with get_all or value_name.";
      const route = a.menu === "/ip/route" || a.menu === "/ipv6/route";
      const vteps = a.menu === "/interface/vxlan/vteps";
      const vpn = a.menu === "/routing/bgp/vpn";
      const bgpInstance = a.menu === "/routing/bgp/instance";
      const evpn = a.menu === "/routing/bgp/evpn";
      const previous = legacyFields[a.menu];
      const container = containerFields7172[a.menu];
      const link = isLinkMenu(a.menu) ? a.menu : undefined;
      const newer = since726[a.menu];
      const early = unavailable7172[a.menu];
      const dhcpService = isDhcpServiceMenu(a.menu);
      const dhcpTable = dhcpRowTables.has(a.menu);
      const addressTable =
        dhcpService ||
        dhcpTable ||
        [
          "/ip/address",
          "/ipv6/address",
          "/ipv6/neighbor",
          "/ipv6/nd",
          "/ipv6/nd/prefix",
          "/ipv6/dhcp-server/binding",
        ].includes(a.menu);
      const pool =
        a.menu === "/ip/pool" || a.menu === "/ipv6/pool" ? missingPoolFields[a.menu] : undefined;
      const version =
        a.order_scope === "table" ||
        a.group_by ||
        from ||
        route ||
        previous ||
        a.menu === "/mpls/interface" ||
        a.menu.startsWith("/mpls/ldp/") ||
        a.menu === "/mpls/mangle" ||
        vteps ||
        a.menu === "/interface/list/member" ||
        a.menu === "/interface/vpls" ||
        vpn ||
        bgpInstance ||
        evpn ||
        container ||
        early ||
        addressTable ||
        link ||
        pool ||
        a.menu === "/ip/pool/used" ||
        a.menu === "/ipv6/pool/used" ||
        newer ||
        igmpTemplates ||
        a.menu.startsWith("/routing/ospf/") ||
        a.menu === "/interface/bridge"
          ? await routerOSVersion(ctx.device)
          : null;
      if (((bgpInstance || evpn) && legacyBgpVpn(version)) || (evpn && version?.major === 6))
        return "Error: This RouterOS release lacks the requested BGP menu.";
      if (
        bgpInstance &&
        version?.major === 7 &&
        version.minor < 25 &&
        (a.fields?.includes("always-compare-med") ||
          a.value_name === "always-compare-med" ||
          a.filters?.some((f) => f.field === "always-compare-med"))
      )
        return "Error: always-compare-med requires RouterOS 7.25 or later.";
      const unavailable = dhcpMenuError(a.menu, version);
      if (unavailable) return unavailable;
      if (version?.major === 6 && a.menu === "/mpls/mangle")
        return "Error: RouterOS 6 has no /mpls/mangle.";
      const advertisements = a.menu === "/routing/bgp/advertisements";
      const destinationWarning =
        "RouterOS converts numeric BGP destinations to times. Use list_bgp_advertisements with detail=true for the original dst.";
      if (advertisements && version?.major === 6)
        return "Error: RouterOS 6 lacks structured advertisement output. Use list_bgp_advertisements.";
      if (version && (version.major < 7 || (version.major === 7 && version.minor < 24))) {
        if (a.order_scope === "table")
          return "Error: Native order-by requires RouterOS 7.24+. Omit order_scope for page sorting.";
        if (a.group_by && (version.major < 7 || version.minor < 17))
          return "Error: Group-by requires RouterOS 7.17+. Omit group_by to read ungrouped rows.";
      }
      if (advertisements && (a.id || get))
        return "Error: BGP advertisements have no selectable row IDs. Print with peer or dst filters.";
      const legacyRoute = route && version?.major === 6;
      const legacyLsa = a.menu === "/routing/ospf/lsa" && version?.major === 6;
      if (legacyRoute && a.print_mode === "stats")
        return "Error: RouterOS 6 lacks route stats. Omit print_mode.";
      if (
        legacyRoute &&
        a.filters?.some(
          ({ field, operator = "=", value }) =>
            field === "routing-table" &&
            (typeof value !== "string" || !value || !["=", "!="].includes(operator)),
        )
      )
        return "Error: Match a RouterOS 6 routing table by name with = or !=.";
      // Deprecated names can accept writes but return empty values from get and print.
      const column = (key: string) => {
        if (a.menu === "/interface/vxlan" && key === "vtep-vrf") return vxlanVrfField(version);
        if (link === "/interface/bridge/mdb" && mdbPortField(version) === "ports") {
          if (key === "interface") return "ports";
          if (key === "on-interface") return "on-ports";
        }
        if (legacyRoute && key === "routing-table") return "routing-mark";
        if (
          key === "afi" &&
          (a.menu === "/routing/bgp/connection" || a.menu === "/routing/bgp/template")
        )
          return bgpFamilyField(version);
        if (legacyLsa && key === "sequence") return "sequence-number";
        if (a.menu === "/routing/ospf/interface" && key === "type" && isRouterOS6Or7172(version))
          return "network-type";
        if (version?.major === 6) {
          if (a.menu === "/mpls/interface" && key === "builtin") return "default";
          if (a.menu === "/mpls/ldp/interface" && key === "transport-addresses")
            return "transport-address";
          if (a.menu === "/routing/ospf/area/range" && key === "prefix") return "range";
          if (a.menu === "/routing/ospf/neighbor" && key === "dr") return "dr-address";
          if (a.menu === "/routing/ospf/neighbor" && key === "bdr") return "backup-dr-address";
          if (a.menu === "/routing/ospf/interface" && key === "address") return "ip-address";
          if (a.menu === "/routing/ospf/interface" && key === "auth") return "authentication";
          if (a.menu === "/routing/ospf/interface" && key === "auth-id")
            return "authentication-key-id";
        }
        if (
          a.menu === "/interface/bridge" &&
          (key === "last-member-interval" || key === "last-member-query-interval")
        )
          return legacyBridgeInterval(version)
            ? "last-member-interval"
            : "last-member-query-interval";
        if (link === "/interface/vrrp" && (key === "group-master" || key === "group-authority"))
          return vrrpGroupField(version);
        return key;
      };
      const older = version && (version.major < 7 || (version.major === 7 && version.minor < 26));
      const legacyNetwatch = version?.major === 6 && a.menu === "/tool/netwatch";
      const legacyColumns =
        vteps && legacyVteps(version)
          ? "interface,remote-ip,port"
          : legacyNetwatch
            ? netwatchV6Fields.join(",")
            : previous && older
              ? previous
              : undefined;
      if (legacyNetwatch && a.print_mode)
        return "Error: Netwatch on RouterOS 6 has no statistics view.";
      const nativeContainer = container && isRouterOS7172(version) ? container : undefined;
      const excluded: readonly string[] | undefined = link
        ? missingLinkFields(link, version)
        : addressTable
          ? missingAddressFields(a.menu, version)
          : pool && isRouterOS6Or7172(version)
            ? pool
            : early && isRouterOS7172(version)
              ? early
              : version?.major === 6
                ? unavailable6[a.menu]
                : undefined;
      const unsupported = excluded?.find(
        (key) =>
          a.fields?.includes(key) ||
          a.value_name === key ||
          a.filters?.some(({ field }) => field === key),
      );
      if (
        a.menu === "/ipv6/nd" &&
        isRouterOS6Or7172(version) &&
        a.filters?.some(({ field, value }) => field === "advertise-dns" && value === "self")
      )
        return "Error: This RouterOS version accepts only yes or no for advertise-dns.";
      if (unsupported)
        return `Error: RouterOS ${version?.major === 6 ? "6" : isRouterOS7172(version) ? "7.17.2" : "before 7.26"} lacks ${unsupported} on ${a.menu}.`;
      const legacyVpn = vpn && legacyBgpVpn(version);
      const option82 = a.menu === "/interface/bridge" && legacyBridgeOption82(version);
      const supported = (field: string) =>
        (!option82 || (field !== "dhcp-agent-circuit-id" && field !== "dhcp-agent-remote-id")) &&
        (!vpn || field !== (legacyVpn ? "instance" : "import.router-id")) &&
        !(
          bgpInstance &&
          field === "always-compare-med" &&
          version?.major === 7 &&
          version.minor < 25
        ) &&
        (!vteps || field !== "port" || legacyVteps(version)) &&
        (!older || !newer?.includes(field)) &&
        !excluded?.includes(field);
      const available = (nativeContainer ?? legacyColumns ?? tableQueryFields[a.menu])
        .split(",")
        .filter(supported);
      if (option82) available.push("add-dhcp-option82");
      if (
        older &&
        newer &&
        (a.fields?.some((key) => !supported(key)) || (a.value_name && !supported(a.value_name)))
      )
        return "Error: Selected field requires RouterOS 7.26 or later.";
      if (
        a.group_by &&
        (!available.includes(a.group_by) ||
          (!a.ids_only && !a.count_only) ||
          a.fields ||
          a.order_by ||
          a.values)
      )
        return "Error: Select one public group_by field and either count_only or ids_only without columns, sorting or values.";
      if ((a.order_scope && !a.order_by) || (a.order_by && a.count_only))
        return "Error: order_scope requires order_by, and sorting cannot be combined with count_only.";
      if (
        (a.item_name || from?.some((item) => !validId(a.menu, item))) &&
        !available.includes("name")
      )
        return "Error: This menu has no public name column. Use stable IDs.";
      if (get || a.as_string || a.as_string_value) {
        if (
          (!a.id && !a.item_name && !filteredGet) ||
          a.ids_only ||
          a.count_only ||
          (a.filters && !filteredGet) ||
          a.order_by ||
          a.offset ||
          a.limit !== 25
        )
          return "Error: Table get requires a single id, item_name or unique find condition without sorting, pagination or count options.";
        if (
          !a.get_all &&
          (a.item_name || filteredGet) &&
          (!a.value_name ||
            a.fields ||
            a.config ||
            (!available.includes(a.value_name) && !statusOnlyFlags[a.menu]?.includes(a.value_name)))
        )
          return "Error: Select one public field for get.";
        if (a.item_name && !a.get_all) {
          const ids = await resolveInventoryItems(a.menu, [a.item_name], ctx);
          if (!ids)
            return "Error: Expected exactly one item for this name. Check spelling or use its stable ID.";
          a.id = ids[0]!;
        }
        if (!a.get_all && !filteredGet)
          return readValue(a, available, ctx, a.value_name && column(a.value_name));
      }
      if (
        !a.ids_only &&
        !get &&
        !a.fields &&
        !a.count_only &&
        !a.order_by &&
        !a.filters &&
        !a.config &&
        !a.print_mode &&
        !fileOptions &&
        !a.entry_type &&
        !a.chain &&
        !from &&
        !Object.hasOwn(inventoryFields, a.menu)
      )
        return `Error: Select fields for print, ids_only for find or id with value_name for get. Public fields: ${available.join(", ")}.`;
      if (a.values && ((!a.ids_only && !get) || !valueSourceMenus.has(a.menu)))
        return "Error: Use values only with get or find on a supported menu.";
      if (a.ids_only && (a.fields || a.order_by || a.count_only))
        return "Error: Omit fields, order_by and count_only when using ids_only.";
      const oid = a.print_mode === "oid";
      if (oid && a.order_by && a.order_scope !== "table")
        return "Error: Sort by ordinary table fields before paging OIDs with order_scope=table.";
      const summary = a.print_mode ? printSummaries[a.menu]?.[a.print_mode] : undefined;
      const nativeSummary = legacyVpn
        ? "disabled,import.router-id,name,vrf"
        : nativeContainer && (a.menu === "/container" ? "name,status,interface,arch" : "name");
      const selected = a.get_all
        ? available
        : [
            ...new Set(
              a.fields ??
                (nativeSummary ?? legacyColumns ?? summary ?? tableSummaryFields[a.menu])
                  .split(",")
                  .filter(supported),
            ),
          ];
      const order = tableOrder(a.order_by, a.order_scope === "table" ? available : selected);
      if (
        (!oid && selected.some((k) => !available.includes(k))) ||
        a.filters?.some(
          ({ field, value }) =>
            !available.includes(field) || (typeof value === "boolean" && !/^[a-zA-Z]/.test(field)),
        ) ||
        !order
      )
        return "Error: Select public fields of this menu. Sort by up to three fields, selected on the page or public for table sorting.";
      const base = await inventoryPath(a.menu, ctx);
      // An unknown hardware property can match every row with !field or field!=yes.
      if (route || a.menu === "/interface/ethernet") {
        const keys = new Set(
          [
            ...(a.filters ?? []).map((f) => f.field),
            ...order.map((o) => o.field),
            a.group_by,
            ...(version?.major === 6 && !a.get_all ? selected : []),
          ].filter((field): field is string =>
            route
              ? field === "suppress-hw-offload"
              : !!field && (field.startsWith("poe-") || field.startsWith("power-cycle-")),
          ),
        );
        if (keys.size) {
          if (version?.major === 6) {
            // v6 has no console completion. Probe only the allowlisted Ethernet columns.
            const checks = [...keys].map((field) => {
              const get = new Cmd("/interface ethernet get")
                .raw("number=[:pick [/interface ethernet find] 0]")
                .set("value-name", field);
              return `:local value [${get.build()}]`;
            });
            const probe = `:do { ${checks.join("; ")}; :put 1 } on-error={ :put 0 }`;
            if ((await executeMikrotikCommand(probe, ctx).catch(() => "")).trim() !== "1")
              return "Error: Cannot verify the requested Ethernet power fields on this device.";
          } else {
            const names = await inspectFieldNames(`${base} get value-name=`, ctx, keys).catch(
              () => undefined,
            );
            for (const key of keys)
              if (!names?.has(key))
                return `Error: Cannot verify ${key} on this device. Check hardware support before filtering, grouping or sorting.`;
          }
        }
      }
      const columns = [...new Set(selected.map(column))];
      // A peer keeps the RouterOS dictionary nonempty when every requested attribute is absent.
      if (advertisements && !columns.includes("peer")) columns.push("peer");
      const fields = columns.join(",");
      const session = a.menu === "/user-manager/session";
      if (
        session &&
        a.filters?.some(
          ({ field, value }) =>
            field === "status" &&
            typeof value === "string" &&
            !accountingStatus.safeParse(value).success,
        )
      )
        return "Error: Select one User Manager accounting status per filter.";
      // CHR returns ESP=true in as-value rows but matches none with "where ESP".
      const protocolChecks: string[] = [];
      const matchAny = a.filter_logic === "or";
      const dhcpLists = ["gateway", "dns-server", "wins-server", "ntp-server", "caps-manager"];
      const filters: z.infer<typeof tableFilter>[] = [];
      for (const filter of a.filters ?? []) {
        if (!supportsTableFilter(a.menu, filter, matchAny)) {
          if (filter.field === "code" && dhcpCodeFields[a.menu])
            return `Error: ${dhcpCodeFields[a.menu].code.description}`;
          if (filter.field === "matching-type" && a.menu === "/ip/dhcp-server/matcher")
            return "Error: Use exact or substring.";
          return ["iaid", "custom-iana-id", "custom-iapd-id"].includes(filter.field)
            ? "Error: Use a 32-bit DHCPv6 identifier for comparisons."
            : "Error: Use simple flag values for boolean fields and AND for AH or ESP.";
        }
        const { field, value } = filter;
        if (
          field === "code" &&
          typeof value === "string" &&
          dhcpCodeFields[a.menu] &&
          !["~", "in", "contains"].includes(filter.operator ?? "=")
        ) {
          filters.push({ ...filter, value: String(dhcpCodeNumber(value)) });
          continue;
        }
        if (a.menu === "/ip/dhcp-server/network" && typeof value === "string") {
          if (field === "address" && ["=", "!="].includes(filter.operator ?? "=")) {
            const prefix = dhcpNetworkPrefix(value);
            if (!prefix) return "Error: Use an aligned IPv4 network prefix.";
            filters.push({ ...filter, value: prefix });
            continue;
          }
          if (
            dhcpLists.includes(field) &&
            (filter.operator === "contains"
              ? !z.ipv4().safeParse(value).success
              : ["=", "!="].includes(filter.operator ?? "=") &&
                !dhcpAddressList.safeParse(value).success)
          )
            return "Error: Compare an IPv4 address list or use contains with one IPv4 address.";
        }
        // Older RouterOS ignores quoted hexadecimal IAIDs in binding comparisons.
        if (field === "iaid" && typeof value === "string" && filter.operator !== "~") {
          filters.push({ ...filter, value: String(Number(value)) });
          continue;
        }
        // The route manual uses ip4 in examples and ip in the current enum.
        if (
          a.menu === "/routing/route" &&
          field === "afi" &&
          (filter.operator === undefined || filter.operator === "=" || filter.operator === "!=")
        ) {
          if (isRouterOS7172(version) && (value === "ip" || value === "ipv6")) {
            filters.push({ ...filter, value: value === "ip" ? "ip4" : "ip6" });
            continue;
          }
          if (version?.major === 7 && version.minor >= 25 && (value === "ip4" || value === "ip6")) {
            filters.push({ ...filter, value: value === "ip4" ? "ip" : "ipv6" });
            continue;
          }
        }
        if (
          advertisements &&
          field === "dst" &&
          typeof value === "string" &&
          /^\d+:\d+$/.test(value) &&
          (!filter.operator || filter.operator === "=" || filter.operator === "!=")
        )
          return `Error: ${destinationWarning}`;
        if (
          a.menu === "/routing/rip/instance" &&
          field === "afi" &&
          value === "ip" &&
          filter.operator !== "~"
        ) {
          filters.push({ ...filter, value: await ripAfi(ctx, value) });
          continue;
        }
        if (
          a.menu === "/user-manager/limitation" &&
          field === "reset-counters-interval" &&
          !["~", "in", "contains"].includes(filter.operator ?? "=") &&
          typeof value === "string"
        ) {
          if (!counterInterval.safeParse(value).success)
            return `Error: ${counterInterval.description}`;
          if (routerOSDurationNanos(value) === 0n) {
            filters.push({ ...filter, value: "disabled" });
            continue;
          }
        }
        // 7.17.2 accepts scaled writes but misses the same value in a where comparison.
        if (
          a.menu === "/user-manager/limitation" &&
          isManagerQuantity(field) &&
          typeof value === "string" &&
          !["~", "in", "contains"].includes(filter.operator ?? "=")
        ) {
          const units = managerQuantity(value);
          if (units === undefined) return "Error: Supply whole units for a rate or quota filter.";
          filters.push({ ...filter, value: units.toString() });
          continue;
        }
        if (
          a.menu === "/user-manager/profile" &&
          field === "price" &&
          !profilePrice.safeParse(value).success
        )
          return `Error: ${profilePrice.description}`;
        if (field === "status" && filter.operator !== "~" && !validDhcpStatus(a.menu, value))
          return "Error: Invalid DHCP status for this menu.";
        if (
          field === "status" &&
          typeof value === "string" &&
          filter.operator !== "~" &&
          (a.menu === "/ip/dhcp-client" || a.menu === "/ipv6/dhcp-client")
        ) {
          filters.push({ ...filter, value: dhcpClientWireStatus(value) });
          continue;
        }
        if (filePrefix && field === "name" && typeof value === "string") {
          if (filter.operator && filter.operator !== "=")
            return "Error: Use exact names for relative package metadata.";
          filters.push({ field, value: filePrefix + value });
          continue;
        }
        if (field === "DHCP" || field === "HTTPS") {
          if (!["true", "yes", "false", "no"].includes(String(value)))
            return `Error: Use a boolean for ${field}.`;
          filters.push({ field, value: value === true || value === "true" || value === "yes" });
          continue;
        }
        if (field === "file" && typeof value !== "string")
          return "Error: Supply an exact file path.";
        if (field.includes(" ") && typeof value !== "boolean")
          return "Error: Use a boolean filter for this status flag.";
        // by-romon holds a MAC address. Equality to "no" misses direct sessions.
        if (
          a.menu === "/user/active" &&
          field === "by-romon" &&
          typeof value === "string" &&
          ["yes", "no", "true", "false"].includes(value)
        ) {
          filters.push({ field, value: value === "yes" || value === "true" });
          continue;
        }
        if (a.menu !== "/ip/ipsec/installed-sa" || (field !== "AH" && field !== "ESP")) {
          filters.push(filter);
          continue;
        }
        if (!["true", "yes", "false", "no"].includes(String(value)))
          return "Error: Use a boolean for AH or ESP.";
        protocolChecks.push(
          `(($item->"${field}")${value === true || value === "true" || value === "yes" ? "=" : "!="}true)`,
        );
      }
      const conditions = filters.map(({ field, value, operator = "=" }) => {
        const key = column(field);
        if (typeof value === "string") {
          const assignment = dhcpAssignmentCondition(a.menu, field, value, operator);
          if (assignment) return assignment;
        }
        // Older builds compare IP lists inconsistently. Delimit members to avoid partial matches.
        if (
          a.menu === "/ip/dhcp-server/network" &&
          typeof value === "string" &&
          dhcpLists.includes(field)
        ) {
          const list = `[:tostr [:toarray $"${field}"]]`;
          if (operator === "contains")
            return `([:typeof [:find (";" . ${list} . ";") ${quoted(`;${value};`)}]]="num")`;
          if (operator === "=" || operator === "!=")
            return `(${list}${operator}${quoted(value.replaceAll(",", ";"))})`;
        }
        // 7.17.2 misses numeric AS pairs in find. Compare the same text as the projected page.
        if (
          typeof value === "string" &&
          displayedTextField(a.menu, key) &&
          ((a.menu === "/routing/ospf/instance" && version?.major !== 6) ||
            (a.menu === "/routing/route" && (operator === "~" || /^\d+:\d+$/.test(value))) ||
            ((a.menu === "/routing/bgp/vpls" || a.menu === "/interface/vpls") &&
              (key === "current-peers" ||
                isRouterOS7172(version) ||
                operator === "contains" ||
                operator === "~")))
        ) {
          const get = new Cmd(`${base} get`)
            .raw('number=$".id"')
            .set("value-name", key)
            .raw("as-string")
            .build();
          if (key === "dst-address" && (operator === "=" || operator === "!=" || operator === "~"))
            return `(([:typeof $"dst-address"]="time" && [${get}]${operator}${quoted(value)}) || ([:typeof $"dst-address"]!="time" && ${key}${operator}${quoted(value)}))`;
          if (operator === "contains" && key.endsWith("route-targets"))
            return `([:typeof [:find ("," . [${get}] . ",") ${quoted(`,${value},`)}]]="num")`;
          if (operator === "=" || operator === "!=" || operator === "~")
            return `([${get}]${operator}${quoted(value)})`;
        }
        if (typeof value === "string" && !["~", "in", "contains"].includes(operator)) {
          const time = timeCondition(a.menu, key, operator, value);
          if (time) return time;
        }
        if ((operator === "=" || operator === "!=") && typeof value === "string") {
          if (a.menu === "/interface/list" && (field === "include" || field === "exclude"))
            return listCondition(field, value, operator);
          if (a.menu === "/interface/list/member" && (field === "list" || field === "interface"))
            return namedReferenceCondition(
              field === "list" ? "/interface list" : "/interface",
              field,
              value,
              isRouterOS6Or7172(version),
              operator,
            );
          // Quoted yes/no can miss on older CHR. Keep explicit no distinct from !flag.
          if (
            // Neighbor discovery reports a list of running services.
            (a.menu === "/interface/list" && key === "builtin") ||
            ((a.menu === "/interface/bridge" ||
              a.menu === "/interface/bridge/port" ||
              a.menu === "/interface/vxlan" ||
              a.menu === "/interface/bonding") &&
              resetFields[a.menu]?.switches?.split(" ").includes(key)) ||
            (commonFlags.has(key) && !(key === "running" && a.menu === "/ip/neighbor")) ||
            ((route || a.menu === "/routing/route") && routeFlags.has(key)) ||
            ((a.menu === "/interface/ethernet" || a.menu === "/interface/ethernet/poe") &&
              key === "power-cycle-ping-enabled")
          ) {
            if (value === "yes" || value === "true") return `${key}${operator}yes`;
            if (value === "no" || value === "false") return `${key}${operator}no`;
          }
          if (
            field === "interfaces" &&
            (a.menu === "/routing/ospf/interface-template" ||
              a.menu === "/routing/rip/interface-template" ||
              a.menu === "/routing/isis/interface-template")
          )
            return listCondition(field, value, operator);
          if (
            ((link === "/interface/vlan" ||
              link === "/interface/macvlan" ||
              link === "/interface/vrrp") &&
              key === "interface") ||
            (link === "/interface/vrrp" && (key === "group-master" || key === "group-authority"))
          )
            return namedReferenceCondition(
              "/interface",
              key,
              key !== "interface" && value === "none" ? "" : value,
              true,
              operator,
            );
          if (
            link === "/interface/bridge/mdb" &&
            (key === "ports" ||
              key === "on-ports" ||
              key === "interface" ||
              key === "on-interface") &&
            !validId("/interface", value)
          )
            return listCondition(key, value, operator);
          if (
            link === "/interface/bridge/vlan" &&
            (field === "vlan-ids" ||
              field === "tagged" ||
              field === "untagged" ||
              field === "mvrp-forbidden" ||
              field === "current-tagged" ||
              field === "current-untagged") &&
            !validId("/interface", value)
          )
            return listCondition(field, value, operator);
        }
        if (
          (operator === "=" || operator === "!=") &&
          typeof value === "string" &&
          (((a.menu === "/user" || a.menu === "/user-manager/user") && field === "group") ||
            (a.menu === "/user/active" && (field === "group" || field === "via")) ||
            (a.menu === "/ip/proxy/connections" && field === "state") ||
            (a.menu === "/ip/socks/connections" && field === "type") ||
            (a.menu.startsWith("/routing/rip/") &&
              (field === "instance" ||
                field === "interface" ||
                field === "mode" ||
                field === "key-chain")) ||
            (a.menu.startsWith("/routing/ospf/") &&
              (field === "instance" ||
                field === "area" ||
                field === "vlink-transit-area" ||
                field === "interface" ||
                field === "type" ||
                field === "state")) ||
            (a.menu.startsWith("/routing/isis/") &&
              (field === "instance" ||
                field === "interface" ||
                field === "level" ||
                field === "level-type" ||
                field === "state")) ||
            (a.menu === "/user-manager/user-profile" &&
              (field === "user" || field === "profile")) ||
            (a.menu === "/user-manager/profile-limitation" &&
              (field === "profile" || field === "limitation")))
        )
          return referenceCondition(key === "network-type" ? key : field, value, operator);
        if (legacyRoute && field === "routing-table") {
          if (a.menu === "/ipv6/route") return String((value === "main") === (operator === "="));
          if (value === "main") return operator === "=" ? "!routing-mark" : "routing-mark";
          return `([:tostr $"routing-mark"]${operator}${quoted(String(value))})`;
        }
        if (typeof value === "boolean") return new Cmd("").switch(key, value).build().trim();
        if (
          field === "routing-table" &&
          (operator === "=" || operator === "!=") &&
          (a.menu === "/ip/route" || a.menu === "/ipv6/route" || a.menu === "/routing/route")
        )
          return referenceCondition(field, value, operator);
        if (
          (operator === "=" || operator === "!=") &&
          value &&
          ((a.menu === "/ip/pool" && field === "next-pool") ||
            ((a.menu === "/ip/pool/used" || a.menu === "/ipv6/pool/used") && field === "pool"))
        )
          return namedReferenceCondition(
            a.menu === "/ipv6/pool/used" ? "/ipv6 pool" : "/ip pool",
            field,
            value,
            isRouterOS6Or7172(version),
            operator,
          );
        if (
          a.menu === "/system/script/job" &&
          field === "script" &&
          (operator === "=" || operator === "!=") &&
          value &&
          !validId("/system/script", value)
        )
          return jobScriptCondition(value, operator);
        if (
          (operator === "=" || operator === "!=") &&
          value &&
          !validId("/interface", value) &&
          ((a.menu.startsWith("/interface/bridge/") &&
            (field === "bridge" || field === "interface" || field === "on-interface")) ||
            (field === "interface" &&
              (a.menu === "/ipv6/nd" ||
                a.menu === "/ipv6/nd/proxy" ||
                a.menu === "/ipv6/nd/prefix" ||
                a.menu === "/ip/dhcp-server/alert" ||
                dhcpService)) ||
            (a.menu === "/ipv6/nd/prefix" && field === "6to4-interface") ||
            (a.menu === "/ipv6/neighbor" && (field === "interface" || field === "vrf")) ||
            ((a.menu === "/ip/address" || a.menu === "/ipv6/address") &&
              (field === "interface" || field === "actual-interface" || field === "vrf")))
        )
          return referenceCondition(field, value, operator);
        if (
          a.menu === "/ip/dhcp-server/matcher" &&
          (operator === "=" || operator === "!=") &&
          (field === "server" || field === "option-set" || field === "address-pool")
        ) {
          return matcherCondition(field, value, operator);
        }
        if (
          a.menu === "/ip/dhcp-server/lease" &&
          field === "address" &&
          typeof value === "string" &&
          (operator === "=" || operator === "!=")
        )
          return leaseAddressCondition(value, operator);
        if (a.menu === "/ip/dhcp-server/lease" && field === "server" && value === "all") {
          if (operator === "=") return sharedLeaseCondition;
          if (operator === "!=") return `!${sharedLeaseCondition}`;
        }
        if (a.menu === "/ipv6/pool" && (operator === "=" || operator === "!=")) {
          if (field === "prefix" && !isRouterOS6Or7172(version))
            return poolPrefixCondition(value, operator);
          if (field === "address-lists") return listCondition(field, value, operator);
        }
        const literal =
          (operator === "=" || operator === "!=") &&
          ((a.menu === "/ipv6/address" && field === "address") ||
            ((route || a.menu === "/routing/route") && field === "dst-address") ||
            ((a.menu === "/ipv6/pool" ||
              a.menu === "/ipv6/pool/used" ||
              a.menu === "/ipv6/nd/prefix") &&
              (field === "prefix" || field === "actual-prefix")))
            ? addressLiteral(value, legacyRoute)
            : quoted(value);
        if ((session && field === "status") || operator === "contains")
          return `(${literal} in ${key})`;
        if (operator === "in") return `(${key} in ${literal})`;
        const expression = `${key}${operator}${literal}`;
        // A bare file= or interval= can change the print operation itself.
        return ["file", "interval", "append", "timestamp"].includes(field)
          ? `(${expression})`
          : expression;
      });
      // Keep id, from and menu selectors outside the alternatives.
      if (expression?.render)
        conditions.splice(0, conditions.length, `(${expression.render(conditions)})`);
      else if (matchAny && conditions.length > 1)
        conditions.splice(0, conditions.length, `(${conditions.join(" or ")})`);
      const nativeOrder = a.order_scope === "table";
      const protocolIds = (read: string) =>
        `:local saIds [:toarray ""]; :foreach item in=[${read}] do={ :if (${protocolChecks.join(" && ")}) do={ :set ($saIds->[:len $saIds]) ($item->".id") } }; `;
      let prelude = "";
      if (protocolChecks.length) {
        if (await isRouterOS6(ctx)) return "Error: IPsec protocol filters require RouterOS 7.";
        if (!nativeOrder) {
          prelude = protocolIds("/ip ipsec installed-sa print as-value proplist=AH,ESP");
          conditions.push(".id in $saIds");
        }
      }
      // Resolve the scope before paging so counts, IDs, sorting and rows agree.
      if (a.entry_type === "dynamic" || a.entry_type === "static")
        conditions.push(a.entry_type === "dynamic" ? "dynamic=yes" : "dynamic=no");
      if (a.chain) conditions.push(`chain=${quoted(a.chain)}`);
      if (a.id) conditions.push(`.id=${a.id}`);
      if (a.get_all && a.item_name) conditions.push(`name=${quoted(a.item_name)}`);
      const resolved = from ? await resolveInventoryItems(a.menu, from, ctx) : undefined;
      if (from && !resolved)
        return "Error: Each name must resolve to one distinct row. Check spelling or use stable IDs.";
      const requested = resolved ? `{${resolved.map((id) => quoted(id)).join(";")}}` : undefined;
      if (requested && resolved) {
        // CHR 6.49.18 and 7.17.2 silently miss IDs in a string array.
        conditions.push(
          isRouterOS6Or7172(version)
            ? `(${resolved.map((id) => `.id=${quoted(id)}`).join(" or ")})`
            : `.id in ${requested}`,
        );
      }
      const where = conditions.length ? ` where ${conditions.join(" and ")}` : "";
      // IP CALEA rejects print flags including as-value and count-only even on 7.26rc4.
      const ipCalea = a.menu === "/ip/firewall/calea";
      if (ipCalea && (a.group_by || nativeOrder))
        return "Error: IP CALEA supports page sorting only. Omit group_by and table ordering.";
      // Bridge roles, forwarding state and counters disappear from ordinary print as-value.
      const needsStats =
        (a.menu === "/interface/bridge/port" && !a.count_only && !a.group_by) ||
        (a.menu === "/ip/ipsec/active-peers" &&
          [...columns, ...order.map((o) => o.field)].some((k) =>
            /^(tx|rx)-(bytes|packets)$/.test(k),
          ));
      const certScope = a.menu === "/certificate" ? a.entry_type : undefined;
      const scope = fileOptions || certScope;
      const view = scope
        ? ` ${scope}`
        : a.config
          ? " config"
          : a.print_mode
            ? ` ${a.print_mode}`
            : needsStats
              ? " stats"
              : "";
      if (a.group_by)
        return groupedPage(a, base, where, ctx, column(a.group_by), prelude, view, filePrefix);
      if (a.count_only) {
        const count = await executeMikrotikCommand(
          new Cmd(
            ipCalea
              ? `:put [:len [${base} find${where}]]`
              : `${prelude}${base} print count-only${view}${where}`,
          ).build(),
          ctx,
          { maxMs: 10000 },
        );
        if (!/^\d+$/.test(count.trim()))
          return "Error: Count unavailable. Check menu support and permissions.";
        return count.trim();
      }
      // CHR 7.17.2 interrupts find on the empty IGMP template menu. Verify zero independently.
      if (igmpTemplates && isRouterOS7172(version) && !get && !where && !a.order_by && !a.fields) {
        const count = await executeMikrotikCommand(
          new Cmd(`${base} print count-only`).build(),
          ctx,
        );
        if (count.trim() === "0")
          return JSON.stringify({
            menu: a.menu,
            total: 0,
            offset: a.offset,
            next: null,
            ...(a.ids_only ? { ids: [] } : { fields: [".id", "instance"], rows: [] }),
          });
      }
      const end = filteredGet ? 1 : a.offset + a.limit;
      const find = new Cmd(`${base} find`)
        .opt("values", a.config ? "config" : get ? undefined : a.values)
        .raw(where.trim())
        .build();
      // find ignores file print options and includes unsigned certificate templates.
      if (scope && !nativeOrder)
        prelude = `:local scopedIds [:toarray ""]; :foreach item in=[${base} print as-value${view} proplist=name${where}] do={ :set ($scopedIds->[:len $scopedIds]) ($item->".id") }; `;
      const refs = scope ? "$scopedIds" : `[${find}]`;
      if (a.ids_only || (filteredGet && !a.get_all)) {
        const query = new Cmd(
          `${prelude}:local ids ${refs}; :put [:len $ids]; :foreach entry in=[:pick $ids ${a.offset} ${end}] do={:put $entry}`,
        );
        const raw = await executeMikrotikCommand(query.build(), ctx, { maxMs: 10000 }).catch(
          () => "",
        );
        const [count, ...ids] = raw.trim().split(/\r?\n/);
        const total = Number(count);
        if (
          !count ||
          !/^\d+$/.test(count) ||
          !Number.isSafeInteger(total) ||
          ids.length !== Math.max(0, Math.min(end, total) - a.offset) ||
          ids.some((id) => !validId(a.menu, id))
        )
          return "Error: Incomplete or invalid find result. Refresh the table.";
        if (a.value_name) {
          if (total !== 1) return "Error: Expected exactly one matching row for get.";
          return readValue({ ...a, id: ids[0]! }, available, ctx, column(a.value_name));
        }
        return JSON.stringify({
          menu: a.menu,
          total,
          offset: a.offset,
          next: end < total ? end : null,
          ids,
        });
      }
      // find returns table order. Rebuild the requested order using only matching IDs.
      const resolve = requested
        ? `:local matched [:toarray ""]; :foreach item in=${refs} do={ :set ($matched->[:tostr $item]) $item }; :local ids [:toarray ""]; :foreach ref in=${requested} do={ :if ([:tostr ($matched->$ref)]=$ref) do={ :set ($ids->[:len $ids]) ($matched->$ref) } }`
        : `:local ids ${refs}`;
      // Only sort keys and IDs need global ordering. Fetch the full columns for one page.
      const sortColumns = order.map(({ field }) => column(field));
      const sortFields = protocolChecks.length
        ? [...new Set([...sortColumns, "AH", "ESP"])]
        : sortColumns;
      // Each print of /system/script/job can itself create a new transient job ID.
      // CHR 7.17.2 loses memory rows with ".id in $page" and individual gets can time out.
      // BGP advertisement prints omit .id and reject from= even for IDs returned by find.
      const snapshotRows =
        advertisements ||
        (nativeOrder && a.menu === "/system/script/job") ||
        (a.menu === "/routing/stats/memory" && isRouterOS7172(version) && !a.get_all && !oid);
      const ordering =
        nativeOrder || snapshotRows
          ? new Cmd(`${base} print as-value${oid ? "" : view}`)
              .set("proplist", snapshotRows ? fields : sortFields.join(","))
              .opt(
                "order-by",
                nativeOrder
                  ? order
                      .map(({ descending }, i) => (descending ? "-" : "") + sortColumns[i])
                      .join(",")
                  : undefined,
              )
              .raw(where.trim())
              .build()
          : undefined;
      // order-by ignores local arrays in where clauses. Filter the sorted rows before slicing.
      // Resolve and read a unique get target in the same device command, before any paging.
      const pageSelection = a.get_all
        ? `${resolve}; :local page [:toarray ""]; :if ([:len $ids]=1) do={ :set page $ids }`
        : ordering && protocolChecks.length
          ? `${protocolIds(ordering)}:local ids $saIds; :local page [:pick $ids ${a.offset} ${end}]`
          : snapshotRows
            ? `:local ids [${ordering}]; :local page [:pick $ids ${a.offset} ${end}]`
            : ordering
              ? `:local ids [${ordering}]; :local page [:toarray ""]; :foreach item in=[:pick $ids ${a.offset} ${end}] do={ :local ref ($item->".id"); :if ([:len [:tostr $ref]]=0) do={ :error "Missing row ID" }; :set ($page->[:len $page]) $ref }`
              : `${resolve}; :local page [:pick $ids ${a.offset} ${end}]`;
      if (oid) return oidPage(a, base, pageSelection, ctx);
      // Limit rows on the router. An empty "from" needs a guard because it can select all records.
      // /file from= ignores both path and relative, even for IDs outside the selected directory.
      const byId = !!fileOptions || filterById.has(a.menu);
      const read = (columns: string) =>
        new Cmd(`${base} print as-value${view}`)
          // CHR emits .id implicitly for as-value. Listing it as a CLI value-name rejects nonempty pages.
          .set("proplist", columns)
          .raw(byId ? "where .id in $page" : "from=$page")
          .build();
      // Optional hardware columns can break the entire print on CHR. Retry only defaults.
      const hardwareField =
        a.menu === "/system/resource/hardware"
          ? "overcurrent"
          : a.menu === "/interface/ethernet"
            ? "switch"
            : undefined;
      const fallback =
        !a.get_all &&
        hardwareField &&
        !a.fields &&
        !sortColumns.includes(hardwareField) &&
        !a.filters?.some((f) => f.field === hardwareField) &&
        selected.includes(hardwareField);
      // CHR can ignore from= or return no rows when order-by is repeated.
      // For ID filters, restore the requested order on just the selected page.
      const reorder =
        (nativeOrder || requested) && byId
          ? '; :local indexed [:toarray ""]; :foreach item in=$rows do={ :set ($indexed->[:tostr ($item->".id")]) $item }; :foreach i,ref in=$page do={ :set ($rows->$i) ($indexed->[:tostr $ref]) }'
          : "";
      // On v6 an LSA get returns only .id, and print rejects proplist.
      const rowGet = legacyLsa
        ? `[:pick [${base} print as-value detail where .id=$ref] 0]`
        : a.get_all && (await usePrintedRow(a, ctx))
          ? `[:pick [${new Cmd(`${base} print as-value`).set("proplist", fields).raw("where .id=$ref").build()}] 0]`
          : `[${new Cmd(`${base} get`).raw("number=$ref").opt("values", a.values).build()}]`;
      const loadRow = `:local row ${rowGet}; :if ([:tostr ($row->".id")]!=[:tostr $ref]) do={ :error "Row ID changed" }`;
      // CHR 7.17.2 can find IDs but return no rows for .id in $page.
      const retryById =
        a.menu === "/routing/route" || (a.menu === "/ipv6/pool/used" && isRouterOS7172(version))
          ? `; :if ([:len $rows]=0) do={ :foreach i,ref in=$page do={ ${loadRow}; :set ($rows->$i) $row } }`
          : "";
      const assign = a.get_all
        ? `:local ref [:pick $page 0]; ${loadRow}; :set ($rows->0) $row`
        : snapshotRows
          ? ":set rows $page"
          : `:set rows [${read(fields)}]${retryById}${reorder}`;
      const fetch = fallback
        ? `:do { ${assign} } on-error={ :set rows [${read(selected.filter((k) => k !== hardwareField).join(","))}]; :set reduced true }`
        : assign;
      const keys = advertisements ? columns : [".id", ...columns];
      // RouterOS can include comments even with proplist and !comments. Strip
      // unrequested keys on-device before serializing the page over SSH.
      // Re-read only projected formatted fields for the current page. Preserve absent columns and list types.
      const formattedFields = selected
        .filter((key) => displayedTextField(a.menu, key))
        .map((key) => {
          const get = new Cmd(`${base} get`)
            .raw('number=($item->".id")')
            .set("value-name", key)
            .raw("as-string")
            .build();
          const value = key.endsWith("route-targets") ? `[:toarray [${get}]]` : `[${get}]`;
          const cell = `($selected->${quoted(key)})`;
          // print omits current-peers. Only time-coerced routes need an extra lookup.
          if (key === "current-peers") return `:set ${cell} ${value}; `;
          if (key === "dst-address")
            return `:if ([:typeof ${cell}]="time") do={ :set ${cell} ${value} }; `;
          return `:if ([:typeof ${cell}]!="nil" && [:typeof ${cell}]!="nothing") do={ :set ${cell} ${value} }; `;
        })
        .join("");
      const health =
        a.menu === "/container" && columns.includes("healthcheck-status")
          ? `${healthSummary('($item->"healthcheck-status")')}; :set ($selected->"healthcheck-status") $brief; `
          : "";
      const project = `:foreach idx,item in=$rows do={ ${projectFields(a.menu, keys, "item")}; ${formattedFields}${health}:set ($rows->$idx) $selected }`;
      const command = new Cmd(
        `:do { ${prelude}${pageSelection}; :local rows [:toarray ""]; ${fallback ? ":local reduced false; " : ""}:if ([:len $page]>0) do={ ${fetch}; ${project} }; :put [:serialize to=json options=json.no-string-conversion value={"rows"=$rows;"total"=[:len $ids]${fallback ? ';"reduced"=$reduced' : ""}}] }`,
      ).build();
      const legacy = await isRouterOS6(ctx);
      // v6 print as-value omits access conditions, flags, OSPF references and session details.
      const readById =
        a.get_all ||
        bgpInstance ||
        !!link ||
        isTeMenu(a.menu) ||
        a.menu === "/mpls/interface" ||
        a.menu === "/mpls/ldp/interface" ||
        !!mappingDirection(a.menu) ||
        a.menu === "/mpls/ldp/accept-filter" ||
        a.menu === "/mpls/ldp/advertise-filter" ||
        a.menu === "/interface/mesh" ||
        (a.menu === "/interface/mesh/port" && !a.print_mode) ||
        (a.menu === "/interface/ethernet" && !a.print_mode) ||
        dhcpService ||
        ((dhcpTable || a.menu === "/ipv6/dhcp-server/binding") && !a.print_mode) ||
        route ||
        legacyNetwatch ||
        a.menu === "/ipv6/pool/used" ||
        a.menu === "/caps-man/access-list" ||
        a.menu === "/interface/wireless/access-list" ||
        a.menu === "/user/active" ||
        a.menu === "/ip/proxy/connections" ||
        legacyLsa ||
        a.menu === "/routing/rule" ||
        a.menu === "/routing/ospf/area" ||
        a.menu === "/routing/ospf/interface" ||
        a.menu === "/routing/ospf/neighbor" ||
        a.menu === "/routing/ospf/area/range" ||
        a.menu === "/ip/socks/connections";
      const request =
        (ipCalea && !a.get_all) || (legacy && readById)
          ? new Cmd(
              `${prelude}${pageSelection}; :put [:len $ids]; :foreach ref in=$page do={ ${readById ? loadRow : `:local row [${base} get $ref]`}; ${legacyProjection(keys)} }`,
            ).build()
          : legacy
            ? new Cmd(
                `${pageSelection}; :put [:len $ids]; :if ([:len $page]>0) do={ :foreach row in=[${base} print as-value${view} ${byId ? "where .id in $page" : "from=$page"}] do={ ${legacyProjection(keys)} } }`,
              ).build()
            : command;
      // SSH can report the same parser rejection as output or as a nonzero exit.
      // Some builds call the rejected proplist entry "value-name" even on print.
      const usesList = !a.get_all && !legacy && !ipCalea;
      const rejectedList = /input does not match any value of (?:proplist|value-name)\b/i;
      let raw: string;
      try {
        raw = await executeMikrotikCommand(request, ctx, { maxMs: 15000 });
      } catch (error) {
        if (!usesList || !(error instanceof Error) || !rejectedList.test(error.message))
          throw error;
        raw = error.message;
      }
      // A valid JSON row can itself contain a RouterOS error message.
      if ((legacy || ipCalea || !raw.trimStart().startsWith("{")) && looksLikeError(raw)) {
        if (!usesList || !rejectedList.test(raw))
          return "Error: Inventory unavailable. Verify RouterOS version, package and access.";
        const names = await inspectFieldNames(
          `${base} print proplist=`,
          ctx,
          new Set(available.map(column)),
        ).catch(() => undefined);
        const missing = columns.filter((k) => names?.size && !names.has(k));
        // A single retry with explicit fields keeps selectors and prevents another reduction.
        if (!a.fields && missing.length && !a.order_by && !a.print_mode) {
          const fields = selected.filter((key) => names?.has(column(key)));
          if (fields.length && fields.length <= maxFields)
            return readTable({ ...input, fields }, ctx);
        }
        return missing.length
          ? `Error: RouterOS rejected the field list. Columns absent from ${a.menu} print completion: ${missing.join(", ")}.`
          : "Error: RouterOS rejected the field list. Check the selected columns and print mode.";
      }
      if (raw.trim() === "interrupted")
        return a.menu === "/system/backup/cloud"
          ? "Error: RouterOS interrupted the cloud backup listing. Check cloud service availability and the router license."
          : "Error: RouterOS interrupted this inventory read. Check menu support and router logs.";
      try {
        const result = z
          .object({
            reduced: z.boolean().optional(),
            total: z.coerce.number().int().nonnegative(),
            rows: z.array(z.record(z.string(), z.unknown())).max(a.limit),
          })
          .parse(
            legacy || (ipCalea && !a.get_all)
              ? {
                  total: raw.split(/\r?\n/, 1)[0],
                  rows: legacyRows(raw.replace(/^\d+(?:\r?\n|$)/, ""), keys),
                }
              : parseRouterOSJson(raw),
          );
        const allowed = new Set(advertisements ? selected : [".id", ...selected]);
        if (fallback && result.reduced) allowed.delete(hardwareField);
        const projection = [...allowed].map((key) => [key, column(key)] as const);
        let warning: string | undefined;
        const rows = result.rows.map((row) => {
          const item: Record<string, unknown> = {};
          for (const [key, source] of projection)
            if (Object.hasOwn(row, source))
              item[key] =
                health && key === "healthcheck-status" ? healthState(row[source]) : row[source];
          // Advertisements have no ID for get. A normalized time loses the original AS pair.
          if (
            advertisements &&
            typeof item.dst === "string" &&
            /^\d{4}-\d\d-\d\d /.test(item.dst)
          ) {
            item.dst = null;
            warning = destinationWarning;
          }
          if (legacyRoute && allowed.has("routing-table") && !item["routing-table"])
            item["routing-table"] = "main";
          if (legacy && a.menu === "/interface/mesh" && typeof item[meshDelayField] === "string")
            item[meshDelayField] = meshDelaySeconds(item[meshDelayField]);
          const distance = wifiDistanceKey(a.menu);
          if (distance && typeof item[distance] === "number") item[distance] /= 1000;
          const frequency = capsFrequencyKey(a.menu);
          if (frequency && Array.isArray(item[frequency]))
            item[frequency] = item[frequency].map((khz) =>
              typeof khz === "number" ? khz / 1000 : khz,
            );
          if (filePrefix && typeof item.name === "string")
            item.name = relativeName(item.name, filePrefix);
          if (a.menu === "/user-manager/profile" && item.price !== undefined && !legacy)
            item.price = profileAmount(item.price);
          // These sentinels are outside the valid input ranges. Keep real numbers numeric.
          if (a.menu === "/openflow" && item["passive-port"] === 0)
            item["passive-port"] = "disabled";
          if (a.menu === "/system/resource/irq" && item.cpu === 4294967295) item.cpu = "auto";
          return item;
        });
        if (a.get_all) {
          if (result.total !== 1) return "Error: Expected exactly one matching row for get.";
          const { ".id": id, ...values } = rows[0] ?? {};
          if (
            rows.length !== 1 ||
            typeof id !== "string" ||
            !validId(a.menu, id) ||
            (a.id && inventorySelectorKey(id) !== inventorySelectorKey(a.id)) ||
            (a.item_name && values.name !== a.item_name) ||
            !Object.keys(values).length
          )
            return "Error: Cannot verify a single public row. Refresh the table.";
          return JSON.stringify({ menu: a.menu, id, values });
        }
        if (
          (advertisements
            ? result.rows.some((row) => !row.peer)
            : rows.some((row) => !Object.keys(row).length)) ||
          (!rows.length && result.total > a.offset)
        )
          return "Error: Inventory fields unavailable or table changed. Refresh before continuing.";
        if (!nativeOrder && order.length) {
          const collator = new Intl.Collator("en", { numeric: true });
          const key = (v: unknown) => (typeof v === "string" ? v : (JSON.stringify(v ?? "") ?? ""));
          rows.sort((left, right) => {
            for (const { field, descending } of order) {
              const diff =
                a.menu === "/user-manager/profile" &&
                field === "price" &&
                typeof left.price === "number" &&
                typeof right.price === "number"
                  ? left.price - right.price
                  : collator.compare(key(left[field]), key(right[field]));
              if (diff) return descending ? -diff : diff;
            }
            return 0;
          });
        }
        return JSON.stringify({
          menu: a.menu,
          total: result.total,
          offset: a.offset,
          next: a.offset + rows.length < result.total ? a.offset + rows.length : null,
          fields: [...allowed],
          warning,
          rows,
        });
      } catch {
        return "Error: Unrecognized inventory reply. Check RouterOS JSON support.";
      }
    },
  }),
  defineTool({
    name: "read_routeros_settings",
    title: "Read one RouterOS settings menu",
    annotations: READ,
    description:
      "Read selected properties and status of a supported singleton. Use value_name for one public get field or get_all for a public snapshot. /dude/settings and /iot/mqtt accept only get_all and can return an empty object. Use fields for explicit print projections on menus with dedicated summaries. On x86 use /system/health for state, state-after-reboot and available sensors. Supports menus including DHCP server defaults, IPsec settings, User Manager database usage, proxy statistics, clock, Wi-Fi, EasyMesh, CMR, PoE power limits, hardware routing, fans, RouterBOARD boot settings and button status. No button event scripts. No table selector. Passwords and credentials are omitted.",
    inputSchema: settingsInput,
    async handler(input, ctx) {
      const a = z.object(settingsInput).parse(input);
      const { menu, fields: requested } = a;
      if (menu === "/system/health" && (await x86Health(ctx.device)) === false)
        return "Error: This device uses a sensor table. Use read_routeros_table with fields name, type and value.";
      const path = await inventoryPath(menu, ctx);
      if (a.get_all) {
        if (
          a.value_name ||
          requested ||
          a.print_mode ||
          a.config ||
          a.as_string ||
          a.as_string_value
        )
          return "Error: Use get_all without value_name, fields, print options or string formatting.";
        if (a.values && !valueSourceMenus.has(menu))
          return "Error: This menu does not support values.";
      }
      if (!settingsGetFields[menu]) {
        if (!a.get_all) return "Error: This menu only supports get_all without a field name.";
        // Check for a genuinely empty result without transferring unknown fields on newer releases.
        const check = new Cmd(
          `:do { :local data [${path} get]; :if ([:typeof $data]="array") do={ :put [:len $data] } }`,
        );
        const size = await executeMikrotikCommand(check.build(), ctx).catch(() => "");
        if (size.trim() === "0") return JSON.stringify({ menu, values: {} });
        return menu === "/dude/settings"
          ? "Error: Cannot confirm empty Dude settings. Check the package, service status and permissions."
          : "Error: Cannot confirm empty MQTT settings. Check the IoT package and permissions.";
      }
      if (a.print_mode === "oid") {
        if (
          !settingsOidMenus.has(menu) ||
          a.value_name ||
          a.as_string !== undefined ||
          a.as_string_value !== undefined ||
          a.values ||
          a.config
        )
          return "Error: Select a settings menu with print oid support and omit get and config inputs.";
        const lines = await oidLines(`/${menu.slice(1).replaceAll("/", " ")} print oid`, ctx);
        if (!lines) return "Error: Settings OIDs unavailable on this router.";
        const values = Object.fromEntries(
          lines.flatMap((line) => {
            const m = /^([a-zA-Z][\w./-]*):\s+(\S+)$/.exec(line.trim());
            return m && oidValue.test(m[2]!) && (!requested || requested.includes(m[1]!))
              ? [[m[1], m[2]]]
              : [];
          }),
        );
        return Object.keys(values).length
          ? JSON.stringify({ menu, values })
          : "Error: No matching settings OIDs returned.";
      }
      if (
        menu === "/iot/modbus" &&
        modbusTimingFields.some((k) => requested?.includes(k) || a.value_name === k) &&
        isRouterOS7172(await routerOSVersion(ctx.device))
      )
        return "Error: RouterOS 7.17.2 lacks rx-switch-offset and interframe-gap.";
      const publicFields =
        menu === "/container/config" && isRouterOS7172(await routerOSVersion(ctx.device))
          ? containerFields7172[menu]!
          : settingsGetFields[menu];
      const available = publicFields.split(",");
      if (!a.get_all && (a.value_name || a.as_string || a.as_string_value || a.values))
        return readValue(a, available, ctx);
      if (a.config && !valueSourceMenus.has(menu))
        return "Error: This menu does not support print config.";
      const defaults = Object.hasOwn(settingsFields, menu)
        ? settingsFields[menu as keyof typeof settingsFields]
        : undefined;
      if (!requested && !a.get_all && !a.config && !defaults)
        return `Error: Choose fields or a value_name from: ${publicFields}.`;
      const fields = a.get_all
        ? available
        : [...new Set(requested ?? defaults?.split(",") ?? available)];
      if (fields.some((k) => !available.includes(k)))
        return "Error: Select only public settings of this menu.";
      // Project on the device so unselected settings never cross the transport.
      const read = a.get_all
        ? new Cmd(`${path} get`).opt("values", a.values).build()
        : new Cmd(`${path} print as-value`).raw(a.config ? "config" : undefined).build();
      const projection = `${projectFields(menu, fields, "values")}; :put [:serialize to=json options=json.no-string-conversion value=$selected]`;
      // A filtered-out field must not turn a nonempty get into a confirmed empty result.
      const output = a.get_all
        ? `:if (([:typeof $values]="array") && ([:len $values]=0)) do={ :put "empty" } else={ ${projection} }`
        : projection;
      const command = new Cmd(`:do { :local values [${read}]; ${output} }`);
      const legacy = await isRouterOS6(ctx);
      const raw = await executeMikrotikCommand(
        legacy
          ? new Cmd(`:local row [${read}]; ${legacyProjection(fields)}`).build()
          : command.build(),
        ctx,
        { maxMs: 10000 },
      );
      if (a.get_all && !legacy && raw.trim() === "empty")
        return JSON.stringify({ menu, values: {} });
      if (raw.trim() === "interrupted")
        return "Error: RouterOS interrupted this settings read. Check hardware support and router logs.";
      if (looksLikeError(raw))
        return "Error: Settings unavailable. Check router version and privileges.";
      try {
        // RouterOS serializes an empty associative projection as [] on CHR.
        const decoded: unknown = legacy ? legacyRows(raw, fields)[0] : parseRouterOSJson(raw);
        if (Array.isArray(decoded) && decoded.length === 0) {
          if (
            !a.get_all &&
            (menu === "/interface/wifi/dashboard/settings" || menu === "/system/dashboard/settings")
          )
            return JSON.stringify({ menu, values: {} });
          return "Error: No supported settings returned. Check device hardware and installed packages.";
        }
        const result = z.record(z.string(), z.unknown()).parse(decoded);
        const values = Object.fromEntries(
          Object.entries(result).filter(([k]) => fields.includes(k)),
        );
        if (!Object.keys(values).length) return "Error: No supported settings returned.";
        return JSON.stringify({ menu, values });
      } catch {
        return "Error: Expected RouterOS JSON settings.";
      }
    },
  }),
  defineTool({
    name: "inspect_default_configuration",

    title: "Inspect default configuration script metadata",
    annotations: READ,
    description:
      "Summarize default, custom, CAPs mode or platform scripts on the router. Set value_name for get or omit it for print. Returns combined text length and indicators for a few literal menu names, never the source or any embedded secrets. Comments can match. No script is executed.",
    inputSchema: defaultConfigInput,
    async handler(a, ctx) {
      const { view, value_name, as_string, as_string_value } = z
        .object(defaultConfigInput)
        .parse(a);
      if (value_name && view !== "default" && view !== value_name)
        return "Error: Select the matching value_name for this default configuration view.";
      if (!value_name && (as_string || as_string_value))
        return "Error: Set value_name for get formatting.";
      const path =
        view === "default"
          ? "/system default-configuration"
          : `/system default-configuration ${view}`;
      const read = value_name
        ? new Cmd(`${path} get`)
            .set("value-name", value_name)
            .raw(as_string ? "as-string" : undefined)
            .raw(as_string_value ? "as-string-value" : undefined)
            .build()
        : new Cmd(`${path} print as-value`).build();
      const legacy = await isRouterOS6(ctx);
      const summary = legacy
        ? ':put ([:len $body] . "," . ($body~"/interface bridge") . "," . ($body~"/ip firewall") . "," . ($body~"/interface wifi") . "," . ($body~"/ip dhcp-server"))'
        : ':put [:serialize to=json value={"length"=[:len $body];"bridge"=($body~"/interface bridge");"firewall"=($body~"/ip firewall");"wifi"=($body~"/interface wifi");"dhcp"=($body~"/ip dhcp-server")}]';
      const collect = value_name
        ? `:local body [${read}]`
        : `:local cfg [${read}]; :local body ""; :foreach k,v in=$cfg do={ :if ([:typeof $v]="str") do={ :set body ($body . $v) } }`;
      const cmd = new Cmd(`:do { ${collect}; ${summary} }`);
      const result = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 10000 });
      if (!looksLikeError(result)) {
        try {
          const decoded: unknown = legacy
            ? Object.fromEntries(
                ["length", "bridge", "firewall", "wifi", "dhcp"].map((key, i) => [
                  key,
                  JSON.parse(result.split(",")[i]!),
                ]),
              )
            : JSON.parse(result);
          const metadata = z
            .object({
              length: z.number().int().nonnegative(),
              bridge: z.boolean(),
              firewall: z.boolean(),
              wifi: z.boolean(),
              dhcp: z.boolean(),
            })
            .parse(decoded);
          return JSON.stringify({ view, value_name, ...metadata });
        } catch {
          /* Never expose a malformed response. */
        }
      }
      return "Error: Default configuration metadata unavailable.";
    },
  }),
  defineTool({
    name: "inspect_routeros_metadata",

    title: "Inspect restricted log, key and peer metadata",
    annotations: READ,
    description:
      "Return up to 50 records from container log timestamps, SSH private key inventory (user, key type and bits only), MQTT broker timestamps or NTP peer metrics. Keys, message text, topics and payloads are omitted. MQTT samples once. For /system/ntp/monitor-peers select proplist and a duration up to 5s. Default 3s. The limit counts peers, including when a single peer is present.",
    inputSchema: metadataInput,
    async handler(input, ctx) {
      const {
        action,
        limit,
        count_only,
        proplist,
        duration,
        freeze_frame_interval,
        without_paging,
        as_value,
      } = z.object(metadataInput).parse(input);
      const peers = action === "/system/ntp/monitor-peers";
      if (
        !peers &&
        [proplist, duration, freeze_frame_interval, without_paging, as_value].some(
          (v) => v !== undefined,
        )
      )
        return "Error: Sampling options require /system/ntp/monitor-peers.";
      if (proplist && new Set(proplist).size !== proplist.length)
        return "Error: Choose distinct NTP peer metrics.";
      const [windowMs, refreshMs] = [duration, freeze_frame_interval].map((v) =>
        v === undefined ? undefined : Number(routerOSDurationNanos(v)) / 1e6,
      );
      if ([windowMs, refreshMs].some((v) => v !== undefined && !Number.isInteger(v)))
        return "Error: Use whole milliseconds for NTP sampling.";
      const fields = proplist?.join(",") ?? metadataFields[action];
      const cmd = new Cmd(`/${action.slice(1).replaceAll("/", " ")}`);
      if (count_only) {
        if (!action.endsWith("/print"))
          return { isError: true, text: "Count requires a print action." };
        const count = (
          await executeMikrotikCommand(cmd.raw("count-only").build(), ctx, { maxMs: 10000 })
        ).trim();
        return /^\d+$/.test(count) ? count : { isError: true, text: "Metadata count unavailable." };
      }
      if (action.endsWith("/print") && (await isRouterOS6(ctx))) {
        const keys = fields.split(",");
        const request = new Cmd(
          `:local rows [${cmd.build()} as-value]; :foreach row in=[:pick $rows 0 ${limit}] do={ ${legacyProjection(keys)} }`,
        );
        return JSON.stringify(
          legacyRows(await executeMikrotikCommand(request.build(), ctx, { maxMs: 10000 }), keys),
        );
      }
      cmd.raw("as-value").set("proplist", fields);
      if (action.endsWith("monitor-data")) cmd.raw("once");
      if (peers)
        cmd
          .set("duration", windowMs ? `${windowMs}ms` : "3s")
          .opt("freeze-frame-interval", refreshMs && `${refreshMs}ms`)
          .raw(without_paging ? "without-paging" : undefined);
      // CHR returns a single NTP peer as an associative array. Picking it
      // directly would limit properties (sometimes just .id), not peers.
      const normalizePeer = peers
        ? ':if ([:typeof ($rows->0)]!="array") do={ :set rows {$rows} }; '
        : "";
      // :pick on an empty RouterOS array serializes as null, not [].
      const sample = new Cmd(
        `:local rows [${cmd.build()}]; :if ([:len $rows]=0) do={ :put "[]" } else={ ${normalizePeer}:set rows [:pick $rows 0 ${limit}]; :foreach idx,item in=$rows do={ ${projectFields(action, fields.split(","), "item")}; :set ($rows->$idx) $selected }; :put [:serialize to=json options=json.no-string-conversion value=$rows] }`,
      );
      const raw = await executeMikrotikCommand(sample.build(), ctx, { maxMs: 10000 });
      try {
        if (!looksLikeError(raw)) {
          const rows = z.array(z.record(z.string(), z.unknown())).max(limit).parse(JSON.parse(raw));
          const keep = new Set(fields.split(","));
          const data = rows.map((row) =>
            Object.fromEntries(
              Object.entries(row).filter(
                ([k, v]) => keep.has(k) && ["string", "number", "boolean"].includes(typeof v),
              ),
            ),
          );
          if (data.every((row) => Object.keys(row).length)) {
            if (as_value === false)
              return (
                data
                  .map((row) =>
                    Object.entries(row)
                      .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
                      .join(" "),
                  )
                  .join("\n") || "No NTP peers."
              );
            return JSON.stringify(data);
          }
        }
      } catch {
        /* Drop raw key and log output. */
      }
      return "Error: Metadata unavailable or unexpected fields.";
    },
  }),
];
