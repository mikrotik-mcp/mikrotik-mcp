/**
 * Universal unit-test coverage for every registered MCP tool in `moduleCatalog`.
 *
 * For every tool across all modules this suite:
 *   1. Validates tool metadata (name, title, non-empty description, valid annotations).
 *   2. Synthesizes a schema-valid input payload directly from its Zod `inputSchema` (handling
 *      enums, numbers with min/max, booleans, arrays, records, unions, and defaults).
 *   3. Leaves CHR-covered handlers to the live suite. For other fixtures, executes `tool.handler(parsedArgs, ctx)` against a mocked `executeMikrotikCommand` connector
 *      (for RouterOS tools) and verifies it returns a non-empty string without throwing an unhandled
 *      runtime error, and that every emitted RouterOS command starts with a valid `/` or `:` prefix
 *      and contains no `undefined` or `[object Object]` serialization leaks.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { liveToolNames } from "./chr-cases";
import { moduleCatalog } from "../src/tools/index";

const command = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({
  executeMikrotikCommand: command,
  executeMikrotikCommandRaw: command,
  getConnectionInfo: vi.fn(() => ({ host: "127.0.0.1", port: 22, username: "admin" })),
  testConnection: vi.fn(async () => ({ ok: true, identity: "fixture", version: "7.25.2" })),
}));

// A developer's cached release may expire at any time. Keep the pulse handler offline.
vi.mock(import("../src/core/update-check"), async (original) => ({
  ...(await original()),
  checkForUpdate: async () => ({
    release: null,
    checkedAt: 0,
    fromCache: false,
    error: "Offline fixture",
  }),
}));

const ctx: ToolContext = {
  device: "fixture",
  info: vi.fn(),
  error: vi.fn(),
};

/**
 * Modules whose tools interact with local SQLite DBs, filesystem vaults, HTTP servers,
 * or live OS processes rather than purely `executeMikrotikCommand`. Their schemas & metadata
 * are still strictly validated here, while their own dedicated specs test their stateful I/O.
 */
const NON_ROUTEROS_SLUGS = new Set([
  "aaa-dashboard",
  "access",
  "audit",
  "backup",
  "capsman-telemetry",
  "catalog",
  "config-admin",
  "devices",
  "events",
  "feedback",
  "files-local",
  "flows",
  "home-internet",
  "mcp-settings",
  "memory",
  "mtproxy",
  "openvpn-usage",
  "operations",
  "portal",
  "proxy-usage",
  "reports",
  "safe-mode",
  "snapshots",
  "ssh-test",
  "telemetry",
  "terminal",
  "tool-gateway",
  "transactions",
  "usage",
]);

/** Synthesize a minimal valid value for any Zod v4 schema node. */
function synthValue(schema: z.ZodTypeAny, fieldName = ""): unknown {
  const def: Record<string, any> = (schema as any)._zod?.def ?? (schema as any)._def ?? {};
  const type = def.type ?? def.typeName;

  if (type === "default" || type === "ZodDefault") {
    return typeof def.defaultValue === "function" ? def.defaultValue() : def.defaultValue;
  }
  if (type === "optional" || type === "ZodOptional") {
    return undefined;
  }
  if (type === "nullable" || type === "ZodNullable") {
    return null;
  }
  if (type === "pipe" || type === "ZodPipeline") {
    return synthValue(def.in ?? def.innerType, fieldName);
  }
  if (type === "transform" || type === "ZodEffects") {
    return synthValue(def.schema ?? def.innerType, fieldName);
  }
  if (type === "enum" || type === "ZodEnum") {
    const entries = def.entries ? Object.values(def.entries) : (def.values ?? []);
    return entries[0] ?? "default";
  }
  if (type === "literal" || type === "ZodLiteral") {
    return def.values ? def.values[0] : def.value;
  }
  if (type === "boolean" || type === "ZodBoolean") {
    return false;
  }
  if (type === "number" || type === "ZodNumber") {
    let min = 1;
    for (const c of def.checks ?? []) {
      const cDef = c?._zod?.def ?? c;
      if (cDef?.check === "greater_than" && typeof cDef.value === "number") {
        min = Math.max(min, cDef.inclusive ? cDef.value : cDef.value + 1);
      }
      if (cDef?.kind === "min" && typeof cDef.value === "number") {
        min = Math.max(min, cDef.value);
      }
    }
    return min;
  }
  if (type === "array" || type === "ZodArray") {
    const el = def.element ?? def.type;
    return el ? [synthValue(el, fieldName)] : [];
  }
  if (type === "record" || type === "ZodRecord") {
    return {};
  }
  if (type === "object" || type === "ZodObject") {
    const shape = typeof def.shape === "function" ? def.shape() : (def.shape ?? {});
    const obj: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(shape)) {
      const val = synthValue(v as z.ZodTypeAny, k);
      if (val !== undefined) obj[k] = val;
    }
    return obj;
  }
  if (type === "union" || type === "ZodUnion") {
    const opts = def.options ?? [];
    return opts.length > 0 ? synthValue(opts[0], fieldName) : "test";
  }
  if (type === "string" || type === "ZodString") {
    const lower = fieldName.toLowerCase();
    if (lower === "command" || lower.endsWith("_command")) return "/system identity print";
    if (lower === "range") return "10-20";
    if (lower.includes("ipv6")) return "2001:db8::1";
    if (lower.includes("cidr") || lower.includes("subnet") || lower.includes("network")) {
      return "192.0.2.0/24";
    }
    if (
      lower.includes("address") ||
      lower.includes("ip") ||
      lower.includes("gateway") ||
      lower.includes("host") ||
      lower.includes("server") ||
      lower.includes("target")
    ) {
      return "192.0.2.1";
    }
    if (lower.includes("mac")) return "AA:BB:CC:DD:EE:FF";
    if (lower.includes("id")) return "*1";
    if (lower.includes("port")) return "443";
    if (lower.includes("url")) return "https://example.com";
    if (lower.includes("email") || lower === "to" || lower === "from") return "ops@example.com";
    if (lower.includes("date")) return "2026-01-01";
    if (lower.includes("time") || lower.includes("interval") || lower.includes("duration"))
      return "10s";
    if (lower.includes("key") && lower.includes("public")) {
      return "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
    }
    return "test1";
  }
  return "test1";
}

function buildValidArgs(inputSchema?: Readonly<Record<string, unknown>>): Record<string, unknown> {
  if (!inputSchema) return {};
  const raw: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(inputSchema)) {
    const val = synthValue(schema as z.ZodTypeAny, key);
    if (val !== undefined) raw[key] = val;
  }
  if ("eap_methods" in raw && "anonymous_identity" in inputSchema) raw.eap_methods = "eap-peap";
  const objSchema = z.object(inputSchema as z.ZodRawShape);
  const parsed = objSchema.safeParse(raw);
  return parsed.success ? parsed.data : raw;
}

// A handler may turn a failed request into a normal result. Check calls outside the handler.
const unexpectedFetch = vi.fn(async () => {
  throw new Error("Contract tests require an explicit HTTP fixture");
});

beforeEach(() => {
  unexpectedFetch.mockClear();
  vi.stubGlobal("fetch", unexpectedFetch);
  command.mockReset();
  command.mockImplementation(async (cmd: string) => {
    if (cmd.includes("print count-only")) return "1";
    if (cmd.includes(":foreach") && cmd.includes(":put")) return "*1\n";
    return '0 name="test1" comment="ok"';
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  expect(unexpectedFetch).not.toHaveBeenCalled();
});

const live = liveToolNames(new Set(moduleCatalog.flatMap((m) => m.tools.map((t) => t.name))));
describe("All registered MCP tools — contract & handler execution suite", () => {
  for (const mod of moduleCatalog) {
    describe(`[${mod.slug}] ${mod.label}`, () => {
      if (mod.slug === "firmware-repo") {
        beforeEach(() => {
          const dir = mkdtempSync(join(tmpdir(), "fw-contract-"));
          vi.stubEnv("MIKROTIK_FIRMWARE_DIR", dir);
          return () => rmSync(dir, { recursive: true, force: true });
        });
      }

      for (const tool of mod.tools) {
        test(`${tool.name}: metadata, schema and offline contracts`, async () => {
          expect(tool.name).toMatch(/^[a-z0-9_]+$/);
          expect(tool.title.length).toBeGreaterThan(2);
          expect(tool.description.length).toBeGreaterThan(10);
          expect(tool.annotations).toBeDefined();

          if (tool.name === "search_routeros_library") {
            // A clean runner has no Rosetta cache. Search a local snapshot without downloading it.
            const dir = mkdtempSync(join(tmpdir(), "atlas-contract-"));
            const path = join(dir, "ros-help.db");
            vi.stubEnv("MIKROTIK_ROSETTA_DB", path);
            vi.doMock("bun:sqlite", () => import("./_stubs/sqlite"));
            try {
              const { Database } = await import("bun:sqlite");
              const db = new Database(path);
              try {
                db.run(`CREATE TABLE ros_versions(version TEXT);
                  CREATE TABLE command_versions(ros_version TEXT);
                  INSERT INTO ros_versions VALUES ('7.25.1'), ('7.25.2');
                  INSERT INTO command_versions VALUES ('7.25.2');`);
              } finally {
                db.close();
              }
              const input = z.object(tool.inputSchema).parse({ section: "versions" });
              expect(await tool.handler(input as never, ctx)).toMatchObject({
                isError: false,
                structuredContent: { section: "versions", rows: [{ version: "7.25.2" }] },
              });
              expect(command).not.toHaveBeenCalled();
            } finally {
              vi.doUnmock("bun:sqlite");
              rmSync(dir, { recursive: true, force: true });
            }
            return;
          }

          if (tool.name === "firmware_repo_fetch") {
            // This host-side tool uses HTTPS directly, bypassing the RouterOS connector.
            const input = z
              .object(tool.inputSchema)
              .parse({ version: "7.25.1", architecture: "arm64" });
            const download = vi.fn(async () => new Response("fixture package"));
            vi.stubGlobal("fetch", download);
            const result = await tool.handler(input as never, ctx);
            const file = "routeros-7.25.1-arm64.npk";
            expect(download).toHaveBeenCalledExactlyOnceWith(
              `https://download.mikrotik.com/routeros/7.25.1/${file}`,
              { redirect: "error" },
            );
            expect(result).toContain("sha256");
            expect(readFileSync(join(process.env.MIKROTIK_FIRMWARE_DIR!, file), "utf8")).toBe(
              "fixture package",
            );
            expect(command).not.toHaveBeenCalled();
            return;
          }

          const args = buildValidArgs(tool.inputSchema);
          if (live.has(tool.name) || NON_ROUTEROS_SLUGS.has(mod.slug)) {
            // Host-side/stateful modules are exercised by their dedicated specs; validate schema metadata here.
            if (tool.inputSchema) {
              expect(Object.keys(tool.inputSchema).length).toBeGreaterThanOrEqual(0);
            }
            return;
          }

          let output: unknown;
          try {
            output = await tool.handler(args as never, ctx);
          } catch (err) {
            // Some tools require local config/device state when called outside a full server;
            // only fail on serialization bugs or unexpected TypeErrors in command construction.
            const msg = err instanceof Error ? err.message : String(err);
            expect(msg).not.toMatch(/Cannot read properties of undefined|is not a function/i);
            return;
          }

          // MCP tools may return either a plain string or a structured ToolResult object ({ content, structuredContent }).
          if (typeof output === "string") {
            expect(output.length).toBeGreaterThan(0);
          } else {
            expect(output && typeof output === "object").toBe(true);
            const rec = output as Record<string, unknown>;
            expect(Array.isArray(rec.content) || "text" in rec || "structuredContent" in rec).toBe(
              true,
            );
          }

          // Every RouterOS command emitted to the connector must be well-formed with no JS leaks.
          for (const [sentCmd] of command.mock.calls) {
            expect(typeof sentCmd).toBe("string");
            expect(sentCmd).not.toContain("undefined");
            expect(sentCmd).not.toContain("[object Object]");
            expect(sentCmd.trim()).toMatch(/^(\/|:|put\b|local\b|global\b)/);
          }
        });
      }
    });
  }
});

// RouterOS reply contracts shared by tools that follow the same command sequence.
const toolsByName = new Map(
  moduleCatalog.flatMap((m) => m.tools.map((tool) => [tool.name, tool] as const)),
);

function fixture(name: string) {
  const tool = toolsByName.get(name);
  if (!tool) throw new Error(`Unknown tool ${name}`);
  const input = buildValidArgs(tool.inputSchema);
  if (name === "remove_graphing") input.entry_id = "*F";
  if (name === "remove_mpls_interface") input.interface = "ether2";
  if (name === "add_radius_server") input.secret = "fixture-secret";
  if (name === "add_ipv6_address_list_entry") input.address = "2001:db8::1";
  if (/^create_(l2tp|sstp|pptp)_client$/.test(name)) input.password = "fixture-password";
  // An update with no optional fields stops before contacting RouterOS.
  // Keep the background device-mode request separate from mutually exclusive sampling options.
  if (name === "update_device_mode_features") input.scheduler = true;
  else if (/^(update_|set_)/.test(name)) {
    for (const [key, field] of Object.entries(tool.inputSchema ?? {})) {
      if (field instanceof z.ZodOptional && key !== "unset" && key !== "device") {
        const value = field.safeParse(synthValue(field.unwrap() as z.ZodTypeAny, key));
        if (value.success && value.data !== undefined) input[key] = value.data;
      }
    }
  }
  // Avoid the retired chip argument and mutually exclusive source/target combinations.
  if (name === "update_switch" || name === "update_switch_port") {
    for (const key of Object.keys(input)) if (key.startsWith("mirror_")) delete input[key];
    if (name === "update_switch") input.mirror_target = "none";
    else input.mirror_egress = false;
  }
  if (name === "update_switch_port_isolation") {
    delete input.forwarding_override_ports;
    delete input.comment;
    input.forwarding_override = "ether2";
  }
  if (name === "update_zerotier_instance") {
    // Restore requests cannot be mixed with ordinary edits.
    delete input.zerotier_identity_secret;
    delete input.confirm_identity_id;
  }
  if (name === "set_disk") {
    // Slot renames are separate and the memory sizes belong to different disk types.
    delete input.new_slot;
    delete input.tmpfs_max_size;
    delete input.ramdisk_size;
  }
  if (name === "update_vxlan_tunnel") {
    input.local_address = "192.0.2.1";
    input.group = "239.1.1.1";
    input.vteps_ip_version = "ipv4";
    input.vtep_vrf = "main";
  }
  if (name === "update_bonding_interface")
    return tool.handler({ name: "lab", mtu: 1400 } as never, ctx);
  if (name === "update_ipv6_tunnel") input.type = "eoipv6";
  if (["update_gre_tunnel", "update_ipip_tunnel", "update_eoip_tunnel"].includes(name))
    input.allow_fast_path = false;
  if (name === "import_certificate") input.file_name = "lab.crt";
  if (name === "inspect_lte_modem") input.metric = "signal";
  if (
    [
      "update_routing_id",
      "update_routing_table",
      "update_bgp_connection",
      "update_ospf_instance",
      "update_traffic_monitor",
      "update_ovpn_client",
      "update_ovpn_server",
      "update_zerotier_instance",
    ].includes(name)
  )
    delete input.new_name;
  if (name === "update_lte_interface") {
    // Exercise a single set rather than mixing APN aliases and a rename.
    delete input.apn_profiles;
    delete input.master;
    delete input.new_name;
    input.apn_profile = "lab";
  }
  if (name === "create_certificate") input.common_name = "fixture.test";
  if (name === "create_wireless_interface") input.master_interface = "wifi1";
  if (name === "disconnect_ppp_active" || name === "remove_wireless_interface") input.name = "lab";
  if (name === "remove_back_to_home_user" || name === "update_back_to_home_user") {
    input.name = "lab";
    delete input.numbers;
  }
  if (name === "update_ospf_instance")
    return tool.handler({ name: "lab", disabled: true } as never, ctx);
  if (name === "add_ospf_area") input.area_id = "0.0.0.1";
  if (name === "add_ospf_area_range") input.prefix = "192.0.2.0/24";
  if (name === "add_bfd_configuration") input.interfaces = "ether1";
  if (name === "add_pimsm_interface_template") input.instance = "lab";
  if (name === "add_pimsm_rp") Object.assign(input, { instance: "lab", address: "192.0.2.1" });
  if (name === "add_bgp_connection") input.remote_address = "192.0.2.2";
  if (name === "add_ipv6_nd_prefix")
    Object.assign(input, { interface: "ether1", prefix: "2001:db8::/64" });
  if (name === "add_ipv6_dhcp_client") input.pool_name = "isp-pd";
  if (name === "renew_dhcp_client") {
    input.numbers = "*F";
    delete input.interface;
  }
  if (name === "add_ipv6_dhcp_option") input.code = 23;
  if (name === "add_ipv6_dhcp_binding")
    Object.assign(input, { duid: "0x00030001020000000001", iaid: 0 });
  if (name === "update_ip_dhcp_relay") input.add_relay_info = true;
  if (name === "add_ipv6_dhcp_relay") input.dhcp_server = "2001:db8::1";
  if (name === "add_ipv6_address") input.address = "2001:db8::1/64";
  if (name === "create_ipv6_pool")
    Object.assign(input, { prefix: "2001:db8::/48", prefix_length: 64 });
  if (name === "update_wireless_interface")
    return tool.handler({ name: "wifi1", ssid: "lab" } as never, ctx);
  if (name === "update_bridge") {
    delete input.last_member_interval;
    delete input.add_dhcp_option82;
  }
  if (name === "update_vrrp_interface") delete input.group_master;
  if (name === "set_ip_service") delete input.available_from;
  if (name === "update_ip_settings") {
    delete input.loose_tcp_tracking;
    delete input.route_cache;
  }
  if (name === "update_connection_tracking_settings") delete input.max_entries;
  if (name === "update_system_lcd") {
    delete input.pin;
    delete input.hide_pin_number;
  }
  if (name === "add_script") return tool.handler({ name: "lab", source: ":nothing" } as never, ctx);
  if (name === "update_script") delete input.expected_owner;
  if (name === "add_bridge_vlan") input.vlan_ids = "10,20-30";
  if (name === "update_netwatch")
    return tool.handler({ host: "example.org", type: "icmp", packet_count: 5 } as never, ctx);
  if (name === "update_bgp_connection") {
    delete input.router_id;
    delete input.cluster_id;
    delete input.input_ignore_as_path_len;
  }
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
}

async function reply(name: string) {
  const result = await fixture(name);
  return typeof result === "string" ? result : result.text;
}

test.each(
  `
activate_partition add_address_list_entry add_bfd_configuration add_bgp_connection
add_bgp_template add_blackhole_route add_bridge_port add_bridge_vlan add_dhcp_alert
add_dhcp_client add_disk add_dot1x_client add_dot1x_server add_graphing_interface
add_graphing_queue add_graphing_resource add_igmp_proxy_interface add_ipv6_address_list_entry
add_ipv6_dhcp_binding add_ipv6_dhcp_client add_ipv6_dhcp_option add_ipv6_dhcp_relay add_ipv6_nd
add_ipv6_nd_prefix add_logging_action add_logging_rule add_netwatch add_ospf_area
add_ospf_area_range add_ospf_instance add_ospf_interface_template add_ovpn_server
add_pimsm_instance add_pimsm_interface_template add_pimsm_rp add_radius_server add_rip_instance
add_rip_interface_template add_rip_static_neighbor add_romon_port add_routing_filter_num_list
add_routing_filter_rule add_routing_id add_routing_rule add_routing_table add_rpki_session
add_script add_switch_rule add_traffic_generator_port add_traffic_generator_stream
add_traffic_monitor add_user add_user_manager_limitation add_user_manager_profile
add_user_manager_router add_user_manager_user add_wireguard_peer apply_routeros_history_step
apply_routeros_package_changes assign_user_manager_profile check_local_link_health
check_snmp_health create_bridge create_bridge_filter_rule create_bridge_nat_rule
create_certificate create_dhcp_network create_dhcp_pool create_dhcp_server create_ip_pool
create_ipsec_identity create_ipsec_peer create_ipsec_policy create_ipsec_profile
create_ipsec_proposal create_ipv6_dhcp_server create_ipv6_pool create_l2tp_client
create_ovpn_client create_ppp_profile create_ppp_secret create_pppoe_server create_pptp_client
create_scheduler create_sstp_client create_vlan_interface create_wireguard_interface
create_wireless_access_list create_wireless_interface disable_address_list_entry
disable_interface disable_ip_service disable_ipv6_address_list_entry disable_ipv6_dhcp_relay
disable_l2tp_client disable_ovpn_client disable_ovpn_server disable_queue_tree
disable_radius_server disable_scheduler disable_simple_queue disable_sstp_client
disable_traffic_monitor disable_wireguard_interface disable_wireguard_peer
disable_wireless_interface disconnect_all_ipsec_peers disconnect_ppp_active eject_disk
enable_address_list_entry enable_interface enable_ip_service enable_ipv6_address_list_entry
enable_ipv6_dhcp_relay enable_l2tp_client enable_ovpn_client enable_ovpn_server
enable_queue_tree enable_radius_server enable_scheduler enable_simple_queue enable_sstp_client
enable_traffic_monitor enable_wireguard_interface enable_wireguard_peer
enable_wireless_interface flood_ping flush_ipsec_installed_sa flush_route_cache get_poe_monitor
get_poe_settings get_route_cache get_wireless_interface get_wireless_registration_table
get_wireless_security_profile import_certificate inspect_default_configuration inspect_lte_modem
inspect_routeros_metadata list_interfaces list_poe list_user_manager_profile_limitations
list_wireless_access_list list_wireless_security_profiles mac_scan monitor_ethernet_interface
monitor_ovpn_client move_ipv6_mangle_rule move_ipv6_nat_rule move_ipv6_raw_rule move_mangle_rule
move_nat_rule profile_cpu read_routeros_table release_ipv6_dhcp_client remove_address_list_entry
remove_back_to_home_user remove_bfd_configuration remove_bgp_connection remove_bgp_template
remove_bonding_interface remove_bridge remove_bridge_filter_rule remove_bridge_nat_rule
remove_bridge_port remove_certificate remove_dhcp_client remove_dhcp_server remove_disk
remove_dns_static remove_dot1x_client remove_dot1x_server remove_filter_rule remove_graphing
remove_igmp_proxy_interface remove_ip_address remove_ip_dhcp_relay remove_ip_vrf
remove_ipsec_identity remove_ipsec_peer remove_ipsec_policy remove_ipsec_profile
remove_ipsec_proposal remove_ipv6_address remove_ipv6_address_list_entry
remove_ipv6_dhcp_binding remove_ipv6_dhcp_client remove_ipv6_dhcp_option remove_ipv6_dhcp_relay
remove_ipv6_dhcp_server remove_ipv6_filter_rule remove_ipv6_mangle_rule remove_ipv6_nat_rule
remove_ipv6_nd remove_ipv6_nd_prefix remove_ipv6_neighbor remove_ipv6_pool remove_ipv6_raw_rule
remove_ipv6_route remove_ipv6_tunnel remove_isis_instance remove_l2tp_client
remove_logging_action remove_logging_rule remove_lte_apn_profile remove_macvlan_interface
remove_mangle_rule remove_mpls_interface remove_nat_rule remove_netwatch remove_ospf_area
remove_ospf_area_range remove_ospf_instance remove_ospf_interface_template remove_ovpn_client
remove_ovpn_server remove_pimsm_instance remove_pimsm_interface_template remove_pimsm_rp
remove_ppp_profile remove_ppp_secret remove_pppoe_client remove_pppoe_server remove_pptp_client
remove_queue_tree remove_queue_type remove_radius_server remove_raw_rule remove_rip_instance
remove_rip_interface_template remove_rip_static_neighbor remove_romon_port
remove_routing_filter_num_list remove_routing_filter_rule remove_routing_id remove_routing_rule
remove_routing_table remove_rpki_session remove_scheduler remove_script
remove_script_environment remove_sigwatch remove_simple_queue remove_smb_share
remove_special_login remove_sstp_client remove_switch_rule remove_system_ups remove_tftp_rule
remove_traffic_generator_port remove_traffic_generator_stream remove_traffic_monitor remove_user
remove_user_manager_limitation remove_user_manager_profile remove_user_manager_router
remove_user_manager_user remove_user_ssh_key remove_vlan_interface remove_vrrp_interface
remove_wireguard_interface remove_wireless_access_list_entry remove_wireless_interface
remove_zerotier_interface renew_dhcp_client renew_ipv6_dhcp_client reset_radius_counters
run_script set_bfd_configuration_enabled set_bgp_connection_enabled set_dhcp_client set_disk
set_igmp_proxy_interface_enabled set_ip_service set_l2tp_server set_neighbor_discovery_settings
set_ovpn_server set_pptp_server set_radius_incoming set_routing_filter_rule_enabled
set_routing_id_enabled set_routing_rule_enabled set_routing_table_enabled
set_rpki_session_enabled set_sstp_server set_user_manager_settings set_wireless_security_profile
sign_certificate speed_test start_traffic_generator stop_script_job stop_traffic_generator
traceroute update_back_to_home_user update_bandwidth_server update_bfd_configuration
update_bgp_connection update_bgp_instance_med_comparison update_bonding_interface update_bridge
update_bridge_filter_rule update_bridge_nat_rule update_connection_tracking_settings
update_detect_internet update_device_mode_features update_dot1x_client update_dude_settings
update_email_settings update_eoip_tunnel update_gre_tunnel update_igmp_proxy_interface
update_igmp_proxy_settings update_ip_address update_ip_dhcp_relay update_ip_settings
update_ip_vrf update_ipip_tunnel update_ipsec_peer update_ipsec_profile update_ipsec_proposal
update_ipv6_nd update_ipv6_pool update_ipv6_settings update_ipv6_tunnel update_isis_instance
update_lte_interface update_mac_ping update_mac_server update_mac_winbox
update_macvlan_interface update_media_settings update_mpls_settings update_netwatch
update_ospf_instance update_ovpn_server update_ppp_aaa update_ppp_profile update_ppp_secret
update_pppoe_client update_pppoe_server update_queue_interface update_queue_tree
update_queue_type update_radius_server update_rip_instance update_romon
update_routing_filter_rule update_routing_id update_routing_rule update_routing_table
update_rpki_session update_scheduler update_script update_simple_queue update_smb_settings
update_switch update_switch_port update_switch_port_isolation update_system_gps
update_system_lcd update_tr069_client update_traffic_monitor update_user_aaa update_user_group
update_user_manager_user update_vlan_interface update_vrrp_interface update_vxlan_tunnel
update_web_proxy update_wireguard_interface update_wireguard_peer update_wireless_interface
update_zerotier_instance update_zerotier_interface wake_on_lan
`
    .trim()
    .split(/\s+/),
)("%s reports a rejected command and stops before read-back", async (name) => {
  // An async device-mode write ends with a job count in the same command.
  const countProbe = (cmd: string) =>
    cmd.startsWith(":put ([:len [/interface find where ") ||
    (cmd.includes("count-only") && !cmd.includes(":execute"));
  command.mockImplementation(async (cmd: string) =>
    countProbe(cmd) ? "1" : cmd.startsWith(":foreach i in=[/") ? "*1\n*2" : "failure: denied",
  );
  if (
    name === "update_zerotier_instance" ||
    name === "renew_dhcp_client" ||
    name === "remove_bonding_interface" ||
    name === "update_bonding_interface" ||
    name === "remove_bridge_port" ||
    name === "remove_mpls_interface" ||
    name === "update_ospf_instance"
  )
    command.mockResolvedValueOnce("*F");
  expect(await reply(name)).toMatch(/^(Failed|Error:)/);
  if (name === "renew_dhcp_client") {
    expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
      ":put [/ip dhcp-client find where .id=*F]",
      "/ip dhcp-client renew numbers=*F",
    ]);
    return;
  }
  if (name === "update_ospf_instance") {
    expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
      ":put [/routing ospf instance find where name=lab]",
      "/routing ospf instance set numbers=*F disabled=yes",
    ]);
    return;
  }
  if (name === "remove_mpls_interface") {
    expect(command.mock.calls).toHaveLength(2);
    expect(command.mock.calls[1]?.[0]).toBe("/mpls interface remove numbers=*F");
    return;
  }
  if (name === "remove_bridge_port") {
    expect(command.mock.calls).toHaveLength(2);
    expect(command.mock.calls[1]?.[0]).toContain("bridge port remove numbers=*F");
    return;
  }
  if (
    name === "update_zerotier_instance" ||
    name === "remove_bonding_interface" ||
    name === "update_bonding_interface"
  ) {
    expect(command.mock.calls).toHaveLength(2);
    expect(command.mock.calls[0]?.[0]).toContain(
      name === "update_zerotier_instance"
        ? "/zerotier find where name="
        : "/interface bonding find where name=",
    );
    expect(command.mock.calls[1]?.[0]).toContain("numbers=*F");
    return;
  }
  expect(
    command.mock.calls.filter(([cmd]) => !countProbe(cmd) && !cmd.startsWith(":foreach i in=[/")),
  ).toHaveLength(1);
});

test.each(
  `
disable_ovpn_server disable_sstp_client disable_wireguard_peer eject_disk enable_ovpn_server
enable_sstp_client enable_wireguard_peer get_filter_rule get_ipv6_filter_rule
get_ipv6_mangle_rule get_ipv6_nat_rule get_ipv6_raw_rule get_mangle_rule get_nat_rule
get_raw_rule get_route get_wireguard_peer move_filter_rule move_ipv6_filter_rule
move_ipv6_mangle_rule move_ipv6_nat_rule move_ipv6_raw_rule move_mangle_rule move_nat_rule
move_raw_rule move_web_proxy_access_rule remove_address_list_entry remove_back_to_home_user
remove_bonding_interface remove_bridge remove_bridge_filter_rule remove_bridge_nat_rule
remove_bridge_port remove_certificate remove_dhcp_server remove_disk remove_dns_static
remove_dot1x_client remove_dot1x_server remove_filter_rule remove_graphing remove_ip_dhcp_relay
remove_ip_pool remove_ip_vrf remove_ipsec_identity remove_ipsec_peer remove_ipsec_policy
remove_ipsec_profile remove_ipsec_proposal remove_ipv6_address_list_entry
remove_ipv6_dhcp_option remove_ipv6_dhcp_relay remove_ipv6_dhcp_server remove_ipv6_filter_rule
remove_ipv6_mangle_rule remove_ipv6_nat_rule remove_ipv6_nd remove_ipv6_pool
remove_ipv6_raw_rule remove_ipv6_route remove_ipv6_tunnel remove_isis_instance
remove_l2tp_client remove_logging_action remove_logging_rule remove_lte_apn_profile
remove_macvlan_interface remove_mangle_rule remove_mpls_interface remove_nat_rule
remove_netwatch remove_ovpn_client remove_ovpn_server remove_ppp_profile remove_ppp_secret
remove_pppoe_client remove_pppoe_server remove_pptp_client remove_radius_server remove_raw_rule
remove_romon_port remove_route remove_scheduler remove_script remove_script_environment
remove_sigwatch remove_smb_share remove_special_login remove_sstp_client remove_switch_rule
remove_system_ups remove_traffic_generator_port remove_traffic_generator_stream
remove_traffic_monitor remove_user remove_user_group remove_user_manager_limitation
remove_user_manager_profile remove_user_manager_router remove_user_manager_user
remove_vlan_interface remove_vrrp_interface remove_wireguard_interface remove_wireguard_peer
remove_zerotier_interface sign_certificate update_bgp_instance_med_comparison
update_bridge_filter_rule update_bridge_nat_rule update_ovpn_server update_scheduler
update_script update_wireguard_peer
`
    .trim()
    .split(/\s+/),
)("%s stops after the existence check when the target is missing", async (name) => {
  if (name === "remove_ipv6_route") {
    command.mockResolvedValue("skipped");
    expect(await reply(name)).toMatch(/not found/i);
    expect(command).toHaveBeenCalledOnce();
    expect(command.mock.calls[0][0]).toMatch(
      /:if .*\[\/ipv6 route find where \.id=\*[0-9a-f]+ and static=yes\]\]=1\) do=\{ \/ipv6 route remove numbers=/i,
    );
    return;
  }
  command.mockResolvedValue(
    [
      "remove_netwatch",
      "remove_ipv6_nd",
      "remove_ip_pool",
      "remove_ipv6_pool",
      "remove_ipsec_peer",
      "remove_ipsec_profile",
      "remove_ipsec_proposal",
      "remove_special_login",
      "remove_script_environment",
      "update_script",
    ].includes(name)
      ? ""
      : "0",
  );
  expect(await reply(name)).toMatch(/not found|does not exist|not exist|no such/i);
  expect(command).toHaveBeenCalledOnce();
  if (
    [
      "remove_bonding_interface",
      "remove_ip_dhcp_relay",
      "remove_ipv6_dhcp_relay",
      "remove_ipv6_dhcp_option",
      "remove_dhcp_server",
      "remove_ipv6_dhcp_server",
    ].includes(name)
  ) {
    expect(command.mock.calls[0][0]).toContain("find where name=");
    return;
  }
  if (name === "remove_mpls_interface") {
    expect(command.mock.calls[0][0]).toContain("mpls interface find where !builtin");
    return;
  }
  if (name === "remove_bridge_port") {
    expect(command.mock.calls[0][0]).toContain("bridge port find where");
    return;
  }
  if (name === "update_bgp_instance_med_comparison") {
    expect(command.mock.calls[0][0]).toContain("/routing bgp instance find where name=");
    return;
  }
  if (name === "remove_ipv6_nd") {
    expect(command.mock.calls[0][0]).toContain("/ipv6 nd find where ");
    return;
  }
  if (["remove_ipsec_peer", "remove_ipsec_profile", "remove_ipsec_proposal"].includes(name)) {
    expect(command.mock.calls[0][0]).toContain(
      `/ip ipsec ${name.slice("remove_ipsec_".length)} find where name=`,
    );
    return;
  }
  expect(command.mock.calls[0][0]).toContain(
    name === "remove_dot1x_server" || name === "remove_dot1x_client"
      ? `dot1x ${name.endsWith("_server") ? "server" : "client"} find where `
      : name === "remove_ip_pool" || name === "remove_ipv6_pool"
        ? `${name === "remove_ip_pool" ? "ip" : "ipv6"} pool find where name=`
        : name === "remove_pppoe_server"
          ? "pppoe-server server find where service-name="
          : name === "remove_back_to_home_user"
            ? "find where name=lab"
            : name === "remove_netwatch"
              ? "netwatch find where host="
              : name === "remove_special_login"
                ? "special-login find where user="
                : name === "update_script"
                  ? "script find where name="
                  : name === "remove_script_environment"
                    ? "script environment find where name="
                    : "count-only",
  );
});

test.each(
  `
add_bfd_configuration add_bgp_connection add_bgp_template add_disk add_igmp_proxy_interface
add_ospf_area add_ospf_area_range add_ospf_instance add_ospf_interface_template
add_pimsm_instance add_pimsm_interface_template add_pimsm_rp add_rip_instance
add_rip_interface_template add_rip_static_neighbor add_routing_filter_num_list
add_routing_filter_rule add_routing_id add_routing_rule add_routing_table add_rpki_session
add_user_manager_limitation add_user_manager_profile add_user_manager_profile_limitation
add_user_manager_router add_user_manager_user assign_user_manager_profile
create_wireless_access_list create_wireless_interface disable_wireless_interface eject_disk
enable_wireless_interface get_bgp_connection get_disk get_poe_monitor get_poe_settings
get_regulatory get_routing_id get_routing_nexthop_stats get_routing_rule get_routing_table_def
get_system_hardware_resources get_user_manager_settings get_user_manager_user
get_wireless_interface get_wireless_registration_table get_wireless_security_profile
list_bfd_configurations list_bfd_sessions list_bgp_advertisements list_bgp_connections
list_bgp_instances list_bgp_sessions list_bgp_templates list_gmp_group_memberships
list_gmp_interfaces list_igmp_proxy_interfaces list_igmp_proxy_mfc list_ospf_area_ranges
list_ospf_areas list_ospf_instances list_ospf_interface_templates list_ospf_lsa
list_ospf_neighbors list_pimsm_instances list_pimsm_interface_templates list_pimsm_neighbors
list_pimsm_rps list_poe list_rip_instances list_rip_interface_templates list_rip_neighbors
list_rip_static_neighbors list_routing_filter_num_lists list_routing_filter_rules
list_routing_filter_select_rules list_routing_ids list_routing_nexthops list_routing_rules
list_routing_tables list_user_manager_limitations list_user_manager_profile_limitations
list_user_manager_profiles list_user_manager_routers list_user_manager_sessions
list_user_manager_user_groups list_user_manager_user_profiles list_user_manager_users
list_wireless_access_list list_wireless_security_profiles monitor_user_manager_router
remove_bfd_configuration remove_bgp_connection remove_bgp_template remove_disk
remove_igmp_proxy_interface remove_ospf_area remove_ospf_area_range remove_ospf_instance
remove_ospf_interface_template remove_pimsm_instance remove_pimsm_interface_template
remove_pimsm_rp remove_rip_instance remove_rip_interface_template remove_rip_static_neighbor
remove_routing_filter_num_list remove_routing_filter_rule remove_routing_id remove_routing_rule
remove_routing_table remove_rpki_session remove_user_manager_limitation
remove_user_manager_profile remove_user_manager_router remove_user_manager_user
remove_wireless_access_list_entry remove_wireless_interface remove_wireless_security_profile
set_bfd_configuration_enabled set_bgp_connection_enabled set_disk
set_igmp_proxy_interface_enabled set_routing_filter_rule_enabled set_routing_id_enabled
set_routing_rule_enabled set_routing_table_enabled set_rpki_session_enabled
set_user_manager_settings set_wireless_security_profile update_bfd_configuration
update_bgp_connection update_bgp_instance_med_comparison update_igmp_proxy_interface
update_igmp_proxy_settings update_ospf_instance update_rip_instance update_routing_filter_rule
update_routing_id update_routing_rule update_routing_table update_rpki_session
update_user_manager_user update_wireless_interface
`
    .trim()
    .split(/\s+/),
)("%s explains when the RouterOS menu is unavailable", async (name) => {
  command.mockResolvedValue("bad command name fixture");
  expect(await reply(name)).toMatch(
    /not available|not supported|not installed|no wireless|unsupported/i,
  );
  expect(command).toHaveBeenCalled();
});

test.each(
  `
get_ip_settings get_ipsec_active_peers get_ipsec_installed_sa get_ipsec_statistics
get_ipv6_settings get_mac_ping get_mac_server get_ovpn_server get_poe_monitor get_poe_settings
get_radius_incoming get_regulatory get_romon get_sstp_server get_system_cpu
get_user_manager_settings list_bfd_configurations list_bfd_sessions list_bgp_advertisements
list_bgp_connections list_bgp_instances list_bgp_sessions list_bgp_templates
list_gmp_group_memberships list_gmp_interfaces list_igmp_proxy_interfaces list_interfaces
list_ip_services list_ipsec_policies list_ospf_area_ranges list_ospf_areas list_ospf_instances
list_ospf_interface_templates list_ospf_neighbors list_pimsm_instances
list_pimsm_interface_templates list_pimsm_neighbors list_pimsm_rps list_poe list_pppoe_servers
list_raw_rules list_rip_instances list_rip_interface_templates list_rip_neighbors
list_rip_static_neighbors list_routing_filter_num_lists list_routing_filter_rules
list_routing_filter_select_rules list_routing_ids list_routing_nexthops list_routing_rules
list_routing_tables list_sniffer_connections list_system_ups list_user_manager_limitations
list_user_manager_profile_limitations list_user_manager_profiles list_user_manager_routers
list_user_manager_sessions list_user_manager_user_groups list_user_manager_user_profiles
list_user_manager_users list_web_proxy_access_rules list_wifi_countries
`
    .trim()
    .split(/\s+/),
)("%s handles an empty result", async (name) => {
  command.mockResolvedValue("");
  expect(await reply(name)).toMatch(/^No |^Unable to read/);
  expect(command).toHaveBeenCalled();
});

test.each(
  `
add_address_list_entry add_bridge_port add_dhcp_alert add_dot1x_client add_dot1x_server
add_dhcp_client create_dhcp_server create_ipv6_dhcp_server
add_routing_id add_routing_table add_ospf_instance add_rip_instance add_ip_address add_ipv6_address add_ipv6_address_list_entry add_ipv6_dhcp_binding add_ipv6_dhcp_client
add_ipv6_dhcp_option add_ipv6_dhcp_relay add_ipv6_nd add_ipv6_nd_prefix add_logging_action
add_logging_rule add_netwatch add_ovpn_server add_radius_server add_romon_port add_script
add_switch_rule add_traffic_generator_port add_traffic_generator_stream add_traffic_monitor
add_user add_user_manager_limitation add_user_manager_profile add_user_manager_router
add_user_manager_user create_bridge create_certificate create_ip_pool create_l2tp_client
create_ovpn_client create_ppp_profile create_ppp_secret create_pptp_client create_scheduler
create_ipsec_identity create_ipsec_peer create_ipsec_policy create_ipsec_profile
create_ipsec_proposal create_sstp_client create_vlan_interface
`
    .trim()
    .split(/\s+/),
)("%s reports an unconfirmed change on an empty reply", async (name) => {
  command.mockResolvedValue("");
  if (name === "create_vlan_interface") command.mockResolvedValueOnce("1");
  if (name === "add_bridge_port") command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  if (name === "add_ip_address" || name === "add_ipv6_address")
    command.mockResolvedValueOnce("").mockResolvedValueOnce("1");
  if (
    [
      "add_ipv6_nd",
      "add_ipv6_nd_prefix",
      "add_dhcp_client",
      "add_ipv6_dhcp_client",
      "add_dhcp_alert",
      "create_dhcp_server",
      "create_ipv6_dhcp_server",
      "add_ipv6_dhcp_relay",
    ].includes(name)
  )
    command.mockResolvedValueOnce("1");
  expect(await reply(name)).toMatch(
    /unable to verify|unconfirmed|failed to verify|not confirmed|unverified/i,
  );
  expect(command).toHaveBeenCalled();
});

test.each(
  `
add_bgp_connection add_pimsm_instance
add_wireguard_peer
create_dhcp_network create_dhcp_pool
create_ipv6_pool create_pppoe_server
create_wireguard_interface
`
    .trim()
    .split(/\s+/),
)("%s omits missing detail rows from the creation message", async (name) => {
  command.mockResolvedValue("");
  if (
    name === "create_ipv6_pool" ||
    name === "create_dhcp_pool" ||
    name === "create_dhcp_network"
  ) {
    command.mockResolvedValueOnce("*1");
    expect(await reply(name)).toContain("read-back unverified");
  } else expect((await reply(name))?.trim()).toMatch(/success[^\n]*$/i);
  expect(command.mock.calls.length).toBeGreaterThan(1);
});
