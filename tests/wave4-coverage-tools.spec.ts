/**
 * Comprehensive unit tests for all Wave 4 RouterOS v7 100%-coverage tool modules:
 * PPPoE, Bonding, VRRP, Bridge Filter/NAT/MDB, IP VRF, IPv4 DHCP Relay, Back to Home,
 * Tool E-mail, User AAA, MACVLAN & Detect-Internet, LTE/5G, MPLS & LDP, IS-IS & Routing Stats,
 * IPv6 Tunnels, Extra Diagnostics, ZeroTier, IP SMB/TFTP/Media, Flash Partitions & Hardware,
 * IoT/LoRa/GPS/UPS, Enterprise Packages (Dude/TR-069/CALEA), and Specialty Hardware.
 */
import { z } from "zod";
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

const command = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));

const ctx: ToolContext = { device: "fixture", info: vi.fn(), error: vi.fn() };

test("ping-speed uses two packet sizes and keeps pair spacing separate from the report interval", async () => {
  const tool = getTool(diagnosticExtrasTools, "ping_speed");
  expect(tool.annotations?.readOnlyHint).not.toBe(true);
  expect(tool.annotations?.openWorldHint).toBe(true);
  const schema = z.object(tool.inputSchema ?? {});
  const address = "192.0.2.1";
  for (const bad of [
    { vrf: "main" },
    { address: "::1" },
    { size: 31 },
    { second_ping_size: 64001 },
    { time_between_pings_ms: 500001 },
    { interval: "0s" },
    { duration: "11s" },
  ])
    expect(schema.safeParse({ address, ...bad }).success).toBe(false);
  const input = schema.parse({
    address,
    size: 64,
    second_ping_size: 512,
    time_between_pings_ms: 300,
    interval: "1s",
  });
  command.mockResolvedValueOnce("average: 8Mbps");
  await tool.handler(input as never, ctx);
  expect(command.mock.calls[0]?.[0]).toBe(
    "/tool ping-speed address=192.0.2.1 duration=5s first-ping-size=64 interval=1s second-ping-size=512 time-between-pings=300ms",
  );
});

function getTool(mod: ToolModule, name: string) {
  const t = mod.find((item) => item.name === name);
  if (!t) throw new Error(`Tool ${name} not found`);
  return t;
}

beforeEach(() => {
  command.mockReset();
  command.mockResolvedValue("");
});

describe("PPPoE tools", () => {
  test("client CRUD and monitor", async () => {
    command.mockResolvedValueOnce("").mockResolvedValueOnce('name="wan-pppoe"');
    const created = await getTool(pppoeTools, "create_pppoe_client").handler(
      {
        name: "wan-pppoe",
        interface: "ether1",
        user: "isp-user",
        password: "secret",
        add_default_route: true,
        use_peer_dns: true,
        disabled: false,
      } as never,
      ctx,
    );
    expect(created).toContain("wan-pppoe");
    expect(command.mock.calls[0]?.[0]).toContain("/interface pppoe-client add");

    command.mockResolvedValueOnce('name="wan-pppoe"');
    expect(
      await getTool(pppoeTools, "list_pppoe_clients").handler({ name_filter: "wan" } as never, ctx),
    ).toContain("wan-pppoe");

    command.mockResolvedValueOnce("status: connected");
    expect(
      await getTool(pppoeTools, "monitor_pppoe_client").handler(
        { name: "wan-pppoe" } as never,
        ctx,
      ),
    ).toContain("connected");

    expect(
      await getTool(pppoeTools, "update_pppoe_client").handler({ name: "wan-pppoe" } as never, ctx),
    ).toBe("No updates specified.");

    command.mockResolvedValueOnce("").mockResolvedValueOnce('name="wan-pppoe" disabled=yes');
    expect(
      await getTool(pppoeTools, "update_pppoe_client").handler(
        { name: "wan-pppoe", disabled: true } as never,
        ctx,
      ),
    ).toContain("disabled=yes");

    command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
    expect(
      await getTool(pppoeTools, "remove_pppoe_client").handler({ name: "wan-pppoe" } as never, ctx),
    ).toContain("removed successfully");
  });

  test("server CRUD", async () => {
    command.mockResolvedValueOnce("").mockResolvedValueOnce('service-name="isp"');
    expect(
      await getTool(pppoeTools, "create_pppoe_server").handler(
        {
          service_name: "isp",
          interface: "bridge",
          default_profile: "default",
          one_session_per_host: true,
          disabled: false,
        } as never,
        ctx,
      ),
    ).toContain("isp");

    command.mockResolvedValueOnce('service-name="isp"');
    expect(await getTool(pppoeTools, "list_pppoe_servers").handler({} as never, ctx)).toContain(
      "isp",
    );

    command
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce('service-name="isp"');
    expect(
      await getTool(pppoeTools, "update_pppoe_server").handler(
        { service_name: "isp", disabled: true } as never,
        ctx,
      ),
    ).toContain("updated successfully");

    command.mockResolvedValueOnce("*F").mockResolvedValueOnce("");
    expect(
      await getTool(pppoeTools, "remove_pppoe_server").handler(
        { service_name: "isp" } as never,
        ctx,
      ),
    ).toContain("removed successfully");
  });
});

describe("Bonding & VRRP tools", () => {
  test("bonding CRUD and monitor", async () => {
    command
      .mockResolvedValueOnce("*1")
      .mockResolvedValueOnce("*2")
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("found\nv=802.3ad\nv=ether1;ether2\nv=false");
    expect(
      await getTool(bondingTools, "create_bonding_interface").handler(
        { name: "bond1", slaves: "ether1,ether2", mode: "802.3ad", disabled: false } as never,
        ctx,
      ),
    ).toContain("verified *A");

    command.mockResolvedValueOnce('name="bond1"');
    expect(
      await getTool(bondingTools, "list_bonding_interfaces").handler({} as never, ctx),
    ).toContain("bond1");

    command.mockResolvedValueOnce("active-ports: ether1,ether2");
    expect(
      await getTool(bondingTools, "monitor_bonding_interface").handler(
        { name: "bond1" } as never,
        ctx,
      ),
    ).toContain("active-ports");

    command
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("found\nv=9000");
    expect(
      await getTool(bondingTools, "update_bonding_interface").handler(
        { name: "bond1", mtu: 9000 } as never,
        ctx,
      ),
    ).toContain("verified *A");

    command.mockResolvedValueOnce("*A").mockResolvedValueOnce("").mockResolvedValueOnce("0");
    expect(
      await getTool(bondingTools, "remove_bonding_interface").handler(
        { name: "bond1" } as never,
        ctx,
      ),
    ).toContain("removed successfully");
  });

  test("VRRP CRUD", async () => {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce('name="vrrp1" vrid=10');
    expect(
      await getTool(vrrpTools, "create_vrrp_interface").handler(
        {
          name: "vrrp1",
          interface: "bridge",
          vrid: 10,
          priority: 200,
          preemption_mode: true,
          disabled: false,
        } as never,
        ctx,
      ),
    ).toContain("vrid=10");

    command.mockResolvedValueOnce('name="vrrp1"');
    expect(await getTool(vrrpTools, "list_vrrp_interfaces").handler({} as never, ctx)).toContain(
      "vrrp1",
    );

    command.mockResolvedValueOnce("").mockResolvedValueOnce('name="vrrp1" priority=150');
    expect(
      await getTool(vrrpTools, "update_vrrp_interface").handler(
        { name: "vrrp1", priority: 150 } as never,
        ctx,
      ),
    ).toContain("priority=150");

    command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
    expect(
      await getTool(vrrpTools, "remove_vrrp_interface").handler({ name: "vrrp1" } as never, ctx),
    ).toContain("removed successfully");
  });
});

describe("Bridge L2 Filter, NAT, and MDB tools", () => {
  test("bridge filter CRUD", async () => {
    command
      .mockResolvedValueOnce("*1")
      .mockResolvedValueOnce("0 chain=forward action=drop")
      .mockResolvedValueOnce("*1");
    expect(
      await getTool(bridgeFirewallTools, "create_bridge_filter_rule").handler(
        { chain: "forward", action: "drop", disabled: false } as never,
        ctx,
      ),
    ).toContain("action=drop");

    command.mockResolvedValueOnce("0 chain=forward action=drop");
    expect(
      await getTool(bridgeFirewallTools, "list_bridge_filter_rules").handler(
        { chain_filter: "forward" } as never,
        ctx,
      ),
    ).toContain("forward");

    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("*1 disabled=yes");
    expect(
      await getTool(bridgeFirewallTools, "update_bridge_filter_rule").handler(
        { rule_id: "*1", disabled: true } as never,
        ctx,
      ),
    ).toContain("updated");

    command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
    expect(
      await getTool(bridgeFirewallTools, "remove_bridge_filter_rule").handler(
        { rule_id: "*1" } as never,
        ctx,
      ),
    ).toContain("removed");
  });

  test("bridge NAT CRUD and MDB list", async () => {
    command.mockResolvedValueOnce("*2").mockResolvedValueOnce("chain=dstnat action=dst-nat");
    expect(
      await getTool(bridgeFirewallTools, "create_bridge_nat_rule").handler(
        { chain: "dstnat", action: "dst-nat", disabled: false } as never,
        ctx,
      ),
    ).toContain("dst-nat");

    command.mockResolvedValueOnce("0 chain=dstnat");
    expect(
      await getTool(bridgeFirewallTools, "list_bridge_nat_rules").handler({} as never, ctx),
    ).toContain("dstnat");

    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("*2 disabled=yes");
    expect(
      await getTool(bridgeFirewallTools, "update_bridge_nat_rule").handler(
        { rule_id: "*2", disabled: true } as never,
        ctx,
      ),
    ).toContain("updated");

    command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
    expect(
      await getTool(bridgeFirewallTools, "remove_bridge_nat_rule").handler(
        { rule_id: "*2" } as never,
        ctx,
      ),
    ).toContain("removed");

    command.mockResolvedValueOnce("group=239.1.1.1 bridge=bridge");
    expect(
      await getTool(bridgeFirewallTools, "list_bridge_mdb").handler(
        { bridge_filter: "bridge" } as never,
        ctx,
      ),
    ).toContain("239.1.1.1");
  });
});

describe("IP VRF, IPv4 DHCP Relay, Back to Home, E-mail, User AAA, MACVLAN & Detect Internet", () => {
  test("IP VRF CRUD", async () => {
    command
      .mockResolvedValueOnce('{"*5":"ether5"}')
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce('name="vrf-mgmt"');
    expect(
      await getTool(ipVrfTools, "create_ip_vrf").handler(
        { name: "vrf-mgmt", interfaces: "ether5", disabled: false } as never,
        ctx,
      ),
    ).toContain("vrf-mgmt");

    command.mockResolvedValueOnce('name="vrf-mgmt"');
    expect(await getTool(ipVrfTools, "list_ip_vrfs").handler({} as never, ctx)).toContain(
      "vrf-mgmt",
    );

    command.mockResolvedValueOnce("").mockResolvedValueOnce('name="vrf-mgmt" disabled=yes');
    expect(
      await getTool(ipVrfTools, "update_ip_vrf").handler(
        { name: "vrf-mgmt", disabled: true } as never,
        ctx,
      ),
    ).toContain("disabled=yes");

    command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
    expect(
      await getTool(ipVrfTools, "remove_ip_vrf").handler({ name: "vrf-mgmt" } as never, ctx),
    ).toContain("removed successfully");
  });

  test("IPv4 DHCP Relay CRUD (without comment parameter)", async () => {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce('*A name="relay1" interface=bridge');
    expect(
      await getTool(ipDhcpRelayTools, "add_ip_dhcp_relay").handler(
        { name: "relay1", interface: "bridge", dhcp_server: "10.0.0.1", disabled: false } as never,
        ctx,
      ),
    ).toContain("relay1");
    expect(command.mock.calls[1]?.[0]).not.toContain("comment=");

    command.mockResolvedValueOnce('name="relay1"');
    expect(
      await getTool(ipDhcpRelayTools, "list_ip_dhcp_relays").handler({} as never, ctx),
    ).toContain("relay1");

    command
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce('*A name="relay1" delay-threshold=2s');
    expect(
      await getTool(ipDhcpRelayTools, "update_ip_dhcp_relay").handler(
        { name: "relay1", delay_threshold: "2s" } as never,
        ctx,
      ),
    ).toContain("delay-threshold=2s");

    command.mockResolvedValueOnce("*A").mockResolvedValueOnce("").mockResolvedValueOnce("0");
    expect(
      await getTool(ipDhcpRelayTools, "remove_ip_dhcp_relay").handler(
        { name: "relay1" } as never,
        ctx,
      ),
    ).toContain("removed successfully");
  });

  test("Back to Home uses /ip cloud back-to-home-user", async () => {
    command.mockResolvedValueOnce('[{".id":"*1","name":"phone"}]').mockResolvedValueOnce("");
    const list = await getTool(backToHomeTools, "list_back_to_home_users").handler(
      { include_vpn_status: true } as never,
      ctx,
    );
    expect(list).toContain("phone");
    expect(command.mock.calls[0]?.[0]).toContain("/ip cloud back-to-home-user print as-value");
    expect(command.mock.calls[1]?.[0]).toContain("/ip cloud print as-value");

    command.mockResolvedValueOnce("*F").mockResolvedValueOnce('[{".id":"*F","name":"laptop"}]');
    expect(
      await getTool(backToHomeTools, "add_back_to_home_user").handler(
        { name: "laptop", allow_lan: true, disabled: false } as never,
        ctx,
      ),
    ).toContain("laptop");

    command
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce('[{".id":"*F","name":"laptop","allow-lan":"no"}]');
    expect(
      await getTool(backToHomeTools, "update_back_to_home_user").handler(
        { name: "laptop", allow_lan: false } as never,
        ctx,
      ),
    ).toContain("allow-lan=no");

    command.mockResolvedValueOnce("*F").mockResolvedValueOnce("").mockResolvedValueOnce("0");
    expect(
      await getTool(backToHomeTools, "remove_back_to_home_user").handler(
        { name: "laptop" } as never,
        ctx,
      ),
    ).toContain("removed successfully");
  });

  test("Tool E-mail and User AAA", async () => {
    command.mockResolvedValueOnce("server: smtp.example.com");
    expect(await getTool(emailTools, "get_email_settings").handler({} as never, ctx)).toContain(
      "smtp.example.com",
    );

    command.mockResolvedValueOnce("").mockResolvedValueOnce("port: 587");
    expect(
      await getTool(emailTools, "update_email_settings").handler(
        { server: "smtp.example.com", port: 587, tls: "starttls" } as never,
        ctx,
      ),
    ).toContain("587");

    command.mockResolvedValueOnce("succeeded");
    expect(
      await getTool(emailTools, "send_router_email").handler(
        { to: "ops@example.com", subject: "Alert", body: "OK" } as never,
        ctx,
      ),
    ).toContain("ops@example.com");

    command.mockResolvedValueOnce("use-radius: no");
    expect(await getTool(userTools, "get_user_aaa").handler({} as never, ctx)).toContain(
      "use-radius",
    );

    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("use-radius: yes");
    expect(
      await getTool(userTools, "update_user_aaa").handler(
        { use_radius: true, default_group: "read" } as never,
        ctx,
      ),
    ).toContain("use-radius: yes");
  });

  test("MACVLAN CRUD and Detect-Internet", async () => {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce('name="mvlan1"');
    expect(
      await getTool(macvlanTools, "create_macvlan_interface").handler(
        { name: "mvlan1", interface: "ether1", mode: "private", disabled: false } as never,
        ctx,
      ),
    ).toContain("mvlan1");

    command.mockResolvedValueOnce('name="mvlan1"');
    expect(
      await getTool(macvlanTools, "list_macvlan_interfaces").handler({} as never, ctx),
    ).toContain("mvlan1");

    command.mockResolvedValueOnce("").mockResolvedValueOnce('name="mvlan1" mode=bridge');
    expect(
      await getTool(macvlanTools, "update_macvlan_interface").handler(
        { name: "mvlan1", mode: "bridge" } as never,
        ctx,
      ),
    ).toContain("mode=bridge");

    command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
    expect(
      await getTool(macvlanTools, "remove_macvlan_interface").handler(
        { name: "mvlan1" } as never,
        ctx,
      ),
    ).toContain("removed successfully");

    command
      .mockResolvedValueOnce("detect-interface-list: none")
      .mockResolvedValueOnce("ether1 WAN");
    expect(await getTool(macvlanTools, "get_detect_internet").handler({} as never, ctx)).toContain(
      "ether1 WAN",
    );

    command
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("detect-interface-list: WAN");
    expect(
      await getTool(macvlanTools, "update_detect_internet").handler(
        { detect_interface_list: "WAN" } as never,
        ctx,
      ),
    ).toContain("WAN");
  });
});

describe("Priority 2: LTE, MPLS, IS-IS, IPv6 Tunnels, Extra Diagnostics", () => {
  test("LTE modem and APN profile tools", async () => {
    command.mockResolvedValueOnce('name="lte1"');
    expect(await getTool(lteTools, "list_lte_interfaces").handler({} as never, ctx)).toContain(
      "lte1",
    );

    command.mockResolvedValueOnce("rsrp: -82dBm");
    expect(
      await getTool(lteTools, "monitor_lte_interface").handler({ name: "lte1" } as never, ctx),
    ).toContain("-82dBm");

    command.mockResolvedValueOnce("").mockResolvedValueOnce('name="lte1" band=3,7');
    expect(
      await getTool(lteTools, "update_lte_interface").handler(
        { name: "lte1", band: "3,7" } as never,
        ctx,
      ),
    ).toContain("band=3,7");

    command.mockResolvedValueOnce('name="default"');
    expect(await getTool(lteTools, "list_lte_apn_profiles").handler({} as never, ctx)).toContain(
      "default",
    );

    command.mockResolvedValueOnce("").mockResolvedValueOnce('name="carrier" apn="internet"');
    expect(
      await getTool(lteTools, "create_lte_apn_profile").handler(
        { name: "carrier", apn: "internet", add_default_route: true, use_peer_dns: true } as never,
        ctx,
      ),
    ).toContain("carrier");

    command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
    expect(
      await getTool(lteTools, "remove_lte_apn_profile").handler({ name: "carrier" } as never, ctx),
    ).toContain("removed successfully");
  });

  test("MPLS interfaces, LDP, forwarding table, bindings, TE, and settings", async () => {
    command.mockResolvedValueOnce("interface=ether1 mpls-mtu=1508");
    expect(await getTool(mplsTools, "list_mpls_interfaces").handler({} as never, ctx)).toContain(
      "1508",
    );

    command
      .mockResolvedValueOnce('{"*1":"ether1"}')
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("found\nv=ether1\nv=1508\nv=false");
    expect(
      await getTool(mplsTools, "add_mpls_interface").handler(
        { interface: "ether1", mpls_mtu: 1508, disabled: false } as never,
        ctx,
      ),
    ).toContain("ether1");

    command.mockResolvedValueOnce("*F").mockResolvedValueOnce("").mockResolvedValueOnce("0");
    expect(
      await getTool(mplsTools, "remove_mpls_interface").handler(
        { interface: "ether1" } as never,
        ctx,
      ),
    ).toContain("removed successfully");

    command
      .mockResolvedValueOnce("lsr-id=10.0.0.1")
      .mockResolvedValueOnce("ether1")
      .mockResolvedValueOnce("peer1");
    expect(
      await getTool(mplsTools, "list_mpls_ldp").handler({ include_neighbors: true } as never, ctx),
    ).toContain("peer1");

    command.mockResolvedValueOnce("").mockResolvedValueOnce("lsr-id=10.0.0.1");
    expect(
      await getTool(mplsTools, "create_mpls_ldp_instance").handler(
        { lsr_id: "10.0.0.1", transport_addresses: "10.0.0.1", af: "ip", disabled: false } as never,
        ctx,
      ),
    ).toContain("10.0.0.1");

    command
      .mockResolvedValueOnce('{"*1":"ether1"}')
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("found\nv=ether1\nv=true\nv=false");
    expect(
      await getTool(mplsTools, "add_mpls_ldp_interface").handler(
        { interface: "ether1", accept_dynamic_neighbors: true, disabled: false } as never,
        ctx,
      ),
    ).toContain("ether1");

    command
      .mockResolvedValueOnce("label=16")
      .mockResolvedValueOnce("local=16")
      .mockResolvedValueOnce("remote=20");
    const ft = await getTool(mplsTools, "get_mpls_forwarding_table").handler(
      { include_bindings: true } as never,
      ctx,
    );
    expect(ft).toContain("remote=20");
    expect(command.mock.calls.map((c) => c[0])).toContain(
      "/mpls ldp local-mapping print detail show-ids",
    );
    expect(command.mock.calls.map((c) => c[0])).toContain(
      "/mpls ldp remote-mapping print detail show-ids",
    );

    command
      .mockResolvedValueOnce("te1")
      .mockResolvedValueOnce("tun1")
      .mockResolvedValueOnce("path1");
    expect(await getTool(mplsTools, "list_mpls_traffic_eng").handler({} as never, ctx)).toContain(
      "path1",
    );
    expect(command.mock.calls.map((c) => c[0])).toContain(
      "/mpls traffic-eng path print detail show-ids",
    );

    command.mockResolvedValueOnce("").mockResolvedValueOnce("propagate-ttl: yes");
    expect(
      await getTool(mplsTools, "update_mpls_settings").handler(
        { propagate_ttl: true } as never,
        ctx,
      ),
    ).toContain("propagate-ttl");
  });

  test("IS-IS CRUD, interface template, and routing stats", async () => {
    command
      .mockResolvedValueOnce("inst1")
      .mockResolvedValueOnce("tmpl1")
      .mockResolvedValueOnce("nbr1")
      .mockResolvedValueOnce("lsp1");
    expect(
      await getTool(routingIsisTools, "list_isis_instances").handler(
        { include_lsp: true } as never,
        ctx,
      ),
    ).toContain("lsp1");

    command.mockResolvedValueOnce("").mockResolvedValueOnce('name="isis1"');
    expect(
      await getTool(routingIsisTools, "create_isis_instance").handler(
        { name: "isis1", system_id: "1921.6800.1001", areas: "49.0001", disabled: false } as never,
        ctx,
      ),
    ).toContain("isis1");

    command.mockResolvedValueOnce("").mockResolvedValueOnce('name="isis1" disabled=yes');
    expect(
      await getTool(routingIsisTools, "update_isis_instance").handler(
        { name: "isis1", disabled: true } as never,
        ctx,
      ),
    ).toContain("disabled=yes");

    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce('{"*2":"ether1"}')
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce('[{".id":"*F","instance":"isis1","interfaces":["ether1"]}]');
    expect(
      await getTool(routingIsisTools, "add_isis_interface_template").handler(
        {
          instance: "isis1",
          interfaces: "ether1",
          levels: "l1",
          passive: false,
          disabled: false,
        } as never,
        ctx,
      ),
    ).toContain("verified *F");

    command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
    expect(
      await getTool(routingIsisTools, "remove_isis_instance").handler(
        { name: "isis1" } as never,
        ctx,
      ),
    ).toContain("removed successfully");

    command.mockResolvedValueOnce("origin=static count=12").mockResolvedValueOnce("process=bgp");
    expect(
      await getTool(routingIsisTools, "get_routing_stats").handler({} as never, ctx),
    ).toContain("process=bgp");
  });

  test("IPv6 tunnels CRUD and extra diagnostics", async () => {
    command.mockResolvedValueOnce("").mockResolvedValueOnce('name="gre6-1"');
    expect(
      await getTool(ipv6TunnelTools, "create_ipv6_tunnel").handler(
        { type: "gre6", name: "gre6-1", remote_address: "2001:db8::2", disabled: false } as never,
        ctx,
      ),
    ).toContain("gre6-1");

    command.mockResolvedValueOnce('name="gre6-1"');
    expect(
      await getTool(ipv6TunnelTools, "list_ipv6_tunnels").handler({ type: "gre6" } as never, ctx),
    ).toContain("gre6-1");

    command.mockResolvedValueOnce("").mockResolvedValueOnce('name="gre6-1" mtu=1400');
    expect(
      await getTool(ipv6TunnelTools, "update_ipv6_tunnel").handler(
        { type: "gre6", name: "gre6-1", mtu: 1400 } as never,
        ctx,
      ),
    ).toContain("mtu=1400");

    command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
    expect(
      await getTool(ipv6TunnelTools, "remove_ipv6_tunnel").handler(
        { type: "gre6", name: "gre6-1" } as never,
        ctx,
      ),
    ).toContain("removed successfully");

    command.mockResolvedValueOnce("AA:BB:CC:DD:EE:FF");
    expect(
      await getTool(diagnosticExtrasTools, "mac_scan").handler(
        { interface: "bridge", duration: "2s" } as never,
        ctx,
      ),
    ).toContain("AA:BB:CC:DD:EE:FF");

    command.mockResolvedValueOnce("current: 100Mbps");
    expect(
      await getTool(diagnosticExtrasTools, "ping_speed").handler(
        { address: "127.0.0.1", duration: "1s" } as never,
        ctx,
      ),
    ).toContain("100Mbps");

    command.mockResolvedValueOnce("");
    expect(
      await getTool(diagnosticExtrasTools, "dns_update").handler(
        { dns_server: "1.1.1.1", zone: "example.com", name: "home", address: "192.0.2.1" } as never,
        ctx,
      ),
    ).toContain("home.example.com");

    command.mockResolvedValueOnce('name="sw1"');
    expect(
      await getTool(diagnosticExtrasTools, "list_sigwatch").handler({} as never, ctx),
    ).toContain("sw1");

    command.mockResolvedValueOnce("").mockResolvedValueOnce('name="sw1"');
    expect(
      await getTool(diagnosticExtrasTools, "add_sigwatch").handler(
        { name: "sw1", port: "serial0", signal: "dtr", state: "on", disabled: false } as never,
        ctx,
      ),
    ).toContain("sw1");

    command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
    expect(
      await getTool(diagnosticExtrasTools, "remove_sigwatch").handler(
        { name: "sw1" } as never,
        ctx,
      ),
    ).toContain("removed successfully");
  });
});

describe("Priorities 3 & 4: ZeroTier, IP Storage, Partitions, IoT/LoRa/GPS/UPS, Enterprise, Specialty", () => {
  test("ZeroTier tools", async () => {
    command
      .mockResolvedValueOnce('[{"name":"zt1"}]')
      .mockResolvedValueOnce("zerotier1")
      .mockResolvedValueOnce("peer1");
    expect(
      await getTool(zerotierTools, "list_zerotier").handler({ include_peers: true } as never, ctx),
    ).toContain("peer1");

    command
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce('[{".id":"*A","name":"zt1","disabled":"no"}]');
    expect(
      await getTool(zerotierTools, "update_zerotier_instance").handler(
        { name: "zt1", disabled: false } as never,
        ctx,
      ),
    ).toContain("disabled=no");

    command.mockResolvedValueOnce("").mockResolvedValueOnce('name="zerotier1"');
    expect(
      await getTool(zerotierTools, "add_zerotier_interface").handler(
        {
          name: "zerotier1",
          instance: "zt1",
          network: "8056c2e21c000001",
          allow_managed: true,
          disabled: false,
        } as never,
        ctx,
      ),
    ).toContain("zerotier1");

    command.mockResolvedValueOnce("").mockResolvedValueOnce('name="zerotier1" disabled=yes');
    expect(
      await getTool(zerotierTools, "update_zerotier_interface").handler(
        { name: "zerotier1", disabled: true } as never,
        ctx,
      ),
    ).toContain("disabled=yes");

    command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
    expect(
      await getTool(zerotierTools, "remove_zerotier_interface").handler(
        { name: "zerotier1" } as never,
        ctx,
      ),
    ).toContain("removed successfully");

    command.mockResolvedValueOnce("ctrl1").mockResolvedValueOnce('[{"name":"mem1"}]');
    expect(
      await getTool(zerotierTools, "list_zerotier_controller").handler({} as never, ctx),
    ).toContain("mem1");
  });

  test("IP SMB, TFTP, Media and Flash Partitions/Hardware", async () => {
    command
      .mockResolvedValueOnce("enabled: yes")
      .mockResolvedValueOnce("pub")
      .mockResolvedValueOnce("2:*1,5:guest,4:true,5:false,");
    expect(
      await getTool(ipStorageServicesTools, "get_smb_settings").handler({} as never, ctx),
    ).toContain("guest");

    command.mockResolvedValueOnce("").mockResolvedValueOnce("domain: WORKGROUP");
    expect(
      await getTool(ipStorageServicesTools, "update_smb_settings").handler(
        { enabled: "yes", domain: "WORKGROUP" } as never,
        ctx,
      ),
    ).toContain("WORKGROUP");

    command.mockResolvedValueOnce("").mockResolvedValueOnce('name="pub"');
    expect(
      await getTool(ipStorageServicesTools, "add_smb_share").handler(
        { name: "pub", directory: "usb1/pub", read_only: false, disabled: false } as never,
        ctx,
      ),
    ).toContain("pub");

    command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
    expect(
      await getTool(ipStorageServicesTools, "remove_smb_share").handler(
        { name: "pub" } as never,
        ctx,
      ),
    ).toContain("removed successfully");

    command.mockResolvedValueOnce("req-filename=.*");
    expect(
      await getTool(ipStorageServicesTools, "list_tftp_rules").handler({} as never, ctx),
    ).toContain("req-filename");

    command.mockResolvedValueOnce("").mockResolvedValueOnce("pxelinux.0");
    expect(
      await getTool(ipStorageServicesTools, "add_tftp_rule").handler(
        {
          req_filename: "pxelinux.0",
          real_filename: "usb1/pxelinux.0",
          allow: true,
          read_only: true,
          disabled: false,
        } as never,
        ctx,
      ),
    ).toContain("pxelinux.0");

    command.mockResolvedValueOnce("");
    expect(
      await getTool(ipStorageServicesTools, "remove_tftp_rule").handler(
        { rule_id: "*1" } as never,
        ctx,
      ),
    ).toContain("removed successfully");

    command.mockResolvedValueOnce("enabled: no").mockResolvedValueOnce("");
    expect(
      await getTool(ipStorageServicesTools, "get_media_settings").handler({} as never, ctx),
    ).toContain("enabled: no");

    command.mockResolvedValueOnce("").mockResolvedValueOnce("thumbnails: Cover.jpg");
    expect(
      await getTool(ipStorageServicesTools, "update_media_settings").handler(
        { thumbnails: "Cover.jpg" } as never,
        ctx,
      ),
    ).toContain("thumbnails: Cover.jpg");

    command.mockResolvedValueOnce("").mockResolvedValueOnce("thumbnails:");
    await getTool(ipStorageServicesTools, "update_media_settings").handler(
      { thumbnails: "" } as never,
      ctx,
    );
    expect(command.mock.calls.at(-2)?.[0]).toBe('/ip media settings set thumbnails=""');
    command.mockResolvedValueOnce("part0 active");
    expect(
      await getTool(hardwarePartitionsTools, "list_partitions").handler({} as never, ctx),
    ).toContain("part0");

    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("part1 active");
    expect(
      await getTool(hardwarePartitionsTools, "activate_partition").handler(
        { name: "part1", copy_from: "part0", confirm_overwrite: "part1" } as never,
        ctx,
      ),
    ).toContain("part1");

    command.mockResolvedValueOnce("");
    expect(
      await getTool(hardwarePartitionsTools, "repartition_flash").handler(
        { partitions: 2 } as never,
        ctx,
      ),
    ).toContain("2 partition");

    command
      .mockResolvedValueOnce("usb0")
      .mockResolvedValueOnce("pci0")
      .mockResolvedValueOnce("irq0");
    expect(
      await getTool(hardwarePartitionsTools, "get_system_hardware_resources").handler(
        { section: "all" } as never,
        ctx,
      ),
    ).toContain("irq0");
  });

  test("IoT, LoRa, GPS, UPS, Enterprise Packages, and Specialty Hardware", async () => {
    command.mockResolvedValueOnce('name="broker1"');
    expect(
      await getTool(iotTelemetryTools, "list_iot_mqtt_brokers").handler({} as never, ctx),
    ).toContain("broker1");

    command.mockResolvedValueOnce("").mockResolvedValueOnce('name="broker1"');
    expect(
      await getTool(iotTelemetryTools, "add_iot_mqtt_broker").handler(
        {
          name: "broker1",
          address: "10.0.0.10",
          port: 1883,
          ssl: false,
          auto_connect: true,
        } as never,
        ctx,
      ),
    ).toContain("broker1");

    command.mockResolvedValueOnce("");
    expect(
      await getTool(iotTelemetryTools, "publish_iot_mqtt").handler(
        { broker: "broker1", topic: "mt/stat", message: "ok", qos: "0", retain: false } as never,
        ctx,
      ),
    ).toContain("mt/stat");

    command
      .mockResolvedValueOnce("bt0")
      .mockResolvedValueOnce("pin0")
      .mockResolvedValueOnce("analog0")
      .mockResolvedValueOnce("mb0");
    const status = await getTool(iotTelemetryTools, "get_iot_status").handler({} as never, ctx);
    expect(status).toContain("analog0");
    expect(status).toContain("mb0");

    command
      .mockResolvedValueOnce("gw0")
      .mockResolvedValueOnce("srv0")
      .mockResolvedValueOnce("pkt0");
    expect(
      await getTool(iotTelemetryTools, "list_lora").handler(
        { include_traffic: true } as never,
        ctx,
      ),
    ).toContain("pkt0");

    command.mockResolvedValueOnce("enabled: yes").mockResolvedValueOnce("valid: yes");
    expect(await getTool(iotTelemetryTools, "get_system_gps").handler({} as never, ctx)).toContain(
      "valid: yes",
    );

    command.mockResolvedValueOnce("").mockResolvedValueOnce("enabled: yes");
    expect(
      await getTool(iotTelemetryTools, "update_system_gps").handler(
        { enabled: true } as never,
        ctx,
      ),
    ).toContain("enabled: yes");

    command.mockResolvedValueOnce('name="ups1"').mockResolvedValueOnce("battery-charge: 100%");
    expect(
      await getTool(iotTelemetryTools, "list_system_ups").handler(
        { monitor_name: "ups1" } as never,
        ctx,
      ),
    ).toContain("100%");

    command.mockResolvedValueOnce('[{"type":"completion","completion":"usbhid1"}]');
    command
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("found\nv=ups1\nv=usbhid1\nv=lab UPS\nv=false");
    expect(
      await getTool(iotTelemetryTools, "add_system_ups").handler(
        { name: "ups1", port: "usbhid1", disabled: false, comment: "lab UPS" } as never,
        ctx,
      ),
    ).toContain("verified *A");
    expect(command.mock.calls.at(-3)?.[0]).toContain('comment="lab UPS"');
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
    expect(
      await getTool(iotTelemetryTools, "remove_system_ups").handler({ name: "ups1" } as never, ctx),
    ).toContain("removed successfully");

    command.mockResolvedValueOnce("enabled: no");
    expect(
      await getTool(enterprisePackagesTools, "get_dude_status").handler({} as never, ctx),
    ).toContain("enabled: no");

    command.mockResolvedValueOnce("").mockResolvedValueOnce("enabled: yes");
    expect(
      await getTool(enterprisePackagesTools, "update_dude_settings").handler(
        { enabled: true } as never,
        ctx,
      ),
    ).toContain("enabled: yes");

    command.mockResolvedValueOnce("enabled: no");
    expect(
      await getTool(enterprisePackagesTools, "get_tr069_client").handler({} as never, ctx),
    ).toContain("enabled: no");

    command.mockResolvedValueOnce("").mockResolvedValueOnce("acs-url: https://acs");
    expect(
      await getTool(enterprisePackagesTools, "update_tr069_client").handler(
        { enabled: true, acs_url: "https://acs" } as never,
        ctx,
      ),
    ).toContain("https://acs");

    command.mockResolvedValueOnce("[]").mockResolvedValueOnce('[{"packets":42}]');
    expect(
      await getTool(enterprisePackagesTools, "list_calea_rules").handler({} as never, ctx),
    ).toContain("packets=42");

    command
      .mockResolvedValueOnce("wlan60-1")
      .mockResolvedValueOnce("st1")
      .mockResolvedValueOnce("rssi: -50");
    expect(
      await getTool(specialtyHardwareTools, "list_w60g_interfaces").handler(
        { monitor_name: "wlan60-1" } as never,
        ctx,
      ),
    ).toContain("rssi: -50");

    command
      .mockResolvedValueOnce("mesh1")
      .mockResolvedValueOnce("port1")
      .mockResolvedValueOnce("fdb1");
    expect(
      await getTool(specialtyHardwareTools, "list_mesh_interfaces").handler({} as never, ctx),
    ).toContain("fdb1");

    command.mockResolvedValueOnce("ppp-out1").mockResolvedValueOnce("ppp-in1");
    expect(
      await getTool(specialtyHardwareTools, "list_serial_ppp").handler({} as never, ctx),
    ).toContain("ppp-in1");

    command.mockResolvedValueOnce("enabled: yes").mockResolvedValueOnce("page0");
    expect(
      await getTool(specialtyHardwareTools, "get_system_lcd").handler({} as never, ctx),
    ).toContain("page0");

    command
      .mockResolvedValueOnce("enabled: yes")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("read-only-mode: yes");
    expect(
      await getTool(specialtyHardwareTools, "update_system_lcd").handler(
        { read_only_mode: true } as never,
        ctx,
      ),
    ).toContain("read-only-mode");

    command.mockResolvedValueOnce("user=console port=serial0");
    expect(
      await getTool(specialtyHardwareTools, "list_special_logins").handler({} as never, ctx),
    ).toContain("serial0");

    command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1").mockResolvedValueOnce("1");
    expect(
      await getTool(specialtyHardwareTools, "add_special_login").handler(
        { user: "console", port: "serial0", disabled: false } as never,
        ctx,
      ),
    ).toContain("verified *F");

    command.mockResolvedValueOnce("*F").mockResolvedValueOnce("").mockResolvedValueOnce("0");
    expect(
      await getTool(specialtyHardwareTools, "remove_special_login").handler(
        { user: "console" } as never,
        ctx,
      ),
    ).toContain("removed successfully");

    command.mockResolvedValueOnce("interface=wlan1 packing=simple");
    expect(
      await getTool(specialtyHardwareTools, "list_ip_packing").handler({} as never, ctx),
    ).toContain("packing=simple");
  });
});
