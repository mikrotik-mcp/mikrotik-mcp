---
title: "IP Services"
description: "Management service ports — ssh/www/api/telnet (`/ip service`)."
---

## Tools

- [Get RouterOS Webserver Modules](#get_webserver_settings)
- [Update RouterOS Webserver Modules](#update_webserver_settings)
- [Add HTTPS Reverse Proxy SNI Record](#add_reverse_proxy_record)
- [Inspect bridge ports and management service restrictions](#inspect_management_access)
- [List HTTPS Reverse Proxy SNI Records](#list_reverse_proxy_records)
- [List IP Management Services](#list_ip_services)
- [Get IP Management Service Details](#get_ip_service)
- [Configure IP Management Service](#set_ip_service)
- [Enable IP Management Service](#enable_ip_service)
- [Disable IP Management Service](#disable_ip_service)

## get_webserver_settings

**Get RouterOS Webserver Modules** · Risk: **read**

Read the supported /ip service webserver modules for plain HTTP and HTTPS independently of parent listeners. Missing settings are unavailable.

No tool-specific parameters.

## update_webserver_settings

**Update RouterOS Webserver Modules** · Risk: **dangerous**

Change selected /ip service webserver modules only. Disabling WebFig or REST can cut access. Enabling plain HTTP can expose management traffic. Verify alternate access first. Does not change listener settings.

| Parameter        | Required | Definition                                                                                                                                                                                                                                                                                                                                            |
| ---------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `settings`       | Yes      | One or more module names from get_webserver_settings mapped to enabled booleans. `{"type":"object","propertyNames":{"type":"string","enum":["index-plain","webfig-plain","graphs-plain","rest-plain","crl-plain","scep-plain","acme-plain","index-secure","webfig-secure","graphs-secure","rest-secure"]},"additionalProperties":{"type":"boolean"}}` |
| `confirm_access` | Yes      | Confirm alternate access and intended exposure. `{"type":"boolean","const":true}`                                                                                                                                                                                                                                                                     |
| `reason`         | Yes      | Your rationale for performing this high-impact action — explain in one concise sentence why this operation is necessary. Logged for audit and accountability. `{"type":"string"}`                                                                                                                                                                     |

## add_reverse_proxy_record

**Add HTTPS Reverse Proxy SNI Record** · Risk: **write**

Add one /ip reverse-proxy SNI record for an exact DNS host, IP backend and certificate name. Defaults to disabled. Enabling may expose the backend through an existing listener. No listener changes.

| Parameter     | Required | Definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sni`         | Yes      | `{"type":"string","minLength":1,"maxLength":253,"format":"hostname","pattern":"^(?=.{1,253}\\.?$)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\\.[a-zA-Z0-9](?:[-0-9a-zA-Z]{0,61}[0-9a-zA-Z])?)*\\.?$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `ip_address`  | Yes      | `{"anyOf":[{"type":"string","format":"ipv4","pattern":"^(?:(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])\\.){3}(?:25[0-5]\|2[0-4][0-9]\|1[0-9][0-9]\|[1-9][0-9]\|[0-9])$"},{"type":"string","format":"ipv6","pattern":"^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,7}:\|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}\|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}\|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}\|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}\|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}\|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})\|:((:[0-9a-fA-F]{1,4}){1,7}\|:))$"}]}` |
| `port`        | Yes      | `{"type":"integer","minimum":1,"maximum":65535}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `certificate` | Yes      | Installed certificate name or none. `{"type":"string","minLength":1,"maxLength":255,"pattern":"^[^\\p{C}]+$"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `disabled`    | No       | `{"default":true,"type":"boolean"}`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

## inspect_management_access

**Inspect bridge ports and management service restrictions** · Risk: **read**

Read one bridge, its ports, global bridge firewall settings and one static IP service. Use preflight_management_access to evaluate proposed reachability. Preview create_bridge_filter_rule, create_filter_rule, create_nat_rule, create_mangle_rule or set_ip_service with preview=true. Keep each returned stable ID for removal in the same table.

| Parameter | Required | Definition                        |
| --------- | -------- | --------------------------------- |
| `bridge`  | Yes      | `{"type":"string","minLength":1}` |
| `service` | Yes      | `{"type":"string","minLength":1}` |

## list_reverse_proxy_records

**List HTTPS Reverse Proxy SNI Records** · Risk: **read**

Inventory the selected router's /ip/reverse-proxy SNI records. Set disabled=false to select enabled records or true for disabled records. Use count_only=true to return just the filtered count. Otherwise return up to 50 records per page with stable ID, SNI and disabled state. Use include_backend to include ip-address, port and certificate. Comments are omitted. Use list_ip_services separately for listener state.

| Parameter         | Required | Definition                                                                                        |
| ----------------- | -------- | ------------------------------------------------------------------------------------------------- |
| `disabled`        | No       | Select only disabled or only enabled SNI records. Omit for all. `{"type":"boolean"}`              |
| `count_only`      | No       | Read only the number of matching records. `{"type":"boolean"}`                                    |
| `include_backend` | No       | Include backend IP, port and certificate reference. `{"type":"boolean"}`                          |
| `offset`          | No       | Start of the 50-record page. Defaults to zero. `{"type":"integer","minimum":0,"maximum":1000000}` |

## list_ip_services

**List IP Management Services** · Risk: **read**

Lists all built-in router management services (`/ip service`) — telnet, ftp, www, ssh, www-ssl, api, api-ssl, winbox — with their port, allowed source subnets, certificate, and enabled/disabled state. Use this to audit which management protocols are exposed before hardening. Returns `/ip service print detail` including the configured max-sessions ceiling. For a single service's detail use `get_ip_service`.

| Parameter     | Required | Definition                                                                     |
| ------------- | -------- | ------------------------------------------------------------------------------ |
| `show_ids`    | No       | Include the stable .id used by reset_routeros_properties. `{"type":"boolean"}` |
| `static_only` | No       | Exclude dynamic listeners and client connections. `{"type":"boolean"}`         |

## get_ip_service

**Get IP Management Service Details** · Risk: **read**

Retrieves full detail for a single router management service (`/ip service print detail`) — port, allowed source subnets, TLS certificate, and enabled/disabled state. Accepts a service name such as `ssh`, `www`, `winbox`, `api`, `api-ssl`, `telnet`, `ftp`, or `www-ssl`. To view all services at once use `list_ip_services`; to change the service use `set_ip_service`.

| Parameter     | Required | Definition                                                                     |
| ------------- | -------- | ------------------------------------------------------------------------------ |
| `show_ids`    | No       | Include the stable .id used by reset_routeros_properties. `{"type":"boolean"}` |
| `static_only` | No       | Exclude dynamic listeners and client connections. `{"type":"boolean"}`         |
| `name`        | Yes      | Service name, e.g. 'ssh', 'www', 'winbox' `{"type":"string"}`                  |

## set_ip_service

**Configure IP Management Service** · Risk: **write-idempotent**

Updates one or more attributes of a router management service (`/ip service set`) — port number, allowed source subnets (`address`, comma-separated CIDRs), TLS certificate name, or enabled/disabled state (`disabled: true/false`). Accepts a service name such as `ssh`, `winbox`, `api`, or `api-ssl`. Note: two services cannot share a port — if the chosen port is already used by another service the device rejects it (list_ip_services shows current ports). To toggle only the enabled state use `enable_ip_service` or `disable_ip_service` instead. Returns updated service detail on success.

| Parameter            | Required | Definition                                                                                                                                                              |
| -------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `preview`            | No       | Show the exact service edit without applying it `{"type":"boolean"}`                                                                                                    |
| `clear_address`      | No       | Explicitly clear address restrictions. This allows all sources permitted by the firewall. `{"type":"boolean"}`                                                          |
| `max_sessions`       | No       | Concurrent service sessions, 1..1000. `{"type":"integer","minimum":1,"maximum":1000}`                                                                                   |
| `tls_version`        | No       | `{"type":"string","enum":["any","only-1.2","only-1.3","min-1.2","min-1.3"]}`                                                                                            |
| `available_from`     | No       | Allowed source prefixes on devices supporting available-from. For older devices use address. To clear restrictions use clear_address. `{"type":"string","minLength":1}` |
| `confirm_ssh_change` | No       | Review the current SSH service and confirm alternate management access before changing its port, source restrictions, VRF or enabled state. `{"type":"boolean"}`        |
| `name`               | Yes      | Service name to update, e.g. 'ssh' `{"type":"string"}`                                                                                                                  |
| `port`               | No       | Listening port `{"type":"integer","minimum":1,"maximum":65535}`                                                                                                         |
| `address`            | No       | Allowed source subnets, comma-separated. Alias of available_from on 7.26. To remove the restriction use clear_address. `{"type":"string","minLength":1}`                |
| `disabled`           | No       | Disable (true) or enable (false) the service `{"type":"boolean"}`                                                                                                       |
| `certificate`        | No       | Certificate name (for TLS services) `{"type":"string"}`                                                                                                                 |
| `vrf`                | No       | VRF the service is bound to (default 'main') `{"type":"string"}`                                                                                                        |

## enable_ip_service

**Enable IP Management Service** · Risk: **write-idempotent**

Enables a previously disabled router management service (`/ip service enable`). Accepts a service name such as `ssh`, `winbox`, or `api`. To also change the port, source address filter, or certificate use `set_ip_service` instead; to disable a service use `disable_ip_service`.

| Parameter | Required | Definition                                             |
| --------- | -------- | ------------------------------------------------------ |
| `name`    | Yes      | Service name to enable, e.g. 'ssh' `{"type":"string"}` |

## disable_ip_service

**Disable IP Management Service** · Risk: **write-idempotent**

Disables a router management service (`/ip service disable`) — use this to harden the router by turning off insecure or unused protocols such as `telnet`, `ftp`, or `www`. Accepts a service name. To also change the port, source address filter, or certificate use `set_ip_service` instead; to re-enable a service use `enable_ip_service`.

| Parameter | Required | Definition                                                 |
| --------- | -------- | ---------------------------------------------------------- |
| `name`    | Yes      | Service name to disable, e.g. 'telnet' `{"type":"string"}` |
