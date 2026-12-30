/**
 * Lexical tool search — the retrieval half of the tool gateway.
 *
 * An MCP client embeds every tool's name+description and feeds the model only
 * the top-N most similar to the request; past ~100 tools the right one routinely
 * falls below the cut. This module replaces that generic, opaque ranking with a
 * deterministic, tunable one over OUR index: tokens are weighted by the field
 * they hit (name ≫ title ≫ module ≫ description), rare tokens count for more
 * (IDF), exact tool-name and phrase matches are boosted, and an opposed-domain
 * penalty resolves the IPv4-vs-IPv6 ambiguity that makes a generic name like
 * `create_filter_rule` lose to its `*_ipv6_*` twin.
 *
 * Pure and offline — no model, no network, no extra deps — so it is fast,
 * unit-testable, and fits the Bun-native "no surprise dependencies" ethos. The
 * gateway (`src/tools/tool-gateway.ts`) builds the index from the live catalog
 * and calls {@link searchToolIndex}; this file knows nothing about the catalog.
 */
import type { InvocationExample } from "./registry";
import { z } from "zod";
import { tableFilters } from "./table-where";
import {
  inventoryItemName,
  dhcpIaid,
  dhcpDuid,
  dhcpBindingAddress,
  dhcpIaType,
  bridgeHostMac,
  vlanId,
  vlanRanges,
} from "./schema";
import { filePrintInput } from "./file-print";
import { catalogTerms } from "./tool-vocabulary";
import {
  rowAddFields,
  rowSetFields,
  rowEditFields,
  resetFields,
  globalSetFields,
  supportsRowEdit,
  editorFields,
  dedicatedEditFields,
  alternateEditors,
} from "./routeros-config-fields";
import {
  serviceActions,
  dedicatedOperations,
  snapshotCommands,
  itemActions,
  removableMenus,
  counterMenus,
  allCounterMenus,
  globalCounterMenus,
  stateMenus,
  accessStateMenus,
  moveMenus,
  monitorMenus,
  inventoryFields,
  tableQueryFields,
  lookupColumns,
  tableSummaryFields,
  statusOnlyFlags,
  defaultScripts,
  menuPrintModes,
  nativePrintModes,
  tablePrintViews,
  interfaceTypePattern,
  isisPrintModes,
  settingsOidMenus,
  printSelectors,
  inventorySelectorKey,
  filterById,
  valueSourceMenus,
  validId,
  tableOrder,
  settingsGetFields,
  settingsQueryFields,
  settingsFields,
} from "./routeros-menus";

/** The minimal per-tool record the index needs (decoupled from the registry). */
export interface ToolForIndex {
  name: string;
  title: string;
  description: string;
  /** Owning module slug (e.g. `firewall-filter`). */
  module: string;
  /** Owning module group (e.g. `Addressing & Routing`). */
  group: string;
  /** Input parameter names (for the model to shape an invoke_tool call). */
  params: string[];
}

interface IndexedEntry extends ToolForIndex {
  nameTokens: Set<string>;
  titleTokens: Set<string>;
  moduleTokens: Set<string>;
  descTokens: Set<string>;
  allTokens: Set<string>;
}

export interface ToolSearchIndex {
  entries: IndexedEntry[];
  /** Document frequency per token (how many tools contain it). */
  df: Map<string, number>;
  /** The first word of every tool name: `list`, `add`, `enable`, `audit`… */
  verbs: Set<string>;
  /** Total number of indexed tools. */
  n: number;
}

export interface ScoredTool extends ToolForIndex {
  /** Relevance score (higher is better); only positive scores are returned. */
  score: number;
}

/** Lowercase + split on any non-alphanumeric run (so snake_case splits cleanly). */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

const tokenSet = (text: string): Set<string> => new Set(tokenize(text));

/**
 * CRUD-verb synonyms. RouterOS tools name the same operation inconsistently
 * (`create_filter_rule` vs `add_dhcp_lease`), so a user who says "add a filter
 * rule" must still match the `create_*` tool. Query tokens are expanded with
 * their synonym class before scoring; kept to verbs only to avoid false matches.
 */
const SYNONYMS: Record<string, string[]> = {
  add: ["create", "new"],
  create: ["add", "new"],
  new: ["add", "create"],
  remove: ["delete", "del", "drop"],
  delete: ["remove", "del", "drop"],
  del: ["remove", "delete"],
  drop: ["remove", "delete"],
  list: ["show", "print"],
  show: ["list", "print", "get"],
  print: ["list", "show"],
  get: ["show", "fetch"],
  read: ["get", "list", "show"],
  fetch: ["get"],
  update: ["set", "modify", "change", "edit"],
  set: ["update", "modify", "change"],
  modify: ["update", "set", "change"],
  change: ["update", "set", "modify"],
  edit: ["update", "set", "modify"],
  analyze: ["audit", "inspect", "report", "calculate", "summarize"],
};

/**
 * Words people use for a RouterOS thing that the tools name differently. A
 * request for "nameservers" must reach the DNS tools, and "restart" the reboot
 * tool. One direction only (the user's word to the catalog's word), and only
 * where the catalog word is unambiguous.
 */
const DOMAIN_WORDS: Record<string, string[]> = {
  fw: ["firewall", "filter"],
  identify: ["identity"],
  features: ["capabilities"],
  measurements: ["monitor"],
  readings: ["monitor"],
  cached: ["cache"],
  env: ["environment", "envs"],
  environment: ["envs"],
  scheduled: ["scheduler"],
  announcing: ["advertisements"],
  executing: ["jobs"],
  dialer: ["pppoe"],
  dialler: ["pppoe"],
  broadband: ["pppoe"],
  occurrences: ["history"],
  policies: ["rules"],
  redundancy: ["vrrp"],
  multicast: ["mdb"],
  mdb: ["multicast"],
  hostname: ["identity", "dns"],
  capabilities: ["support"],
  grouping: ["list"],
  sharing: ["smb"],
  counters: ["stats"],
  bond: ["bonding"],
  memberships: ["members"],
  membership: ["members"],
  openvpn: ["ovpn"],
  ovpn: ["openvpn"],
  bandwidth: ["usage", "traffic", "bytes"],
  consumption: ["usage", "traffic", "bytes"],
  consumed: ["usage", "traffic", "bytes"],
  accounting: ["usage", "session", "sessions"],
  analytics: ["analyze", "usage"],
  statistics: ["analyze", "usage", "stats"],
  stats: ["analyze", "usage"],
  daily: ["usage", "analyze", "days"],
  history: ["usage", "analyze", "sessions"],
  historical: ["usage", "analyze", "sessions"],
  nameserver: ["dns"],
  nameservers: ["dns"],
  resolver: ["dns"],
  resolution: ["dns"],
  restart: ["reboot"],
  rename: ["identity"],
  masquerade: ["nat"],
  hide: ["nat", "masquerade"],
  kick: ["disconnect"],
  laptop: ["device"],
  phone: ["device"],
  pc: ["device"],
  computer: ["device"],
  machine: ["device"],
  machines: ["devices", "connected"],
  attached: ["connected"],
  storage: ["disk"],
  undo: ["rollback"],
  revert: ["rollback"],
  attacking: ["attacks", "attack"],
  hacked: ["attacks", "attack"],
  firmware: ["update", "upgrade"],
  holes: ["vulnerabilities", "advisories"],
  vulnerable: ["vulnerabilities", "advisories"],
  tunnel: ["wireguard", "vpn"],
  employee: ["user", "vpn"],
  remote: ["vpn"],
  slow: ["diagnose", "speed"],
  fixed: ["static"],
  forever: ["static"],
  gadgets: ["segment", "vlan"],
  iot: ["segment", "vlan"],
  separate: ["segment", "vlan", "zone"],
  timezone: ["clock"],
  time: ["clock"],
  ranges: ["address", "list"],
  happened: ["logs", "events"],
  channel: ["wifi", "wireless", "channels"],
  radio: ["wifi", "wireless", "radios"],
  radios: ["wifi", "wireless", "radio"],
  wifi: ["wireless", "wifi"],
  wireless: ["wifi", "wireless"],
  wlan: ["wireless", "wifi"],
  ssid: ["wireless", "wifi"],
  roaming: ["wireless", "wifi", "steering"],
  steering: ["wireless", "wifi", "update"],
  txpower: ["wireless", "wifi", "update"],
  audit: ["calls", "history", "logs", "security"],
  copy: ["backup", "snapshot"],
  answers: ["ping"],
  reachable: ["ping"],
  path: ["traceroute"],
  wireshark: ["capture", "sniffer"],
  nightly: ["scheduler", "schedule"],
  night: ["scheduler", "schedule"],
  job: ["scheduler", "schedule"],
  inside: ["forward", "nat"],
  fastpath: ["ip", "settings", "fasttrack", "stats"],
  fasttrack: ["ip", "settings", "fastpath", "filter", "counters"],
  conntrack: ["connection", "tracking"],
  df: ["ping", "mtu"],
  throughput: ["traffic", "monitor", "stats"],
  drops: ["stats", "ethernet", "interface"],
  codel: ["queue", "type", "interface"],
  pmtu: ["ping", "mtu"],
  qdisc: ["queue", "type", "interface"],
  fqcodel: ["queue", "type", "interface"],
  percore: ["cpu", "system"],
  cores: ["cpu", "system"],
  codes: ["vouchers"],
  guests: ["hotspot", "vouchers"],
};

/** A table lookup that only own keys answer: a user can type "constructor". */
const own = (table: Record<string, string[]>, key: string): string[] =>
  Object.hasOwn(table, key) ? table[key]! : [];

/** Expand query tokens with verb synonyms and with the catalog's word for a user's word. */
function expandQuery(tokens: string[]): Set<string> {
  const out = new Set(tokens);
  const firewall = tokens.some(
    (t) => t === "firewall" || t === "mangle" || t === "nat" || t === "filter" || t === "raw",
  );
  if (firewall && (tokens.includes("rule") || tokens.includes("rules"))) {
    if (tokens.some((word) => ["bytes", "packets", "hits", "counters"].includes(word)))
      out.add("counters");
    else if (!tokens.some((word) => ["raw", "mangle", "nat", "bridge"].includes(word)))
      out.add("filter");
  }
  for (const t of tokens) {
    for (const s of own(SYNONYMS, t)) out.add(s);

    // Firewall statistics are per-rule packet/byte counters; VPN statistics are session usage.
    const domainWords =
      firewall && (t === "stats" || t === "statistics") ? ["counters"] : own(DOMAIN_WORDS, t);
    for (const s of domainWords) out.add(s);
  }
  return out;
}

/**
 * Words that say nothing about which tool is meant. "router" is one of them:
 * every tool is about the router, and the word would only match the modules
 * that have it in their name.
 */
const FILLER = new Set(
  (
    "a an the my me i we you your our it its is are was be of for by with and or that this these " +
    "those there please can could would should will want like need do does did go ahead thank " +
    "thanks very much every single how what which who why when where whether if then so just " +
    "also currently now have has had router routers mikrotik routeros"
  ).split(" "),
);

/** More words than this in one request are not read. */
const MAX_QUERY_WORDS = 64;

/** True when `a` becomes `b` with one letter changed, added, removed, or two neighbours swapped. */
function oneEditApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const rest = (x: number, y: number): boolean => a.slice(i + x) === b.slice(i + y);
  return (
    rest(1, 1) || rest(1, 0) || rest(0, 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && rest(2, 2))
  );
}

/**
 * A word the catalog does not have, as the catalog's word or words: another
 * form of it ("removed", "neighbours"), two words written as one ("ipaddress"),
 * or a typing mistake ("wiregaurd"). The word itself when nothing fits.
 */
function repairWord(word: string, df: Map<string, number>): string[] {
  const forms = [
    word.replace(/ing$/, ""),
    word.replace(/ing$/, "e"),
    word.replace(/ed$/, ""),
    word.replace(/d$/, ""),
    word.replace(/ies$/, "y"),
    word.replace(/es$/, ""),
    word.replace(/s$/, ""),
    word.replace("our", "or"),
  ];
  const form = forms.find((f) => f !== word && df.has(f));
  if (form) return [form];
  if (word.length > 30) return [word];
  // The split with the longest shorter half: "ipaddress" is ip + address.
  for (let cut = Math.floor(word.length / 2), step = 0; step < word.length; step++) {
    const at = cut + (step % 2 === 0 ? step / 2 : -(step + 1) / 2);
    if (at < 2 || at > word.length - 2) continue;
    if (df.has(word.slice(0, at)) && df.has(word.slice(at)))
      return [word.slice(0, at), word.slice(at)];
  }
  if (word.length < 4 || /^\d+$/.test(word)) return [word];
  let best: string | undefined;
  for (const [known, count] of df) {
    if (known[0] !== word[0] || known.length < 4 || !oneEditApart(word, known)) continue;
    if (!best || count > df.get(best)!) best = known;
  }
  return [best ?? word];
}

/**
 * The words of a request as the index can match them: identifiers split
 * ("listIpAddresses"), "turn off" and "switch on" as the verbs the tools use,
 * unknown words repaired, and filler words left out.
 */
function queryWords(query: string, df: Map<string, number>): string[] {
  let words = query
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .slice(0, MAX_QUERY_WORDS)
    .flatMap((raw) => {
      const lower = raw.toLowerCase();
      if (df.has(lower)) return [lower];
      return raw
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .toLowerCase()
        .split(" ");
    });
  // "turn off" / "switch off" is disable, "turn on" is enable, "power off" is shutdown.
  const verb = ["turn", "power", "switch"].find((v) => words.includes(v));
  const state = ["off", "down", "on"].find((p) => words.includes(p));
  if (verb && state && (verb !== "power" || state !== "on")) {
    const meaning = verb === "power" ? "shutdown" : state === "on" ? "enable" : "disable";
    if (verb === "power" || state !== "down") {
      // "turn it back on" should not rank Back To Home above the actual target.
      words = words.filter((w, i) => w !== state && !(w === "back" && words[i + 1] === state));
      words[words.indexOf(verb)] = meaning;
    }
  }
  // Two words that the catalog writes as one ("shut down", "wire guard"), before
  // a repair can read one half as a typing mistake.
  for (let i = 0; i < words.length - 1; i++) {
    const one = words[i]! + words[i + 1]!;
    if (!df.has(one) || (df.has(words[i]!) && df.has(words[i + 1]!))) continue;
    words.splice(i, 2, one);
  }
  const repaired = words.flatMap((w) =>
    df.has(w) || Object.hasOwn(SYNONYMS, w) || Object.hasOwn(DOMAIN_WORDS, w)
      ? [w]
      : repairWord(w, df),
  );
  const meaningful = repaired.filter((w) => !FILLER.has(w));
  return meaningful.length > 0 ? meaningful : repaired;
}

/** The other number or spelling of a word, when the catalog has it: "address" and "addresses". */
function otherNumber(word: string, df: Map<string, number>): string[] {
  return [
    `${word}s`,
    `${word}es`,
    word.replace(/es$/, ""),
    word.replace(/s$/, ""),
    word.replace("our", "or"),
  ].filter((f) => f !== word && df.has(f));
}

/** Build a search index from the flattened tool list. Pure; O(total tokens). */
export function buildToolIndex(tools: ToolForIndex[]): ToolSearchIndex {
  const entries: IndexedEntry[] = tools.map((t) => {
    const nameTokens = tokenSet(t.name);
    const titleTokens = tokenSet(t.title);
    const moduleTokens = new Set([...tokenize(t.module), ...tokenize(t.group)]);
    const descTokens = tokenSet(t.description);
    const allTokens = new Set([...nameTokens, ...titleTokens, ...moduleTokens, ...descTokens]);
    return { ...t, nameTokens, titleTokens, moduleTokens, descTokens, allTokens };
  });

  const df = new Map<string, number>();
  for (const e of entries) {
    for (const tok of e.allTokens) df.set(tok, (df.get(tok) ?? 0) + 1);
  }
  const verbs = new Set(tools.map((t) => tokenize(t.name)[0] ?? ""));
  return { entries, df, n: entries.length, verbs };
}

// Field weights — a token in the tool NAME is the strongest signal of intent,
// then its display title, then the module/group it lives in, then prose.
const FIELD_WEIGHT = { name: 6, title: 3.5, module: 3, desc: 1.5 } as const;

/** Inverse document frequency — rare tokens (wireguard) outweigh common ones (list). */
function idf(df: Map<string, number>, n: number, token: string): number {
  return Math.log(1 + n / ((df.get(token) ?? 0) + 1));
}

/**
 * Resolve a tool's IP version from its NAME + MODULE only — these are
 * authoritative (`create_ipv6_filter_rule` in `ipv6-firewall-filter`). The
 * description is deliberately excluded: IPv6 tools often cross-reference "IPv4"
 * in prose, which would otherwise make a tool look like it serves both versions.
 */
function entryVersion(entry: IndexedEntry): { v4: boolean; v6: boolean } {
  const v4 = entry.nameTokens.has("ipv4") || entry.moduleTokens.has("ipv4");
  const v6 =
    entry.nameTokens.has("ipv6") ||
    entry.moduleTokens.has("ipv6") ||
    entry.nameTokens.has("v6") ||
    entry.moduleTokens.has("v6");
  return { v4, v6 };
}

/**
 * Bias a tool by how its IP version matches the query's:
 *   • Query asks IPv4 → crush IPv6-only twins (the documented shadowing fix).
 *   • Query asks IPv6 → crush IPv4-only twins.
 *   • Query is version-neutral → gently prefer the generic/IPv4 tool (IPv4 is
 *     the default a user means when they don't say), so an IPv6-only tool's
 *     extra rare `ipv6` token can't float it above its plain counterpart.
 */
function domainFactor(entry: IndexedEntry, qTokens: Set<string>): number {
  const qV4 = qTokens.has("ipv4") || qTokens.has("v4");
  const qV6 = qTokens.has("ipv6") || qTokens.has("v6");
  const { v4: eV4, v6: eV6 } = entryVersion(entry);
  if (qV4 && !qV6) return eV6 && !eV4 ? 0.15 : 1;
  if (qV6 && !qV4) return eV4 && !eV6 ? 0.15 : 1;
  return eV6 && !eV4 ? 0.85 : 1;
}

/**
 * A CLI path is a stronger signal than a word in a migration guide or a
 * dashboard title. Only recognize fixed operations. Never parse filter values,
 * treat a write as a read, or invent an entry outside the indexed catalog.
 */
const CLI_TOOLS = new Map<string, string>([
  ["container print", "list_containers"],
  ["container get", "get_container"],
  ["container remove", "remove_container"],
  ["container start", "start_container"],
  ["container stop", "stop_container"],
  ["container mounts print", "list_container_mounts"],
  ["file print", "list_files"],
  ["file remove", "remove_file"],
  ["interface veth print", "list_veth_interfaces"],
  ["disk print", "list_disks"],
  ["disk get", "get_disk"],
  ["ip address print", "list_ip_addresses"],
  ["ip firewall address-list print", "list_address_lists"],
  ["ip firewall address-list add", "add_address_list_entry"],
  ["ip firewall address-list remove", "remove_address_list_entry"],
  ["ppp active print", "get_ppp_active"],
  ["user-manager session print", "list_user_manager_sessions"],
  ["user-manager session find", "read_routeros_table"],
  ["user-manager session get", "read_routeros_table"],
  ["ip service print", "list_ip_services"],
  ["log print", "get_logs"],
  ["system identity print", "get_system_identity"],
  ["system device-mode print", "get_device_mode"],
  ["system package print", "get_installed_packages"],
  ["system clock print", "get_system_clock"],
  ["system clock get", "get_system_clock"],
  ["system ntp client get", "get_ntp_client"],
  ["system resource get", "get_system_resources"],
  ["system resource print", "get_system_resources"],
  ["system script print", "list_scripts"],
  ["system script get", "get_script"],
  ["system script remove", "remove_script"],
  ["system script run", "run_script"],
  ["system script environment print", "list_script_environment"],
  ["system script environment get", "list_script_environment"],
  ["system script environment remove", "remove_script_environment"],
  ["system scheduler print", "list_schedulers"],
  ["system scheduler get", "get_scheduler"],
  ["system scheduler remove", "remove_scheduler"],
  ["interface reset-counters", "reset_interface_counters"],
  ["ipv6 firewall connection print", "list_ipv6_firewall_connections"],
  ["ip firewall connection remove", "remove_firewall_connections"],
  ["ipv6 firewall connection remove", "remove_firewall_connections"],
  ["interface print", "list_interfaces"],
  ["interface ethernet monitor", "monitor_ethernet_interface"],
  ["interface wifi monitor", "get_wireless_interface_status"],
  ["interface wifi access-list print", "list_wireless_access_list"],
  ["interface wifi access-list remove", "remove_wireless_access_list_entry"],
  ["interface wifi security print", "list_wireless_security_profiles"],
  ["interface wifi security remove", "remove_wireless_security_profile"],
  ["interface ovpn-client monitor", "monitor_ovpn_client"],
  ["system script job print", "list_script_jobs"],
  ["system script job remove", "stop_script_job"],
  ["ip firewall connection print", "list_firewall_connections"],
  ["ip firewall mangle print", "list_mangle_rules"],
  ["ip firewall filter print", "list_filter_rules"],
  ["ip firewall nat print", "list_nat_rules"],
  ["ip firewall raw print", "list_raw_rules"],
  ["user-manager profile-limitation print", "list_user_manager_profile_limitations"],
]);

// Exact physical menu names must be checked before translating legacy WiFi aliases.
const tableRoutes = new Map<string, string>();
for (const path of Object.keys(snapshotCommands))
  tableRoutes.set(path.slice(1).replaceAll("/", " "), "diagnose_routeros_item");
for (const driver of ["wifi", "wifiwave2", "wireless", "wlan"]) {
  for (const mode of ["stats", "detail"])
    tableRoutes.set(
      `interface ${driver} registration-table print ${mode}`,
      "get_wireless_registration_table",
    );
}
tableRoutes.set("certificate builtin print", "list_builtin_certificates");
tableRoutes.set("certificate settings print", "get_certificate_settings");
tableRoutes.set("tool traffic-generator quick", "test_local_generator_fixture");
tableRoutes.set("tool traffic-generator raw-packet-template add", "copy_lab_traffic_template");
tableRoutes.set("tool traffic-generator packet-template add", "copy_lab_traffic_template");
tableRoutes.set("interface wireless sniffer save", "save_lab_radio_headers");
tableRoutes.set("interface wireless snooper snoop", "measure_legacy_channel_load");
tableRoutes.set("ip firewall calea print", "list_calea_rules");
tableRoutes.set("interface bridge calea print", "list_calea_rules");
tableRoutes.set("interface wireless sniffer sniff", "measure_legacy_radio_counters");
tableRoutes.set("iot lora send", "test_lora_lab_transmitter");
tableRoutes.set("ip hotspot active login", "redeem_hotspot_voucher");
tableRoutes.set("tool netwatch disable", "update_netwatch");
tableRoutes.set("tool netwatch enable", "update_netwatch");
// A bare menu is a discovery query. Never let a menu default consume a verb or a sub-menu.
const menuDefaults = new Map<string, string>([
  ["interface ethernet poe", "manage_poe_port"],
  ["zerotier controller member", "manage_zerotier_member"],
  ["interface ethernet switch qos", "read_routeros_table"],
]);
for (const [fields, name] of [
  [settingsFields, "read_routeros_settings"],
  [inventoryFields, "read_routeros_table"],
] as const) {
  for (const path of Object.keys(fields))
    menuDefaults.set(path.slice(1).replaceAll("/", " "), name);
}
tableRoutes.set("ip cloud back-to-home-user show-client-config", "save_back_to_home_profile");
tableRoutes.set("interface w60g reset-configuration", "maintain_routerboard_state");
tableRoutes.set("interface ethernet switch unicast-fdb flush", "maintain_routerboard_state");
tableRoutes.set("partitions save-config-to", "maintain_routerboard_state");
tableRoutes.set("partitions restore-config-from", "maintain_routerboard_state");
tableRoutes.set("interface w60g scan", "check_local_link_health");
tableRoutes.set("interface pppoe-client scan", "check_local_link_health");
tableRoutes.set("tool romon discover", "check_local_link_health");
tableRoutes.set("snmp send-trap", "check_snmp_health");
tableRoutes.set("tool snmp-walk", "check_snmp_health");
tableRoutes.set("tool snmp-get", "check_snmp_health");
tableRoutes.set("app setup", "prepare_routeros_app");
tableRoutes.set("redo", "apply_routeros_history_step");
tableRoutes.set("undo", "apply_routeros_history_step");
tableRoutes.set("system keymat-provider qkd-get-key-with-ids", "check_qkd_provider");
tableRoutes.set("system keymat-provider qkd-get-key", "check_qkd_provider");
tableRoutes.set("system keymat-provider qkd-get-status", "check_qkd_provider");
tableRoutes.set("interface wireless wps-push-button", "manage_radio_association");
tableRoutes.set("interface wifi wps-push-button", "manage_radio_association");
tableRoutes.set("interface wireless snooper flat-snoop", "sample_routeros_radio");
tableRoutes.set("interface wifi sniffer", "sample_routeros_radio");
tableRoutes.set("interface ppp-client scan", "sample_routeros_radio");
tableRoutes.set("interface lte scan", "sample_routeros_radio");
tableRoutes.set("caps-man interface scan", "sample_routeros_radio");
tableRoutes.set("interface wireless spectral-scan", "sample_routeros_radio");
tableRoutes.set("interface wireless spectral-history", "sample_routeros_radio");
tableRoutes.set("interface wifi spectral-scan", "sample_routeros_radio");
tableRoutes.set("interface wifi devel", "sample_routeros_radio");
tableRoutes.set("interface wifi spectral-history", "sample_routeros_radio");
tableRoutes.set("system ntp monitor-peers", "inspect_routeros_metadata");
tableRoutes.set("iot mqtt subscriptions monitor-data", "inspect_routeros_metadata");
tableRoutes.set("container log print", "inspect_routeros_metadata");
tableRoutes.set("user ssh-keys private print", "inspect_routeros_metadata");
tableRoutes.set("container run", "maintain_container");
tableRoutes.set("file recursive-print", "preview_router_file");
for (const view of ["", ...defaultScripts]) {
  const path = view ? `system default-configuration ${view}` : "system default-configuration";
  for (const op of ["get", "print"])
    tableRoutes.set(`${path} ${op}`, "inspect_default_configuration");
}
tableRoutes.set("interface ethernet poe settings set", "configure_poe_settings");
tableRoutes.set("interface ethernet poe set", "manage_poe_port");
tableRoutes.set("container shell", "exec_container_command");
tableRoutes.set("tool sniffer quick", "quick_sniffer");
tableRoutes.set("ip ipsec active-peers kill-connections", "disconnect_all_ipsec_peers");
tableRoutes.set("system package unschedule", "schedule_routeros_package");
tableRoutes.set("system package uninstall", "schedule_routeros_package");
tableRoutes.set("system package disable", "schedule_routeros_package");
tableRoutes.set("system package enable", "schedule_routeros_package");
tableRoutes.set("ip dhcp-server alert add", "add_dhcp_alert");
function registerMenus(menus: readonly string[], verb: string, tool: string) {
  for (const path of menus) tableRoutes.set(`${path.slice(1).replaceAll("/", " ")} ${verb}`, tool);
}
for (const [menus, verb, tool] of [
  [settingsGetFields, "get", "read_routeros_settings"],
  [tableQueryFields, "get", "read_routeros_table"],
  [tableQueryFields, "find", "read_routeros_table"],
] as const) {
  for (const menu of Object.keys(menus)) {
    const key = `${menu.slice(1).replaceAll("/", " ")} ${verb}`;
    if (!CLI_TOOLS.has(key) && !tableRoutes.has(key)) tableRoutes.set(key, tool);
  }
}
registerMenus(Object.keys(settingsFields), "print", "read_routeros_settings");
registerMenus(Object.keys(inventoryFields), "print", "read_routeros_table");
registerMenus(stateMenus, "enable", "set_routeros_item_enabled");
registerMenus(accessStateMenus, "enable", "set_routeros_access_enabled");
registerMenus(stateMenus, "disable", "set_routeros_item_enabled");
registerMenus(accessStateMenus, "disable", "set_routeros_access_enabled");
registerMenus(moveMenus, "move", "move_routeros_item");
registerMenus(monitorMenus, "monitor", "monitor_routeros_item");

registerMenus(counterMenus, "reset-counters", "reset_routeros_counters");
registerMenus(allCounterMenus, "reset-counters-all", "reset_routeros_counters");
registerMenus(globalCounterMenus, "reset-counters", "reset_routeros_counters");

registerMenus(removableMenus, "remove", "remove_routeros_item");

registerMenus(Object.keys(resetFields), "reset", "reset_routeros_properties");
registerMenus(Object.keys(globalSetFields), "set", "configure_routeros_settings");

registerMenus(Object.keys(rowSetFields), "set", "edit_routeros_item");
for (const verb of ["comment", "unset"] as const) {
  registerMenus(
    Object.keys(rowEditFields).filter((menu) => supportsRowEdit(menu, verb)),
    verb,
    "edit_routeros_item",
  );
}

registerMenus(Object.keys(rowAddFields), "add", "add_routeros_item");

for (const path of itemActions)
  tableRoutes.set(path.slice(1).replaceAll("/", " "), "run_routeros_item_action");
for (const path of serviceActions)
  tableRoutes.set(path.slice(1).replaceAll("/", " "), "run_routeros_service_action");
tableRoutes.set("system logging action print", "list_logging_actions");

// A dedicated operation takes precedence over a generic table projection.
for (const [path, tool] of dedicatedOperations)
  tableRoutes.set(path.slice(1).replaceAll("/", " "), tool);

// Slashes separate menu names, but belong to arguments such as rates-a/g.
// Preserve spaces in quoted CLI fields without interpreting RouterOS expressions.
export function inventoryTokens(head: string): string[] {
  const tokens: string[] = [];
  let word = "",
    inQuotes = false,
    inMenu = true;
  for (const ch of head.trim()) {
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes && (ch === " " || ch === "\t" || (inMenu && ch === "/"))) {
      if (word || !tokens.length) tokens.push(word);
      if (word === "print" || word === "get" || word === "find") inMenu = false;
      word = "";
    } else word += ch;
  }
  if (inQuotes) return [];
  tokens.push(word);
  return tokens;
}

/** Only the first unquoted where separates the menu from its predicates. */
function splitWhere(command: string) {
  for (const match of command.matchAll(/"[^"]*"|[ \t]where[ \t]/gi)) {
    if (match[0].startsWith('"')) continue;
    return [
      command.slice(0, match.index),
      command.slice(match.index + match[0].length).trim(),
    ] as const;
  }
  return [command] as const;
}

/** A CLI item name must be literal. Never resolve a substitution or a nested command. */
function literalItemName(value: string, columns: readonly string[]) {
  return (
    columns.includes("name") &&
    !/[\\$[\]{}=]/.test(value) &&
    inventoryItemName.safeParse(value).success
  );
}

/** RouterOS accepts consecutive field=value pairs as an implicit conjunction in find. */
function findCondition(input: string) {
  const text = input.trim();
  if (/^where(?:[ \t]|$)/i.test(text)) return text.slice(5).trim();
  const terms = text.match(/(?:[^" \t]|"[^"]*")+/g);
  return terms?.every((term) => /^[\w./-]+=/.test(term)) &&
    !text.replace(/"[^"]*"/g, "").includes('"')
    ? terms.join(" and ")
    : text;
}

/** Match a complete public get or find for both tool ranking and invocation examples. */
export function lookupSelection(
  query: string,
): { tool: string; args: InvocationExample } | undefined {
  if (/[;\r\n]/.test(query)) return;
  const text = query.trim();
  const wrapped = /^:put[ \t]+\[(.+)\]$/i.exec(text);
  const command = (wrapped?.[1] ?? text).trim();
  if (!command.startsWith("/")) return;
  // Accept one local find as the complete number operand. Brackets in quoted regexes are literal.
  const nested =
    /^((?:"[^"]*"|[^[\]"])+[ \t])(?:number=)?\[find[ \t]+((?:"[^"]*"|[^[\]"])+)\]((?:[ \t].*)?)$/i.exec(
      command,
    );
  const outer = nested ? nested[1]! + nested[3]! : command;
  if (/[[\]]/.test(outer.replace(/"[^"]*"/g, ""))) return;
  const [head, where] = splitWhere(outer);
  const tokens = inventoryTokens(head!);
  const op = tokens.findIndex((t) => /^(?:get|find)$/i.test(t));
  if (op < 2) return;
  const menu = `/${tokens.slice(1, op).join("/").toLowerCase()}`;
  const table = Object.hasOwn(tableQueryFields, menu);
  const queries: Readonly<Record<string, string>> = table ? tableQueryFields : settingsGetFields;
  if (!Object.hasOwn(queries, menu)) return;
  const allowed = lookupColumns(menu, queries[menu]!).filter(Boolean);
  const find = tokens[op]!.toLowerCase() === "find";
  if (
    (find && !table) ||
    (!find && where !== undefined) ||
    (nested && (!table || find || inventoryTokens(nested[1]!).length <= op))
  )
    return;
  const args: InvocationExample = { menu };
  if (nested) {
    const condition = findCondition(nested[2]!);
    if (!tableFilters(condition, allowed, menu)) return;
    args.where = condition;
  }
  if (table && !find) allowed.push(...(statusOnlyFlags[menu] ?? []));
  let valueName: string | undefined;
  if (find) args.ids_only = true;
  const shorthand =
    find && where === undefined && /^\/[\w/ \t-]+?[ \t/]find[ \t]+(.+)$/i.exec(command);
  const implicit = shorthand && !shorthand[1]!.startsWith("values=") ? shorthand[1] : undefined;
  for (const token of implicit ? [] : tokens.slice(op + 1)) {
    if (
      valueSourceMenus.has(menu) &&
      !args.values &&
      (token === "values=all" || token === "values=config")
    )
      args.values = token.slice(7);
    else if (find) return;
    else if (token === "as-string" && !args.as_string) args.as_string = true;
    else if (token === "as-string-value" && !args.as_string_value) args.as_string_value = true;
    else {
      const id = token.replace(/^number=/, "");
      const field = token.replace(/^value-name=/, "");
      const needsItem = table && !nested && !args.id && !args.item_name;
      if (needsItem && validId(menu, id)) args.id = id;
      else if (!valueName && allowed.includes(field)) valueName = field;
      else if (
        needsItem &&
        (!valueName || token.startsWith("number=")) &&
        literalItemName(id, allowed)
      )
        args.item_name = id;
      else return;
    }
  }
  if (find) {
    const condition = implicit ? findCondition(implicit) : where;
    if (condition !== undefined) {
      const match = tableFilters(condition, allowed, menu);
      if (!match) return;
      if (match.render) args.where = condition;
      else {
        if (match.id) args.id = match.id;
        if (match.filters.length) args.filters = match.filters;
        if (match.matchAny) args.filter_logic = "or";
      }
    }
  } else {
    if (!valueName) {
      if (args.as_string || args.as_string_value) return;
      if (table) {
        if (!args.id && !args.item_name && !args.where) return;
        return { tool: "read_routeros_table", args: { ...args, get_all: true } };
      }
      // Preserve the clock, NTP and resource summaries for bare unwrapped commands.
      if (!wrapped && !args.values && CLI_TOOLS.has(`${menu.slice(1).replaceAll("/", " ")} get`))
        return;
      return { tool: "read_routeros_settings", args: { ...args, get_all: true } };
    }
    if (table && !nested && !args.item_name) args.id ??= "<id>";
    if (
      table &&
      statusOnlyFlags[menu]?.includes(valueName) &&
      (args.as_string || args.as_string_value || args.values)
    )
      return;
    args.value_name = valueName;
    if (menu === "/port" && args.item_name) {
      const { menu: _menu, item_name: name, ...format } = args;
      return { tool: "get_port", args: { name, ...format } };
    }
  }
  return { tool: table ? "read_routeros_table" : "read_routeros_settings", args };
}

/** Use equality inputs for exact CLI matches. Never turn a prefix into a regex. */
function nativePrintSelection(menu: string, flags: string[], where: string | undefined) {
  const modes = flags.filter((flag) => flag !== "show-ids");
  // The generic binding projection excludes client identity fields.
  if (
    !flags.length &&
    menu === "/ipv6/dhcp-server/binding" &&
    where &&
    /(?:^|\s)(?:duid|iaid|ia-type)=/.test(where)
  )
    modes.push("detail");
  const [mode] = modes;
  if (!mode || modes.length !== 1 || flags.length > 2) return;
  const ids = flags.includes("show-ids");
  if (ids && (mode === "value-list" || menu.endsWith("/pool/used"))) return;
  if (mode === "active" && !ids && where === undefined) return;
  const args: InvocationExample = {};
  if (ids) args.show_ids = true;
  let tool: string;
  const keys: Record<string, string> = { disabled: "disabled_only" };
  if (menu === "/interface") {
    const stats = mode === "stats" || mode === "stats-detail";
    if (stats) args.detail = mode === "stats-detail";
    else if (nativePrintModes.some((format) => format === mode)) args.print_mode = mode;
    else return;
    tool = stats ? "get_interface_stats" : "list_interfaces";
    keys.name = stats ? "name" : "exact_name";
    keys.type = "type_filter";
    keys.running = "running_only";
  } else {
    const view = tablePrintViews.get(menu);
    if (!view?.modes.includes(mode)) return;
    const target = dedicatedOperations.get(`${menu}/print`);
    if (!target) return;
    tool = target;
    args.print_mode = mode;
    if (menu === "/ip/dhcp-server/network" || menu.endsWith("/pool") || menu.endsWith("/pool/used"))
      delete keys.disabled;
    Object.assign(keys, view.filters);
  }
  if (where !== undefined) {
    const match = tableFilters(where, Object.keys(keys), menu, true);
    if (!match || match.id) return;
    for (const { field, value } of match.filters) {
      const key = keys[field]!;
      if (args[key] !== undefined) return;
      if (
        (keys.invalid || keys.inactive || menu === "/ipv6/neighbor") &&
        [
          "default",
          "router",
          "on_link",
          "autonomous",
          "dhcp6_pd_preferred",
          "managed_address_configuration",
          "other_configuration",
          "advertise_mac_address",
          "inactive",
          "invalid",
          "dynamic",
          "disabled",
          "slave",
          "link_local",
          "global",
          "deprecated",
          "advertise",
          "no_dad",
          "auto_link_local",
          "eui_64",
        ].includes(key)
      ) {
        // A missing flag can match !dynamic but not dynamic=no.
        if (value !== "yes" && value !== "no" && typeof value !== "boolean") return;
        args[key] = value;
      } else if (field === "vlan-filtering" || key === "dynamic" || key === "disabled") {
        if (value !== "yes" && value !== "no" && typeof value !== "boolean") return;
        args[key] = value === true || value === "yes";
      } else if (key.endsWith("_only")) {
        if (value !== true && value !== "yes") return;
        args[key] = true;
      } else {
        if (typeof value !== "string" || !value) return;
        if (menu === "/ip/pool/used" && field === "address" && !z.ipv4().safeParse(value).success)
          return;
        if (
          (key === "exact_prefix" || key === "actual_prefix") &&
          !(menu === "/ipv6/nd/prefix" && value === "none") &&
          !z.cidrv6().safeParse(value).success
        )
          return;
        if (menu === "/ipv6/neighbor" && field === "address" && !z.ipv6().safeParse(value).success)
          return;
        if (
          menu === "/ipv6/nd" &&
          field === "advertise-dns" &&
          !["yes", "no", "self"].includes(value)
        )
          return;
        if (
          menu === "/ipv6/nd" &&
          field === "ra-preference" &&
          !["low", "medium", "high"].includes(value)
        )
          return;
        if (field === "duid" && !dhcpDuid.safeParse(value).success) return;
        if (field === "iaid" && !dhcpIaid.safeParse(value).success) return;
        if (field === "ia-type" && !dhcpIaType.safeParse(value).success) return;
        if (
          key === "address" &&
          !(menu === "/ipv6/dhcp-server/binding" ? dhcpBindingAddress : z.ipv4()).safeParse(value)
            .success
        )
          return;
        if (
          menu === "/ip/dhcp-server/network" &&
          !(key === "network" ? z.cidrv4() : z.ipv4()).safeParse(value).success
        )
          return;
        if (field === "type" && !interfaceTypePattern.test(value)) return;
        if (field === "mac-address" && !bridgeHostMac.safeParse(value).success) return;
        if (field === "vlan-ids" && !vlanRanges.safeParse(value).success) return;
        if (field === "vid" || field === "pvid" || field === "vlan-id") {
          if (!/^[1-9][0-9]{0,3}$/.test(value) || !vlanId().safeParse(Number(value)).success)
            return;
          args[key] = Number(value);
        } else if (menu === "/ip/pool" && ["available", "total", "used"].includes(field)) {
          if (!/^(?:0|[1-9][0-9]*)$/.test(value) || Number(value) > 2 ** 32) return;
          args[key] = Number(value);
        } else if (menu === "/ipv6/pool" && field === "prefix-length") {
          if (!/^[1-9][0-9]{0,2}$/.test(value) || Number(value) > 128) return;
          args[key] = Number(value);
        } else if (field === "distance") {
          if (!/^(?:0|[1-9][0-9]{0,2})$/.test(value) || Number(value) > 255) return;
          args[key] = Number(value);
        } else args[key] = value;
      }
    }
  }
  return { tool, args };
}

/** Preserve exact IS-IS table, layout and filters in the suggested invocation. */
function isisPrintSelection(
  menu: string,
  flags: string[],
  where: string | undefined,
): InvocationExample | undefined {
  const view = menu.split("/").at(-1)!;
  const args: InvocationExample = { view };
  for (const token of flags) {
    if (token === "show-ids" && !args.show_ids) args.show_ids = true;
    else if (!args.print_mode && isisPrintModes.some((mode) => mode === token))
      args.print_mode = token;
    else return;
  }
  if (args.print_mode === "value-list" && args.show_ids) return;
  if (where === undefined) return args;
  const instance = view === "instance" ? "name" : "instance";
  const level = view === "neighbor" ? "level-type" : view === "lsp" ? "level" : undefined;
  const match = tableFilters(where, level ? [instance, level] : [instance], menu, true);
  if (!match || match.id) return;
  for (const { field, value } of match.filters) {
    if (typeof value !== "string" || !value || value.trim() !== value) return;
    if (field === instance && !args.instance_filter) args.instance_filter = value;
    else if (field === level && !args.level_filter && (value === "l1" || value === "l2"))
      args.level_filter = value;
    else return;
  }
  return args;
}

/** Only translate a complete print selection. Never discard filters to produce a broader example. */
export function printSelection(
  query: string,
): { tool: string; args: InvocationExample } | undefined {
  if (/[;\r\n]/.test(query)) return;
  const [head, where] = splitWhere(query.trim());
  // RouterOS accepts one quoted list, not individually quoted from entries.
  if (/(?:^|\s)from=(?:"[^"]*"\S|[^"\s]+")/.test(head)) return;
  const tokens = inventoryTokens(head!);
  const pos = tokens.findIndex((t) => t.toLowerCase() === "print");
  if (tokens[0] !== "" || pos < 2) return;
  const menu = `/${tokens.slice(1, pos).join("/").toLowerCase()}`;
  if (menu === "/interface" || tablePrintViews.has(menu)) {
    const selection = nativePrintSelection(menu, tokens.slice(pos + 1), where);
    if (selection) return selection;
  }
  if (dedicatedOperations.get(`${menu}/print`) === "list_isis_instances") {
    const selection = isisPrintSelection(menu, tokens.slice(pos + 1), where);
    if (selection) return { tool: "list_isis_instances", args: selection };
  }
  if (pos === tokens.length - 1 && where === undefined) {
    if (menu === "/dude/settings")
      return { tool: "get_dude_status", args: { section: "settings" } };
    if (menu === "/iot/mqtt") return { tool: "get_iot_status", args: { section: "mqtt" } };
    return;
  }
  const table = Object.hasOwn(tableQueryFields, menu);
  if (!table && !Object.hasOwn(settingsQueryFields, menu)) return;
  const columns: Readonly<Record<string, string>> = table ? tableQueryFields : settingsQueryFields;
  const args: InvocationExample = { menu };
  const allowed = lookupColumns(menu, columns[menu]!);
  for (const token of tokens.slice(pos + 1)) {
    if (token === "as-value" || token === "without-paging") continue;
    if (menu === "/file" && token.startsWith("path=")) {
      const path = token.slice(5);
      if (
        args.path !== undefined ||
        /[\\$]/.test(path) ||
        !filePrintInput.path.safeParse(path).success
      )
        return;
      args.path = path;
    } else if (menu === "/file" && /^!?(?:recursive|relative|show-hidden)$/.test(token)) {
      const key = token.replace(/^!/, "").replace("-", "_");
      if (args[key] !== undefined) return;
      args[key] = !token.startsWith("!");
    } else if (token === "config" && valueSourceMenus.has(menu)) args.config = true;
    else if (table && token === "count-only") args.count_only = true;
    else if (
      !args.print_mode &&
      (table
        ? menuPrintModes[menu]?.some((mode) => mode === token)
        : token === "oid" && settingsOidMenus.has(menu))
    )
      args.print_mode = token;
    else if (
      table &&
      !args.entry_type &&
      ["static", "dynamic", "all", "active", "inactive"].includes(token) &&
      printSelectors[menu]?.includes(token)
    )
      args.entry_type = token;
    else if (
      table &&
      !args.chain &&
      printSelectors[menu]?.includes("chain") &&
      /^chain=[A-Za-z0-9._-]{1,255}$/.test(token)
    )
      args.chain = token.slice(6);
    else if (table && token === "show-ids") args.ids_only = true;
    else if (table && token.startsWith("group-by=") && !args.group_by) {
      const group = token.slice(9);
      if (!allowed.includes(group)) return;
      args.group_by = group;
    } else if (table && token.startsWith("order-by=") && !args.order_by) {
      const order = token.slice(9);
      if (!tableOrder(order, allowed)) return;
      args.order_by = order;
      args.order_scope = "table";
    } else if (table && token.startsWith("proplist=") && !args.fields) {
      const fields = token.slice(9).split(",");

      if (fields.length > 64 || fields.some((k) => !allowed.includes(k))) return;
      args.fields = fields;
    } else if (table && token.startsWith("from=") && !args.from && !filterById.has(menu)) {
      const selectors = token.slice(5).split(",");
      if (
        selectors.length > 100 ||
        selectors.some((item) => !validId(menu, item) && !literalItemName(item, allowed)) ||
        new Set(selectors.map(inventorySelectorKey)).size !== selectors.length
      )
        return;
      args.from = selectors;
    } else return;
  }
  if (where !== undefined) {
    if (!table) return;
    const match = tableFilters(where, allowed, menu);
    if (!match || (match.id && args.from)) return;
    if (match.id) args.id = match.id;
    const { filters } = match;
    if (match.render) args.where = where;
    else if (match.matchAny) args.filter_logic = "or";
    if (
      filters.some(
        ({ field }) =>
          (args.entry_type && menu !== "/certificate" && field === "dynamic") ||
          (args.chain && field === "chain"),
      )
    )
      return;
    const [only] = filters;
    if (
      menu === "/container" &&
      args.count_only &&
      Object.keys(args).length === 2 &&
      filters.length === 1 &&
      only?.field === "file" &&
      !only.operator &&
      typeof only.value === "string"
    ) {
      // Raw command hints mask quoted paths. Rank the tool without inventing a filename.
      if (!only.value.trim()) return;
      return { tool: "count_container_file_references", args: { file: only.value } };
    }
    if (
      filters.length === 1 &&
      only &&
      !only.operator &&
      typeof only.value === "string" &&
      Object.keys(args).length === (args.print_mode ? 2 : 1)
    ) {
      if (only.field === "name" && (menu === "/interface" || menu === "/container")) {
        if (!only.value) return;
        if (!args.print_mode)
          return {
            tool: menu === "/container" ? "list_containers" : "list_interfaces",
            args: { exact_name: only.value },
          };
        if (menu === "/interface" && args.print_mode !== "oid")
          return {
            tool: "get_interface_stats",
            args: { name: only.value, detail: args.print_mode === "stats-detail" },
          };
      }
      if (
        only.field === "chain" &&
        only.value &&
        args.print_mode === "stats" &&
        /^\/ip(?:v6)?\/firewall\//.test(menu)
      )
        return {
          tool: "get_firewall_rule_counters",
          args: {
            family: menu.startsWith("/ipv6/") ? "ipv6" : "ipv4",
            table: menu.split("/")[3]!,
            chain: only.value,
          },
        };
    }
    if (!match.render && filters.length) args.filters = filters;
  }
  if (Object.keys(args).length === 1) return;
  if (menu === "/ip/firewall/calea" && (args.group_by || args.order_by)) return;
  // Prefer existing hardware and firewall summaries unless the query selects a projection.
  if (
    typeof args.print_mode === "string" &&
    args.print_mode !== "oid" &&
    Object.keys(args).length === 2 &&
    (tableRoutes.has(`${menu.slice(1).replaceAll("/", " ")} print ${args.print_mode}`) ||
      menu === "/interface" ||
      menu === "/interface/ethernet" ||
      /^\/ip(?:v6)?\/firewall\//.test(menu))
  )
    return;
  // Ordinary print rows already include .id. Only grouped show-ids requests ID buckets.
  if (args.ids_only && !args.group_by && !args.count_only) {
    delete args.ids_only;
    if (
      !Object.hasOwn(inventoryFields, menu) &&
      Object.keys(args).every((k) => k === "menu" || k === "id")
    )
      args.fields = (tableSummaryFields as Record<string, string>)[menu]!.split(",");
  }
  if (args.print_mode && (args.config || args.ids_only || args.count_only || args.group_by)) return;
  if (
    args.group_by &&
    (Boolean(args.count_only) === Boolean(args.ids_only) || args.fields || args.order_by)
  )
    return;
  if (!args.group_by && (args.ids_only || (args.order_by && args.count_only))) return;
  return { tool: table ? "read_routeros_table" : "read_routeros_settings", args };
}

export function cliToolForQuery(query: string): string | undefined {
  const q = query.trim().toLowerCase();
  if (/^:put[ \t]/.test(q)) return lookupSelection(query)?.tool;
  if (!q.startsWith("/") || /[;\r\n]/.test(q)) return undefined;
  const words = q.slice(1).split(/[ /\t]+/, 16);
  if (
    words[0] === "certificate" &&
    words[1] === "export-certificate" &&
    words.slice(2).some((w) => w.startsWith("export-passphrase="))
  )
    return "backup_certificate";
  if (
    /^\/tool[ \t/]+fetch[ \t]/.test(q) &&
    /[ \t](?:mode="?(?:sftp|ftp|tftp)"?(?:\s|$)|url="?(?:sftp|ftp|tftp):\/\/|(?:ascii|upload|sftp-known-hosts-ignore)=)/.test(
      q,
    )
  )
    return "transfer_router_file";
  if (
    /^\/tool[ \t/]+fetch[ \t]/.test(q) &&
    /[ \t](?:(?:dst-path|keep-result|certificate|http-auth-scheme|http-data|http-content-encoding|http-header-field|user|password)=|output=file(?:\s|$)|http-method=(?:post|put|patch|delete)(?:\s|$)|as-value(?:\s|$))/.test(
      q,
    )
  )
    return "send_routeros_https_request";
  if (words.slice(0, 3).join(" ") === "ip cloud set" && words[3]?.startsWith("back-to-home-vpn="))
    return "set_back_to_home_vpn";
  // Keep dedicated summaries for bare commands, but route explicit CLI fields and
  // where selectors to the tools that actually accept them.
  if (
    words.slice(0, 4).join(" ") === "ip dns adlist set" &&
    words.slice(4).some((w) => w.startsWith("file=") || w.startsWith("url="))
  )
    return "configure_routeros_list_source";
  const set = words.indexOf("set");
  if (set > 0) {
    for (const alternate of alternateEditors(`/${words.slice(0, set).join("/")}`, "set"))
      if (
        words
          .slice(set + 1)
          .some((w) => alternate.fields.some((field) => w.startsWith(`${field}=`)))
      )
        return alternate.tool;
  }
  const edit = words.indexOf("edit");
  if (edit > 0) {
    const menu = `/${words.slice(0, edit).join("/")}`;
    const names = editorFields.get(menu);
    if (!names) return;
    const field = q.match(/(?:^|\s)value-name=([^\s]*)/)?.[1];
    if (field) {
      const match = alternateEditors(menu, "edit").find((editor) => editor.fields.includes(field));
      if (match) return match.tool;
    }
    if (field !== undefined && !names.has(field)) return;
    if (Object.hasOwn(dedicatedEditFields, menu)) return dedicatedOperations.get(`${menu}/set`);
    return Object.hasOwn(rowEditFields, menu)
      ? "edit_routeros_item"
      : "configure_routeros_settings";
  }
  if (words.includes("get") || words.includes("find")) {
    const selection = lookupSelection(query);
    if (selection) return selection.tool;
  }
  if (words.includes("print")) {
    const selection = printSelection(query);
    if (selection) return selection.tool;
  }
  const menu = menuDefaults.get(words.join(" "));
  if (menu) return menu;
  for (let n = words.length; n >= 1; n--) {
    const match = tableRoutes.get(words.slice(0, n).join(" "));
    if (match) return match;
  }
  if (words[0] === "interface" && ["wireless", "wlan", "wifiwave2"].includes(words[1] ?? "")) {
    words[1] = "wifi";
    if (words[2] === "security-profiles") words[2] = "security";
  }
  const action = words.findIndex((w) =>
    [
      "print",
      "get",
      "find",
      "start",
      "stop",
      "run",
      "monitor",
      "set",
      "add",
      "remove",
      "reset",
      "reset-counters",
      "reset-counters-all",
      "fetch",
      "export",
      "export-certificate",
      "inspect",
    ].includes(w),
  );
  if (action < 0) return undefined;
  if (words[action] === "export" && words.slice(0, action).every((w) => /^[a-z0-9-]+$/.test(w)))
    return "export_section";
  const path = words.slice(0, action + 1).join(" ");
  const args = words.slice(action + 1);
  const where = args.indexOf("where");
  const flags = where < 0 ? args : args.slice(0, where);
  if (
    path === "container print" &&
    flags.includes("count-only") &&
    where >= 0 &&
    args.slice(where + 1).some((arg) => /^\(?file=/.test(arg))
  )
    return "count_container_file_references";
  if (
    flags.includes("count-only") &&
    ((path === "system script print" && args.some((arg) => arg.startsWith("source~"))) ||
      (path === "system scheduler print" && args.some((arg) => arg.startsWith("on-event~"))))
  )
    return "count_script_references";
  const stats = flags.includes("stats") || flags.includes("stats-detail");
  if (path === "interface print" && stats) return "get_interface_stats";
  if (/^ip(?:v6)? firewall (?:filter|mangle|nat|raw) reset-counters(?:-all)?$/.test(path))
    return "reset_firewall_rule_counters";
  if (stats && /^ip(?:v6)? firewall (?:filter|mangle|nat|raw) print$/.test(path))
    return "get_firewall_rule_counters";
  return CLI_TOOLS.get(path);
}

/**
 * Rank the index against `query`, returning the top `limit` tools by score.
 * Deterministic: equal scores keep catalog order. Tools scoring ≤0 are dropped.
 */
export function searchToolIndex(index: ToolSearchIndex, query: string, limit = 8): ScoredTool[] {
  const qRaw = query.trim().toLowerCase();
  const cliTool = cliToolForQuery(query);
  const qList = queryWords(catalogTerms(query), index.df);
  if (qList.length === 0) return [];
  // Two words that the catalog writes as one ("shut down" for `shutdown`,
  // "wire guard" for `wireguard`) count as that one word too.
  const joined = qList
    .slice(1)
    .map((t, i) => qList[i]! + t)
    .filter((t) => index.df.has(t));
  const qOriginal = new Set([...qList, ...joined]);
  const qTokens = expandQuery([...qList, ...joined]);
  for (const t of qList) for (const f of otherNumber(t, index.df)) qTokens.add(f);
  const qUnderscored = qRaw.replace(/\s+/g, "_");

  // A query token counts as "in name" if the name has it OR any of its synonyms.
  const nameHasIntent = (entry: IndexedEntry, t: string): boolean =>
    entry.nameTokens.has(t) ||
    own(SYNONYMS, t).some((s) => entry.nameTokens.has(s)) ||
    otherNumber(t, index.df).some((s) => entry.nameTokens.has(s));

  // "removed route", "listing addresses": the verb a tool name starts with. Only
  // the first word: later in a sentence ("what changed since…") it is not an order.
  for (const t of qList.slice(0, 1)) {
    if (index.verbs.has(t)) continue;
    const verb = [
      t.replace(/ing$/, ""),
      t.replace(/ing$/, "e"),
      t.replace(/ed$/, ""),
      t.replace(/d$/, ""),
    ].find((f) => f !== t && index.verbs.has(f));
    if (verb) for (const v of expandQuery([verb])) qTokens.add(v);
  }
  const verbless =
    qList.length <= 3 &&
    ![...qTokens].some((t) => Object.hasOwn(SYNONYMS, t) || index.verbs.has(t));

  // Exclude the leading action. "get NAT" says less than "NAT rule".
  const subjects = index.verbs.has(qList[0]!) ? qList.slice(1) : qList;
  const pairs = new Set(subjects.slice(1).map((token, i) => `_${subjects[i]}_${token}_`));
  // Plural inventory requests favor the collection over a single record.
  const plurals = qList.filter(
    (t) =>
      t.endsWith("s") &&
      (index.df.has(t.slice(0, -1)) || (index.df.has(t.slice(0, -2)) && t.endsWith("es"))),
  );
  const collection = plurals.length > 0 && (qList.includes("list") || qList.includes("show"));
  const scored = index.entries.map((entry, i) => {
    let s = 0;
    for (const t of qTokens) {
      const weight =
        (entry.nameTokens.has(t) ? FIELD_WEIGHT.name : 0) +
        (entry.titleTokens.has(t) ? FIELD_WEIGHT.title : 0) +
        (entry.moduleTokens.has(t) ? FIELD_WEIGHT.module : 0) +
        (entry.descTokens.has(t) ? FIELD_WEIGHT.desc : 0);
      if (weight > 0) s += idf(index.df, index.n, t) * weight;
    }

    // Coverage: reward a tool whose NAME contains all (original) query tokens.
    const inName = [...qOriginal].filter((t) => nameHasIntent(entry, t)).length;
    s += (inName / qOriginal.size) * 4;

    // Exact / near-exact tool-name match — the strongest possible signal.
    const name = entry.name.toLowerCase();
    if (qRaw === name || qUnderscored === name) s += 100;
    else if (name.includes(qUnderscored) || qUnderscored.includes(name)) s += 8;

    // Phrase match in the human title.
    if (qRaw.length > 2 && entry.title.toLowerCase().includes(qRaw)) s += 3;

    // Give contiguous technical terms (e.g. "access list") more weight than
    // unrelated matches scattered across a module description.
    if (s && pairs.size) {
      const padded = `_${name}_`;
      let matched = 0;
      for (const pair of pairs) {
        if (padded.includes(pair)) matched++;
        if (matched === 2) break;
      }
      s += matched * FIELD_WEIGHT.name * 2.5;
    }
    if (collection && plurals.some((t) => entry.nameTokens.has(t))) s += FIELD_WEIGHT.name;
    s *= domainFactor(entry, qTokens);
    // A short request with no verb ("fw rules", "users") most often asks to see things.
    if (verbless && /^(?:list|show)_/.test(entry.name)) s *= 1.25;
    if (collection && name.startsWith("list_")) s *= 1.15;
    if (name === cliTool) s += 1000;
    return { entry, s, i };
  });

  return scored
    .filter((r) => r.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, Math.max(1, limit))
    .map((r) => ({
      name: r.entry.name,
      title: r.entry.title,
      description: r.entry.description,
      module: r.entry.module,
      group: r.entry.group,
      params: r.entry.params,
      score: Math.round(r.s * 100) / 100,
    }));
}
