/// <reference types="node" />
import { liveToolNames, reads, unavailable } from "./chr-cases";

export const version = process.env.CHR_VERSION || "7.17.2";
if (version !== "6.49.18" && version !== "7.17.2") throw new Error("Unsupported CHR_VERSION");
export const isV6 = version === "6.49.18";
export const reportDir = `.cache/chr-test/${version}`;

// These are observed responses of the stock v6 image, including parser
// incompatibilities in our tools. They are never counted as successful reads.
const v6Errors: Record<string, string> = {
  list_pimsm_rps: "is not available on this device",
  list_gmp_interfaces: "is not available on this device",
  list_gmp_group_memberships: "is not available on this device",
  inspect_routeros_command: "Could not inspect this path",
  list_ipv6_nat_rules: "bad command name nat",
  list_back_to_home_users: "bad command name back-to-home-user",
  list_macvlan_interfaces: "bad command name macvlan",
  list_wifi_radios: "Wi-Fi radio listing requires",
  get_media_settings: "bad command name media",
  list_isis_instances: "bad command name isis",
  get_routing_stats: "bad command name stats",
  list_routing_ids: "not available",
  get_routing_settings: "not available",
  list_routing_tables: "not available",
  list_routing_filter_select_rules: "not available",
  list_routing_filter_num_lists: "not available",
  list_bgp_templates: "not available",
  list_rpki_sessions: "not available",
  list_wireguard_interfaces: "bad command name wireguard",
  get_wireguard_status: "bad command name wireguard",
  list_wireguard_peers: "bad command name wireguard",
  list_vxlan_tunnels: "bad command name vxlan",
  list_veth_interfaces: "Container command unavailable",
};
export const limitations: Record<string, string> = { ...unavailable };
const readCases = [...reads];
if (isV6) {
  Object.assign(limitations, v6Errors);
  for (const name of [
    "list_bgp_instances",
    "get_routerboard",
    "get_ip_cloud",
    "get_dude_status",
    "list_sigwatch",
  ]) {
    delete limitations[name];
    readCases.push(name);
  }
}
export const supportedReads = readCases.filter((name) => !Object.hasOwn(limitations, name));
// Menus absent on the stock v6 disk or using a different write schema.
const v7OnlyKinds = new Set(
  `macvlan_interface routing_id routing_table bgp_template rip_instance pimsm_instance wireguard_interface vxlan_tunnel routing_filter_num_list rpki_session ipv6_nat_rule`.split(
    " ",
  ),
);
export function requiresV7(kind: string) {
  return isV6 && v7OnlyKinds.has(kind);
}

// Apply the same coverage gate to both images. Only remove calls that belong
// to v7-only scenarios, including operations invoked outside lifecycle tests.
export function requiredCalls(catalog: ReadonlySet<string>) {
  const names = liveToolNames(catalog, isV6 ? v7OnlyKinds : undefined);
  for (const name of `audit_vlan_path audit_vrrp_pair compare_home_paths design_network_segment
    diagnose_client_access diagnose_dual_stack diagnose_link_degradation diagnose_ospf_adjacency
    diagnose_vpn_peer explain_bgp_prefix explain_route_selection forecast_dhcp_exhaustion
    inspect_snmp_configuration map_l2_fabric measure_path_mtu run_failover_drill simulate_packet`.split(
    /\s+/,
  ))
    names.add(name);
  if (process.env.CHR_EXTENDED === "1") {
    for (const name of `abort_rollout discover_unmanaged_devices enrol_device
      harden_connection_tracking_helpers disconnect_ppp_active manage_ipsec_key_material
      disconnect_all_ipsec_peers disconnect_ovpn_session test_ssh_from_device
      setup_capsman_ha apply_capsman_fixes bandwidth_test speed_test redeem_hotspot_voucher
      run_lab_regression stop_lab_regression get_lab_regression`.split(/\s+/))
      names.add(name);
    if (isV6) names.add("ping_speed");
    else
      for (const name of `preview_router_migration apply_router_migration undo_router_migration
      preview_home_policy apply_home_policy undo_home_policy manage_bgp_session
      build_wireguard_mesh enable_capsman_ft disconnect_user disconnect_ipsec_peer`.split(/\s+/))
        names.add(name);
  }
  if (!isV6) {
    names.add("backup_certificate");
    names.add("audit_routeros_coverage");
    names.add("audit_evpn_vxlan");
    return names;
  }
  for (const name of Object.keys(limitations)) names.delete(name);
  for (const name of `
    add_isis_interface_template create_isis_instance remove_isis_instance update_isis_instance
    add_ospf_interface_template remove_ospf_interface_template create_mpls_ldp_instance
    add_ovpn_server disable_ovpn_server enable_ovpn_server remove_ovpn_server update_ovpn_server
    add_wireguard_peer disable_wireguard_peer enable_wireguard_peer get_wireguard_peer
    remove_wireguard_peer update_wireguard_peer get_routing_table_def
  `
    .trim()
    .split(/\s+/))
    names.delete(name);
  for (const name of supportedReads) names.add(name);
  names.add("set_ovpn_server");
  return names;
}
