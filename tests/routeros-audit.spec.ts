import { beforeEach, expect, test, vi } from "vite-plus/test";
import { redactSecrets } from "../src/utils/redact-secrets";
import { auditArguments, auditOutput, redact, redactAuditText } from "../src/observability/event";
import { bindings } from "../src/tools/operations/coverage";
import { z } from "zod";
import { moduleCatalog } from "../src/tools";
import type { ToolContext } from "../src/core/context";

const command = vi.hoisted(() => vi.fn<(text: string) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
vi.mock("../src/core/capability-cache", () => ({
  peekCapabilities: () => ({ version: { major: 7, minor: 25, patch: 3 } }),
  getCapabilities: async () => ({ version: { major: 7, minor: 25, patch: 3 } }),
}));
const ctx: ToolContext = { device: "offline", info: vi.fn(), error: vi.fn() };
const tools = new Map(moduleCatalog.flatMap((m) => m.tools).map((tool) => [tool.name, tool]));
const parse = (name: string, data: Record<string, unknown>) =>
  z.object(tools.get(name)!.inputSchema ?? {}).parse(data);
const run = (name: string, data: Record<string, unknown>) =>
  tools.get(name)!.handler(parse(name, data), ctx);
const issued = () => command.mock.calls.map(([text]) => text).join("\n");
beforeEach(() => {
  command.mockReset().mockResolvedValue("1");
});

test("reset distinguishes power-off from reboot and refuses a rejected reset", async () => {
  const input = {
    confirm: true,
    shutdown: true,
    keep_apps: true,
    wps_sync_mode: false,
    force_v6_to_v7_configuration_upgrade: false,
  };
  expect(await run("reset_configuration", input)).toContain("Power-off");
  expect(issued()).toContain(
    "keep-apps=yes wps-sync-mode=no force-v6-to-v7-configuration-upgrade=no shutdown=yes",
  );
  command.mockResolvedValueOnce("failure: no permission");
  expect(await run("reset_configuration", input)).toMatch(/^Error/);
});

test("MQTT connection options and SMS delivery flags preserve false", async () => {
  const session = {
    broker: "office",
    topic: "lab",
    action: "subscribe",
    confirm_target: "subscribe office lab",
    force: true,
  };
  expect(
    await run("manage_iot_mqtt_session", {
      ...session,
      action: "unsubscribe",
      confirm_target: "unsubscribe office lab",
    }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  await run("manage_iot_mqtt_session", session);
  expect(issued()).toContain("/iot mqtt subscribe broker=office topic=lab force=yes");
  await run("publish_iot_mqtt", {
    broker: "office",
    topic: "lab",
    message: "test",
    disconnect_after: true,
    force: false,
  });
  expect(issued()).toContain("retain=no disconnect-after=yes force=no");
  await run("send_sms", {
    port: "lte1",
    phone_number: "+12025550123",
    message: "test",
    type: "class-1",
    status_report_request: false,
  });
  expect(issued()).toContain("type=class-1 status-report-request=no");
});

test("create_wireless_interface builds the requested command", async () => {
  await run("create_wireless_interface", {
    name: "guest",
    master_interface: "wifi1",
    ssid: "Guest",
    mode: "ap",
    security_profile: "guest-sec",
    frequency: "5180",
    hide_ssid: true,
  });
  expect(issued()).toContain("master-interface=wifi1");
  expect(issued()).toContain("configuration.ssid=Guest");
  expect(issued()).toContain("configuration.mode=ap");
  expect(issued()).toContain("security=guest-sec");
  expect(issued()).toContain("channel.frequency=5180");
  expect(issued()).toContain("configuration.hide-ssid=yes");
});

test("create_ipv6_raw_rule forwards the jump target", async () => {
  await run("create_ipv6_raw_rule", { chain: "prerouting", action: "jump", jump_target: "guest" });
  expect(issued()).toContain("jump-target=guest");
});

test("jump requires a destination before writing", async () => {
  expect(await run("create_ipv6_raw_rule", { chain: "output", action: "jump" })).toContain(
    "Error:",
  );
  expect(command).not.toHaveBeenCalled();
});

test("create_ipv6_raw_rule builds the requested command", async () => {
  await run("create_ipv6_raw_rule", {
    chain: "prerouting",
    action: "accept",
    in_bridge_port: "ether3",
  });
  expect(issued()).toContain("in-bridge-port=ether3");
});

test("update_ipv6_raw_rule forwards the jump target", async () => {
  await run("update_ipv6_raw_rule", { rule_id: "*A", action: "jump", jump_target: "guest" });
  expect(issued()).toContain("jump-target=guest");
});

test("update_ipv6_raw_rule builds the requested command", async () => {
  await run("update_ipv6_raw_rule", { rule_id: "*A", in_bridge_port: "ether3" });
  expect(issued()).toContain("in-bridge-port=ether3");
});

test("add_bgp_connection builds the requested command", async () => {
  await run("add_bgp_connection", {
    name: "test",
    address_families: "ip",
    output_filter: "egress",
    instance: "edge",
    local_role: "ebgp",
    remote_address: "192.0.2.1",
    remote_ttl: 3,
  });
  expect(issued()).toContain("afi=ip");
  expect(issued()).toContain("output.filter-chain=egress");
  expect(issued()).toContain("instance=edge");
  expect(issued()).toContain("remote.ttl=3");
});

test("BGP 7.20 checks instance before writing", async () => {
  expect(await run("add_bgp_connection", { name: "x", remote_address: "192.0.2.1" })).toContain(
    "requires instance",
  );
  expect(issued()).toBe("");
});

test("update_bgp_connection builds the requested command", async () => {
  await run("update_bgp_connection", {
    name: "test",
    address_families: "ip",
    output_filter: "egress",
    instance: "edge",
    local_role: "ebgp",
    remote_address: "192.0.2.1",
    remote_ttl: 3,
  });
  expect(issued()).toContain("afi=ip");
  expect(issued()).toContain("output.filter-chain=egress");
  expect(issued()).toContain("instance=edge");
  expect(issued()).toContain("remote.ttl=3");
});

test("add_bgp_template builds the requested command", async () => {
  await run("add_bgp_template", { name: "test", address_families: "ip", output_filter: "egress" });
  expect(issued()).toContain("afi=ip");
  expect(issued()).toContain("output.filter-chain=egress");
});

test("add_pimsm_instance builds the requested command", async () => {
  await run("add_pimsm_instance", { name: "edge", afi: "ipv4" });
  await run("add_pimsm_instance", { name: "default" });
  expect(issued().match(/afi=ip\b/g)).toHaveLength(2);
});

test("PIM-SM distinguishes seconds and milliseconds and accepts an unbound template", async () => {
  const name = "add_pimsm_interface_template";
  const data = {
    instance: "edge",
    hello_period: "30s",
    hello_delay: "0s",
    join_prune_period: "1m",
    override_interval: "2.5s",
    propagation_delay: "501ms",
    source_addresses: "192.0.2.1,2001:db8::1",
  };
  for (const patch of [
    { hello_period: "1500ms" },
    { hello_delay: "1ms" },
    { join_prune_period: "1.01s" },
    { override_interval: "1.5ms" },
    { propagation_delay: "4294967296ms" },
    { source_addresses: "192.0.2.1/24" },
  ])
    expect(() => parse(name, { ...data, ...patch })).toThrow();
  expect(await run(name, { interfaces: "ether2" })).toContain("instance");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(await run(name, data)).toContain("verified *F");
  expect(issued()).toContain("override-interval=2.5s propagation-delay=501ms");
  expect(issued()).not.toContain("interfaces=");
  await run("list_pimsm_interface_templates", {});
  expect(issued()).toContain("interface-template print detail show-ids");
});

test("PIM-SM preserves elected candidates when an explicit scope would deactivate them", async () => {
  const menu = "/routing/pimsm/bsr/candidate";
  const scope4 = "239.0.0.0/8";
  const address = "192.0.2.1%ether2";
  expect(
    await run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { instance: "lab", address, scope4 },
    }),
  ).toContain("inactive");
  expect(command).not.toHaveBeenCalled();
  const edit = (properties: Record<string, unknown>) =>
    run("edit_routeros_item", { menu, confirm_target: `${menu} *A`, id: "*A", properties });
  command.mockResolvedValueOnce(JSON.stringify([{ ".id": "*A", address }]));
  expect(await edit({ scope4 })).toContain("inactive");
  command.mockResolvedValueOnce(JSON.stringify([{ ".id": "*A", address, disabled: true, scope4 }]));
  expect(await edit({ disabled: false })).toContain("clear");
  expect(command).toHaveBeenCalledTimes(2);
  expect(issued()).not.toContain(" set ");
});

test("PIM-SM validates the supplied address family before a write", async () => {
  for (const patch of [{ rp_hash_mask_length: 33 }, { afi: "ipv4", ssm_range: "ff00::/8" }])
    expect(await run("add_pimsm_instance", { name: "site", ...patch })).toMatch(/^Error:/);
  for (const patch of [
    { switch_to_spt_interval: "1.5s" },
    { switch_to_spt_bytes: 4294967296 },
    { ssm_range: "192.0.2.0/24" },
  ])
    expect(() => parse("add_pimsm_instance", { name: "site", ...patch })).toThrow();
  const rp = { instance: "site", address: "192.0.2.1", group: "ff02::1" };
  expect(await run("add_pimsm_rp", rp)).toMatch(/^Error:/);
  expect(await run("update_pimsm_rp", { ...rp, id: "*A", confirm: true })).toMatch(/^Error:/);
  expect(() => parse("remove_pimsm_rp", { rp_id: "*1,*2" })).toThrow();
  expect(() => parse("remove_pimsm_interface_template", { template_id: "1" })).toThrow();
  expect(command).not.toHaveBeenCalled();
  await run("add_pimsm_instance", {
    name: "v6",
    afi: "ipv6",
    rp_hash_mask_length: 128,
    ssm_range: "ff00::/8",
  });
  expect(issued()).toContain("ssm-range=ff00::/8 rp-hash-mask-length=128");
});

test.each(["add_pimsm_interface_template", "add_pimsm_rp"])(
  "%s inherits the source row on copy",
  async (name) => {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("*B").mockResolvedValueOnce("1");
    expect(await run(name, { copy_from: "*A", disabled: true })).toContain("verified *B");
    expect(issued()).toContain("add disabled=yes copy-from=*A");
  },
);

test("list_pimsm_rps builds the requested command", async () => {
  await run("list_pimsm_rps", {});
  expect(issued()).toContain("static-rp");
  expect(issued()).toContain("print");
  expect(issued()).toContain("show-ids");
});

test("add_pimsm_rp builds the requested command", async () => {
  await run("add_pimsm_rp", { instance: "one", address: "192.0.2.1" });
  expect(issued()).toContain("static-rp");
  expect(issued()).toContain("add");
});

test("remove_pimsm_rp builds the requested command", async () => {
  await run("remove_pimsm_rp", { rp_id: "*A" });
  expect(issued()).toContain("static-rp");
  expect(issued()).toContain("remove");
});

test("list_gmp_interfaces builds the requested command", async () => {
  await run("list_gmp_interfaces", {});
  expect(issued()).toContain("/routing");
  expect(issued()).toContain("gmp");
  expect(issued()).toContain("print");
});

test("list_gmp_group_memberships builds the requested command", async () => {
  await run("list_gmp_group_memberships", {});
  expect(issued()).toContain("/routing");
  expect(issued()).toContain("gmp");
  expect(issued()).toContain("print");
});

test("list_gmp_entries builds the requested command", async () => {
  await run("list_gmp_entries", { disabled: false });
  expect(issued()).toContain("disabled=no");
  expect(issued()).toContain("show-ids");
});

test("update_pimsm_rp builds the requested command", async () => {
  await run("update_pimsm_rp", { confirm: true, id: "*A", address: "192.0.2.2" });
  expect(issued()).toContain("address=192.0.2.2");
});

test("update_pimsm_rp refuses unconfirmed writes", async () => {
  expect(
    await run("update_pimsm_rp", {
      id: "*A",
      address: "192.0.2.2",
      confirm: false,
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

test("add_gmp_entry builds the requested command", async () => {
  command.mockResolvedValueOnce('{"*1":"bridge"}').mockResolvedValueOnce("*F");
  await run("add_gmp_entry", { confirm: true, interfaces: "bridge", groups: "239.1.1.1" });
  expect(issued()).toContain("groups=239.1.1.1");
});

test("add_gmp_entry refuses unconfirmed writes", async () => {
  expect(
    await run("add_gmp_entry", {
      interfaces: "bridge",
      groups: "239.1.1.1",
      confirm: false,
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

test("update_gmp_entry builds the requested command", async () => {
  command.mockResolvedValueOnce('{"*1":"bridge"}');
  await run("update_gmp_entry", {
    confirm: true,
    id: "*A",
    interfaces: "bridge",
    groups: "239.1.1.1",
  });
  expect(issued()).toContain("groups=239.1.1.1");
});

test("update_gmp_entry refuses unconfirmed writes", async () => {
  expect(
    await run("update_gmp_entry", {
      id: "*A",
      interfaces: "bridge",
      groups: "239.1.1.1",
      confirm: false,
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

test("remove_gmp_entry builds the requested command", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  await run("remove_gmp_entry", { confirm: true, id: "*A" });
  expect(issued()).toContain("remove");
  expect(issued()).toContain("numbers=*A");
});

test("remove_gmp_entry refuses unconfirmed writes", async () => {
  expect(
    await run("remove_gmp_entry", {
      id: "*A",
      confirm: false,
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

test("list_dhcp_leases builds the requested command", async () => {
  await run("list_dhcp_leases", { server: "lan", dynamic: false });
  expect(issued()).toContain("server=lan");
  expect(issued()).toContain("dynamic=no");
  expect(issued()).toContain("show-ids");
});

test("update_dhcp_lease builds the requested command", async () => {
  await run("update_dhcp_lease", { confirm: true, id: "*A", server: "lan", rate_limit: "5M/5M" });
  expect(issued()).toContain("dynamic=no");
  expect(issued()).toContain("server=lan");
  expect(issued()).toContain("rate-limit=5M/5M");
});

test("update_dhcp_lease refuses unconfirmed writes", async () => {
  expect(
    await run("update_dhcp_lease", {
      id: "*A",
      server: "lan",
      rate_limit: "5M/5M",
      confirm: false,
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

test("lease updates unset editable properties without clearing selectors", async () => {
  const target = { confirm: true, id: "*A", server: "lan" };
  for (const extra of [
    { unset: ["server"] },
    { unset: ["new-server"] },
    { unset: ["unknown"] },
    { rate_limit: "5M/5M", unset: ["rate-limit"] },
  ]) {
    expect(await run("update_dhcp_lease", { ...target, ...extra })).toContain("Error:");
  }
  expect(command).not.toHaveBeenCalled();
  await run("update_dhcp_lease", { ...target, unset: ["rate_limit"] });
  expect(issued()).toContain("set numbers=*A !rate-limit");
});

test("create_dhcp_server builds the requested command", async () => {
  await run("create_dhcp_server", {
    name: "lan",
    interface: "bridge",
    add_dns_entries: true,
    authoritative: "after-10sec-delay",
  });
  expect(issued()).toContain("add-dns-entries=yes");
  expect(issued()).toContain("authoritative=after-10sec-delay");
});

test("add_dhcp_client builds the requested command", async () => {
  await run("add_dhcp_client", {
    interface: "wan",
    default_route_tables: "main:1",
    use_broadcast: "both",
  });
  expect(issued()).toContain("default-route-tables=main:1");
  expect(issued()).toContain("use-broadcast=both");
});

test("set_dhcp_client builds the requested command", async () => {
  command.mockResolvedValueOnce("*A");
  await run("set_dhcp_client", {
    interface: "wan",
    default_route_tables: "main:1",
    use_broadcast: "both",
  });
  expect(issued()).toContain("default-route-tables=main:1");
  expect(issued()).toContain("use-broadcast=both");
});

test("add_ipv6_dhcp_client builds the requested command", async () => {
  await run("add_ipv6_dhcp_client", {
    interface: "wan",
    pool_name: "isp-pd",
    prefix_address_lists: "lan",
    validate_server_duid: true,
  });
  expect(issued()).toContain("prefix-address-lists=lan");
  expect(issued()).toContain("validate-server-duid=yes");
});

test("create_ipv6_dhcp_server builds the requested command", async () => {
  await run("create_ipv6_dhcp_server", {
    name: "dh6",
    interface: "bridge",
    address_pool: "hosts",
    prefix_pool: "pd",
  });
  expect(issued()).toContain("prefix-pool=pd");
});

test("add_ipv6_nd builds the requested command", async () => {
  await run("add_ipv6_nd", { interface: "bridge", pref64: "64:ff9b::/96" });
  expect(issued()).toContain("pref64=64:ff9b::/96");
});

test("set_dns_servers builds the requested command", async () => {
  await run("set_dns_servers", { mdns_repeat_ifaces: "lan,iot", address_list_extra_time: "1m" });
  expect(issued()).toContain("mdns-repeat-ifaces=lan,iot");
  expect(issued()).toContain("address-list-extra-time=1m");
});

test("create_filter_rule builds the requested command", async () => {
  await run("create_filter_rule", { chain: "forward", action: "accept", in_bridge_port: "ether3" });
  expect(issued()).toContain("in-bridge-port=ether3");
});

test("update_filter_rule builds the requested command", async () => {
  await run("update_filter_rule", { rule_id: "*A", in_bridge_port: "ether3" });
  expect(issued()).toContain("in-bridge-port=ether3");
});

test("create_mangle_rule builds the requested command", async () => {
  await run("create_mangle_rule", { chain: "forward", action: "accept", in_bridge_port: "ether3" });
  expect(issued()).toContain("in-bridge-port=ether3");
});

test("update_mangle_rule builds the requested command", async () => {
  await run("update_mangle_rule", { rule_id: "*A", in_bridge_port: "ether3" });
  expect(issued()).toContain("in-bridge-port=ether3");
});

test("create_nat_rule builds the requested command", async () => {
  await run("create_nat_rule", {
    chain: "srcnat",
    action: "accept",
    dst_limit: "10/1s,5,dst-address",
  });
  expect(issued()).toContain("dst-limit=");
});

test("update_nat_rule builds the requested command", async () => {
  await run("update_nat_rule", { rule_id: "*A", dst_limit: "10/1s,5,dst-address" });
  expect(issued()).toContain("dst-limit=");
});

test("create_raw_rule builds the requested command", async () => {
  await run("create_raw_rule", { chain: "prerouting", action: "accept", in_bridge_port: "ether3" });
  expect(issued()).toContain("in-bridge-port=ether3");
});

test("update_raw_rule builds the requested command", async () => {
  await run("update_raw_rule", { rule_id: "*A", in_bridge_port: "ether3" });
  expect(issued()).toContain("in-bridge-port=ether3");
});

test("create_ipv6_filter_rule builds the requested command", async () => {
  await run("create_ipv6_filter_rule", {
    chain: "forward",
    action: "accept",
    in_bridge_port: "ether3",
  });
  expect(issued()).toContain("in-bridge-port=ether3");
});

test("update_ipv6_filter_rule builds the requested command", async () => {
  await run("update_ipv6_filter_rule", { rule_id: "*A", in_bridge_port: "ether3" });
  expect(issued()).toContain("in-bridge-port=ether3");
});

test("create_ipv6_mangle_rule builds the requested command", async () => {
  await run("create_ipv6_mangle_rule", {
    chain: "forward",
    action: "accept",
    in_bridge_port: "ether3",
  });
  expect(issued()).toContain("in-bridge-port=ether3");
});

test("update_ipv6_mangle_rule builds the requested command", async () => {
  await run("update_ipv6_mangle_rule", { rule_id: "*A", in_bridge_port: "ether3" });
  expect(issued()).toContain("in-bridge-port=ether3");
});

test("Netwatch rejects mismatched probe options", async () => {
  expect(
    await run("add_netwatch", { host: "example.org", type: "icmp", record_type: "A" }),
  ).toContain("Error:");
  expect(issued()).toBe("");
});

test("add_netwatch builds the requested command", async () => {
  await run("add_netwatch", {
    host: "example.org",
    type: "dns",
    record_type: "AAAA",
    dns_server: "192.0.2.1",
  });
  expect(issued()).toContain("type=dns");
  expect(issued()).toContain("record-type=AAAA");
  expect(issued()).toContain("dns-server=192.0.2.1");
});

test("update_netwatch builds the requested command", async () => {
  command.mockResolvedValueOnce("*1");
  await run("update_netwatch", {
    host: "example.org",
    id: "*1",
    type: "https-get",
    check_certificate: true,
    http_codes: "200-299",
  });
  expect(issued()).toContain(".id=*1");
  expect(issued()).toContain("type=https-get");
  expect(issued()).toContain("check-certificate=yes");
});

test("ping builds the requested command", async () => {
  await run("ping", { address: "192.0.2.1", vrf: "blue", dscp: 46, ttl: 32 });
  expect(issued()).toContain("vrf=blue");
  expect(issued()).toContain("dscp=46");
  expect(issued()).toContain("ttl=32");
});

test("traceroute builds the requested command", async () => {
  await run("traceroute", { address: "192.0.2.1", vrf: "blue", max_hops: 8, protocol: "udp" });
  expect(issued()).toContain("vrf=blue");
  expect(issued()).toContain("max-hops=8");
  expect(issued()).toContain("protocol=udp");
});

test("trace_path accepts supported inputs", async () => {
  const data = parse("trace_path", { target: "192.0.2.1", vrf: "lab", max_hops: 8 });
  expect(data).toMatchObject({ target: "192.0.2.1", vrf: "lab", max_hops: 8 });
});

test("check_ip_route builds the requested command", async () => {
  await run("check_ip_route", { dst_ip: "192.0.2.1", src_ip: "192.0.2.2" });
  expect(issued()).toContain("once");
  expect(issued()).toContain("dst-ip=192.0.2.1");
  expect(issued()).toContain("src-ip=192.0.2.2");
});

test("create_bridge builds the requested command", async () => {
  await run("create_bridge", {
    name: "lan",
    ra_guard: true,
    confirm_security_disruption: true,
    multicast_querier: true,
  });
  expect(issued()).toContain("ra-guard=yes");
  expect(issued()).toContain("multicast-querier=yes");
});

test("update_bridge builds the requested command", async () => {
  await run("update_bridge", {
    name: "lan",
    ra_guard: true,
    confirm_security_disruption: true,
    multicast_querier: true,
  });
  expect(issued()).toContain("ra-guard=yes");
  expect(issued()).toContain("multicast-querier=yes");
});

test("add_bridge_port builds the requested command", async () => {
  await run("add_bridge_port", {
    bridge: "lan",
    interface: "ether1",
    trusted_ra: false,
    trusted_dhcpv6: true,
  });
  expect(issued()).toContain("trusted-ra=no");
  expect(issued()).toContain("trusted-dhcpv6=yes");
});

test("add_bridge_vlan builds the requested command", async () => {
  await run("add_bridge_vlan", { bridge: "lan", vlan_ids: "99", mvrp_forbidden: "ether3" });
  expect(issued()).toContain("mvrp-forbidden=ether3");
});

test("create_queue_type maps legacy cake flow modes", async () => {
  await run("create_queue_type", { name: "cake-backcompat", cake_flowmode: "host" });
  expect(issued()).toContain("cake-flowmode=hosts");
});

test("create_queue_type builds the requested command", async () => {
  await run("create_queue_type", { name: "q", kind: "codel", codel_ecn: true });
  expect(issued()).toContain("codel-ecn=yes");
});

test("update_queue_type builds the requested command", async () => {
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("value=fq-codel");
  await run("update_queue_type", { name: "q", fq_codel_flows: 128, fq_codel_ecn: false });
  expect(issued()).toContain("fq-codel-flows=128");
  expect(issued()).toContain("fq-codel-ecn=no");
});

test.each(["create_queue_type", "update_queue_type"])(
  "%s checks queue size ranges and compatible text forms",
  (name) => {
    const input = {
      name: "q",
      kind: "sfq",
      sfq_perturb: 0,
      sfq_allot: 0,
      red_avg_packet: 1,
      bfifo_limit: 1000,
      red_burst: 0,
      fq_codel_flows: 65536,
      codel_limit: 0,
    };
    expect(parse(name, input)).toMatchObject(input);
    for (const count of ["0x20", "1K", "1.5k", "32767", 1596])
      expect(parse(name, { ...input, sfq_allot: count })).toMatchObject({ sfq_allot: count });
    for (const bad of [
      { sfq_allot: 32768 },
      { sfq_allot: "33k" },
      { sfq_allot: "1KiB" },
      { sfq_perturb: -1 },
      { red_avg_packet: 65536 },
      { red_min_threshold: -1 },
      { pfifo_limit: "0" },
      { bfifo_limit: 999 },
      { pcq_limit: 0 },
      { fq_codel_flows: 4294967296 },
    ])
      expect(() => parse(name, { ...input, ...bad })).toThrow();
  },
);
test("queue algorithm and parameters must match on the selected row", async () => {
  const input = { name: "old", new_name: "new", kind: "sfq", sfq_allot: 1596 };
  for (const [saved, result] of [
    ["v=sfq\nv=1596", "updated successfully"],
    ["v=sfq\nv=1514", "unconfirmed"],
    ["v=pfifo\nv=1596", "unconfirmed"],
    ["v=sfq", "unconfirmed"],
  ] as const) {
    command
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("name=new")
      .mockResolvedValueOnce(saved);
    expect(await run("update_queue_type", input)).toContain(result);
    expect(command.mock.lastCall?.[0]).toContain("/queue type find where .id=*F and name=new");
    expect(command.mock.lastCall?.[0]).toContain('{"kind";"sfq-allot"}');
  }
  expect(issued()).toContain("/queue type set kind=sfq name=new sfq-allot=1596 numbers=*F");
});
test("queue type creation pins PCQ sizes to KiB and compares classifier sets", async () => {
  const input = {
    name: "client",
    kind: "pcq",
    pcq_limit: "50K",
    pcq_total_limit: "2500KiB",
    pcq_classifier: "dst-port,src-address,dst-port",
  };
  for (const [saved, expected] of [
    ["50", "created successfully"],
    ["50000", "unconfirmed"],
  ] as const) {
    command
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(`v=pcq\nv=${saved}\nv=2500\nv=src-address;dst-port`)
      .mockResolvedValueOnce("name=client");
    expect(await run("create_queue_type", input)).toContain(expected);
    expect(command.mock.calls[0]?.[0]).toContain("pcq-limit=50 pcq-total-limit=2500 ");
    command.mockClear();
  }
});
test("CAKE preserves ordered overhead presets and checks sparse settings and exact microseconds", async () => {
  const input = {
    name: "cake",
    kind: "cake",
    cake_overhead_scheme: "ethernet,ether-vlan,ether-vlan",
    cake_rtt_scheme: "none",
    cake_rtt: "15.001ms",
    cake_autorate_ingress: false,
    cake_memlimit: "0",
  };
  for (const [rtt, scheme, result] of [
    ["015001", "ethernet;ether-vlan;ether-vlan", "updated successfully"],
    ["015", "ethernet;ether-vlan;ether-vlan", "unconfirmed"],
    ["015001", "ethernet;ether-vlan", "unconfirmed"],
  ] as const) {
    command
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("name=cake")
      .mockResolvedValueOnce(`v=cake\nv=\nv=00:00:00.${rtt}\nv=${scheme}\nv=\nv=`);
    expect(await run("update_queue_type", input)).toContain(result);
  }
});
test("queue type readers keep stable IDs apart from value-list", async () => {
  command.mockResolvedValueOnce("*F name=q kind=pcq");
  expect(
    await run("list_queue_types", {
      exact_name: "q",
      kind_filter: "pcq",
      default: false,
      print_mode: "detail",
      show_ids: true,
    }),
  ).toContain("*F");
  expect(issued()).toBe("/queue type print detail show-ids where kind=pcq name=q !default");
  expect(await run("list_queue_types", { print_mode: "value-list", show_ids: true })).toContain(
    "omits IDs",
  );
});
test("queue reset previews disclose placement and send the normalized PCQ limit", async () => {
  for (const [menu, required] of [
    ["/queue/type", ["name"]],
    ["/queue/simple", ["name", "target", "disabled"]],
    ["/queue/tree", ["name", "parent", "disabled"]],
  ] as const) {
    const fields = JSON.parse(
      (await run("describe_routeros_fields", { menu, operation: "reset" })) as string,
    );
    expect(fields.reset.required).toEqual(required);
  }
  const input = {
    menu: "/queue/type",
    id: "*A",
    properties: { name: "lab", kind: "pcq", "pcq-limit": "50K" },
  };
  const inspect =
    "self reset cmd\nchild numbers arg\nchild name arg\nchild kind arg\nchild pcq-limit arg";
  const prepare = () =>
    command
      .mockResolvedValueOnce(inspect)
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*A name=lab");
  prepare();
  const plan = JSON.parse((await run("reset_routeros_properties", input)) as string);
  expect(plan.command).toContain("kind=pcq pcq-limit=50");
  prepare()
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*A name=lab")
    .mockResolvedValueOnce("v=pcq\nv=50000");
  expect(
    await run("reset_routeros_properties", { ...input, confirm_target: plan.confirm_target }),
  ).toContain("unconfirmed");
});
test.each(["update_queue_type", "update_rip_instance"])(
  "%s never renames missing or ambiguous rows",
  async (name) => {
    for (const reply of ["", "*1;*2"]) {
      command.mockResolvedValueOnce(reply);
      expect(await run(name, { name: "old", new_name: "new" })).toMatch(/^Error:/);
    }
    expect(command).toHaveBeenCalledTimes(2);
  },
);
test("renaming a RIP instance verifies the new name and original ID", async () => {
  command
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("*B name=new");
  expect(await run("update_rip_instance", { name: "old", new_name: "new" })).toContain(
    "'new' updated",
  );
  expect(issued()).toContain("/routing rip instance set name=new numbers=*B");
  expect(issued()).toContain(
    '/routing rip instance print detail show-ids where .id=*B and ([:tostr $"name"]="new")',
  );
});
test("queue writes reject ignored catch-alls, partial references and lossy schedules", async () => {
  for (const dst of ["0.0.0.0/0", "::/0"])
    expect(await run("update_simple_queue", { name: "q", dst })).toContain("unset dst");
  expect(await run("update_simple_queue", { name: "q", target: "::/0,192.0.2.1" })).toContain(
    "Use /0 alone",
  );
  for (const time of ["8h-18h", "1.5s-10s,mon"])
    expect(() => parse("update_simple_queue", { name: "q", time })).toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("");
  expect(await run("create_queue_tree", { name: "q", parent: "glo" })).toContain("complete parent");
  expect(issued()).not.toContain("/queue tree add");
});

test.each([
  ["0.1/1", "2M/4M", "8h-18h,mon,fri", "updated successfully"],
  ["0.1/1", "2M/2M", "8h-18h,mon,fri", "unconfirmed"],
  ["0.1/1", "2M/4M", "8h-18h,mon", "unconfirmed"],
  ["0.1/0.1", "2M/4M", "8h-18h,mon,fri", "unconfirmed"],
])(
  "simple queue compares both directions and the whole schedule %s %s %s",
  async (bucket, rate, time, expected) => {
    command
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(`found\nv=${bucket}\nv=${rate}\nv=${time}`)
      .mockResolvedValueOnce("name=q");
    expect(
      await run("update_simple_queue", {
        name: "q",
        bucket_size: ".1/1.",
        max_limit: "2000k/4M",
        time: "08:00-18:00,fri,mon",
      }),
    ).toContain(expected);
    expect(issued()).toContain("bucket-size=0.1/1");
    expect(issued()).toContain("/queue simple find where .id=*F and name=q");
  },
);

test("interface queue assignments require the requested type on the selected row", async () => {
  command
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("*C")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("found\nv=other");
  expect(await run("update_queue_interface", { interface_id: "ether2", queue: "lab" })).toContain(
    "unconfirmed",
  );
  expect(issued()).toContain("/queue interface set numbers=*B queue=*C");
});

test("queue insertion verifies adjacency using actual IDs", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("found\nv=192.0.2.1/32")
    .mockResolvedValueOnce("*A\n*F");
  expect(
    await run("create_simple_queue", { name: "q", target: "192.0.2.1", place_before: "*A" }),
  ).toContain("NOT applied");
});

test.each(["create_simple_queue", "update_simple_queue"])(
  "%s expands single values only for directional fields",
  async (tool) => {
    command.mockResolvedValueOnce("*F");
    if (tool === "update_simple_queue") command.mockResolvedValueOnce("*A");
    await run(tool, {
      name: "q",
      target: "192.0.2.1",
      priority: "1",
      max_limit: "5M",
      limit_at: "1M/2M",
      burst_limit: "6M",
      burst_threshold: "4M",
      burst_time: "8s",
      bucket_size: "0.1",
      queue: "default",
      total_max_limit: "8M",
    });
    for (const entry of [
      "priority=1/1",
      "max-limit=5M/5M",
      "limit-at=1M/2M",
      "burst-limit=6M/6M",
      "burst-threshold=4M/4M",
      "burst-time=8s/8s",
      "bucket-size=0.1/0.1",
      "queue=*F/*F",
      "total-max-limit=8M",
    ])
      expect(issued()).toContain(entry);
    expect(issued()).not.toContain("total-max-limit=8M/");
    for (const priority of ["0", "9/1", "1/", "1/2/3"])
      expect(() => parse(tool, { name: "q", target: "192.0.2.1", priority })).toThrow();
  },
);
test("queue preview expands symmetric caps and priorities", async () => {
  const target = "192.0.2.1";
  expect(
    await run("apply_traffic_shaping", {
      classes: [{ name: "q", target, max_limit: "2M", priority: 3 }],
      apply: false,
    }),
  ).toContain("max-limit=2M/2M priority=3/3");
  expect(command).not.toHaveBeenCalled();
});
test("simple queue copies confirm the insertion position and preserve enabled state", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*C")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("found\nv=192.0.2.1/32")
    .mockResolvedValueOnce("*C\n*A");
  expect(
    await run("create_simple_queue", {
      name: "q",
      target: "192.0.2.1",
      copy_from: "*A",
      place_before: "*A",
    }),
  ).toContain("was applied");
  expect(issued()).toContain("copy-from=*A place-before=*A]");
  expect(issued()).not.toContain("disabled=");
});
test.each([
  ["create_queue_tree", { name: "q", parent: "global" }, "disabled"],
  ["create_queue_type", { name: "q" }, "kind"],
  ["add_graphing_interface", {}, "interface"],
  ["add_graphing_queue", {}, "simple-queue"],
  ["add_graphing_resource", {}, "allow-address"],
] as const)("%s does not send implicit fields on copy", async (tool, args, key) => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  if (tool === "create_queue_type") command.mockResolvedValueOnce("v=sfq");
  if (tool === "create_queue_tree") command.mockResolvedValueOnce("found\nv=global");
  expect(await run(tool, { ...args, copy_from: "*A" })).toContain("verified *F");
  expect(issued()).not.toContain(` ${key}=`);
});
test.each(["queue", "interface", "resource"])(
  "7.25.3 discards graphing %s comments",
  async (kind) => {
    const menu = `/tool/graphing/${kind}`;
    expect(await run(`add_graphing_${kind}`, { comment: "lab" })).toContain("discards");
    expect(
      await run("edit_routeros_item", {
        menu,
        id: "*A",
        properties: { comment: "lab" },
        confirm_target: `${menu} *A`,
      }),
    ).toContain("discards");
    expect(command).not.toHaveBeenCalled();
  },
);
test("queue reset previews both directions before applying", async () => {
  const base = { menu: "/queue/simple", id: "*A" };
  command
    .mockResolvedValueOnce(
      "self reset cmd\nchild numbers arg\nchild name arg\nchild target arg\nchild disabled arg\nchild max-limit arg\nchild priority arg",
    )
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*A name=q");
  const preview = await run("reset_routeros_properties", {
    ...base,
    properties: { name: "q", target: "192.0.2.1", disabled: true, "max-limit": "1M", priority: 4 },
  });
  expect(preview).toContain("max-limit=1M/1M");
  expect(preview).toContain("priority=4/4");
  expect(command).toHaveBeenCalledTimes(3);
  command.mockClear();
  expect(
    await run("reset_routeros_properties", { ...base, properties: { priority: "1/9" } }),
  ).toContain("Invalid upload/download");
  expect(command).not.toHaveBeenCalled();
});
test("create_simple_queue builds the requested command", async () => {
  await run("create_simple_queue", { name: "q", target: "192.0.2.1", total_priority: 4 });
  expect(issued()).toContain("total-priority=4");
});

test("update_simple_queue builds the requested command", async () => {
  command.mockResolvedValueOnce("*A");
  await run("update_simple_queue", { name: "q", total_max_limit: "5M" });
  expect(issued()).toContain("total-max-limit=5M");
});

test("create_wireguard_interface builds the requested command", async () => {
  await run("create_wireguard_interface", { name: "wg1", vrf: "blue" });
  expect(issued()).toContain("vrf=blue");
});

test("update_wireguard_interface builds the requested command", async () => {
  await run("update_wireguard_interface", { name: "wg1", vrf: "blue" });
  expect(issued()).toContain("vrf=blue");
});

test("add_wireguard_peer builds the requested command", async () => {
  await run("add_wireguard_peer", {
    interface: "wg1",
    public_key: "test",
    allowed_address: "192.0.2.1/32",
    client_allowed_address: "10.0.0.0/8",
  });
  expect(issued()).toContain("client-allowed-address=10.0.0.0/8");
});

test("update_wireguard_peer builds the requested command", async () => {
  await run("update_wireguard_peer", { peer_id: "*A", client_allowed_address: "10.0.0.0/8" });
  expect(issued()).toContain("client-allowed-address=10.0.0.0/8");
});

test("add_container builds the requested command", async () => {
  command.mockResolvedValueOnce("0");
  await run("add_container", {
    interface: "veth1",
    root_dir: "disk/one",
    name: "one",
    remote_image: "lab:1",
    restart_policy: "on-failure",
    hosts: "router=192.0.2.1",
    ignore_remote_image_change: false,
    tmpfs: "64M@/tmp",
    stop_on_unhealthy: false,
  });
  expect(issued()).toContain("restart-policy=on-failure");
  expect(issued()).toContain("ignore-remote-image-change=no");
  expect(issued()).toContain("tmpfs=/tmp:64M:01777");
  expect(issued()).toContain("hosts=router:192.0.2.1");
  expect(issued()).toContain("stop-on-unhealthy=no");
});

test("update_container builds the requested command", async () => {
  command.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("confirmed-stopped");
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(
      'healthcheck-cmd="private-command" healthcheck-status="good, private-result"',
    );
  const result = await run("update_container", {
    id: "*A",
    healthcheck_retries: 5,
    shm_size: "32M",
    healthcheck_cmd: "private-command",
  });
  expect(result).not.toContain("private-");
  expect(issued()).toContain("healthcheck-cmd=private-command");
  expect(issued()).toContain("healthcheck-retries=5");
  expect(issued()).toContain("shm-size=32M");
});

test("update_user_manager_profile builds the requested command", async () => {
  await run("update_user_manager_profile", { confirm: true, id: "*A", validity: "2d" });
  expect(issued()).toContain("validity=2d");
});

test("update_user_manager_profile refuses unconfirmed writes", async () => {
  expect(
    await run("update_user_manager_profile", {
      id: "*A",
      validity: "2d",
      confirm: false,
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

test("update_user_manager_limitation builds the requested command", async () => {
  await run("update_user_manager_limitation", { confirm: true, id: "*A", transfer_limit: "1G" });
  expect(issued()).toContain("transfer-limit=1G");
});

test("update_user_manager_limitation refuses unconfirmed writes", async () => {
  expect(
    await run("update_user_manager_limitation", {
      id: "*A",
      transfer_limit: "1G",
      confirm: false,
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

test("update_user_manager_router builds the requested command", async () => {
  await run("update_user_manager_router", { confirm: true, id: "*A", coa_port: 3799 });
  expect(issued()).toContain("coa-port=3799");
});

test("update_user_manager_router refuses unconfirmed writes", async () => {
  expect(
    await run("update_user_manager_router", {
      id: "*A",
      coa_port: 3799,
      confirm: false,
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

test("service lookups can isolate static row IDs without changing default lists", async () => {
  await run("list_ip_services", {});
  expect(command.mock.calls.at(-1)?.[0]).toBe("/ip service print detail");
  await run("list_ip_services", { show_ids: true, static_only: true });
  expect(command.mock.calls.at(-1)?.[0]).toBe("/ip service print detail show-ids where !dynamic");
  await run("get_ip_service", { name: "api-ssl", show_ids: true, static_only: true });
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    "/ip service print detail show-ids where name=api-ssl and !dynamic",
  );
});

test("service edits enforce RouterOS session bounds and reject ignored TLS settings", async () => {
  const submit = (extra: Record<string, unknown>) =>
    run("set_ip_service", { name: "api", ...extra });
  for (const max_sessions of [0, 1001])
    expect(() => parse("set_ip_service", { name: "api", max_sessions })).toThrow();
  expect(() => parse("set_ip_service", { name: "api", address: "  " })).toThrow();
  expect(await submit({ tls_version: "min-1.2" })).toContain("TLS settings");
  expect(await submit({ name: "www-ssl", certificate: "none", tls_version: "only-1.3" })).toContain(
    "requires a service certificate",
  );
  expect(issued()).toBe("");
  expect(await submit({ preview: true, max_sessions: 1000 })).toContain("max-sessions=1000");
});

test("set_ip_service builds the requested command", async () => {
  await run("set_ip_service", { name: "www-ssl", max_sessions: 10, tls_version: "only-1.2" });
  expect(issued()).toContain("max-sessions=10");
  expect(issued()).toContain("tls-version=only-1.2");
});

test("set_ip_service previews SSH access changes before confirmation", async () => {
  const change = { name: "ssh", available_from: "192.0.2.0/24" };
  command.mockResolvedValueOnce("name=ssh port=22");
  expect(await run("set_ip_service", change)).toContain("port=22");
  expect(issued()).not.toContain("service set");
  await run("set_ip_service", { ...change, confirm_ssh_change: true });
  expect(issued()).toContain("available-from=192.0.2.0/24");
});

test("describe_routeros_fields discovers fields without a write or a device probe", async () => {
  expect(
    await run("describe_routeros_fields", {
      menu: "/ip/dhcp-server/lease",
      operation: "add",
      field: "rate-limit",
    }),
  ).toContain("rate-limit");
  expect(issued()).toBe("");
});

test("describe_routeros_fields intersects the device and local policies", async () => {
  command.mockResolvedValueOnce("child rate-limit arg\nchild private-key arg");
  const result = await run("describe_routeros_fields", {
    menu: "/ip/dhcp-server/lease",
    operation: "add",
    live: true,
  });
  expect(result).toContain('"advertised":true');
  expect(result).not.toContain("private-key");
  expect(issued()).toContain("/console inspect");
});

test("create_ppp_profile builds the requested command", async () => {
  await run("create_ppp_profile", { name: "branch", interface_list: "clients", use_ipv6: "yes" });
  expect(issued()).toContain("interface-list=clients");
  expect(issued()).toContain("use-ipv6=yes");
});

test("update_ppp_profile builds the requested command", async () => {
  await run("update_ppp_profile", { name: "branch", interface_list: "clients", use_ipv6: "yes" });
  expect(issued()).toContain("interface-list=clients");
  expect(issued()).toContain("use-ipv6=yes");
});

test("create_ipsec_policy builds the requested command", async () => {
  command.mockResolvedValueOnce("1");
  await run("create_ipsec_policy", { ipsec_protocols: "esp", place_before: "*1" });
  expect(issued()).toContain("ipsec-protocols=esp");
  expect(issued()).toContain("place-before=*1");
});

test("TFTP rules preserve read-only defaults and encode transfer options", async () => {
  const rule = { req_filename: "boot", real_filename: "boot.bin" };
  await run("add_tftp_rule", rule);
  expect(issued()).toContain("read-only=yes");
  expect(issued()).not.toMatch(/allow-overwrite|allow-rollover|reading-window-size/);
  await run("add_tftp_rule", {
    ...rule,
    allow_overwrite: false,
    allow_rollover: true,
    reading_window_size: "pipelining",
  });
  expect(issued()).toContain(
    "allow-overwrite=no allow-rollover=yes reading-window-size=pipelining",
  );
  expect(() => parse("add_tftp_rule", { ...rule, reading_window_size: 4 })).toThrow();
});

test("add_hotspot_user builds the requested command", async () => {
  command.mockResolvedValueOnce("*F");
  await run("add_hotspot_user", {
    confirm: true,
    name: "guest",
    password: "secret",
    email: "guest@example.test",
    routes: "192.0.2.0/24 198.51.100.1 1",
    limit_bytes_total: 1024,
  });
  expect(issued()).toContain("name=guest");
  expect(issued()).toContain("email=guest@example.test");
  expect(issued()).toContain('routes="192.0.2.0/24 198.51.100.1 1"');
  expect(issued()).toContain("disabled=yes");
  expect(issued()).toContain("limit-bytes-total=1024");
});

test("add_hotspot_user refuses unconfirmed writes", async () => {
  expect(
    await run("add_hotspot_user", {
      name: "guest",
      password: "secret",
      limit_bytes_total: 1024,
      confirm: false,
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

test("update_hotspot_user builds the requested command", async () => {
  await run("update_hotspot_user", { id: "*A", confirm: true, address: "192.0.2.1" });
  expect(issued()).toContain("address=192.0.2.1");
});

test.each([
  ["add_ospf_area", { name: "new", area_id: "0.0.0.5", instance: "trans" }, "instance"],
  ["add_ospf_interface_template", { area: "trans", copy_from: "*B" }, "area"],
  ["add_ospf_area_range", { area: "trans", prefix: "192.0.2.0/24" }, "area"],
  [
    "reset_routeros_properties",
    { menu: "/routing/ospf/area", id: "*A", properties: { instance: "trans", disabled: true } },
    "instance",
  ],
  [
    "reset_routeros_properties",
    { menu: "/routing/ospf/area/range", id: "*A", properties: { area: "trans", disabled: true } },
    "area",
  ],
  [
    "add_routeros_item",
    {
      menu: "/routing/ospf/static-neighbor",
      confirm_menu: "/routing/ospf/static-neighbor",
      properties: { area: "trans", address: "192.0.2.1" },
    },
    "area",
  ],
  [
    "edit_routeros_item",
    {
      menu: "/routing/ospf/area",
      confirm_target: "/routing/ospf/area *A",
      id: "*A",
      properties: { instance: "trans" },
    },
    "instance",
  ],
] as const)("%s rejects abbreviated OSPF parents before writing", async (tool, args, parent) => {
  command.mockResolvedValueOnce("0");
  expect(await run(tool, args)).toContain("exact OSPF");
  expect(issued()).toBe(`/routing ospf ${parent} print count-only where name=trans`);
});

test("OSPF distinguishes empty legends and headings from rows", async () => {
  command
    .mockResolvedValueOnce("Flags: D - dynamic")
    .mockResolvedValueOnce("AREA TYPE ID ORIGINATOR")
    .mockResolvedValueOnce("Flags: D - dynamic\n0 D state=Full");
  expect(await run("list_ospf_neighbors", {})).toContain("No OSPF neighbors");
  expect(await run("list_ospf_lsa", {})).toContain("empty");
  expect(await run("list_ospf_neighbors", {})).toContain("state=Full");
});

test("add_ospf_interface_template builds the requested command", async () => {
  await run("add_ospf_interface_template", { area: "backbone", use_bfd: true });
  expect(issued()).toContain("use-bfd=yes");
});

test("add_ospf_instance builds the requested command", async () => {
  await run("add_ospf_instance", { name: "ospf", routing_table: "blue" });
  expect(issued()).toContain("routing-table=blue");
});

test("add_igmp_proxy_mfc builds the requested command", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F");
  await run("add_igmp_proxy_mfc", {
    confirm: true,
    group: "239.1.1.1",
    source: "192.0.2.1",
    upstream_interface: "wan",
  });
  expect(issued()).toContain("group=239.1.1.1");
});

test("add_igmp_proxy_mfc refuses unconfirmed writes", async () => {
  expect(
    await run("add_igmp_proxy_mfc", {
      group: "239.1.1.1",
      source: "192.0.2.1",
      upstream_interface: "wan",
      confirm: false,
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

test("update_igmp_proxy_mfc builds the requested command", async () => {
  await run("update_igmp_proxy_mfc", {
    confirm: true,
    id: "*A",
    group: "239.1.1.1",
    source: "192.0.2.1",
    upstream_interface: "wan",
  });
  expect(issued()).toContain("group=239.1.1.1");
});

test("update_igmp_proxy_mfc refuses unconfirmed writes", async () => {
  expect(
    await run("update_igmp_proxy_mfc", {
      id: "*A",
      group: "239.1.1.1",
      source: "192.0.2.1",
      upstream_interface: "wan",
      confirm: false,
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

test("remove_igmp_proxy_mfc builds the requested command", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  await run("remove_igmp_proxy_mfc", { confirm: true, id: "*A" });
  expect(issued()).toContain("remove");
  expect(issued()).toContain("numbers=*A");
});

test("remove_igmp_proxy_mfc refuses unconfirmed writes", async () => {
  expect(
    await run("remove_igmp_proxy_mfc", {
      id: "*A",
      confirm: false,
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

test("set_traffic_flow_settings builds the requested command", async () => {
  await run("set_traffic_flow_settings", {
    packet_sampling: true,
    sampling_interval: 50,
    sampling_space: 5,
  });
  expect(issued()).toContain("packet-sampling=yes");
  expect(issued()).toContain("sampling-interval=50");
});

test("add_logging_action builds the requested command", async () => {
  await run("add_logging_action", {
    name: "collector",
    target: "remote",
    remote_protocol: "tls",
    check_certificate: true,
  });
  expect(issued()).toContain("remote-protocol=tls");
  expect(issued()).toContain("check-certificate=yes");
});

test("create_bonding_interface builds the requested command", async () => {
  command.mockResolvedValueOnce("*1").mockResolvedValueOnce("*2").mockResolvedValue("*A");
  await run("create_bonding_interface", {
    name: "bond",
    slaves: "ether1,ether2",
    lacp_mode: "active",
    min_links: 2,
  });
  expect(issued()).toContain("lacp-mode=active");
  expect(issued()).toContain("min-links=2");
});

test("update_bonding_interface builds the requested command", async () => {
  command.mockResolvedValueOnce("*1").mockResolvedValueOnce("*2").mockResolvedValue("*A");
  await run("update_bonding_interface", {
    name: "bond",
    slaves: "ether1,ether2",
    lacp_mode: "active",
    min_links: 2,
  });
  expect(issued()).toContain("lacp-mode=active");
  expect(issued()).toContain("min-links=2");
});

test.each([
  ["create_bridge", "bridge", "add", { name: "lab", hello_time: "1s" }, "hello-time", "1s", "lab"],
  [
    "update_bridge",
    "bridge",
    "set",
    { name: "lab", new_name: "newlab", hello_time: "10s" },
    "hello-time",
    "10s",
    "newlab",
  ],
  [
    "create_vlan_interface",
    "vlan",
    "add",
    { name: "guest", vlan_id: 100, interface: "bridge", l3_hw_offloading: false },
    "l3-hw-offloading",
    "no",
    "guest",
  ],
  [
    "update_vlan_interface",
    "vlan",
    "set",
    { name: "guest", new_name: "renamed", l3_hw_offloading: true, confirm_l3_offloading: true },
    "l3-hw-offloading",
    "yes",
    "renamed",
  ],
] as const)(
  "%s checks for %s support and verifies the saved value",
  async (name, menu, op, input, key, value, target) => {
    const inspect = `child ${key} arg`;
    command.mockResolvedValueOnce(`child ${key}-status arg`);
    expect(await run(name, input)).toContain("No change sent");
    expect(command).toHaveBeenCalledTimes(1);
    expect(issued()).toContain(`interface,${menu},${op}`);
    const replies = (count: string) => {
      command.mockResolvedValueOnce(inspect);
      if (name === "create_vlan_interface") command.mockResolvedValueOnce("1");
      if (op === "set") command.mockResolvedValueOnce("*F").mockResolvedValueOnce("0");
      command.mockResolvedValueOnce("");
      if (op === "set") command.mockResolvedValueOnce("1");
      command.mockResolvedValueOnce(count);
    };
    replies("0");
    expect(await run(name, input)).toContain("unconfirmed");
    replies("1");
    if (menu === "bridge") command.mockResolvedValueOnce("found");
    command.mockResolvedValueOnce("verified");
    expect(await run(name, input)).toContain("successfully");
    const checkIndex = menu === "bridge" ? -3 : -2;
    expect(command.mock.calls.at(checkIndex - (op === "set" ? 2 : 1))?.[0]).toContain(
      `${key}=${value}`,
    );
    expect(command.mock.calls.at(checkIndex)?.[0]).toBe(
      `/interface ${menu} print count-only where ${op === "set" ? ".id=*F and " : ""}name=${target} and ${key}=${value}`,
    );
  },
);
test.each([
  ["update_bridge", "/interface bridge", "/interface"],
  ["update_vlan_interface", "/interface vlan", "/interface"],
  ["update_ip_dhcp_relay", "/ip dhcp-relay", "/ip dhcp-relay"],
])("%s renames only the original row", async (name, path, scope) => {
  const data = { name: "old", new_name: "new" };
  for (const selector of ["", "*A;*B"]) {
    command.mockClear().mockResolvedValueOnce(selector);
    expect(await run(name, data)).toContain("exactly one");
    expect(issued()).toBe(`:put [${path} find where name=old]`);
  }
  command.mockClear().mockResolvedValueOnce("*A").mockResolvedValueOnce("1");
  expect(await run(name, data)).toContain("Duplicate");
  expect(command.mock.calls[1]?.[0]).toBe(`${scope} print count-only where name=new`);
  command
    .mockClear()
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0");
  expect(await run(name, data)).toContain("unconfirmed");
  expect(command.mock.calls[2]?.[0]).toBe(`${path} set numbers=*A name=new`);
  expect(command.mock.calls[3]?.[0]).toBe(`${path} print count-only where .id=*A and name=new`);
});

test("bridge hello time and hardware routing reject unsafe or ambiguous changes before IO", async () => {
  for (const hello_time of ["0s", "11s", "2m", "1s;"])
    expect(() => parse("create_bridge", { name: "lab", hello_time })).toThrow();
  expect(
    await run("update_bridge", { name: "lab", hello_time: "2s", unset: ["hello_time"] }),
  ).toContain("explicitly");
  for (const [tool, input] of [
    ["create_vlan_interface", { name: "guest", interface: "bridge", vlan_id: 100 }],
    ["update_vlan_interface", { name: "guest" }],
  ] as const) {
    expect(await run(tool, { ...input, l3_hw_offloading: true })).toContain(
      "confirm_l3_offloading",
    );
  }
  for (const prop of ["l3-hw-offloading", "l3_hw_offloading"]) {
    expect(await run("update_vlan_interface", { name: "lab", unset: [prop] })).toContain(
      "explicitly",
    );
  }
  expect(command).not.toHaveBeenCalled();
});

test("create_vlan_interface builds the requested command", async () => {
  await run("create_vlan_interface", {
    name: "guest",
    vlan_id: 100,
    interface: "bridge",
    mvrp: true,
  });
  expect(issued()).toContain("mvrp=yes");
});

test("update_vlan_interface preserves an explicit MVRP disable", async () => {
  await run("update_vlan_interface", { name: "vlan100", mvrp: false, arp: "local-proxy-arp" });
  expect(issued()).toContain("mvrp=no");
  expect(issued()).toContain("arp=local-proxy-arp");
});

test.each([
  ["local-mapping", ["dst-address", "vrf"], "!dst-address !vrf"],
  ["remote-mapping", ["vrf"], "!vrf"],
  ["neighbor", ["send-targeted"], "!send-targeted"],
] as const)(
  "LDP %s exposes the exact unset fields and checks static ownership",
  async (kind, keys, expected) => {
    const menu = `/mpls/ldp/${kind}`;
    const { edit, fields } = JSON.parse(
      (await run("describe_routeros_fields", { menu, operation: "unset" })) as string,
    );
    expect(fields.map((f: { name: string }) => f.name)).toEqual(
      kind === "neighbor" ? [...keys, "tcp-md5-key"] : keys,
    );
    expect(
      fields.every(
        (f: { can_unset: boolean; input_key: string }) => f.can_unset && f.input_key === "unset",
      ),
    ).toBe(true);
    const args = {
      ...edit.fixed_arguments,
      id: "*A",
      confirm: true,
      unset: keys.map((k) => k.replaceAll("-", "_")),
      comment: "",
    };
    if (kind !== "neighbor")
      command
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce("")
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce(`found${"\nv=".repeat(keys.length)}`);
    expect(await run(edit.tool, args)).toContain("presence verified");
    expect(command.mock.calls[0]?.[0]).toContain("and !dynamic");
    expect(command.mock.calls[1]?.[0]).toBe(
      `/mpls ldp ${kind} set numbers=*A comment="" ${expected}`,
    );
    expect(command.mock.calls[2]?.[0]).toContain("and !dynamic");
    command.mockClear().mockResolvedValueOnce("0");
    expect(await run(edit.tool, args)).toMatch(/^Error:/);
    expect(command).toHaveBeenCalledTimes(1);
  },
);
test("LDP refuses incompatible unset requests before any router access", async () => {
  const tool = "manage_ldp_mapping",
    base = { action: "set", confirm: true, id: "*A", direction: "local", unset: ["dst-address"] };
  for (const changes of [
    { direction: "remote" },
    { action: "remove" },
    { action: "add", id: undefined, label: 101, dst_address: "192.0.2.0/24", unset: ["vrf"] },
    { unset: ["dst-address", "dst_address"] },
    { dst_address: "192.0.2.0/24" },
  ])
    expect(await run(tool, { ...base, ...changes })).toMatch(/^Error:/);
  expect(() => parse(tool, { ...base, unset: ["label"] })).toThrow();
  expect(() =>
    parse("manage_ldp_neighbor", { action: "set", id: "*A", confirm: true, unset: ["transport"] }),
  ).toThrow();
  expect(command).not.toHaveBeenCalled();
});
test("manage_ldp_mapping builds the requested command", async () => {
  command
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("found\nv=192.0.2.0/24\nv=101");
  expect(
    await run("manage_ldp_mapping", {
      action: "add",
      confirm: true,
      direction: "local",
      dst_address: "192.0.2.0/24",
      label: 101,
    }),
  ).toContain("presence verified");
  expect(issued()).toContain("local-mapping");
  expect(issued()).toContain("and !dynamic");
  expect(issued()).toContain("label=101");
});

test("manage_ldp_mapping requires a stable ID for removal", async () => {
  expect(
    await run("manage_ldp_mapping", { action: "remove", confirm: true, direction: "local" }),
  ).toContain("Error:");
  expect(issued()).toBe("");
});

test("manage_ldp_neighbor builds the requested command", async () => {
  command.mockResolvedValueOnce("*F");
  await run("manage_ldp_neighbor", {
    action: "add",
    confirm: true,
    transport: "192.0.2.2",
    send_targeted: true,
  });
  expect(issued()).toContain("send-targeted=yes");
});

test("manage_ldp_neighbor requires a stable ID for removal", async () => {
  expect(await run("manage_ldp_neighbor", { action: "remove", confirm: true })).toContain("Error:");
  expect(issued()).toBe("");
});

test("manage_switch_vlan builds the requested command", async () => {
  command
    .mockResolvedValueOnce("self add cmd\nchild switch arg\nchild ports arg\nchild vlan-id arg")
    .mockResolvedValueOnce("*F");
  await run("manage_switch_vlan", {
    action: "add",
    confirm: true,
    switch: "switch1",
    ports: "ether2",
    vlan_id: 123,
  });
  expect(issued()).toContain("vlan-id=123");
});

test("manage_switch_vlan requires a stable ID for removal", async () => {
  expect(await run("manage_switch_vlan", { action: "remove", confirm: true })).toContain("Error:");
  expect(issued()).toBe("");
});

test("manage_switch_host builds the requested command", async () => {
  command.mockResolvedValueOnce("*F");
  await run("manage_switch_host", {
    action: "add",
    confirm: true,
    switch: "switch1",
    ports: "ether2",
    mac_address: "02:11:22:33:44:55",
    share_vlan_learned: false,
  });
  expect(issued()).toContain("ports=ether2");
  expect(issued()).toContain("share-vlan-learned=no");
});

test("switch host VLANs include zero, 4095 and auto while VLAN membership caps at 4095", async () => {
  for (const vlan_id of [0, 4095, "auto"]) {
    command
      .mockReset()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1");
    await run("manage_switch_host", {
      action: "set",
      confirm: true,
      id: "*A",
      vlan_id,
      mirror: false,
      copy_to_cpu: false,
      redirect_to_cpu: false,
    });
    expect(issued()).toContain(`vlan-id=${vlan_id} mirror=no copy-to-cpu=no redirect-to-cpu=no`);
  }
  expect(() =>
    parse("manage_switch_vlan", { action: "set", confirm: true, id: "*A", vlan_id: 4096 }),
  ).toThrow();
});
test("switch ACL numeric limits apply to both creation and editing while edits can still clear values", async () => {
  const values = {
    vlan_id: 4095,
    new_vlan_id: 0,
    vlan_priority: 7,
    new_vlan_priority: 0,
    traffic_class: 255,
    dscp: 63,
    flow_label: 1048575,
    rate: 4294967295,
  };
  for (const [name, target] of [
    ["add_switch_rule", { switch: "switch1", ports: "ether2" }],
    ["update_switch_rule", { rule_id: "*A" }],
  ] as const) {
    expect(parse(name, { ...target, ...values })).toMatchObject(values);
    for (const [k, v] of Object.entries({ ...values, new_vlan_id: 4095, new_vlan_priority: 7 })) {
      expect(() => parse(name, { ...target, [k]: String(v + 1) })).toThrow();
      expect(() => parse(name, { ...target, [k]: -1 })).toThrow();
    }
  }
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("rule");
  await run("update_switch_rule", {
    rule_id: "*A",
    flow_label: "",
    dscp: "0x3f",
    rate: "1M",
    vlan_id: 0,
    redirect_to_cpu: false,
    copy_to_cpu: false,
    mirror: false,
  });
  expect(issued()).toContain(
    "vlan-id=0 dscp=0x3f !flow-label redirect-to-cpu=no copy-to-cpu=no mirror=no rate=1M",
  );
});
test("manage_switch_host requires a stable ID for removal", async () => {
  expect(await run("manage_switch_host", { action: "remove", confirm: true })).toContain("Error:");
  expect(issued()).toBe("");
});

test("manage_zerotier_controller builds the requested command", async () => {
  command.mockResolvedValueOnce("*F");
  await run("manage_zerotier_controller", {
    action: "add",
    confirm: true,
    instance: "zt1",
    name: "lan",
    private: true,
  });
  expect(issued()).toContain("instance=zt1");
  expect(issued()).toContain("private=yes");
});

test("manage_zerotier_controller requires a stable ID for removal", async () => {
  expect(await run("manage_zerotier_controller", { action: "remove", confirm: true })).toContain(
    "Error:",
  );
  expect(issued()).toBe("");
});

test("manage_zerotier_peer_hint builds the requested command", async () => {
  command.mockResolvedValueOnce("*F");
  await run("manage_zerotier_peer_hint", {
    action: "add",
    confirm: true,
    instance: "zt1",
    addresses: "192.0.2.1/9993",
    identity: "1234567890:0:abcd",
  });
  expect(issued()).toContain("addresses=192.0.2.1/9993");
});

test("manage_zerotier_peer_hint requires a stable ID for removal", async () => {
  expect(await run("manage_zerotier_peer_hint", { action: "remove", confirm: true })).toContain(
    "Error:",
  );
  expect(issued()).toBe("");
});

test("add_media_share builds the requested command", async () => {
  command.mockResolvedValueOnce("*F");
  await run("add_media_share", { confirm: true, path: "usb/photos", interface: "bridge" });
  expect(issued()).toContain("path=usb/photos");
});

test("add_media_share refuses unconfirmed writes", async () => {
  expect(
    await run("add_media_share", {
      path: "usb/photos",
      interface: "bridge",
      confirm: false,
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

test("update_media_share builds the requested command", async () => {
  await run("update_media_share", {
    confirm: true,
    id: "*A",
    path: "usb/photos",
    interface: "bridge",
  });
  expect(issued()).toContain("path=usb/photos");
});

test("update_media_share refuses unconfirmed writes", async () => {
  expect(
    await run("update_media_share", {
      id: "*A",
      path: "usb/photos",
      interface: "bridge",
      confirm: false,
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

test("remove_media_share builds the requested command", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  await run("remove_media_share", { confirm: true, id: "*A" });
  expect(issued()).toContain("remove");
  expect(issued()).toContain("numbers=*A");
});

test("remove_media_share refuses unconfirmed writes", async () => {
  expect(
    await run("remove_media_share", {
      id: "*A",
      confirm: false,
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

test("Back To Home never replays a duplicate name in a write", async () => {
  for (const name of ["update_back_to_home_user", "remove_back_to_home_user"]) {
    for (const reply of ["", "*A;*B", "failure: denied"]) {
      command.mockResolvedValueOnce(reply);
      expect(await run(name, { name: "phone", disabled: true })).toMatch(/^Error/);
    }
    expect(await run(name, { name: "phone", numbers: "*A", disabled: true })).toMatch(/^Error/);
  }
  expect(command.mock.calls).toHaveLength(6);
  expect(issued()).not.toMatch(/ (?:set|remove) /);
});

test("Back To Home targets one stable ID and never returns client keys or file tokens", async () => {
  const key = `${"a".repeat(43)}=`;
  const reply = JSON.stringify([
    { ".id": "*C", name: "phone", "private-key": key, "file-access-token": "private-token" },
  ]);
  command.mockResolvedValueOnce("*C").mockResolvedValueOnce("").mockResolvedValueOnce(reply);
  const result = await run("update_back_to_home_user", {
    numbers: "*C",
    client_dns: "192.0.2.1",
    client_allowed_address: "192.0.2.0/24,2001:db8::/32",
    private_key: key,
    file_access: "read-only",
    file_access_path: "usb1/photos",
  });
  expect(result).toContain(".id=*C");
  expect(result).not.toContain(key);
  expect(result).not.toContain("private-token");
  expect(command.mock.calls[1]?.[0]).toContain(
    "set numbers=*C client-dns=192.0.2.1 client-allowed-address=192.0.2.0/24,2001:db8::/32",
  );
  expect(command.mock.calls[1]?.[0]).toContain(
    "file-access=read-only file-access-path=usb1/photos",
  );
  expect(command.mock.calls[2]?.[0]).not.toMatch(/private-key|file-access-token/);
  command.mockResolvedValueOnce("*C").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await run("remove_back_to_home_user", { numbers: "*C" })).toContain(
    "removed successfully",
  );
  expect(command.mock.calls[4]?.[0]).toBe("/ip cloud back-to-home-user remove numbers=*C");
});

test("Back To Home validates the share directory and hides failed key writes", async () => {
  const key = `${"a".repeat(43)}=`;
  const args = { name: "phone", file_access: "full", private_key: key };
  expect(await run("add_back_to_home_user", args)).toMatch(/^Error/);
  expect(() => parse("add_back_to_home_user", { ...args, file_access_path: "../usb1" })).toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockRejectedValueOnce(new Error(`private-key=${key}`));
  const error = await run("add_back_to_home_user", { ...args, file_access_path: "usb1/files" });
  expect(error).toMatch(/^Error/);
  expect(error).not.toContain(key);
  expect(command.mock.calls[0]![0]).toContain(`private-key="${key}"`);
});

test("Back To Home mode has a local preview, exact confirmation and post-check", async () => {
  const tool = "set_back_to_home_vpn";
  const input = { back_to_home_vpn: "revoked-and-disabled" };
  expect(await run(tool, input)).toContain("Preview");
  expect(await run(tool, { ...input, confirm_mode: "enabled" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("").mockResolvedValueOnce("enabled");
  expect(await run(tool, { ...input, confirm_mode: input.back_to_home_vpn })).toContain(
    "unconfirmed",
  );
  expect(issued()).toBe(
    "/ip cloud set back-to-home-vpn=revoked-and-disabled\n:put [/ip cloud get back-to-home-vpn]",
  );
});

test("manage_back_to_home_file builds the requested command", async () => {
  command.mockResolvedValueOnce("*F");
  await run("manage_back_to_home_file", {
    action: "add",
    confirm: true,
    path: "disk/public",
    expires: "1h",
  });
  expect(issued()).toContain("allow-uploads=no");
  expect(issued()).toContain("expires=1h");
});

test("manage_back_to_home_file requires a stable ID for removal", async () => {
  expect(await run("manage_back_to_home_file", { action: "remove", confirm: true })).toContain(
    "Error:",
  );
  expect(issued()).toBe("");
});

test("move_routeros_item accepts switch rules and avoids redundant moves", async () => {
  command.mockResolvedValueOnce("*A\n*B");
  expect(
    await run("move_routeros_item", {
      menu: "/interface/ethernet/switch/rule",
      id: "*A",
      before_id: "*B",
      confirm: true,
    }),
  ).toContain("already correct");
  expect(command).toHaveBeenCalledTimes(1);
});

const ruleBase = { switch: "switch1", ports: "ether3" };
const ruleDetails = "0 switch=switch1 ports=ether3 disabled=yes";

test("empty switch rule destinations require explicit drop on add, preserving legacy clear on edit", async () => {
  const input = { ...ruleBase, new_dst_ports: "" };
  expect(await run("add_switch_rule", input)).toContain("confirm_drop");
  expect(
    await run("add_switch_rule", { ...input, new_dst_ports: " ", confirm_drop: true }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("true")
    .mockResolvedValueOnce(ruleDetails)
    .mockResolvedValueOnce("*F");
  expect(await run("add_switch_rule", { ...input, confirm_drop: true, disabled: true })).toContain(
    "created successfully",
  );
  expect(command.mock.calls[0]?.[0]).toContain('new-dst-ports=""');
  expect(command.mock.calls[1]?.[0]).toContain('[:typeof $dest]!="nil"');
  command
    .mockReset()
    .mockResolvedValueOnce("*D\n*F")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(ruleDetails);
  expect(await run("update_switch_rule", { rule_id: "1", new_dst_ports: "" })).toContain(
    "updated successfully",
  );
  expect(command.mock.calls[1]?.[0]).toBe(
    "/interface ethernet switch rule set !new-dst-ports numbers=*F",
  );
  command
    .mockReset()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("false");
  expect(
    await run("update_switch_rule", { rule_id: "*F", new_dst_ports: "", confirm_drop: true }),
  ).toContain("unconfirmed");
  expect(command.mock.calls[1]?.[0]).toContain('new-dst-ports=""');
});

test("Prestera switch actions require a supported target, valid combinations and policy acknowledgement", async () => {
  for (const a of [
    { keep_qos_fields: false },
    { cpu_high_priority: true },
    { new_vrf: "isolated" },
    { confirm_drop: true },
    { new_dst_ports: "ether2," },
  ]) {
    expect(await run("add_switch_rule", { ...ruleBase, ...a })).toContain("Error:");
  }
  expect(
    await run("update_switch_rule", {
      rule_id: "*D",
      new_qos_profile: "voice",
      unset: ["new-qos-profile"],
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  expect(await run("add_switch_rule", { ...ruleBase, new_qos_profile: "voice" })).toContain(
    "No change sent",
  );
  expect(command).toHaveBeenCalledTimes(1);
});

test("switch QoS and VRF changes check the target by ID and preserve explicit false", async () => {
  const fields = ["cpu-high-priority", "new-qos-profile", "keep-qos-fields", "new-vrf"]
    .map((k) => `child ${k} arg`)
    .join("\n");
  const input = {
    new_qos_profile: "lab profile",
    keep_qos_fields: false,
    cpu_high_priority: false,
    new_vrf: "main",
    confirm_vrf_change: true,
  };
  command
    .mockResolvedValueOnce(fields)
    .mockResolvedValueOnce("*C")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(ruleDetails)
    .mockResolvedValueOnce("*C");
  expect(await run("add_switch_rule", { ...ruleBase, ...input, disabled: true })).toContain(
    "created successfully",
  );
  expect(command.mock.calls[1]?.[0]).toContain(
    'new-qos-profile="lab profile" keep-qos-fields=no cpu-high-priority=no new-vrf=main',
  );
  expect(command.mock.calls[2]?.[0]).toContain('where .id=*C and new-qos-profile="lab profile"');
  command
    .mockReset()
    .mockResolvedValueOnce(fields)
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0");
  expect(await run("update_switch_rule", { rule_id: "*A", ...input })).toContain("unconfirmed");
  expect(command.mock.calls[2]?.[0]).toContain("new-vrf=main numbers=*A");
});

test.each([
  "remove_switch_rule",
  "enable_switch_rule",
  "disable_switch_rule",
  "get_switch_rule",
  "update_switch_rule",
])("%s never uses an unresolved ordinal or a list of IDs", async (tool) => {
  const invoke = (rule_id: string) => run(tool, { rule_id, comment: "one" });
  expect(await invoke("*1,*2")).toContain("not found");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("*A\n*F")
    .mockResolvedValueOnce("ok")
    .mockResolvedValueOnce(ruleDetails);
  await invoke("1");
  expect(command.mock.calls[1]?.[0]).toContain("=*F");
});

test("move_switch_rule confirms adjacency by stable id", async () => {
  const data = { rule_id: "*A", destination: "*B", confirm: true };
  expect(() => parse("move_switch_rule", { ...data, rule_id: "1" })).toThrow();
  expect(await run("move_switch_rule", { ...data, confirm: false })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*B\n*A").mockResolvedValueOnce("").mockResolvedValueOnce("*A\n*B");
  expect(await run("move_switch_rule", data)).toContain("verified");
  expect(issued()).toContain("/interface ethernet switch rule move numbers=*A destination=*B");
  command.mockResolvedValueOnce("*B\n*A").mockResolvedValueOnce("").mockResolvedValueOnce("*B\n*A");
  expect(await run("move_switch_rule", data)).toContain("not confirmed");
});

test("monitor_routeros_item reads singleton switch counters once", async () => {
  for (const suffix of ["l3hw-settings", "qos"]) {
    const menu = `/interface/ethernet/switch/${suffix}`;
    expect(await run("monitor_routeros_item", { menu, id: "*A" })).toContain("no item ID");
    await run("monitor_routeros_item", { menu });
    expect(issued()).toContain(`/interface ethernet switch ${suffix} monitor once`);
  }
  expect(command).toHaveBeenCalledTimes(2);
});

test("read_routeros_table bounds and projects filtered PTP rows before local page sorting", async () => {
  const args = {
    menu: "/system/ptp/port",
    fields: ["interface"],
    order_by: "interface",
    filters: [{ field: "role", value: "slave" }],
  };
  command.mockResolvedValueOnce(
    JSON.stringify({
      total: 2,
      rows: [
        { interface: "ether10", secret: "leak" },
        { interface: "ether2", role: "slave" },
      ],
    }),
  );
  const result = JSON.parse(z.string().parse(await run("read_routeros_table", args)));
  expect(result.rows).toEqual([{ interface: "ether2" }, { interface: "ether10" }]);
  expect(issued()).toContain('find where role="slave"');
  expect(issued()).toContain("proplist=interface ");
  await run("read_routeros_table", {
    menu: "/system/ptp/status",
    id: "*A",
    filters: [{ field: "state", value: 'a";$x' }],
    count_only: true,
  });
  expect(issued()).toContain('print count-only where state="a\\";\\$x" and .id=*A');
});

test("read_routeros_table rejects unavailable fields before SSH", async () => {
  for (const extra of [
    { fields: ["secret"] },
    { order_by: "role" },
    { filters: [{ field: "name;:put", value: "x" }] },
  ]) {
    expect(
      await run("read_routeros_table", {
        menu: "/system/ptp/port",
        fields: ["interface"],
        ...extra,
      }),
    ).toContain("Error:");
  }
  expect(command).not.toHaveBeenCalled();
});

test("read_routeros_settings projects a public subset on both sides", async () => {
  const menu = "/interface/ethernet/switch/l3hw-settings";
  expect(await run("read_routeros_settings", { menu, fields: ["password"] })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce('{"ipv6-hw":true,"other":2}');
  expect(
    JSON.parse(z.string().parse(await run("read_routeros_settings", { menu, fields: ["ipv6-hw"] })))
      .values,
  ).toEqual({ "ipv6-hw": true });
  expect(issued()).not.toContain("icmp-reply-on-error");
});

test("LoRa server detail lists stable ids and masks both key formats", async () => {
  command
    .mockResolvedValueOnce("gw0")
    .mockResolvedValueOnce('*A name=lab key="hidden-a"\n  key: hidden-b');
  const result = await run("list_lora", {});
  expect(issued()).toContain("/iot lora servers print detail show-ids");
  expect(result).toContain("*A name=lab");
  expect(result).not.toContain("hidden");
});
test("list_lora uses a single supported menu family", async () => {
  await run("list_lora", { include_traffic: true });
  expect(issued()).toContain("/iot lora traffic print");
  command.mockResolvedValueOnce("bad command name iot");
  await run("list_lora", { include_traffic: true });
  expect(issued()).toContain("/lora servers print detail");
  expect(issued()).toContain("/lora traffic print");
});

test("get_system_lcd reads the modern and legacy pages menus", async () => {
  await run("get_system_lcd", {});
  expect(issued()).toContain("/lcd interface pages print");
  command.mockResolvedValueOnce("bad command name lcd");
  await run("get_system_lcd", {});
  expect(issued()).toContain("/system lcd page print");
});

test("update_system_lcd probes before writing and keeps PIN responses private", async () => {
  expect(redact({ pin: "0123" })).not.toEqual({ pin: "0123" });
  expect(redactAuditText('/lcd pin set pin-number="0123"')).not.toContain("0123");
  expect(await run("update_system_lcd", { pin: "0123", enabled: true })).toContain("separately");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("enabled: yes").mockResolvedValueOnce("failure: 0123");
  expect(await run("update_system_lcd", { pin: "0123", hide_pin_number: true })).not.toContain(
    "0123",
  );
  expect(issued()).toContain("/lcd pin set pin-number=0123 hide-pin-number=yes");
  command.mockResolvedValueOnce("bad command name lcd");
  await run("update_system_lcd", { enabled: false });
  expect(issued()).toContain("/system lcd set enabled=no");
});

test("Wake-on-LAN rejects invalid station addresses and never turns a blank interface into UDP", () => {
  for (const mac of [
    "",
    "not-a-mac",
    "00:00:00:00:00:00",
    "01:02:03:04:05:06",
    "FF:FF:FF:FF:FF:FF",
  ])
    expect(() => parse("wake_on_lan", { mac })).toThrow();
  for (const iface of ["", " ", "lan\nport", "*x"])
    expect(() => parse("wake_on_lan", { mac: "02:00:00:00:00:05", interface: iface })).toThrow();
  expect(command).not.toHaveBeenCalled();
});

test("e-mail checks router status after one submission even with an empty native receipt", async () => {
  const args = { to: "lab@example.test", subject: "private", as_value: true };
  const send = () => run("send_router_email", args);
  command
    .mockResolvedValueOnce("array:0\r\nsucceeded")
    .mockResolvedValueOnce("array:0\nfailed")
    .mockResolvedValueOnce("array:0\nin-progress")
    .mockResolvedValueOnce("busy")
    .mockResolvedValueOnce("array:1\nsucceeded")
    .mockRejectedValueOnce(new Error("failure: private"));
  expect(await send()).toBe("[]");
  expect(await send()).toContain("Failed to send e-mail");
  expect(await send()).toContain("unconfirmed");
  expect(await send()).toContain("No message submitted");
  expect(await send()).toContain("unconfirmed");
  expect(await send()).toBe("Failed to send e-mail. Check SMTP settings and router logs.");
  expect(command).toHaveBeenCalledTimes(6);
  const cmd = command.mock.calls[0]![0];
  expect(cmd.match(/\/tool e-mail send/g)).toHaveLength(1);
  expect(cmd).toContain("subject=private as-value]");
  expect(cmd.indexOf("get last-status")).toBeLessThan(cmd.indexOf("e-mail send"));
  expect(cmd).toContain(":delay 200ms; :set outcome [/tool e-mail get last-status]");
  command.mockResolvedValueOnce("failed");
  expect(await run("send_router_email", { ...args, as_value: false })).toContain("Failed");
});

test("SMS exposes only the empty receipt or a numeric modem rejection without resubmitting", async () => {
  const send = () =>
    run("send_sms", { port: "serial1", phone_number: "+123", message: "private", as_value: true });
  command
    .mockResolvedValueOnce("array:0")
    .mockResolvedValueOnce("array:1")
    .mockRejectedValueOnce(new Error("failure: +CMS ERROR: 500 private"))
    .mockRejectedValueOnce(new Error("timeout private"));
  expect(await send()).toBe("[]");
  expect(issued()).toContain("message=private as-value]");
  expect(issued()).not.toContain(":serialize");
  expect(await send()).toContain("unconfirmed");
  expect(await send()).toBe("Failed to send SMS: +CMS ERROR: 500");
  expect(await send()).toBe("Error: SMS submission unconfirmed. Check the modem before retrying.");
  expect(command).toHaveBeenCalledTimes(4);
});

test.each([
  [
    "/tool/e-mail/send",
    "send_router_email",
    { to: "private@example.test", subject: "private", body: "private" },
  ],
  ["/tool/sms/send", "send_sms", { phone_number: "private", message: "private" }],
] as const)(
  "%s maps as-value and keeps recipients and messages out of activity history",
  (path, name, args) => {
    expect(bindings(path, []).find((row) => row.tool === name)?.fields).toContain("as-value");
    for (const [tool, input] of [
      [name, args],
      ["invoke_tool", { name, arguments: args }],
    ] as const) {
      expect(JSON.stringify(auditArguments(tool, input, false))).not.toContain("private");
      expect(auditOutput(tool, input, "sent to private", false)).not.toContain("private");
    }
  },
);

test("Wake-on-LAN binds Ethernet to the exact running port in the same command", async () => {
  const mac = "02:aB:CD:ef:12:34";
  command
    .mockResolvedValueOnce("missing")
    .mockResolvedValueOnce("accepted")
    .mockResolvedValueOnce("array:0");
  expect(await run("wake_on_lan", { mac, interface: "guest" })).toContain("exact");
  expect(await run("wake_on_lan", { mac, interface: "guest LAN" })).toContain("unverified");
  expect(command.mock.calls[1][0]).toContain(
    '/interface find where name="guest LAN" and running and !disabled',
  );
  expect(await run("wake_on_lan", { mac, interface: "*A", as_value: true })).toBe("[]");
  expect(command.mock.calls[2][0]).toContain("find where .id=*A and running and !disabled");
  expect(command.mock.calls[2][0]).toContain("interface=[:pick $ports 0] as-value]");
  for (const [cmd] of command.mock.calls) {
    expect(cmd).toContain("[:len $ports]!=1");
    expect(cmd).toContain("/tool wol mac=02:AB:CD:EF:12:34 interface=[:pick $ports 0]");
    expect(cmd).not.toContain("/ip route");
  }
  expect(command).toHaveBeenCalledTimes(3);
});

test("Wake-on-LAN requires a forwarding default route for UDP and never retries an uncertain result", async () => {
  const mac = "02:00:00:00:00:05";
  command
    .mockResolvedValueOnce("missing")
    .mockResolvedValueOnce("accepted")
    .mockResolvedValueOnce("array:0")
    .mockResolvedValueOnce("array:1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("failure: denied");
  expect(await run("wake_on_lan", { mac })).toContain("default route");
  expect(await run("wake_on_lan", { mac })).toContain("UDP port 9");
  expect(await run("wake_on_lan", { mac, as_value: true })).toBe("[]");
  expect(await run("wake_on_lan", { mac, as_value: true })).toContain("unconfirmed");
  expect(await run("wake_on_lan", { mac })).toContain("unconfirmed");
  expect(await run("wake_on_lan", { mac })).toContain("rejected");
  expect(command).toHaveBeenCalledTimes(6);
  for (const [cmd] of command.mock.calls) {
    expect(cmd).toContain(
      "dst-address=0.0.0.0/0 and active and routing-table=main and !routing-mark",
    );
    expect(cmd).toContain("!type and !blackhole and !prohibit and !unreachable");
    expect(cmd).not.toContain("interface=");
  }
});

test("list_mac_server_sessions uses the full menu and a quoted interface", async () => {
  await run("list_mac_server_sessions", { interface_filter: "guest port" });
  expect(issued()).toContain('/tool mac-server sessions print where interface="guest port"');
});

test.each([
  ["update_mac_server", "/tool mac-server"],
  ["update_mac_winbox", "/tool mac-server mac-winbox"],
])("%s rejects prefixes and verifies the exact interface list", async (name, menu) => {
  expect(() => parse(name, { allowed_interface_list: "" })).toThrow();
  command
    .mockResolvedValueOnce("missing")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("verified");
  const args = { allowed_interface_list: "staff LAN" };
  expect(await run(name, args)).toContain("No change");
  expect(await run(name, args)).toContain("unconfirmed");
  expect(await run(name, args)).toContain("allowed-interface-list: staff LAN");
  for (const [cmd] of command.mock.calls) {
    expect(cmd).toContain('/interface list find where name="staff LAN"');
    expect(cmd).toContain(
      `[:len $ids]!=1) do={ :put "missing" } else={ ${menu} set allowed-interface-list=[:pick $ids 0]`,
    );
    expect(cmd).toContain(`[${menu} get allowed-interface-list]="staff LAN"`);
  }
});

test("MAC ping updates require matching readback", async () => {
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("true")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("false");
  expect(await run("update_mac_ping", { enabled: false })).toContain("unconfirmed");
  expect(await run("update_mac_ping", { enabled: false })).toContain("enabled: no");
});

test("filter MAC sessions by interface, MAC and inclusive uptime", async () => {
  const name = "list_mac_server_sessions";
  expect(() => parse(name, { src_address: "192.0.2.1" })).toThrow();
  expect(await run(name, { min_uptime_seconds: 1, max_uptime_seconds: 0 })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  await run(name, {
    interface_filter: "guest port",
    src_address: "0a:00:00:00:44:55",
    min_uptime_seconds: 0,
    max_uptime_seconds: 30,
    show_ids: true,
  });
  expect(issued()).toBe(
    '/tool mac-server sessions print detail show-ids where interface="guest port" and src-address="0A:00:00:00:44:55" and uptime>="0s" and uptime<="30s"',
  );
});

test("active user session selectors combine an exact ID, date and RoMON origin", async () => {
  const args = { name: "ops", user_id: "*B", when: "2026-12-29 00:10:16", by_romon: false };
  await run("get_active_users", args);
  expect(issued()).toContain(
    'where name="ops" and when="2026-12-29 00:10:16" and .id=*B and !by-romon]',
  );
  await run("get_active_users", { by_romon: "0a:00:00:00:44:55" });
  expect(issued()).toContain('where by-romon="0A:00:00:00:44:55"]');
  expect(() => parse("get_active_users", { user_id: "0" })).toThrow();
  expect(() => parse("get_active_users", { by_romon: "not a MAC" })).toThrow();
});

test.each([
  ["no", "!by-romon"],
  ["true", "by-romon"],
  ["0A:00:00:00:44:55", 'by-romon="0A:00:00:00:44:55"'],
])("user table distinguishes RoMON flags and MAC addresses for %s", async (value, where) => {
  await run("read_routeros_table", {
    menu: "/user/active",
    count_only: true,
    filters: [{ field: "by-romon", value }],
  });
  expect(issued()).toBe(`/user active print count-only where ${where}`);
});

test("both special login names read the same bindings", async () => {
  await run("list_special_login", {});
  await run("list_special_logins", {});
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    "/special-login print detail show-ids",
    "/special-login print detail show-ids",
  ]);
});

test("audit masks CMR pairing identities", () => {
  expect(redactSecrets("local-id: hidden\n/cmr set local-id=hidden")).not.toContain("hidden");
  expect(
    JSON.stringify(redact({ "local-id": "hidden", cmr_identity_secret: "hidden" })),
  ).not.toContain("hidden");
  expect(redactAuditText('/cmr client set local-id="hidden"')).not.toContain("hidden");
});

test("MQTT validates broker limits and redacts last will payloads and credentials", async () => {
  const base = { name: "lab", address: "192.0.2.1" };
  for (const invalid of [
    { keep_alive: 29 },
    { keep_alive: 64801 },
    { parallel_scripts_limit: 2 },
    { parallel_scripts_limit: 1001 },
    { will_qos: 3 },
  ])
    expect(() => parse("add_iot_mqtt_broker", { ...base, ...invalid })).toThrow();
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce('name=lab password="private-password" will-message="private-message"');
  const result = await run("add_iot_mqtt_broker", {
    ...base,
    keep_alive: 30,
    parallel_scripts_limit: 3,
    will_topic: "status",
    will_qos: 0,
    will_retain: false,
    will_message: "private-message",
  });
  expect(issued()).toContain("will-retain=no");
  expect(issued()).toContain("will-qos=0");
  expect(issued()).toContain("will-message=private-message");
  expect(result).not.toContain("private-");
  expect(JSON.stringify(redact({ will_message: "private-message" }))).not.toContain("private-");
});

test("BFD allows VRF-only matches and requires explicit intent for a catch-all", async () => {
  for (const data of [{}, { match_all: true, vrf: "main" }, { match_all: true, copy_from: "*1" }])
    expect(await run("add_bfd_configuration", data)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  await run("add_bfd_configuration", { vrf: "main", min_rx: "1us", min_tx: "4294.967295s" });
  await run("add_bfd_configuration", { match_all: true, disabled: true });
  await run("list_bfd_configurations", {});
  expect(issued()).toContain("add vrf=main min-rx=1us min-tx=4294.967295s");
  expect(issued()).toContain(":put [/routing bfd configuration add disabled=yes]");
  expect(issued()).toContain("print detail show-ids");
});

test("BFD preserves individual hosts and rejects prefixes that expand the match", () => {
  const valid = { addresses: "192.0.2.1,2001:db8::/32", min_tx: "100.5ms" };
  for (const tool of ["add_bfd_configuration", "update_bfd_configuration"]) {
    const data = { ...valid, config_id: "*A" };
    expect(parse(tool, data)).toMatchObject(valid);
    for (const patch of [
      { addresses: "192.0.2.1/24" },
      { addresses: "2001:db8::1/64" },
      { min_rx: "1.5us" },
      { min_tx: "4294967296us" },
    ])
      expect(() => parse(tool, { ...data, ...patch })).toThrow();
  }
  for (const tool of [
    "update_bfd_configuration",
    "remove_bfd_configuration",
    "set_bfd_configuration_enabled",
  ])
    expect(() => parse(tool, { config_id: "1,2", enabled: true })).toThrow();
});

test("IGMP query settings reject rounding on the proxy and its interfaces", () => {
  for (const tool of [
    "update_igmp_proxy_settings",
    "add_igmp_proxy_interface",
    "update_igmp_proxy_interface",
  ]) {
    const data = {
      interface: "ether2",
      query_interval: "1h",
      query_response_interval: "1s",
      last_member_query_interval: "1000ms",
      robustness: 7,
    };
    expect(parse(tool, data)).toMatchObject({ robustness: 7, query_interval: "1h" });
    for (const patch of [
      { robustness: 8 },
      { query_interval: "1.9s" },
      { query_response_interval: "3601s" },
      { last_member_query_interval: "0s" },
    ])
      expect(() => parse(tool, { ...data, ...patch })).toThrow();
  }
});

test("IGMP interface preserves byte TTL and clears inherited alternative subnets", async () => {
  for (const tool of ["add_igmp_proxy_interface", "update_igmp_proxy_interface"]) {
    const data = {
      interface: "ether2",
      alternative_subnets: "192.0.2.0/255.255.255.0,198.51.100.0/24",
      threshold: 255,
    };
    expect(parse(tool, data)).toMatchObject(data);
    for (const patch of [
      { threshold: 256 },
      { alternative_subnets: "192.0.2.1/24" },
      { alternative_subnets: "192.0.2.0/255.0.255.0" },
    ])
      expect(() => parse(tool, { ...data, ...patch })).toThrow();
    await run(tool, { interface: "ether2", alternative_subnets: "", threshold: 0 });
    expect(command.mock.calls.at(tool.startsWith("add") ? -1 : -2)?.[0]).toContain(
      'alternative-subnets="" threshold=0',
    );
  }
});

test("BFD matches address ranges without requiring an interface", async () => {
  await run("add_bfd_configuration", {});
  expect(command).not.toHaveBeenCalled();
  await run("add_bfd_configuration", {
    addresses: "192.0.2.0/24",
    keyring: "peers",
    forbid_bfd: false,
  });
  expect(issued()).toContain("addresses=192.0.2.0/24");
  expect(issued()).toContain("keyring=peers");
  expect(issued()).not.toContain("interfaces=");
});

test("RIP accepts the passive alias and rejects conflicting or unavailable settings", async () => {
  const template = { instance: "core", interfaces: "ether1" };
  await run("add_rip_interface_template", { ...template, mode: "strict", passive: true });
  await run("add_rip_interface_template", { ...template, comment: "unsupported" });
  await run("update_igmp_proxy_settings", { quick_leave: true });
  await run("add_ospf_area", {
    instance: "core",
    area_id: "0.0.0.1",
    name: "stub",
    type: "stub",
    nssa_translator: "yes",
  });
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce('{"*1":"ether1"}');
  await run("add_rip_interface_template", { ...template, passive: true, use_bfd: false });
  expect(issued()).toContain("mode=passive");
  expect(issued()).not.toContain("passive=yes");
  expect(issued()).toContain("use-bfd=no");
});

test("PPPoE accepts mixed VLAN ranges, preserving zero delay and rejecting malformed ranges", async () => {
  const base = { service_name: "lab", interface: "ether1" };
  for (const range of ["0", "4095", "120-110", "1,", "100-102-103", "2,,3"])
    expect(() => parse("create_pppoe_server", { ...base, pppoe_over_vlan_range: range })).toThrow();
  await run("create_pppoe_server", {
    ...base,
    pppoe_over_vlan_range: "100-115,120,4094",
    accept_untagged: false,
    pado_delay: 0,
  });
  expect(issued()).toContain("pppoe-over-vlan-range=100-115,120,4094");
  expect(issued()).toContain("accept-untagged=no");
  expect(issued()).toContain("pado-delay=0");
  expect(() => parse("update_pppoe_client", { name: "wan", host_uniq: "not-hex" })).toThrow();
  await run("update_pppoe_client", { name: "wan", host_uniq: "00ff", allow: "chap,mschap2" });
  expect(issued()).toContain("allow=chap,mschap2 host-uniq=00ff");
});

test("802.1X updates keep stable IDs and read back moved interfaces", async () => {
  command.mockResolvedValueOnce("*F");
  await run("update_dot1x_server", {
    server_id: "ether1",
    interface: "ether2",
    auth_timeout: "1m",
    retrans_timeout: "10s",
    radius_mac_format: "xx-xx-xx-xx-xx-xx",
  });
  expect(issued()).toContain(":put [/interface dot1x server find where interface=ether1]");
  expect(issued()).toContain("set numbers=*F interface=ether2");
  expect(issued()).toContain("count-only where .id=*F and interface=ether2");
  expect(issued()).toContain("print detail where .id=*F");
  expect(issued()).toContain("radius-mac-format=xx-xx-xx-xx-xx-xx");
  command.mockResolvedValueOnce("*A");
  await run("update_dot1x_client", { client_id: "*A", interface: "ether3" });
  expect(issued()).toContain("/interface dot1x client print detail show-ids where .id=*A");
});

test("LACP user key uses the upper ten bits and requires 802.3ad", async () => {
  const base = { name: "bond0", slaves: "ether1,ether2" };
  expect(() => parse("create_bonding_interface", { ...base, lacp_user_key: 1024 })).toThrow();
  await run("create_bonding_interface", { ...base, mode: "active-backup", lacp_user_key: 0 });
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*1").mockResolvedValueOnce("*2");
  await run("create_bonding_interface", { ...base, lacp_user_key: 0 });
  expect(issued()).toContain("lacp-user-key=0");
});

test("LTE validates passthrough sizes and preserves leading zeroes of operator codes", async () => {
  const base = { name: "apn1", apn: "example" };
  expect(() => parse("create_lte_apn_profile", { ...base, passthrough_subnet_size: 15 })).toThrow();
  expect(() => parse("create_lte_apn_profile", { ...base, ip_type: "ipv4-ipv6" })).toThrow();
  for (const default_route_distance of [0, 4294967296])
    expect(() => parse("create_lte_apn_profile", { ...base, default_route_distance })).toThrow();
  expect(JSON.stringify(redact({ modem_init: "private", "modem-init": "private" }))).not.toContain(
    "private",
  );
  expect(redactAuditText('modem_init="private" modem-init="private"')).not.toContain("private");
  await run("list_lte_interfaces", { show_ids: true });
  expect(issued()).toContain("lte print detail show-ids");
  command.mockResolvedValueOnce("").mockResolvedValueOnce("");
  expect(
    await run("create_lte_apn_profile", { ...base, default_route_distance: 4294967295 }),
  ).toContain("unconfirmed");
  expect(issued()).toContain("default-route-distance=4294967295");
  await run("create_lte_apn_profile", {
    ...base,
    passthrough_subnet_size: 32,
    use_network_apn: false,
  });
  expect(issued()).toContain("passthrough-subnet-size=32");
  command.mockResolvedValueOnce("").mockResolvedValueOnce('name=lte1 pin="4321"');
  const result = await run("update_lte_interface", {
    name: "lte1",
    operator: "00101",
    sms_read: false,
  });
  expect(issued()).toContain("operator=00101");
  expect(issued()).toContain("sms-read=no");
  expect(result).not.toContain("4321");
});

test("dotted netmasks participate in overlap checks before ID-based read-back", async () => {
  const base = { address: "192.0.2.7", interface: "lan", netmask: "255.255.255.0" };
  expect(() => parse("add_ip_address", { ...base, netmask: "255.0.255.0" })).toThrow();
  await run("add_ip_address", { ...base, address: "192.0.2.7/25" });
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0 address=192.0.2.129/25 interface=other");
  expect(await run("add_ip_address", base)).toContain("overlap");
  expect(issued()).not.toContain("/ip address add");
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("*F address=192.0.2.7/24");
  expect(await run("add_ip_address", base)).toContain("192.0.2.7/24");
  expect(issued()).toContain("netmask=255.255.255.0");
  expect(issued()).toContain("print detail show-ids where .id=*F");
});

test.each(["create_scheduler", "update_scheduler"])(
  "%s rejects dates RouterOS drops at startup",
  async (name) => {
    const args = { name: "boot", start_date: "2028-02-29", on_event: "" };
    expect(await run(name, { ...args, start_time: "startup" })).toContain("ignores start_date");
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
    const patch = name === "create_scheduler" ? { copy_from: "*A", disabled: true } : {};
    expect(await run(name, { ...args, ...patch })).toContain("ignores start_date");
    expect(issued()).toContain(
      `${name === "create_scheduler" ? ".id=*A" : "name=boot"} and start-time!=startup`,
    );
    expect(issued()).not.toContain("scheduler add");
    expect(issued()).not.toContain("scheduler set");
  },
);

test("scheduler copies check inherited weekdays and script privileges before writing", async () => {
  const copy = (patch: Record<string, unknown>) =>
    run("create_scheduler", {
      name: "job",
      copy_from: "*A",
      disabled: true,
      on_event: "",
      ...patch,
    });
  for (const [patch, key] of [
    [{ days: "mon" }, "interval<1d"],
    [{ interval: "1d" }, "!days"],
    [{}, "(!days or interval<1d)"],
  ] as const) {
    command.mockClear().mockResolvedValueOnce("0");
    expect(await copy(patch)).toContain("below 1d");
    expect(issued()).toContain(`.id=*A and ${key}`);
    expect(command).toHaveBeenCalledTimes(1);
  }
  command.mockClear().mockResolvedValueOnce("*F").mockResolvedValueOnce("read;write");
  expect(await copy({ interval: "1h", on_event: "notify", confirm_scripts: true })).toContain(
    "permissions outside",
  );
  expect(issued()).not.toContain("scheduler add");
});

test.each([
  ["create_scheduler", "/system scheduler", { interval: "5m", on_event: "" }, "on-event"],
  [
    "add_traffic_monitor",
    "/tool traffic-monitor",
    { interface: "ether2", traffic: "received", trigger: "above", threshold: "1.25M" },
    "on-event",
  ],
  ["add_netwatch", "/tool netwatch", { host: "192.0.2.19", type: "simple" }, "up-script"],
] as const)(
  "%s copies disabled, clears omitted scripts and verifies saved replacements",
  async (tool, path, fields, hook) => {
    const create = (patch: Record<string, unknown> = {}) =>
      run(tool, { ...fields, name: "target", disabled: true, copy_from: "*A", ...patch });
    const key = hook.replace("-", "_");
    expect(() =>
      parse(tool, { ...fields, name: "target", disabled: true, copy_from: "*A;quit" }),
    ).toThrow();
    expect(await create({ disabled: false })).toContain("disabled=true");
    expect(await create({ [key]: ":put 1", confirm_scripts: true })).toContain("saved script");
    expect(await create({ [key]: "notify" })).toContain("confirm_scripts");
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("0");
    expect(await create()).toContain("missing");
    command.mockClear().mockResolvedValueOnce("1").mockResolvedValueOnce("1");
    expect(await create()).toContain("already exists");
    expect(issued()).not.toContain(" add ");
    const result = async (replace: boolean, match: string) => {
      command.mockClear();
      if (replace) command.mockResolvedValueOnce("*D").mockResolvedValueOnce("read");
      for (const item of ["1", "0", "*B", "*B", "1", "1", match])
        command.mockResolvedValueOnce(item);
      return create(replace ? { [key]: "notify", confirm_scripts: true } : {});
    };
    expect(await result(false, "true")).toContain("verified *B");
    const add = command.mock.calls[2][0];
    expect(add).toContain(`${path} add `);
    expect(add).toContain("disabled=yes");
    expect(add).toContain(`${hook}=""`);
    expect(add).toContain("copy-from=*A");
    if (tool === "add_netwatch") expect(add).toContain('down-script="" test-script=""');
    if (tool === "create_scheduler") expect(add).toContain("policy=read");
    expect(command.mock.calls.at(-2)?.[0]).toContain(".id=*B and disabled=yes and name=target");
    expect(command.mock.calls.at(-1)?.[0]).toContain(`number=*B value-name=${hook}`);
    expect(await result(true, "false")).toContain("unconfirmed");
    expect(issued()).toContain(`${hook}=notify`);
    expect(issued()).not.toContain("print detail");
  },
);

test.each(["create_scheduler", "update_scheduler"])(
  "%s rejects calendar rollover and truncation",
  async (name) => {
    const base = { name: "job", on_event: "notify", disabled: true };
    for (const input of [
      { start_date: "2026-02-29" },
      { start_date: "apr/31/2026" },
      { start_date: "1969-12-31" },
      { start_date: "2106-02-08" },
      { start_time: "24:00:00" },
      { start_time: "12:70" },
      { start_time: "10:00:00.5" },
      { start_time: "1d" },
      { interval: "0.1s" },
      { interval: "4294967296s" },
      { interval: "-1s" },
    ])
      expect(() => parse(name, { ...base, ...input })).toThrow();
    for (const input of [
      { start_date: "feb/29/2024", start_time: "startup" },
      { start_date: "2024-2-29", interval: "7101w3d06:28:15" },
      { start_date: "1970-01-01", start_time: "23:59:59" },
      { start_date: "2106-02-07", start_time: "1:2:3", interval: "1000ms" },
    ])
      expect(() => parse(name, { ...base, ...input })).not.toThrow();
    for (const days of ["always", "never", "mon,wed"])
      expect(await run(name, { ...base, days, interval: "24:00:00" })).toContain("below 1d");
    expect(command).not.toHaveBeenCalled();
  },
);
test("scheduler checks the other saved field on partial changes and permits clearing days", async () => {
  const update = (patch: Record<string, unknown>) =>
    run("update_scheduler", { name: "job", ...patch });
  expect(await update({ days: "always", unset: ["days"] })).toContain("Cannot");
  expect(() => parse("update_scheduler", { name: "job", unset: ["interval"] })).toThrow();
  expect(command).not.toHaveBeenCalled();
  for (const patch of [{ days: "mon" }, { interval: "1d" }]) {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
    expect(await update(patch)).toContain("below 1d");
  }
  expect(issued()).toContain("where name=job and interval<1d");
  expect(issued()).toContain("where name=job and !days");
  expect(issued()).not.toContain("scheduler set");
  await update({ interval: "1d", unset: ["days"] });
  expect(issued()).toContain("interval=1d !days");
});
test("scheduler emits explicit date, weekday, interval and policy fields", async () => {
  await run("create_scheduler", {
    name: "job",
    on_event: "notify",
    days: "mon,fri",
    start_date: "2028-02-29",
    start_time: "12:15:00",
    interval: "0s",
    policy: "read",
    comment: "lab",
    disabled: true,
  });
  expect(issued()).toContain(
    "/system scheduler add name=job on-event=notify interval=0s start-time=12:15:00 start-date=2028-02-29 days=mon,fri policy=read comment=lab disabled=yes",
  );
});
test.each(["add_traffic_monitor", "update_traffic_monitor"])(
  "%s accepts exact scaled 32-bit bit rates",
  async (name) => {
    const base = {
      name: "watch",
      interface: "ether2",
      traffic: "received",
      trigger: "above",
      on_event: "notify",
      comment: "lab",
      disabled: true,
    };
    for (const threshold of [
      4294967296,
      -1,
      "1m",
      "1.0001k",
      "4.294967296G",
      "1kbps",
      "0X11",
      "0x100000000",
      "1E",
      "1.5",
    ]) {
      expect(() => parse(name, { ...base, threshold })).toThrow();
    }
    for (const threshold of [
      0,
      4294967295,
      "4.294967295G",
      "0xFFFFFFFF",
      ".5M",
      "0.001k",
      "1.5K",
      "0.000000000001T",
      "0.000000000000001P",
    ]) {
      await run(name, { ...base, threshold });
      expect(issued()).toContain(`threshold=${threshold}`);
    }
    if (name === "add_traffic_monitor")
      expect(issued()).toContain(
        "/tool traffic-monitor add name=watch interface=ether2 traffic=received trigger=above threshold=.5M on-event=notify comment=lab disabled=yes",
      );
  },
);

test("RouterOS and User Manager use distinct weekday lists", async () => {
  expect(() => parse("update_scheduler", { name: "daily", days: "monday" })).toThrow();
  expect(() => parse("update_scheduler", { name: "daily", days: "never,tue" })).toThrow();
  await run("update_scheduler", { name: "daily", days: "mon,wed,fri" });
  expect(issued()).toContain("days=mon,wed,fri");
  const pair = { profile: "lab", limitation: "day" };
  expect(() =>
    parse("add_user_manager_profile_limitation", { ...pair, weekdays: "mon" }),
  ).toThrow();
  command.mockResolvedValueOnce("0");
  await run("add_user_manager_profile_limitation", {
    ...pair,
    weekdays: "monday,tuesday",
    from_time: "8h",
    till_time: "17h",
  });
  expect(issued()).toContain("from-time=8h till-time=17h weekdays=monday,tuesday");
});

test("user inactivity accepts one minute through one day", async () => {
  for (const value of ["59s", "1d1s", "invalid"])
    expect(() => parse("update_user", { name: "lab", inactivity_timeout: value })).toThrow();
  for (const value of ["00:01:00", "1d00:00:00"])
    await run("update_user", {
      name: "lab",
      inactivity_timeout: value,
      inactivity_policy: "lockscreen",
    });
  expect(issued()).toContain("inactivity-timeout=00:01:00");
  expect(issued()).toContain("inactivity-timeout=1d00:00:00");
  expect(issued()).toContain("inactivity-policy=lockscreen");
});

test("single-field system changes bypass the empty-update guard", async () => {
  await run("set_note", { show_at_cli_login: false });
  await run("set_watchdog", { send_smtp_server: "192.0.2.1" });
  await run("set_ntp_server", { vrf: "clock" });
  command.mockResolvedValueOnce("*A");
  await run("set_port", { name: "serial0", dtr: "off" });
  expect(issued()).toContain("/system note set show-at-cli-login=no");
  expect(issued()).toContain("/system watchdog set send-smtp-server=192.0.2.1");
  expect(issued()).toContain("/system ntp server set vrf=clock");
  expect(issued()).toContain("dtr=off");
});

test("SMS settings mask both colon-separated and inline modem credentials", async () => {
  command.mockResolvedValueOnce("secret: sensitive-code\nsim-pin: 1234\nport: lte1");
  const settings = await run("get_sms_settings", {});
  expect(settings).toContain("port: lte1");
  expect(settings).not.toMatch(/sensitive-code|1234/);
  command.mockResolvedValueOnce("").mockResolvedValueOnce("sim-pin=9876 secret=test-code");
  expect(await run("update_sms_settings", { polling: false })).not.toMatch(/9876|test-code/);
});

test("OpenVPN client create and update share TLS, UDP notification and DNS options", async () => {
  const base = {
    name: "wan",
    connect_to: "vpn.example",
    protocol: "udp",
    tls_version: "only-1.2",
    disconnect_notify: false,
    use_peer_dns: "exclusively",
  };
  expect(() => parse("create_ovpn_client", base)).toThrow();
  expect(() =>
    parse("update_ovpn_client", { ...base, confirm: true, password: "x".repeat(1001) }),
  ).toThrow();
  await run("create_ovpn_client", { ...base, user: "lab" });
  await run("update_ovpn_client", { ...base, confirm: true });
  const writes = command.mock.calls
    .map(([cmd]) => cmd)
    .filter((cmd) => /^\/interface ovpn-client (add|set) /.test(cmd));
  expect(writes).toHaveLength(2);
  for (const cmd of writes) {
    expect(cmd).toContain("tls-version=only-1.2");
    expect(cmd).toContain("disconnect-notify=no");
    expect(cmd).toContain("use-peer-dns=exclusively");
  }
  expect(writes[1]).not.toContain("user=");
});

test("OpenVPN server options apply to named and single-server writes", async () => {
  const options = {
    ipv6_prefix_len: 64,
    tun_server_ipv6: "2001:db8::1",
    keepalive_timeout: "disabled",
    push_routes_ipv6: "2001:db8:2::/64",
    user_auth_method: "mschap2",
    reneg_sec: 0,
  };
  expect(() => parse("add_ovpn_server", { name: "test", push_routes: "x".repeat(1401) })).toThrow();
  await run("add_ovpn_server", { name: "test", ...options });
  await run("update_ovpn_server", { name: "test", ...options });
  command.mockResolvedValueOnce("*B");
  await run("set_ovpn_server", options);
  const writes = command.mock.calls
    .map(([cmd]) => cmd)
    .filter((cmd) => /^\/interface ovpn-server server (add|set) /.test(cmd));
  expect(writes).toHaveLength(3);
  for (const cmd of writes) {
    expect(cmd).toContain("ipv6-prefix-len=64");
    expect(cmd).toContain("keepalive-timeout=disabled");
    expect(cmd).toContain("reneg-sec=0");
    expect(cmd).toContain("push-routes-ipv6=2001:db8:2::/64");
  }
});

test("L2TP clients reject FastPath with IPsec before issuing the command", async () => {
  const base = {
    name: "office",
    user: "test",
    password: "example",
    connect_to: "192.0.2.1",
    use_ipsec: "yes",
  };
  await run("create_l2tp_client", { ...base, allow_fast_path: true });
  expect(command).not.toHaveBeenCalled();
  await run("create_l2tp_client", {
    ...base,
    allow_fast_path: false,
    l2tp_proto_version: "l2tpv3-udp",
    l2tpv3_cookie_length: "4-bytes",
  });
  expect(issued()).toContain("allow-fast-path=no");
  expect(issued()).toContain("l2tpv3-cookie-length=4-bytes");
});

test("IPsec and TR-069 mask credential values on read-back", async () => {
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("1").mockResolvedValueOnce("true");
  expect(
    await run("create_ipsec_peer", { name: "office", ppk_secret: "private-value" }),
  ).not.toContain("private-value");
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce('password="private-test" secret="private-key"');
  expect(
    await run("create_ipsec_identity", { peer: "office", auth_method: "rsa-signature" }),
  ).not.toContain("private-");
  expect(issued()).toContain("auth-method=digital-signature");
  command.mockResolvedValueOnce("connection-request-password: private-credential");
  expect(await run("get_tr069_client", {})).not.toContain("private-credential");
});

test.each([
  ["remove_device_lease", { mac: "aa-bb-cc-dd-ee-ff" }, "/ip dhcp-server lease"],
  ["disconnect_ppp_active", { name: "alice" }, "/ppp active"],
] as const)(
  "%s removes only one stable target and rejects ambiguous matches",
  async (name, selector, menu) => {
    await run(name, { ...selector, numbers: "*1" });
    await run(name, {});
    expect(command).not.toHaveBeenCalled();
    for (const reply of ["", "1", "*1;*2", "*1\n*2", "failure: denied"]) {
      command.mockResolvedValueOnce(reply);
      await run(name, selector);
    }
    command.mockResolvedValueOnce("*F");
    await run(name, { numbers: "*B" });
    expect(issued()).not.toContain(" remove ");
    command.mockResolvedValueOnce("*a").mockResolvedValueOnce("");
    await run(name, { numbers: "*A" });
    expect(command.mock.calls.at(-1)?.[0]).toBe(`${menu} remove numbers=*a`);
  },
);

test("file shares accept displayed paths and finite router timestamps", async () => {
  const tool = "manage_back_to_home_file";
  const input = {
    action: "add",
    path: "/usb1/photos",
    confirm: true,
    expires: "2030-10-01 00:00:00",
  };
  for (const path of ["/", "//usb1", "/usb1/..", "/a/./b", "/a\\b", "/a\nb"])
    expect(() => parse(tool, { ...input, path })).toThrow();
  for (const expires of ["0m", "2030-02-29 12:00:00", "10:61:00", "1m;quit"])
    expect(() => parse(tool, { ...input, expires })).toThrow();
  command.mockResolvedValueOnce("*F");
  await run(tool, input);
  expect(issued()).toContain("path=usb1/photos");
  expect(issued()).toContain(
    '[:totime "2030-10-01 00:00:00"] - [:totime ([/system clock get date]." ".[/system clock get time])]',
  );
  expect(issued()).toContain("expires=$bthTTL");
  expect(issued()).not.toContain('expires="2030-10-01 00:00:00"');
});

test("permanent shares need explicit permission and exact never readback", async () => {
  const tool = "manage_back_to_home_file";
  const input = { action: "add", path: "dir", disabled: true, confirm: true, expires: "never" };
  const permanent = { ...input, confirm_no_expiry: true };
  expect(await run(tool, input)).toContain("confirm_no_expiry");
  expect(await run(tool, { ...permanent, expires: "1h" })).toContain("confirm_no_expiry");
  expect(await run(tool, { ...permanent, confirm: false })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(await run(tool, permanent)).toContain("verified");
  expect(command.mock.calls[0]![0]).toContain("disabled=yes expires=never");
  expect(command.mock.calls[1]![0]).toContain("and expires=never");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(
    await run(tool, {
      action: "set",
      id: "*F",
      expires: "never",
      confirm_no_expiry: true,
      confirm: true,
    }),
  ).toContain("unconfirmed");
  expect(issued()).not.toContain("expires!=never");
});

test("permanent reactivation verifies the lifetime before enabling the reviewed link", async () => {
  const tool = "set_back_to_home_file_enabled";
  const input = {
    id: "*A",
    path: "dir",
    enabled: true,
    expires: "never",
    expected_allow_uploads: false,
  };
  expect(await run(tool, input)).toContain("confirm_no_expiry");
  const permanent = { ...input, confirm_no_expiry: true };
  const confirm_target = z
    .string()
    .parse(await run(tool, permanent))
    .split("confirm_target: ")[1];
  expect(confirm_target).toContain('"never"');
  expect(await run(tool, { ...input, expires: "30m", confirm_target })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("changed").mockResolvedValueOnce("1");
  expect(await run(tool, { ...permanent, confirm_target })).toContain("State verified");
  expect(command.mock.calls[0]![0]).toMatch(
    /set numbers=\*A expires=never.*value-name=expires\] = "never".*expiry mismatch.*enable numbers=\*A/,
  );
});

test("share path edits clear inherited upload rights and permit uploads only on directories", async () => {
  const tool = "manage_back_to_home_file";
  const change = {
    action: "set",
    id: "*F",
    path: "/disk/photo.jpg",
    expires: "1.5h",
    confirm: true,
  };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run(tool, change)).toContain("verified");
  expect(command.mock.calls[1]![0]).toContain("path=disk/photo.jpg allow-uploads=no expires=5400s");
  expect(command.mock.calls[1]![0]).toMatch(/bthStored.*bthStart.*bthTTL/);
  expect(command.mock.calls[2]![0]).toContain("path=/disk/photo.jpg and allow-uploads=no");
  command.mockReset().mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await run(tool, { ...change, allow_uploads: true })).toContain("directory");
  expect(command.mock.calls[1]![0]).toContain("type=directory and name=disk/photo.jpg");
  expect(issued()).not.toContain("back-to-home-file set");
  command.mockReset().mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await run(tool, { ...change, path: undefined, allow_uploads: true })).toContain(
    "directory",
  );
  expect(command.mock.calls[1]![0]).toContain(
    "[:pick [/ip cloud back-to-home-file get number=*F value-name=path] 1 256]",
  );
  expect(issued()).not.toMatch(/key|url|back-to-home-file set/);
});
test("file share expiry accepts whole seconds in RouterOS formats without rounding", async () => {
  for (const [input, expires] of [
    ["90", "90s"],
    ["1:30", "5400s"],
    ["1h30", "3630s"],
    ["0.25m", "15s"],
    ["5000ms", "5s"],
    ["1d00:01:00", "86460s"],
  ]) {
    expect(
      parse("manage_back_to_home_file", { action: "add", confirm: true, expires: input }),
    ).toMatchObject({ expires });
    expect(parse("add_back_to_home_user", { name: "guest", expires: input })).toMatchObject({
      expires,
    });
  }
  for (const expires of [
    "1.00000000000000001s",
    "1.2s",
    "200ms",
    "1:61",
    "1;quit",
    "4294967295s",
    "-1s",
  ])
    expect(() =>
      parse("manage_back_to_home_file", { action: "add", confirm: true, expires }),
    ).toThrow();
  expect(command).not.toHaveBeenCalled();
});
test("file share discovery explains retained links, permanent expiry and the reset failure", async () => {
  const menu = "/ip/cloud/back-to-home-file";
  for (const operation of ["add", "set", "edit"]) {
    const info = JSON.parse(
      z
        .string()
        .parse(await run("describe_routeros_fields", { menu, operation, field: "expires" })),
    );
    expect(info.fields[0].input_hint).toContain("confirm_no_expiry=true");
  }
  const info = JSON.parse(
    z
      .string()
      .parse(await run("describe_routeros_fields", { menu, operation: "set", field: "path" })),
  );
  expect(info.fields[0].input_hint).toContain("original link");
  expect(await run("describe_routeros_fields", { menu, operation: "reset" })).toContain(
    "failed to generate a share key",
  );
  expect(command).not.toHaveBeenCalled();
});

test("re-enabling one file share binds its path, upload permission and expiry", async () => {
  const name = "set_back_to_home_file_enabled";
  const input = { id: "*A", path: "/usb1/photos", enabled: true };
  const args = { ...input, expected_allow_uploads: false, expires: "1h30m" };
  const confirm_target = JSON.stringify(["offline", "enable", "*A", input.path, false, "1h30m"]);
  expect(await run(name, { ...input, expires: "1h" })).toMatch(/^Error:/);
  expect(await run(name, { ...input, expected_allow_uploads: false })).toMatch(/^Error:/);
  expect(await run(name, args)).toContain(confirm_target);
  for (const wrong of [
    { id: "*B" },
    { path: "/usb1/other" },
    { expected_allow_uploads: true },
    { expires: "1h" },
  ]) {
    expect(await run(name, { ...args, ...wrong, confirm_target })).toMatch(/^Error:/);
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("changed").mockResolvedValueOnce("1");
  expect(await run(name, { ...args, confirm_target })).toContain("enabled. State verified");
  const write = command.mock.calls[0]![0];
  expect(write).toContain(
    "[:len [/ip cloud back-to-home-file find where .id=*A and path=/usb1/photos and disabled=yes and allow-uploads=no]]",
  );
  expect(write).toMatch(
    /set numbers=\*A expires=1h30m\s*;.*bthStored.*expiry mismatch.*\/ip cloud back-to-home-file enable numbers=\*A/,
  );
  expect(command.mock.calls[1]?.[0]).toContain("disabled=no and allow-uploads=no");
  expect(issued()).not.toMatch(/url|key/);
});
test("disabling a file share never renews it, retries or returns unexpected output", async () => {
  const name = "set_back_to_home_file_enabled";
  const args = {
    id: "*B",
    path: "disk/My files",
    enabled: false,
    confirm_target: JSON.stringify(["offline", "disable", "*B", "/disk/My files"]),
  };
  expect(await run(name, { ...args, expires: "1h" })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("skipped")
    .mockResolvedValueOnce("failure: secret URL")
    .mockResolvedValueOnce("changed")
    .mockResolvedValueOnce("0");
  expect(await run(name, args)).toContain("Skipped");
  expect(await run(name, args)).not.toContain("secret");
  expect(await run(name, args)).toContain("unconfirmed");
  expect(command).toHaveBeenCalledTimes(4);
  expect(issued()).toContain('path="/disk/My files"');
  expect(issued()).toContain("disable numbers=*B");
  expect(issued()).not.toContain("expires");
});

test("Fantasy rules are created disabled with explicit route capacity and stable IDs", async () => {
  const tool = "manage_fantasy_routes";
  const input = {
    action: "add",
    name: "lab",
    dst_address: "192.0.2.0/24",
    prefix_length: "28-30",
    gateway: "ether1",
    scope: "40-50",
    target_scope: 30,
    instance_id: 0,
    dealer_id: 0,
    count: 2,
    offset: 0,
    priv_offs: 0,
    priv_size: 0,
    use_hold: false,
    seed: "test",
    comment: "only a test",
  };
  for (const bad of [
    { scope: "70-20" },
    { count: -1 },
    { dealer_id: 4294967296 },
    { prefix_length: 129 },
  ])
    expect(() => parse(tool, { ...input, ...bad })).toThrow();
  for (const bad of [
    { count: undefined },
    { id: "*1" },
    { prefix_length: 23 },
    { prefix_length: "26-33" },
    { action: "enable", id: "*2", expected_count: 2 },
  ])
    expect(await run(tool, { ...input, ...bad })).toMatch(/^Error:/);
  const preview = z.string().parse(await run(tool, input));
  expect(preview).toContain("capacity needed: 3.");
  expect(await run(tool, { ...input, disabled: false })).toMatch(/^Error:/);
  expect(await run(tool, { ...input, disabled: true })).toBe(preview);
  const confirm_target = preview.split("confirm_target: ")[1];
  expect(await run(tool, { ...input, count: 3, confirm_target })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*F");
  expect(await run(tool, { ...input, confirm_target })).toContain("*F is disabled");
  expect(command.mock.calls[0]?.[0]).toBe(
    ':put [/routing fantasy add disabled=yes name=lab dst-address=192.0.2.0/24 prefix-length=28-30 gateway=ether1 scope=40-50 target-scope=30 instance-id=0 dealer-id=0 seed=test count=2 offset=0 priv-offs=0 priv-size=0 use-hold=no comment="only a test"]',
  );
  expect(command.mock.calls[1]?.[0]).toContain("where .id=*F and disabled=yes and count=2");
  const edit = { ...input, action: "set", id: "*F" };
  const target = z
    .string()
    .parse(await run(tool, edit))
    .split("confirm_target: ")[1];
  command.mockResolvedValueOnce("changed").mockResolvedValueOnce("1");
  expect(await run(tool, { ...edit, confirm_target: target })).toContain("*F is disabled");
  expect(command.mock.calls[2]?.[0]).toContain(
    '/routing fantasy set numbers=*F name=lab dst-address=192.0.2.0/24 prefix-length=28-30 gateway=ether1 scope=40-50 target-scope=30 instance-id=0 dealer-id=0 seed=test count=2 offset=0 priv-offs=0 priv-size=0 use-hold=no comment="only a test"',
  );
});

test.each([
  [{ action: "enable", expected_count: 0 }, "disabled=yes and count=0", "enabled"],
  [{ action: "disable" }, "disabled=no", "disabled"],
  [{ action: "remove" }, "disabled=yes", "Removed"],
  [{ action: "set", count: 0 }, "disabled=yes", "disabled"],
  [{ action: "set", disabled: true, count: 0 }, "disabled=yes", "disabled"],
  [{ action: "set", disabled: false, expected_count: 0 }, "disabled=yes and count=0", "enabled"],
  [{ action: "set", disabled: true }, "disabled=no", "disabled"],
] as const)("Fantasy guard and readback for %o", async (input, guard, expected) => {
  const tool = "manage_fantasy_routes";
  const args = { ...input, id: "*C" };
  const confirm_target = z
    .string()
    .parse(await run(tool, args))
    .split("confirm_target: ")[1];
  expect(command).not.toHaveBeenCalled();
  const activation = expected === "enabled";
  const responses = ["skipped", "changed", input.action === "remove" ? "0" : "1"];
  command.mockImplementation(async (text) =>
    text.startsWith(":local rule") ? "192.0.2.0/24|28-30" : responses.shift()!,
  );
  expect(await run(tool, { ...args, confirm_target })).toContain("Skipped");
  expect(command).toHaveBeenCalledTimes(activation ? 2 : 1);
  expect(await run(tool, { ...args, confirm_target })).toContain(expected);
  const calls = command.mock.calls.filter(([text]) => !text.startsWith(":local rule"));
  const retained = activation ? " and dst-address=192.0.2.0/24 and prefix-length=28-30" : "";
  expect(calls[0]?.[0]).toContain(
    `[:len [/routing fantasy find where .id=*C and ${guard}${retained}]]`,
  );
  expect(calls[0]?.[0]).toContain(`/routing fantasy ${input.action} numbers=*C`);
  if ("disabled" in input) {
    expect(calls[0]?.[0]).toContain(`set numbers=*C disabled=${input.disabled ? "yes" : "no"}`);
    expect(calls[2]?.[0]).toContain(`disabled=${input.disabled ? "yes" : "no"}`);
  }
  expect(calls[2]?.[0]).toContain(":put [:len [/routing fantasy find where .id=*C");
});

test("Fantasy set cannot combine activation with edits or reuse a preview for another count", async () => {
  const name = "manage_fantasy_routes";
  const args = { action: "set", id: "*A", disabled: false };
  for (const bad of [
    {},
    { expected_count: 0, count: 0 },
    { expected_count: 0, comment: "change" },
    { action: "enable", expected_count: 0 },
    { action: "remove", disabled: true },
    { action: "disable" },
    { disabled: true, expected_count: 0 },
  ])
    expect(await run(name, { ...args, ...bad })).toMatch(/^Error:/);
  const target = z
    .string()
    .parse(await run(name, { ...args, expected_count: 0 }))
    .split("confirm_target: ")[1];
  expect(target).toContain("disabled=no");
  expect(await run(name, { ...args, expected_count: 1, confirm_target: target })).toMatch(
    /^Error:/,
  );
  expect(command).not.toHaveBeenCalled();
});
test("Fantasy activation rejects absent count and fails closed on uncertain outcomes", async () => {
  const tool = "manage_fantasy_routes";
  const args = { action: "enable", id: "*3" };
  expect(await run(tool, args)).toMatch(/^Error:/);
  const data = { ...args, expected_count: 3 };
  const confirm_target = z
    .string()
    .parse(await run(tool, data))
    .split("confirm_target: ")[1];
  command
    .mockResolvedValueOnce("192.0.2.0/24|")
    .mockResolvedValueOnce("changed")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("192.0.2.0/24|")
    .mockResolvedValueOnce("ambiguous");
  expect(await run(tool, { ...data, confirm_target })).toContain("unconfirmed");
  expect(await run(tool, { ...data, confirm_target })).toContain("Unconfirmed");
  expect(command).toHaveBeenCalledTimes(5);
});

test.each([
  ["/ip route", "192.0.2.0/24"],
  ["/ipv6 route", "2001:db8:26::/64"],
])("combined route actions verify one static prefix via %s", async (path, dst_address) => {
  const tool = "change_static_route";
  for (const fields of [
    { action: "enable" },
    { action: "disable" },
    { action: "set", comment: "", disabled: false, unset: ["distance", "vrf-interface"] },
  ]) {
    command.mockReset();
    const args = { ...fields, dst_address, route_id: "*8000000B" };
    const confirm_target = z
      .string()
      .parse(await run(tool, args))
      .split("confirm_target: ")[1];
    expect(await run(tool, { ...args, confirm_target, route_id: "*8000000C" })).toMatch(/^Error:/);
    expect(command).not.toHaveBeenCalled();
    command
      .mockResolvedValueOnce("skipped")
      .mockResolvedValueOnce("changed")
      .mockResolvedValueOnce("1");
    expect(await run(tool, { ...args, confirm_target })).toContain("Skipped");
    expect(command).toHaveBeenCalledTimes(1);
    expect(await run(tool, { ...args, confirm_target })).toContain("verified");
    const write = command.mock.calls[0]?.[0];
    expect(write).toContain(
      `[:len [${path} find where .id=*8000000B and static=yes and dst-address=${dst_address}]]`,
    );
    expect(write).toContain(`${path} ${fields.action} numbers=*8000000B`);
    expect(issued()).not.toContain("/routing route");
    if (fields.action === "set") {
      expect(write).toContain('disabled=no comment="" !distance !vrf-interface');
      expect(command.mock.calls.at(-1)?.[0]).toContain(
        "and (!distance or distance=1) and !vrf-interface",
      );
    }
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      fields.action === "disable" ? "and disabled=yes" : "and !disabled",
    );
  }
});
test.each([
  ["192.0.2.2", 32],
  ["2001:db8:390::3", 128],
] as const)("combined host routes restore the prefix width for %s", async (dst_address, width) => {
  const args = { action: "set", route_id: "*80000002", dst_address, comment: "host" };
  const preview = z
    .string()
    .parse(await run("change_static_route", args))
    .split("confirm_target: ")[1];
  const prefix = `${dst_address}/${width}`;
  expect(preview).toContain(dst_address);
  command.mockResolvedValueOnce("changed").mockResolvedValueOnce("1");
  expect(await run("change_static_route", { ...args, confirm_target: preview })).toContain(
    "verified",
  );
  for (const [text] of command.mock.calls)
    expect(text).toContain(`( dst-address=${dst_address} or dst-address=${prefix} )`);
});
test("combined routes reject ordinals, mismatched actions and ambiguous replies", async () => {
  const tool = "change_static_route";
  const args = { action: "set", route_id: "*1", dst_address: "192.0.2.0/24" };
  for (const unset of [[], ["afi"], ["nexthop-id"], ["rpki"], ["rpki-aspa"], ["gateway"]])
    expect(() => parse(tool, { ...args, unset })).toThrow();
  expect(await run(tool, { ...args, unset: ["distance", "distance"] })).toMatch(/^Error:/);
  expect(await run(tool, { ...args, action: "enable", unset: ["distance"] })).toMatch(/^Error:/);
  const preview = z
    .string()
    .parse(await run(tool, { ...args, unset: ["distance"] }))
    .split("confirm_target: ")[1];
  expect(preview).toContain("!distance");
  expect(await run(tool, { ...args, unset: ["scope"], confirm_target: preview })).toMatch(
    /^Error:/,
  );
  expect(() => parse(tool, { ...args, route_id: "0" })).toThrow();
  expect(() => parse(tool, { ...args, dst_address: "1;quit" })).toThrow();
  expect(await run(tool, args)).toMatch(/^Error:/);
  expect(await run(tool, { ...args, action: "disable", disabled: true })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  const input = { ...args, comment: "lab route" };
  const confirm_target = z
    .string()
    .parse(await run(tool, input))
    .split("confirm_target: ")[1];
  command
    .mockResolvedValueOnce("changed")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("failure: no permission");
  expect(await run(tool, { ...input, confirm_target })).toMatch(/^Error:/);
  expect(await run(tool, { ...input, confirm_target })).toMatch(/^Error:/);
  expect(command).toHaveBeenCalledTimes(3);
});
test("certificate arguments are masked in structured and text audit records", () => {
  const payload = {
    pem: "QUJD",
    request: {
      eab_kid: "tenant",
      eab_key_b64: "YWJjZA",
      eab_hmac_key: "YmFzZQ",
      challenge_passphrase: "hidden",
    },
  };
  expect(JSON.stringify(redact(payload))).not.toMatch(/QUJD|tenant|YWJjZA|YmFzZQ|hidden/);
  expect(
    redactAuditText(
      "pem=QUJD eab-kid=tenant eab-key-b64=YWJjZA eab-hmac-key=YmFzZQ challenge-passphrase=hidden",
    ),
  ).not.toMatch(/QUJD|tenant|YWJjZA|YmFzZQ|hidden/);
});

test.each([
  ["get_iot_status", { section: "mqtt" }, "/iot mqtt print"],
  ["get_dude_status", { section: "settings" }, "/dude settings print"],
] as const)(
  "package settings distinguish an empty %s menu from unavailable commands",
  async (name, args, path) => {
    command
      .mockResolvedValueOnce("\r\n")
      .mockResolvedValueOnce("bad command name mqtt")
      .mockResolvedValueOnce("password=sample");
    expect(await run(name, args)).toContain("No fields returned");
    expect(issued()).toBe(path);
    expect(await run(name, args)).toMatch(/^Error/);
    expect(await run(name, args)).not.toContain("sample");
  },
);

test("IoT section reads only the requested subsystem", async () => {
  command.mockResolvedValueOnce("tcp-port: 502");
  expect(await run("get_iot_status", { section: "modbus" })).toContain("502");
  expect(issued()).toBe("/iot modbus print");
});

test("native environment preserves RouterOS types, excludes secrets and omits activity output", async () => {
  const { auditOutput } = await import("../src/observability/event");
  const name = "list_script_environment";
  const input = { format: "environment" };
  expect(await run(name, { ...input, name_filter: "name" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce('counter=2\r\nlabels={"a"; "b"}\r\n');
  expect(await run(name, input)).toContain('labels={"a"; "b"}');
  expect(issued()).toBe("/environment print");
  command
    .mockResolvedValueOnce('labPassword="first\r\nsecond"\r\n')
    .mockResolvedValueOnce("0 name=labPassword");
  const result = await run(name, input);
  expect(result).toContain("name=labPassword");
  expect(result).not.toMatch(/first|second/);
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    "/system script environment print terse proplist=name",
  );
  command
    .mockResolvedValueOnce('0 name="apiKey" value="sensitive"')
    .mockResolvedValueOnce("0 name=apiKey value=sensitive");
  expect(await run(name, {})).toMatch(/^Error/);
  expect(auditOutput("invoke_tool", { name }, "counter=12345", false)).not.toContain("12345");
});

test("7.25.3 accepts the multi-passphrase VLAN readback as none", async () => {
  command.mockResolvedValueOnce("*F");
  await run("provision_routeros_credential", {
    target: { kind: "wifi", group: "lab", vlan_id: 0 },
    confirm_menu: "/interface/wifi/security/multi-passphrase",
    secret: "test-secret",
  });
  expect(command.mock.calls[0]?.[0]).toContain("vlan-id=none");
});

test("7.25.3 rejects unsupported credential arguments before writing", async () => {
  const menu = "/system/ntp/key";
  expect(
    await run("provision_routeros_credential", {
      target: { kind: "ntp", key_id: 3, comment: "lab" },
      confirm_menu: menu,
      secret: "test-secret",
    }),
  ).toMatch(/^Error:/);
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*1",
      confirm_target: `${menu} *1`,
      properties: { comment: "lab" },
    }),
  ).toContain("ignores");
  expect(command).not.toHaveBeenCalled();
});

test("Netwatch rejects unsupported 7.26 options before sending a command to 7.25.3", async () => {
  for (const [tool, props] of [
    ["add_netwatch", { type: "https-get", sni: "example.org" }],
    ["update_netwatch", { thr_fail_count: 1 }],
    ["update_netwatch", { unset: ["http-path"] }],
  ] as const) {
    expect(await run(tool, { host: "192.0.2.1", ...props })).toContain("7.26");
  }
  expect(command).not.toHaveBeenCalled();
});

test("static switch host copies cannot inherit forwarding actions", async () => {
  const args = {
    action: "add",
    confirm: true,
    ...ruleBase,
    mac_address: "02:11:22:33:44:55",
    copy_from: "*A",
  };
  expect(await run("manage_switch_host", args)).toContain("Explicitly");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(
    await run("manage_switch_host", {
      ...args,
      mirror: false,
      drop: false,
      redirect_to_cpu: false,
      copy_to_cpu: false,
    }),
  ).toContain("accepted");
  expect(command.mock.calls[0]?.[0]).toContain(".id=*A and dynamic=no");
  for (const part of [
    "copy-from=*A",
    "mirror=no",
    "drop=no",
    "copy-to-cpu=no",
    "redirect-to-cpu=no",
  ])
    expect(command.mock.calls[1]?.[0]).toContain(part);
});

test("copy switch ACLs only from static rules on the selected chip and stage disabled", async () => {
  const args = { ...ruleBase, copy_from: "*A" };
  expect(await run("add_switch_rule", args)).toContain("disabled=true");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await run("add_switch_rule", { ...args, disabled: true })).toContain("static source");
  expect(command.mock.calls[0]?.[0]).toContain(".id=*A and !dynamic and switch=switch1");
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce(ruleDetails)
    .mockResolvedValueOnce("*F");
  expect(await run("add_switch_rule", { ...args, disabled: true })).toContain(
    "created successfully",
  );
  expect(command.mock.calls[2]?.[0]).toContain("disabled=yes copy-from=*A");
});

test("protect OSPF credentials in structured events, partial JSON and write failures", async () => {
  const data = { auth_key: "hidden", "auth-key": "hidden", args: { ospf_auth_key: "hidden" } };
  expect(JSON.stringify(redact(data))).not.toContain("hidden");
  expect(redactAuditText('{"ospf_auth_key":"hidden"')).not.toContain("hidden");
  command.mockResolvedValueOnce("1").mockRejectedValueOnce(new Error("hidden"));
  const result = await run("add_ospf_interface_template", {
    area: "edge",
    auth: "sha256",
    auth_id: 2,
    auth_key: "hidden",
    disabled: true,
  });
  expect(result).toMatch(/^Error:/);
  expect(result).not.toContain("hidden");
});

test("OSPF interface copies require a destination and explicit keyed authentication for new credentials", async () => {
  const menu = "/routing/ospf/interface";
  const args = { menu, confirm_menu: menu, ospf_auth_key: "hidden" };
  const props = {
    "copy-from": "*A",
    type: "virtual-link",
    disabled: true,
    auth: "sha256",
    "auth-id": 5,
    "vlink-neighbor-id": "192.0.2.1",
  };
  for (const patch of [
    { disabled: false },
    { "vlink-neighbor-id": "invalid" },
    { auth: "simple" },
    { "auth-id": 256 },
  ]) {
    expect(await run("add_routeros_item", { ...args, properties: { ...props, ...patch } })).toMatch(
      /^Error:/,
    );
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  const result = await run("add_routeros_item", { ...args, properties: props });
  expect(result).toContain("verified *F");
  expect(result).not.toContain("hidden");
  expect(command.mock.calls[1]?.[0]).toContain("auth-key=hidden copy-from=*A");
});

test("WireGuard interface copies regenerate the key and require a free port", async () => {
  const input = { name: "wg2", copy_from: "*A", listen_port: 51821, disabled: true };
  const copy = () => run("create_wireguard_interface", input);
  expect(await run("create_wireguard_interface", { ...input, private_key: "fixture" })).toMatch(
    /^Error/,
  );
  expect(command).not.toHaveBeenCalled();
  expect(await copy()).toContain("port in use");
  command
    .mockClear()
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1");
  expect(await copy()).toContain("verified *F");
  expect(command.mock.calls[3]?.[0]).toContain('disabled=yes private-key="" copy-from=*A');
});
test("WireGuard peer copies refuse private-key sources and verify the requested public key", async () => {
  const input = {
    name: "fresh",
    interface: "wg0",
    copy_from: "*A",
    disabled: true,
    public_key: "new",
    preshared_key: "replacement",
    allowed_address: "192.0.2.3/32",
  };
  const copy = () => run("add_wireguard_peer", input);
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("0");
  expect(await copy()).toContain("without a stored private key");
  expect(command.mock.calls[1]?.[0]).toContain('.id=*A and private-key=""');
  command
    .mockClear()
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1");
  expect(await copy()).toContain("verified *F");
  expect(command.mock.calls[4]?.[0]).toContain("preshared-key=replacement");
  expect(command.mock.calls[4]?.[0]).not.toContain("private-key=");
  expect(command.mock.calls[5]?.[0]).toContain(
    'interface=wg0 and public-key=new and private-key="" and disabled=yes',
  );
});
test("WireGuard keeps key material out of failed writes and detail reads", async () => {
  command.mockRejectedValueOnce(new Error("sensitive-value"));
  const result = await run("create_wireguard_interface", {
    name: "wg2",
    private_key: "sensitive-value",
  });
  expect(result).toContain("unconfirmed");
  expect(result).not.toContain("sensitive-value");
  command.mockResolvedValueOnce(
    'public-key=test private-key="sensitive-value" preshared-key=secret-value',
  );
  const details = await run("get_wireguard_interface", { name: "wg2" });
  expect(details).toContain("public-key=test");
  expect(details).not.toContain("-value");
});
test("WireGuard peer and mesh keepalives must survive whole-second storage", () => {
  const peer = { interface: "wg0", public_key: "key", allowed_address: "192.0.2.1/32" };
  for (const value of [
    "0",
    "18:12:15",
    "65535",
    "1000ms",
    "25 s",
    "2h3m4s",
    "0:05",
    "1:2:3",
    "1.5m",
    "0.1s900ms",
    "00:00:60",
    "1000000us",
    "1m 10s",
  ]) {
    expect(
      () =>
        parse("add_wireguard_peer", {
          ...peer,
          persistent_keepalive: value,
          client_keepalive: value,
        }),
      value,
    ).not.toThrow();
  }
  for (const value of [
    "0.5s",
    "00:00:25.5",
    "1s500ms",
    "18:12:16",
    "19:00",
    "65536000ms",
    "1d",
    "-1",
    "1ms",
    "2 5",
    "none",
    "",
  ]) {
    expect(
      () => parse("add_wireguard_peer", { ...peer, client_keepalive: value }),
      value,
    ).toThrow();
    expect(
      () => parse("update_wireguard_peer", { peer_id: "*A", persistent_keepalive: value }),
      value,
    ).toThrow();
    expect(
      () => parse("build_wireguard_mesh", { devices: ["a", "b"], persistent_keepalive: value }),
      value,
    ).toThrow();
  }
  expect(() =>
    parse("build_wireguard_mesh", { devices: ["a", "b"], persistent_keepalive: "1:00" }),
  ).not.toThrow();
});
test("WireGuard client port and keepalive reject overflow and quote non-bare values", async () => {
  const tool = "update_wireguard_peer";
  for (const fields of [
    { client_listen_port: -1 },
    { client_listen_port: 65536 },
    { persistent_keepalive: "65536s" },
  ])
    expect(() => parse(tool, { peer_id: "*A", ...fields })).toThrow();
  await run(tool, { peer_id: "*A", client_listen_port: 0, persistent_keepalive: "25 s" });
  expect(issued()).toContain('persistent-keepalive="25 s"');
  expect(issued()).toContain("client-listen-port=0");
});

test("Back To Home defaults to no LAN access and refuses ineffective expiry edits", async () => {
  expect(() =>
    parse("update_back_to_home_user", { numbers: "*A", disabled: false, expires: "never" }),
  ).toThrow(/ignores expiry/);
  expect(
    await run("update_back_to_home_user", { numbers: "*A", disabled: false, unset: ["expires"] }),
  ).toContain("ignores expiry");
  expect(command).not.toHaveBeenCalled();
  expect(parse("add_back_to_home_user", { name: "guest" })).toMatchObject({ allow_lan: false });
  for (const expires of ["1h;quit", "0s", "0.1s", "2107-01-01 00:00:00"])
    expect(() => parse("add_back_to_home_user", { name: "guest", expires })).toThrow();
  for (const operation of ["set", "edit"])
    expect(
      await run("describe_routeros_fields", {
        menu: "/ip/cloud/back-to-home-user",
        operation,
        field: "expires",
      }),
    ).toMatch(/^Error:/);
  expect(issued()).toBe("");
});
test("Back To Home copies only public client settings and verifies a distinct public key", async () => {
  const tool = "add_back_to_home_user";
  const input = { copy_from: "*A", name: "new", disabled: true, expires: "1h" };
  for (const patch of [{ disabled: false }, { expires: undefined }])
    expect(await run(tool, { ...input, ...patch })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  const source = {
    ".id": "*A",
    name: "old",
    "file-access-token": "secret-token",
    "private-key": "hidden",
    "file-access": "full",
    "file-access-path": "private",
    "allow-lan": true,
    "client-dns": "192.0.2.1",
    "client-allowed-address": ["192.0.2.0/24", "2001:db8::/32"],
    comment: "sample",
  };
  command
    .mockResolvedValueOnce(JSON.stringify([source]))
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(
      JSON.stringify([{ ".id": "*B", name: "new", "file-access-token": "secret-token" }]),
    );
  const result = await run(tool, input);
  expect(result).toContain(".id=*B");
  expect(result).not.toContain("secret-token");
  expect(issued()).not.toMatch(/hidden|secret-token|private-key|file-access-token|copy-from=/);
  const write = command.mock.calls[1]![0];
  expect(write).toContain("name=new allow-lan=no comment=sample disabled=yes expires=1h");
  expect(write).toContain(
    "client-dns=192.0.2.1 client-allowed-address=192.0.2.0/24,2001:db8::/32 file-access=disabled",
  );
  expect(write).not.toContain("file-access-path");
  expect(command.mock.calls[2]![0]).toContain(
    "public-key!=[/ip cloud back-to-home-user get number=*A value-name=public-key]",
  );
  command
    .mockResolvedValueOnce(JSON.stringify([source]))
    .mockResolvedValueOnce("*C")
    .mockResolvedValueOnce("0");
  expect(await run(tool, input)).toContain("unconfirmed");
});
test("Back To Home copies check the source, upload policy and distinct link without exposing it", async () => {
  const tool = "manage_back_to_home_file";
  const a = {
    action: "add",
    path: "other.txt",
    copy_from: "*1",
    disabled: true,
    confirm: true,
    expires: "30m",
  };
  for (const patch of [{ action: "set", id: "*2" }, { disabled: false }, { expires: undefined }])
    expect(await run(tool, { ...a, ...patch })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await run(tool, a)).toContain("missing");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*2").mockResolvedValueOnce("1");
  expect(await run(tool, a)).toContain("presence verified");
  expect(command.mock.calls[2]![0]).toContain(
    "path=other.txt allow-uploads=no disabled=yes expires=30m copy-from=*1",
  );
  expect(command.mock.calls[3]![0]).toContain(
    'path=/other.txt and allow-uploads=no and disabled=yes and expires!=never and key~"." and key!=[/ip cloud back-to-home-file get number=*1 value-name=key]',
  );
  for (const result of ["0", "https://secret.test"]) {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("*3").mockResolvedValueOnce(result);
    expect(await run(tool, a)).toMatch(/^Error: Share change unconfirmed/);
  }
  expect(command).toHaveBeenCalledTimes(10);
});
test("absolute share expiry rejects old dates, overflow and silent calendar drift", async () => {
  const a = { action: "set", id: "*1", expires: "2030-10-01 00:00:00", confirm: true };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("expired");
  expect(await run("manage_back_to_home_file", a)).toContain("future");
  expect(issued()).toContain("($bthTTL + [:timestamp]) >= 4294967295s");
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("false");
  expect(await run("manage_back_to_home_file", a)).toContain("expiry unconfirmed");
  expect(command.mock.calls.at(-1)![0]).toContain(
    'get number=*1 value-name=expires] = "2030-10-01 00:00:00"',
  );
  const confirm_target = JSON.stringify(["offline", "enable", "*1", "/a.txt", false, a.expires]);
  command.mockResolvedValueOnce("changed").mockResolvedValueOnce("1");
  expect(
    await run("set_back_to_home_file_enabled", {
      id: "*1",
      enabled: true,
      path: "a.txt",
      expires: a.expires,
      expected_allow_uploads: false,
      confirm_target,
    }),
  ).toContain("State verified");
  expect(command.mock.calls.at(-2)![0]).toMatch(
    /expires=\$bthTTL.*expiry mismatch.*enable numbers=\*1/,
  );
});

test.each(["add_dot1x_server", "update_dot1x_server"])(
  "%s validates VLANs and exact timer precision before writing",
  async (name) => {
    const base = name.startsWith("add") ? { interface: "ether2" } : { server_id: "*A" };
    for (const invalid of [
      { auth_timeout: "101ms" },
      { retrans_timeout: "99ms" },
      { auth_timeout: "42949673s" },
      { reauth_period: "1500ms" },
      { reauth_timeout: "0s" },
      { interim_update: "4294967296s" },
      { guest_vlan_id: 0 },
      { reject_vlan_id: "4095" },
      { server_fail_vlan_id: "0xfff" },
    ])
      expect(() => parse(name, { ...base, ...invalid })).toThrow();
    for (const conflict of [
      { auth_types: "dot1x,mac-auth", guest_vlan_id: 1 },
      { reauth_period: "1h", reauth_timeout: "none" },
    ])
      expect(await run(name, { ...base, ...conflict })).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
  },
);

test("802.1X validates normalized fields on the returned ID and clears inherited fields", async () => {
  command.mockResolvedValueOnce("*F");
  expect(
    await run("add_dot1x_server", {
      interface: "ether2",
      auth_types: "mac-auth,dot1x",
      reauth_timeout: "none",
      guest_vlan_id: "none",
      server_fail_vlan_id: 4094,
      reject_vlan_id: "0x20",
      auth_timeout: "110ms",
      interim_update: "0s",
      radius_mac_format: "xx-xx-xx-xx-xx-xx",
      disabled: true,
    }),
  ).toContain("added successfully");
  const [add, verify] = command.mock.calls.map(([text]) => text);
  expect(add).toContain("auth-types=mac-auth,dot1x");
  expect(add).toContain("!guest-vlan-id !reauth-timeout");
  expect(add).toContain("reject-vlan-id=32");
  expect(verify).toContain("count-only where .id=*F and interface=ether2");
  expect(verify).toContain("and (auth-types=dot1x or radius-mac-format=xx-xx-xx-xx-xx-xx");
  expect(verify).toContain("and !guest-vlan-id and !reauth-timeout");
});

test("802.1X rejects conflicting resets and ambiguous rows before set or remove", async () => {
  const server_id = "ether2";
  expect(() => parse("remove_dot1x_server", { server_id: "*F;*D" })).toThrow();
  for (const conflict of [
    { unset: ["reauth-timeout"], reauth_period: "1h" },
    { unset: ["reauth_period", "reauth-timeout"] },
    { unset: ["guest_vlan_id"], guest_vlan_id: 100 },
  ])
    expect(await run("update_dot1x_server", { server_id, ...conflict })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValue("*A;*B");
  for (const name of ["update_dot1x_server", "remove_dot1x_server"])
    expect(await run(name, { server_id, disabled: true })).toContain("ambiguous");
  expect(command).toHaveBeenCalledTimes(2);
  expect(issued()).not.toMatch(/server (set|remove)/);
});

test("802.1X never retries unconfirmed writes and verifies removal by ID", async () => {
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(
    await run("update_dot1x_server", { server_id: "*A", comment: "", unset: ["reject_vlan_id"] }),
  ).toContain("unconfirmed");
  expect(issued()).toContain("where .id=*A and !comment and !reject-vlan-id");
  expect(command).toHaveBeenCalledTimes(3);
  for (const count of ["1", "0"]) {
    command
      .mockClear()
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(count);
    expect(await run("remove_dot1x_server", { server_id: "ether2" })).toContain(
      count === "0" ? "removed successfully" : "unconfirmed",
    );
    expect(issued()).toContain(
      "remove numbers=*A\n/interface dot1x server print count-only where .id=*A",
    );
    expect(command).toHaveBeenCalledTimes(3);
  }
});

test("802.1X client moves verify ordered methods and never query the password", async () => {
  const base = { client_id: "ether2", interface: "ether3" };
  for (const eap_methods of ["eap", "tls", "eap-peap,", "eap-ttls,eap-other"])
    expect(() => parse("update_dot1x_client", { ...base, eap_methods })).toThrow();
  command
    .mockResolvedValueOnce("*D")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("interface=ether3");
  const result = await run("update_dot1x_client", {
    ...base,
    eap_methods: "eap-peap, eap-ttls,eap-peap",
    password: "fixture-secret",
    unset: ["anon-identity", "certificate", "comment"],
  });
  expect(result).toContain("updated successfully");
  expect(result).not.toContain("fixture-secret");
  const [find, set, verify, details] = command.mock.calls.map(([c]) => c);
  expect(find).toContain("find where interface=ether2");
  expect(set).toContain(
    'set numbers=*D interface=ether3 eap-methods=eap-peap,eap-ttls anon-identity="" certificate=none password=fixture-secret comment=""',
  );
  expect(verify).toContain(
    'where .id=*D and interface=ether3 and eap-methods=eap-peap,eap-ttls and anon-identity="" and certificate=none and !comment',
  );
  expect(verify).not.toContain("password");
  expect(details).toContain("where .id=*D");
});

test("802.1X clients verify creation, reject ambiguous edits and require removal confirmation", async () => {
  const input = { interface: "ether2", identity: "lab", eap_methods: "eap-peap", disabled: true };
  command.mockResolvedValueOnce("*D").mockResolvedValueOnce("0");
  expect(await run("add_dot1x_client", input)).toContain("unconfirmed");
  expect(issued()).toContain("count-only where .id=*D and interface=ether2");
  expect(command).toHaveBeenCalledTimes(2);
  const target = { client_id: "ether2" };
  command.mockClear().mockResolvedValueOnce("*A;*D");
  expect(await run("update_dot1x_client", { ...target, disabled: true })).toContain("ambiguous");
  expect(command).toHaveBeenCalledOnce();
  command
    .mockClear()
    .mockResolvedValueOnce("*D")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await run("remove_dot1x_client", target)).toContain("unconfirmed");
  expect(issued()).toContain(
    "remove numbers=*D\n/interface dot1x client print count-only where .id=*D",
  );
});

test("802.1X rejects conflicting clears and missing details after a client update", async () => {
  const target = { client_id: "*1" };
  expect(
    await run("update_dot1x_client", { ...target, password: "fixture", unset: ["password"] }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("*1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("");
  expect(await run("update_dot1x_client", { ...target, unset: ["password"] })).toContain(
    "details unavailable",
  );
  expect(issued()).toContain('set numbers=*1 password=""');
  command.mockClear().mockResolvedValueOnce("*1");
  await run("update_dot1x_server", { server_id: "*1", unset: ["comment"] });
  expect(issued()).toContain('set numbers=*1 comment=""');
  expect(issued()).toContain("where .id=*1 and !comment");
});
