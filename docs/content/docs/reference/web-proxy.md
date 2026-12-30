---
title: "Web Proxy"
description: "HTTP/HTTPS CONNECT proxy settings, live status and ordered access rules (`/ip proxy`)."
---

## Tools

- [Get Web Proxy Settings](#get_web_proxy)
- [Update Web Proxy Settings](#update_web_proxy)
- [Monitor Web Proxy](#monitor_web_proxy)
- [List Web Proxy Access Rules](#list_web_proxy_access_rules)
- [Add Web Proxy Access Rule](#add_web_proxy_access_rule)
- [Remove Web Proxy Access Rule](#remove_web_proxy_access_rule)
- [Move Web Proxy Access Rule](#move_web_proxy_access_rule)

## get_web_proxy

**Get Web Proxy Settings** · Risk: **read**

Read RouterOS `/ip proxy` settings, including enabled, port, outgoing source and cache.

No tool-specific parameters.

## update_web_proxy

**Update Web Proxy Settings** · Risk: **dangerous**

Configure RouterOS `/ip proxy`. Enabling a listener does not restrict who may connect: configure IPv4/IPv6 input firewall rules and inspect web proxy access rules first. The outgoing src_address can select existing source-based policy routing; verify the route and NAT separately.

| Parameter                | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cache_administrator`    | No       | Use an empty string to clear the administrator. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `cache_path`             | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `max_fresh_time`         | No       | Maximum freshness in whole seconds or RouterOS duration, e.g. 1d. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `always_from_cache`      | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `cache_on_disk`          | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `serialize_connections`  | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `parent_proxy`           | No       | `{"anyOf":[{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"}]}` |
| `parent_proxy_port`      | No       | `{"type":"integer","minimum":0,"maximum":65535}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `cache_hit_dscp`         | No       | `{"type":"integer","minimum":0,"maximum":63}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `max_cache_object_size`  | No       | Largest cacheable object in KiB, from 1 to 4294967295. `{"anyOf":[{"type":"integer","minimum":1,"maximum":4294967295},{"type":"string","maxLength":64}]}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `max_client_connections` | No       | `{"type":"integer","minimum":1,"maximum":4294967295}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `max_server_connections` | No       | `{"type":"integer","minimum":1,"maximum":4294967295}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `enabled`                | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `port`                   | No       | `{"anyOf":[{"type":"integer","minimum":1,"maximum":65535},{"type":"string","pattern":"^\\d+(,\\d+)*$"}]}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src_address`            | No       | `{"anyOf":[{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"}]}` |
| `anonymous`              | No       | `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `max_cache_size`         | No       | Cache limit in KiB. 0 means none and 4294967295 means unlimited. `{"anyOf":[{"type":"string","enum":["none","unlimited"]},{"anyOf":[{"type":"integer","minimum":0,"maximum":4294967295},{"type":"string","maxLength":64}]}]}`                                                                                                                                                                                                                                                                                                                                                                                                                |
| `confirm_firewall_ready` | No       | Required when enabling: IPv4 and IPv6 input firewall access has been verified. `{"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `reason`                 | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

## monitor_web_proxy

**Monitor Web Proxy** · Risk: **read**

Read /ip proxy monitor once or sample for up to 5s with duration. Select counters with proplist or request one JSON object using as_value.

| Parameter               | Required | Definition                                                                                                                                                                                                                                                    |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `once`                  | No       | Single snapshot by default. For repeated sampling omit once or use false and supply duration. `{"type":"boolean"}`                                                                                                                                            |
| `duration`              | No       | Read samples for 20ms through 5s. At most 25 intervals. `{"type":"string","maxLength":32}`                                                                                                                                                                    |
| `interval`              | No       | Sampling interval from 20ms to 5s with duration. Defaults to 1s. `{"type":"string","maxLength":32}`                                                                                                                                                           |
| `freeze_frame_interval` | No       | Display refresh from 20ms to 30s. `{"type":"string","maxLength":32}`                                                                                                                                                                                          |
| `without_paging`        | No       | Disable paging in the RouterOS console. `{"type":"boolean"}`                                                                                                                                                                                                  |
| `proplist`              | No       | `{"minItems":1,"maxItems":11,"type":"array","items":{"type":"string","enum":["status","uptime","client-connections","server-connections","requests","hits","cache-used","total-ram-used","received-from-servers","sent-to-clients","hits-sent-to-clients"]}}` |
| `as_value`              | No       | Serialize the RouterOS sample as JSON. `{"default":false,"type":"boolean"}`                                                                                                                                                                                   |

## list_web_proxy_access_rules

**List Web Proxy Access Rules** · Risk: **read**

Read ordered `/ip proxy access` rules and their `.id`s. An unmatched request is allowed by RouterOS; use firewall input rules to control source address lists.

No tool-specific parameters.

## add_web_proxy_access_rule

**Add Web Proxy Access Rule** · Risk: **write**

Add an ordered `/ip proxy access` rule. Supply action_data for redirect and url-append. Use disabled=true to stage a rule. For place_before, supply an existing `.id` or zero-based row. Use dst_address to block private targets and review client sources in the firewall.

| Parameter      | Required | Definition                                                                                                                                                                                                       |
| -------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `action`       | Yes      | `{"type":"string","enum":["allow","deny","redirect","url-append"]}`                                                                                                                                              |
| `action_data`  | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                |
| `dst_host`     | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                |
| `path`         | No       | `{"type":"string","minLength":1}`                                                                                                                                                                                |
| `method`       | No       | Use a documented HTTP method such as GET or !CONNECT. `{"type":"string","pattern":"^!?(GET\|HEAD\|POST\|PUT\|CONNECT\|OPTIONS\|DELETE\|TRACE)$"}`                                                                |
| `dst_port`     | No       | Use ports or ranges such as 80,8000-8100. Prefix the whole list with ! to invert. Zero alone clears the match, use unset instead. `{"anyOf":[{"type":"integer","minimum":1,"maximum":65535},{"type":"string"}]}` |
| `local_port`   | No       | Use 1..65535 with optional ! inversion. To remove this condition use unset. `{"anyOf":[{"type":"integer","minimum":1,"maximum":65535},{"type":"string"}]}`                                                       |
| `disabled`     | No       | `{"type":"boolean"}`                                                                                                                                                                                             |
| `copy_from`    | No       | Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying. `{"type":"string","pattern":"^\\*[0-9a-fA-F]+$"}`                                             |
| `src_address`  | No       | `{"type":"string"}`                                                                                                                                                                                              |
| `dst_address`  | No       | `{"type":"string"}`                                                                                                                                                                                              |
| `comment`      | No       | `{"type":"string"}`                                                                                                                                                                                              |
| `place_before` | No       | `{"type":"string"}`                                                                                                                                                                                              |

## remove_web_proxy_access_rule

**Remove Web Proxy Access Rule** · Risk: **destructive**

Remove one `/ip proxy access` rule by `.id` or zero-based row, after inspecting the ordered list.

| Parameter | Required | Definition          |
| --------- | -------- | ------------------- |
| `rule_id` | Yes      | `{"type":"string"}` |

## move_web_proxy_access_rule

**Move Web Proxy Access Rule** · Risk: **write-idempotent**

Move one `/ip proxy access` rule before the item at a zero-based destination position; reads back the resulting order.

| Parameter     | Required | Definition                                                  |
| ------------- | -------- | ----------------------------------------------------------- |
| `rule_id`     | Yes      | `{"type":"string"}`                                         |
| `destination` | Yes      | `{"type":"integer","minimum":0,"maximum":9007199254740991}` |
