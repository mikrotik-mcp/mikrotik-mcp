/**
 * Worst-case & corner-case unit tests for all 148 tools added across Waves 1–4.
 *
 * Focus areas (prioritized BEFORE happy paths):
 *   1. RouterOS error responses (`failure:`, `bad command name`, `syntax error`, `already have`, `input does not match`).
 *   2. Missing items on `update_*`, `remove_*`, `get_*`, `monitor_*` (count-only = 0, empty detail, unresolved rule ID).
 *   3. No-op `update_*` calls (no mutable fields passed -> returns "No updates specified." without touching the router).
 *   4. Empty outputs on `list_*` / `get_*` (returns clean empty-state message, never crashes or leaks raw empty text).
 *   5. `unset` property clearing and rename (`new_name`) verification queries.
 *   6. Special characters / quoting / injection safety (quotes, spaces, `$`, `;`, `[]`) in names, comments, filters.
 *   7. Edge parameter combinations (e.g. `eoipv6` tunnel_id ignored on `gre6`, `copy_from` failure short-circuits `activate_partition`, invalid rule IDs).
 */
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import type { ToolContext } from "../src/core/context";
import type { ToolModule } from "../src/core/registry";
import { pppoeTools } from "../src/tools/pppoe";
import { bondingTools } from "../src/tools/bonding";
import { vrrpTools } from "../src/tools/vrrp";
import { bridgeFirewallTools } from "../src/tools/bridge-firewall";
import { ipVrfTools } from "../src/tools/ip-vrf";
import { ipDhcpRelayTools } from "../src/tools/ip-dhcp-relay";
import { backToHomeTools } from "../src/tools/back-to-home";
import { emailTools } from "../src/tools/tool-email";
import { userTools } from "../src/tools/users";
import { macvlanTools } from "../src/tools/macvlan";
import { lteTools } from "../src/tools/lte";
import { mplsTools } from "../src/tools/mpls";
import { routingIsisTools } from "../src/tools/routing-isis";
import { ipv6TunnelTools } from "../src/tools/ipv6-tunnels";
import { diagnosticExtrasTools } from "../src/tools/tool-diagnostics-extra";
import { zerotierTools } from "../src/tools/zerotier";
import { ipStorageServicesTools } from "../src/tools/ip-storage-services";
import { hardwarePartitionsTools } from "../src/tools/hardware-partitions";
import { iotTelemetryTools } from "../src/tools/iot-telemetry";
import { enterprisePackagesTools } from "../src/tools/enterprise-packages";
import { specialtyHardwareTools } from "../src/tools/specialty-hardware";
import { firewallRawTools } from "../src/tools/firewall-raw";
import { ipSettingsTools } from "../src/tools/ip-settings";
import { tunnelTools } from "../src/tools/tunnels";
import { ipAddressTools } from "../src/tools/ip-address";
import { pppTools } from "../src/tools/ppp";
import { schedulerTools } from "../src/tools/scheduler";

const command = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));

const ctx: ToolContext = { device: "fixture", info: vi.fn(), error: vi.fn() };

function getTool(mod: ToolModule, name: string) {
  const t = mod.find((item) => item.name === name);
  if (!t) throw new Error(`Tool ${name} not found`);
  return t;
}

beforeEach(() => {
  command.mockReset();
  command.mockResolvedValue("");
});

// ── 1. Generic corner-case matrix for all Wave 4 list/get tools (empty output & package missing) ──
describe("Worst-case: empty outputs and uninstalled-package errors across all list/get tools", () => {
  const readTools: Array<[ToolModule, string, Record<string, unknown>?]> = [
    [pppoeTools, "list_pppoe_clients"],
    [pppoeTools, "list_pppoe_servers"],
    [bondingTools, "list_bonding_interfaces"],
    [vrrpTools, "list_vrrp_interfaces"],
    [bridgeFirewallTools, "list_bridge_filter_rules"],
    [bridgeFirewallTools, "list_bridge_nat_rules"],
    [bridgeFirewallTools, "list_bridge_mdb"],
    [ipVrfTools, "list_ip_vrfs"],
    [ipDhcpRelayTools, "list_ip_dhcp_relays"],
    [backToHomeTools, "list_back_to_home_users", { include_vpn_status: false }],
    [backToHomeTools, "list_back_to_home_users", { include_vpn_status: true }],
    [emailTools, "get_email_settings"],
    [userTools, "get_user_aaa"],
    [macvlanTools, "list_macvlan_interfaces"],
    [macvlanTools, "get_detect_internet"],
    [lteTools, "list_lte_interfaces"],
    [lteTools, "list_lte_apn_profiles"],
    [mplsTools, "list_mpls_interfaces"],
    [mplsTools, "list_mpls_ldp", { include_neighbors: true }],
    [mplsTools, "get_mpls_forwarding_table", { include_bindings: false }],
    [mplsTools, "get_mpls_forwarding_table", { include_bindings: true }],
    [mplsTools, "list_mpls_traffic_eng"],
    [routingIsisTools, "list_isis_instances", { include_lsp: true }],
    [routingIsisTools, "get_routing_stats"],
    [ipv6TunnelTools, "list_ipv6_tunnels"],
    [diagnosticExtrasTools, "list_sigwatch"],
    [zerotierTools, "list_zerotier", { include_peers: true }],
    [zerotierTools, "list_zerotier_controller"],
    [ipStorageServicesTools, "get_smb_settings"],
    [ipStorageServicesTools, "list_tftp_rules"],
    [ipStorageServicesTools, "get_media_settings"],
    [hardwarePartitionsTools, "list_partitions"],
    [hardwarePartitionsTools, "get_system_hardware_resources", { section: "all" }],
    [iotTelemetryTools, "list_iot_mqtt_brokers"],
    [iotTelemetryTools, "get_iot_status"],
    [iotTelemetryTools, "list_lora", { include_traffic: true }],
    [iotTelemetryTools, "get_system_gps"],
    [iotTelemetryTools, "list_system_ups"],
    [enterprisePackagesTools, "get_dude_status"],
    [enterprisePackagesTools, "get_tr069_client"],
    [enterprisePackagesTools, "list_calea_rules"],
    [specialtyHardwareTools, "list_w60g_interfaces"],
    [specialtyHardwareTools, "list_mesh_interfaces"],
    [specialtyHardwareTools, "list_serial_ppp"],
    [specialtyHardwareTools, "get_system_lcd"],
    [specialtyHardwareTools, "list_special_logins"],
    [specialtyHardwareTools, "list_ip_packing"],
  ];

  test.each(readTools)("$1 handles empty router output cleanly", async (mod, name, args) => {
    command.mockResolvedValue("   \r\n  ");
    const out = await getTool(mod, name).handler((args ?? {}) as never, ctx);
    expect(typeof out).toBe("string");
    expect((out as string).trim().length).toBeGreaterThan(0);
    expect(out).not.toContain("undefined");
  });
});

// ── 2. No-op updates: MUST NOT touch the router when no fields are provided ──
describe("Corner-case: no-op update_* tools short-circuit without SSH calls", () => {
  const noOpUpdates: Array<[ToolModule, string, Record<string, unknown>]> = [
    [pppoeTools, "update_pppoe_client", { name: "wan" }],
    [pppoeTools, "update_pppoe_server", { service_name: "isp" }],
    [bondingTools, "update_bonding_interface", { name: "bond1" }],
    [vrrpTools, "update_vrrp_interface", { name: "vrrp1" }],
    [ipVrfTools, "update_ip_vrf", { name: "vrf1" }],
    [ipDhcpRelayTools, "update_ip_dhcp_relay", { name: "relay1" }],
    [backToHomeTools, "update_back_to_home_user", { name: "phone" }],
    [emailTools, "update_email_settings", {}],
    [userTools, "update_user_aaa", {}],
    [macvlanTools, "update_macvlan_interface", { name: "mvlan1" }],
    [macvlanTools, "update_detect_internet", {}],
    [lteTools, "update_lte_interface", { name: "lte1" }],
    [mplsTools, "update_mpls_settings", {}],
    [routingIsisTools, "update_isis_instance", { name: "isis1" }],
    [ipv6TunnelTools, "update_ipv6_tunnel", { type: "gre6", name: "gre6-1" }],
    [zerotierTools, "update_zerotier_instance", { name: "zt1" }],
    [zerotierTools, "update_zerotier_interface", { name: "zerotier1" }],
    [ipStorageServicesTools, "update_smb_settings", {}],
    [ipStorageServicesTools, "update_media_settings", {}],
    [iotTelemetryTools, "update_system_gps", {}],
    [enterprisePackagesTools, "update_dude_settings", {}],
    [enterprisePackagesTools, "update_tr069_client", {}],
    [specialtyHardwareTools, "update_system_lcd", {}],
    [ipSettingsTools, "update_ip_settings", {}],
    [ipSettingsTools, "update_connection_tracking_settings", {}],
    [tunnelTools, "update_ipip_tunnel", { name: "ipip1" }],
    [tunnelTools, "update_eoip_tunnel", { name: "eoip1" }],
    [tunnelTools, "update_vxlan_tunnel", { name: "vxlan1" }],
    [pppTools, "update_ppp_aaa", {}],
  ];

  test.each(noOpUpdates)(
    "$1 returns 'No updates specified.' with 0 router calls",
    async (mod, name, args) => {
      const out = await getTool(mod, name).handler(args as never, ctx);
      expect(out).toBe("No updates specified.");
      expect(command).not.toHaveBeenCalled();
    },
  );
});

// ── 3. Missing item on remove_* (count-only === "0") MUST NOT execute remove ──
describe("Worst-case: remove_* on non-existent item aborts before calling remove", () => {
  const removeTools: Array<[ToolModule, string, Record<string, unknown>]> = [
    [pppoeTools, "remove_pppoe_client", { name: "ghost" }],
    [pppoeTools, "remove_pppoe_server", { service_name: "ghost" }],
    [bondingTools, "remove_bonding_interface", { name: "ghost" }],
    [vrrpTools, "remove_vrrp_interface", { name: "ghost" }],
    [ipVrfTools, "remove_ip_vrf", { name: "ghost" }],
    [ipDhcpRelayTools, "remove_ip_dhcp_relay", { name: "ghost" }],
    [backToHomeTools, "remove_back_to_home_user", { name: "ghost" }],
    [macvlanTools, "remove_macvlan_interface", { name: "ghost" }],
    [lteTools, "remove_lte_apn_profile", { name: "ghost" }],
    [mplsTools, "remove_mpls_interface", { interface: "ether99" }],
    [routingIsisTools, "remove_isis_instance", { name: "ghost" }],
    [ipv6TunnelTools, "remove_ipv6_tunnel", { type: "eoipv6", name: "ghost" }],
    [diagnosticExtrasTools, "remove_sigwatch", { name: "ghost" }],
    [zerotierTools, "remove_zerotier_interface", { name: "ghost" }],
    [ipStorageServicesTools, "remove_smb_share", { name: "ghost" }],
    [iotTelemetryTools, "remove_system_ups", { name: "ghost" }],
    [specialtyHardwareTools, "remove_special_login", { user: "ghost" }],
  ];

  test.each(removeTools)(
    "$1 returns 'not found' and never calls remove",
    async (mod, name, args) => {
      command.mockResolvedValueOnce(name === "remove_special_login" ? "" : "0\n");
      const out = await getTool(mod, name).handler(args as never, ctx);
      expect(String(out).toLowerCase()).toContain("not found");
      expect(command).toHaveBeenCalledTimes(1);
      expect(command.mock.calls[0]?.[0]).toContain(
        name === "remove_mpls_interface"
          ? "mpls interface find where"
          : name === "remove_bonding_interface"
            ? "bonding find where name=ghost"
            : name === "remove_ip_dhcp_relay"
              ? "/ip dhcp-relay find where name=ghost"
              : name === "remove_pppoe_server"
                ? "pppoe-server server find where service-name="
                : name === "remove_back_to_home_user"
                  ? "back-to-home-user find where name=ghost"
                  : name === "remove_special_login"
                    ? "special-login find where user=ghost"
                    : "count-only",
      );
    },
  );
});

// ── 4. RouterOS failure propagation on create_* / add_* / update_* / remove_* ──
describe("Worst-case: RouterOS error strings surface as explicit failures", () => {
  test("create/add tools propagate RouterOS failure without claiming success", async () => {
    const cases: Array<[ToolModule, string, Record<string, unknown>]> = [
      [
        pppoeTools,
        "create_pppoe_client",
        {
          name: "dup",
          interface: "ether1",
          user: "u",
          password: "p",
          add_default_route: true,
          use_peer_dns: true,
          disabled: false,
        },
      ],
      [
        bondingTools,
        "create_bonding_interface",
        { name: "dup", slaves: "ether1", mode: "802.3ad", disabled: false },
      ],
      [
        vrrpTools,
        "create_vrrp_interface",
        {
          name: "dup",
          interface: "bridge",
          vrid: 1,
          priority: 100,
          preemption_mode: true,
          disabled: false,
        },
      ],
      [ipVrfTools, "create_ip_vrf", { name: "dup", interfaces: "ether2", disabled: false }],
      [
        ipDhcpRelayTools,
        "add_ip_dhcp_relay",
        { name: "dup", interface: "bridge", dhcp_server: "192.0.2.1", disabled: false },
      ],
      [backToHomeTools, "add_back_to_home_user", { name: "dup", allow_lan: true, disabled: false }],
      [
        macvlanTools,
        "create_macvlan_interface",
        { name: "dup", interface: "ether1", mode: "private", disabled: false },
      ],
      [
        lteTools,
        "create_lte_apn_profile",
        { name: "dup", apn: "internet", add_default_route: true, use_peer_dns: true },
      ],
      [mplsTools, "add_mpls_interface", { interface: "ether1", mpls_mtu: 1508, disabled: false }],
      [
        mplsTools,
        "create_mpls_ldp_instance",
        { lsr_id: "10.0.0.1", transport_addresses: "10.0.0.1", af: "ip", disabled: false },
      ],
      [
        mplsTools,
        "add_mpls_ldp_interface",
        { interface: "ether1", accept_dynamic_neighbors: true, disabled: false },
      ],
      [
        routingIsisTools,
        "create_isis_instance",
        { name: "dup", system_id: "1921.6800.1001", areas: "49.0001", disabled: false },
      ],
      [
        routingIsisTools,
        "add_isis_interface_template",
        { instance: "isis1", interfaces: "ether1", levels: "l1", passive: false, disabled: false },
      ],
      [ipv6TunnelTools, "create_ipv6_tunnel", { type: "6to4", name: "dup", disabled: false }],
      [
        diagnosticExtrasTools,
        "add_sigwatch",
        { name: "dup", port: "serial0", signal: "dtr", state: "on", disabled: false },
      ],
      [
        zerotierTools,
        "add_zerotier_interface",
        {
          name: "dup",
          instance: "zt1",
          network: "8056c2e21c000001",
          allow_managed: true,
          disabled: false,
        },
      ],
      [
        ipStorageServicesTools,
        "add_smb_share",
        { name: "dup", directory: "usb1/share", read_only: false, disabled: false },
      ],
      [
        ipStorageServicesTools,
        "add_tftp_rule",
        {
          req_filename: ".*",
          real_filename: "usb1/a",
          allow: true,
          read_only: true,
          disabled: false,
        },
      ],
      [
        iotTelemetryTools,
        "add_iot_mqtt_broker",
        { name: "dup", address: "10.0.0.1", port: 1883, ssl: false, auto_connect: true },
      ],
      [iotTelemetryTools, "add_system_ups", { name: "dup", port: "usbhid1", disabled: false }],
      [
        specialtyHardwareTools,
        "add_special_login",
        { user: "dup", port: "serial0", disabled: false },
      ],
    ];

    for (const [mod, name, args] of cases) {
      command.mockReset();
      if (name === "add_system_ups")
        command.mockResolvedValueOnce('[{"type":"completion","completion":"usbhid1"}]');
      const checkInstance = name === "add_isis_interface_template";
      const relay = name === "add_ip_dhcp_relay";
      const checkMember =
        relay ||
        name === "create_macvlan_interface" ||
        name === "create_bonding_interface" ||
        name === "create_vrrp_interface";
      const mpls = name === "add_mpls_interface" || name === "add_mpls_ldp_interface";
      if (name === "create_ip_vrf") command.mockResolvedValueOnce('{"*2":"ether2"}');
      if (mpls) command.mockResolvedValueOnce('{"*1":"ether1"}');
      const bond = name === "create_bonding_interface";
      if (checkMember) command.mockResolvedValueOnce(bond ? "*1" : "1");
      if (checkInstance)
        command.mockResolvedValueOnce("1").mockResolvedValueOnce('{"*2":"ether1"}');
      command.mockResolvedValueOnce("failure: already have interface with such name");
      const out = await getTool(mod, name).handler(args as never, ctx);
      expect(out, `${name} must report failure`).toContain(
        name === "add_special_login" || name === "add_system_ups" || checkInstance || bond || mpls
          ? "RouterOS rejected creation"
          : "Failed to",
      );
      if (
        name === "add_back_to_home_user" ||
        name === "add_special_login" ||
        name === "add_system_ups" ||
        checkInstance ||
        mpls ||
        bond ||
        relay
      )
        expect(out).not.toContain("already have");
      else expect(out).toContain("already have");
      expect(command).toHaveBeenCalledTimes(
        checkInstance
          ? 3
          : checkMember || mpls || name === "create_ip_vrf" || name === "add_system_ups"
            ? 2
            : 1,
      ); // No follow-up print on failure
    }
  });

  test("send/action tools propagate RouterOS errors cleanly", async () => {
    command.mockResolvedValueOnce("failure: invalid SMTP server");
    expect(
      await getTool(emailTools, "send_router_email").handler(
        { to: "a@b.com", subject: "s" } as never,
        ctx,
      ),
    ).toContain("Failed to send e-mail");

    command.mockResolvedValueOnce("failure: timeout");
    expect(
      await getTool(diagnosticExtrasTools, "mac_scan").handler(
        { interface: "ether99", duration: "2s" } as never,
        ctx,
      ),
    ).toContain("Failed to run MAC scan");

    command.mockResolvedValueOnce("failure: no route to host");
    expect(
      await getTool(diagnosticExtrasTools, "ping_speed").handler(
        { address: "198.51.100.1", duration: "1s" } as never,
        ctx,
      ),
    ).toContain("Failed to run ping-speed");

    command.mockResolvedValueOnce("failure: TSIG auth failed");
    expect(
      await getTool(diagnosticExtrasTools, "dns_update").handler(
        { dns_server: "1.1.1.1", zone: "ex.com", name: "a", address: "192.0.2.1" } as never,
        ctx,
      ),
    ).toContain("Failed to send DNS update");

    command.mockResolvedValueOnce("failure: broker disconnected");
    expect(
      await getTool(iotTelemetryTools, "publish_iot_mqtt").handler(
        { broker: "b1", topic: "t", message: "m", qos: "1", retain: false } as never,
        ctx,
      ),
    ).toContain("Failed to publish MQTT message");

    command.mockResolvedValueOnce("failure: not enough flash space");
    expect(
      await getTool(hardwarePartitionsTools, "repartition_flash").handler(
        { partitions: 4 } as never,
        ctx,
      ),
    ).toContain("Failed to repartition flash");
  });
});

// ── 5. Specific behavioral corner cases ──
describe("Corner-cases: specialized logic, quoting, unset, renames, and short-circuits", () => {
  test("activate_partition aborts activation when copy_from fails", async () => {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("failure: source partition corrupted");
    const out = await getTool(hardwarePartitionsTools, "activate_partition").handler(
      { name: "part1", copy_from: "part0", confirm_overwrite: "part1" } as never,
      ctx,
    );
    expect(out).toContain("Failed to copy partition");
    expect(command).toHaveBeenCalledTimes(3); // MUST NOT proceed to /partitions activate
  });

  test("ipv6-tunnels only emits tunnel-id for eoipv6, never for gre6/ipipv6/6to4", async () => {
    command.mockResolvedValueOnce("").mockResolvedValueOnce('name="g1"');
    await getTool(ipv6TunnelTools, "create_ipv6_tunnel").handler(
      {
        type: "gre6",
        name: "g1",
        remote_address: "2001:db8::2",
        tunnel_id: 42,
        disabled: false,
      } as never,
      ctx,
    );
    expect(command).not.toHaveBeenCalled();

    command.mockReset();
    command.mockResolvedValueOnce("").mockResolvedValueOnce('name="e1"');
    await getTool(ipv6TunnelTools, "create_ipv6_tunnel").handler(
      {
        type: "eoipv6",
        name: "e1",
        remote_address: "2001:db8::2",
        tunnel_id: 42,
        disabled: false,
      } as never,
      ctx,
    );
    expect(command.mock.calls[0]?.[0]).toContain("tunnel-id=42");
  });

  test("update_* with new_name queries print detail using the NEW name, and reports not found if empty", async () => {
    command.mockResolvedValueOnce("").mockResolvedValueOnce('name="vrf-new"');
    const ok = await getTool(ipVrfTools, "update_ip_vrf").handler(
      { name: "vrf-old", new_name: "vrf-new", unset: ["comment"] } as never,
      ctx,
    );
    expect(ok).toContain("vrf-new");
    expect(command.mock.calls[0]?.[0]).toContain('comment=""');
    expect(command.mock.calls[1]?.[0]).toBe('/ip vrf print detail where name="vrf-new"');

    command.mockReset();
    command.mockResolvedValueOnce("").mockResolvedValueOnce("");
    const missing = await getTool(ipVrfTools, "update_ip_vrf").handler(
      { name: "missing-vrf", disabled: true } as never,
      ctx,
    );
    expect(missing).toContain("not found");
  });

  test("bridge filter & NAT reject malformed or missing rule_id without mutating router", async () => {
    // Non-existent rule ID (count-only = 0)
    command.mockResolvedValueOnce("0");
    const updMissing = await getTool(bridgeFirewallTools, "update_bridge_filter_rule").handler(
      { rule_id: "*999", disabled: true } as never,
      ctx,
    );
    expect(updMissing).toContain("not found");
    expect(command).toHaveBeenCalledTimes(1);

    // Malformed injection attempt in rule_id
    command.mockReset();
    const badId = await getTool(bridgeFirewallTools, "remove_bridge_nat_rule").handler(
      { rule_id: "*1; /system reboot" } as never,
      ctx,
    );
    expect(badId).toContain("not found");
    expect(command).not.toHaveBeenCalled();
  });

  test("firewall-raw IPv4 corner cases: invalid rule_id, no-op update, missing rule", async () => {
    command.mockResolvedValueOnce("0");
    expect(
      await getTool(firewallRawTools, "get_raw_rule").handler({ rule_id: "*99" } as never, ctx),
    ).toContain("not found");

    command.mockReset();
    expect(
      await getTool(firewallRawTools, "remove_raw_rule").handler(
        { rule_id: "invalid; /quit" } as never,
        ctx,
      ),
    ).toContain("not found");
    expect(command).not.toHaveBeenCalled();

    command.mockReset();
    command.mockResolvedValueOnce("1");
    expect(
      await getTool(firewallRawTools, "update_raw_rule").handler({ rule_id: "*1" } as never, ctx),
    ).toBe("No updates specified.");
  });

  test("quoting & escaping of special characters in comments and names", async () => {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce('name="vrrp-quote"');
    await getTool(vrrpTools, "create_vrrp_interface").handler(
      {
        name: "vrrp-quote",
        interface: "bridge",
        vrid: 5,
        priority: 100,
        preemption_mode: true,
        comment: 'branch "A" $100; test',
        disabled: true,
      } as never,
      ctx,
    );
    const sent = String(command.mock.calls[1]?.[0]);
    expect(sent).toContain('comment="branch \\"A\\" \\$100; test"');
    expect(sent).toContain("disabled=yes");
  });

  test("monitor_* tools report clean not-found message on empty output", async () => {
    command.mockResolvedValueOnce("");
    expect(
      await getTool(pppoeTools, "monitor_pppoe_client").handler({ name: "absent" } as never, ctx),
    ).toContain("not found");

    command.mockResolvedValueOnce("");
    expect(
      await getTool(bondingTools, "monitor_bonding_interface").handler(
        { name: "absent" } as never,
        ctx,
      ),
    ).toContain("not found");

    command.mockResolvedValueOnce("");
    expect(
      await getTool(lteTools, "monitor_lte_interface").handler({ name: "lte9" } as never, ctx),
    ).toContain("not found");
  });

  test("update_ip_address & remove_script_environment_var corner cases", async () => {
    // A missing .id must not fall through to a second selector.
    command.mockResolvedValueOnce("");
    expect(
      await getTool(ipAddressTools, "update_ip_address").handler(
        { address_id: "*404", comment: "x" } as never,
        ctx,
      ),
    ).toContain("not found");
    expect(command).toHaveBeenCalledTimes(1);

    command.mockReset();
    command.mockResolvedValueOnce("");
    expect(
      await getTool(schedulerTools, "remove_script_environment").handler(
        { name: "missing_var" } as never,
        ctx,
      ),
    ).toContain("not found");
    expect(command).toHaveBeenCalledTimes(1);
  });
});

test("one-off SMTP auth requires verified TLS and never returns credentials", async () => {
  const send = getTool(emailTools, "send_router_email");
  const args = {
    to: "ops@example.org",
    subject: "test",
    user: "lab",
    password: "sample-secret",
    tls: "starttls",
  };
  const run = (overrides: Record<string, unknown>) =>
    send.handler({ ...args, ...overrides } as never, ctx);
  for (const invalid of [
    { password: undefined },
    { user: undefined },
    { tls: "no" },
    { certificate_verification: "no" },
  ]) {
    expect(await run(invalid)).toMatch(/^Error/);
  }
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("failure: sample-secret")
    .mockRejectedValueOnce(new Error("sample-secret"))
    .mockResolvedValueOnce("sample-secret");
  expect(await run({})).not.toContain("sample-secret");
  expect(command.mock.calls[0]?.[0]).toContain(
    "tls=starttls certificate-verification=yes user=lab password=sample-secret",
  );
  expect(await run({})).toContain("unconfirmed");
  expect(await run({ certificate_verification: "yes-without-crl" })).not.toContain("sample-secret");
  expect(command.mock.calls[2]?.[0]).toContain("certificate-verification=yes-without-crl");
  command.mockResolvedValueOnce("server: smtp.example.org\n password: sample-secret");
  expect(await getTool(emailTools, "get_email_settings").handler({} as never, ctx)).not.toContain(
    "sample-secret",
  );
});
