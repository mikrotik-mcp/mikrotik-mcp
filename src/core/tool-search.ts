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
  alternateEditor,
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
  defaultScripts,
  menuPrintModes,
  printSelectors,
  filterById,
  valueSourceMenus,
  validId,
  tableOrder,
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
  ["container find", "get_container"],
  ["container get", "get_container"],
  ["container add", "add_container"],
  ["container remove", "remove_container"],
  ["container start", "start_container"],
  ["container stop", "stop_container"],
  ["container mounts print", "list_container_mounts"],
  ["file print", "list_files"],
  ["file find", "list_files"],
  ["file remove", "remove_file"],
  ["interface veth print", "list_veth_interfaces"],
  ["disk print", "list_disks"],
  ["disk get", "get_disk"],
  ["ip address print", "list_ip_addresses"],
  ["ip firewall address-list print", "list_address_lists"],
  ["ip firewall address-list add", "add_address_list_entry"],
  ["ip firewall address-list remove", "remove_address_list_entry"],
  ["ppp active print", "get_ppp_active"],
  ["ppp active get", "get_ppp_active"],
  ["ppp active find", "get_ppp_active"],
  ["user-manager session print", "list_user_manager_sessions"],
  ["user-manager session find", "list_user_manager_sessions"],
  ["user-manager session get", "list_user_manager_sessions"],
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
  ["system script find", "list_scripts"],
  ["system script get", "get_script"],
  ["system script add", "add_script"],
  ["system script remove", "remove_script"],
  ["system script run", "run_script"],
  ["system script environment print", "list_script_environment"],
  ["system script environment get", "list_script_environment"],
  ["system script environment remove", "remove_script_environment"],
  ["system scheduler print", "list_schedulers"],
  ["system scheduler get", "get_scheduler"],
  ["system scheduler add", "create_scheduler"],
  ["system scheduler remove", "remove_scheduler"],
  ["interface reset-counters", "reset_interface_counters"],
  ["file add", "create_router_file"],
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
  ["ip dhcp-server network print", "list_dhcp_networks"],
  ["tool fetch", "fetch_from_router"],
  ["certificate export-certificate", "export_certificate"],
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
tableRoutes.set("system logging action clear", "reset_diagnostic_log_fixture");
tableRoutes.set("iot lora send", "test_lora_lab_transmitter");
tableRoutes.set("ip hotspot active login", "redeem_hotspot_voucher");
tableRoutes.set("iot bluetooth decode-ad", "decode_bluetooth_sensor_sample");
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
tableRoutes.set("interface wireless align test-audio", "test_wireless_alignment_audio");
tableRoutes.set("certificate scep-server otp generate", "manage_local_certificate_access");
tableRoutes.set("certificate card-reinstall", "manage_local_certificate_access");
tableRoutes.set("certificate card-verify", "manage_local_certificate_access");
tableRoutes.set("ip cloud back-to-home-user show-client-config", "save_back_to_home_profile");
tableRoutes.set("interface w60g reset-configuration", "maintain_routerboard_state");
tableRoutes.set("interface ethernet switch unicast-fdb flush", "maintain_routerboard_state");
tableRoutes.set("partitions save-config-to", "maintain_routerboard_state");
tableRoutes.set("partitions restore-config-from", "maintain_routerboard_state");
tableRoutes.set("interface w60g scan", "check_local_link_health");
tableRoutes.set("interface pppoe-client scan", "check_local_link_health");
tableRoutes.set("tool romon discover", "check_local_link_health");
tableRoutes.set("routing filter test-as-path-regexp", "review_routing_filter");
tableRoutes.set("routing filter filter-wizard", "review_routing_filter");
tableRoutes.set("snmp send-trap", "check_snmp_health");
tableRoutes.set("tool snmp-walk", "check_snmp_health");
tableRoutes.set("tool snmp-get", "check_snmp_health");
tableRoutes.set("ip hotspot host make-binding", "apply_routeros_row_operation");
tableRoutes.set("system resource hardware authorize", "apply_routeros_row_operation");
tableRoutes.set("system license renew", "manage_chr_license");
tableRoutes.set("system license generate-new-id", "manage_chr_license");
tableRoutes.set("system serial-terminal", "use_serial_terminal");
tableRoutes.set("task add", "add_routeros_task");
tableRoutes.set("routing nexthop dump-dot", "run_routeros_health_check");
tableRoutes.set("system sup-output", "run_routeros_health_check");
tableRoutes.set("system check-disk", "run_routeros_health_check");
tableRoutes.set("system check-installation", "run_routeros_health_check");
tableRoutes.set("disk scan", "run_routeros_health_check");
tableRoutes.set("app setup", "prepare_routeros_app");
tableRoutes.set("interface lte esim esim-id", "inspect_lte_modem");
tableRoutes.set("interface lte at-chat", "inspect_lte_modem");
tableRoutes.set("interface ppp-client at-chat", "inspect_lte_modem");
tableRoutes.set("redo", "apply_routeros_history_step");
tableRoutes.set("undo", "apply_routeros_history_step");
tableRoutes.set("system keymat-provider qkd-get-key-with-ids", "check_qkd_provider");
tableRoutes.set("system keymat-provider qkd-get-key", "check_qkd_provider");
tableRoutes.set("system keymat-provider qkd-get-status", "check_qkd_provider");
tableRoutes.set(
  "interface ovpn-server server export-client-configuration",
  "transfer_local_vpn_profile",
);
tableRoutes.set("interface ovpn-client import-ovpn-configuration", "transfer_local_vpn_profile");
tableRoutes.set("interface wireguard peers show-client-config", "transfer_local_vpn_profile");
tableRoutes.set("interface wireguard wg-import", "transfer_local_vpn_profile");
tableRoutes.set("interface wireguard wg-export", "transfer_local_vpn_profile");
tableRoutes.set("user ssh-keys private import", "maintain_router_user");
tableRoutes.set("user expire-password", "maintain_router_user");
tableRoutes.set("ip ipsec key psk generate", "manage_ipsec_key_material");
tableRoutes.set("ip ipsec key rsa import", "manage_ipsec_key_material");
tableRoutes.set("ip ipsec key rsa export-pub-key", "manage_ipsec_key_material");
tableRoutes.set("ip ipsec key rsa generate-key", "manage_ipsec_key_material");
tableRoutes.set("interface wireless setup-repeater", "manage_radio_association");
tableRoutes.set("interface wifi roam", "manage_radio_association");
tableRoutes.set("interface wireless wps-client", "manage_radio_association");
tableRoutes.set("interface wireless wps-push-button", "manage_radio_association");
tableRoutes.set("interface wifi wps-client", "manage_radio_association");
tableRoutes.set("interface wifi wps-push-button", "manage_radio_association");
tableRoutes.set("caps-man remote-cap set-identity", "rename_managed_cap");
tableRoutes.set("interface wifi capsman remote-cap set-identity", "rename_managed_cap");
tableRoutes.set("ip dns adlist pause", "pause_routeros_policy");
tableRoutes.set("ip kid-control pause", "pause_routeros_policy");
tableRoutes.set("user-manager database migrate-legacy-db", "transfer_routeros_database");
tableRoutes.set("user-manager database load", "transfer_routeros_database");
tableRoutes.set("dude import-db", "transfer_routeros_database");
tableRoutes.set("dude export-db", "transfer_routeros_database");
tableRoutes.set("system routerboard usb power-reset", "cycle_usb_bus_power");
tableRoutes.set("system resource hardware usb-power-reset", "cycle_usb_bus_power");
tableRoutes.set("interface wireless snooper flat-snoop", "sample_routeros_radio");
tableRoutes.set("interface wifi sniffer", "sample_routeros_radio");
tableRoutes.set("interface ppp-client scan", "sample_routeros_radio");
tableRoutes.set("interface lte scan", "sample_routeros_radio");
tableRoutes.set("caps-man interface scan", "sample_routeros_radio");
tableRoutes.set("interface wireless spectral-scan", "sample_routeros_radio");
tableRoutes.set("interface wireless spectral-history", "sample_routeros_radio");
tableRoutes.set("interface wifi spectral-scan", "sample_routeros_radio");
tableRoutes.set("interface wifi spectral-history", "sample_routeros_radio");
tableRoutes.set("iot bluetooth connections unsubscribe", "manage_bluetooth_peripheral");
tableRoutes.set("iot bluetooth connections subscribe", "manage_bluetooth_peripheral");
tableRoutes.set("iot bluetooth connections write-no-resp", "manage_bluetooth_peripheral");
tableRoutes.set("iot bluetooth connections write", "manage_bluetooth_peripheral");
tableRoutes.set("iot bluetooth connections read", "manage_bluetooth_peripheral");
tableRoutes.set("iot bluetooth connections disconnect", "manage_bluetooth_peripheral");
tableRoutes.set("iot bluetooth connections connect", "manage_bluetooth_peripheral");
tableRoutes.set("iot mqtt unsubscribe", "manage_iot_mqtt_session");
tableRoutes.set("iot mqtt subscribe", "manage_iot_mqtt_session");
tableRoutes.set("iot mqtt disconnect", "manage_iot_mqtt_session");
tableRoutes.set("iot mqtt connect", "manage_iot_mqtt_session");
tableRoutes.set("system ntp monitor-peers", "inspect_routeros_metadata");
tableRoutes.set("iot mqtt subscriptions monitor-data", "inspect_routeros_metadata");
tableRoutes.set("container log print", "inspect_routeros_metadata");
tableRoutes.set("user ssh-keys private print", "inspect_routeros_metadata");
tableRoutes.set("container run", "maintain_container");
tableRoutes.set("file recursive-print", "preview_router_file");
tableRoutes.set("file read", "preview_router_file");
tableRoutes.set("file tail", "preview_router_file");
tableRoutes.set("file head", "preview_router_file");
tableRoutes.set("file copy", "manage_router_file");
for (const view of ["", ...defaultScripts]) {
  const path = view ? `system default-configuration ${view}` : "system default-configuration";
  for (const op of ["get", "print"])
    tableRoutes.set(`${path} ${op}`, "inspect_default_configuration");
}
tableRoutes.set("interface ethernet poe power-cycle", "manage_poe_port");
tableRoutes.set("interface ethernet poe settings set", "configure_poe_settings");
tableRoutes.set("interface ethernet poe set", "manage_poe_port");
tableRoutes.set("routing bgp session dump-saved-advertisements", "manage_bgp_session");
tableRoutes.set("routing bgp session resend", "manage_bgp_session");
tableRoutes.set("routing bgp session refresh", "manage_bgp_session");
tableRoutes.set("routing bgp session clear", "manage_bgp_session");
tableRoutes.set("routing rpki rpki-check", "query_rpki_prefix");
tableRoutes.set("routing rpki rpki-query", "query_rpki_prefix");
tableRoutes.set("container shell", "exec_container_command");
tableRoutes.set("tool sniffer quick", "quick_sniffer");
tableRoutes.set("ip ipsec active-peers kill-connections", "disconnect_all_ipsec_peers");
tableRoutes.set("system package apply-changes", "apply_routeros_package_changes");
tableRoutes.set("system package unschedule", "schedule_routeros_package");
tableRoutes.set("system package uninstall", "schedule_routeros_package");
tableRoutes.set("system package disable", "schedule_routeros_package");
tableRoutes.set("system package enable", "schedule_routeros_package");
tableRoutes.set("interface wireless info default-scan-list", "get_legacy_wireless_info");
tableRoutes.set("interface wireless info scan-list", "get_legacy_wireless_info");
tableRoutes.set("interface wireless info allowed-channels", "get_legacy_wireless_info");
tableRoutes.set("interface wireless info hw-info", "get_legacy_wireless_info");
tableRoutes.set("interface wireless info country-info", "get_legacy_wireless_info");
tableRoutes.set("interface wireless info country-list", "get_legacy_wireless_info");
tableRoutes.set("interface wifi radio reg-info", "get_wifi_radio_reg_info");
tableRoutes.set("ip dhcp-server alert add", "add_dhcp_alert");
function registerMenus(menus: readonly string[], verb: string, tool: string) {
  for (const path of menus) tableRoutes.set(`${path.slice(1).replaceAll("/", " ")} ${verb}`, tool);
}
for (const [menus, verb, tool] of [
  [settingsQueryFields, "get", "read_routeros_settings"],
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
tableRoutes.set("system logging action find", "list_logging_actions");

// A dedicated operation takes precedence over a generic table projection.
for (const [path, tool] of dedicatedOperations)
  tableRoutes.set(path.slice(1).replaceAll("/", " "), tool);

// Recognize only exact conditions the inventory tool can represent. Never drop part of an expression.
export function tableFilters(where: string, allowed: readonly string[]) {
  const tests = where.trim().split(/[ \t]and[ \t]/i, 9);
  if (tests.length > 8) return;
  const filters: { field: string; value: string | boolean }[] = [];
  for (const test of tests) {
    const term = test.trim();
    const flag = /^(!?)([a-z][a-z0-9.-]*)$/.exec(term);
    if (flag && allowed.includes(flag[2]!)) {
      filters.push({ field: flag[2]!, value: !flag[1] });
      continue;
    }
    const pair = /^([a-z0-9.-]+)=(?:"([^"\\$\r\n;]*)"|([A-Za-z0-9_.:@,%*/+-]+))$/.exec(term);
    if (!pair || !allowed.includes(pair[1]!)) return;
    const value = pair[2] ?? pair[3]!;
    if (value.length > 512) return;
    filters.push({ field: pair[1]!, value });
  }
  return filters;
}

/** Only translate a complete print selection. Never discard filters to produce a broader example. */
export function printSelection(
  query: string,
): { tool: string; args: InvocationExample } | undefined {
  const [head, where, extra] = query.trim().split(/[ \t]where[ \t]/i, 3);
  if (extra !== undefined || /[;\r\n]/.test(query)) return;
  const tokens = head!.trim().split(/[ /\t]+/);
  const pos = tokens.findIndex((t) => t.toLowerCase() === "print");
  if (tokens[0] !== "" || pos < 2 || (pos === tokens.length - 1 && where === undefined)) return;
  const menu = `/${tokens.slice(1, pos).join("/").toLowerCase()}`;
  const table = Object.hasOwn(tableQueryFields, menu);
  if (!table && !Object.hasOwn(settingsQueryFields, menu)) return;
  const columns: Readonly<Record<string, string>> = table ? tableQueryFields : settingsQueryFields;
  const args: InvocationExample = { menu };
  const allowed = columns[menu]!.split(",");
  for (const token of tokens.slice(pos + 1)) {
    if (token === "as-value" || token === "without-paging") continue;
    if (token === "config" && valueSourceMenus.has(menu)) args.config = true;
    else if (table && token === "count-only") args.count_only = true;
    else if (table && !args.print_mode && menuPrintModes[menu]?.some((mode) => mode === token))
      args.print_mode = token;
    else if (
      table &&
      !args.entry_type &&
      ["static", "dynamic", "all"].includes(token) &&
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
      const ids = token.slice(5).split(",");
      if (
        ids.length > 100 ||
        ids.some((id) => !validId(menu, id)) ||
        new Set(ids.map((id) => (id.startsWith("**") ? id : id.toUpperCase()))).size !== ids.length
      )
        return;
      args.from = ids;
    } else return;
  }
  if (where !== undefined) {
    if (!table) return;
    const filters = tableFilters(where, allowed);
    if (
      !filters ||
      filters.some(
        ({ field }) =>
          (args.entry_type && field === "dynamic") || (args.chain && field === "chain"),
      )
    )
      return;
    const [only] = filters;
    if (
      filters.length === 1 &&
      only &&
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
        if (menu === "/interface")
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
    args.filters = filters;
  }
  if (Object.keys(args).length === 1) return;
  // Prefer existing hardware and firewall summaries unless the query selects a projection.
  if (
    typeof args.print_mode === "string" &&
    Object.keys(args).length === 2 &&
    (tableRoutes.has(`${menu.slice(1).replaceAll("/", " ")} print ${args.print_mode}`) ||
      menu === "/interface" ||
      menu === "/interface/ethernet" ||
      /^\/ip(?:v6)?\/firewall\//.test(menu))
  )
    return;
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
  if (!q.startsWith("/") || /[;\r\n]/.test(q)) return undefined;
  const words = q.slice(1).split(/[ /\t]+/, 16);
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
    const alternate = alternateEditor(`/${words.slice(0, set).join("/")}`, "set");
    if (
      alternate &&
      words.slice(set + 1).some((w) => alternate.fields.some((field) => w.startsWith(`${field}=`)))
    )
      return alternate.tool;
  }
  const edit = words.indexOf("edit");
  if (edit > 0) {
    const menu = `/${words.slice(0, edit).join("/")}`;
    const names = editorFields.get(menu);
    if (!names) return;
    const field = q.match(/(?:^|\s)value-name=([^\s]*)/)?.[1];
    const alternate = alternateEditor(menu, "edit");
    if (field && alternate?.fields.includes(field)) return alternate.tool;
    if (field !== undefined && !names.has(field)) return;
    if (Object.hasOwn(dedicatedEditFields, menu)) return dedicatedOperations.get(`${menu}/set`);
    return Object.hasOwn(rowEditFields, menu)
      ? "edit_routeros_item"
      : "configure_routeros_settings";
  }
  const get = words.indexOf("get");
  if (
    get > 0 &&
    words
      .slice(get + 1)
      .some((w) => w.startsWith("value-name=") || w === "as-string" || w === "as-string-value")
  ) {
    const path = `/${words.slice(0, get).join("/")}`;
    if (Object.hasOwn(tableQueryFields, path)) return "read_routeros_table";
    if (Object.hasOwn(settingsQueryFields, path)) return "read_routeros_settings";
  }
  const find = words.indexOf("find");
  if (
    find > 0 &&
    words[find + 1] === "where" &&
    Object.hasOwn(tableQueryFields, `/${words.slice(0, find).join("/")}`)
  )
    return "read_routeros_table";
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
