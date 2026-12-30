---
title: "BFD"
description: "Bidirectional Forwarding Detection config + sessions (`/routing bfd`)."
---

## Tools

- [List BFD Configurations](#list_bfd_configurations)
- [Add BFD Configuration](#add_bfd_configuration)
- [Update BFD Configuration](#update_bfd_configuration)
- [Remove BFD Configuration](#remove_bfd_configuration)
- [Enable or Disable BFD Configuration](#set_bfd_configuration_enabled)
- [List BFD Sessions](#list_bfd_sessions)

## list_bfd_configurations

**List BFD Configurations** · Risk: **read**

Lists all BFD timer-profile entries (`/routing bfd configuration`) — each entry binds min-rx/min-tx intervals and a detection multiplier to one or more interfaces in a VRF, controlling how fast BFD detects a link failure so routing protocols (OSPF/BGP) can tear down sessions far faster than their own hold timers. Requires RouterOS v7 with the routing package. To see live BFD neighbor state use `list_bfd_sessions`. Returns all entries with stable .id values on RouterOS 7.

No tool-specific parameters.

## add_bfd_configuration

**Add BFD Configuration** · Risk: **write**

Creates a BFD timer-profile entry (`/routing bfd configuration add`) that binds sub-second failure-detection parameters to interface, address or VRF matches. `interfaces` names the interface or interface-list where BFD runs; `min_rx`/`min_tx` set the desired minimum receive/transmit intervals (e.g. "200ms"); `multiplier` tells the neighbor how many missed packets declare this session down (detection time ≈ interval × multiplier). To view existing configurations use `list_bfd_configurations`; to see live session state use `list_bfd_sessions`. Returns the new entry's `.id`.

| Parameter      | Required | Definition                                                                                                                                                           |
| -------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`    | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `place_before` | No       | Insert before this stable .id and check the resulting order. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                       |
| `match_all`    | No       | Explicitly match all BFD sessions on RouterOS 7. Use without selectors or copy_from. `{"type":"boolean"}`                                                            |
| `address_list` | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `addresses`    | No       | Comma-separated IPv4 or IPv6 hosts or network prefixes with zero host bits. `{"type":"string"}`                                                                      |
| `keyring`      | No       | Keyring name on builds supporting BFD authentication (7.26 manual) `{"type":"string","minLength":1}`                                                                 |
| `interfaces`   | No       | Interface or interface-list name BFD runs on `{"type":"string","minLength":1}`                                                                                       |
| `vrf`          | No       | Match only this VRF. Omit for all VRFs. `{"type":"string","minLength":1}`                                                                                            |
| `min_rx`       | No       | Use 0..4294967295 whole microseconds in RouterOS duration syntax. `{"type":"string"}`                                                                                |
| `min_tx`       | No       | Use 0..4294967295 whole microseconds in RouterOS duration syntax. `{"type":"string"}`                                                                                |
| `multiplier`   | No       | Detection multiplier, e.g. 5 `{"type":"integer","minimum":1,"maximum":255}`                                                                                          |
| `forbid_bfd`   | No       | Forbid BFD on the matched interfaces `{"type":"boolean"}`                                                                                                            |
| `comment`      | No       | `{"type":"string"}`                                                                                                                                                  |
| `disabled`     | No       | `{"type":"boolean"}`                                                                                                                                                 |

## update_bfd_configuration

**Update BFD Configuration** · Risk: **write-idempotent**

Updates an existing BFD timer-profile entry (`/routing bfd configuration set`) by its `.id` (obtain from `list_bfd_configurations`). Adjusts `interfaces`, `vrf`, `min_rx`/`min_tx` intervals (e.g. "200ms"), `multiplier`, `comment`, or `disabled` state. To toggle enabled state only use `set_bfd_configuration_enabled`. Returns the updated entry's full detail.

| Parameter      | Required | Definition                                                                                                                                                                                                                                                   |
| -------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `address_list` | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `addresses`    | No       | Comma-separated IPv4 or IPv6 hosts or network prefixes with zero host bits. `{"type":"string"}`                                                                                                                                                              |
| `keyring`      | No       | Keyring name on builds supporting BFD authentication (7.26 manual) `{"type":"string","minLength":1}`                                                                                                                                                         |
| `unset`        | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |
| `config_id`    | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                                                                                                                                                            |
| `interfaces`   | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `vrf`          | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `min_rx`       | No       | Use 0..4294967295 whole microseconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                                                                                        |
| `min_tx`       | No       | Use 0..4294967295 whole microseconds in RouterOS duration syntax. `{"type":"string"}`                                                                                                                                                                        |
| `multiplier`   | No       | `{"type":"integer","minimum":1,"maximum":255}`                                                                                                                                                                                                               |
| `forbid_bfd`   | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `comment`      | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`     | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |

## remove_bfd_configuration

**Remove BFD Configuration** · Risk: **destructive**

Permanently removes a BFD timer-profile entry (`/routing bfd configuration remove`) by its `.id` (obtain from `list_bfd_configurations`). Any BFD sessions driven by this configuration will stop. To suspend BFD without deleting the configuration use `set_bfd_configuration_enabled`.

| Parameter   | Required | Definition                                                                        |
| ----------- | -------- | --------------------------------------------------------------------------------- |
| `config_id` | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |

## set_bfd_configuration_enabled

**Enable or Disable BFD Configuration** · Risk: **write-idempotent**

Enables or disables a BFD configuration entry (`/routing bfd configuration set ... disabled=yes/no`) by its `.id` (obtain from `list_bfd_configurations`). Use this to suspend BFD on specific interfaces without removing the configuration. To change timer parameters use `update_bfd_configuration`; to delete the entry permanently use `remove_bfd_configuration`.

| Parameter   | Required | Definition                                                                        |
| ----------- | -------- | --------------------------------------------------------------------------------- |
| `config_id` | Yes      | Stable .id from a fresh listing `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `enabled`   | Yes      | `{"type":"boolean"}`                                                              |

## list_bfd_sessions

**List BFD Sessions** · Risk: **read**

Lists live BFD neighbor sessions (`/routing bfd session print detail`) — shows each peer's state (up/down), local/remote discriminators, and negotiated rx/tx intervals. Read-only runtime state; use it to verify BFD is actually up before relying on fast failover for OSPF/BGP. Filter to only up sessions with `up_only=true`. To manage the timer-profile entries that drive these sessions use `list_bfd_configurations`.

| Parameter | Required | Definition                                                           |
| --------- | -------- | -------------------------------------------------------------------- |
| `up_only` | No       | Show only sessions currently up `{"default":false,"type":"boolean"}` |
