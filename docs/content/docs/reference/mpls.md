---
title: "MPLS & LDP"
description: "MPLS interfaces, LDP instances/neighbors, forwarding table, label bindings, and traffic engineering (`/mpls`)."
---

## Tools

- [List MPLS Interfaces](#list_mpls_interfaces)
- [Add MPLS Interface](#add_mpls_interface)
- [Remove MPLS Interface](#remove_mpls_interface)
- [List MPLS LDP Instances, Interfaces & Neighbors](#list_mpls_ldp)
- [Create MPLS LDP Instance](#create_mpls_ldp_instance)
- [Add MPLS LDP Interface](#add_mpls_ldp_interface)
- [Get MPLS Forwarding Table & Label Bindings](#get_mpls_forwarding_table)
- [List MPLS Traffic Engineering Tunnels & Paths](#list_mpls_traffic_eng)
- [Update MPLS Settings](#update_mpls_settings)
- [Manage ldp mapping](#manage_ldp_mapping)
- [Set MPLS LDP instance authentication key](#set_mpls_ldp_key)
- [Manage LDP neighbor](#manage_ldp_neighbor)

## list_mpls_interfaces

**List MPLS Interfaces** · Risk: **read**

Lists MPLS-enabled interfaces and their MPLS MTU (`/mpls interface print detail`).

No tool-specific parameters.

## add_mpls_interface

**Add MPLS Interface** · Risk: **write**

Enables MPLS on an interface (`/mpls interface add`) with a specified MPLS MTU.

| Parameter      | Required | Definition                                                                                                                                                           |
| -------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`    | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `place_before` | No       | Insert before this stable .id and check the resulting order. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                       |
| `input`        | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `interface`    | Yes      | Interface name or 'all' `{"type":"string"}`                                                                                                                          |
| `mpls_mtu`     | No       | MPLS MTU in bytes, 512..65535 including labels. Defaults to 1508 or inherits the copied row. `{"type":"integer","minimum":512,"maximum":65535}`                      |
| `comment`      | No       | `{"type":"string"}`                                                                                                                                                  |
| `disabled`     | No       | `{"type":"boolean"}`                                                                                                                                                 |

## remove_mpls_interface

**Remove MPLS Interface** · Risk: **destructive**

Removes an MPLS interface entry (`/mpls interface remove [find interface=...]`).

| Parameter   | Required | Definition          |
| ----------- | -------- | ------------------- |
| `interface` | Yes      | `{"type":"string"}` |

## list_mpls_ldp

**List MPLS LDP Instances, Interfaces & Neighbors** · Risk: **read**

Inspects MPLS LDP configuration and live neighbor state (`/mpls ldp print detail`, `/mpls ldp interface print`, `/mpls ldp neighbor print`).

| Parameter           | Required | Definition                          |
| ------------------- | -------- | ----------------------------------- |
| `include_neighbors` | No       | `{"default":true,"type":"boolean"}` |

## create_mpls_ldp_instance

**Create MPLS LDP Instance** · Risk: **write**

Creates an MPLS LDP instance (`/mpls ldp add`) on RouterOS v7 with LSR ID and transport addresses.

| Parameter                | Required | Definition                                                                                                                                                           |
| ------------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`              | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `tcp_md5_key`            | No       | TCP authentication key for RouterOS 7.26+. Both endpoints must match. Use a trusted client and transport. `{"type":"string","minLength":1,"maxLength":80}`           |
| `distribute_for_default` | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `loop_detect`            | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `use_explicit_null`      | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `hop_limit`              | No       | `{"type":"integer","minimum":0,"maximum":255}`                                                                                                                       |
| `path_vector_limit`      | No       | `{"type":"integer","minimum":0,"maximum":255}`                                                                                                                       |
| `lsr_id`                 | Yes      | LDP Router ID (typically loopback IPv4) `{"type":"string"}`                                                                                                          |
| `transport_addresses`    | Yes      | Transport IP address(es), e.g. loopback IP `{"type":"string"}`                                                                                                       |
| `af`                     | No       | LDP address families (afi) `{"type":"string","enum":["ip","ipv6","ip,ipv6","ipv6,ip"]}`                                                                              |
| `vrf`                    | No       | `{"type":"string"}`                                                                                                                                                  |
| `preferred_afi`          | No       | `{"type":"string","enum":["ip","ipv6"]}`                                                                                                                             |
| `preferred_path`         | No       | Alias for preferred_afi `{"type":"string","enum":["ip","ipv6"]}`                                                                                                     |
| `comment`                | No       | `{"type":"string"}`                                                                                                                                                  |
| `disabled`               | No       | `{"type":"boolean"}`                                                                                                                                                 |

## add_mpls_ldp_interface

**Add MPLS LDP Interface** · Risk: **write**

Adds an interface to LDP discovery (`/mpls ldp interface add`).

| Parameter                  | Required | Definition                                                                                                                                                           |
| -------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`                | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `transport_addresses`      | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `afi`                      | No       | `{"type":"string","enum":["ip","ipv6","ip,ipv6","ipv6,ip"]}`                                                                                                         |
| `interface`                | Yes      | Interface name `{"type":"string"}`                                                                                                                                   |
| `accept_dynamic_neighbors` | No       | `{"type":"boolean"}`                                                                                                                                                 |
| `hello_interval`           | No       | Use 5s or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`                                                                                  |
| `hold_time`                | No       | Use 15s or a RouterOS duration in whole seconds (0..4294967295). `{"type":"string"}`                                                                                 |
| `comment`                  | No       | `{"type":"string"}`                                                                                                                                                  |
| `disabled`                 | No       | `{"type":"boolean"}`                                                                                                                                                 |

## get_mpls_forwarding_table

**Get MPLS Forwarding Table & Label Bindings** · Risk: **read**

Inspects the live MPLS label forwarding table (`/mpls forwarding-table print`), plus optional `/mpls local-bindings print` and `/mpls remote-bindings print`.

| Parameter            | Required | Definition                                                                      |
| -------------------- | -------- | ------------------------------------------------------------------------------- |
| `dst_address_filter` | No       | Partial destination prefix match `{"type":"string"}`                            |
| `include_bindings`   | No       | Also include local and remote LDP bindings `{"default":false,"type":"boolean"}` |

## list_mpls_traffic_eng

**List MPLS Traffic Engineering Tunnels & Paths** · Risk: **read**

List MPLS Traffic Engineering interfaces, tunnels and paths with stable IDs. RouterOS 6 uses /interface traffic-eng and /mpls traffic-eng tunnel-path.

No tool-specific parameters.

## update_mpls_settings

**Update MPLS Settings** · Risk: **write-idempotent**

Updates global MPLS settings (`/mpls settings set`).

| Parameter             | Required | Definition                                                                                                                                                                                                                                                   |
| --------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `dynamic_label_range` | No       | e.g. '16-1048575' `{"type":"string"}`                                                                                                                                                                                                                        |
| `propagate_ttl`       | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `allow_fast_path`     | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`               | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

## manage_ldp_mapping

**Manage ldp mapping** · Risk: **dangerous**

Manage static local or remote LDP mappings. Creation requires dst_address and label. Remote creation also needs nexthop. Set accepts unset for vrf and for local dst-address. Refuse learned rows. (/mpls ldp manage). Confirm the target. Refresh before retrying an unverified write.

| Parameter     | Required | Definition                                                                                                                                                                        |
| ------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`   | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`              |
| `dst_address` | No       | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `label`       | No       | `{"type":"integer","minimum":16,"maximum":1048575}`                                                                                                                               |
| `nexthop`     | No       | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `vrf`         | No       | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `comment`     | No       | `{"type":"string"}`                                                                                                                                                               |
| `disabled`    | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `unset`       | No       | `{"minItems":1,"maxItems":2,"type":"array","items":{"type":"string","enum":["vrf","dst-address","dst_address"]}}`                                                                 |
| `direction`   | Yes      | `{"type":"string","enum":["local","remote"]}`                                                                                                                                     |
| `action`      | Yes      | `{"type":"string","enum":["add","set","remove"]}`                                                                                                                                 |
| `id`          | No       | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                 |
| `confirm`     | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                               |
| `reason`      | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## set_mpls_ldp_key

**Set MPLS LDP instance authentication key** · Risk: **dangerous**

Set the TCP authentication key on one LDP instance by stable ID. This restarts the instance. Coordinate the change with peers first. Individual neighbor keys take precedence. Only row presence is verified. (/mpls ldp set). Confirm the target. Refresh before retrying an unverified write.

| Parameter     | Required | Definition                                                                                                                                                                        |
| ------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tcp_md5_key` | Yes      | TCP authentication key for RouterOS 7.26+. Both endpoints must match. Use a trusted client and transport. `{"type":"string","minLength":1,"maxLength":80}`                        |
| `id`          | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                 |
| `confirm`     | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                               |
| `reason`      | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |

## manage_ldp_neighbor

**Manage LDP neighbor** · Risk: **dangerous**

Manage static LDP neighbors. Creation requires a transport address. Dynamic neighbors cannot be edited. Set accepts unset for send-targeted. To remove an override on RouterOS 7.26+, send only tcp-md5-key in unset on a disabled static neighbor. Check the inherited instance key before enabling. A TCP authentication key overrides the instance key. Changing it ends this session. Coordinate with the peer first. (/mpls ldp neighbor manage). Confirm the target. Refresh before retrying an unverified write.

| Parameter       | Required | Definition                                                                                                                                                                        |
| --------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`     | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`              |
| `tcp_md5_key`   | No       | TCP authentication key for RouterOS 7.26+. Both endpoints must match. Use a trusted client and transport. `{"type":"string","minLength":1,"maxLength":80}`                        |
| `transport`     | No       | `{"type":"string","minLength":1}`                                                                                                                                                 |
| `send_targeted` | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `comment`       | No       | `{"type":"string"}`                                                                                                                                                               |
| `disabled`      | No       | `{"type":"boolean"}`                                                                                                                                                              |
| `unset`         | No       | `{"minItems":1,"maxItems":2,"type":"array","items":{"type":"string","enum":["send-targeted","send_targeted","tcp-md5-key","tcp_md5_key"]}}`                                       |
| `action`        | Yes      | `{"type":"string","enum":["add","set","remove"]}`                                                                                                                                 |
| `id`            | No       | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                 |
| `confirm`       | Yes      | Set true after reviewing the target and impact `{"type":"boolean"}`                                                                                                               |
| `reason`        | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}` |
