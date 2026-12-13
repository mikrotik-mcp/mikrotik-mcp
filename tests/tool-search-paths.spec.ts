import { expect, test } from "vite-plus/test";
import { moduleCatalog } from "../src/tools";
import { buildToolIndex, cliToolForQuery, searchToolIndex } from "../src/core/tool-search";
import { dedicatedToolHintForCommand } from "../src/tools/raw-command";

const index = buildToolIndex(
  moduleCatalog.flatMap((m) =>
    m.tools.map((t) => ({ ...t, module: m.slug, group: m.group, params: [] })),
  ),
);
test.each([
  ["/interface reset-counters", "reset_interface_counters"],
  ["/interface set", "update_interface"],
  ["/interface ovpn-client set", "update_ovpn_client"],
  ["/file add", "create_router_file"],
  ["/ipv6/firewall/connection/print", "list_ipv6_firewall_connections"],
  ["/ip firewall connection remove", "remove_firewall_connections"],
  ["/console inspect request=child", "inspect_routeros_command"],
  ["/interface wireless wds monitor once", "monitor_routeros_item"],
  ["/system/resource/monitor", "monitor_routeros_item"],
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
test("unsupported, compound and unregistered commands do not introduce a tool", () => {
  expect(cliToolForQuery("/interface wifi monitor; /system reboot")).toBeUndefined();
  expect(cliToolForQuery("/interface wifi reset")).toBeUndefined();
  expect(searchToolIndex(buildToolIndex([]), "/interface print")).toEqual([]);
});
