---
title: "DHCP"
description: "DHCP servers, networks and pools (`/ip dhcp-server`)."
---

## Tools

- [Set up an IPv4 DHCP network, pool and server](#setup_dhcp_server)
- [Create DHCP Server Instance](#create_dhcp_server)
- [List DHCP Servers](#list_dhcp_servers)
- [Get DHCP Server Details](#get_dhcp_server)
- [Create DHCP Network (Subnet Parameters)](#create_dhcp_network)
- [Create IP Address Pool](#create_dhcp_pool)
- [Remove DHCP Server Instance](#remove_dhcp_server)
- [List IPv4 DHCP Networks](#list_dhcp_networks)
- [Create a DHCP server alert](#add_dhcp_alert)
- [Edit a DHCP alert](#update_dhcp_alert)
- [List DHCP leases](#list_dhcp_leases)
- [Update dhcp lease](#update_dhcp_lease)

## setup_dhcp_server

**Set up an IPv4 DHCP network, pool and server** · Risk: **dangerous**

Non-interactive equivalent of /ip dhcp-server setup. Review the dry run and check for overlapping pools or another DHCP server on the segment before applying. Creates a new pool, network and server. Requires an addressed interface for direct clients. Use relay for a remote network. On failure check all three menus before retrying.

| Parameter     | Required | Definition                                                                                                                                                                                                                                                                      |
| ------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`        | Yes      | New server name. The pool uses this name with -pool appended. `{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,56}$"}`                                                                                                                                                 |
| `interface`   | Yes      | `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                                                                                                               |
| `network`     | Yes      | Client network, e.g. 192.0.2.0/24 `{"type":"string","format":"cidrv4","pattern":"^((25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\/([0-9]\|[1-2][0-9]\|3[0-2])$"}`                                        |
| `gateway`     | Yes      | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`                                                                                                    |
| `relay`       | No       | DHCP relay address. Omit for directly connected clients. `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`                                           |
| `ippool`      | Yes      | Comma-separated IPv4 ranges excluding the gateway and relay, e.g. 192.0.2.10-192.0.2.100 `{"type":"string","minLength":1,"maxLength":1024}`                                                                                                                                     |
| `send_dns`    | Yes      | Send DNS server addresses to clients. `{"type":"boolean"}`                                                                                                                                                                                                                      |
| `dns_servers` | No       | When sending DNS, omit or leave empty to inherit the router DNS settings. `{"type":"array","items":{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}}` |
| `lease_time`  | No       | Use 30m or a RouterOS duration in whole seconds (1..4294967295). `{"default":"30m","type":"string","maxLength":48}`                                                                                                                                                             |
| `apply`       | No       | Set true only after reviewing the commands and network. `{"default":false,"type":"boolean"}`                                                                                                                                                                                    |
| `reason`      | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                               |

## create_dhcp_server

**Create DHCP Server Instance** · Risk: **write**

Creates an IPv4 DHCP server (`/ip dhcp-server`) bound to a specific interface — assigns a name, address pool, lease time, and authoritative mode to the server process. For the subnet parameters pushed to clients (gateway, DNS, domain, NTP) use `create_dhcp_network`. For the IP address range the server draws from use `create_dhcp_pool`. Returns public details including the created server's `.id` and omits event scripts.

Notes:
lease_time: duration e.g. "1d", "12h", "30m", "1h30m"
authoritative: "yes" | "no" | "after-2sec-delay" | "after-10sec-delay"

| Parameter                   | Required | Definition                                                                                                                                                                                                                          |
| --------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`                 | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                |
| `add_dns_entries`           | No       | `{"type":"boolean"}`                                                                                                                                                                                                                |
| `add_dns_entries_suffix`    | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                   |
| `dhcp_option_set`           | No       | Use one exact option set name or stable ID. Use none to clear unless a set has that name. `{"type":"string","minLength":1}`                                                                                                         |
| `address_lists`             | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                   |
| `use_reconfigure`           | No       | `{"type":"boolean"}`                                                                                                                                                                                                                |
| `allow_dual_stack_queue`    | No       | `{"type":"boolean"}`                                                                                                                                                                                                                |
| `parent_queue`              | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                   |
| `bootp_lease_time`          | No       | Use lease-time, forever or a duration in whole seconds (0..4294967295). `{"anyOf":[{"type":"string","description":"Use lease-time or a RouterOS duration in whole seconds (0..4294967295)."},{"type":"string","const":"forever"}]}` |
| `dynamic_lease_identifiers` | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                   |
| `insert_queue_before`       | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                   |
| `support_broadband_tr101`   | No       | `{"type":"boolean"}`                                                                                                                                                                                                                |
| `use_framed_as_classless`   | No       | `{"type":"boolean"}`                                                                                                                                                                                                                |
| `client_mac_limit`          | No       | Use 0..2147483647 leases per client MAC or unlimited. `{"anyOf":[{"type":"string","const":"unlimited"},{"type":"integer","minimum":0,"maximum":2147483647}]}`                                                                       |
| `name`                      | No       | RouterOS generates a name if omitted. Required on copy. `{"type":"string","minLength":1}`                                                                                                                                           |
| `interface`                 | Yes      | `{"type":"string"}`                                                                                                                                                                                                                 |
| `lease_time`                | No       | Use 30m or a RouterOS duration in whole seconds (1..4294967295). `{"type":"string"}`                                                                                                                                                |
| `address_pool`              | No       | `{"type":"string"}`                                                                                                                                                                                                                 |
| `disabled`                  | No       | `{"type":"boolean"}`                                                                                                                                                                                                                |
| `authoritative`             | No       | `{"type":"string","enum":["yes","no","after-2sec-delay","after-10sec-delay"]}`                                                                                                                                                      |
| `delay_threshold`           | No       | Use none or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`                                                                                                                                               |
| `add_arp`                   | No       | Add dynamic ARP entry for each lease (use with reply-only ARP on the interface) `{"type":"boolean"}`                                                                                                                                |
| `always_broadcast`          | No       | Always send replies as broadcast `{"type":"boolean"}`                                                                                                                                                                               |
| `ipv6_only_preferred`       | No       | RouterOS 7.25+ advertise DHCP option 108 for IPv6-only preferred clients `{"type":"boolean"}`                                                                                                                                       |
| `bootp_support`             | No       | Which BOOTP requests to answer `{"type":"string","enum":["none","static","dynamic"]}`                                                                                                                                               |
| `conflict_detection`        | No       | Ping/ARP-probe an address before offering it to detect conflicts `{"type":"boolean"}`                                                                                                                                               |
| `use_radius`                | No       | Use RADIUS for leases (accounting = RADIUS accounting only) `{"type":"string","enum":["yes","no","accounting"]}`                                                                                                                    |
| `relay`                     | No       | DHCP relay address this server services `{"type":"string"}`                                                                                                                                                                         |
| `server_address`            | No       | Override the server identifier address sent to clients `{"type":"string"}`                                                                                                                                                          |
| `lease_script`              | No       | Script run on lease assign/release `{"type":"string"}`                                                                                                                                                                              |
| `comment`                   | No       | `{"type":"string"}`                                                                                                                                                                                                                 |

## list_dhcp_servers

**List DHCP Servers** · Risk: **read**

Lists all IPv4 DHCP server instances (`/ip dhcp-server`) — returns name, interface, address-pool, lease-time, authoritative mode, and enabled/disabled state for each. Optionally filter by name substring (`name_filter`), exact interface (`interface_filter`), disabled-only, or invalid-only. To inspect a single server in full detail use `get_dhcp_server`. To configure the subnet/gateway/DNS parameters pushed to clients use `create_dhcp_network`; to configure the IP address ranges use `create_dhcp_pool`. Native print_mode accepts brief, detail, terse and value-list. Omit show_ids in value-list.

| Parameter          | Required | Definition                                                                                                                                                                                   |
| ------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `print_mode`       | No       | Native layout. Terse is limited to 100 rows and 16 KiB. `{"type":"string","enum":["brief","detail","terse","value-list"]}`                                                                   |
| `show_ids`         | No       | Include RouterOS IDs except in value-list, which omits them. `{"type":"boolean"}`                                                                                                            |
| `interface_filter` | No       | Exact interface name. `{"type":"string"}`                                                                                                                                                    |
| `disabled`         | No       | Use true or false for a bare or negated flag. Use yes or no for equality. An omitted flag can match false but not no. `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no"]}]}` |
| `invalid`          | No       | Use true or false for a bare or negated flag. Use yes or no for equality. An omitted flag can match false but not no. `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no"]}]}` |
| `exact_name`       | No       | Exact name. Omit name_filter. `{"type":"string","minLength":1}`                                                                                                                              |
| `name_filter`      | No       | RouterOS name pattern. Omit exact_name. `{"type":"string"}`                                                                                                                                  |
| `dynamic`          | No       | Use true or false for a bare or negated flag. Use yes or no for equality. An omitted flag can match false but not no. `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no"]}]}` |
| `disabled_only`    | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                         |
| `invalid_only`     | No       | `{"default":false,"type":"boolean"}`                                                                                                                                                         |

## get_dhcp_server

**Get DHCP Server Details** · Risk: **read**

Fetches public details for one IPv4 DHCP server by name. Omits the lease script and returns `.id`, bound interface, address-pool, lease-time, authoritative mode, and status flags. Use `list_dhcp_servers` first to discover server names. To create or update the subnet/gateway/DNS parameters this server advertises use `create_dhcp_network`; to create or update the IP pool range use `create_dhcp_pool`.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## create_dhcp_network

**Create DHCP Network (Subnet Parameters)** · Risk: **write**

Creates an IPv4 DHCP network entry (`/ip dhcp-server network`) that defines the subnet parameters pushed to DHCP clients — including gateway, DNS servers, domain, WINS servers, NTP servers, and DHCP options for a given address prefix. This is the network/scope record, NOT the server process; to create the server process itself use `create_dhcp_server`. To define the IP range the server assigns use `create_dhcp_pool`. dns_servers, wins_servers, and ntp_servers accept arrays of IP address strings; dhcp_option accepts an array of DHCP option names. On copy, omit lists to inherit or pass [] to clear. Set dns_none or ntp_none to true to suppress even router defaults, false to resume sending. Returns details for a new network or the verified ID for a copy.

| Parameter         | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`       | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                                                                                                                                            |
| `ntp_none`        | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                            |
| `network`         | Yes      | IPv4 network with zero host bits and a prefix length or contiguous dotted mask. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                             |
| `gateway`         | No       | One gateway, comma-separated addresses, or a list of IPv4 gateways. Omit for no gateway or to inherit. `{"anyOf":[{"type":"string","description":"Comma-separated IPv4 addresses or an empty string to clear the list."},{"type":"array","items":{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}}]}` |
| `netmask`         | No       | Use a prefix length from 0 to 32 or a contiguous dotted mask. Zero uses the network prefix. `{"anyOf":[{"type":"integer","minimum":0,"maximum":32},{"type":"string","pattern":"^(?:[0-9]+\|0x[0-9a-fA-F]+)$"},{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}]}`                                     |
| `dns_servers`     | No       | `{"type":"array","items":{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}}`                                                                                                                                                                                                                           |
| `domain`          | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                             |
| `wins_servers`    | No       | `{"type":"array","items":{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}}`                                                                                                                                                                                                                           |
| `ntp_servers`     | No       | `{"type":"array","items":{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}}`                                                                                                                                                                                                                           |
| `dhcp_option`     | No       | Use complete option names or stable IDs in order. An empty list clears the assignment. `{"type":"array","items":{"type":"string","minLength":1}}`                                                                                                                                                                                                                                                                               |
| `dhcp_option_set` | No       | Use one exact option set name or stable ID. Use none to clear unless a set has that name. `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                     |
| `cmr_none`        | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                            |
| `cmr_server`      | No       | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`                                                                                                                                                                                                                                                    |
| `dns_none`        | No       | Do not send any DNS server to clients (overrides dns_servers) `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                              |
| `next_server`     | No       | Next-server (siaddr) address for PXE/TFTP boot `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`                                                                                                                                                                                                     |
| `boot_file_name`  | No       | Boot file name (option 67) for PXE/TFTP boot `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                |
| `caps_manager`    | No       | CAPsMAN address(es) advertised to CAPs via DHCP `{"type":"array","items":{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}}`                                                                                                                                                                           |
| `comment`         | No       | `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                             |

## create_dhcp_pool

**Create IP Address Pool** · Risk: **write**

Creates an IPv4 address pool (`/ip pool`) that defines IP ranges a DHCP server (or PPP) can assign to clients. To create the DHCP server process that uses this pool, call `create_dhcp_server` with `address_pool` set to this pool's name. Optionally chains to `next_pool` when this pool is exhausted. Returns the created pool's full detail including its `.id`.

Notes:
ranges: hyphen-separated range e.g. "192.168.1.1-192.168.1.100"
Multiple ranges comma-separated: "10.0.0.1-10.0.0.50,10.0.0.100-10.0.0.120"

| Parameter   | Required | Definition                                                                                                                                                           |
| ----------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from` | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `name`      | Yes      | `{"type":"string"}`                                                                                                                                                  |
| `ranges`    | Yes      | IP range(s) e.g. "192.168.1.1-192.168.1.100" `{"type":"string"}`                                                                                                     |
| `next_pool` | No       | `{"type":"string"}`                                                                                                                                                  |
| `comment`   | No       | `{"type":"string"}`                                                                                                                                                  |

## remove_dhcp_server

**Remove DHCP Server Instance** · Risk: **destructive**

Permanently removes an IPv4 DHCP server instance (`/ip dhcp-server remove`) by name — checks one stable ID and verifies its removal. Does NOT remove the associated network entry (`/ip dhcp-server network`) or address pool (`/ip pool`); those must be removed separately. Stops DHCP service on the bound interface immediately. Use `list_dhcp_servers` to confirm the server name before removing.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## list_dhcp_networks

**List IPv4 DHCP Networks** · Risk: **read**

Read IPv4 DHCP subnet options, gateways, DNS and stable IDs from /ip dhcp-server network print. Optionally select an exact network prefix or gateway. Does not list leases or DHCP clients.

| Parameter    | Required | Definition                                                                                                                                                                   |
| ------------ | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `network`    | No       | IPv4 network with zero host bits and a prefix length or contiguous dotted mask. `{"type":"string"}`                                                                          |
| `gateway`    | No       | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}` |
| `print_mode` | No       | Native layout. Terse is limited to 100 rows and 16 KiB. `{"type":"string","enum":["brief","detail","terse","value-list"]}`                                                   |
| `show_ids`   | No       | Include RouterOS IDs. Defaults to true except in value-list, which omits IDs. `{"type":"boolean"}`                                                                           |

## add_dhcp_alert

**Create a DHCP server alert** · Risk: **write**

Create a DHCP server alert on one interface. Set an optional list of trusted server MAC addresses and alert timeout. Set on_alert to a reviewed saved script name with confirm_scripts=true to run it when an unknown server is detected. Verify the interface before deploying as the router may send DHCP discovery requests.

| Parameter         | Required | Definition                                                                                                                                                                               |
| ----------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`       | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                     |
| `interface`       | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                        |
| `valid_server`    | No       | Comma-separated trusted MAC addresses. Use this or valid_servers. `{"type":"string","pattern":"^(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}(?:,(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}){0,127}$"}` |
| `valid_servers`   | No       | `{"minItems":1,"maxItems":128,"type":"array","items":{"type":"string","pattern":"^(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$"}}`                                                              |
| `alert_timeout`   | No       | How long to remember an unknown server. Use 1h30m, 00:15:00, whole seconds, or none. Zero means none. `{"type":"string","minLength":1,"maxLength":64}`                                   |
| `on_alert`        | No       | Reviewed /system script name with permission checks enabled. `{"type":"string","pattern":"^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$"}`                                                         |
| `confirm_scripts` | No       | Confirm that the named scripts have been reviewed for automatic execution. `{"type":"boolean"}`                                                                                          |
| `disabled`        | No       | `{"type":"boolean"}`                                                                                                                                                                     |
| `comment`         | No       | `{"type":"string"}`                                                                                                                                                                      |

## update_dhcp_alert

**Edit a DHCP alert** · Risk: **dangerous**

Change the interface, timeout, trusted server MACs or on_alert script. Confirm a fresh stable .id. Use a reviewed saved script name and confirm_scripts=true to bind an alert. Use unset to clear on_alert or comment.

| Parameter         | Required | Definition                                                                                                                                                                        |
| ----------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`              | Yes      | `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                                                                                                 |
| `confirm`         | Yes      | `{"type":"boolean"}`                                                                                                                                                              |
| `unset`           | No       | `{"maxItems":2,"type":"array","items":{"type":"string","enum":["comment","on-alert","on_alert"]}}`                                                                                |
| `interface`       | No       | `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                 |
| `alert_timeout`   | No       | How long to remember an unknown server. Use 1h30m, 00:15:00, whole seconds, or none. Zero means none. `{"type":"string","minLength":1,"maxLength":64}`                            |
| `on_alert`        | No       | Reviewed /system script name with permission checks enabled. `{"type":"string","pattern":"^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$"}`                                                  |
| `confirm_scripts` | No       | Confirm that the named scripts have been reviewed for automatic execution. `{"type":"boolean"}`                                                                                   |
| `valid_server`    | No       | `{"type":"string","pattern":"^(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}(?:,(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}){0,127}$"}`                                                            |
| `disabled`        | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `comment`         | No       | `{"type":"string","maxLength":512}`                                                                                                                                               |
| `reason`          | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## list_dhcp_leases

**List DHCP leases** · Risk: **read**

Read leases by server, status, static/dynamic state, MAC or address. Omit server for every server. Use all for leases shared by all servers. By default returns stable IDs, lease status and addressing without client scripts.

| Parameter     | Required | Definition                                                                                                                                                                           |
| ------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `server`      | No       | `{"type":"string","minLength":1}`                                                                                                                                                    |
| `address`     | No       | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`         |
| `mac_address` | No       | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                    |
| `status`      | No       | `{"type":"string","enum":["waiting","testing","declined","offered","bound","authorizing","conflict"]}`                                                                               |
| `print_mode`  | No       | Default detail. Active changes columns and keeps waiting rows. Terse shows up to 100 matches and 16 KiB. `{"type":"string","enum":["brief","detail","terse","value-list","active"]}` |
| `show_ids`    | No       | Include RouterOS IDs. Defaults to true except in value-list, which omits IDs. `{"type":"boolean"}`                                                                                   |
| `dynamic`     | No       | `{"type":"boolean"}`                                                                                                                                                                 |
| `disabled`    | No       | `{"type":"boolean"}`                                                                                                                                                                 |

## update_dhcp_lease

**Update dhcp lease** · Risk: **dangerous**

Change one static lease. Supply its current server and stable ID. Pin a dynamic lease first. Use new_server to move the lease to an existing DHCP server or all. Check address availability and overlapping pools first. (/ip dhcp-server lease set). Confirm the target. Refresh before retrying an unverified write.

| Parameter                | Required | Definition                                                                                                                                                                                                                                                   |
| ------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `agent_circuit_id`       | No       | Use complete hexadecimal bytes with an optional 0x prefix. Unavailable on RouterOS 6 and 7.17.2. `{"type":"string","pattern":"^(?:0x)?(?:[a-fA-F0-9]{2})+$"}`                                                                                                |
| `agent_remote_id`        | No       | Use complete hexadecimal bytes with an optional 0x prefix. Unavailable on RouterOS 6 and 7.17.2. `{"type":"string","pattern":"^(?:0x)?(?:[a-fA-F0-9]{2})+$"}`                                                                                                |
| `dhcp_option`            | No       | Comma-separated options. Use complete option names or stable IDs in order. An empty list clears the assignment. `{"type":"string"}`                                                                                                                          |
| `insert_queue_before`    | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `use_src_mac`            | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `allow_dual_stack_queue` | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `server`                 | Yes      | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `new_server`             | No       | `{"type":"string","minLength":1,"pattern":"^\\P{Cc}+$"}`                                                                                                                                                                                                     |
| `address`                | No       | `{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"}`                                                                                 |
| `mac_address`            | No       | `{"type":"string","format":"mac","pattern":"^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$\|^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$"}`                                                                                                                                            |
| `lease_time`             | No       | Use 0s or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`                                                                                                                                                                          |
| `rate_limit`             | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `dhcp_option_set`        | No       | Use one exact option set name or stable ID. Use none to clear unless a set has that name. `{"type":"string","minLength":1}`                                                                                                                                  |
| `address_lists`          | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `block_access`           | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `disabled`               | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `comment`                | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `client_id`              | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `parent_queue`           | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `queue_type`             | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `routes`                 | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `always_broadcast`       | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`                  | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `id`                     | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                                                            |
| `confirm`                | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                                                                                                          |
| `reason`                 | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                            |
