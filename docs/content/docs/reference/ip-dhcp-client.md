---
title: "DHCP Client"
description: "IPv4 DHCP client - obtain address/gateway/DNS on an interface (`/ip dhcp-client`)."
---

## Tools

- [List DHCP Clients](#list_dhcp_clients)
- [Get DHCP Client Detail](#get_dhcp_client)
- [Add DHCP Client](#add_dhcp_client)
- [Update DHCP Client](#set_dhcp_client)
- [Renew / Release DHCP Lease](#renew_dhcp_client)
- [Remove DHCP Client](#remove_dhcp_client)

## list_dhcp_clients

**List DHCP Clients** · Risk: **read**

Lists IPv4 DHCP clients (`/ip dhcp-client print`) — each interface configured to obtain its address/gateway/DNS from an upstream DHCP server (typically a WAN port). Shows the bound address, status, and whether a default route / peer DNS is used. Optional `interface_filter`. For one client's detail use get_dhcp_client; to add one use add_dhcp_client. Native print_mode accepts brief, detail, terse and value-list. Omit show_ids in value-list.

| Parameter          | Required | Definition                                                                                                                                                                                   |
| ------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `print_mode`       | No       | Native layout. Terse is limited to 100 rows and 16 KiB. `{"type":"string","enum":["brief","detail","terse","value-list"]}`                                                                   |
| `show_ids`         | No       | Include RouterOS IDs except in value-list, which omits them. `{"type":"boolean"}`                                                                                                            |
| `interface_filter` | No       | RouterOS interface pattern. Omit exact_interface. `{"type":"string"}`                                                                                                                        |
| `disabled`         | No       | Use true or false for a bare or negated flag. Use yes or no for equality. An omitted flag can match false but not no. `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no"]}]}` |
| `invalid`          | No       | Use true or false for a bare or negated flag. Use yes or no for equality. An omitted flag can match false but not no. `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no"]}]}` |
| `dynamic`          | No       | Use true or false for a bare or negated flag. Use yes or no for equality. An omitted flag can match false but not no. `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no"]}]}` |
| `exact_interface`  | No       | Complete interface name. Omit interface_filter. `{"type":"string","minLength":1}`                                                                                                            |
| `exact_name`       | No       | `{"type":"string","minLength":1}`                                                                                                                                                            |
| `status_filter`    | No       | `{"type":"string","enum":["stopped","searching...","requesting...","bound","renewing...","rebinding...","error","searching","requesting","renewing","rebinding"]}`                           |

## get_dhcp_client

**Get DHCP Client Detail** · Risk: **read**

Returns public DHCP client details for an exact interface name, including status, address, gateway and lease time. Omits scripts and reconfiguration keys. Use list_dhcp_clients to find the complete name.

| Parameter   | Required | Definition                                        |
| ----------- | -------- | ------------------------------------------------- |
| `interface` | Yes      | Interface name, e.g. 'ether1' `{"type":"string"}` |

## add_dhcp_client

**Add DHCP Client** · Risk: **write**

Adds an IPv4 DHCP client on an interface (`/ip dhcp-client add`) so it obtains an address from an upstream DHCP server — the usual way to configure a WAN port. `add_default_route` installs the received gateway; `use_peer_dns`/`use_peer_ntp` adopt the server's DNS/NTP. Returns the created client's detail.

| Parameter                | Required | Definition                                                                                                                                                            |
| ------------------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`              | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`  |
| `name`                   | No       | `{"type":"string","minLength":1}`                                                                                                                                     |
| `default_route_tables`   | No       | `{"type":"string","minLength":1}`                                                                                                                                     |
| `check_gateway`          | No       | `{"type":"string","enum":["none","arp","ping","bfd"]}`                                                                                                                |
| `use_broadcast`          | No       | `{"type":"string","enum":["always","never","both"]}`                                                                                                                  |
| `vlan_priority`          | No       | `{"type":"integer","minimum":0,"maximum":7}`                                                                                                                          |
| `dscp`                   | No       | `{"type":"integer","minimum":0,"maximum":63}`                                                                                                                         |
| `allow_reconfigure`      | No       | `{"type":"boolean"}`                                                                                                                                                  |
| `interface`              | Yes      | Interface to run the DHCP client on, e.g. 'ether1' `{"type":"string"}`                                                                                                |
| `add_default_route`      | No       | Install the received default gateway `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no","special-classless"]}]}`                                       |
| `default_route_distance` | No       | Administrative distance of the installed default route `{"type":"integer","minimum":1,"maximum":255}`                                                                 |
| `use_peer_dns`           | No       | `{"type":"boolean"}`                                                                                                                                                  |
| `use_peer_ntp`           | No       | `{"type":"boolean"}`                                                                                                                                                  |
| `dhcp_options`           | No       | Comma-separated options to send, e.g. 'hostname,clientid'. Use complete option names or stable IDs in order. An empty list clears the assignment. `{"type":"string"}` |
| `client_id`              | No       | Override the DHCP client identifier sent to the server `{"type":"string"}`                                                                                            |
| `host_name`              | No       | Host name sent to the DHCP server `{"type":"string"}`                                                                                                                 |
| `script`                 | No       | Script run on lease bound/released `{"type":"string"}`                                                                                                                |
| `disabled`               | No       | `{"type":"boolean"}`                                                                                                                                                  |
| `comment`                | No       | `{"type":"string"}`                                                                                                                                                   |

## set_dhcp_client

**Update DHCP Client** · Risk: **write-idempotent**

Updates one DHCP client by exact interface name (`/ip dhcp-client set numbers=...`) — toggle `add_default_route`, `use_peer_dns`, `use_peer_ntp`, or `disabled`. No-ops if nothing is supplied. Use new_interface to move a static client and verify its stable ID. Use an empty string to clear script. Script changes verify the selected ID and script without returning its text.

| Parameter                | Required | Definition                                                                                                                                                                                     |
| ------------------------ | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `new_interface`          | No       | Move this static row to an unused interface. Check connectivity before moving an active entry. The current interface selects the row. `{"type":"string","minLength":1,"pattern":"^\\P{Cc}+$"}` |
| `name`                   | No       | `{"type":"string","minLength":1}`                                                                                                                                                              |
| `default_route_tables`   | No       | `{"type":"string","minLength":1}`                                                                                                                                                              |
| `check_gateway`          | No       | `{"type":"string","enum":["none","arp","ping","bfd"]}`                                                                                                                                         |
| `use_broadcast`          | No       | `{"type":"string","enum":["always","never","both"]}`                                                                                                                                           |
| `vlan_priority`          | No       | `{"type":"integer","minimum":0,"maximum":7}`                                                                                                                                                   |
| `dscp`                   | No       | `{"type":"integer","minimum":0,"maximum":63}`                                                                                                                                                  |
| `allow_reconfigure`      | No       | `{"type":"boolean"}`                                                                                                                                                                           |
| `interface`              | Yes      | `{"type":"string"}`                                                                                                                                                                            |
| `add_default_route`      | No       | `{"anyOf":[{"type":"boolean"},{"type":"string","enum":["yes","no","special-classless"]}]}`                                                                                                     |
| `default_route_distance` | No       | Administrative distance of the installed default route `{"type":"integer","minimum":1,"maximum":255}`                                                                                          |
| `use_peer_dns`           | No       | `{"type":"boolean"}`                                                                                                                                                                           |
| `use_peer_ntp`           | No       | `{"type":"boolean"}`                                                                                                                                                                           |
| `dhcp_options`           | No       | Comma-separated options to send, e.g. 'hostname,clientid'. Use complete option names or stable IDs in order. An empty list clears the assignment. `{"type":"string"}`                          |
| `client_id`              | No       | Override the DHCP client identifier sent to the server `{"type":"string"}`                                                                                                                     |
| `host_name`              | No       | Host name sent to the DHCP server `{"type":"string"}`                                                                                                                                          |
| `script`                 | No       | Script run on lease bound/released `{"type":"string"}`                                                                                                                                         |
| `comment`                | No       | `{"type":"string"}`                                                                                                                                                                            |
| `disabled`               | No       | `{"type":"boolean"}`                                                                                                                                                                           |

## renew_dhcp_client

**Renew / Release DHCP Lease** · Risk: **write**

Request a DHCP lease renewal using either an exact interface name or the stable client ID from list_dhcp_clients. With release=true the client gives up the address and starts requesting a new lease. This can interrupt connectivity. Returns the current status when available.

| Parameter   | Required | Definition                                                                        |
| ----------- | -------- | --------------------------------------------------------------------------------- |
| `interface` | No       | `{"type":"string","minLength":1}`                                                 |
| `numbers`   | No       | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `release`   | No       | true = release the lease; false = renew `{"default":false,"type":"boolean"}`      |

## remove_dhcp_client

**Remove DHCP Client** · Risk: **destructive**

Removes one DHCP client by exact interface name (`/ip dhcp-client remove numbers=...`) — the interface stops obtaining an address from DHCP (set a static address separately if needed). Confirms removal or reports not-found.

| Parameter   | Required | Definition          |
| ----------- | -------- | ------------------- |
| `interface` | Yes      | `{"type":"string"}` |
