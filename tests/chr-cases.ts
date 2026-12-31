// Fixed fixtures only. No user or production configuration is used in RouterOS paths.
const remote = "192.0.2.9";
const login = { connect_to: remote, user: "fixture", password: "chr-Test-87219", disabled: true };
export const named: Record<string, [string, Record<string, unknown>]> = {
  vlan_interface: ["/interface vlan", { vlan_id: 302, interface: "ether1" }],
  vrrp_interface: ["/interface vrrp", { interface: "ether1", disabled: true }],
  macvlan_interface: ["/interface macvlan", { interface: "ether1", disabled: true }],
  pppoe_client: [
    "/interface pppoe-client",
    { interface: "ether1", user: "fixture", disabled: true },
  ],
  ip_pool: ["/ip pool", { ranges: "192.0.2.20-192.0.2.30" }],
  ip_dhcp_relay: ["/ip dhcp-relay", { interface: "ether1", dhcp_server: remote, disabled: true }],
  dhcp_server: ["/ip dhcp-server", { interface: "ether1", disabled: true }],
  ipv6_pool: ["/ipv6 pool", { prefix: "2001:db8:1::/48", prefix_length: 64 }],
  ipv6_dhcp_option: [
    "/ipv6 dhcp-server option",
    { code: 23, value: "0x20010db8000000000000000000000001" },
  ],
  ipv6_dhcp_relay: [
    "/ipv6 dhcp-relay",
    { interface: "ether1", dhcp_server: "2001:db8::1", disabled: true },
  ],
  routing_id: ["/routing id", { id: remote }],
  routing_table: ["/routing table", { fib: true }],
  bgp_template: ["/routing bgp template", { as: 64512 }],
  bgp_connection: [
    "/routing bgp connection",
    { remote_address: remote, remote_as: 64513, as: 64512, local_role: "ebgp", disabled: true },
  ],
  ospf_instance: ["/routing ospf instance", { version: 2 }],
  rip_instance: ["/routing rip instance", {}],
  pimsm_instance: ["/routing pimsm instance", {}],
  certificate: ["/certificate", { common_name: "chr.test" }],
  wireguard_interface: ["/interface wireguard", {}],
  ipsec_profile: ["/ip ipsec profile", {}],
  ipsec_peer: ["/ip ipsec peer", { address: remote, disabled: true }],
  ipsec_proposal: ["/ip ipsec proposal", {}],
  ppp_profile: ["/ppp profile", {}],
  ppp_secret: ["/ppp secret", { password: "fixture-password" }],
  l2tp_client: ["/interface l2tp-client", login],
  pptp_client: ["/interface pptp-client", login],
  sstp_client: ["/interface sstp-client", login],
  ovpn_client: ["/interface ovpn-client", login],
  gre_tunnel: ["/interface gre", { remote_address: remote }],
  ipip_tunnel: ["/interface ipip", { remote_address: remote }],
  eoip_tunnel: ["/interface eoip", { remote_address: remote, tunnel_id: 21 }],
  vxlan_tunnel: ["/interface vxlan", { vni: 534 }],
  queue_type: ["/queue type", { kind: "pcq", pcq_classifier: "src-address" }],
  queue_tree: ["/queue tree", { parent: "global", packet_mark: "no-mark" }],
  simple_queue: ["/queue simple", { target: "192.0.2.0/24" }],
  scheduler: ["/system scheduler", { on_event: ":put 1", interval: "1d", disabled: true }],
  script: ["/system script", { source: ":put 1" }],
  user: ["/user", { password: "Tmp-CHR-9!49321", group: "read", address: "192.0.2.1/32" }],
  user_group: ["/user group", { policy: ["read", "ssh"] }],
  logging_action: ["/system logging action", { target: "memory" }],
  traffic_monitor: [
    "/tool traffic-monitor",
    { interface: "ether1", traffic: "received", trigger: "above", threshold: 1000000 },
  ],
};

export const indexed: Record<string, [string, string, Record<string, unknown>]> = {
  ipv6_dhcp_client: [
    "/ipv6 dhcp-client",
    "client_id",
    { interface: "ether1", request: "address", disabled: true },
  ],
  dot1x_client: [
    "/interface dot1x client",
    "client_id",
    {
      interface: "ether1",
      eap_methods: "eap-peap",
      identity: "fixture",
      password: "temporary",
      disabled: true,
    },
  ],
  romon_port: [
    "/tool romon port",
    "port_id",
    { interface: "ether1", forbid: true, disabled: true },
  ],
  tftp_rule: [
    "/ip tftp",
    "rule_id",
    { req_filename: "test", real_filename: "test", disabled: true },
  ],
  ipv6_nd: ["/ipv6 nd", "nd_id", { interface: "ether1", disabled: true }],
  ipv6_nd_prefix: [
    "/ipv6 nd prefix",
    "prefix_id",
    { interface: "ether1", prefix: "2001:db8:3::/64", disabled: true },
  ],
  routing_filter_num_list: [
    "/routing filter num-list",
    "entry_id",
    { list: "labnums", range: "10-20" },
  ],
  bfd_configuration: [
    "/routing bfd configuration",
    "config_id",
    { interfaces: "ether1", disabled: true },
  ],
  rpki_session: ["/routing rpki", "session_id", { group: "lab", address: remote, disabled: true }],
  dot1x_server: ["/interface dot1x server", "server_id", { interface: "ether1", disabled: true }],
  web_proxy_access_rule: [
    "/ip proxy access",
    "rule_id",
    { action: "deny", src_address: "192.0.2.2" },
  ],
  address_list_entry: ["/ip firewall address-list", "entry_id", { list: "chr", address: remote }],
  ipv6_address_list_entry: [
    "/ipv6 firewall address-list",
    "entry_id",
    { list: "chr", address: "2001:db8::1" },
  ],
  dns_static: ["/ip dns static", "entry_id", { name: "fixture.test", address: remote }],
  ip_address: ["/ip address", "address_id", { address: "192.0.2.34/32", interface: "ether1" }],
  ipv6_address: [
    "/ipv6 address",
    "address_id",
    { address: "2001:db8::2/64", interface: "ether1", advertise: false },
  ],
  route: ["/ip route", "route_id", { dst_address: "203.0.113.0/24", gateway: "10.0.2.2" }],
  ipv6_route: ["/ipv6 route", "route_id", { dst_address: "2001:db8:2::/64", gateway: "ether1" }],
  routing_rule: [
    "/routing rule",
    "rule_id",
    { dst_address: "192.0.2.0/24", table: "main", action: "lookup" },
  ],
  routing_filter_rule: ["/routing filter rule", "rule_id", { chain: "test", rule: "accept;" }],
  radius_server: [
    "/radius",
    "radius_id",
    { address: remote, secret: "fixture-secret", service: "ppp" },
  ],
  bridge_filter_rule: [
    "/interface bridge filter",
    "rule_id",
    { chain: "forward", action: "accept" },
  ],
  bridge_nat_rule: ["/interface bridge nat", "rule_id", { chain: "srcnat", action: "accept" }],
};
for (const family of ["ip", "ipv6"]) {
  for (const [table, chain] of Object.entries({
    filter: "forward",
    nat: "srcnat",
    mangle: "prerouting",
    raw: "prerouting",
  })) {
    indexed[`${(family === "ip" ? "" : "ipv6_") + table}_rule`] = [
      `/${family} firewall ${table}`,
      "rule_id",
      { chain, action: "accept" },
    ];
  }
}

export const reads = [
  "list_interfaces",
  "get_interface_stats",
  "get_ethernet_stats",
  "list_interface_lists",
  "list_interface_list_members",
  "list_vlan_interfaces",
  "list_bonding_interfaces",
  "list_vrrp_interfaces",
  "list_macvlan_interfaces",
  "get_detect_internet",
  "list_lte_interfaces",
  "list_lte_apn_profiles",
  "list_ipv6_tunnels",
  "list_bridges",
  "list_bridge_ports",
  "list_bridge_hosts",
  "list_bridge_vlans",
  "list_bridge_filter_rules",
  "list_bridge_nat_rules",
  "list_bridge_mdb",
  "list_wireless_interfaces",
  "get_wireless_registration_table",
  "list_wifi_radios",
  "list_wireless_security_profiles",
  "list_wifi_countries",
  "list_pppoe_clients",
  "list_pppoe_servers",
  "list_ip_addresses",
  "list_ip_pools",
  "list_ip_pool_used",
  "get_ip_settings",
  "get_connection_tracking_settings",
  "list_firewall_connections",
  "list_ipv6_firewall_connections",
  "list_ip_vrfs",
  "list_ip_dhcp_relays",
  "get_smb_settings",
  "list_tftp_rules",
  "get_media_settings",
  "list_mpls_interfaces",
  "list_mpls_ldp",
  "get_mpls_forwarding_table",
  "list_mpls_traffic_eng",
  "list_isis_instances",
  "get_routing_stats",
  "list_routes",
  "get_routing_table",
  "get_route_cache",
  "get_route_statistics",
  "list_dhcp_servers",
  "list_dhcp_networks",
  "list_dhcp_clients",
  "get_dns_settings",
  "list_dns_static",
  "get_dns_cache",
  "get_dns_cache_statistics",
  "list_ipv6_addresses",
  "list_ipv6_dhcp_clients",
  "list_ipv6_dhcp_relays",
  "list_ipv6_dhcp_servers",
  "list_ipv6_dhcp_bindings",
  "list_ipv6_dhcp_options",
  "list_ipv6_filter_rules",
  "list_ipv6_nat_rules",
  "list_ipv6_mangle_rules",
  "list_ipv6_raw_rules",
  "list_ipv6_address_lists",
  "list_ipv6_nd",
  "list_ipv6_nd_prefixes",
  "list_ipv6_neighbors",
  "list_ipv6_pools",
  "list_ipv6_pool_used",
  "list_ipv6_routes",
  "get_ipv6_settings",
  "list_routing_ids",
  "get_routing_settings",
  "list_routing_tables",
  "list_routing_rules",
  "list_routing_nexthops",
  "get_routing_nexthop_stats",
  "list_routing_filter_rules",
  "list_routing_filter_select_rules",
  "list_routing_filter_num_lists",
  "list_bfd_configurations",
  "list_bfd_sessions",
  "list_bgp_connections",
  "list_bgp_templates",
  "list_bgp_sessions",
  "list_bgp_advertisements",
  "list_ospf_instances",
  "list_ospf_areas",
  "list_ospf_area_ranges",
  "list_ospf_interface_templates",
  "list_ospf_neighbors",
  "list_ospf_lsa",
  "list_rip_instances",
  "list_rip_interface_templates",
  "list_rip_static_neighbors",
  "list_rip_neighbors",
  "list_pimsm_instances",
  "list_gmp_group_memberships",
  "list_gmp_interfaces",
  "list_pimsm_rps",
  "list_pimsm_interface_templates",
  "list_pimsm_neighbors",
  "get_igmp_proxy_settings",
  "list_igmp_proxy_interfaces",
  "list_igmp_proxy_mfc",
  "list_rpki_sessions",
  "list_filter_rules",
  "list_raw_rules",
  "get_socks_settings",
  "get_web_proxy",
  "list_web_proxy_access_rules",
  "list_nat_rules",
  "list_mangle_rules",
  "list_address_lists",
  "list_certificates",
  "list_ip_services",
  "get_ssh_settings",
  "list_dot1x_servers",
  "list_dot1x_clients",
  "list_wireguard_interfaces",
  "get_wireguard_status",
  "list_wireguard_peers",
  "list_ipsec_profiles",
  "list_ipsec_peers",
  "list_ipsec_identities",
  "list_ipsec_proposals",
  "list_ipsec_policies",
  "get_ipsec_active_peers",
  "get_ipsec_installed_sa",
  "get_ipsec_statistics",
  "list_ppp_profiles",
  "list_ppp_secrets",
  "get_ppp_active",
  "get_ppp_aaa",
  "get_l2tp_server",
  "list_l2tp_clients",
  "get_pptp_server",
  "list_pptp_clients",
  "get_sstp_server",
  "list_sstp_clients",
  "list_ovpn_bindings",
  "get_ovpn_server",
  "list_ovpn_servers",
  "list_ovpn_clients",
  "list_gre_tunnels",
  "list_ipip_tunnels",
  "list_eoip_tunnels",
  "list_vxlan_tunnels",
  "list_radius_servers",
  "get_radius_incoming",
  "get_aaa_settings",
  "list_queue_types",
  "list_queue_trees",
  "list_simple_queues",
  "list_queue_interfaces",
  "get_system_identity",
  "get_system_resources",
  "get_system_cpu",
  "get_system_health",
  "get_system_clock",
  "get_ntp_client",
  "get_installed_packages",
  "get_system_history",
  "get_device_mode",
  "list_system_console",
  "list_leds",
  "get_leds_settings",
  "get_license",
  "get_note",
  "get_ntp_server",
  "list_ports",
  "get_regulatory",
  "get_watchdog",
  "get_system_hardware_resources",
  "list_system_ups",
  "list_mesh_interfaces",
  "list_serial_ppp",
  "list_special_login",
  "list_special_logins",
  "list_ip_packing",
  "list_netwatch",
  "list_neighbors",
  "get_neighbor_discovery_settings",
  "get_bandwidth_server",
  "list_bandwidth_server_sessions",
  "get_email_settings",
  "get_mac_server",
  "get_mac_winbox",
  "get_mac_ping",
  "list_mac_server_sessions",
  "get_sniffer_settings",
  "list_sniffer_packets",
  "list_sniffer_hosts",
  "list_sniffer_protocols",
  "list_sniffer_connections",
  "get_romon",
  "list_romon_ports",
  "get_sms_settings",
  "list_sms_inbox",
  "list_traffic_generator_ports",
  "list_traffic_generator_streams",
  "list_traffic_monitors",
  "get_traffic_flow_settings",
  "list_traffic_flow_targets",
  "list_schedulers",
  "list_scripts",
  "list_script_environment",
  "list_script_jobs",
  "list_users",
  "list_user_groups",
  "get_active_users",
  "get_user_aaa",
  "get_logs",
  "get_system_events",
  "get_security_logs",
  "get_log_statistics",
  "list_logging_rules",
  "list_logging_actions",
  "list_files",
  "list_backups",
  "list_disks",
  "list_veth_interfaces",
];
export const unavailable = {
  clear_logs: "No logs were cleared. Current entries:",
  flush_route_cache: "No route cache to flush",
  list_poe: "PoE menu is not available",
  list_back_to_home_users: "Cloud services not supported on CHR",
  list_zerotier: "bad command name zerotier",
  list_zerotier_controller: "bad command name zerotier",
  list_switches: "bad command name switch",
  list_switch_ports: "bad command name switch",
  list_switch_port_isolation: "bad command name switch",
  list_switch_rules: "bad command name switch",
  list_bgp_instances: "is not available on this device",
  get_ip_cloud: "Cloud services not supported on CHR",
  get_user_manager_settings: "User Manager is not available",
  list_user_manager_user_groups: "User Manager is not available",
  list_user_manager_users: "User Manager is not available",
  list_user_manager_profiles: "User Manager is not available",
  list_user_manager_user_profiles: "User Manager is not available",
  list_user_manager_routers: "User Manager is not available",
  list_user_manager_limitations: "User Manager is not available",
  list_user_manager_sessions: "User Manager is not available",
  list_user_manager_profile_limitations: "User Manager is not available",
  get_routerboard: "bad command name routerboard",
  list_partitions: "bad command name partitions",
  list_iot_mqtt_brokers: "bad command name iot",
  get_iot_status: "bad command name iot",
  list_lora: "bad command name lora",
  get_system_gps: "bad command name gps",
  get_dude_status: "bad command name dude",
  get_tr069_client: "bad command name tr069-client",
  list_w60g_interfaces: "bad command name w60g",
  get_system_lcd: "bad command name lcd",
  list_sigwatch: "bad command name sigwatch",
  list_containers: "Container command unavailable",
  get_container_config: "Container command unavailable",
  list_container_envs: "Container command unavailable",
  list_container_mounts: "Container command unavailable",
};
export const settings: [string, Record<string, unknown>, string, RegExp][] = [
  ["set_system_clock", { time_zone_name: "Europe/Paris" }, "get_system_clock", /Europe\/Paris/],
  ["set_note", { note: "chr-fixture", show_at_login: false }, "get_note", /chr-fixture/],
  ["set_ip_service", { name: "ftp", port: 2121 }, "get_ip_service", /2121/],
  ["disable_ip_service", { name: "ftp" }, "list_ip_services", /ftp/],
  ["enable_ip_service", { name: "ftp" }, "list_ip_services", /ftp/],
  ["set_dns_servers", { servers: ["192.0.2.53"] }, "get_dns_settings", /192\.0\.2\.53/],
  ["set_radius_incoming", { port: 3801 }, "get_radius_incoming", /3801/],
  ["set_ntp_client", { enabled: false }, "get_ntp_client", /enabled[:=]\s*no/],
  ["set_ntp_server", { enabled: false }, "get_ntp_server", /enabled[:=]\s*no/],
  ["update_ip_settings", { send_redirects: false }, "get_ip_settings", /send-redirects[:=]\s*no/],
  ["update_ipv6_settings", { forward: false }, "get_ipv6_settings", /forward[:=]\s*no/],
  [
    "update_connection_tracking_settings",
    { loose_tcp_tracking: false },
    "get_connection_tracking_settings",
    /loose-tcp-tracking[:=]\s*no/,
  ],
  [
    "update_web_proxy",
    { port: 8123, reason: "Verify isolated CHR proxy settings" },
    "get_web_proxy",
    /8123/,
  ],
  ["update_ppp_aaa", { accounting: false }, "get_ppp_aaa", /accounting[:=]\s*no/],
  ["update_user_aaa", { accounting: false }, "get_user_aaa", /accounting[:=]\s*no/],
  ["update_bandwidth_server", { max_sessions: 7 }, "get_bandwidth_server", /max-sessions[:=]\s*7/],
  ["update_email_settings", { port: 2525 }, "get_email_settings", /2525/],
  ["update_mac_server", { allowed_interface_list: "none" }, "get_mac_server", /none/],
  ["update_mac_winbox", { allowed_interface_list: "none" }, "get_mac_winbox", /none/],
  ["update_mac_ping", { enabled: false }, "get_mac_ping", /enabled[:=]\s*no/],
  ["update_romon", { enabled: false }, "get_romon", /enabled[:=]\s*no/],
  [
    "set_neighbor_discovery_settings",
    { discover_interface_list: "none" },
    "get_neighbor_discovery_settings",
    /none/,
  ],
  [
    "set_traffic_flow_settings",
    { active_flow_timeout: "5m" },
    "get_traffic_flow_settings",
    /5m|00:05:00/,
  ],
  ["update_sniffer_settings", { file_limit: 555 }, "get_sniffer_settings", /555/],
];

// Only migrate a successful mock when its live replacement is required by CI.
export function liveToolNames(
  registered: ReadonlySet<string>,
  excludedKinds?: ReadonlySet<string>,
) {
  const names = new Set([...reads, ...settings.flatMap(([write, , read]) => [write, read])]);
  for (const kind of [...Object.keys(named), ...Object.keys(indexed)]) {
    if (excludedKinds?.has(kind)) continue;
    for (const verb of ["add", "create", "get", "update", "remove", "enable", "disable", "move"]) {
      const name = `${verb}_${kind}`;
      if (registered.has(name)) names.add(name);
    }
    const toggle = `set_${kind}_enabled`;
    if (registered.has(toggle)) names.add(toggle);
  }
  for (const name of `
add_address_list_group add_blackhole_route add_bridge_port add_bridge_vlan add_default_route
add_dhcp_alert add_dhcp_client add_dns_regexp add_graphing_interface add_graphing_queue
add_graphing_resource add_igmp_proxy_interface add_ipv6_default_route add_ipv6_dhcp_binding
add_isis_interface_template add_logging_rule add_mpls_interface add_mpls_ldp_interface add_netwatch
add_ospf_area add_ospf_area_range add_ospf_interface_template add_ovpn_server
add_pimsm_interface_template add_rip_interface_template add_rip_static_neighbor add_routeros_item
add_smb_share add_traffic_flow_target add_wireguard_peer audit_account_hygiene
audit_address_list_enforcement audit_capsman_coverage audit_capsman_ft audit_capsman_ha
audit_capsman_load audit_certificate_expiry audit_certificate_hygiene
audit_connection_tracking_helpers audit_dns_resolver_exposure audit_firewall_default_deny
audit_ip_service_exposure audit_ipv6_firewall_baseline audit_kernel_ip_hardening
audit_management_plane_exposure audit_network_segmentation audit_ssh_hardening backup_info
check_policy_snapshot check_route_path check_stored_script check_wireless_support commit_safe_mode
configure_routeros_settings copy_firewall_rule correlate_events count_established_tcp_connections
count_script_references create_backup create_bonding_interface create_bridge create_dhcp_network
create_dhcp_pool create_export create_ip_vrf create_ipsec_identity create_ipsec_policy
create_ipv6_dhcp_server create_ipv6_tunnel create_isis_instance create_mpls_ldp_instance
create_pppoe_server create_router_file create_wireless_access_list disable_interface
disable_ovpn_server disable_wireguard_peer download_file edit_routeros_item enable_interface
enable_ovpn_server enable_safe_mode enable_wireguard_peer expand_ip_pool explain_device
explain_rule_reachability export_certificate export_dns_config export_section firewall_audit
flush_dns_cache get_bridge get_device_capabilities get_device_traffic get_dhcp_client
get_firewall_rule_counters get_flow_collector_health get_interface get_ipv6_dhcp_server
get_logs_by_severity get_logs_by_topic get_netwatch get_queue_interface get_routing_table_def
get_wireguard_peer inspect_default_configuration inspect_routeros_command inspect_routeros_metadata
list_connected_devices list_graphing list_ovpn_sessions list_user_ssh_keys list_wireguard_users
list_wireless_access_list manage_router_file map_l2_fabric monitor_ethernet_interface
monitor_interface_traffic monitor_web_proxy packet_capture_status ping preview_address_list_cleanup
preview_filter_selector preview_router_file profile_cpu read_routeros_settings read_routeros_table
refresh_device_capabilities remove_bonding_interface remove_bridge remove_bridge_port
remove_dhcp_client remove_file remove_graphing remove_igmp_proxy_interface remove_ip_vrf
remove_ipsec_identity remove_ipsec_policy remove_ipv6_dhcp_binding remove_ipv6_dhcp_server
remove_ipv6_tunnel remove_isis_instance remove_logging_rule remove_mpls_interface remove_netwatch
remove_ospf_area remove_ospf_area_range remove_ospf_interface_template remove_ovpn_server
remove_pimsm_interface_template remove_pppoe_server remove_rip_interface_template
remove_rip_static_neighbor remove_routeros_item remove_smb_share remove_traffic_flow_target
remove_wireguard_peer remove_wireless_access_list_entry report_weak_signal_clients
reset_firewall_rule_counters reset_interface_counters reset_radius_counters reset_routeros_counters reset_routeros_properties
resolve_dns rollback_safe_mode run_capsman_audit run_compliance_audit run_policy_check
run_routeros_command run_script run_security_hardening_audit safe_mode_status search_logs
set_dhcp_client set_igmp_proxy_interface_enabled set_l2tp_server set_pptp_server
set_routeros_item_enabled set_safe_mode_timeout set_ssh_settings set_sstp_server set_system_identity
set_watchdog sign_certificate simulate_packet test_dns_query test_ssh_to_device torch_interface
traceroute update_bonding_interface update_bridge update_dhcp_alert update_igmp_proxy_interface
update_igmp_proxy_settings update_interface update_ip_vrf update_ipsec_identity update_ipsec_policy
update_ipv6_tunnel update_isis_instance update_logging_rule update_mpls_settings update_netwatch
update_ovpn_server update_pppoe_server update_smb_settings update_wireguard_peer upload_file
validate_routeros_command
`
    .trim()
    .split(/\s+/))
    names.add(name);
  return names;
}
