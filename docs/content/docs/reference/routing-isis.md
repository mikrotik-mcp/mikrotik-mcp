---
title: "Routing — IS-IS & Stats"
description: "IS-IS routing instances, interface templates, neighbors, LSPs, and routing engine stats (`/routing isis`, `/routing stats`)."
---

## Tools

- [List IS-IS Instances, Templates, Neighbors & LSPs](#list_isis_instances)
- [Create IS-IS Instance](#create_isis_instance)
- [Update IS-IS Instance](#update_isis_instance)
- [Remove IS-IS Instance](#remove_isis_instance)
- [Add IS-IS Interface Template](#add_isis_interface_template)
- [Read a RouterOS routing discourse](#get_routing_discourse)
- [Get Routing Engine Statistics](#get_routing_stats)

## list_isis_instances

**List IS-IS Instances, Templates, Neighbors & LSPs** · Risk: **read**

Inspects RouterOS v7 IS-IS routing instances (`/routing isis instance print detail`), interface templates, neighbors, and optionally LSP database.

| Parameter     | Required | Definition                                                                |
| ------------- | -------- | ------------------------------------------------------------------------- |
| `include_lsp` | No       | Also print `/routing isis lsp print` `{"default":false,"type":"boolean"}` |

## create_isis_instance

**Create IS-IS Instance** · Risk: **write**

Creates a RouterOS v7 IS-IS routing instance (`/routing isis instance add`) with `system_id` and `areas` (NET/area IDs).

| Parameter                 | Required | Definition                                                                                                                                                           |
| ------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copy_from`               | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}` |
| `areas_max`               | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                 |
| `in_filter_chain`         | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `metric_type`             | No       | `{"type":"string","enum":["old","wide","both"]}`                                                                                                                     |
| `l1_redistribute`         | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `l1_out_filter_select`    | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `l1_out_filter_chain`     | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `l1_originate_default`    | No       | `{"type":"string","enum":["never","always","if-installed"]}`                                                                                                         |
| `l1_lsp_max_size`         | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                 |
| `l1_lsp_max_age`          | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                 |
| `l1_lsp_update_interval`  | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                 |
| `l1_lsp_refresh_interval` | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                 |
| `l2_redistribute`         | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `l2_out_filter_select`    | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `l2_out_filter_chain`     | No       | `{"type":"string","minLength":1}`                                                                                                                                    |
| `l2_originate_default`    | No       | `{"type":"string","enum":["never","always","if-installed"]}`                                                                                                         |
| `l2_lsp_max_size`         | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                 |
| `l2_lsp_max_age`          | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                 |
| `l2_lsp_update_interval`  | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                 |
| `l2_lsp_refresh_interval` | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                 |
| `name`                    | Yes      | `{"type":"string"}`                                                                                                                                                  |
| `system_id`               | Yes      | 6-byte IS-IS system ID, e.g. '1921.6800.1001' `{"type":"string"}`                                                                                                    |
| `areas`                   | Yes      | Comma-separated area IDs, e.g. '49.0001' `{"type":"string"}`                                                                                                         |
| `af`                      | No       | Address families, e.g. 'ip,ipv6' `{"type":"string"}`                                                                                                                 |
| `l1_l2_type`              | No       | Unsupported on instances. Set levels on add_isis_interface_template. `{"type":"string","enum":["l1","l2","l1-l2"]}`                                                  |
| `vrf`                     | No       | `{"type":"string"}`                                                                                                                                                  |
| `comment`                 | No       | `{"type":"string"}`                                                                                                                                                  |
| `disabled`                | No       | `{"type":"boolean"}`                                                                                                                                                 |

## update_isis_instance

**Update IS-IS Instance** · Risk: **write-idempotent**

Updates an IS-IS instance (`/routing isis instance set [find name=...]`). Supports `unset`.

| Parameter                 | Required | Definition                                                                                                                                                                                                                                                   |
| ------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `areas_max`               | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                                                                         |
| `in_filter_chain`         | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `metric_type`             | No       | `{"type":"string","enum":["old","wide","both"]}`                                                                                                                                                                                                             |
| `l1_redistribute`         | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `l1_out_filter_select`    | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `l1_out_filter_chain`     | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `l1_originate_default`    | No       | `{"type":"string","enum":["never","always","if-installed"]}`                                                                                                                                                                                                 |
| `l1_lsp_max_size`         | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                                                                         |
| `l1_lsp_max_age`          | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                                                                         |
| `l1_lsp_update_interval`  | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                                                                         |
| `l1_lsp_refresh_interval` | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                                                                         |
| `l2_redistribute`         | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `l2_out_filter_select`    | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `l2_out_filter_chain`     | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `l2_originate_default`    | No       | `{"type":"string","enum":["never","always","if-installed"]}`                                                                                                                                                                                                 |
| `l2_lsp_max_size`         | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                                                                         |
| `l2_lsp_max_age`          | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                                                                         |
| `l2_lsp_update_interval`  | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                                                                         |
| `l2_lsp_refresh_interval` | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                                                                         |
| `name`                    | Yes      | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `vrf`                     | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                            |
| `new_name`                | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `system_id`               | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `areas`                   | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `af`                      | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `comment`                 | No       | `{"type":"string"}`                                                                                                                                                                                                                                          |
| `disabled`                | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                         |
| `unset`                   | No       | Properties to UNSET (RouterOS `!prop`), so they no longer apply — e.g. ['dst-address'] removes the destination-address match. snake_case or kebab-case. Not for setting a value. `{"type":"array","items":{"type":"string","pattern":"^[a-z][a-z0-9_-]*$"}}` |

## remove_isis_instance

**Remove IS-IS Instance** · Risk: **destructive**

Deletes an IS-IS instance (`/routing isis instance remove [find name=...]`).

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `name`    | Yes      | `{"type":"string"}` |

## add_isis_interface_template

**Add IS-IS Interface Template** · Risk: **write**

Adds an interface template to an IS-IS instance (`/routing isis interface-template add`).

| Parameter                    | Required | Definition                                                                                                                                                                                            |
| ---------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `instance`                   | Yes      | IS-IS instance name `{"type":"string"}`                                                                                                                                                               |
| `interfaces`                 | Yes      | Comma-separated interface names `{"type":"string"}`                                                                                                                                                   |
| `levels`                     | Yes      | `{"type":"string","enum":["l1","l2","l1,l2"]}`                                                                                                                                                        |
| `passive`                    | No       | `{"type":"boolean"}`                                                                                                                                                                                  |
| `ptp`                        | No       | `{"type":"boolean"}`                                                                                                                                                                                  |
| `ptp_hello_multiplier`       | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                  |
| `ptp_l1_csnp_interval`       | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                  |
| `ptp_l1_psnp_interval`       | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                  |
| `ptp_l1_metric`              | No       | `{"type":"integer","minimum":0,"maximum":16777215}`                                                                                                                                                   |
| `ptp_l2_csnp_interval`       | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                  |
| `ptp_l2_psnp_interval`       | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                  |
| `ptp_l2_metric`              | No       | `{"type":"integer","minimum":0,"maximum":16777215}`                                                                                                                                                   |
| `bcast_l1_hello_interval_dr` | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                  |
| `bcast_l1_hello_multiplier`  | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                  |
| `bcast_l1_priority`          | No       | `{"type":"integer","minimum":0,"maximum":127}`                                                                                                                                                        |
| `bcast_l1_csnp_interval`     | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                  |
| `bcast_l1_psnp_interval`     | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                  |
| `bcast_l1_metric`            | No       | `{"type":"integer","minimum":0,"maximum":16777215}`                                                                                                                                                   |
| `bcast_l2_hello_interval_dr` | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                  |
| `bcast_l2_hello_multiplier`  | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                  |
| `bcast_l2_priority`          | No       | `{"type":"integer","minimum":0,"maximum":127}`                                                                                                                                                        |
| `bcast_l2_csnp_interval`     | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                  |
| `bcast_l2_psnp_interval`     | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                  |
| `bcast_l2_metric`            | No       | `{"type":"integer","minimum":0,"maximum":16777215}`                                                                                                                                                   |
| `ptp_hello_3way`             | No       | `{"type":"boolean"}`                                                                                                                                                                                  |
| `place_before`               | No       | Stable ID of a template in this instance. Unsupported on RouterOS 7.25.3, which always appends. `{"type":"string","pattern":"^\\*[0-9A-Fa-f]+$"}`                                                     |
| `bcast_l1_hello_interval`    | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                  |
| `bcast_l2_hello_interval`    | No       | `{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991}`                                                                                                                                  |
| `hello_interval`             | No       | Hello interval in seconds for the selected levels or point-to-point link `{"anyOf":[{"type":"integer","exclusiveMinimum":0,"maximum":9007199254740991},{"type":"string","pattern":"^[1-9]\\d*s?$"}]}` |
| `comment`                    | No       | `{"type":"string"}`                                                                                                                                                                                   |
| `copy_from`                  | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                  |
| `disabled`                   | No       | `{"type":"boolean"}`                                                                                                                                                                                  |

## get_routing_discourse

**Read a RouterOS routing discourse** · Risk: **read**

Request /routing discourse for a single IPv4 or IPv6 destination or prefix. Only use select and chain names supported by this router. Output is limited to 8192 characters.

| Parameter | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dsts`    | Yes      | `{"anyOf":[{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"},{"type":"string","format":"cidrv4","pattern":"^((25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\/([0-9]\|[1-2][0-9]\|3[0-2])$"},{"type":"string","format":"cidrv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))\\/(12[0-8]\|1[01][0-9]\|[1-9]?[0-9])$"}]}` |
| `select`  | No       | `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `chain`   | No       | `{"type":"string","minLength":1,"maxLength":128}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `raw`     | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

## get_routing_stats

**Get Routing Engine Statistics** · Risk: **read**

Reads RouterOS v7 routing engine statistics (`/routing stats origin print` and `/routing stats process print`) — route counts per protocol origin and routing process CPU/memory.

No tool-specific parameters.
