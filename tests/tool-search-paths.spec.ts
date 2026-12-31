import { expect, test } from "vite-plus/test";
import { moduleCatalog } from "../src/tools";
import { filterById, tableQueryFields, settingsQueryFields } from "../src/core/routeros-menus";
import {
  buildToolIndex,
  cliToolForQuery,
  searchToolIndex,
  printSelection,
  lookupSelection,
} from "../src/core/tool-search";
import { dedicatedToolHintForCommand } from "../src/tools/raw-command";

const index = buildToolIndex(
  moduleCatalog.flatMap((m) =>
    m.tools.map((t) => ({ ...t, module: m.slug, group: m.group, params: [] })),
  ),
);
test.each([
  ["/tool romon ssh address=02:00:00:00:00:01 user=operator", "test_ssh_from_device"],
  ["/system ssh address=192.0.2.2 user=operator", "test_ssh_from_device"],
  ["/system ssh-exec address=192.0.2.2 user=operator", "test_ssh_from_device"],
  ["/ip cloud set back-to-home-vpn=enabled", "set_back_to_home_vpn"],
  ["/user/active/remove numbers=*A", "disconnect_user"],
  ["/export file=site", "create_export"],
  ["/ip/firewall/address-list/export where list=guest", "export_section"],
  ["/interface wifi remove numbers=*1", "remove_wireless_interface"],
  ["/interface wifi reset", "reset_routeros_properties"],
  ["/caps-man/configuration/reset", "reset_routeros_properties"],
  ["/caps-man/interface/reset", "reset_routeros_properties"],
  ["/caps-man/security/reset", "reset_routeros_properties"],
  ["/caps-man/actual-interface-configuration/reset", "reset_routeros_properties"],
  ["/interface/wireless/remove", "remove_wireless_interface"],
  ["/zerotier/controller/member/add", "manage_zerotier_membership"],
  ["/zerotier/controller/member/remove", "manage_zerotier_membership"],
  ["/container print where name=web", "list_containers"],
  ["/container/print count-only where file=usb1/app.tar", "count_container_file_references"],
  ["/container/get", "get_container"],
  ["/container get *1 running", "read_routeros_table"],
  ["/container stop *A", "stop_container"],
  ["/file print terse", "list_files"],
  ["/system/script/get [find name=app] source", "get_script"],
  ["/system script set *1", "update_script"],
  ["/system scheduler print count-only where on-event~app", "count_script_references"],
  ["/system scheduler add", "create_scheduler"],
  ["/system clock get", "get_system_clock"],
  ["/system clock get time", "read_routeros_settings"],
  ["/user-manager/session/find", "read_routeros_table"],
  ["/user-manager/session/get *1 active", "read_routeros_table"],
  ["/user-manager/session/add copy-from=*1", "copy_user_manager_session"],
  ["/ip firewall address-list print", "list_address_lists"],
  ["/interface reset-counters", "reset_interface_counters"],
  ["/interface set", "update_interface"],
  ["/interface ovpn-client set", "update_ovpn_client"],
  ["/file add", "create_router_file"],
  ["/ipv6/firewall/connection/print", "list_ipv6_firewall_connections"],
  ["/ip firewall connection remove", "remove_firewall_connections"],
  ["/console inspect request=child", "inspect_routeros_command"],
  ["/interface wireless wds monitor once", "monitor_routeros_item"],
  ["/system/resource/monitor", "monitor_routeros_item"],
  ["/system/resource/monitor once file=cpu.txt", "save_routeros_diagnostic"],
  ["/interface monitor-traffic ether1 once file=ports.txt append", "save_routeros_diagnostic"],
  ["/system package update check-for-updates once file=progress.txt", "save_routeros_diagnostic"],
  ["/system dashboard show once file=system.txt", "save_routeros_diagnostic"],
  [
    "/interface wifi dashboard show interface=wifi1 once file=wifi.txt append",
    "save_routeros_diagnostic",
  ],
  ["/ip route check dst-ip=192.0.2.1 file=route.txt", "save_routeros_diagnostic"],
  ["/interface ppp-client info number=*3 once file=modem.txt append", "save_routeros_diagnostic"],
  ["/interface ppp-client info number=*3 once", "diagnose_routeros_item"],
  ["/ip/dns/adlist/disable", "set_routeros_item_enabled"],
  ["/routing rule move", "move_routeros_item"],
  ["/container/layers/print", "read_routeros_table"],
  ["/interface print stats-detail where name=wan", "get_interface_stats"],
  ["/interface/print where name=stats", "list_interfaces"],
  ["/interface wifi monitor wifi1 once", "get_wireless_interface_status"],
  ["/interface/wifiwave2/access-list/print", "list_wireless_access_list"],
  ["/interface wireless security-profiles print", "list_wireless_security_profiles"],
  ["/system/script/job/remove *A", "stop_script_job"],
  ["/ip firewall filter print detail", "list_filter_rules"],
  ["/ip/firewall/mangle/print stats where chain=output", "get_firewall_rule_counters"],
  ["/ipv6/firewall/filter/reset-counters-all", "reset_firewall_rule_counters"],
  ["/ip firewall connection print", "list_firewall_connections"],
  ["/tool fetch", "fetch_from_router"],
  ["/tool netwatch set", "update_netwatch"],
  ["/ip dhcp-server network print", "list_dhcp_networks"],
])("ranks %s ahead of unrelated guides and views", (query, name) => {
  expect(searchToolIndex(index, query, 1)[0]?.name).toBe(name);
  expect(dedicatedToolHintForCommand(query)).toContain(name);
});
test("positional and named get selectors preserve every public property and row ID", () => {
  for (const [menus, tool] of [
    [tableQueryFields, "read_routeros_table"],
    [settingsQueryFields, "read_routeros_settings"],
  ] as const) {
    for (const [menu, columns] of Object.entries(menus)) {
      const id = menus === tableQueryFields ? (menu === "/file" ? "**AbCD" : "*A") : "";
      for (const field of columns.split(",")) {
        const value = field.includes(" ") ? JSON.stringify(field) : field;
        const positional = `${menu}/get${id ? ` ${id}` : ""} ${value}`;
        const named = `${menu}/get${id ? ` number=${id}` : ""} value-name=${value}`;
        for (const query of [positional, named]) {
          const hit = lookupSelection(query);
          if (
            cliToolForQuery(query) !== tool ||
            hit?.tool !== tool ||
            hit.args.menu !== menu ||
            hit.args.id !== (id || undefined) ||
            hit.args.value_name !== field
          )
            throw new Error(`Inexact property lookup for ${query}`);
        }
      }
    }
  }
});

test("DHCP layout suggestions reject unsupported predicates without dropping them", () => {
  for (const query of [
    "/ip dhcp-client print brief where status=idle",
    "/ipv6 dhcp-client print detail where status=bogus",
    "/ip dhcp-client print detail where interface~wan",
    "/ip dhcp-relay print terse where dynamic",
    "/ipv6 dhcp-server print terse where invalid=no and invalid",
    "/ipv6 dhcp-client print value-list show-ids",
    "/ip dhcp-server lease print brief where status=busy",
    "/ip dhcp-server lease print active where status=busy",
    "/ipv6 dhcp-server binding print terse where status=testing",
    "/ipv6 dhcp-server binding print brief where duid=00",
    "/ipv6 dhcp-server binding print detail where iaid=4294967296",
    "/ip dhcp-server network print detail where disabled",
    "/ip dhcp-server network print value-list show-ids",
    "/ip dhcp-server lease print terse where dynamic and !dynamic",
  ])
    expect(printSelection(query)).toBeUndefined();
});

test("bridge selection rejects partial, conflicting or invalid conditions", () => {
  for (const query of [
    "/interface bridge print detail where vlan-filtering=no and vlan-filtering=yes",
    "/interface bridge host print brief where mac-address=bad",
    "/interface bridge port print debug where pvid=4095",
    "/interface bridge vlan print terse where vlan-ids=30-20",
    "/interface bridge vlan print terse where 41 in vlan-ids",
    "/interface bridge mdb print value-list show-ids",
    "/interface vlan print detail where vlan-id=0",
  ])
    expect(printSelection(query)).toBeUndefined();
});

test("address and route layouts never drop unsupported conditions or projections", () => {
  for (const query of [
    "/ip route print detail where distance=0 and distance=17",
    "/ipv6 route print terse where distance=256",
    "/ip route print detail where dst-address~192",
    "/ipv6 address print brief where network=example",
    "/ip address print detail where dynamic=unknown",
    "/ipv6 nd print brief",
    "/ipv6 nd prefix print brief",
    "/ipv6 nd print detail where advertise-dns=bad",
    "/ipv6 nd print detail where ra-preference=other",
    "/ipv6 nd prefix print detail where prefix=bad",
    "/ipv6 neighbor print terse where address=192.0.2.1",
    "/ip pool print detail where used=-1",
    "/ip pool print detail where disabled",
    "/ip pool used print terse show-ids",
    "/ip pool used print brief where address=192.0.2.1/32",
    "/ipv6 pool used print detail show-ids",
    "/ipv6 pool print detail where prefix-length=129",
    "/ipv6 pool print detail where inactive=maybe",
    "/ipv6 pool print brief where actual-prefix=192.0.2.0/24",
    "/ip address print value-list show-ids",
    "/ipv6 route print value-list show-ids",
  ])
    expect(printSelection(query)).toBeUndefined();
  expect(printSelection("/ip route print stats proplist=distance")).toEqual({
    tool: "read_routeros_table",
    args: { menu: "/ip/route", print_mode: "stats", fields: ["distance"] },
  });
});

test("interface layout selection keeps exact filters or declines the whole example", () => {
  expect(printSelection('/interface print terse where name="WAN A" and running')).toEqual({
    tool: "list_interfaces",
    args: { print_mode: "terse", exact_name: "WAN A", running_only: true },
  });
  for (const suffix of [
    "detail terse",
    "value-list show-ids",
    "brief where type=ether and type=bond",
    "terse where running=no",
    "detail where name=test and !disabled",
    "brief where .id=*A",
  ])
    expect(printSelection(`/interface print ${suffix}`)).toBeUndefined();
});

test("comparisons never become exact dedicated inputs and hidden fields are rejected", () => {
  for (const query of [
    "/interface print brief where name!=WAN",
    "/interface print terse where type~vlan",
    "/ip route print detail where distance>1",
    "/ip route print where dst-address in gateway",
    "/interface bridge print where .id!=*1",
    "/interface bridge print where name=red or name=blue and hidden",
    "/interface bridge print detail where !(name=red or name=blue)",
    "/interface bridge print where !(name=red) or ()",
    "/ip ipsec installed-sa print where !(ESP)",
    "/interface bridge print where mtu>=1000 and name~[find]",
    "/system script print where source~abc",
    "/interface print where mtu>3 &&",
    "/container print count-only where file~[find]",
    "/ip ipsec installed-sa print where ESP or AH",
  ])
    expect(printSelection(query)).toBeUndefined();
  expect(printSelection('/container print count-only where file~"App"')?.tool).toBe(
    "read_routeros_table",
  );
  expect(printSelection("/ip firewall filter print stats where chain!=input")?.tool).toBe(
    "read_routeros_table",
  );
  expect(
    lookupSelection(':put [/interface bridge find where name="A || B" && mtu>1200]')?.args.filters,
  ).toEqual([
    { field: "name", value: "A || B" },
    { field: "mtu", operator: ">", value: "1200" },
  ]);
});
test("find and print keep alternatives for every table with a public name column", () => {
  for (const [menu, columns] of Object.entries(tableQueryFields)) {
    if (!columns.split(",").includes("name")) continue;
    const where = '!(name="Lab and C" or (name~"^Lab[AB]")=false)';
    expect(lookupSelection(`${menu}/find where ${where}`)?.args).toEqual({
      menu,
      ids_only: true,
      where,
    });
    expect(printSelection(`${menu}/print where ${where}`)?.args).toEqual({ menu, where });
    const clause = 'where name!="Lab and C" or name~"^Lab[AB]"';
    const expected = {
      menu,
      filter_logic: "or",
      filters: [
        { field: "name", operator: "!=", value: "Lab and C" },
        { field: "name", operator: "~", value: "^Lab[AB]" },
      ],
    };
    expect(lookupSelection(`${menu}/find ${clause}`)).toEqual({
      tool: "read_routeros_table",
      args: { ...expected, ids_only: true },
    });
    expect(printSelection(`${menu}/print proplist=name ${clause}`)).toEqual({
      tool: "read_routeros_table",
      args: { ...expected, fields: ["name"] },
    });
  }
});
test("quoted operators, bracket patterns and group comparisons stay inside public table selections", () => {
  const menu = "/interface/bridge";
  for (const where of [
    '(name~"^Lab[AB]")=false',
    '!(name="A where B")',
    '(name="(Lab) and C" or mtu>900) && running',
    "name=red or name=blue and running",
    "(.id=*A or .id=*B) and !disabled",
  ]) {
    expect(lookupSelection(`:put [${menu}/find where ${where}]`)?.args).toEqual({
      menu,
      ids_only: true,
      where,
    });
    expect(printSelection(`${menu}/print where ${where}`)?.args).toEqual({ menu, where });
  }
});
test("get accepts one local find with public conditions and no other row selector", () => {
  for (const [menu, fields] of Object.entries(tableQueryFields)) {
    const field = fields.split(",")[0]!;
    expect(
      lookupSelection(`:put [${menu}/get [find where .id=*A] value-name="${field}"]`)?.args,
      menu,
    ).toEqual({ menu, where: ".id=*A", value_name: field });
  }
  expect(
    lookupSelection('/interface bridge get [find name="Lab where B" disabled=no] mtu')?.args.where,
  ).toBe('name="Lab where B" and disabled=no');
  expect(lookupSelection('/interface bridge find name~"^Lab[AB]"')?.args.filters).toEqual([
    { field: "name", operator: "~", value: "^Lab[AB]" },
  ]);
  for (const query of [
    "/ip address get [find] address",
    "/ip address get [find where] address",
    "/ip address get [find interface=ether1] address where disabled",
    "/ip address get [find interface=ether1] [find disabled] address",
    "/ip address get [find disabled]address",
    "/ip address [find disabled] get address",
    "/ip address get [/interface find name=ether1] address",
    "/ip address get [find where address=$var] address",
    "/ip address get [find where disabled] address; :put 2",
    "/ip address get [find where disabled] address]",
    "/system resource get [find uptime] version",
    "/system script find name=x source=hidden",
    "/certificate get [find private-key] name",
    "/user get [find name=admin] password",
    '/interface bridge find name="Lab disabled=no',
  ])
    expect(lookupSelection(query), query).toBeUndefined();
});
test("named reads require a public name column, literal selectors and unambiguous arguments", () => {
  for (const [menu, fields] of Object.entries(tableQueryFields)) {
    if (!fields.split(",").includes("name")) continue;
    expect(lookupSelection(`${menu}/get number=LabA value-name=name`)?.args).toEqual(
      menu === "/port"
        ? { name: "LabA", value_name: "name" }
        : {
            menu,
            item_name: "LabA",
            value_name: "name",
          },
    );
    if (!filterById.has(menu))
      expect(printSelection(`${menu}/print from=LabB,LabA`)?.args).toEqual({
        menu,
        from: ["LabB", "LabA"],
      });
  }
  for (const q of [
    "/ip route print from=Lab",
    "/interface print from=0",
    "/interface print from=0-2",
    "/interface print from=LabA,LabA",
    "/interface print from=LabA,*A,*a",
    "/interface print from=[find]",
    "/interface print from=$name",
    "/interface print from=LabA where .id=*A",
    '/interface print from="Lab A",LabB',
  ])
    expect(printSelection(q)).toBeUndefined();
  expect(printSelection("/system scheduler print from=Case,case")?.args.from).toEqual([
    "Case",
    "case",
  ]);
  expect(
    lookupSelection("/system scheduler get number=name value-name=disabled")?.args.item_name,
  ).toBe("name");
});
test("show-ids keeps public columns with their rows on every inventory table", () => {
  for (const [menu, fields] of Object.entries(tableQueryFields)) {
    const field = fields.split(",")[0]!;
    const query = `${menu}/print proplist=${field} show-ids`;
    expect(printSelection(query)).toEqual({
      tool: "read_routeros_table",
      args: { menu, fields: [field] },
    });
  }
  expect(printSelection("/system script print show-ids where .id=*A")?.args).toMatchObject({
    id: "*A",
    fields: expect.arrayContaining(["name", "run-count"]),
  });
  expect(printSelection("/interface print show-ids count-only")).toBeUndefined();
});

test("unsupported, compound and unregistered commands do not introduce a tool", () => {
  expect(cliToolForQuery("/interface wifi monitor; /system reboot")).toBeUndefined();
  expect(cliToolForQuery("/interface wifi unknown-menu reset")).toBeUndefined();
  expect(searchToolIndex(buildToolIndex([]), "/interface print")).toEqual([]);
});
