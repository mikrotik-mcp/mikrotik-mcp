/**
 * Offline tests for the tool-gateway meta-tools (find_tools / describe_tool /
 * invoke_tool) against the REAL catalog. These exercise the no-device paths:
 * search, schema inspection, unknown-name suggestions, and argument validation —
 * none of which touch a router.
 */
import { beforeAll, describe, expect, test } from "vite-plus/test";
import { MikrotikConfigSchema } from "../src/config";
import { createContext } from "../src/core/context";
import { invokeCall } from "../src/core/registry";
import { setConfig } from "../src/core/runtime";
import { semanticDocs, toolGatewayTools } from "../src/tools/tool-gateway";

setConfig(
  MikrotikConfigSchema.parse({
    devices: { default: { host: "127.0.0.1", port: 1 } },
    defaultDevice: "default",
  }),
);

const tool = (name: string) => {
  const t = toolGatewayTools.find((x) => x.name === name);
  if (!t) throw new Error(`gateway tool not found: ${name}`);
  return t;
};
const run = (name: string, args: unknown): Promise<string> =>
  Promise.resolve(tool(name).handler(args, createContext())).then((r) =>
    typeof r === "string" ? r : r.text,
  );

// Load the real catalog once, outside the first search assertion's time budget.
beforeAll(async () => {
  await semanticDocs();
});
describe("find_tools", () => {
  test.each([
    "/task next",
    "/task/next",
    "quit",
    "/quit;",
    "/system/telnet",
    "tool mac-telnet",
    "/system telnet address=192.0.2.1",
    "/tool/mac-telnet interface=none;",
  ])("explains how to run %s in the current shell", async (query) => {
    expect(await run("find_tools", { query })).toContain("interactive Shell");
  });
  test.each(["/task/next", "/quit", "/system telnet address=192.0.2.1", "/tool/mac-telnet"])(
    "discovers the shell control for %s",
    async (query) => {
      expect(await run("find_tools", { query })).toContain("control_routeros_shell");
    },
  );
  test("still discovers the task creator", async () => {
    expect(await run("find_tools", { query: "/task/add" })).toContain("add_routeros_task");
  });

  test.each(["نمایش DHCP server ها", "چه DHCP server هایی داریم؟", "لیست DHCP server"])(
    "keeps inspection results read-only for %s",
    async (query) => {
      const answer = await run("find_tools", { query, limit: 12 });
      expect(answer).toContain("list_dhcp_servers");
      expect(answer).not.toContain("create_dhcp_server");
    },
  );
  test.each([
    ["create a PPP-over-Ethernet client", "create_pppoe_client"],
    ["remove point-to-point protocol over ethernet server", "remove_pppoe_server"],
    ["update a virtual LAN interface", "update_vlan_interface"],
    ["create IP virtual routing and forwarding", "create_ip_vrf"],
    ["list border gateway protocol neighbors sessions", "list_bgp_sessions"],
    ["show virtual routing & forwarding instances", "list_ip_vrfs"],
    ["فهرست رابط‌هاي تجميع لينك", "list_bonding_interfaces"],
    ["نمایش پروفایل‌های سیم‌کارت LTE APN", "list_lte_apn_profiles"],
    ["show IPv6 network address translation rules", "list_ipv6_nat_rules"],
  ])(
    "recognizes the subject and preserves the operation without a model: %s",
    async (query, target) => {
      const text = await run("find_tools", { query, limit: 5 });
      expect(text.match(/^1\. (\w+)/m)?.[1]).toBe(target);
    },
  );
  // Each request is one way people and models really write. The right tool must be first.
  test.each([
    ["an identifier in camel case", "listIpAddresses", "list_ip_addresses"],
    ["a RouterOS console path", "/system reboot", "reboot_system"],
    ["two words written as one", "dhcpserver list", "list_dhcp_servers"],
    ["a typing mistake", "list wiregaurd peers", "list_wireguard_peers"],
    ["two letters swapped", "creat vlan interface", "create_vlan_interface"],
    ["another form of a word", "removed route", "remove_route"],
    ["British spelling", "ospf neighbours", "list_ospf_neighbors"],
    ["the word router is not the migration module", "restart the router", "reboot_system"],
    ["a short request with no verb asks to list", "wg peers", "list_wireguard_peers"],
    [
      "firewall stats are rule counters",
      "get NAT rule traffic stats by comment",
      "get_firewall_rule_counters",
    ],
    ["VPN stats are session usage", "OpenVPN daily stats", "analyze_ovpn_usage"],
  ])("%s: %s", async (_what, query, tool) => {
    const out = await run("find_tools", { query, limit: 3 });
    expect(out).toMatch(new RegExp(`^1\\. ${tool} `, "m"));
  });

  test("turn off and switch on are the verbs disable and enable", async () => {
    // Not first: the wireless twin has the same words. Both must be in the first three.
    const off = await run("find_tools", { query: "switch off interface ether3", limit: 3 });
    expect(off).toMatch(/\d\. disable_interface /);
    expect(off).not.toMatch(/switch_/);
    const on = await run("find_tools", { query: "turn the ether3 interface back on", limit: 3 });
    expect(on).toMatch(/\d\. enable_interface /);
    const share = await run("find_tools", { query: "turn on Back To Home file share", limit: 3 });
    expect(share).toMatch(/\d\. set_back_to_home_file_enabled /);
  });

  test("a ready call shows a list as a list", () => {
    const call = invokeCall("x", {
      required: ["servers", "name"],
      properties: { servers: { type: "array" }, name: { type: "string" } },
    });
    expect(call).toContain('"servers":["<servers>"]');
    expect(call).toContain('"name":"<name>"');
  });

  test.each([
    [
      "/interface ethernet switch qos",
      "read_routeros_table",
      [
        "/interface/ethernet/switch/qos/profile",
        "/interface/ethernet/switch/qos/port",
        "/interface/ethernet/switch/qos/map/ip",
        "/interface/ethernet/switch/qos/map",
        "/interface/ethernet/switch/qos/map/vlan",
        "/interface/ethernet/switch/qos/priority-flow-control",
        "/interface/ethernet/switch/qos/tx-manager/queue",
        "/interface/ethernet/switch/qos/tx-manager",
      ],
    ],
    [
      "/interface/ethernet/switch/qos/port/print",
      "read_routeros_table",
      ["/interface/ethernet/switch/qos/port"],
    ],
    ["/ip proxy cache-contents print", "read_routeros_table", ["/ip/proxy/cache-contents"]],
    ["/interface/dot1x/server/active", "read_routeros_table", ["/interface/dot1x/server/active"]],
    ["/system/swos/print", "read_routeros_settings", ["/system/swos"]],
  ] as const)("offers runnable inventory examples for %s", async (query, name, menus) => {
    const text = await run("find_tools", { query, limit: 1 });
    const calls = [...text.matchAll(/invoke_tool (\{.*\})$/gm)].map((m) => JSON.parse(m[1]!));
    expect(calls).toEqual(menus.map((menu) => ({ name, arguments: { menu } })));
  });

  test.each([
    [
      "/ip arp print proplist=",
      "describe_routeros_fields",
      { menu: "/ip/arp", operation: "print" },
    ],
    [
      "/interface/wifi/get value-name=",
      "describe_routeros_fields",
      { menu: "/interface/wifi", operation: "get" },
    ],
    [
      "/system clock get value-name=",
      "describe_routeros_fields",
      { menu: "/system/clock", operation: "get" },
    ],
    [
      "/user/ssh-keys/private/find",
      "read_routeros_table",
      { menu: "/user/ssh-keys/private", ids_only: true },
    ],
    [
      "/user ssh-keys private get value-name=bits",
      "read_routeros_table",
      { menu: "/user/ssh-keys/private", id: "<id>", value_name: "bits" },
    ],
    [
      "/system/default-configuration/script/get",
      "inspect_default_configuration",
      { view: "script", value_name: "script" },
    ],
    [
      "/system default-configuration get value-name=custom-script as-string",
      "inspect_default_configuration",
      { view: "default", value_name: "custom-script", as_string: true },
    ],
    [
      "/system default-configuration caps-mode-script print",
      "inspect_default_configuration",
      { view: "caps-mode-script" },
    ],
    [
      "/interface bridge port edit number=*A value-name=comment",
      "edit_routeros_item",
      { menu: "/interface/bridge/port" },
    ],
    [
      "/ip firewall filter edit number=*A value-name=comment",
      "describe_routeros_fields",
      { menu: "/ip/firewall/filter", operation: "edit", field: "comment" },
    ],
    [
      "/interface/wifi/edit number=*1 value-name=configuration.ssid",
      "describe_routeros_fields",
      { menu: "/interface/wifi", operation: "edit", field: "configuration.ssid" },
    ],
    [
      "/routing route unset numbers=*B value-name=distance",
      "describe_routeros_fields",
      { menu: "/routing/route", operation: "unset", field: "distance" },
    ],
    [
      "/ip pool reset numbers=*1 ranges=192.0.2.1",
      "reset_routeros_properties",
      { menu: "/ip/pool" },
    ],
    ["/ip/socks/edit value-name=enabled", "configure_routeros_settings", { menu: "/ip/socks" }],
    ["/log/warning", "write_log_message", { level: "warning", message: "<message>" }],
    [
      "/interface/ethernet/find",
      "read_routeros_table",
      { menu: "/interface/ethernet", ids_only: true },
    ],
    [
      "/interface/ethernet/get value-name=mtu",
      "read_routeros_table",
      { menu: "/interface/ethernet", id: "<id>", value_name: "mtu" },
    ],
    ["/iot mqtt get", "read_routeros_settings", { menu: "/iot/mqtt", get_all: true }],
    ["/dude/settings/get", "read_routeros_settings", { menu: "/dude/settings", get_all: true }],
    ["/iot/mqtt/print", "get_iot_status", { section: "mqtt" }],
    ["/dude settings print", "get_dude_status", { section: "settings" }],
    [
      ":put [/system clock get]",
      "read_routeros_settings",
      { menu: "/system/clock", get_all: true },
    ],
    [
      "/system device-mode get values=config",
      "read_routeros_settings",
      { menu: "/system/device-mode", values: "config", get_all: true },
    ],
    [
      "/system clock get time",
      "read_routeros_settings",
      { menu: "/system/clock", value_name: "time" },
    ],
    [
      ":put [/system/resource/get version]",
      "read_routeros_settings",
      { menu: "/system/resource", value_name: "version" },
    ],
    [
      "/system ntp client get status",
      "read_routeros_settings",
      { menu: "/system/ntp/client", value_name: "status" },
    ],
    ["/port get serial0 baud-rate", "get_port", { name: "serial0", value_name: "baud-rate" }],
    [
      "/system health get value-name=cpu-temp",
      "read_routeros_settings",
      { menu: "/system/health", value_name: "cpu-temp" },
    ],
    [
      "/system health get *1 value-name=value",
      "read_routeros_table",
      { menu: "/system/health", id: "*1", value_name: "value" },
    ],
    ["/system script find", "read_routeros_table", { menu: "/system/script", ids_only: true }],
    [
      "/system resource get value-name=cpu-load",
      "read_routeros_settings",
      { menu: "/system/resource", value_name: "cpu-load" },
    ],
  ] as const)("offers the correct CLI operation for %s", async (query, name, args) => {
    const text = await run("find_tools", { query, limit: 1 });
    expect(text).toContain(`invoke_tool ${JSON.stringify({ name, arguments: args })}`);
  });
  test.each([
    [
      '/ip address get [find interface="ether1"] address',
      { menu: "/ip/address", where: 'interface="ether1"', value_name: "address" },
    ],
    [
      ":put [/system script get [find name=x] owner]",
      { menu: "/system/script", where: "name=x", value_name: "owner" },
    ],
    [
      ':put [/interface/bridge/get number=[find where (name~"^Lab[AB]" or name=x) and !disabled] value-name=mtu as-string]',
      {
        menu: "/interface/bridge",
        where: '(name~"^Lab[AB]" or name=x) and !disabled',
        value_name: "mtu",
        as_string: true,
      },
    ],
    [
      "/ip address find interface=ether1 disabled=no",
      {
        menu: "/ip/address",
        ids_only: true,
        filters: [
          { field: "interface", value: "ether1" },
          { field: "disabled", value: "no" },
        ],
      },
    ],
    ["/user get admin group", { menu: "/user", item_name: "admin", value_name: "group" }],
    [
      ':put [/interface bridge get number="Lab and C" value-name=mtu]',
      { menu: "/interface/bridge", item_name: "Lab and C", value_name: "mtu" },
    ],
    [
      '/system scheduler get value-name=disabled number="Name where A"',
      { menu: "/system/scheduler", item_name: "Name where A", value_name: "disabled" },
    ],
    [
      "/file get LabDir/Item.txt size",
      { menu: "/file", item_name: "LabDir/Item.txt", value_name: "size" },
    ],
    [
      "/system scheduler get [find name=Daily] owner",
      { menu: "/system/scheduler", where: "name=Daily", value_name: "owner" },
    ],
    [
      '/system script job print proplist=script,policy where script="Daily Job"',
      {
        menu: "/system/script/job",
        fields: ["script", "policy"],
        filters: [{ field: "script", value: "Daily Job" }],
      },
    ],
    [
      "/system script job get *B policy",
      { menu: "/system/script/job", id: "*B", value_name: "policy" },
    ],
    [
      "/system history print proplist=by,time where by=admin",
      {
        menu: "/system/history",
        fields: ["by", "time"],
        filters: [{ field: "by", value: "admin" }],
      },
    ],
    ["/system scheduler get *0 name", { menu: "/system/scheduler", id: "*0", value_name: "name" }],
    ["/disk get number=*B slot", { menu: "/disk", id: "*B", value_name: "slot" }],
    ["/port get *1 name", { menu: "/port", id: "*1", value_name: "name" }],
    ["/container get *2 running", { menu: "/container", id: "*2", value_name: "running" }],
    [
      "/system script environment get *A name",
      { menu: "/system/script/environment", id: "*A", value_name: "name" },
    ],
    [
      ":put [/system/script/get *A run-count]",
      { menu: "/system/script", id: "*A", value_name: "run-count" },
    ],
    [":put [/file get **ABcd name]", { menu: "/file", id: "**ABcd", value_name: "name" }],
    [
      ':put [/system script find where name="Case.Sensitive"]',
      {
        menu: "/system/script",
        ids_only: true,
        filters: [{ field: "name", value: "Case.Sensitive" }],
      },
    ],
    ["/file find where .id=**Case42", { menu: "/file", id: "**Case42", ids_only: true }],
    [
      "/container print where name=web and .id=*A",
      { menu: "/container", id: "*A", filters: [{ field: "name", value: "web" }] },
    ],
    [
      ':put [/system script find where .id="*1" and name=Daily]',
      {
        menu: "/system/script",
        id: "*1",
        ids_only: true,
        filters: [{ field: "name", value: "Daily" }],
      },
    ],
    ["/ppp/active/find", { menu: "/ppp/active", ids_only: true }],
    ["/file/find", { menu: "/file", ids_only: true }],
    ["/container find", { menu: "/container", ids_only: true }],
    ["/system logging action find", { menu: "/system/logging/action", ids_only: true }],
    [
      "/ppp active get *80000000 address",
      { menu: "/ppp/active", id: "*80000000", value_name: "address" },
    ],
    [
      "/ppp/active/get *80000000 session-id",
      { menu: "/ppp/active", id: "*80000000", value_name: "session-id" },
    ],
    [
      '/ppp active find where name="Lab.User" and caller-id=52:54:00:12:34:02',
      {
        menu: "/ppp/active",
        ids_only: true,
        filters: [
          { field: "name", value: "Lab.User" },
          { field: "caller-id", value: "52:54:00:12:34:02" },
        ],
      },
    ],
    ["/ip/pool/used/get *12 info", { menu: "/ip/pool/used", id: "*12", value_name: "info" }],
    [
      "/ipv6/pool/used/find where info=BridgeA",
      { menu: "/ipv6/pool/used", ids_only: true, filters: [{ field: "info", value: "BridgeA" }] },
    ],
    [
      "/interface/ethernet/find where name=Uplink1",
      {
        menu: "/interface/ethernet",
        ids_only: true,
        filters: [{ field: "name", value: "Uplink1" }],
      },
    ],
    [
      '/interface bridge print where !disabled and name="First Bridge"',
      {
        menu: "/interface/bridge",
        filters: [
          { field: "disabled", value: false },
          { field: "name", value: "First Bridge" },
        ],
      },
    ],
    [
      "/interface ethernet print stats order-by=-driver-rx-packet where running",
      {
        menu: "/interface/ethernet",
        print_mode: "stats",
        order_by: "-driver-rx-packet",
        order_scope: "table",
        filters: [{ field: "running", value: true }],
      },
    ],
    [
      "/ip address print proplist=address where address=192.0.2.1/24",
      {
        menu: "/ip/address",
        fields: ["address"],
        filters: [{ field: "address", value: "192.0.2.1/24" }],
      },
    ],
    [
      '/container get *2 "download/extract failed"',
      { menu: "/container", id: "*2", value_name: "download/extract failed" },
    ],
    [
      '/iot mqtt brokers get number=*2 value-name="Will message enabled"',
      { menu: "/iot/mqtt/brokers", id: "*2", value_name: "Will message enabled" },
    ],
    [
      '/iot/mqtt/brokers/find where !$"Will message enabled"',
      {
        menu: "/iot/mqtt/brokers",
        ids_only: true,
        filters: [{ field: "Will message enabled", value: false }],
      },
    ],
    [
      "/interface/wireless/print proplist=basic-rates-a/g,supported-rates-a/g",
      { menu: "/interface/wireless", fields: ["basic-rates-a/g", "supported-rates-a/g"] },
    ],
    ["/interface/get *A", { menu: "/interface", id: "*A", get_all: true }],
    ["/file get number=**AbCD", { menu: "/file", id: "**AbCD", get_all: true }],
    [
      '/interface bridge get number="Bridge Lab"',
      { menu: "/interface/bridge", item_name: "Bridge Lab", get_all: true },
    ],
    [
      ":put [/ip address get [find where interface=ether1]]",
      { menu: "/ip/address", where: "interface=ether1", get_all: true },
    ],
    [
      "/interface wifi configuration get Lab values=config",
      { menu: "/interface/wifi/configuration", item_name: "Lab", values: "config", get_all: true },
    ],
    [
      "/routing stats memory get *A page-cell-count",
      { menu: "/routing/stats/memory", id: "*A", value_name: "page-cell-count" },
    ],
    [
      "/interface wireless nstreme-dual get *5 rates-a/g",
      { menu: "/interface/wireless/nstreme-dual", id: "*5", value_name: "rates-a/g" },
    ],
    [
      "/container get *1 downloading/extracting",
      { menu: "/container", id: "*1", value_name: "downloading/extracting" },
    ],
    [
      "/certificate get *C private-key",
      { menu: "/certificate", id: "*C", value_name: "private-key" },
    ],
    [
      '/ip hotspot host find where $"DHCP"',
      { menu: "/ip/hotspot/host", ids_only: true, filters: [{ field: "DHCP", value: true }] },
    ],
    [
      "/ip hotspot find where !HTTPS",
      { menu: "/ip/hotspot", ids_only: true, filters: [{ field: "HTTPS", value: false }] },
    ],
    [
      "/user-manager session get *F active",
      { menu: "/user-manager/session", id: "*F", value_name: "active" },
    ],
    [
      "/user-manager session get *1 acct-session-id",
      { menu: "/user-manager/session", id: "*1", value_name: "acct-session-id" },
    ],
    [
      "/interface dot1x server active get *4 auth-info",
      { menu: "/interface/dot1x/server/active", id: "*4", value_name: "auth-info" },
    ],
    [
      "/file get number=**ABcd value-name=name as-string",
      { menu: "/file", id: "**ABcd", value_name: "name", as_string: true },
    ],
    [
      "/interface wifi get *A value-name=name values=config as-string-value",
      {
        menu: "/interface/wifi",
        id: "*A",
        value_name: "name",
        values: "config",
        as_string_value: true,
      },
    ],
    [
      "/interface wifi find values=all where !disabled",
      {
        menu: "/interface/wifi",
        ids_only: true,
        values: "all",
        filters: [{ field: "disabled", value: false }],
      },
    ],
  ] as const)("preserves inventory selectors in %s", async (query, expected) => {
    const text = await run("find_tools", { query, limit: 1 });
    const call = JSON.parse(text.match(/invoke_tool (\{.*\})$/m)![1]!);
    expect(call).toEqual({ name: "read_routeros_table", arguments: expected });
  });
  test.each([
    [
      "/system gps monitor once proplist=valid,satellites as-value",
      "get_system_gps",
      { view: "monitor", proplist: ["valid", "satellites"], as_value: true },
    ],
    ["/system/gps/print", "get_system_gps", { view: "settings" }],
    ["/routing isis lsp print", "list_isis_instances", { view: "lsp" }],
    [
      "/routing/isis/neighbor/print detail",
      "list_isis_instances",
      { view: "neighbor", print_mode: "detail" },
    ],
    [
      "/routing isis interface print show-ids",
      "list_isis_instances",
      { view: "interface", show_ids: true },
    ],
    [
      "/routing isis instance print value-list where name=Core",
      "list_isis_instances",
      { view: "instance", print_mode: "value-list", instance_filter: "Core" },
    ],
    [
      "/routing isis interface-template print show-ids terse where instance=Core",
      "list_isis_instances",
      { view: "interface-template", print_mode: "terse", show_ids: true, instance_filter: "Core" },
    ],
    [
      "/routing isis neighbor print terse show-ids where instance=igp and level-type=l2",
      "list_isis_instances",
      {
        view: "neighbor",
        print_mode: "terse",
        show_ids: true,
        instance_filter: "igp",
        level_filter: "l2",
      },
    ],
    [
      "/routing/isis/lsp/print detail where level=l1 and instance=Core",
      "list_isis_instances",
      { view: "lsp", print_mode: "detail", level_filter: "l1", instance_filter: "Core" },
    ],
    ["/container print where name=web.1", "list_containers", { exact_name: "web.1" }],
    [
      "/container print count-only where file=usb1/app.tar",
      "count_container_file_references",
      { file: "usb1/app.tar" },
    ],
    [
      '/ip dhcp-client print brief show-ids where interface="wan 1" and status=bound',
      "list_dhcp_clients",
      { print_mode: "brief", show_ids: true, exact_interface: "wan 1", status_filter: "bound" },
    ],
    [
      "/ipv6 dhcp-client print value-list where status=requesting-info... and !dynamic",
      "list_ipv6_dhcp_clients",
      { print_mode: "value-list", status_filter: "requesting-info...", dynamic: false },
    ],
    [
      "/ip dhcp-server print detail where name=Lab and disabled=no",
      "list_dhcp_servers",
      { print_mode: "detail", exact_name: "Lab", disabled: "no" },
    ],
    [
      "/ipv6 dhcp-server print terse show-ids where interface=Lab and !invalid",
      "list_ipv6_dhcp_servers",
      { print_mode: "terse", show_ids: true, interface_filter: "Lab", invalid: false },
    ],
    [
      "/ip dhcp-relay print detail where disabled and name=Lab",
      "list_ip_dhcp_relays",
      { print_mode: "detail", disabled: true, exact_name: "Lab" },
    ],
    [
      "/ipv6 dhcp-relay print brief where invalid=yes",
      "list_ipv6_dhcp_relays",
      { print_mode: "brief", invalid: "yes" },
    ],
    [
      "/ip dhcp-server lease print active show-ids where server=all and !dynamic and status=waiting",
      "list_dhcp_leases",
      { print_mode: "active", show_ids: true, server: "all", dynamic: false, status: "waiting" },
    ],
    [
      "/ipv6/dhcp-server/binding/print detail where duid=0x00030001020000000011 and iaid=0x11 and ia-type=pd",
      "list_ipv6_dhcp_bindings",
      { print_mode: "detail", duid: "0x00030001020000000011", iaid: "0x11", ia_type: "pd" },
    ],
    [
      "/ip dhcp-server network print value-list where address=192.0.2.0/24 and gateway=192.0.2.1",
      "list_dhcp_networks",
      { print_mode: "value-list", network: "192.0.2.0/24", gateway: "192.0.2.1" },
    ],
    [
      "/ipv6 dhcp-server binding print where iaid=0 and ia-type=na",
      "list_ipv6_dhcp_bindings",
      { print_mode: "detail", iaid: "0", ia_type: "na" },
    ],
    ["/interface print where name=Guest", "list_interfaces", { exact_name: "Guest" }],
    [
      "/interface bridge port print debug show-ids where bridge=Lab and pvid=41",
      "list_bridge_ports",
      { print_mode: "debug", show_ids: true, bridge_filter: "Lab", pvid_filter: 41 },
    ],
    [
      "/interface bridge mdb print detail where ports=trunk1,trunk2 and on-ports=ether3",
      "list_bridge_mdb",
      { print_mode: "detail", interface_filter: "trunk1,trunk2", on_interface_filter: "ether3" },
    ],
    [
      "/interface/bridge/vlan/print brief where vlan-ids=51,53-55",
      "list_bridge_vlans",
      { print_mode: "brief", vlan_ids_filter: "51,53-55" },
    ],
    [
      "/interface bridge host print detail where mac-address=02:00:00:00:00:41 and vid=41",
      "list_bridge_hosts",
      { print_mode: "detail", mac_address: "02:00:00:00:00:41", vid_filter: 41 },
    ],
    [
      "/ip route print detail show-ids where distance=0 and gateway=bridge",
      "list_routes",
      { print_mode: "detail", show_ids: true, distance_filter: 0, exact_gateway: "bridge" },
    ],
    [
      "/ipv6 route print stats where dst-address=2001:db8:411::/64 and static",
      "list_ipv6_routes",
      { print_mode: "stats", exact_dst: "2001:db8:411::/64", static_only: true },
    ],
    [
      "/ip pool print detail show-ids where name=Branch and next-pool=Backup and used=0 and total=16",
      "list_ip_pools",
      {
        print_mode: "detail",
        show_ids: true,
        exact_name: "Branch",
        next_pool: "Backup",
        used: 0,
        total: 16,
      },
    ],
    [
      "/ip pool used print terse where address=192.0.2.20 and pool=LabComplete and owner=DHCP",
      "list_ip_pool_used",
      {
        print_mode: "terse",
        exact_address: "192.0.2.20",
        pool_name: "LabComplete",
        owner_filter: "DHCP",
      },
    ],
    [
      "/ipv6 pool print brief where !inactive and dynamic=no and prefix-length=64 and actual-prefix=2001:db8::/56",
      "list_ipv6_pools",
      {
        print_mode: "brief",
        inactive: false,
        dynamic: "no",
        prefix_length: 64,
        actual_prefix: "2001:db8::/56",
      },
    ],
    [
      "/ipv6 pool used print value-list where prefix=2001:db8::/64 and info=Lab",
      "list_ipv6_pool_used",
      { print_mode: "value-list", exact_prefix: "2001:db8::/64", exact_info: "Lab" },
    ],
    [
      "/ipv6 nd print detail show-ids where default and !disabled and advertise-dns=self",
      "list_ipv6_nd",
      {
        print_mode: "detail",
        show_ids: true,
        default: true,
        disabled: false,
        advertise_dns: "self",
      },
    ],
    [
      "/ipv6 nd prefix print terse where prefix=none and 6to4-interface=none and !dynamic and on-link=yes",
      "list_ipv6_nd_prefixes",
      {
        print_mode: "terse",
        exact_prefix: "none",
        six_to_four_interface: "none",
        dynamic: false,
        on_link: "yes",
      },
    ],
    [
      "/ipv6 neighbor print brief where address=fe80::1 and interface=ether1 and vrf=main and !router",
      "list_ipv6_neighbors",
      {
        print_mode: "brief",
        exact_address: "fe80::1",
        interface_filter: "ether1",
        vrf: "main",
        router: false,
      },
    ],
    [
      "/ip/address/print terse where address=192.0.2.1/24",
      "list_ip_addresses",
      { print_mode: "terse", exact_address: "192.0.2.1/24" },
    ],
    [
      "/ipv6/address/print value-list where link-local and interface=Lab",
      "list_ipv6_addresses",
      { print_mode: "value-list", link_local: true, interface_filter: "Lab" },
    ],
    [
      "/ip address print detail where !dynamic and actual-interface=br and vrf=main and slave",
      "list_ip_addresses",
      { print_mode: "detail", dynamic: false, actual_interface: "br", vrf: "main", slave: true },
    ],
    [
      "/ipv6 address print brief where global and !deprecated and !advertise and no-dad=no",
      "list_ipv6_addresses",
      { print_mode: "brief", global: true, deprecated: false, advertise: false, no_dad: "no" },
    ],
    [
      "/interface print show-ids brief where type=macvlan and disabled",
      "list_interfaces",
      { print_mode: "brief", show_ids: true, type_filter: "macvlan", disabled_only: true },
    ],
    [
      "/interface/print value-list where name=Office",
      "list_interfaces",
      { print_mode: "value-list", exact_name: "Office" },
    ],
    [
      "/interface print stats-detail show-ids where type=vxlan and running=yes",
      "get_interface_stats",
      { detail: true, show_ids: true, type_filter: "vxlan", running_only: true },
    ],
    [
      "/interface print stats where name=wan",
      "get_interface_stats",
      { name: "wan", detail: false },
    ],
    [
      "/ip firewall mangle print stats where chain=output",
      "get_firewall_rule_counters",
      { family: "ipv4", table: "mangle", chain: "output" },
    ],
  ] as const)("retains dedicated filters in %s", async (query, name, args) => {
    const text = await run("find_tools", { query, limit: 1 });
    expect(JSON.parse(text.match(/invoke_tool (\{.*\})$/m)![1]!)).toEqual({
      name,
      arguments: args,
    });
  });
  test("IS-IS suggestions never replace a partial print match with a broad summary", async () => {
    for (const suffix of [
      "value-list show-ids",
      "detail terse",
      "terse where level=l2",
      "detail where instance=x and instance=y",
      "terse where level-type=l1 or level-type=l2",
      "terse where .id=*A",
    ]) {
      const result = await run("find_tools", {
        query: `/routing isis neighbor print ${suffix}`,
        limit: 1,
      });
      expect(result).not.toContain('invoke_tool {"name":"list_isis_instances"');
    }
  });
  test("does not turn unsupported fields or expressions into a broader call", async () => {
    for (const query of [
      ":put [/system resource get version]; :put 2",
      ":put [/system resource get version] extra",
      ":put [/system script get [find source=x] owner]",
      ":put [/system script get [find name=x] source]",
      ":put [/system script get [find name=[/user get *1 name]] owner]",
      ":put [/ip address get [find interface=$wan] address]",
      "/ip address get [find interface=ether1] *2 address",
      "/system script get *1 owner name",
      "/system script get *1 comment",
      "/system script find where source=hidden",
      "/system script find where .id=*A and .id=*B",
      "/system script find where .id=**AA",
      "/disk print from=*1 where .id=*1",
      "/file find where .id=0",
      "/file get value-name=contents",
      "/certificate get *A private-key as-string",
      "/certificate find where private-key",
      "/container get *A downloading/invalid",
      "/ip hotspot find where !https",
      "/interface/ethernet/find where name=ether1 or (running and disabled",
      "/interface/ethernet/find where name=ether1 or .id=bad",
      "/system script find where name=ok or (source~secret and invalid)",
      "/interface bridge print where (name=LabA or name=LabB) and [find]",
      "/interface bridge print where name=private and comment=hidden",
      "/interface bridge print where !disabled and comment~guest",
      "/interface bridge print where !disabled and name~[find]",
      "/interface bridge print where name=ether1;:put",
      "/file get number=*A number=*B value-name=name",
      "/file get number=*A value-name=name values=config",
      "/file get number=1 value-name=name",
      "/user get admin password",
      "/interface get *A as-string",
      "/file get *A as-string-value",
      "/interface get number=1",
      "/ip address get [find where password=secret]",
      "/interface get number=ether1 number=*1 value-name=name",
      "/ip address get number=lab value-name=address",
      "/user get number=$account value-name=group",
      "/interface/ethernet/find where disabled and !running and dynamic and name=x and mtu=5 and arp=x and type=y and mtu=6 and name=bad",
    ]) {
      const text = await run("find_tools", { query, limit: 1 });
      expect(text).not.toContain('"where":');
      expect(text).not.toContain('"filters":');
      expect(text).not.toContain('"ids_only":true');
      expect(text).not.toContain('"item_name":');
      expect(text).not.toContain('"value_name":');
    }
  });

  test.each([
    [
      "/interface/bridge/print proplist=name,mtu from=*B,*A",
      "read_routeros_table",
      { menu: "/interface/bridge", fields: ["name", "mtu"], from: ["*B", "*A"] },
    ],
    ["/user print from=admin", "read_routeros_table", { menu: "/user", from: ["admin"] }],
    [
      '/interface/bridge/print proplist=name from="Lab and C,*4,LabA" where !disabled',
      "read_routeros_table",
      {
        menu: "/interface/bridge",
        fields: ["name"],
        from: ["Lab and C", "*4", "LabA"],
        filters: [{ field: "disabled", value: false }],
      },
    ],
    ["/file print from=**ABcd", "read_routeros_table", { menu: "/file", from: ["**ABcd"] }],
    [
      "/container print show-ids proplist=name,arch,stopped where .id=*1",
      "read_routeros_table",
      { menu: "/container", fields: ["name", "arch", "stopped"], id: "*1" },
    ],
    [
      "/system device-mode print config",
      "read_routeros_settings",
      { menu: "/system/device-mode", config: true },
    ],
    [
      "/interface ethernet print count-only",
      "read_routeros_table",
      { menu: "/interface/ethernet", count_only: true },
    ],
  ] as const)("keeps public print selectors in examples for %s", async (query, name, args) => {
    const text = await run("find_tools", { query, limit: 1 });
    expect(text).toContain(`invoke_tool ${JSON.stringify({ name, arguments: args })}`);
  });
  test.each([
    [
      "/interface bridge print order-by=mtu,-pvid,name proplist=name",
      { order_by: "mtu,-pvid,name", order_scope: "table", fields: ["name"] },
    ],
    [
      "/interface bridge print order-by=-mtu proplist=name",
      { order_by: "-mtu", order_scope: "table", fields: ["name"] },
    ],
    [
      "/interface bridge print show-ids group-by=disabled",
      { ids_only: true, group_by: "disabled" },
    ],
    ["/interface bridge print group-by=name count-only", { group_by: "name", count_only: true }],
  ] as const)("preserves sorting and grouping in %s", async (query, args) => {
    const text = await run("find_tools", { query, limit: 1 });
    const call = JSON.parse(text.match(/invoke_tool (\{.*\})$/m)![1]!);
    expect(call).toEqual({
      name: "read_routeros_table",
      arguments: { menu: "/interface/bridge", ...args },
    });
  });
  test.each([
    [
      "/interface/ethernet/find where name=ether1 or running and disabled",
      { menu: "/interface/ethernet", ids_only: true, where: "name=ether1 or running and disabled" },
    ],
    [
      "/interface/ethernet/find where name=ether1 or .id=*A",
      { menu: "/interface/ethernet", ids_only: true, where: "name=ether1 or .id=*A" },
    ],
    ['/interface print where !(name="LabA")', { menu: "/interface", where: '!(name="LabA")' }],
    [
      '/interface bridge print count-only where (disabled or mtu>1450) and name!="WAN"',
      {
        menu: "/interface/bridge",
        count_only: true,
        where: '(disabled or mtu>1450) and name!="WAN"',
      },
    ],
    [
      "/interface/ethernet/find where name=ether1 or running",
      {
        menu: "/interface/ethernet",
        ids_only: true,
        filter_logic: "or",
        filters: [
          { field: "name", value: "ether1" },
          { field: "running", value: true },
        ],
      },
    ],
    [
      "/interface bridge print where !disabled and name~guest",
      {
        menu: "/interface/bridge",
        filters: [
          { field: "disabled", value: false },
          { field: "name", operator: "~", value: "guest" },
        ],
      },
    ],
    [
      '/interface bridge print where name="Lab and C" or mtu >= 1500',
      {
        menu: "/interface/bridge",
        filter_logic: "or",
        filters: [
          { field: "name", value: "Lab and C" },
          { field: "mtu", operator: ">=", value: "1500" },
        ],
      },
    ],
    [
      '/interface print where name!="ether1"',
      { menu: "/interface", filters: [{ field: "name", operator: "!=", value: "ether1" }] },
    ],
    [
      "/ip route find where 192.0.2.5 in dst-address",
      {
        menu: "/ip/route",
        ids_only: true,
        filters: [{ field: "dst-address", operator: "contains", value: "192.0.2.5" }],
      },
    ],
    [
      "/ip route print count-only where dst-address in 192.0.2.0/24 and distance<=10",
      {
        menu: "/ip/route",
        count_only: true,
        filters: [
          { field: "dst-address", operator: "in", value: "192.0.2.0/24" },
          { field: "distance", operator: "<=", value: "10" },
        ],
      },
    ],
  ] as const)("preserves complete table conditions in %s", async (query, args) => {
    const text = await run("find_tools", { query, limit: 1 });
    expect(JSON.parse(text.match(/invoke_tool (\{.*\})$/m)![1]!)).toEqual({
      name: "read_routeros_table",
      arguments: args,
    });
  });
  test("retains the native stats view when selecting interface counters", async () => {
    const result = await run("find_tools", {
      query: "/interface print stats proplist=rx-byte,tx-byte",
      limit: 1,
    });
    expect(JSON.parse(result.match(/invoke_tool (\{.*\})$/m)![1]!)).toEqual({
      name: "read_routeros_table",
      arguments: { menu: "/interface", print_mode: "stats", fields: ["rx-byte", "tx-byte"] },
    });
  });

  test("keeps the rule scope and exact chain case in a filtered print", async () => {
    const result = await run("find_tools", {
      query: "/ip firewall filter print static stats chain=Guest_LAN proplist=bytes,packets",
      limit: 1,
    });
    expect(JSON.parse(result.match(/invoke_tool (\{.*\})$/m)![1]!)).toEqual({
      name: "read_routeros_table",
      arguments: {
        menu: "/ip/firewall/filter",
        entry_type: "static",
        chain: "Guest_LAN",
        print_mode: "stats",
        fields: ["bytes", "packets"],
      },
    });
  });

  test("keeps server-required fields and does not infer a read from extra text", async () => {
    const ctx = createContext();
    const find = (query: string) =>
      tool("find_tools").handler(
        { query, limit: 1 },
        {
          ...ctx,
          tools: {
            shape: () => ({}),
            direct: () => true,
            schema: () => ({ required: ["device", "menu"] }),
          } as unknown as NonNullable<typeof ctx.tools>,
        },
      );
    expect(await find("/ip/proxy/cache-contents/print")).toContain(
      '"device":"<device>","menu":"/ip/proxy/cache-contents"',
    );
    expect(await find("/ip/proxy/cache-contents/print where x=y")).not.toContain(
      '"menu":"/ip/proxy/cache-contents"',
    );
  });

  test("words that are also object members do not break the search", async () => {
    for (const query of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"])
      expect(await run("find_tools", { query })).toMatch(/^(Found|No tools matched)/);
  });

  test("a very long request is answered fast", async () => {
    const started = performance.now();
    await run("find_tools", { query: "list ".repeat(3000) + "x".repeat(20000) });
    expect(performance.now() - started).toBeLessThan(1000);
  });

  test("two words that the catalog writes as one still find the tool", async () => {
    const out = await run("find_tools", { query: "shut down the router", limit: 3 });
    expect(out).toMatch(/^1\. shutdown_system /m);
  });

  test("asks for English when the request is in another script", async () => {
    const ask = /Translate it to English and call find_tools again/;
    const none = await run("find_tools", { query: "روتر رو خاموش کن" });
    expect(none).toMatch(ask);
    // A request that was not really searched must not send the model to a raw command.
    expect(none).not.toMatch(/run_routeros_command/);
    expect(await run("find_tools", { query: "قوانین firewall" })).toMatch(ask);
    // Latin letters, digits and signs are not another script.
    expect(await run("find_tools", { query: "ping 8.8.8.8 — café" })).not.toMatch(ask);
  });

  test("surfaces a real tool by intent (and IPv4 outranks its IPv6 twin)", async () => {
    const out = await run("find_tools", { query: "list dhcp servers" });
    expect(out).toMatch(/list_dhcp_servers/);
    const v4 = out.indexOf("list_dhcp_servers");
    const v6 = out.indexOf("list_ipv6_dhcp_servers");
    // Version-neutral query → the IPv4/generic tool must come first.
    if (v6 >= 0) expect(v4).toBeLessThan(v6);
  });

  test("verb synonyms + IPv4 disambiguation put the right firewall tool on top", async () => {
    // 'add' must match the 'create_*' tool, and the IPv6 twin must not shadow it.
    const out = await run("find_tools", { query: "add ipv4 firewall filter rule", limit: 5 });
    const v4 = out.indexOf("create_filter_rule");
    const v6 = out.indexOf("create_ipv6_filter_rule");
    expect(v4).toBeGreaterThanOrEqual(0);
    if (v6 >= 0) expect(v4).toBeLessThan(v6);
  });

  test("web proxy and device-mode queries surface their dedicated tools", async () => {
    expect(await run("find_tools", { query: "web proxy upload counters", limit: 5 })).toMatch(
      /1\. get_web_proxy\s+\[web-proxy\]/,
    );
    expect(await run("find_tools", { query: "read web proxy settings", limit: 5 })).toMatch(
      /1\. get_web_proxy\s+\[web-proxy\]/,
    );
    expect(await run("find_tools", { query: "add web proxy access deny rule", limit: 5 })).toMatch(
      /add_web_proxy_access_rule/,
    );
    expect(
      await run("find_tools", { query: "update device mode proxy hotspot email", limit: 5 }),
    ).toMatch(/update_device_mode_features/);
  });

  test("a hopeless query explains the fallback", async () => {
    const out = await run("find_tools", { query: "zzzqqq nonsense xyzzy" });
    expect(out).toMatch(/No tools matched|run_routeros_command/);
  });

  test.each([
    "begin_transaction",
    "coordinated multi router change",
    "cross device VPN transaction",
    "fleet ACL transaction",
  ])("discovers the transaction entry point: %s", async (query) => {
    const out = await run("find_tools", { query });
    expect(out).toMatch(/\d+\. begin_transaction\s+\[txn\]/);
  });
});

describe("describe_tool", () => {
  test("returns schema + risk for a known tool", async () => {
    const out = await run("describe_tool", { name: "list_ip_addresses" });
    expect(out).toMatch(/list_ip_addresses/);
    expect(out).toMatch(/risk:/);
    expect(out).toMatch(/JSON schema:/);
  });

  test("suggests near matches for an unknown name", async () => {
    const out = await run("describe_tool", { name: "list_ip_adress" });
    expect(out).toMatch(/No tool named/);
  });
});

// invoke_tool needs the tools bound to a server, so it is tested end to end in
// tests/tool-exposure.spec.ts.
describe("invoke_tool", () => {
  test("refuses to run outside a server instead of calling a handler unguarded", async () => {
    const out = await run("invoke_tool", { name: "list_ip_addresses", arguments: {} });
    expect(out).toMatch(/only available on a running MCP server/);
  });
});

test.each([
  "/interface/dot1x/server/active/add",
  "/ip proxy cache-contents add",
  "/interface bridge calea add",
  "/ip/firewall/calea/add",
  "/tool/calea/add",
])("inspections never impersonate a missing executor for %s", async (query) => {
  const result = await run("find_tools", { query: `${query} name=private-input` });
  expect(result).toContain("No dedicated executor");
  expect(result).toContain("Inspection only");
  expect(result).not.toMatch(/Best match|private-input|run_routeros_command/);
});
test.each(["/interface/dot1x/server/active/add", "/ip proxy cache-contents add"])(
  "explains the populated CHR copy result for %s",
  async (query) => {
    const result = await run("find_tools", { query: `${query} copy-from=*123` });
    expect(result).toContain("rejected add copy-from");
    expect(result).toContain("read_routeros_table");
    expect(result).not.toContain("*123");
  },
);
test.each([
  "/routing/isis/interface",
  "/routing/isis/neighbor",
  "/routing/isis/lsp",
  "/routing/ospf/neighbor",
])("dynamic routing changes direct callers to a readable projection of %s", async (menu) => {
  for (const action of ["set", "edit", "reset", menu.includes("ospf") ? "comment" : "unset"]) {
    const query = `${menu.replaceAll("/", " ").trim()} ${action} numbers=*ABC comment=hidden`;
    const reply = await run("find_tools", { query: `/${query}` });
    expect(reply).toContain(`read_routeros_table with menu ${menu} and fields=[`);
    expect(reply).toContain("interface-template");
    expect(reply).not.toMatch(/hidden|ABC|Best match|run_routeros_command/);
  }
  expect(await run("find_tools", { query: `${menu}/print` })).not.toContain("Inspection only");
});
test.each([
  "/user/active/add",
  "/ip/ipsec/active-peers/add",
  "/ip/ipsec/active-peers/comment",
  "/ip/pool/used/set",
  "/ip/proxy/connections/set",
  "/ip/socks/connections/edit",
  "/system/script/job/set",
  "/tool/mac-server/sessions/reset",
  "/ppp/active/reset",
  "/ip/hotspot/host/reset",
  "/tool/netinstall/devices/add",
  "/routing/isis/neighbor/remove",
  "/system/script/job/add",
])("runtime request %s does not suggest an unrelated write", async (path) => {
  const result = await run("find_tools", { query: `${path} numbers=*ABC comment=private-input` });
  expect(result).toContain(
    `read_routeros_table with menu ${path.slice(0, path.lastIndexOf("/"))} and fields=[`,
  );
  expect(result).not.toMatch(/Best match|private-input|ABC|run_routeros_command|stop_script_job/);
});
test("MAC session inspection describes the live write rejection and separate login IDs", async () => {
  const reply = await run("find_tools", { query: "/tool/mac-server/sessions/set" });
  expect(reply).toContain("src-address");
  expect(reply).toContain("Reset timed out");
  expect(reply).toContain("/user/active");
  expect(reply).not.toContain("remains unverified");
});

test("session commands retain their selected method and execution tool", async () => {
  for (const method of ["remove", "request-logout"]) {
    const result = await run("find_tools", {
      query: `/user active ${method} numbers=*B`,
      limit: 1,
    });
    expect(result).toContain("Best match: disconnect_user");
    expect(result).toContain(`"method":"${method}"`);
  }
  for (const [query, name] of [
    ["/system/script/job/remove", "stop_script_job"],
    ["/ip/ipsec/active-peers/remove", "disconnect_ipsec_peer"],
    ["/ppp/active/remove", "disconnect_ppp_active"],
    ["/ip/proxy/connections/remove", "remove_routeros_item"],
  ] as const) {
    expect(await run("find_tools", { query, limit: 1 })).toContain(`Best match: ${name}`);
  }
});
test("inspection hints respect module filters", async () => {
  const context = createContext();
  const result = await tool("find_tools").handler(
    { query: "/ip proxy cache-contents add" },
    {
      ...context,
      tools: { shape: () => undefined } as unknown as NonNullable<typeof context.tools>,
    },
  );
  expect(result).not.toContain("read_routeros_table");
});

test("CLI gateway routes snooper/snoop to its scoped executor", async () => {
  for (const query of ["/interface/wireless/snooper/snoop", "/interface wireless snooper snoop"]) {
    const result = await run("find_tools", { query, limit: 1 });
    expect(result).toContain("1. measure_legacy_channel_load  [");
    expect(result).not.toContain("Inspection only");
  }
});

test("CLI gateway routes sniffer/save to its scoped executor", async () => {
  for (const query of ["/interface/wireless/sniffer/save", "/interface wireless sniffer save"]) {
    const result = await run("find_tools", { query, limit: 1 });
    expect(result).toContain("1. save_lab_radio_headers  [");
    expect(result).not.toContain("Inspection only");
  }
});

test.each([
  "/tool/traffic-generator/packet-template/add",
  "/tool/traffic-generator/raw-packet-template/add",
])("CLI gateway routes local benchmark %s to a scoped executor", async (path) => {
  for (const query of [path, `/${path.slice(1).replaceAll("/", " ")}`]) {
    const result = await run("find_tools", { query, limit: 1 });
    expect(result).toContain("1. copy_lab_traffic_template  [");
    expect(result).not.toContain("Inspection only");
  }
});

test.each(["/tool/traffic-generator/quick"])(
  "CLI gateway routes local benchmark %s to a scoped executor",
  async (path) => {
    for (const query of [path, `/${path.slice(1).replaceAll("/", " ")}`]) {
      const result = await run("find_tools", { query, limit: 1 });
      expect(result).toContain("1. test_local_generator_fixture  [");
      expect(result).not.toContain("Inspection only");
    }
  },
);
