---
title: "Choose a RouterOS tool"
description: "Find a dedicated operation from a CLI path, read bounded tables and verify scoped changes."
---

Start with `find_tools`. Enter a single RouterOS path such as `/interface bridge monitor` or `/ip/firewall/filter/print`. Leave out argument values, URLs and credentials. Use `describe_tool` to check the selected tool's input schema, then `invoke_tool` to run it. Discovery ranks available tools and does not execute the command.

## Check a command on the connected router

Use `audit_routeros_coverage` with `{"menus":["/task","/quit","/ip/address/add"],"snapshot_id":"lab"}`. It reads the [console command tree](https://manual.mikrotik.com/docs/cli-reference/console/inspect/) without executing the listed commands. Use complete names. A menu lists its direct commands. Use `/` for top-level commands. The tool checks explicit requests first and makes up to 32 inspect calls. Retry paths in `unknown` individually.

Check each tool's `fixed_arguments` in the audit and comparison results. These are CLI arguments whose values the tool controls. For example, `test_local_generator_fixture` fixes the sample size and port on the isolated bench. The template copy tools accept `source_id` for `copy-from` and fix the port and comment. A matching path alone does not establish support for arbitrary settings. Use `describe_tool` for actual inputs and limits.

Pass the returned snapshot to `diff_routeros_capabilities` as `before` or `after`. Its `menus` filter accepts command paths, menu prefixes and `/` for top-level commands. When a snapshot marks a command with `arguments_unknown`, the comparison lists it under `unknown_arguments` and skips argument differences for that command.

For `/task/next` and `/quit`, follow `interactive_shell` in the matching dashboard Shell pane. **Next task** sends Ctrl+T. Press B to return to the prompt. **Prepare quit** types `/quit` at an empty prompt. Press Enter to close that session. For MCP, use [Shell controls](./terminal#interactive-shell) to issue a one-time token. Call `control_routeros_shell` on the same device with a brief `reason`, that `token` and `command` set to `/task next` or `/quit`. The latter sends Enter and closes the selected session.

For the interactive clients, use `describe_routeros_fields` with `{"menu":"/system","operation":"telnet"}` for `address`, `port` and `vrf`, or `{"menu":"/tool","operation":"mac-telnet"}` for `host` and `interface`. Add `"live":true` to check the source router's command tree without opening a connection to a target. Follow `interactive_shell` in the [Shell pane](./terminal#interactive-shell). To launch a client, approve the destination in **Shell controls**. Use `control_routeros_shell` with that token, a reason, the matching command (`/system telnet` or `/tool mac-telnet`) and the exact fields approved in the pane. Never send credentials to MCP. Selecting a MAC Telnet interface requires [RouterOS 7.22](https://forum.mikrotik.com/t/v7-22-stable-is-released/269092) or later on the source. A blank interface sends connection attempts on all interfaces.

## Inspect syntax and completions

Use `inspect_routeros_command` to read [RouterOS console help](https://manual.mikrotik.com/docs/developer-guides/scripting/console-inspect/) without executing a command. Both `self` and `child` return the addressed node and its children. The default `child` request returns a table. Other requests default to structured rows. Set `as_value` to select the format explicitly. Text can omit columns on wide tables.

For built-in help, pass a path alone with `request="syntax"`. The following request reads the definition of the address argument.

```json
{
  "path": "ip,address,add,address",
  "request": "syntax",
  "proplist": ["symbol", "symbol-type", "text"]
}
```

For completions, try `{"path":"ip,address","request":"completion,highlight","input":"pr"}`. Keep trailing spaces when asking about the next argument. Omit scripts, credentials and argument values. A path is case-sensitive and may end in a dotted argument such as `local.role`.

Use `describe_routeros_fields` with `menu="/console"` and `operation="inspect"` for all 14 output fields. Only fields applicable to each row are populated. Include `type` when combining requests. The MCP response provides native numbers, booleans and highlight arrays in `structuredContent.rows`. Use `without_paging` to control console paging.

## Read a supported table

### Discover readable fields

Use `describe_routeros_fields` with `operation="print"` for a list of names to pass in `fields`, or `operation="get"` for one `value_name`. The response identifies the reader in `read.tool`. The default lookup is offline and spans supported releases. Add `field` to check one exact name, including capital letters, dots or spaces.

```json
{
  "menu": "/interface/wifi/steering",
  "operation": "print",
  "field": "transition-threshold",
  "live": true
}
```

With `live=true`, the tool asks [console inspect](https://manual.mikrotik.com/docs/cli-reference/console/inspect/) for suggestions without fetching rows or settings. Table prints use `print proplist=`. Singletons such as `/system/clock` use `get value-name=` for both operations because the reader selects fields from the print result on the router. The response identifies this source in `completion`. An `advertised` value of `false` means the console omitted this name. Some unlisted columns still work. A field marked `status_only` returns a boolean with a stable row ID.

In `find_tools`, leave the value empty to discover choices, for example `/ip arp print proplist=` or `/system clock get value-name=`. Supply a complete list or name to find the reader.

### Comparing durations in tables

In `read_routeros_table`, use `where` or `filters` to compare durations before counting and paging.
For example, `{"menu":"/ip/dns/static","fields":["name","ttl"],"where":"ttl=24h"}`
matches a [DNS TTL](https://manual.mikrotik.com/docs/cli-reference/ip/dns/static/) of `1d`.
Use `start-time=09:15` for a scheduler clock or `start-time=startup` for boot entries.

A missing [PPP session timeout](https://manual.mikrotik.com/docs/cli-reference/ppp/profile/)
and named settings such as IPv6 ND `unspecified` stay outside numeric ranges.
Use the name to match one of those settings. Patterns (`~`) still match text.

For a [simple queue](https://manual.mikrotik.com/docs/cli-reference/queue/simple/),
`burst-time=60s/120s` matches `1m/2m` in upload/download order.
Both directions must satisfy a range comparison. Use `!=` to find pairs where either direction differs.
Use `total-burst-time` for the single combined timer.

### Table ordering and grouping

[RouterOS 7.24](https://forum.mikrotik.com/t/7-24-stable-is-released/272381/1) added native `order-by`.
Use `order_scope="table"` to sort all matches before paging. On older releases, omit
`order_scope` and include the sort columns in `fields` to sort each page independently.
For a global ranking on older releases, read all matching pages and sort the combined rows.
[RouterOS 7.17](https://forum.mikrotik.com/t/v7-17-2-stable-is-released/181257/1)
added `group-by`. Use `group_by` with `count_only` or `ids_only`.

### IoT measurements and filters

Use `read_routeros_table` for existing records. For example, read the [Bluetooth advertisement table](https://manual.mikrotik.com/docs/cli-reference/iot/bluetooth/scanners/advertisements/) for signals stronger than −40 dBm.

```json
{
  "menu": "/iot/bluetooth/scanners/advertisements",
  "fields": ["time", "rssi", "length", "address-type"],
  "where": "rssi > -40"
}
```

- For [peripheral devices](https://manual.mikrotik.com/docs/cli-reference/iot/bluetooth/peripheral-devices/), select `mtik-battery`, `mtik-temperature`, `mtik-acc-x`, `eddy-temperature` or `eddy-uptime` when the tag supplies them. The table preserves native RouterOS values. For a supplied advertisement with explicit unit conversion use `decode_bluetooth_sensor_sample`. Tag keys and raw advertisement data are excluded from table reads.
- For [LoRa traffic](https://manual.mikrotik.com/docs/cli-reference/iot/lora/traffic/), select `freqhz`, `datarate`, `rssi`, `snr` or `crc`. Read `joineui` and `netid` on `/iot/lora/servers` to see the filter names. Use `joineuis` on `/iot/lora/joineui` and `netids` on `/iot/lora/netid` for the ranges. Packet contents are excluded.
- To check the [MQTT broker](https://manual.mikrotik.com/docs/cli-reference/iot/mqtt/brokers/) concurrency limit, use `menu="/iot/mqtt/brokers"`, `item_name` and `value_name="parallel-scripts-limit"`. This returns the limit without reading message bodies.

On CHR 7.17.2, omit Bluetooth scanner and advertiser PHY options, advertiser and advertisement `legacy`, LoRa filter `type` and MQTT last-will fields. For broker copies and resets the tool checks the live arguments before using the older syntax. Password checks still apply. CHR 7.25.3 and 7.26rc4 also support the newer fields. The IoT package alone does not supply radio measurements.

### App and container resources

Select `fields=["name","custom","from-app-store","cpu-usage","memory-current","swap-current","app-size","data-size"]` on `/app` with `read_routeros_table`. [RouterOS Apps](https://manual.mikrotik.com/docs/containers/apps/) can also report the category, default network, required mounts and hardware. A disabled app may have no live measurements. An empty reading does not establish zero usage. Use `check-update-result` on 7.26 or later.

For [containers](https://manual.mikrotik.com/docs/cli-reference/container/), check the installed package and RouterOS version before choosing columns.

- CHR 7.17.2 exposes `status`, `envlist` and `mounts`. For `/container/envs` and `/container/mounts` select `name` for the group. `list_containers` accepts `flag_filter="running"` or `"stopped"` and translates those to status comparisons. For other states use a regular expression such as `status_filter="^extracting$"`.
- On 7.25.3 and 7.26rc4 use `envlists`, `mountlists` and lifecycle flags including `deleting` and `download/extract failed`. Select `list` for the group name. The environment values, probe output and container commands are excluded from public table reads.

For a **router-wide** soft memory limit use `set_container_config` with `memory_high` or its alias `ram_high`. For example, `"16M"` sets 16,777,216 bytes. The tool verifies the stored byte count. On 7.17.2 it writes `ram-high` and translates `"unlimited"` to zero. Read `ram-high` with `read_routeros_settings` on `/container/config`. That version has no global `memory-max`, `swap-max` or configuration reset. On 7.25.3 and 7.26rc4 read `memory-high`.

### Health settings on x86

RouterOS uses [two layouts for system health](https://manual.mikrotik.com/docs/cli-reference/system/health/). On x86, use `read_routeros_settings` with `menu="/system/health"` and `get_all=true` to see which sensors have readings. For one value, supply `value_name="cpu-temp"` or `value_name="state"` instead. Use `fields=["state","state-after-reboot"]` to compare current monitoring with the saved startup policy. A sensor can appear in completion even when the device has no reading.

On boards with a sensor table, use `read_routeros_table` with the same menu and `fields=["name","type","value"]`. For one sensor, use its stable `id` and `value_name="value"`. For a plain summary on either layout use `get_system_health`. Omit `terse` on x86.

For discovery, use `describe_routeros_fields` with `operation="get"` and `live=true` to select the connected device's layout. Offline, the table is the default and `read.x86` lists the 25 x86 names. Specify an x86 field to see its reader directly. The x86 setting `state-after-reboot` accepts `enabled` or `disabled`. A confirmed change verifies the saved policy and leaves reboot to the operator.

### Read rows

The following example is an input to `invoke_tool`.

```json
{
  "name": "read_routeros_table",
  "arguments": { "menu": "/ip/dns/forwarders", "offset": 0, "limit": 25 }
}
```

The [inventory reference](/docs/reference/routeros-inventory) describes the menu selector. Use the exact slash-separated spelling from its enum. Results include a field list, rows, a total and a next offset. Stop when `next` is null. Use `count_only` to skip row retrieval. The maximum page size is 100. Pages are separate snapshots, so refresh after a change.

The tool returns a fixed selection of fields for each table. For example, `/user-manager/payment` includes the user, profile, amount, currency, method and transaction state. Certificate, key and passphrase tables expose metadata only. DNS cache and capture listings omit the payload. Apply the same access restrictions as for the underlying operational data. Missing columns do not prove that the underlying setting is empty. The page reader needs RouterOS scripting and JSON serialization support. Device model, version, privileges and installed packages can limit the available menus. Use `inspect_routeros_command` to list children at a path without running the target operation.

### Read one public row with get

Use `read_routeros_table` with `get_all=true` to run `get` without a property name. Choose one selector. The router checks that exactly one row matches before reading the row. The result contains `menu`, `id` and `values`. Only public columns are returned. Use `value_name` instead for one field or string formatting.

| RouterOS command                                | Tool arguments                                                         |
| ----------------------------------------------- | ---------------------------------------------------------------------- |
| `/interface get *2`                             | `{"menu":"/interface","id":"*2","get_all":true}`                       |
| `/interface bridge get number="Bridge Lab"`     | `{"menu":"/interface/bridge","item_name":"Bridge Lab","get_all":true}` |
| `/ip address get [find where interface=ether1]` | `{"menu":"/ip/address","where":"interface=ether1","get_all":true}`     |

If RouterOS rejects an explicit `fields` list, the reader checks [console completion](https://manual.mikrotik.com/docs/cli-reference/console/inspect/) for `print proplist=` on the same device. The error lists requested columns missing from completion when available. Check the installed package and RouterOS version before changing the selection. The reader never retries with fewer explicit fields. For an ordinary unsorted print with default fields, a rejected column list can trigger one read using only defaults offered by the device. Check `fields` in the response for the resulting projection. Filters and page limits still apply.

Use the complete item name or the stable ID from a fresh listing. File IDs preserve case. A missing row, a reused name with multiple matches or a row with no public fields returns an error. For multiple addresses use a filtered listing. For Wi-Fi configuration, `values=config` selects configured properties. The [routing memory table](https://manual.mikrotik.com/docs/cli-reference/routing/stats/memory/) exposes page and object counters on 7.17.2 and 7.25.3 and free, reserved and fragmentation data on 7.26rc4. On 7.17.2 the reader pages a single print result on the router because matching a list of IDs can miss every row. On the same build, an empty `/routing/pimsm/igmp-interface-template` listing requires a verified zero count because `find` can be interrupted.

### Read bridge and VLAN tables

For bridges, ports, hosts, multicast groups, bridge VLAN membership and VLAN
interfaces, `print_mode` supports `brief`, `detail`, `terse` and `value-list`.
Ports also support `stats` and `debug`. Add `show_ids=true` to identify rows
in any layout except `value-list`. Terse output is limited to 100 rows and 16 KiB.

- For `/interface bridge port print stats show-ids where bridge=lab-core and pvid=41`,
  use `list_bridge_ports` with `{"bridge_filter":"lab-core","pvid_filter":41,"print_mode":"stats","show_ids":true}`.
- For `list_bridge_vlans`, `vlan_ids_filter` matches the complete
  [VLAN list](https://manual.mikrotik.com/docs/cli-reference/interface/bridge/vlan/).
  Use `"51,53-55"` to match that entry. A filter of `"54"` misses it.
- For `list_bridge_hosts` and `list_bridge_mdb`, `vid_filter` selects a single VLAN.
  `interface_filter` matches `interface` and `on_interface_filter` matches `on-interface`.
  Use `mac_address` for one [host](https://manual.mikrotik.com/docs/cli-reference/interface/bridge/host/) or `exact_group` for one [multicast group](https://manual.mikrotik.com/docs/cli-reference/interface/bridge/mdb/).
  For MDB, supply the whole list in router order, for example `interface_filter="ether2,ether3"`. The same rule applies to equality filters in `read_routeros_table`.
  Use `interface` and `on-interface` in structured requests across releases. Before [RouterOS 7.19](https://forum.mikrotik.com/t/v7-19-6-stable-is-released/183849) the tools translate these to `ports` and `on-ports`.
- For `list_vlan_interfaces`, use `vlan_id_filter` with a single ID and
  `interface_filter` for the parent. Use `exact_name` for equality on VLAN or bridge names.

Use the full parent interface name or stable ID for [VLAN](https://manual.mikrotik.com/docs/cli-reference/interface/vlan/) and VRRP changes. RouterOS can expand a short name to an unintended interface. Both list tools match the exact parent with `interface_filter`. On [RouterOS 7.25](https://forum.mikrotik.com/t/7-25-stable-is-released/273987/1) and later, `forced_mac_address` takes a nonzero unicast MAC. Use `unset=["forced-mac-address"]` to restore the inherited MAC.

For `add_bridge_vlan`, use full interface names or IDs. RouterOS 7.17 and later also accept interface lists. When copying a VLAN, omit `tagged`, `untagged` or `mvrp_forbidden` to inherit that list. Pass `""` to clear it. Check the returned row ID and confirm `current-tagged` and `current-untagged` before enabling filtering.

Create a static host or MDB entry with `add_routeros_item` and edit it by ID with `edit_routeros_item`. A host takes one interface and a MAC address. A [static MDB entry](https://help.mikrotik.com/docs/spaces/ROS/pages/59277403/Bridge%2BIGMP%2BMLD%2Bsnooping) requires RouterOS 7.7 or later. Supply a multicast group and a comma-separated list of individual ports. RouterOS always floods `224.0.0.0/24` and `ff02::1`. On 6.49.18, use explicit host and VLAN edits. The reset preview cannot verify the native arguments on this build.

### Read address and route tables

Use `list_ip_addresses`, `list_ipv6_addresses`, `list_routes` or `list_ipv6_routes` for
[native output layouts](https://manual.mikrotik.com/docs/developer-guides/scripting/).
Set `print_mode` to `brief`, `detail`, `terse` or `value-list`. Routes also accept `stats`.
Terse output is limited to 100 matches and 16 KiB. Address lists include IDs by default.
For routes, request `show_ids=true` to include them. RouterOS omits IDs in `value-list`.

On RouterOS 6, address, route and ND views with IDs return the ID followed by named values from the selected row. This preserves flags such as `disabled` that a plain `as-value` read can omit. Request `show_ids=false` for the native layout.

On CHR 6.49.18, both route menus lack `stats` and IPv6 lacks `value-list`. Use `detail` or `terse`. The `routing-table` column in `read_routeros_table` maps an unmarked IPv4 route to `main` and a marked route to its routing mark. IPv6 has only `main` and lacks `type=blackhole`, `vrf-interface` and `pref-src`. On RouterOS 7, omit the table filter to include disabled routes with no explicit table.

For IPv6, `get_ipv6_route` also accepts a destination prefix. Multiple routes can share that prefix. Pass a fresh `.id` such as `*80000001` to `enable_ipv6_route`, `disable_ipv6_route` and `remove_ipv6_route`. Each operation checks that the ID belongs to one static route and verifies the result.

On CHR 6.49.18 and 7.17.2, include the host address and prefix length for an exact match. The tools quote the CIDR and normalize expanded IPv6 addresses before comparing them. These builds lack the address `vrf` filter and the IPv6 `auto_link_local` and `from_pool_policy` options. RouterOS 6 also lacks `slave` and IPv6 `deprecated`.

For `reset_routeros_properties`, repeat the exact interface and `disabled` state. Use [IPv4 address](https://manual.mikrotik.com/docs/cli-reference/ip/address/) with a CIDR or a plain address plus a contiguous `netmask`. Prefixes shorter than /32 use the calculated network. On a /32 link, `network` can be the peer address. CHR 7.17.2, 7.25.3 and 7.26rc4 accepted `broadcast` but returned an empty value. The tool checks the saved host and prefix separately.

For an [IPv6 address](https://manual.mikrotik.com/docs/cli-reference/ipv6/address/), supply the address or `from-pool`. A prefix length other than 64 defaults to `advertise=false` on add and reset. Only a manual link-local address supports `auto-link-local=false`. CHR 7.17.2 lacks this option and `from-pool-policy`. A delegated prefix can change the address. Check pool allocation and the effective address after activation, especially if the saved address still starts with `::`.

For [ARP](https://manual.mikrotik.com/docs/cli-reference/ip/arp/) and [IPv6 neighbors](https://manual.mikrotik.com/docs/cli-reference/ipv6/neighbor/), repeat the host address too. An omitted ARP MAC became all zeroes after reset. Supply the MAC unless you explicitly want a published proxy entry. A static IPv6 neighbor retained its MAC on 7.25.3 and 7.26rc4. Neither 6.49.18 nor 7.17.2 exposed this neighbor reset.

For a custom [VRF](https://manual.mikrotik.com/docs/cli-reference/ip/vrf/), include `name`, the complete `interfaces` list and `disabled`. A name prefix can select an unintended port. Use exact interface or list names. The reset preview pins their IDs and excludes the built-in main VRF. Review routing order and the management path before confirming.

Use `exact_address` for a single address with its prefix, or `exact_dst` and
`exact_gateway` for route equality. The existing `address_filter`, `dst_filter` and
`gateway_filter` inputs match patterns. Choose one form per field.

For [IPv4](https://manual.mikrotik.com/docs/cli-reference/ip/address/) and [IPv6](https://manual.mikrotik.com/docs/cli-reference/ipv6/address/) addresses, `interface_filter` matches the configured port and `actual_interface` matches the effective interface. For a bridge member these can differ. The following example selects static addresses on a bridge member in the main VRF.

```json
{
  "interface_filter": "ether2",
  "actual_interface": "bridge",
  "vrf": "main",
  "slave": true,
  "dynamic": false
}
```

Use complete names. Boolean flags select a flag or its negation. Strings `"yes"` and `"no"` request explicit equality. Omit the corresponding legacy `_only` switch when passing a flag. IPv6 also supports `link_local`, `global`, `deprecated`, `advertise`, `eui_64`, `no_dad` and `auto_link_local`.

When copying an address without an explicit prefix or netmask, the tool reads the source prefix before checking overlap. Use an explicit CIDR to change the prefix. IPv6 copies with a prefix other than /64 use `advertise=no`. Use a stable row ID when a CIDR is present on multiple interfaces.

To locate connected routes on a bridge, search for
`/ip route print detail show-ids where distance=0 and gateway=bridge`.
The equivalent `list_routes` arguments are
`{"print_mode":"detail","show_ids":true,"distance_filter":0,"exact_gateway":"bridge"}`.
The zero distance is a read filter. It does not change static route creation rules.

## Select and verify one row

The [item tools](/docs/reference/routeros-items) have separate menu lists. A readable table may not support changing its rows. Obtain a fresh stable `.id` from the device and check the row before acting. A printed row number can refer to a different item after sorting.

- `monitor_routeros_item` reads one sample by default. Omit the ID for global monitors, including `/system/resource` and `/queue`. For outbound OpenVPN use `monitor_ovpn_client` with the exact interface name.
- `set_routeros_item_enabled` takes an ID and a desired state. It checks the current state and reads it back. For `/dude/ros` records, verify the downstream device. Review service dependencies before enabling sync, provisioning or remote access. The item tool does not schedule RouterOS package changes.
- `move_routeros_item` takes an ID and a distinct `before_id`. It checks that both exist and verifies the resulting order.

The two changes require `confirm: true`. Confirm with the operator before any disruptive action. If verification fails, read the current state before retrying. Other sessions can modify the table between requests.

## Common workflows

| Task                   | Tools and boundaries                                                                                                                                                                                                                                                                                                                                 |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wi-Fi policy           | [Wi-Fi diagnostics](/docs/guides/wifi-diagnostics) covers personal profiles, assignment and client access rules. Delete a profile only after releasing its references.                                                                                                                                                                               |
| Interfaces             | Use `list_interfaces` with `exact_name` and `print_mode` (brief, detail, terse or value-list). Both this tool and `get_interface_stats` support `type_filter` (e.g. `bond` or `vxlan`) and `show_ids` except in value-list. `reset_interface_counters` targets one confirmed ID. `update_interface` edits the name, MTU and comment where supported. |
| VPN                    | `update_ovpn_client` edits specified settings on one named client. Check the tunnel with `monitor_ovpn_client`. A change can interrupt the management connection.                                                                                                                                                                                    |
| Firewall               | `list_filter_rules` and `list_mangle_rules` compare complete port fields. A filter of `443` does not match `443,8443`. Use `get_firewall_rule_counters` before `reset_firewall_rule_counters`. Resetting all rows discards the whole table's counter history.                                                                                        |
| Tracked connections    | Use `list_firewall_connections` or `list_ipv6_firewall_connections` with `show_ids`. `remove_firewall_connections` ends one confirmed entry in the chosen family.                                                                                                                                                                                    |
| Probes and addressing  | `list_dhcp_networks` reads network settings. `update_netwatch` requires a unique host. Existing scripts may run when a probe is enabled.                                                                                                                                                                                                             |
| Endpoint health        | `fetch_from_router` checks GET or HEAD status for an authorized HTTP(S) endpoint. HTTPS validates the certificate. No credentials, query, redirects, file or body retrieval. [Activity history](/docs/guides/observability) omits this URL.                                                                                                          |
| HTTPS requests         | `send_routeros_https_request` requires a reason and `confirm_request` matching the method, URL, any address and any file destination. See [saving responses](#save-an-https-response-on-the-router). Check remote state before retrying.                                                                                                             |
| Files and certificates | `create_router_file` creates an empty file or directory at an unused relative path. `export_certificate` exports a public certificate. Use `backup_certificate` for an encrypted local key backup.                                                                                                                                                   |
| Script execution       | Use `list_script_jobs` and `stop_script_job` to manage an active execution independently of its saved script.                                                                                                                                                                                                                                        |
| User Manager           | `list_user_manager_profile_limitations` and `add_user_manager_profile_limitation` handle links between profiles and limitations.                                                                                                                                                                                                                     |

These mappings describe supported operations, not every possible CLI argument. Check the [tool reference](/docs/reference) for exact parameters and risk annotations. When a package or permission is missing, a raw command does not supply it.

### Select monitor fields and sampling time

Call `describe_routeros_fields` with `{"menu":"/interface/bridge","operation":"monitor","live":true}` to check the device's available columns. Use the names marked `advertised: true` in `proplist`. A column can be absent from an individual sample. The monitor selector `id` takes one stable row ID when `monitor.id_required` is true.

Use the tool named by `monitor.tool`. When `monitor.selector_key` is present, pass the exact target name in that argument. Wi-Fi uses `interface` and accepts `driver` to select the installed package. The other named monitors use `name`. Global monitors such as `monitor_web_proxy` need no target.

For example, to read [bond members](https://manual.mikrotik.com/docs/cli-reference/interface/bonding/monitor/) as arrays, call `invoke_tool` with this input.

```json
{
  "name": "monitor_bonding_interface",
  "arguments": {
    "name": "bond1",
    "proplist": ["active-ports", "inactive-ports"],
    "as_value": true
  }
}
```

For a short text series from [system resources](https://manual.mikrotik.com/docs/cli-reference/system/resource/monitor/), call `invoke_tool` with the following input.

```json
{
  "name": "monitor_routeros_item",
  "arguments": {
    "menu": "/system/resource",
    "proplist": ["cpu-used", "free-memory"],
    "duration": "2s",
    "interval": "500ms",
    "without_paging": true
  }
}
```

On RouterOS 7, use whole milliseconds. Duration and interval each accept 20ms through 5s. Omit `once` when using duration. Interval defaults to 1s. Choose at most 25 intervals. The actual sample count depends on router timing. The optional `freeze_frame_interval` controls console refresh from 20ms to 30s.

Use `as_value: true` for one JSON object. RouterOS returns one object even with a duration. Values keep native types and units. In CHR tests, `free-memory` used KiB on 7.25.3 and bytes on 7.26rc4. The plain text includes units. Use the default single text sample on RouterOS 6. The monitor tool excludes script hooks and router file output.

### Save one diagnostic sample on the router

`save_routeros_diagnostic` writes one text snapshot. Use `describe_routeros_fields` to find the `file_output.action` for a supported monitor or check. The console options `file` and `append` require write access. Keep the file private because native output can include row comments and device identifiers.

```json
{
  "name": "save_routeros_diagnostic",
  "arguments": {
    "action": "/system/resource/monitor",
    "file": "cpu.txt",
    "confirm_target": "/system/resource/monitor cpu.txt",
    "reason": "Record resource use before maintenance"
  }
}
```

Use an unused relative `.txt` path in an existing directory. To append, supply `append: true` and repeat the mode in `confirm_target`, for example `/system/resource/monitor cpu.txt append`. Reserve the path for this operation. If verification fails, inspect the file before retrying. RouterOS can leave a header without a measurement.

For row monitors and disk traffic, supply one stable `id`. For [interface traffic](https://manual.mikrotik.com/docs/cli-reference/interface/monitor-traffic/), use `interfaces` with exact names or IDs. Omit both selectors for global monitors and system checks. Use `proplist` only where the device advertises column selection. RouterOS 6 supports plain snapshots.

For the [system dashboard](https://manual.mikrotik.com/docs/cli-reference/system/dashboard/show/), omit selectors. For the [Wi-Fi summary](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/dashboard/show/), pass `interfaces` with exact Wi-Fi names or stable IDs, or omit it to include all configured Wi-Fi interfaces. The tool checks that the selection exists before writing. Both dashboards were available on CHR 7.26rc4.

For an [IPv4 route check](https://manual.mikrotik.com/docs/cli-reference/ip/route/check/), supply `dst_ip` and optionally `src_ip`. Include `status` when selecting columns to capture failed lookups. Saving a sample does not establish reachability. CHR 6.49.18, 7.25.3 and 7.26rc4 supported the check. CHR 7.17.2 lacked it.

A saved [installation check](https://manual.mikrotik.com/docs/cli-reference/system/check-installation/) or [update check](https://manual.mikrotik.com/docs/cli-reference/system/package/update/check-for-updates/) can show initial progress. File verification confirms that a sample was written. Use the normal check without sampling options to obtain the final status.

### Choose a radio scan

For a read-only check, use `get_wireless_interface_status`. To list available scan columns without starting a scan, call `describe_routeros_fields` with `operation: "scan"` and the menu below. Use `live: true` to compare the list with the router's console.

| Menu                                                                                       | Tool and selector                                                          | Scan options                                                                                |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [Wi-Fi](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/scan/)               | `scan_wireless_networks` with `driver: "wifi"` and `interface`             | `frequency` accepts MHz or ranges such as `5180-5240:20`. Use `signal` for signal strength. |
| [Legacy wireless](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/scan/) | `scan_wireless_networks` with `driver: "wireless"` and `interface`         | `background` and `passive` accept explicit booleans. Use `sig` for signal strength.         |
| [CAPsMAN](https://manual.mikrotik.com/docs/cli-reference/caps-man/interface/scan/)         | `sample_routeros_radio` with `action: "/caps-man/interface/scan"` and `id` | Request only `channel`, `nf`, `sig` and `snr`.                                              |

Scanning can disconnect clients. Obtain approval first. For a local interface, supply its exact name and `confirm: true`. The tool resolves the name to a single row before scanning. Duration is 1–30 seconds (default 5), with optional `freeze_frame_interval_ms`. Use `scan_wifi_channels` for a separate channel load survey.

For CAPsMAN, use the stable interface ID and repeat the action and ID in `confirm_target`, for example `/caps-man/interface/scan *9`. Duration and `freeze_frame_interval` are RouterOS times. The maximum duration is `3s`.

Each scan accepts `rounds` (1–30 within the duration), `without_paging`, `proplist` and `as_value` for JSON on RouterOS 7. Use `save_file` only to retain a native report. Choose a new filename stem and append it to the CAPsMAN confirmation. The tool checks the prefix before and after the scan. Native files may contain network identifiers. Check the router before retrying after a disconnect.

For [WiFi](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/) and legacy wireless, the CLI accepts MTU and L2MTU from 32 to 2290 bytes. The device may enforce a smaller maximum. Keep MTU at or below L2MTU. Legacy Nv2 accepts 2..8 queues. [MPLS MTU](https://manual.mikrotik.com/docs/cli-reference/mpls/interface/) includes labels and ranges from 512 to 65535 bytes.

For [WiFi spectral scans](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/spectral-scan/), give `peak_hold_duration` in seconds from 0.1 to 4294967.295 in millisecond steps. Legacy wireless accepts 10..10000 samples. Its [spectral scan](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/spectral-scan/) takes 0..200 buckets and spectral history accepts 0..4294967295.

CHR with the wireless package confirmed the command syntax and column names on 7.17.2, 7.25.3 and 7.26rc4. Measuring signal and verifying native reports require a compatible physical radio.

### Check legacy Wireless counters

Use `describe_routeros_fields` on `/interface/wireless/sniffer` with `operation: "sniff"` to list the [11 numeric counters](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/sniffer/sniff/) without sampling. RouterOS 7.17.2 returned no live column list on CHR. Versions 7.25.3 and 7.26rc4 advertised all 11.

On an isolated test radio, `measure_legacy_radio_counters` takes one sample. Repeat the enabled radio's `id` in `confirm_test_radio`. This can interrupt service and leave header metadata in memory. The tool requires an empty packet buffer, headers only, one channel, no file and no streaming. It returns `processed-packets` and `memory-over-limit-packets` by default. Choose distinct counters in `proplist` and set `as_value: true` for a JSON object. No packet data is returned.

Check current settings with `read_routeros_settings`. For approved changes, use `configure_routeros_settings` with `confirm_menu` matching the menu. Both the [sniffer](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/sniffer/) and [snooper](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/snooper/) store `channel-time` in 10ms increments. The tool rejects values such as `241ms` that RouterOS would silently shorten.

- For the sniffer, `only-headers` accepts only `true`. Both `streaming-enabled` and `multiple-channels` accept only `false`.
- Clear `file-name` with an empty string in the same request as `file-limit`. Both `file-limit` and `memory-limit` accept integers from 10 through 4294967295.
- To clear `streaming-server` with `0.0.0.0` or change `streaming-max-rate`, include `streaming-enabled: false`. A rate of zero removes the rate limit.

Use `measure_legacy_channel_load` for one [single-channel summary](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/snooper/snoop/). The separate [local file operation](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/sniffer/save/) maps `file-name` to `basename` in `save_lab_radio_headers`. It requires exclusive access to an isolated bench and a new confirmed file stem. Treat the file as sensitive.

### Check PPPoE offers, 60 GHz radio metrics and RoMON links

Use `check_local_link_health` with `authorized_network=true` only on a local network you are authorized to inspect. To check available columns without sending probes, call `describe_routeros_fields` with the menu and operation below. Set `live=true` to compare the list with the connected router.

| Menu                      | Operation                                                                           | `request.action` | Target                                               |
| ------------------------- | ----------------------------------------------------------------------------------- | ---------------- | ---------------------------------------------------- |
| `/interface/pppoe-client` | [scan](https://manual.mikrotik.com/docs/cli-reference/interface/pppoe-client/scan/) | `pppoe-count`    | `request.id` is the stable ID of the local interface |
| `/interface/w60g`         | [scan](https://manual.mikrotik.com/docs/cli-reference/interface/w60g/scan/)         | `w60g-count`     | `request.id` is the stable ID of the 60 GHz radio    |
| `/tool/romon`             | [discover](https://manual.mikrotik.com/docs/cli-reference/tool/romon/discover/)     | `romon-count`    | The local RoMON network                              |
| `/tool/romon`             | [ping](https://manual.mikrotik.com/docs/cli-reference/tool/romon/ping/)             | `romon-ping`     | `request.mac` is the known peer’s RoMON ID           |

**Scanning interrupts the 60 GHz link.** Verify an independent management route first. The tool checks the driver for a unique interface selector and the requested options, then asks RouterOS to parse the command before scanning. For signal quality and received power in dBm, set `request.proplist` to `["signal", "rssi"]`. You can also select `frequency` and the `routeros` flag. The tool omits SSIDs and MAC addresses.

The three count actions above return `observations` alone by default. Set `request.proplist` to include `rows` with only the selected columns. Counts use `as_value=true` internally. `duration` ranges from 20ms through 5s and `freeze_frame_interval` must fit inside it. The default is 3s for RoMON and 60 GHz and 5s for PPPoE. On three CHR versions a three-second scan missed an offer that appeared within five seconds. One concentrator returned two service rows, including one with an empty name. The count measures service rows. A single concentrator can contribute several rows.

```json
{
  "authorized_network": true,
  "request": {
    "action": "pppoe-count",
    "id": "*3",
    "duration": "5s",
    "proplist": ["service"]
  }
}
```

Replace `*3` with the current interface ID. Select `mac-address` or `ac-name` only if needed. For RoMON discovery use `["hops", "cost"]` for path metrics without peer identifiers.

RoMON ping sends 1–5 requests, default 3. Use `interval_ms` for the gap in milliseconds and `size` for payload bytes. Set `as_value=true` to receive a row per ping with sub-second timing preserved. The default fields are `sent`, `received`, `packet-loss` and `avg-rtt`. Select `status` to see timeouts and `host` to include the peer address. When you select `size` and omit the payload size, the tool sends the documented default of 32 bytes because 7.17.2 otherwise omits this column. All three actions accept `without_paging`.

### Choose saved or temporary sniffer filters

Use `get_sniffer_settings` first. Check that you have permission to inspect the selected traffic and review any configured file and streaming destination. [Starting the sniffer](https://manual.mikrotik.com/docs/cli-reference/tool/sniffer/start/) replaces the previous buffer, overwrites the configured capture file and disables IPv4 FastPath and FastTrack while it runs.

- `start_sniffer` with no arguments uses saved filters. For a temporary scope, pass `interface` and `confirm=true` together. Every saved filter is ignored for this run, including filters omitted from the request. File and streaming settings remain in effect. For example, `{"interface":"ether2","direction":"tx","ip_protocol":"icmp","dst_ip_address":"192.0.2.2","confirm":true}` uses only those filters. The same filter names work with `quick_sniffer`.
- `start_sniffer` checks the current state and refuses to replace a running session. After your diagnostic, use `stop_sniffer` and verify the stopped state. The [stopped buffer](https://manual.mikrotik.com/docs/cli-reference/tool/sniffer/stop/) remains available for up to ten minutes or until the next start.
- `update_sniffer_settings` changes the [saved settings](https://manual.mikrotik.com/docs/cli-reference/tool/sniffer/). Use `filter_interface` for comma-separated names and `filter_vlan` for the temporary `vlan_id` equivalent. Prefix the other temporary filter keys with `filter_`. Send an empty string to clear a list filter. Clearing `filter_interface` restores all interfaces. For portability use at most 16 entries per filter.
- `filter_stream=true` excludes the sniffer’s own stream and ICMP traffic to or from the receiver. This prevents a feedback loop when observing the receiver interface. `only_headers=true` limits stored packet data. Streaming can still send whole frames.
- Specify `memory_limit` and `file_limit` in KiB. For memory, `10M` becomes 10,000 KiB and `10MiB` becomes 10,240 KiB. Sending bare KiB numbers avoids the different suffix parsing observed on 7.17.2, 7.25.3 and 7.26rc4. Use `describe_routeros_fields` with `menu="/tool/sniffer"`, `operation="set"` and `live=true` before relying on `max-packet-size`, which was absent on 7.17.2.

### Read ping replies and traceroute hops

Use [ping](https://manual.mikrotik.com/docs/cli-reference/tool/ping/) for a reachability check. Supply `count` and an optional `interval` from 10ms to 5s in whole milliseconds. Keep their product within 40 seconds. For IPv6, use a packet size of at least 48 bytes.

For `ping`, `traceroute` and `trace_path`, use an exact interface name in `interface` or append `%interface` to the address. Specify a VRF in `vrf` or append `@vrf`. The tool sends each selector once and refuses conflicting values and abbreviated names. It translates suffixes into separate arguments for compatibility with older versions. On RouterOS 6, `vrf` selects `routing-table` using the VRF's routing mark or `main`.

| Probe                                     | Example input                                                         |
| ----------------------------------------- | --------------------------------------------------------------------- |
| ARP on a directly connected IPv4 subnet   | `{"address":"192.0.2.2%ether2","arp_ping":true,"count":2}`            |
| Neighbor Discovery on the local IPv6 link | `{"address":"fe80::2","interface":"ether2","nd_ping":true,"count":2}` |
| MAC ping on one LAN                       | `{"address":"02:00:00:00:00:05%bridge-lan","count":2}`                |
| ICMP in a VRF                             | `{"address":"192.0.2.2%ether2@blue","count":2}`                       |

ARP, ND and IPv6 link-local destinations require a link. **MAC ping without an interface probes every interface.** Supply the interface to limit the scope. When specifying `src_address` with an IP destination, use the same address family. RouterOS 6.49.18 and 7.17.2 lack `nd-ping`. On RouterOS 6, omit `as_value`, `proplist` and `without_paging` for ping.

For [traceroute](https://manual.mikrotik.com/docs/cli-reference/tool/traceroute/), use `count` for rounds, `duration` for a time limit up to 30s or both to stop at the first limit. A round may finish after the time limit. With neither, the tool runs three rounds. Set `timeout` from 10ms to 3s per probe and `freeze_frame_interval` from 20ms to 30s for display refresh.

Traceroute defaults to ICMP. Specifying a `port` (0–65535) selects UDP. With `protocol=udp` and no port, RouterOS uses 33434. Combining `protocol=icmp` with a port fails before sending a packet. In `trace_path`, the parallel ping still uses ICMP.

For example, `{"address":"192.0.2.2%ether2@main","port":34444,"count":1}` traces over UDP on ether2. For a link-local IPv6 destination, specify the interface. Use the same IP family for source and destination. RouterOS 6 traceroute accepts up to 1500 bytes and requires plain output. Omit `do_not_fragment`, `as_value`, `proplist` and `without_paging` on that version.

On RouterOS 7, `ping` and `traceroute` support `without_paging` and `proplist`. With `as_value=true`, the result includes a JSON object for one row or an array for several rows. For example, use `["seq","time","status"]` for ping or `["address","sent","loss"]` for traceroute. Successful IPv4 ping replies may omit `status`. RouterOS 7.17.2 lacks the traceroute `error` column. Ping times are duration strings. Traceroute preserves the router's native values and hop address lists.

### Sample packet metadata

Use `quick_sniffer` only on interfaces you have permission to inspect. The [RouterOS quick command](https://manual.mikrotik.com/docs/cli-reference/tool/sniffer/quick/) needs an idle sniffer. The tool always supplies an interface filter. Specify all filters for this call because RouterOS ignores saved filters when a filter is provided. Saved settings stay unchanged.

```json
{
  "interface": "ether2",
  "direction": "tx",
  "ip_protocol": "icmp",
  "dst_ip_address": "192.0.2.2",
  "size": "64-100",
  "seconds": 2,
  "rows": 5,
  "freeze_frame_interval": "200ms",
  "proplist": ["interface", "time", "protocol", "size"],
  "as_value": true,
  "confirm": true
}
```

- Choose a named interface and optionally list up to 15 more in `additional_interfaces`. Including both a bridge and its port can show a packet twice. Samples last 1–10 seconds and return at most 50 rows. The display refresh must fit within the sample.
- Use `ip_address`, `ipv6_address`, `mac_address` or `port` for either endpoint. Prefix these keys with `src_` or `dst_` for one endpoint. Use CIDR for IP networks and a full MAC mask after `/` for MAC addresses. Other filters include `mac_protocol`, `ip_protocol`, `vlan_id`, `cpu` and `size`.
- Separate entries with commas. Prefix an entry with `!` to exclude it. Set `operator_between_entries` to `or` (default) or `and` within each filter. Only `size` accepts ranges. For ports, use numbers or service names such as `"dns,https"`.
- The default columns are `interface,time,dir,protocol,size`. Request addresses explicitly. The tool forces `show-frame=no` and excludes `raw`. Discover available columns with `describe_routeros_fields` using `menu="/tool/sniffer"`, `operation="quick"` and `live=true`. This lookup does not start a sample.
- Text shows the final screen. With `as_value=true`, expect an array, including `[]` for an empty sample. Packets may omit inapplicable fields. Native `time` values were in microseconds on 7.25.3 and 7.26rc4. On 7.17.2 they were in milliseconds and `ecn` was unavailable.

### Measure throughput between authorized peers

These tests send traffic. A full speed test can saturate the link. To inspect available output columns first, run `describe_routeros_fields` with `menu="/tool"`, the operation below and `live=true`. This only checks console completion.

| Operation                                                                             | Tool             | Timing and interpretation                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [bandwidth-test](https://manual.mikrotik.com/docs/cli-reference/tool/bandwidth-test/) | `bandwidth_test` | `duration` and `interval` are seconds. A complete run requires `done testing` and the total average for each requested direction. The default cap is 10 Mbps per sender.                                                                                                                |
| [speed-test](https://manual.mikrotik.com/docs/cli-reference/tool/speed-test/)         | `speed_test`     | `duration` is 5 to 60 seconds **per phase** (`test-duration`). Expect five phases plus pauses. Use `sample_duration` for the overall RouterOS `duration` limit and `interval` for reporting, for example `2s` and `500ms`. A full result includes TCP and UDP rates in both directions. |
| [ping-speed](https://manual.mikrotik.com/docs/cli-reference/tool/ping-speed/)         | `ping_speed`     | Use one IPv4 address. The ICMP estimate depends on device mode. Set `duration` and `interval` in ms or s. `time_between_pings_ms` controls the spacing within a packet pair.                                                                                                            |

Use `as_value=true` for a JSON snapshot. A `proplist` such as `["status","rx-total-average"]` selects fields from the final bandwidth snapshot. Without either option, text can include intermediate updates. Use `once=true` for a single early sample. Include `status` for bandwidth and speed tests, since setup can return zero rates or only latency. A first sample cannot establish link capacity.

Where supported, `without_paging` disables console paging and `freeze_frame_interval` controls display refresh within the measurement window. On RouterOS 6.49.18 and 7.17.2 the tool can select reply columns locally from a single run. On devices without native `proplist`, omit it for file output.

To save a private sample on the router, set `progress_file="rates.txt"` and `confirm_file="rates.txt"`. To add to an existing log, set `append=true` and `confirm_file="rates.txt append"`. RouterOS can stop at `connecting` or `ping` even with a longer duration. With `as_value=true`, the receipt includes `sample_only=true`, the filename and the new status or ICMP rate. A file can include additional verification columns. Omit file options, `once` and `sample_duration` for a complete test.

### Read interface and disk traffic

Use `describe_routeros_fields` with `operation: "monitor-traffic"` and either `menu: "/interface"` or `menu: "/disk"`. Both tools support the same sampling bounds as status monitors. Omit `as_value` for repeated text readings.

For [interface rates](https://manual.mikrotik.com/docs/cli-reference/interface/monitor-traffic/), pass up to ten distinct interface names or stable IDs to `monitor_interface_traffic`. Include `aggregate` for RouterOS's combined view. This row can omit `name`, so include at least one rate or counter. JSON contains one object for one interface or an array in request order for several interfaces. The tool checks the returned names or IDs even when you select only counters.

```json
{
  "name": "monitor_interface_traffic",
  "arguments": {
    "interfaces": ["ether2", "ether1"],
    "proplist": ["name", "rx-bits-per-second", "tx-bits-per-second"],
    "as_value": true
  }
}
```

For [disk traffic](https://manual.mikrotik.com/docs/cli-reference/disk/monitor-traffic/), use `diagnose_routeros_item` with `action: "/disk/monitor-traffic"` and one fresh disk `id`. For example, select `["slot", "read-bytes", "read-time"]`. Disk times retain fractional seconds in JSON. A missing counter such as `io-errors` means the disk omitted the reading. Only an explicit zero confirms a zero reading.

### Read per-port, cell and mesh diagnostics

Call `describe_routeros_fields` with the menu and operation below. Pass the returned `monitor.action` and one fresh row `id` to `diagnose_routeros_item`.

| Menu                 | Operation                                                                                            | What to expect                                                                                                                |
| -------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `/interface/bonding` | [monitor-slaves](https://manual.mikrotik.com/docs/cli-reference/interface/bonding/monitor-slaves/)   | Defaults to 1s. Use `once: true` for one sample. Text labels the numeric aggregation key as `lacp-key`. Select `key` in JSON. |
| `/interface/lte`     | [cell-monitor](https://manual.mikrotik.com/docs/cli-reference/interface/lte/cell-monitor/)           | Defaults to 3s. Set either `max_age` in whole milliseconds such as `1.5s` or `max_age_seconds` as an integer.                 |
| `/interface/wifi`    | [meshpoint-paths](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/meshpoint-paths/)    | Defaults to 3s. Check the installed driver with `live: true` before selecting columns.                                        |
| `/interface/lte`     | [show-capabilities](https://manual.mikrotik.com/docs/cli-reference/interface/lte/show-capabilities/) | Use `as_value: true` for JSON. This command has fixed output fields. Omit `live` when listing them.                           |

The first three commands accept `duration` from 20ms through 5s, `freeze_frame_interval`, `without_paging`, `as_value` and `proplist`. RouterOS controls the sample interval. Omit `proplist` for JSON including native row flags such as `active`. The available metrics depend on link mode and hardware.

```json
{
  "name": "diagnose_routeros_item",
  "arguments": {
    "action": "/interface/bonding/monitor-slaves",
    "id": "*8",
    "once": true,
    "as_value": true,
    "proplist": ["port", "key", "flags"]
  }
}
```

### Reset a serial port, console, interrupt or logging rule

- For [serial ports](https://manual.mikrotik.com/docs/cli-reference/port/), locate the stable ID with `list_ports`. Use `set_port` for line settings. Choose a documented baud rate supported by the hardware. On virtual CHR ports, RTS and DTR accepted commands but did not expose the requested settings. Check the physical signals independently. Only FTDI adapters support `latency_timer`.
- For `/port` reset, use an unused, present port and include the desired `name`. Omitting the name cleared it on CHR 7.17.2. The two newer test builds restored the original name. Review the speed, parity and flow control before reconnecting equipment.
- For a custom `/system/console` reset, specify `port`, `channel` and `disabled`. A one-channel port uses channel 0. Check the terminal type and keep a separate management connection. A console can store a channel the port does not have. The tools check the available channels and exclude the current console when checking for duplicates.
- For [IRQ affinity](https://manual.mikrotik.com/docs/cli-reference/system/resource/irq/), choose a writable row. Use `auto` or a zero-based index below `cpu-count`. A reset without `cpu` restores automatic scheduling. The preview binds the IRQ, its users and configured CPU. Live counters and the currently serving CPU can change independently.
- For a custom [logging rule](https://manual.mikrotik.com/docs/diagnostics-monitoring-and-troubleshooting/log/), supply `topics` and `disabled` on reset. An empty topic list matches every topic. Omitted `action` restores `memory` and omitted `prefix`, `regex` and `comment` clear their filters or text. Specify the full action name. CHR 7.17.2 lacks the comment override. Use a leading `!` for inverse regex matching on RouterOS 7.26 or later.

### Set a router name and login note

Use `set_system_identity` for the [router name](https://manual.mikrotik.com/docs/cli-reference/system/identity/). The 64-byte limit includes spaces. For example, 32 copies of the Persian letter آ fit and 33 exceed the limit on CHR. A reset without a name restores the device default. Read the resulting name with `get_system_identity`.

For the [login note](https://manual.mikrotik.com/docs/system-information-and-utilities/note/), `set_note` with `{"note":""}` clears the text and leaves visibility alone. Omit `note` when you only want to change visibility. The tool checks the exact text on the router without returning it. Use `get_note` to read it. Keep secrets out of the banner. With `show_at_cli_login` enabled, a Telnet client can see the text before authentication. CHR 6.49.18 lacks this setting. On 7.25.3 and 7.26rc4, an empty reset cleared the note and restored display after login only.

Use `configure_routeros_settings` for the [console editor](https://manual.mikrotik.com/docs/cli-reference/console/settings/) or [screen](https://manual.mikrotik.com/docs/cli-reference/system/console/screen/). CHR 7.17.2 supports `sanitize-names` but lacks `tab-width` and `log-script-errors`. On 7.25.3 and 7.26rc4 an empty reset restored tab width 4, script error logging on, name sanitization off, 25 screen lines and a 10-minute blank interval.

For [package update settings](https://manual.mikrotik.com/docs/cli-reference/system/package/update/) specify the full `vrf` name on RouterOS 7.26 or later. On 6.49.18 and 7.17.2 use only `channel`. Saving preferences does not check for, download or install packages.

### Set a manual offset and choose NTP sources

Use `configure_routeros_settings` with `menu` and `confirm_menu` both set to [`/system/clock/manual`](https://manual.mikrotik.com/docs/cli-reference/system/clock/manual/). For example, these `properties` describe one local daylight saving period.

```json
{
  "time-zone": "+02:00",
  "dst-delta": "+01:00",
  "dst-start": "2028-03-26 03:00:00",
  "dst-end": "2028-10-29 04:00:00"
}
```

The offsets apply when `time-zone-name` is `manual`. The start and end dates do not repeat next year. Include both date and time. On RouterOS 7, an omitted date becomes 1970-01-01 and an omitted time becomes midnight. A negative `dst-delta` is valid. The tool checks the calendar before writing and compares offsets in seconds. On 6.49.18 it sends full legacy dates.

Use `set_ntp_client` with `servers` such as `192.0.2.1 time.example.org` or `192.0.2.1,time.example.org`. The [client reference](https://manual.mikrotik.com/docs/cli-reference/system/ntp/client/) describes space separation. In the SSH CLI a quoted space produced one source on CHR 7.17.2, 7.25.3 and 7.26rc4. The tool sends commas and checks the stored list regardless of order. Use the complete VRF name. On the built-in 6.49.18 client, omit `mode` and `vrf`. A replacement writes up to two IP addresses plus the DNS list and clears unused slots.

**Replacing the list removes omitted static rows and their settings.** Omit `servers` to leave them alone. To change one [static source](https://manual.mikrotik.com/docs/cli-reference/system/ntp/client/servers/), use `edit_routeros_item` and its stable ID. A row reset keeps the address but defaults to enabled, no authentication, iburst on, polling limits 6 and 10 and an empty comment. Repeat `disabled` and `auth-key` when needed. Use a numeric key ID or `none`. Never pass key material to these fields.

On CHR 7.25.3 and 7.26rc4 an empty client reset kept the list, disabled the client and restored unicast mode in `main`. An empty [server](https://manual.mikrotik.com/docs/cli-reference/system/ntp/server/) reset cleared the broadcast list and key reference, disabled the service and restored local stratum 5. CHR 7.17.2 offered source row reset only. Check synchronization separately with `get_ntp_client`.

### Sample NTP peers and dashboard summaries

For [NTP peers](https://manual.mikrotik.com/docs/cli-reference/system/ntp/monitor-peers/), use `describe_routeros_fields` with `menu: "/system/ntp"` and `operation: "monitor-peers"`. The default three-second sample includes address, delay, offset, jitter and stratum. To check poll intervals, use the following input for `invoke_tool`.

```json
{
  "name": "inspect_routeros_metadata",
  "arguments": {
    "action": "/system/ntp/monitor-peers",
    "duration": "1s",
    "limit": 5,
    "proplist": ["address", "hpoll", "ppoll", "stratum"]
  }
}
```

The limit counts peers. The JSON result is an array even for one peer. Use `as_value: false` for one line per peer. RouterOS reports poll intervals as powers of two in seconds. For example, `hpoll=6` means 64 seconds. Stratum 16 indicates an unsynchronized peer.

For a [system summary](https://manual.mikrotik.com/docs/cli-reference/system/dashboard/show/) or [Wi-Fi summary](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/dashboard/show/), use `operation: "show"` with the corresponding dashboard menu. Pass the options inside `request`. Wi-Fi requires one stable interface ID, a list of IDs or the explicit value `"all"`. The result summarizes the selected interfaces together. On CHR without any Wi-Fi interfaces, the JSON result can be an empty array.

```json
{
  "name": "read_routeros_dashboard",
  "arguments": {
    "request": {
      "action": "/system/dashboard/show",
      "proplist": ["uptime", "cpu-usage", "memory-usage"],
      "duration": "2s",
      "interval": "500ms",
      "without_paging": true
    }
  }
}
```

Use `as_value: true` for one JSON summary. RouterOS can return formatted strings for composite fields such as memory usage and bandwidth. Both dashboard summaries and NTP peers accept `duration`, `freeze_frame_interval` and `without_paging`. Only the dashboard summaries accept `once` and `interval`.

## Check installation integrity and available updates

For an [installation check](https://manual.mikrotik.com/docs/cli-reference/system/check-installation/), use `run_routeros_health_check` with `action` and `confirm_target` both set to `/system/check-installation`. By default it waits for the final status. A percentage such as `checked 100%` can still precede the integrity result. This check has a fixed `status` field.

To [query the configured update channel](https://manual.mikrotik.com/docs/cli-reference/system/package/update/check-for-updates/) use `check_for_updates`. It contacts the update service without downloading or installing packages. This example requests release notes and waits for the command to finish.

```json
{
  "fetch_changelog": true,
  "as_value": true,
  "proplist": ["installed-version", "latest-version", "status", "changelog"]
}
```

For either check, `once=true` reads one progress sample. To read a series, use `duration` and optionally `interval`, for example `800ms` and `250ms`. Use at most 5 seconds and 25 intervals. A timed `as_value=true` read returns one snapshot. Neither an early sample nor a network failure proves that the installed version is current. The default update query starts once and polls status. Requests for release notes wait on the original command because the settings print lacks `changelog`.

On 6.49.18 and 7.17.2 omit `freeze_frame_interval`, `fetch_changelog` and `proplist`. On newer versions, use `describe_routeros_fields` with `menu="/system/package/update"`, `operation="check-for-updates"` and `live=true` to see which fields are available. For example, 7.26rc4 advertised `vrf` and 7.25.3 rejected it.

`firmware_check` uses the fresh channel response for each device. `firmware_stage` checks the channel and both versions again before download. If they changed, check the device again before staging.

## Create a local support file

For [sup-output](https://manual.mikrotik.com/docs/cli-reference/system/sup-output/), use `run_routeros_health_check`. The output can contain private diagnostics. The tool leaves the file on the router.

```json
{
  "action": "/system/sup-output",
  "filename": "usb1/site",
  "output_width": 300,
  "as_value": true,
  "confirm_target": "/system/sup-output usb1/site"
}
```

The parent must exist and `usb1/site.rif` must be unused. Repeat the filename as supplied, including the suffix if present. To use the default, omit `filename` and confirm `/system/sup-output supout.rif`. Set `output_width` to 80–999 columns or use `unset_output_width=true` to send `!output-width`.

The native `append` flag can replace an existing support report. On CHR 7.17.2, 7.25.3 and 7.26rc4 the first bytes of the old report changed. Always choose a fresh name. With `append=true`, confirm `/system/sup-output usb1/site append`.

The tool waits for 100% and checks that the file is nonempty. For a progress sample, use `once=true` or `duration` (20 ms to 5 seconds) with optional `interval` (up to 25 intervals). `as_value=true` returns the last `created` percentage and `verified` flag. The router may keep working after the sample. Check the file before retrying. `without_paging` disables the console pager. `freeze_frame_interval` requires support on the selected command and was absent on RouterOS 7.17.2.

## Follow package download and installation

`firmware_stage` starts a [download](https://manual.mikrotik.com/docs/cli-reference/system/package/update/download/). `firmware_upgrade` with `confirm=true` starts an [installation](https://manual.mikrotik.com/docs/cli-reference/system/package/update/install/) that can reboot the device. Verify backup and recovery access first. Both operations accept `ignore_missing`. Enabling it allows the main RouterOS package to proceed when other packages are missing.

Use `ignore_missing="unset"` to send `!ignore-missing` on either operation or on [apply-changes](https://manual.mikrotik.com/docs/cli-reference/system/package/apply-changes/) through `apply_routeros_package_changes`. Omit the option to leave it out of the command.

To save one private text sample during an immediate download or installation, use `file="usb1/update.txt"` with `confirm_file="usb1/update.txt"`. For an existing text file, set `append=true` and `confirm_file="usb1/update.txt append"`. Omit timing and JSON options. The tool checks the status in the newly written bytes. A file may show only initial progress or contain a failure. Verify `firmware_status` after reconnecting and before retrying. Scheduled installations cannot save progress.

To start a download and sample it once, pass the following to `firmware_stage`

```json
{
  "once": true,
  "as_value": true,
  "proplist": ["channel", "installed-version", "latest-version", "status"]
}
```

Use `duration` with an optional `interval` instead of `once=true` for a bounded window. The same 5 second and 25 interval limits apply. Sampling does not stop the operation. For immediate package operations, `describe_routeros_fields` supports `menu="/system/package/update"` with `operation="download"` or `"install"`. CHR 7.25.3 advertised seven columns and 7.26rc4 also advertised `vrf`. Neither advertised `changelog` for these operations. The tool checks status even when omitted from `proplist`.

An early sample may still show `finding out latest version...`. Inspect `firmware_status` before retrying or installing. After reboot, reconnect and check the installed version. A dropped connection alone cannot confirm installation.

For a scheduled upgrade, omit progress options and provide `schedule_time` as `HH:MM:SS`. With no date, the tool uses the next occurrence on the router clock. An explicit `schedule_date` requires a time and must be in the future. Review an existing `mcp-firmware-upgrade` entry before scheduling another upgrade. The tool checks the router's actual `next-run` on a harmless temporary entry before attaching the install command. If the time differs, it removes only that new entry.

## Check device-mode and license progress

For [device-mode changes](https://manual.mikrotik.com/docs/system-information-and-utilities/device-mode/), inspect `get_device_mode` first. Use `update_device_mode_features` with physical access. Omit all progress options to leave the update running on the router after SSH disconnects. Check the returned `job_id` with `list_script_jobs` and `count_only=true` before confirmation. A count of one shows the job was active at that instant. Zero means it ended. After boot, read the requested feature with `get_device_mode`. A second request can cancel the first. The tool stops at three attempts. The `activation_timeout` window lasts 10 seconds to one day. A normal reboot cancels the change.

On CHR, check whether the host panel requests a graceful ACPI guest shutdown or actually powers off the VM. A reset uptime alone does not prove a cold power cycle. Sampling with `once=true` or a duration can consume an attempt and end the request when the SSH command exits. The countdown is a sample and `as_value=true` includes `pending_verified=false`. To save one private sample, set `progress_file="mode.txt"` and `confirm_file="mode.txt"`. For an existing file use `append=true` and `confirm_file="mode.txt append"`. Even with `duration`, the file can show a countdown after the job has exited. With file output, `as_value=true` returns the last new `update` and `pending_verified=false`. Never power cycle based on a sample alone.

For [CHR renewal](https://manual.mikrotik.com/docs/cli-reference/system/license/renew/), place progress options inside `manage_chr_license`'s `request` with `action="renew"`. Confirm the system ID and requested level. Only `status` is returned for sampled renewal. Check `get_license` and the account before any retry. Neither device-mode nor license progress supports `proplist`.

To save a private CHR sample, set `request.progress_file="renew.txt"` and `request.confirm_file="renew.txt"`. To extend an existing log, set `request.append=true` and `request.confirm_file="renew.txt append"`. Include `request.once=true` for one sample. A file receipt with `verified=false` can mean the router is still connecting.

## Check the selected IPv4 next hop

Use `check_ip_route` to ask RouterOS which next hop it selects for one destination. The [route check reference](https://manual.mikrotik.com/docs/cli-reference/ip/route/check/) lists the optional source and three output fields.

```json
{
  "dst_ip": "198.51.100.140",
  "src_ip": "192.0.2.1",
  "proplist": ["status", "nexthop"],
  "as_value": true
}
```

By default the tool reads once. For a text series, omit `as_value` and set `duration` to an integer number of seconds or a RouterOS time such as `800ms`. Use `interval` to space the readings. The maximum is 15 seconds and 25 intervals. Setting `once=false` alone selects three seconds. With `as_value=true`, a timed read still returns one result. RouterOS 6 supports local field selection but lacks `freeze_frame_interval` for this command.

A failed status can indicate an absent route or a blackhole. Keep `status` in the selection because both cases can omit `interface` and `nexthop`. Use `check_route_path` with `destination` and optionally `routing_table` to inspect all active covering prefixes and equal-cost choices. It also works on releases such as 7.17.2 that lack the check command. It cannot evaluate a source address. For the entire table use `get_routing_table`. On RouterOS 6, `main` selects routes without a routing mark. Use the complete table name on RouterOS 7. The route readers compare names as text because 7.25.3 and 7.26rc4 can resolve a partial name to a different table or an unknown name to `main`.

## Sign and enroll certificates

Use `sign_certificate` for a local template and `request_certificate_operation` with `request.action="create"` for a [certificate signing request](https://manual.mikrotik.com/docs/cli-reference/certificate/create-certificate-request/). Place progress inputs inside `request` for CSR creation. The CSR contains the challenge in readable text. Give the private key a separate passphrase. Keep both `certificate-request.pem` and `certificate-request_key.pem` secure. The tool checks both files and the encrypted key header on the router before reporting `done`.

- For [signing](https://manual.mikrotik.com/docs/cli-reference/certificate/sign/) and CSR creation, `as_value=true` waits for the result. Use `once=true` or a `duration` of 20 ms to 5 s to limit observation. Supply `interval` with a duration. Use `without_paging` to disable paging. CHR 7.17.2 lacks `freeze_frame_interval`. If RouterOS continues in the background, check the issued certificate or both files before retrying.
- To save a private log, set `progress_file="cert.txt"` and `confirm_file="cert.txt"`. To add to an existing text file, set `append=true` and `confirm_file="cert.txt append"`. Put all three fields inside `request` for CSR creation and keep `confirm_target="create site"` for template `site`. For signing and legacy ACME use the top-level fields. The log may contain only a spinner. Signing checks the original template ID and the new fingerprint. CSR creation checks both PEM headers on the router. A verified result covers the local operation only.
- Use `describe_routeros_fields` on `/certificate` with `operation=sign`, `create-certificate-request` or `enable-ssl-certificate` for the progress field. For `add-acme`, `add-scep` and `sign-certificate-request`, use `request.as_value=true` to obtain the local `.id`. Verify issuance, trust and service binding separately.
- `request_letsencrypt_certificate` supports progress on the [legacy command](https://manual.mikrotik.com/docs/cli-reference/certificate/enable-ssl-certificate/). Modern releases direct the client to `add-acme`. With `as_value=true` the new command returns a local record ID. A request to replace the private key, save progress, select a challenge type or use legacy sampling stops before migration. CHR 7.17.2 also advertised `type="http-01"` and `type="cloud-dns"`. The tool checks for `type` on the selected router. Verify issuance and service binding separately.
- For [SCEP](https://manual.mikrotik.com/docs/cli-reference/certificate/add-scep/), prefer a trusted HTTPS endpoint. CHR 7.17.2, 7.25.3 and 7.26rc4 rejected HTTPS in the lab. Only on a trusted isolated network, set `request.allow_http=true`, omit `challenge_password`, arrange manual approval and repeat the full address in `confirm_target`, for example `scep branch http://ca.example.org/scep`. The tool never switches transports automatically.
- `manage_local_certificate_access` with `as_value=true` returns an acknowledgement. The SCEP OTP stays on the router. Verify smart card state locally before another PIN attempt.

## Back up one certificate

For [certificate export](https://manual.mikrotik.com/docs/cli-reference/certificate/export-certificate/), use `export_certificate` for a public PEM certificate or a public PKCS#12 file from a row without a private key.

To back up an issued certificate with its key, provision a dedicated `MIKROTIK_CERT_EXPORT_PASSPHRASE` environment secret on the MCP host. Use a unique random passphrase of 12 or more characters within 256 bytes. Select the stable ID from `list_certificates`. Call `backup_certificate` over SSH with `id`, `type`, an unused `file_name` stem and `export_passphrase_ref="env:MIKROTIK_CERT_EXPORT_PASSPHRASE"`. Verify the device, SHA-256 fingerprint and destination files before repeating the preview's `confirm_target`.

The PEM option checks both files and the encrypted PKCS#8 header on the router. For PKCS#12 the tool checks that a nonempty archive appeared. Protect the files, verify restoration separately and remove temporary copies when finished. If the result is uncertain, check `list_files` before deciding whether to retry.

## Counter scope

`reset_routeros_counters` requires explicit confirmation. Use `scope: "item"` with a fresh ID for a single queue, bridge rule, Ethernet port or other supported row. Only tables with a separate `reset-counters-all` action accept `scope: "all"`. Use `scope: "global"` for IPv4 or IPv6 DHCP relay and incoming RADIUS totals. Omit the ID for all-row and global resets. Counter values can increase immediately after a reset.

Use `read_routeros_table` for read-only inventory of [Traffic Generator ports](https://manual.mikrotik.com/docs/cli-reference/tool/traffic-generator/port/) and [streams](https://manual.mikrotik.com/docs/cli-reference/tool/traffic-generator/stream/). The stream column `id` is distinct from the stable RouterOS row selector `.id`. Use the latter to select a row. Both views support filters and pagination without running a traffic test.

## Read existing traffic statistics

To check whether recording is active, use `read_routeros_settings` with `{"menu":"/tool/sniffer","value_name":"running"}`. The settings reader excludes filenames, capture filters and streaming destinations.

Use `read_routeros_table` for the last capture already in memory. The reader does not start or stop recording. An empty table can mean the data expired. The reader excludes packet contents, endpoint addresses and MAC addresses.

| RouterOS table                                                                        | Example fields                                                 |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| [Protocol](https://manual.mikrotik.com/docs/cli-reference/tool/sniffer/protocol/)     | `protocol`, `ip-protocol`, `port`, `packets`, `bytes`, `share` |
| [Connection](https://manual.mikrotik.com/docs/cli-reference/tool/sniffer/connection/) | `active`, `bytes`, `resends`, `mss`                            |
| [Host](https://manual.mikrotik.com/docs/cli-reference/tool/sniffer/host/)             | `rate`, `peak-rate`, `total`                                   |
| [Packet](https://manual.mikrotik.com/docs/cli-reference/tool/sniffer/packet/)         | `num`, `time`, `direction`, `size`, `dscp`                     |

For example, `/tool sniffer protocol print proplist=protocol,ip-protocol,bytes,share` maps to `{"menu":"/tool/sniffer/protocol","fields":["protocol","ip-protocol","bytes","share"]}`. One packet can contribute to multiple protocol and port rows, so adding every row's share can exceed 100%.

## Audit CALEA rule counters

`list_calea_rules` reads up to 128 rules per table. For larger tables use `read_routeros_table` with `{"menu":"/ip/firewall/calea","fields":["disabled","bytes","packets"],"limit":25}`. Pass the returned `next` as `offset` until it is null. The same fields are available on `/interface/bridge/calea`. Both readers omit match conditions and destinations.

On CHR 7.26rc4 the IP table rejected `print count-only` and `print as-value`. The reader counts matching IDs and reads the requested page by ID. Use page sorting on this table. Grouping and table-wide sorting are unavailable.

## Remove one row

`remove_routeros_item` is a dangerous operation. Its menu enum is independent of the inventory reader. Review a fresh listing, confirm the device and row with the operator, and check recovery options first. For Dude-managed records, also verify the downstream device. Set `confirm_target` to the exact menu, one space and the same stable ID. A separate reason is required by the registry. The tool checks that one row exists before removal and verifies that the ID disappears. It cannot undo deletion or guarantee that a dynamic row will stay absent. If the read-back fails, inspect the table before taking further action.

For a [WiFi registration](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/registration-table/), [legacy wireless registration](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/registration-table/), [CAPsMAN registration](https://manual.mikrotik.com/docs/cli-reference/caps-man/registration-table/) or [legacy remote CAP](https://manual.mikrotik.com/docs/cli-reference/caps-man/remote-cap/), use wired management. Removing a CAP can interrupt every client it serves. Use `read_routeros_table` for a fresh ID. Call `remove_routeros_item` with `confirm_target="preview"`, inspect the device, menu, row ID, MAC and interface or CAP name, then repeat the returned `confirm_target` only after approval. The router checks the identifiers again before removal. Verification covers the original ID. A client or CAP may reconnect immediately.

## Read global settings

`read_routeros_settings` reads a single settings menu. For example, choose `/user-manager/database` for the database path, size and free disk space, or `/ip/proxy/lookups` for lookup totals. The router selects named properties before sending the response. The MCP server checks the returned keys again. A missing property may be unavailable on this version or excluded from the projection.

### Read settings with get

For a single field use `{"menu":"/system/clock","value_name":"time"}`. For `:put [/system clock get]` use `{"menu":"/system/clock","get_all":true}`. The router returns only approved public fields. A bare clock, NTP client or system resource query still suggests the dedicated summary. Use `values=config` or `values=all` with `get_all` on device mode, Wi-Fi dashboard settings and apptraffic. String formatting requires a named field.

[MQTT](https://manual.mikrotik.com/docs/cli-reference/iot/mqtt/) and [The Dude settings](https://manual.mikrotik.com/docs/cli-reference/dude/settings/) expose no public field names on CHR 7.25.3 and 7.26rc4. Use `{"menu":"/iot/mqtt","get_all":true}` or `{"menu":"/dude/settings","get_all":true}`. The reader returns `values: {}` only when the device confirms an empty result. A disabled Dude server produces an error. For broker entries use `list_iot_mqtt_brokers`. For server status use `get_dude_status` with `section=server`.

### Read durations without losing precision

Use `read_routeros_settings` for the [DNS cache limit](https://manual.mikrotik.com/docs/cli-reference/ip/dns/) and `read_routeros_table` for a [static record's TTL](https://manual.mikrotik.com/docs/cli-reference/ip/dns/static/). On CHR 7.26rc4 the default one-week cache limit appears as `1w00:00:00`. A 135 ms BFD receive interval appears as `00:00:00.135`. The inventory tools convert duration values to RouterOS text before JSON encoding, which can otherwise turn a week into a January 1970 date and round milliseconds down to zero.

Interpret each field in its menu. For example, `expires` is time remaining for an RPKI session and a calendar deadline for a Back to Home file. Values such as `never` stay unchanged.

## Configure a settings menu

For [DNS](https://manual.mikrotik.com/docs/cli-reference/ip/dns/), `set_dns_servers` accepts `max_udp_packet_size` from 64 to 65507 bytes and `cache_size` from 64 to 4294967295 KiB. Size the cache for the device's memory. The ordinary query and TCP session limits accept zero, which can interrupt service. Keep both DoH limits positive. The same ranges apply to the corresponding hyphenated fields in `reset_routeros_properties`.

### DNS record and resolver changes

Supply whole seconds for `cache_max_ttl`, `address_list_extra_time` and [static DNS](https://manual.mikrotik.com/docs/cli-reference/ip/dns/static/) `ttl`. RouterOS drops the fraction from `1250ms` on these fields. `query_server_timeout` and `query_total_timeout` take whole milliseconds starting at 1 ms. `doh_timeout` also accepts zero. The maximum is 4294967295 in the corresponding unit.

The `vrf` setting selects the network where the resolver answers remote clients. To route an upstream query through another VRF, use a server such as `192.0.2.53@blue` on a compatible router. CHR 7.17.2 rejects this syntax. Omitting `servers` preserves the current list. An empty array clears static upstream servers. Use `mdns_repeat_ifaces=""` to stop mDNS repetition.

Pass `disabled` explicitly to reset a static record. A bare reset can enable a record and retain its data, including an old MX preference or TXT value. Supply the desired type and data together. The reset clears the previous selector when switching between `name` and `regexp`. For an edit, send `name=""` and the new `regexp` together. The tool clears `match-subdomain` on RouterOS 7 because it requires a literal name. To remove an explicit forwarding target, supply `forward-to=""` in a reset or `forward_to=""` in an edit. The tool sends `0.0.0.0` because an empty CLI argument can leave the old target in place.

For a [forwarder](https://manual.mikrotik.com/docs/cli-reference/ip/dns/forwarders/) reset, supply `name`, `disabled` and at least one resolver list. Omitted lists are cleared. Use `verify-doh-cert=true` when resetting a group or the global resolver with DoH servers. CHR 7.17.2, 7.25.3 and 7.26rc4 omitted the forwarder certificate flag on readback. If the result reports this flag as unconfirmed, check the existing group before retrying. The global resolver exposes a separate flag.

For [IPv4](https://manual.mikrotik.com/docs/cli-reference/ip/settings/), `update_ip_settings` requires at least 1024 neighbor entries. Where supported, `ipv4_high_fragment_thresh` must exceed 262144 bytes. For [IPv6](https://manual.mikrotik.com/docs/cli-reference/ipv6/settings/), use `update_ipv6_settings` with `min_neighbor_entries <= soft_max_neighbor_entries < max_neighbor_entries`. The hard limit starts at 128. For partial IPv6 edits, the tool reads the omitted limits and checks the resulting values together. It writes only the requested fields. For example, with a soft limit of 1024, lowering the hard limit to 1024 requires lowering the soft limit in the same request. Both tools check the saved neighbor limits. If verification fails, inspect the settings before retrying.

CHR 7.25.3 and 7.26rc4 cap both hard limits at 2147483647. CHR 7.17.2 advertises a wider range. The following inputs were unavailable on the indicated CHR builds.

| Version            | IPv4                                                                                        | IPv6                                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 7.17.2 and 6.49.18 | `ipv4_fragment_time`, `ipv4_high_fragment_thresh`                                           | `accept_router_advertisements_on`, `disable_link_local_address`, `allow_fast_path`                                                                       |
| 6.49.18 also lacks | `ipv4_multipath_hash_policy`, `tcp_timestamps`, `icmp_errors_use_inbound_interface_address` | `disable_ipv6`, `min_neighbor_entries`, `soft_max_neighbor_entries`, `multipath_hash_policy`, `stale_neighbor_timeout`, `stale_neighbor_detect_interval` |

On RouterOS 6 with the IPv6 package enabled, set only `max_neighbor_entries` to change the IPv6 neighbor cache ceiling.

The [OSPF domain tag](https://manual.mikrotik.com/docs/cli-reference/routing/ospf/instance/) and [routing rule](https://manual.mikrotik.com/docs/cli-reference/routing/rule/) fields `realm` and `min_prefix` accept unsigned 32-bit integers where available. CHR 7.17.2 lacks `realm`. A disabled rule can store `min_prefix=129`, but no IPv4 or IPv6 prefix is that long. Check the intended route selection separately.

`configure_routeros_settings` uses the selected menu's field list. Omit `properties` to see the accepted names without sending a command. For example, `/user/settings` exposes the category and length requirements for new passwords. A settings change requires a reason and a matching `confirm_menu`. Provide booleans for `switches` and scalar strings or numbers for `values`. The server rejects the entire request if any field is invalid. The router validates device-specific values and combinations. Read the settings again after the change. Never include secret material or script source in property values.

### Select routing IDs, tables and rules

Use `list_routing_ids` and `list_routing_tables` to read stable row IDs. On CHR 7.17.2, 7.25.3 and 7.26rc4 multiple rows could have the same name. To select one, supply its current `name` and `row_id` together. Updates, toggles and removal require one static match. For example, `update_routing_id` with `{"name":"edge","row_id":"*B","id":"192.0.2.1"}` changes the fixed IPv4 identifier on row `*B`. Use `new_name` to rename the selected row.

- For [router ID election](https://manual.mikrotik.com/docs/cli-reference/routing/id/), `select_dynamic_id` takes comma-separated flags. To prefer the lowest active address in a VRF, use `only-active,only-vrf,lowest` with the exact `select_from_vrf` name. Clear a fixed ID with `unset: ["id"]`. An empty reset clears all three settings and can change the ID used by OSPF or BGP.
- For a [routing table](https://manual.mikrotik.com/docs/cli-reference/routing/table/), `add_routing_table` defaults to `fib=true`. Copies inherit the source flag unless overridden. An empty reset clears it. Include `fib: true` to keep installing the table's routes in the forwarding plane.
- For [policy rules](https://manual.mikrotik.com/docs/cli-reference/routing/rule/), use `rule_id` from `list_routing_rules`. Supply full table, routing mark and interface names. Only lookup actions store `table` and `realm`. Switching to `drop`, `unreachable` or `mangle` can discard both settings. An empty reset can retain the lookup action and table while clearing **every match condition**. Stage changes disabled and review before enabling. Use `update_routing_rule` for partial edits.

In `reset_routeros_properties`, supply native keys such as `select-dynamic-id` and `src-address`. On CHR 7.25.3 and 7.26rc4 the rule property `vrf` is a boolean switch. CHR 7.17.2 and 6.49.18 lack that switch, `chain`, `realm` and the `mangle` action. On 6.49.18 the rule tools use `/ip route rule` with IPv4 hosts or aligned networks. Copies support `place_before`. Use individual updates there because `min_prefix` and the v7 reset operation are unavailable.

### Check gateway health and route policy

Use `update_routing_settings` for [routing settings](https://manual.mikrotik.com/docs/cli-reference/routing/settings/). For routes using `check-gateway=ping`, set `check_gateway_ping_interval` from 100 ms to 10 minutes and `check_gateway_ping_timeout` from 1 ms to 1 second. Both require whole milliseconds. The router tolerates `check_gateway_ping_count` missed replies (0–65535). With the default of 2, the third consecutive miss marks the gateway unreachable.

Supply the complete comma-separated order in `policy_rules`. Before attaching `connected_in_chain` or `dynamic_in_chain`, verify that the filter accepts management routes and arrange independent access. An enabled rule alone cannot guarantee reachability. To detach a filter, use `unset` with its field name. On CHR 7.25.3 and 7.26rc4 an empty reset retained both chains. The tools write empty strings and check the stored values when detaching. On CHR 7.17.2 only `single_process` was available in this menu. Reboot separately to apply a process change.

### Choose system dashboard uplinks

Read [`/system/dashboard/settings`](https://manual.mikrotik.com/docs/cli-reference/system/dashboard/settings/) with `read_routeros_settings`. An empty `values` object means there is no override. An explicit `{"uplink-interfaces":[]}` selects an empty list.

In `configure_routeros_settings`, set `menu` and `confirm_menu` to `/system/dashboard/settings`. Pass `{"uplink-interfaces":"ether1,WAN Test"}` in `properties` using exact interface or interface list names, or their stable IDs. The tool resolves the IDs and checks the saved names in order. An empty string sets an empty list. Use `unset: ["uplink-interfaces"]` to restore the default. For `reset_routeros_properties`, preview with `properties: {}` to clear the override and review the command before confirming. To read the resulting bandwidth counters, use `read_routeros_dashboard` with `request.action` set to `/system/dashboard/show`.

### Rotate the current RouterOS password

Use [`change_password`](https://manual.mikrotik.com/docs/cli-reference/password/) for the account used by the current connection. Pass `old_password` and `new_password` through the credential inputs. The tool repeats the new value for `confirm-new-password`. Keep both passwords out of comments and free text. With `as_value=true`, the tool checks the response type and length on the router and returns `[]` for the native empty receipt.

The tool leaves the saved connection settings unchanged. Update the stored credential and verify access on a fresh connection. An existing SSH session can stay open after rotation. If the result is uncertain, verify access before making another change.

### User Manager credentials

Use `configure_routeros_settings` with `menu` and `confirm_menu` both set to
`/user-manager/advanced`. Verify the intended account before each change.

- Set `web_private_password` on its own for the private voucher and report folder.
  A blank `web-private-username` keeps the folder inaccessible.
- While `paypal-allow=no`, set `paypal_password`, `paypal_signature` or both.
  This operation leaves the payment and sandbox switches unchanged.

Keep these inputs separate from `properties` and `unset`. The router acknowledges
the write. The tool does not read the credentials back or contact PayPal.

## Match an exact route destination

Use `exact_dst` on `list_routes` or `list_ipv6_routes`, or filter by `dst-address` in `read_routeros_table`. For [IPv4 routes](https://manual.mikrotik.com/docs/cli-reference/ip/route/) and [IPv6 routes](https://manual.mikrotik.com/docs/cli-reference/ipv6/route/), request `fields: ["dst-address", "comment"]` to distinguish entries without changing the default summary.

RouterOS 7 can store `2001:db8::27` and `2001:db8::27/128` as separate destinations. Keep the suffix returned for the selected row. RouterOS 6 stores bare hosts as full-width prefixes, so exact lookups there add `/32` or `/128` when needed. Expanded IPv6 input also works for `get_ipv6_route` and exact filters. Regular expressions match the router's spelling.

For routes, [interfaces](https://manual.mikrotik.com/docs/cli-reference/interface/) and [DHCP servers](https://manual.mikrotik.com/docs/cli-reference/ip/dhcp-server/), `where: "disabled=yes"` selects disabled entries. The tool sends native boolean comparisons for common flags because RouterOS 6.49.18 and 7.17.2 can miss matches when the value is quoted. Use `!disabled` to include entries where the flag is absent. An explicit `disabled=no` requires a stored negative value and can miss dynamic entries. In text comparisons such as `comment="yes"`, the value remains a string.

On supported [IPv4](https://manual.mikrotik.com/docs/cli-reference/ip/route/) and [IPv6](https://manual.mikrotik.com/docs/cli-reference/ipv6/route/) routes, request `suppress-hw-offload` for the configured policy and `hw-offloaded` for the current state. An explicit `suppress-hw-offload=no` permits hardware offload without guaranteeing it. Use `describe_routeros_fields` with `live: true` for the operation you intend to run. CHR 7.17.2 accepted both settings in lab tests. CHR 7.25.3 and 7.26rc4 omitted this field.

## Reset a static route

Read the current `.id`, `dst-address`, `routing-table` and forwarding settings with `read_routeros_table`. Use `change_static_route` for a targeted edit. If the listing returns a bare address, it checks that host with and without `/32` or `/128` on the same static row.

For `reset_routeros_properties`, supply the menu, a stable `id` and `properties`. Check the preview and management path before repeating the request with `confirm_target`. A reset can affect reachability. Stage changes with `disabled=true` when appropriate.

- The [combined route table](https://manual.mikrotik.com/docs/cli-reference/routing/route/) is documented as read-only. CHR 7.26rc4 accepted `/routing/route/reset` on static IPv4 and IPv6 routes with `disabled` and `comment`. The gateway or blackhole flag survived. Distance, scope, target scope, gateway checks, preferred source and VRF interface overrides were cleared. Omitted comments persisted. Use an empty comment to clear one.
- On supported devices, include `"suppress-hw-offload": true` in `properties` to keep a route excluded from hardware offload after reset. Check the preview before confirming.
- On `/ip/route` and `/ipv6/route`, repeat the gateway or `blackhole=true` to retain it. Omitting both can remove the next hop. The tool rejects an enabled unicast route without a gateway and rejects a gateway combined with `blackhole=true`. Review omitted settings after the reset.

## Reset an isolated Fantasy routing rule

Use `read_routeros_table` for `/routing/fantasy` with `show_ids=true`. Inspect the device with `describe_routeros_fields`, `operation=reset` and `live=true`. Preview a disabled lab rule with `manage_fantasy_routes` and repeat the returned `confirm_target` to apply the change.

```json
{
  "action": "reset",
  "id": "*A",
  "dst_address": "192.0.2.0/24",
  "prefix_length": "28-30",
  "gateway": "ether1",
  "count": 2
}
```

Replace the example ID and gateway with the values from your lab. The command keeps the rule disabled. CHR 7.26rc4 retained omitted fields, even an IPv6 prefix range after a change to an IPv4 destination. Supply both fields together when changing address families. The tool checks the retained value on partial edits and validates both before activation. Send empty strings to clear `comment` and `seed`. The router accepted `offset` but did not return it on readback. An unconfirmed result can mean other changes already applied. Inspect the returned ID before retrying.

Keep activation separate. Generated routes can affect forwarding and redistribution. On CHR 7.25.3 even `count=0` generated one route when enabled.

## Check HTTP transfer status

Use `fetch_from_router` for one authorized GET or HEAD. HTTPS always validates the certificate and the router follows no redirects. You can state these settings explicitly with `check_certificate=true` on HTTPS and `http_max_redirect_count=0`. Use the final approved URL.

```json
{
  "url": "https://example.org/status",
  "proplist": ["status", "code", "downloaded"],
  "as_value": true,
  "without_paging": true
}
```

Use `proplist` to select transfer metadata. The tool still checks completion and HTTP status when you omit those columns. For selected public fields from the response body, use `json_fields` alone on an HTTPS GET. The [Fetch counters](https://manual.mikrotik.com/docs/system-information-and-utilities/fetch/) use rounded KiB. A saved file also has an exact `size_bytes` from the router.

Use `once=true` only for a progress snapshot. It can return `connecting` before the server sees any request. Include `status` if selecting columns. Omit `once` to verify completion. Confirmed HTTPS requests and file transfers always wait for completion.

## Transfer a data file from or to a router

Use `transfer_router_file` for one authorized [RouterOS Fetch](https://manual.mikrotik.com/docs/cli-reference/tool/fetch/) transfer. For HTTP checks, use `fetch_from_router`. On CHR 7.26rc4, RouterOS rejected a separate remote path even with only a mode and address. The tools put the remote path in the URL and keep the local path separate.

For SFTP, verify the server fingerprint independently. Pin its key with `pin_router_ssh_host` if needed. The router must have [known host validation](https://manual.mikrotik.com/docs/cli-reference/ip/ssh/) enabled and an empty trusted subnet list. The tool checks the pin at transfer time and always sends `sftp-known-hosts-ignore=no`. Supply `user`, `password` and `expected_fingerprint` separately. Keep secrets out of the reason.

| Direction | Source                   | Destination                                         | Example confirmation                                      |
| --------- | ------------------------ | --------------------------------------------------- | --------------------------------------------------------- |
| Download  | `src_path` on the server | Unused `dst_path` on the router                     | `DOWNLOAD sftp 192.0.2.2 22 public.txt files/copy.txt`    |
| Upload    | `src_path` on the router | `dst_path` on the server, possibly replacing a file | `UPLOAD-REPLACE sftp 192.0.2.2 22 out.txt files/copy.txt` |

Use relative paths without a leading slash. For downloads, check available space and the parent directory. The tool stages a temporary file before renaming it and reports the saved size in bytes. Check for a leftover `.part` file after a failure. For uploads, set `upload=true` and confirm `expected_size_bytes` from the local file. A successful response reports RouterOS transfer metadata in rounded KiB. Check the content on the destination server independently before retrying an uncertain upload.

FTP (port 21) and TFTP (port 69) require `acknowledge_plaintext=true`. Reserve them for non-sensitive data on trusted networks. FTP transmits credentials in clear text. TFTP only downloads and takes no credentials. These protocols support `ascii` for text transfers. The RouterOS TFTP server in the test lab matched the request as `/public.txt`, including the leading slash.

## Save an HTTPS response on the router

For a status check, use `fetch_from_router`. To store a response, use `send_routeros_https_request` with a reviewed HTTPS URL, a new relative `dst_path` under an existing directory and sufficient free space. For example, use the following arguments after creating the `reports` directory and substituting an authorized endpoint.

```json
{
  "method": "get",
  "url": "https://example.org/status",
  "output": "file",
  "dst_path": "reports/status.txt",
  "as_value": true,
  "confirm_request": "GET https://example.org/status file reports/status.txt",
  "reason": "Save a status report for review"
}
```

Include any explicit address or VRF between the URL and `file` in the confirmation. The default is `output=none` unless `dst_path` is present. The deprecated `keep_result` flag is an alternative to `output`. RouterOS rejects requests containing both. File downloads require a response body, so HEAD cannot save a file. The tool rejects package, firmware and auto-import paths. TLS certificate verification stays enabled and redirects are disabled.

The tool downloads to a temporary sibling file and renames it after a finished 2xx transfer. It checks the destination again and verifies the file size. If the operation is unconfirmed, check the destination and any reported `.part` file with `list_files` before retrying. A remote write may have succeeded. Review the file before using it. The reported size does not establish content integrity.

Use `as_value=true` to return selected transfer metadata in JSON. RouterOS reports transfer counts in KiB with rounding. The tool adds `size_bytes` from the saved file. Response bodies and headers are omitted. See the [RouterOS Fetch command reference](https://manual.mikrotik.com/docs/cli-reference/tool/fetch/).

## PON interfaces and Netinstall clients

Use `read_routeros_table` to identify a PON interface on RouterOS 7.26. On a disabled interface, use `edit_routeros_item` with `/interface/ethernet/pon` or `/interface/ethernet`, the current row ID and the exact confirmation target. The tool checks the device's command tree and requires the disabled interface to appear in the PON menu before sending any registration values. Keep other Ethernet changes separate.

Use only values assigned to this unit by the operator. Supply `equipment-id`, `vendor-id`, `hw-version`, `sw-version` and `omcc-version` in `properties`. Use the separate `pon_loid`, `pon_loid_password`, `pon_ploam_password`, `pon_registration_id` and `pon_serial_number` inputs over a trusted connection. Keep those values out of comments and audit reasons. The tool checks public settings after the write. It never reads registration secrets. Verify registration independently after enabling the interface.

To reset a [PON interface](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/pon/), use `reset_routeros_properties` with `/interface/ethernet/pon` and the stable ID from that menu. Repeat the current name and `disabled=true`. Keep the parent Ethernet port disabled, idle and outside any master interface. Use the same separate `pon_*` inputs to replace configured registration values. An omitted registration field must be empty on the device. Omitted public settings may return to defaults.

To reset Ethernet and PON together, use `/interface/ethernet` with the Ethernet ID, factory MAC and at least one PON equipment or registration field. Both paths check PON membership before writing and compare supplied registration values on the device without returning them. Review the preview before returning `confirm_target`. Check actual optical registration separately. CHR has no optical hardware and can accept unsupported options without applying them.

The [Netinstall package](https://manual.mikrotik.com/docs/getting-started/installation-and-upgrade/netinstall/netinstall-package/) populates `/tool/netinstall/devices` from client BOOTP requests. Use `read_routeros_table` to check observed clients. On CHR 7.26rc4, console inspection listed `devices add copy-from`, but adding an empty record or copying a nonexistent ID failed. A standard iPXE boot did not populate this list. No copy of a real RouterBOOT client has been verified. For an offline server specify a package version and check the rule's `invalid` flag. An unavailable update channel can invalidate the rule.

### Netinstall rule scope

Use the full interface name for staging, editing and resetting a rule. RouterOS may
resolve an abbreviation such as `eth` to `ether1`. The tools check the name first.

To remove a MAC restriction, read the current rule, disable it, and call
`edit_routeros_item` with `unset=["mac-address"]`. Append the current MAC to
`confirm_target`, for example `/tool/netinstall *A 02:00:00:00:00:01`.
The write matches the ID, disabled state and MAC. The rule stays disabled.
To target one replacement device, set its unicast MAC instead.

Enabling a rule without a MAC restriction can expose every booting device on
the segment to installation and data loss. Isolate the network and review
the affected devices first. Only for this case, pass the exact interface name
in `confirm_netinstall_interface` to `set_routeros_item_enabled`.
Omit that input when the rule still targets one MAC or when disabling a rule.

## Web proxy and rule order

For [HTTP connections](https://manual.mikrotik.com/docs/cli-reference/ip/proxy/connections/), use `read_routeros_table` with `menu="/ip/proxy/connections"` and `where="client"` to identify the requesting host. The server row reverses the addresses. For [SOCKS connections](https://manual.mikrotik.com/docs/cli-reference/ip/socks/connections/), select `/ip/socks/connections` and include the port in endpoint filters. Use the complete HTTP `state` or SOCKS `type` for equality and inequality, such as `tx-body` or `out`.

Use `monitor_web_proxy` for one sample. Select counters with `proplist`, for example `["status", "requests", "hits"]`. Set `as_value` to true for JSON. For cached objects, `read_routeros_table` can select `last-modified` and `last-accessed` alongside the time fields. The tool reads a single selected field through a filtered print because CHR 7.26rc4 returned null for a native cache get on an existing row. The projection omits URLs.

In `update_web_proxy`, use a comma-separated list for multiple ports. Cache sizes are in KiB. RouterOS interprets `1.5M` as 1500 KiB. A maximum cache size of zero disables caching and 4294967295 means unlimited. Use whole seconds for `max_fresh_time`. Clear the administrator with an empty string.

For `move_web_proxy_access_rule`, `move_filter_rule` and `move_ipv6_filter_rule`, `destination` is the final zero-based position across the entire table. To put the first of three rules last, select the first rule by its stable ID and use destination 2. The tools read the order back after moving the rule.

## Send an e-mail or SMS once

For [router e-mail](https://manual.mikrotik.com/docs/cli-reference/tool/e-mail/send/), pass the recipient list in `to` and supply `subject`. Review all attachments and recipients, including `cc`. The router can accept a command before SMTP rejects an address. `send_router_email` checks the shared `last-status` before sending, skips a busy router and checks again for up to two seconds after the command returns. Other senders can change that status. Avoid concurrent mail jobs when checking a specific submission.

For [SMS](https://manual.mikrotik.com/docs/cli-reference/tool/sms/send/), supply `port`, `phone_number` and `message` to `send_sms`. Request a carrier report with `status_report_request=true` when the modem supports it.

Both tools accept `as_value=true` for RouterOS `as-value`. An empty array (`[]`) indicates an empty command receipt, with SMTP success also checked for e-mail. Recipient delivery remains unverified. When the result is uncertain, check the router logs or the modem before retrying. Neither tool automatically resends. The activity history omits outbound message arguments and responses.

## Wake a device on its LAN

For [Wake-on-LAN](https://manual.mikrotik.com/docs/cli-reference/tool/wol/), call `wake_on_lan` with the target adapter's unicast MAC and the exact name or stable ID of the running interface on its LAN.

```json
{ "mac": "02:00:00:00:00:05", "interface": "bridge-lan" }
```

An explicit interface sends an Ethernet broadcast with EtherType `0x0842`. The tool rejects empty names, abbreviations, unknown interfaces and disabled ports without falling back to UDP.

Omit `interface` only when you intend to broadcast to `255.255.255.255` on UDP port 9 through the main default route. This can point to the WAN. The tool checks for an active forwarding default route and excludes policy-only and discard routes.

`as_value=true` still requests a wake packet. RouterOS returned an empty array on CHR 6.49.18, 7.17.2, 7.25.3 and 7.26rc4. Neither the array nor the text response confirms delivery. Check the target independently before retrying.

## User Manager accounting and active logins

Use `list_user_manager_sessions` with `show_ids=true` to see the stable row IDs. Keep `acct_session_id` as text so that leading zeros survive. A row can contain several RADIUS messages. For example, `status_filter="stop"` finds a session that received both start and stop messages. The `status` filter on `read_routeros_table` for `/user-manager/session` uses the same membership test. Select `ended_only` or `active_only` individually.

Use `copy_user_manager_session` only when you intend to duplicate a historical accounting record. **The duplicate includes usage counters and can inflate reports.** It does not reconnect the user. Match `copy_from` to the stable row ID, provide `expected_user` and `expected_acct_session_id`, supply an audit `reason`, and explicitly confirm with `confirm_duplicate_accounting=true`. The tool requires a single inactive match with an end time. If verification fails, inspect both IDs before any retry.

For current router management sessions, use `get_active_users` with `detail=true` for group, RADIUS and RoMON information. Filter by `user_id` and the exact printed `when` value to check a session. Set `by_romon` to a boolean or the agent MAC. Use the management session's `.id`, address and login time with `disconnect_user`.

Omit `method` for automatic selection. [RouterOS 7.20](https://forum.mikrotik.com/t/v7-20-stable-is-released/265196) renamed `/user active request-logout` to `/user active remove`. With an unknown release, the default remains `request-logout`. Set `method` only to pin one spelling. The tool rejects conflicting selections on known versions. On CHR 6.49.18 neither command exists. The tool protects the management account and checks the session identity before sending a single command. For an uncertain result, refresh `get_active_users` before deciding whether another request is appropriate.

For [active sessions](https://manual.mikrotik.com/docs/cli-reference/user/active/) on RouterOS 6.49.18, `detail=true` applies your filters before reading the matching IDs on the device. This includes RADIUS status even though the older print command omits it. If a session ends during the read, refresh the list before choosing a session.

Use `list_mac_server_sessions` for [MAC-Telnet rows](https://manual.mikrotik.com/docs/cli-reference/tool/mac-server/sessions/). Select `interface_filter`, `src_address` or inclusive `min_uptime_seconds` and `max_uptime_seconds`. The IDs from `show_ids=true` belong to this table only. MAC WinBox sessions are excluded. On RouterOS 6, the tool reads IDs with `print as-value` because `show-ids` fails.

A row with an all-zero source MAC can remain after a terminal closes. Confirm the login with `get_active_users` and `via="mac-telnet"`. Use the separate active-user ID for `disconnect_user`.
On isolated CHR 7.17.2, 7.25.3 and 7.26rc4, setting the existing source address returned internal error 3. Reset timed out and both the MAC session and login disappeared. Check the current login before taking any other action. On 6.49.18 the source address differed from the active login after a rejected write.

Both `update_mac_server` and `update_mac_winbox` require an exact interface-list name. Check management connectivity before changing either list.

For [802.1X clients](https://manual.mikrotik.com/docs/cli-reference/interface/dot1x/client/), supply the EAP identity and a comma-separated list such as `eap-peap,eap-mschapv2`. Set `check_certificate` only on RouterOS 7.26 or later. To stage a copy, supply replacement credentials and `disabled=true`. To clear an outer identity, use `anonymous_identity=""`. Use `certificate="none"` to remove a certificate reference. The tool verifies public settings by row ID. It does not retrieve the password or test authentication.

For [802.1X servers](https://manual.mikrotik.com/docs/cli-reference/interface/dot1x/server/), use a stable `server_id` or an exact interface name. The tool resolves the ID once and checks it after a move or removal. Use `disabled=true` when staging a copy. Guest VLANs require `dot1x` without `mac-auth`. VLANs accept IDs 1 through 4094. Pass `none` to clear a VLAN or the reauthentication period, including on copies.

Use `auth_timeout` and `retrans_timeout` in 10 ms increments starting at 100 ms. Use whole seconds for `reauth_period` and `interim_update`. The legacy `reauth_timeout` is an alias of `reauth_period`. Only one can be set or cleared per request. MAC-specific settings are visible for verification when MAC authentication is active.

Use `manage_radio_association` during a supervised pairing window. For [WiFi wps-client](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/wps-client/), supply the exact AP MAC, SSID, a new profile name and optionally the trusted AP's `dpp_uri`. Check the source of the QR code first. The URI must contain a public bootstrap key and any embedded MAC must match the selected AP. The legacy Wireless menu does not accept this option. Both clients and the legacy repeater accept `duration` (1 second to 2 minutes, default 15 seconds) and `interval` (20 ms to 5 seconds). Check association separately after submitting the request.

For [WiFi roam](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/roam/), select a running station by its latest `id` and supply the target AP's `mac`. These map to RouterOS `number` and `addr`. WiFi roam and WiFi wps-client accept `as_value=true` to return `{"submitted":true,"association_verified":false}`. Verify the connected AP separately. WiFi wps-client also accepts `without_paging` and `freeze_frame_interval` for display refresh in whole milliseconds from 20 ms to 30 seconds, within the pairing timeout. The tool requests only the status column and discards the raw pairing response.

Check `radius-mac-format` for the selected menu using `describe_routeros_fields`. [HotSpot](https://manual.mikrotik.com/docs/cli-reference/ip/hotspot/profile/) supports seven uppercase formats. [Legacy wireless](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/security-profiles/) also supports lowercase. 802.1X supports only colon, hyphen or no separator in either case.

For 802.1X sessions, select `username` and `auth-info` explicitly in `read_routeros_table` on `/interface/dot1x/server/active`. The default projection omits these fields.

## Configure RADIUS clients

Use `add_radius_server` with an IPv4 or IPv6 address and an optional `@VRF` suffix. The source address takes a plain IP. Omit `service` when staging a fresh entry without services. Select any of `ppp,login,hotspot,wireless,dhcp,ipsec,dot1x` before using it. A server with `accounting_backup=true` receives accounting copies only. Both timeout fields accept whole milliseconds from 10ms to 60s.

Use the returned stable ID for changes. Entries can share an address. For a copy supply `copy_from`, an unused address, services and `disabled=true`. The default transport for copies is UDP and requires a new shared secret, including when the source uses RadSec. For RadSec specify `protocol=radsec` and a client certificate with its private key. See the [RADIUS guide](https://manual.mikrotik.com/docs/authentication-authorization-accounting/radius/) for trust requirements.

On `update_radius_server`, use `unset: ["src_address", "called_id"]` to restore automatic source selection and clear a Called-Station-Id restriction. Clearing `service` deselects all services. Clearing `certificate` selects `none` and can interrupt RadSec. The [incoming listener](https://manual.mikrotik.com/docs/cli-reference/radius/incoming/) uses `accept`, `port` and `vrf` for UDP. RadSec can receive requests over the TLS connection even when UDP is disabled.

## Configure PIM-SM

Start with `add_pimsm_instance`. Use `afi=ip` or `afi=ipv6`. The `ipv4` alias maps to `ip`. The [instance](https://manual.mikrotik.com/docs/cli-reference/routing/pimsm/instance/) RP hash mask permits 0 to 32 bits for IPv4 and 0 to 128 for IPv6. The manual marks `ssm-range`, `crp-advertise-contained` and `bsm-forward-back` as unimplemented. RouterOS can store those fields without applying their intended routing behavior.

Use `list_pimsm_instances`, `list_pimsm_interface_templates` and `list_pimsm_rps` to obtain stable IDs. On RouterOS 7, a new [interface template](https://manual.mikrotik.com/docs/cli-reference/routing/pimsm/interface-template/) requires an instance. You can omit `interfaces`. A copy can inherit both fields. Use comma-separated host addresses without a prefix or interface suffix for `source_addresses`. A static RP uses a single host address and an optional multicast group or prefix of the same family. Copies can inherit these values.

| Settings                                                                                                   | Input                                                                               |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `switch_to_spt_interval`, `hello_period`, `hello_delay`, `join_prune_period`                               | 0 to 4294967295 whole seconds                                                       |
| `override_interval`, `propagation_delay`                                                                   | 0 to 4294967295 whole milliseconds, for example `2.5s`                              |
| [IGMP/MLD template](https://manual.mikrotik.com/docs/cli-reference/routing/pimsm/igmp-interface-template/) | All three query timers take 1 to 3600 whole seconds. Robustness ranges from 1 to 7. |
| [BSR candidate](https://manual.mikrotik.com/docs/cli-reference/routing/pimsm/bsr/candidate/)               | Priority from 0 to 255. Hash mask from 0 to 31 bits for IPv4 or 0 to 127 for IPv6.  |
| [RP candidate](https://manual.mikrotik.com/docs/cli-reference/routing/pimsm/bsr/rp-candidate/)             | Priority from 0 to 255 and holdtime from 150 to 65535 seconds.                      |

CHR 7.17.2 can store unsigned 32-bit values for both candidate priorities and the RP holdtime. The tools accept this range on that build. Use the table limits for portability. Readback on a disabled row does not establish what a live peer receives.

Use `add_routeros_item` for the IGMP template and both candidate menus. For example, on an existing instance with the local address 192.0.2.11 on ether2, stage a disabled BSR candidate with the following arguments.

```json
{
  "menu": "/routing/pimsm/bsr/candidate",
  "confirm_menu": "/routing/pimsm/bsr/candidate",
  "properties": {
    "instance": "edge",
    "address": "192.0.2.11%ether2",
    "priority": 20,
    "hash-mask-length": 31,
    "disabled": true
  }
}
```

Check the instance and local interface before enabling either candidate. Disabled rows can store incomplete settings. Use `edit_routeros_item` to change or clear one of `scope4` and `scope6` at a time. CHR 7.25.3 and 7.26rc4 rejected both scopes together, including in reset and unset. An explicit `scope4` on an IPv4 candidate produced `invalid scope4 afi` in the lab. On these builds the tool checks for that override and the corresponding IPv6 `scope6` when setting a scope or enabling a candidate. For the default scope, omit it and check the status in `/routing/pimsm/bsr`. Read `/routing/pimsm/bsr/rp-set` to confirm learned rendezvous points.

## Configure BFD and IGMP proxy timers

For [BFD configuration](https://manual.mikrotik.com/docs/cli-reference/routing/bfd/configuration/), use `add_bfd_configuration` with interfaces, addresses, an address list or a VRF. Omitting `vrf` matches all VRFs on RouterOS 7. Use `match_all=true` only for an intentional catch-all without selectors or a source row. Order matters. Start disabled and check the stable ID with `list_bfd_configurations` before enabling. Use individual hosts or network prefixes with zero host bits. For example, `192.0.2.5,2001:db8::/32` matches one IPv4 host and one IPv6 network.

Both `min_rx` and `min_tx` accept whole microseconds from 0 to 4294967295. For example, `100.5ms` is exact. The local multiplier (1 to 255) controls how many missed packets the neighbor tolerates.

For [IGMP proxy interfaces](https://manual.mikrotik.com/docs/cli-reference/routing/igmp-proxy/interface/), use whole seconds from 1 to 3600 for all three query timers, including the global settings. Robustness ranges from 1 to 7. The TTL threshold ranges from 0 to 255. CHR 7.25.3 and 7.26rc4 stored 256 as zero. Use IPv4 networks in `alternative_subnets`, for example `192.0.2.0/24`. An empty string clears the list, including during a copy.

Use `list_igmp_proxy_interfaces` with `view=configuration` to see saved overrides. On both tested CHR versions, `print detail` and `get` omitted timer and robustness overrides on disabled rows. The configuration view reads a terse export scoped to this menu. Use the default detail view for IDs and runtime information.

### Configure multicast reception and forwarding

Use `add_gmp_entry` for [local GMP reception](https://manual.mikrotik.com/docs/cli-reference/routing/gmp/). Supply comma-separated multicast `groups` and exact `interfaces`. The interface filter in `list_gmp_group_memberships` matches any listed interface. This view shows configured joins. To retain a source filter on reset, repeat `sources` and `exclude`. Omitting both can admit traffic from every source. CHR 7.17.2 lacks the comment field.

Use `add_igmp_proxy_mfc` for [static IPv4 forwarding](https://manual.mikrotik.com/docs/cli-reference/routing/igmp-proxy/mfc/). Configure the upstream and downstream proxy interfaces first. A static entry overrides learned rules for its group. Stage changes with `disabled=true` and verify the source and destinations before enabling. On reset, supply `group`, `source`, `upstream-interface` and `disabled`. Omitted `downstream-interfaces` are cleared. To clear them in an update, pass `downstream_interfaces=""` or `unset=["downstream_interfaces"]`. On CHR 6.49.18 the multicast package provides MFC without reset support.

## Configure RPKI validators and inspect synchronization

Use `add_rpki_session` with a group, an IPv4 or IPv6 address and the TCP port of the [RTR validator](https://manual.mikrotik.com/docs/cli-reference/routing/rpki/). Supply the port explicitly. If omitted, MCP sends 8282 for a new entry or inherits the source port on copy.

| Input              | Whole seconds | Equivalent input |
| ------------------ | ------------- | ---------------- |
| `refresh_interval` | 1–86400       | `10m` sends 600  |
| `retry_interval`   | 1–7200        | `30s` sends 30   |
| `expire_interval`  | 600–172800    | `2h` sends 7200  |

The same ranges apply to `update_rpki_session` and to the hyphenated fields in `reset_routeros_properties`. RouterOS expects numbers on the wire. The tools convert durations to whole seconds and reject fractional results.

Use the exact VRF name. To clear individual overrides, set `unset` on `update_rpki_session` to an array of interval names, `vrf`, `preference` or `comment`. An empty reset on CHR 7.17.2, 7.25.3 and 7.26rc4 cleared the intervals, VRF and preference while retaining the validator address, group, port, comment and disabled state. The write checks the saved configuration. Check synchronization separately.

Use `list_rpki_sessions` for configuration IDs. Pass the stable ID to `update_rpki_session` as `session_id`. To inspect [live session state](https://manual.mikrotik.com/docs/cli-reference/routing/rpki/session/), set `view` to `state`. Both views support `group_filter`. Disabled entries have no runtime session. If RouterOS reports an internal group ID, MCP looks for a unique group among enabled validators at the same address and port. When the match is ambiguous, omit the filter to see `group_ref`.

Use `query_rpki_prefix` with `group`, `prefix` and `as_value: true` to [list matching ROAs](https://manual.mikrotik.com/docs/cli-reference/routing/rpki/rpki-query/). The `results` string includes covering prefixes unless you request `exact: true`. An empty string means no matches. The tool flags text beyond 8192 characters with `truncated: true`. Supply `origin_as` and omit `exact` to [check the origin](https://manual.mikrotik.com/docs/cli-reference/routing/rpki/rpki-check/). The `result` is `valid`, `invalid` or `unknown`. An unready group returns an error in both modes.

## BGP instance selection and resets

Use `list_bgp_instances` to obtain the stable ID. On CHR 7.25.3 and 7.26rc4, two [BGP instances](https://manual.mikrotik.com/docs/cli-reference/routing/bgp/instance/) can have the same name. To change MED comparison, pass the exact `name`, `row_id`, `always_compare_med` and `confirm_routing_change=true` to `update_bgp_instance_med_comparison`. A unique name works without an ID. Check dependent peers and forwarding before changing path selection.

Use `add_routeros_item` and `edit_routeros_item` for the other instance fields. Supply exact names for `vrf` and `routing-table`. For `router-id` use IPv4 or an exact name from `/routing/id`. CHR 6.49.18 uses an IPv4 router ID and lacks VRF, multipath and MED comparison on this menu. CHR 7.17.2 has no separate instance menu. The tools compare dotted AS numbers in decimal form, including both parts of a confederation. For example, `1.2/1.3` reads back as `65538/65539`.

On CHR 7.25.3 and 7.26rc4 an empty reset retained the instance name, comment and disabled state. It removed AS, router ID, cluster ID, VRF, routing table and path selection overrides. Repeat the values you need to keep. For [VPN](https://manual.mikrotik.com/docs/cli-reference/routing/bgp/vpn/), [EVPN](https://manual.mikrotik.com/docs/cli-reference/routing/bgp/evpn/) and [BGP VPLS](https://manual.mikrotik.com/docs/cli-reference/routing/bgp/vpls/), repeat the name as well. RouterOS can generate a different name and remove omitted route targets. Verify advertisements and the receiving peer separately. CHR does not expose a stored BGP VPLS `local-pref` in the tested builds.

## BGP connections and templates

Use `list_bgp_sessions` with `established_only=true` to check active peers. On RouterOS v7, add `show_ids=true` and use the starred session ID for `manage_bgp_session`. Check the peer before confirming a refresh or resend. The [session flag E](https://manual.mikrotik.com/docs/cli-reference/routing/bgp/session/) indicates an established peer. RouterOS v6 reports peer status and lacks v7 session IDs.

Use `list_bgp_advertisements` to see the routes sent to a peer. The `peer_filter` input matches a literal substring. On v7, request `detail=true` to see [sent path attributes](https://manual.mikrotik.com/docs/cli-reference/routing/bgp/advertisements/). For structured results, use `read_routeros_table` with `menu="/routing/bgp/advertisements"` and `fields=["peer","dst","as-path","nexthop"]`. Narrow large tables with a peer filter. For L2VPN use `list_bgp_advertisements` with `detail=true` to see the exact destination. RouterOS can interpret a numeric pair such as `65011:561` as a duration. When that happens the structured page returns `dst: null` with a warning. Filtering advertisements by a numeric pair with `=` or `!=` returns an error. Each page comes from one filtered print on the router. These rows have no selectable ID. Use page sorting on 7.17.2, which also lacks `igp-metric` and `otc`.

Supply exact instance and template names. RouterOS can expand a prefix to another name. Use `address_families` for connection and template tools, including connection clears. Use `afi` in inventory, template edits, resets and session operations. CHR 7.17.2 uses `address-families` for configuration and `address-family` for [refresh](https://manual.mikrotik.com/docs/cli-reference/routing/bgp/session/refresh/) and [resend](https://manual.mikrotik.com/docs/cli-reference/routing/bgp/session/resend/). The tools translate these names and use `afi` on 7.25.3 and 7.26rc4.

Use AS-Plain or AS-Dot for `as` and `remote_as`. The string `"1.2"` denotes AS 65538. Use `"1.2/1.3"` for a confederation on the BGP instance or for `remote_as`. CHR 7.26rc4 rejected the slash form on local connection and template overrides. For a local confederation, set the instance AS and omit the override.

Use `input_allow_as` from 0 to 10. Set `hold_time` to `infinity` or 3 to 65535 whole seconds. Set `keepalive_time` from 1 second to 30 minutes in 10 ms increments. RouterOS truncates finer intervals.

For authorized BGP troubleshooting, `save_to` on a connection or template names a new local `.pcap` file. This persistent setting can store sensitive routing information and consume disk space. Check template consumers first. The tool checks existing files and configured destinations, then verifies the setting by row ID. A disabled connection may have no file yet. Clear the setting with `unset: ["save_to"]` on `update_bgp_connection` or `unset: ["save-to"]` on `edit_routeros_item` for `/routing/bgp/template`. Clearing the setting leaves existing files intact.

Use `reset_routeros_properties` for one disabled connection or custom template. Supply the stable row ID, current name and `disabled=true`. Inspect the current configuration first. On a connection, specify the local role and remote address. Include the exact instance on 7.20 and later. Omit it on 7.17.2. For unnumbered BGP, omit `remote.address` and supply the exact local interface as `local.address`. This removes any previous remote address. To create that connection with `add_bgp_connection`, omit `remote_address` and supply `local_address`. RouterOS v6 requires `remote_address`. Provide a replacement for a stored TCP key using the separate `tcp_md5_key` input on a trusted client. The preview hides the key. Repeat the same inputs with `confirm_target` after reviewing the changes.

```json
{
  "menu": "/routing/bgp/connection",
  "id": "*A",
  "properties": {
    "name": "edge",
    "disabled": true,
    "instance": "core",
    "local.role": "ebgp",
    "remote.address": "192.0.2.2",
    "remote.as": 64513,
    "input.filter": "edge-in",
    "output.filter-chain": "edge-out"
  }
}
```

Reset can clear remote AS restrictions, template references and route filters. On CHR 7.26rc4, comments, `connect`, `listen` and TTL overrides could persist. An empty comment clears the previous one. Verification covers requested local fields. Check inherited policy and every dependent connection before enabling a peer or template. For a partial change use `update_bgp_connection` or `edit_routeros_item` on a template.

## OSPF and RIP interface templates

For [OSPF](https://manual.mikrotik.com/docs/cli-reference/routing/ospf/interface-template/) use the complete area name. For [RIP](https://manual.mikrotik.com/docs/cli-reference/routing/rip/interface-template/) use the complete instance name, including when selecting an instance for a static neighbor. RouterOS can expand a prefix to an unintended match.

On RouterOS 7, pass `interfaces` as a comma-separated sequence of exact interface names, interface list names or stable IDs. Both add tools resolve the IDs and check the saved names in order. With `copy_from`, omit `interfaces` to inherit the source selection or send `interfaces=""` to clear it. To filter the table by `interfaces`, use the complete sequence of saved names in the same order.

For RIP, `source_addresses="192.0.2.1,192.0.2.2"` works without `interfaces` on RouterOS 7. Use `afi="ip"` for IPv4. On 7.17.2 the tools translate this to `ipv4` for instance writes and equality filters. On RouterOS 6, use `instance="default"` with one interface or `all`.

For OSPF, supply full addresses or prefixes in `networks`, for example `192.0.2.0/24,2001:db8::/64`. Use zero host bits for IPv6 prefixes because CHR masks them. A copy with `networks=""` clears the source networks. When resetting a disabled OSPF or RIP template, keep at least one selector populated and check the preview before clearing another.

Supply complete IPv4 or IPv6 addresses for RIP. A [static neighbor](https://manual.mikrotik.com/docs/cli-reference/routing/rip/static-neighbor/) on RouterOS 7 also accepts a scope such as `fe80::2%ether2`. Leave the scope off template source addresses. RouterOS 6 accepts an unscoped IPv4 neighbor.

On RouterOS 7, select a [key chain](https://manual.mikrotik.com/docs/cli-reference/routing/rip/keys/) by its full name. At least one key must be enabled. When creating a template with both `key_chain` and `password`, RouterOS uses the chain. Plain-text authentication sends the password unencrypted. Rotate a password only on a disabled template without a chain.

When copying, omit `source_addresses` on a template or `redistribute` on an [instance](https://manual.mikrotik.com/docs/cli-reference/routing/rip/instance/) to keep the source list. Send an empty string to clear the list. Use full route source names such as `connected,static`. RouterOS 7.17.2 rejects `slaac`.

## RIP instances and static neighbors

Use `list_rip_instances` before an update or removal. When names repeat, pass the
current `name` and the matching `.id` as `instance_id`. To rename that row, supply
`new_name`. Use the IDs from `list_rip_interface_templates` and
`list_rip_static_neighbors` to remove one template or peer at a time. On RouterOS 6,
RIP has global settings, interfaces and unscoped IPv4 neighbors.

Use `afi=ip` or `afi=ipv6` and exact VRF and routing table names. Omit instance
`router_id` and `comment` on 7.17.2 and 7.25 or later. Specify `update_interval`
as 1–1800 whole seconds and `route_timeout` and `route_gc_timeout` as 5–1800
whole seconds. Durations such as `1m30s` work for both writes and resets.

On CHR 7.17.2, 7.25.3 and 7.26rc4, an empty instance reset preserved the name,
address family, VRF, disabled state and timers. It cleared `in-filter-chain`,
`out-filter-chain`, `out-filter-select`, `originate-default`, `redistribute`
and `routing-table`. Repeat the policies you need to keep in the reset request,
or use `update_rip_instance` with `unset` to clear individual overrides.

## OSPF instances

Use `list_ospf_instances` to look up the current name and stable ID of an
[OSPF instance](https://manual.mikrotik.com/docs/cli-reference/routing/ospf/instance/).
On 7.25.3 and 7.26rc4 the same name can identify multiple processes. Pass
`instance_id` alongside `name` to edit or remove one of them. Use `new_name`
to rename the selected process. Check references from areas before removal.

On RouterOS 7, use an IPv4 address or an exact [router ID](https://manual.mikrotik.com/docs/cli-reference/routing/id/)
name for `router_id`. Supply full VRF and routing table names. On 7.17.2 an
existing literal router ID can survive an attempted change to a named one on
edit, copy or reset. The tools reject that transition before writing. This
version also rejects `slaac` redistribution and requires an MPLS TE address
matching the OSPF address family.

For `domain_id`, use a route distinguisher such as `65011:10` or
`192.0.2.1:42`. The table reader requests the CLI spelling of `domain-id`
because RouterOS can interpret a numeric pair as a time. An explicit
`as_string=false` on a single-field read returns the raw value.

On RouterOS 6.49.18 the instance menu handles OSPFv2. Router and domain IDs
are IPv4 addresses. Use `redistribute_connected`, `redistribute_static`,
`redistribute_bgp`, `redistribute_rip` or `redistribute_other_ospf` with
`no`, `as-type-1` or `as-type-2`. For default origination specify
`distribute_default`, for example `if-installed-as-type-1`. For MPLS TE use
an exact area name in `mpls_te_area` and an interface in `mpls_te_router_id`.

## OSPF areas, ranges and static neighbors

Check `list_ospf_areas` before removing an [area](https://manual.mikrotik.com/docs/cli-reference/routing/ospf/area/).
RouterOS 7.25.3 and 7.26rc4 allow repeated area names. Pass the current `name`
and the matching `.id` as `row_id` to remove one of them. Use dotted IPv4 notation
for `area_id`. On RouterOS 6, the tools translate `no_summaries` to the inverse
of `inject-summary-lsas` and map `nssa_translator` to `translator-role`.

For an [area range](https://manual.mikrotik.com/docs/cli-reference/routing/ospf/area/range/),
use a host or network prefix. IPv6 prefixes require zero host bits. RouterOS 6
accepts IPv4 hosts and aligned IPv4 networks, with range costs from 0 to 16777214.
Use `list_ospf_area_ranges` for the stable ID.

For a [static neighbor](https://manual.mikrotik.com/docs/cli-reference/routing/ospf/static-neighbor/),
use `address` with a complete address and an exact interface suffix such as
`fe80::a%ether2`. The suffix is required on 7.17.2 and optional on 7.25.3 and
7.26rc4. Use 0 to 4294967295 whole seconds for `poll-interval`. For example,
`1m30s` is stored as 90 seconds. RouterOS truncates fractional seconds.

## OSPF and IS-IS neighbors

Supply the complete instance or area name. On CHR 7.25.3 and 7.26rc4, RouterOS matched abbreviated names in [OSPF neighbor](https://manual.mikrotik.com/docs/cli-reference/routing/ospf/neighbor/) and [IS-IS neighbor](https://manual.mikrotik.com/docs/cli-reference/routing/isis/neighbor/) filters. The tools compare the full text. Before creating or copying an OSPF area, range or interface template, check the parent name with `list_ospf_instances` or `list_ospf_areas`.

On 7.17.2, filter OSPF neighbors by area or router ID. This version lacks the neighbor interface column. On 6.49.18, filter by interface or router ID instead of area. For [LSAs](https://manual.mikrotik.com/docs/cli-reference/routing/ospf/lsa/) on v6, supply `originator` to select an advertising router. The `self_originated` flag is unavailable. Use `read_routeros_table` with `fields=["area","type","originator","sequence"]` for the same public columns across versions.

Use `diagnose_ospf_adjacency` with `instance` to select one OSPF process on both devices. Set `instance_a` and `instance_b` when their local names differ. The tool resolves the area name on each interface through the local area table and compares `area-id` and `instance-id`. It leaves ambiguous links unresolved. On a shared network, two routers that are neither DR nor BDR can stay in 2-Way.

Use `list_ospf_neighbors` with the exact `state_filter` (for example `Full`). For learned LSAs use `list_ospf_lsa` with `self_originated=false`. The LSA record ID differs from the RouterOS row ID. To change a link, inspect `list_ospf_interface_templates` and use the displayed stable ID. OSPF interface costs and timers accept 1 through 65535, with whole seconds for timers. Area costs allow 0 through 4294967295.

For IS-IS, select `view=neighbor` or `view=lsp` in `list_isis_instances` and use `level_filter=l1` or `l2`. Select `view=interface` for current timers and metrics. Edit the matching interface template to change them. The live interfaces, adjacencies and LSPs are read-only.

For all five IS-IS tables, `print_mode` accepts `detail`, `terse` and `value-list`.
Set `show_ids=true` to identify a row for a subsequent read. Use `detail` or
`terse` because `value-list` omits IDs. For example, `/routing isis neighbor print terse show-ids where instance=igp and level-type=l2` selects `view=neighbor`,
`print_mode=terse`, `show_ids=true`, `instance_filter=igp` and `level_filter=l2`.
LSPs use `level` for the same filter. An ID in a live table belongs to that
table. Look up the template ID separately before editing a template.

On two connected CHR 7.26rc4 guests, the console advertised `reset` but rejected live IDs in the IS-IS interface, neighbor and LSP tables and the OSPF neighbor table. On the three IS-IS runtime tables, both `unset` and `set !field` also failed for all 22 advertised fields. `find_tools` gives a read-only projection of each table. Use the matching interface template to change link settings.

For [IS-IS interface templates](https://manual.mikrotik.com/docs/cli-reference/routing/isis/interface-template/), give the exact instance name when adding a template or changing its instance. For `interfaces`, use comma-separated exact interface names, interface list names or stable IDs. The tools resolve them before writing and verify the stored names in order. RouterOS can interpret an abbreviation like `eth` as `ether1`.

To detach all interfaces while retaining the template, pass `unset: ["interfaces"]` to `edit_routeros_item` with the row ID and `confirm_target`. CHR 7.26rc4 rejected native `unset interfaces` but accepted `interfaces=""`. The tool verifies an empty list. This can withdraw active circuits. An explicit empty string also selects no interfaces on add or reset.

For `reset_routeros_properties` on `/routing/isis/interface-template`, repeat `interfaces`. Omitted levels persist, but point-to-point mode, timers and metrics can be cleared. Repeat `ptp=true` for a point-to-point link and specify the levels whose parameters you need.

Changing an [IS-IS instance](https://manual.mikrotik.com/docs/cli-reference/routing/isis/instance/) restarts its adjacencies. On `/routing/isis/instance`, review filters and redistribution before confirming a reset. The system ID, areas, address families, VRF and comment can survive. For `create_isis_instance` and `update_isis_instance` use `af`, `l1_redistribute` and `l2_redistribute`. An empty string explicitly clears a list. Use `afi`, `l1.redistribute` and `l2.redistribute` inside reset properties. For a targeted edit, `unset=["l1_redistribute"]` removes the override.

## Interface lists and Detect Internet

Use `list_interface_lists` with `print_mode=detail` to see [include and exclude](https://manual.mikrotik.com/docs/cli-reference/interface/list/). The [member table](https://manual.mikrotik.com/docs/cli-reference/interface/list/member/) omits inherited members. Use `exact_list` and `exact_interface` on `list_interface_list_members` for full names. Both tools support brief, detail, terse and value-list. Choose a layout other than value-list to show IDs.

For adds and edits, use exact names or stable IDs. Supply comma-separated lists in order for `include` and `exclude`. An empty string clears either field. A list reset needs `name` and clears any omitted lists and comment. A membership reset needs `list`, `interface` and an explicit `disabled` boolean. Review firewall rules that depend on the list before confirming.

In `update_detect_internet`, `detect_interface_list=none` stops probing. [Detect Internet](https://manual.mikrotik.com/docs/cli-reference/interface/detect-internet/) can create DHCP clients and send cloud requests. CHR 7.25.3 and 7.26rc4 accept `request_interval` from 1m through 1d in whole seconds. CHR 6.49.18 and 7.17.2 lack this setting. On the newer builds, reset restores omitted list assignments to `none` and the omitted interval to `2m`.

## IPv6 advertisements and neighbors

On CHR 6.49.18 and 7.17.2, IPv6 neighbor rows lack `vrf`, `dynamic` and `disabled`. Use `interface_filter`, `exact_address` or `router` to identify a neighbor on these builds.

Use `list_ipv6_nd`, `list_ipv6_nd_prefixes` and `list_ipv6_neighbors` with `print_mode=detail` and `show_ids=true` before editing or deleting a row. All three support `terse` and `value-list`. Only the neighbor cache supports `brief`. The value-list layout omits IDs. For exact matches use `interface_filter` and, on neighbors, `vrf`, `exact_address` or `exact_mac`. Use `exact_prefix=none` for option-only advertisements.

An interface can have multiple disabled [ND entries](https://manual.mikrotik.com/docs/cli-reference/ipv6/nd/). Use the stable ID if the name is ambiguous. For a repeated prefix or neighbor address, supply the complete `interface` or use the ID. Removing a static neighbor deletes its configuration. Dynamic neighbors may return after traffic resumes.

Use whole seconds for advertisement timers. For `ra_interval`, the minimum must be 3 to 1250 seconds and at most 75% of the maximum (4 to 1800 seconds). Use `ra_lifetime=none` to stop advertising a default router. Set `mtu` or `hop_limit` to `unspecified` to clear the advertised value. Clear explicit DNS servers when switching to `advertise_dns=self`. For [prefixes](https://manual.mikrotik.com/docs/cli-reference/ipv6/nd/prefix/), the preferred lifetime cannot exceed the valid lifetime. A 6to4 base requires the first 48 bits of the prefix to be zero.

CHR 6.49.18, 7.17.2, 7.25.3 and 7.26rc4 ignore comments on ND interface rows, including disabled entries. Only the three tested RouterOS 7 builds retained prefix comments. On 6.49.18 and 7.17.2 use `advertise_dns=yes` or `no` and omit `dhcp6_pd_preferred`. RouterOS 6 also lacks `dns`, `pref64` and `ra_preference` on ND interfaces.

Use aligned network prefixes. RouterOS drops host bits on write. In the tested versions only 7.25.3 and 7.26rc4 accept `prefix: "none"` for option-only advertisements. The lifetime `4294967295s` is stored as `infinity`. Use a smaller value for a finite lifetime.

Use aligned NAT64 networks for `pref64`. To clear the advertised lists, use `unset: ["dns", "pref64"]` in `update_ipv6_nd` or pass empty strings. The tool writes empty strings because 7.17.2 rejects `!dns` and `!pref64`. Add, copy, update and reset check the requested values on the saved row. Verify the advertisements separately on the link.

For `reset_routeros_properties`, read `reset.required` in `describe_routeros_fields`. Repeat `interface` and `disabled` on ND rows. A console reset can enable a disabled row. On `/ipv6/nd`, 7.17.2 retains omitted `dns` and `pref64` lists while 7.25.3 and 7.26rc4 clear them. Repeat both lists to preserve them or pass empty strings to clear them.

For prefix and proxy resets, also repeat the advertised `prefix` or [proxy](https://manual.mikrotik.com/docs/cli-reference/ipv6/nd/proxy/) `address`. Without the address a proxy can become `::`. On 7.17.2 a missing advertised prefix becomes `::/64`. Keep any 6to4 source explicit. Review the saved lifetimes and flags before enabling the row.

On 7.25.3 and 7.26rc4, resetting [dynamic prefix defaults](https://manual.mikrotik.com/docs/cli-reference/ipv6/nd/prefix/default/) with empty properties restores valid and preferred lifetimes of 30 and 7 days, autonomous configuration enabled and DHCPv6 PD preference disabled. In [ND settings](https://manual.mikrotik.com/docs/cli-reference/ipv6/nd/settings/), `router-advertisement-ignored-options` accepts `dns`, `mtu`, both separated by a comma, or an empty string to clear the set. Resetting without overrides clears it and restores route distance 1.

## IP pool allocations

On RouterOS 6, pool definitions with IDs show the stable ID followed by named values. The default IPv6 pool view uses detail to keep names visible. Explicit brief output may clip names.

On CHR 6.49.18 and 7.17.2, use `include_used=true` to count IPv4 allocations. These builds lack the `used`, `available` and `total` filters. For IPv6, use `exact_prefix` to match the configured prefix. These builds lack `actual_prefix`, `from_pool` and `inactive`. When checking references on these builds, the tools resolve each pool ID to its current name on the router.

Use `print_mode` on `list_ip_pools`, `list_ipv6_pools` and their two allocation lists for `brief`, `detail`, `terse` or `value-list`. Pool definitions support `show_ids` except in `value-list`. Allocation tables omit IDs in all four layouts. Their terse view uses the first 100 matching IDs internally and caps output at 16 KiB.

Resetting an IPv4 pool with just `ranges` generated a new name and cleared the comment and overflow pool on CHR 7.17.2, 7.25.3 and 7.26rc4. Repeat `name`, `comment` and `next-pool` to preserve them. Check dependent DHCP and PPP services first.

For [IPv4 pools](https://manual.mikrotik.com/docs/cli-reference/ip/pool/), use `exact_name`, `exact_ranges`, `next_pool`, `used`, `available` or `total`. Use `include_used=true` with the default layout or detail with IDs. When chaining pools, supply the complete name or stable ID. A pool named `none` makes clearing ambiguous. Rename that pool before clearing the chain.

For [IPv6 pools](https://manual.mikrotik.com/docs/cli-reference/ipv6/pool/), `exact_prefix` matches the configured block and `actual_prefix` matches the assigned block. Filter by `from_pool`, `prefix_length`, `dynamic` and `inactive` to check a child pool while its upstream prefix is pending. A saved parent name does not guarantee a delegation. Both allocation lists accept exact `pool_name` and `exact_info`. Use `exact_address` for IPv4 and `exact_prefix` for IPv6.

Use an aligned network for `prefix`. RouterOS can silently replace `2001:db8::1/48` with `2001:db8::/48`. New pools require `prefix_length`. A copy can inherit the delegation length. For example, `create_ipv6_pool` with `{ "name": "office", "copy_from": "*A", "prefix": "2001:db8:20::/48" }` replaces the source block and keeps its delegation size. A copied child can inherit its parent. To detach the copy, supply `from_pool: ""` and an unused static prefix on versions supporting parent pools. Set `prefix: "::/0"` to request any available block and use `exact_prefix: "::/0"` to find automatic requests.

On 7.26rc4, set `address_lists` to comma-separated IPv6 firewall list names. A pending child contributes an entry only after it obtains a prefix. To remove the pool's memberships, pass `unset: ["address_lists"]` or `address_lists: ""` to `update_ipv6_pool`. Other sources can still contribute entries to those lists.

For `reset_routeros_properties` on `/ipv6/pool`, inspect `reset.required` in `describe_routeros_fields` first. Use `update_ipv6_pool` on RouterOS 6. On 7.17.2 repeat `name`, `prefix` and `prefix-length` to prevent the allocation from becoming `::/0` with zero delegation length. On 7.25.3 and 7.26rc4, omitted `prefix` and `from-pool` can persist while the length defaults to 64. Supply `"from-pool": ""` with a static prefix to detach a child. Repeat any list names and comment to keep them. Check the effective allocation after reset.

For [IPv6 allocations](https://manual.mikrotik.com/docs/cli-reference/ipv6/pool/used/), inventory pages preserve `/128`. On 6.49.18 and 7.17.2 the first allocation can have ID `*0`. The reader checks the selected ID with `get` when a page cannot be read with `print`. Exact IPv6 prefix filters also accept expanded notation on pools, allocations and neighbor discovery prefixes.

Use `list_ip_pool_used` with `pool_name` and `owner_filter` to select an IPv4 pool and service. For DHCP, `mac_filter` matches the MAC in `info`. For PPP, `info` may hold a username. Use `list_ipv6_pool_used` with `prefix_filter`, `owner_filter` and `info_filter` to identify a delegated prefix. Owner names are case-sensitive.

On CHR 7.26rc4, `/ip pool used set` failed for every field on an active DHCP allocation. Change the pool or the service that owns the allocation. Use `expand_ip_pool` to append addresses, ranges or CIDRs and `update_ip_pool` to replace the entire list. An empty `next_pool` clears the chain. Check the allocation counts with `list_ip_pools` and `include_used=true` before removal.

## Native app service settings

### Review the app disk and LAN

Use `describe_routeros_fields` with `menu: "/app"` and `operation: "setup"` to map the [interactive setup wizard](https://manual.mikrotik.com/docs/cli-reference/app/setup/) to tool inputs. With `live: true`, discovery checks the equivalent [app settings](https://manual.mikrotik.com/docs/cli-reference/app/settings/) without starting the wizard.

Preview `prepare_routeros_app` with the following arguments.

```json
{
  "request": {
    "action": "setup",
    "disk": "usb1",
    "bridge": "lan",
    "router_ip": "192.0.2.1"
  }
}
```

Choose a mounted ext4, btrfs or xfs disk and the LAN bridge that clients use. Check DHCP for LAN apps. Use a reachable IPv4 address for generated URLs and forwarding. To apply, review the impact on installed apps and repeat the exact preview target in `confirm_target`. The example uses `setup usb1 lan 192.0.2.1`. Setting the disk or bridge to `none` clears that selection and can interrupt service.

The wizard field `router-ip-alt` maps to `request.router_ip`. Use `"auto"` to clear the manual address. The tool sends `!router-ip` and verifies that the explicit override is absent. Check `assumed-router-ip` with `read_routeros_settings` before enabling apps. Automatic selection may change when the network changes.

Setup preserves custom media and download paths. To return to the disk defaults, use `configure_routeros_settings` with `menu` and `confirm_menu` both set to `/app/settings` and `unset: ["media-path", "download-path"]`. The same operation supports `lan-bridge` and `router-ip`. Change registry mirrors and app stores separately. On CHR 7.25.3 and 7.26rc4, an ext4 disk used `<disk>/media` and `<disk>/media/downloads` by default. A mounted tmpfs disk was ineligible.

### Stage a disabled app

Use `prepare_routeros_app` to stage a disabled [RouterOS app](https://manual.mikrotik.com/docs/containers/apps/). The tool builds YAML from structured inputs. Review the image, startup command, entry point, file permissions and health probe before enabling the app.

```json
{
  "request": {
    "action": "add",
    "name": "example-app",
    "image": "example/app:1",
    "descr": "Example internal service",
    "hostname": "example-app",
    "user": "1200:1200",
    "command": "serve --config /etc/example/app.ini",
    "restart": "on-failure",
    "stop_grace_period": "30s",
    "expose": [8080],
    "depends_on": ["cache"],
    "additional_services": [{ "name": "cache", "image": "example/cache:1", "expose": [6379] }],
    "healthcheck": {
      "test": ["CMD", "test", "-f", "/etc/example/app.ini"],
      "interval": "30s",
      "timeout": "5s",
      "start_period": "10s",
      "retries": 3
    },
    "configs": [
      {
        "source": "settings",
        "target": "/etc/example/app.ini",
        "mode": "0644",
        "content": "port=8080\n"
      }
    ]
  }
}
```

- Supply public `page` and `icon` URLs, `category`, `url_path`, `supported_archs` and `compatible_boards` as needed. RouterOS uses these for app metadata and catalog compatibility.
- `container_name`, `hostname`, `entrypoint`, `command`, `user`, `shm_size`, `restart` and `stop_grace_period` apply to each service. `expose` lists internal ports. `ports` creates router redirects on activation. Use `CMD` with separate arguments or `CMD-SHELL` with one reviewed expression.
- The tool supports `main` and up to seven `additional_services`. Give each service a distinct name and a tagged image. List prerequisites in `depends_on`. In the example, `cache` starts before `main`. Startup order alone does not guarantee readiness.
- Each service can have its own environment, startup options, health probe, exposed ports, redirects and volumes. Check redirects across all services. CHR orders them by service name, so set the port name `web` explicitly when the destination matters. Reusing the same volume source shares its data. Hardware bindings, extra router mounts, configs and secrets apply to `main`.
- `configs` declares inline text files and mounts them by name. Use unique source names and non-overlapping absolute targets. Use `secrets` for credentials. The complete generated YAML must fit in 4096 bytes.
- For `edit_routeros_item`, repeat all current service options under `app_definition.current` and provide the complete replacement under `app_definition.replacement`. Include `environment` in each, even if empty. Repeat all dependencies and additional services. To remove the other services, specify `additional_services: []` and remove references to them from `depends_on`. Specify `configs: []` to remove existing files. Detach extra router mounts and serial devices before editing YAML.
- On CHR 7.26rc4, replacing inline text under the same name retained old contents. The tool temporarily removes changed declarations, checks that intermediate state, then writes and verifies the replacement. It checks the effective image and command of every service and restores explicit secrets. When services change, CHR can retain old commands for surviving services while using the new YAML for added services. A disconnect can leave partial changes. Inspect the disabled definition before retrying. Runtime behavior still needs a separate activation test.

On a disabled custom app, CHR 7.26rc4 rejected `/app reset` with `cannot change name` even when the YAML repeated the original name. An explicit `name` argument was rejected too. Use the checked edit path for supported changes.

## Native app secrets

Use `prepare_routeros_app` with `request.action` set to `add`. Review the tagged image and the access each service needs. For example, this disabled app declares one secret that RouterOS can generate on startup.

```json
{
  "request": {
    "action": "add",
    "name": "example-app",
    "image": "example/app:1",
    "secrets": [{ "name": "db_password", "environment_keys": ["DB_PASSWORD"], "as_file": true }]
  }
}
```

The tool adds a named reference to the environment. With `as_file`, the main service also receives `/run/secrets/db_password`. Use either binding or both. See the [RouterOS Apps guide](https://manual.mikrotik.com/docs/containers/apps/). Keep literal credentials out of ordinary environment variables, labels and reasons.

For explicit values, supply `value` on every secret through a trusted client. These values pass through the client. The app tools compare them on the router. For generated values, omit every `value`. After the router has generated values, the original empty declarations may no longer match. Inspect the disabled app before making further changes.

For `edit_routeros_item`, include `secrets` in `app_definition.current` and `app_definition.replacement`. To remove all declarations, supply `secrets: []` in the replacement. Change router mounts separately. On CHR 7.26rc4 a YAML change reset stored values even when supplied in the same command. The tool verifies the new definition and effective image before writing explicit values separately. If verification fails, inspect the disabled app before retrying.

## Native app serial devices

Use `required_devices` for serial device requirements in YAML. Use `devices` for additional RouterOS serial ports. Check `/system/resource/hardware` and `/port` with `read_routeros_table` before selecting hardware. Each binding needs the current hardware `id`, `location`, `port` matching the hardware `device-name` and a container `target` such as `ttyUSB5`.

The tool checks that the port is active, unused and unowned. Never assign a management console. On CHR 7.26rc4 RouterOS accepted a hardware ID on write and reported the location on read. Review the hardware again before activation. A disabled app does not reserve the port.

To change bindings, supply `devices` in both the current and replacement definitions. Keep YAML and secret values identical. Use `devices: []` to detach all ports before changing YAML.

## Container health and DNS

On RouterOS 7.26rc4 a running container with a healthcheck can show `H` (healthy) or `U` (unhealthy) in place of `R`. Use `list_containers` with `flag_filter` to match one exact flag. Use `get_container` with `runtime_fields=true` to inspect the flags together with the probe timings. Only a confirmed stopped state permits an image replacement.

Use `read_routeros_table` on `/container` for `healthcheck-status`. It returns `good`, `failed`, an empty string or `unknown`. Probe commands and their output may contain secrets. Filter or group by `healthy` or `unhealthy` instead.

Use `dns` with a comma-separated list of IPv4 or IPv6 addresses. `add_container` and `update_container` verify the full list after writing. Set it to an empty string to inherit the router's DNS servers. The `default-dns` field shows those servers even when an override exists. RouterOS accepted writes to `default-dns` and `healthcheck-status` in the lab but ignored both values. Both tools reject `default_dns` and `healthcheck_status` before changing other settings.

## Container hosts and temporary mounts

`add_container` and `update_container` accept the [manual’s shorthand](https://manual.mikrotik.com/docs/cli-reference/container/) and verify both lists on the router. For example, set `hosts` to `api=192.0.2.1,cache=2001:db8::12` and `tmpfs` to `64M@/tmp,/run:16M:0700`. Use an empty string to clear a list.

On CHR 7.25.3 and 7.26rc4, RouterOS could silently ignore or misread shorthand sent directly to the CLI. The tools send `host:ip` and `/directory:size:mode`. Shorthand sets the sticky mode `01777` on `/tmp` and `/var/tmp` and `0755` elsewhere. Specify a leading-zero octal mode to override it. Use a whole size such as `64M` for 64 MiB. Zero and `unlimited` remove the size limit.

Use `read_routeros_table` on `/container` with `fields` such as `hosts`, `tmpfs`, `envlists`, `mountlists` and `root-dir`. Read `src` and `dst` on `/container/mounts` for named mounts. For the router-wide layer and extraction directories, request `layer-dir` and `tmpdir` with `read_routeros_settings` on `/container/config`.

## Reset GPS and TR-069 clients

Disable the client before using `reset_routeros_properties`. Start with the menu alone, review the supported settings, then supply the replacement values and repeat the previewed request with `confirm_target`.

For [GPS](https://manual.mikrotik.com/docs/cli-reference/system/gps/), supply `enabled=false`, `port`, `channel`, `init-channel`, `coordinate-format` and `set-system-time`. CHR 7.26rc4 enabled clock updates when the last option was omitted. The value `4294967295` clears `init-channel` but is a valid channel number for `channel`. Supply `gps-antenna-select` only on boards that advertise it. Pass the ordered `init_string` list outside `properties`. An empty list clears startup commands. Keep commas inside a BG77 command. Check the modem model, port use and command channels before enabling GPS.

For [TR-069](https://manual.mikrotik.com/docs/cli-reference/tr069-client/), keep `enabled=false` and `check-certificate=true`. Specify the trusted HTTPS ACS URL, VRF, both usernames, request port, provisioning code, client certificate or `none`, periodic inform flag and interval. Supply the ACS password in `secret` and the separate HTTP Digest password in `connection_request_password`. Reset can erase both credentials. Use whole seconds from 1 through 4294967295 for the interval. Verify the trust chain and the management server before enabling the client. A changed ACS URL can trigger a new bootstrap.

## Reset RouterBOARD buttons and thermal controls

Use `reset_routeros_properties` for [Mode](https://manual.mikrotik.com/docs/cli-reference/system/routerboard/mode-button/), [Reset](https://manual.mikrotik.com/docs/cli-reference/system/routerboard/reset-button/) or [WPS](https://manual.mikrotik.com/docs/cli-reference/system/routerboard/wps-button/) button settings on supported boards. These menus control the script binding while RouterOS is running. They do not reset the device configuration.

Supply `enabled` explicitly. To enable the button, select an existing reviewed script in `on-event` and set `confirm_scripts=true`. Keep the script's caller permission checks enabled and use only the permitted policies (`ftp`, `reboot`, `read`, `write`, `test`, `romon`). The preview fills an omitted `hold-time` with `0s..1m` and an omitted script with an empty binding when disabling. Check the preview and repeat the request with its `confirm_target`.

For [thermal settings](https://manual.mikrotik.com/docs/cli-reference/system/health/settings/), use `configure_routeros_settings` to change individual controls. For a reset, supply every currently displayed control except the read-only `active-fan` and `active-fan2`. Keep CPU overtemperature checks enabled where available and select `auto` or `on` for `fan-switch`. The target temperature cannot exceed the full-speed temperature. Supply `use-fan2` only if the device advertises it. The tool checks stored values. Verify actual [cooling and sensor readings](https://manual.mikrotik.com/docs/diagnostics-monitoring-and-troubleshooting/health/) on the board.

## Reset stored scripts and global variables

For a [stored script](https://manual.mikrotik.com/docs/cli-reference/system/script/), review its callers and stop any active job first. Existing schedulers and event handlers can run the new code immediately. Use `reset_routeros_properties` with `menu="/system/script"`, the stable `id`, `confirm_scripts=true` and the complete reviewed `script_source` outside `properties`. Include the current name, an explicit comma-separated policy and `dont-require-permissions=false` in `properties`. Empty strings clear policy, owner or comment. On 7.26rc4 omitted values can persist. Review the preview and submit the same request with `confirm_target`. Verification compares stored text and settings without running the script.

To reset one existing non-secret [global variable](https://manual.mikrotik.com/docs/cli-reference/system/script/environment/), call `apply_routeros_row_operation` with its current ID, `request={"action":"variable","reset":true,"name":"onDuty","value":"no"}` and `confirm_target="reset-variable *A onDuty no"`, replacing `*A` with the same ID. RouterOS infers the type even for quoted text. For example, `no` becomes `false` and leading zeros can disappear. A verification failure can follow a successful write. Inspect the variable before retrying.

CHR 7.26rc4 ignored environment comments. It advertised `reset` for [running jobs](https://manual.mikrotik.com/docs/cli-reference/system/script/job/) but returned internal error 3 for comment, start time and type on a temporary delay job. These writes are excluded.

## Select an LTE SIM or antenna

Use a management connection independent of LTE. Changing the SIM, antenna or operating mode can interrupt connectivity.
Preview `configure_routeros_settings` with `menu="/interface/lte/settings"` on RouterOS 7. Repeat that path in `confirm_menu` and pass the selected [LTE settings](https://manual.mikrotik.com/docs/cli-reference/interface/lte/settings/) in `properties`.

- For [LTE settings](https://manual.mikrotik.com/docs/cli-reference/interface/lte/settings/), check the device's advertised fields. `info-polling-interval` takes 1..4294967295 whole seconds and requires `tr069-client`. On CHR 7.25.3 and 7.26rc4 a reset cleared this interval and restored mode and eSIM channel to `auto`, firmware path to `firmware` and link recovery to 120 seconds. CHR 7.17.2 offered the setter without link recovery and no settings reset.
- For a [switchable SIM](https://manual.mikrotik.com/docs/mobile-networking/lte-5g/), use `sim-slot`. LtAP uses 2 or 3, LtAP mini uses `up` or `down`, SXT R uses `a` or `b`, and ATL 5G uses `sim` or `esim`. The requested slot must appear in device completion.
- For a board with a routable onboard eSIM, use `sim-link` alone to select `esim-to-onboard`, `esim-to-expansion` or `esim-disconnected`. Do not combine the two SIM selectors.
- Use `external-antenna` for `auto`, `main`, `div`, `both` or `none` on supported boards. Read `external-antenna-selected` for the actual selection.
- For a device with modem logging, review storage and retention before setting `log-dir`, `log-filter-file` and `log-file-count`. Use relative RouterOS paths. Mode `user` requires RouterOS 7.16 or later.

RouterOS 6 uses `/system/routerboard/sim` before 6.45.1 and `/system/routerboard/modem` after 6.45.1. On 6.45.1 check which menu exposes `sim-slot`. Use that exact path for both menu arguments. Only `sim-slot` is supported on these legacy paths.

The tool checks board-specific fields before writing and reads back the requested settings. Confirm modem registration separately. If the connection drops, verify the saved settings before retrying.

## Reset a disabled LTE interface

Use `update_lte_interface` for a single change. [RouterOS 7.26](https://manual.mikrotik.com/docs/mobile-networking/lte-5g/) uses one `apn-profile` per interface. For additional profiles on a supported modem use `add_routeros_item` with `master` and one `apn-profile`. Older versions accept a comma-separated `apn-profiles` list. For 5G NSA include both `lte,5g`. The value `5g` alone selects SA only.

Keep a separate management connection. Use `list_lte_interfaces` with `show_ids=true`. Preview `reset_routeros_properties` for `/interface/lte` with the stable ID and repeat the name and current APN or full legacy list. Set `disabled=true`, `allow-roaming=false` and `sms-read=false`. Repeat the parent for a secondary interface and disable both first. A physical modem must have no children. Supply replacements for a stored `sim_pin` and `modem_init` separately over a trusted connection. An incorrect PIN can lock the SIM.

Review the command before returning `confirm_target`. Check band locks, operator and network mode before enabling. CHR verified APN profile creation and read-back for `auto`, `ipv4` and `ipv6`. The reset checks use simulated modem rows.

## Check wireless limits before writing

For [legacy access rules](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/access-list/), give each TX limit in bits per second, in multiples of eight up to 4294967288. Zero removes the limit. CHR 6.49.18, 7.17.2, 7.25.3 and 7.26rc4 all stored 17 as 24 and 4294967295 as zero.

Use 1..200000000 for [WiFi bridge cost](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/datapath/) and [legacy WDS cost](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/). Confirmed v6 devices also accept 0..4294967295 for WDS. WiFi reports a bridge horizon of `none` as zero and an unlimited steering request count as 4294967295.

For [WiFi Interworking](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/interworking/), use 0..4294967295 for link speeds. On 7.26 and later use 0..255 for load and 0..65535 tenths of a second for measurement duration. The tools also accept wider 32-bit values for those three properties on confirmed earlier WiFi versions.

## Reset a disabled legacy wireless interface

For a single change use `update_wireless_interface`. The legacy create and update tools accept `allow_sharedkey=false` to reject unauthenticated WEP shared-key associations.

For [legacy wireless](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/) use `reset_routeros_properties` with `menu="/interface/wireless"` and one stable `id`. Disable the interface and leave CAP control first. In `properties` repeat `name`, `mac-address`, `mode`, `ssid` and `wireless-protocol`. Set `disabled=true`, `allow-sharedkey=false` and `wps-mode=disabled`. Use native names including `basic-rates-a/g` and `supported-rates-a/g`.

- A physical radio must have no virtual children. Repeat its `country` and set `frequency-mode=regulatory-domain`.
- A virtual AP requires its current `master-interface` and a compatible parent. Repeat the existing `security-profile` with WPA2 and AES-CCM on all interfaces except pure Nv2.
- For Nv2, including `any` on a physical station, set `nv2-security=enabled` and supply `nv2_preshared_key` outside `properties`. Only a synchronized AP takes `nv2_sync_secret`. A sync slave inherits the downlink ratio and period. The tool refuses to silently clear an existing key.

Check VLANs, client isolation, channels and transmit power before confirming and before enabling. CHR 7.26rc4 advertised the arguments but had no legacy radio. Verify on the intended hardware with an independent management connection.

## Reset an unused legacy wireless security profile

Use `reset_routeros_properties` with `/interface/wireless/security-profiles` and the current row ID. Detach the profile from interfaces and connect-list rules first. Even disabled rules count. The default profile and profiles containing WPA1 or static keys are excluded.

Repeat the profile name, `mode=dynamic-keys`, the current `authentication-types` and `management-protection`, `disable-pmkid` and both `unicast-ciphers=aes-ccm` and `group-ciphers=aes-ccm`. Retain active MAC authentication and review RADIUS accounting, timeouts and certificate settings. Omitted properties revert to defaults. Use whole seconds for timers. Group key updates accept 30 seconds through one day.

Supply replacement credentials outside `properties`. Use `wifi_passphrase` for `wpa2-psk`. For `wpa2-eap` list `eap-methods` and supply `mschapv2-username` in properties with `mschapv2_password` for PEAP or EAP-TTLS-MSCHAPv2. For EAP-TLS choose a certificate and a verifying `tls-mode`. [RouterOS applies this mode only to EAP-TLS](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/security-profiles/). Supply `management_protection_key` for allowed or required protection. Review the preview and repeat the request with `confirm_target`. Check association on the target radio before relying on the profile.

## Reset local objects in The Dude

Back up The Dude database and check the server is running. For a [device](https://manual.mikrotik.com/docs/cli-reference/dude/device/), device type, notification, probe or service, read the object's stable ID and check references before renaming it. Use `reset_routeros_properties` with that ID and an explicit `name`. Review the preview and repeat the request with its `confirm_target`. Reset rejects a name held by another row. The router can have duplicate device, device type and service names.

On CHR 7.25.3 and 7.26rc4, RouterOS ignores comments on these local objects and reports that creating an agent is unimplemented. Use the object name for identification. The `/dude/ros` tables address managed routers and require separate checks on the downstream device.

Check the device association for a [service](https://manual.mikrotik.com/docs/cli-reference/dude/service/). On CHR 7.26rc4, a database reload removed all three standalone services in an isolated test, including an untouched row. Their names and IDs were readable before the reload. The same test retained all three device types. Services attached to a managed device were not tested.

## Reset a text file

For [`/file reset`](https://manual.mikrotik.com/docs/cli-reference/file/) use `manage_router_file` with `action=reset`, the current relative path in `source`, and either `destination`, `contents` or both. The tool resolves `numbers` from the exact source name. A new name must be free and in the same directory. Omit `contents` to preserve the original bytes during a rename. An explicit empty string truncates the file. CHR 7.26rc4 ignores type changes. Use `create_router_file` to create a directory.

Back up the original first. Preview without `confirm_target`, then repeat the exact request with the returned confirmation. A change to the original bytes or the proposed replacement invalidates the preview. The router must support on-device SHA-512 conversion. The tool checks the file at the resulting path because a rename can change its ID. It accepts unshared files up to 61,439 bytes and a single encoded console command. If verification fails, inspect both paths before retrying.

## Btrfs reset and transfer destinations

Preview `reset_routeros_properties` by stable row ID and review the command before passing back `confirm_target`. Both [filesystem](https://manual.mikrotik.com/docs/cli-reference/disk/btrfs/filesystem/) and [subvolume](https://manual.mikrotik.com/docs/cli-reference/disk/btrfs/subvolume/) resets require a unique filesystem label, all devices present and no active scrub, balance or replacement.

- For a filesystem, repeat `label` and choose a unique live `default-subvolume` on that filesystem. Use `<FS_ROOT>` for the root. This selection affects future mounts.
- For an unmounted, non-default subvolume with automatic mounting off, repeat `fs`, `name`, `read-only` and `mount=false`. Supply a relative `mountpoint`. Repeat the snapshot's `parent` exactly or omit it for an ordinary subvolume. Review the new path before mounting.

CHR 7.26rc4 advertised `/disk/btrfs/transfer/reset` but returned an internal error on a completed local send. To start another transfer, use `add_routeros_item` and choose a new destination file or an SSH address with an optional port from 1 to 65535. Copies require a different local file.

## Btrfs snapshot identity

On CHR 7.25.3 and 7.26rc4, set the [subvolume](https://manual.mikrotik.com/docs/cli-reference/disk/btrfs/subvolume/) name, parent and read-only flag at creation. A read-only snapshot requires a parent. A copy can inherit the parent from an existing snapshot. Use `read_routeros_table` on `/disk/btrfs/subvolume` with `fs`, `name`, `fullname`, `uuid` and `read-only` to identify the resulting row. The temporary ID returned by RouterOS during creation can change immediately.

For a [transfer](https://manual.mikrotik.com/docs/cli-reference/disk/btrfs/transfer/), check `status` and `file` on `/disk/btrfs/transfer`. Use the snapshot name in `send-subvolumes` even when the full path contains a parent directory.

## WireGuard profile transfers

Use `transfer_local_vpn_profile` only with a trusted configuration. Review the addresses, endpoints and allowed networks before importing. An import can create an enabled interface immediately. Set `sensitive_file_approved` to true only after reviewing the operation.

- To import a local file, use `request.action = wg-import` with `request.file`, for example `flash/site.conf`. Confirm with `wg-import flash/site.conf`. The tool checks profiles up to 1 MiB on the router.
- For RouterOS 7.19 or later, supply `request.config_string` instead of `request.file`. Use a single standard WireGuard profile up to 61439 UTF-8 bytes. Omit `confirm_target` for a local preview. Confirm the returned target with the same profile and device. Keep the text out of audit reasons.
- To export, use `wg-export` with an interface ID or `peer-export` with a peer ID. Specify a new file in an existing directory. For example, confirm `peer-export *A flash/client.conf`. The selected private key must be available on the router. The tool checks for that key inside the file without returning it. Protect and remove the file after transfer.

An import checks the new interface ID, disabled flag and peer count. If verification fails, inspect interfaces, peers and addresses before retrying. RouterOS can retain a partial import. Check routing and connectivity separately. WireGuard exports omit interface IP addresses, routes and firewall rules.

For [WireGuard import](https://manual.mikrotik.com/docs/cli-reference/interface/wireguard/wg-import/), keep the MCP input `request.file` across versions. The tool checks command arguments before submitting a profile. CHR 7.17.2 accepts `file` and lacks inline import. CHR 7.25.3 and 7.26rc4 use `config-file`. With `request.as_value=true`, the tool checks the native receipt and returns the new `id`, `disabled` flag and peer count. Check the flag before assuming the interface is inactive. In isolated tests, an inline interface-only profile was enabled immediately.

For [interface export](https://manual.mikrotik.com/docs/cli-reference/interface/wireguard/wg-export/) and [peer export](https://manual.mikrotik.com/docs/cli-reference/interface/wireguard/peers/show-client-config/), `request.as_value=true` returns the verified file path and peer count. RouterOS can include a private key in the file even with the default flags. On a supporting router, `peer-export` also accepts `request.show_sensitive=true` with confirmation such as `peer-export *A flash/client.conf show-sensitive`. This explicitly requests sensitive output on the device. Only the response type and field count are read over SSH for that command. The tool keeps the configuration and QR image out of its response.

## Manage encrypted cloud backups

Use `manage_cloud_backup` with an exact `confirm_target`. MikroTik cloud services require a supported license. Keep download keys and passwords in dedicated host references.

- For [upload](https://manual.mikrotik.com/docs/cli-reference/system/backup/cloud/upload-file/), select an encrypted `.backup` file and a `cloud_name`. For `create-and-upload`, supply `password_ref` instead of a file. Replacing an existing entry rotates its download key.
- For [download](https://manual.mikrotik.com/docs/cli-reference/system/backup/cloud/download-file/), supply the owned backup ID or a `secret_download_key_ref` and an unused root filename ending in `.backup`. Only `download-and-apply` restores the configuration and reboots the router. Verify recovery access first and check connectivity after the reboot.
- For [removal](https://manual.mikrotik.com/docs/cli-reference/system/backup/cloud/remove-file/), confirm the exact owned backup ID. Removal, replacement and restore require `backup_verified=true`.

By default the tool waits for `finished` and checks the entry or nonempty download. These checks do not establish restore readiness. A restore request always reports `verified=false` in JSON. The same progress options as support files apply, including `as_value`, `once`, `duration`, `interval`, `freeze_frame_interval` and `without_paging`. If a sample shows `working...` or the connection closes, check the router before retrying.

Use `file` for the backup itself and `progress_file` for a separate private text log. Add the log path at the end of `confirm_target`, after any replacement or reboot confirmation. For example, use `upload new site.backup transfer.txt`. To append to an existing log, set `append=true` and confirm `upload new site.backup transfer.txt append`. Logging can return early. The tool checks the new status on the router and keeps cloud error details private.

With `secret_download_key_ref`, choose a fresh log and use `duration` for a bounded sample. RouterOS rejects `once`, `without_paging` and `append` without a slot number. The tool formats `as_value=true` locally for these downloads. Never add an unrelated slot number. To inspect supported fields without starting a transfer, use `describe_routeros_fields` with `menu="/system/backup/cloud"` and operation `upload-file`, `download-file` or `remove-file`.

## OpenVPN profile transfers

Use `transfer_local_vpn_profile` with `sensitive_file_approved=true` after reviewing the local files, server and routing changes. Use root-level filenames. Keep profiles and keys private.

- For [import](https://manual.mikrotik.com/docs/cli-reference/interface/ovpn-client/import-ovpn-configuration/), set `request.action=ovpn-import`, `file`, `username` and `password`. Confirm with `ovpn-import site.ovpn`. Supply `key_passphrase` for an encrypted key. Omit it when using `skip_cert_import=true` for certificates already installed. A verified import requires a new client ID. Inspect warnings, routes and the disabled flag before connecting.
- For [export](https://manual.mikrotik.com/docs/cli-reference/interface/ovpn-server/server/export-client-configuration/), set `request.action=ovpn-export`, `server`, `address`, PEM filenames `ca`, `certificate`, `client_key` and an unused `file`. Confirm with `ovpn-export main site.ovpn`. RouterOS generates `client<timestamp>.ovpn`. Its CLI `file=` option saves the progress log. The tool checks the endpoint and embedded files on the router before renaming the profile. This checks file contents only. Verify certificate validity and connectivity separately.

To keep a separate private progress log, set `request.progress_file="transfer.txt"` and include it after the profile filename in `confirm_target`, for example `ovpn-export main site.ovpn transfer.txt`. For an existing text file, set `request.append=true` and confirm `ovpn-import site.ovpn transfer.txt append`. The tool reads the final progress line from the new bytes and verifies the client or profile separately. Keep both files private.

Both operations accept `request.as_value=true` for a JSON receipt with the client ID and warnings flag or the verified filename. For progress use `once=true` or `duration` (20 ms to 5 seconds) with optional `interval` (up to 25 intervals). `without_paging` disables the console pager. `freeze_frame_interval` requires support on the selected command and was absent on 7.17.2. A short observation window can end before the operation finishes. If the result is uncertain, check the router's clients, destination and generated `client*.ovpn` files before retrying. Securely collect the intended profile and remove sensitive files when finished.

## Management access resets

Preview `reset_routeros_properties` with the exact `menu`, stable `id` and current `properties`. Check the generated command before returning `confirm_target`. Keep a separate administrative session available.

- For `/ip/service`, use `list_ip_services` or `get_ip_service` with `show_ids=true` and `static_only=true`. Select a disabled service, repeat `disabled=true`, `port`, `vrf`, `max-sessions` (1–1000) and all allowed prefixes in `available-from` or its `address` alias. Include both `certificate` and `tls-version` for TLS services. RouterOS 7.26rc4 accepts TLS fields on the plain API service but ignores them. For a deliberate removal of source restrictions use `set_ip_service` with `clear_address=true`.
- For `/user`, select a disabled local account with no active sessions. Repeat its name, group, address list, comment, `disabled=true`, inactivity policy and timeout. Use explicit empty strings for an already empty comment or address list. Supply the new password separately in `secret`. RouterOS can clear password expiry during reset. The tool verifies public settings only. Passwords are write-only. Review expiry and access restrictions before enabling the user.
- For `/user/group`, select an unused custom group outside the AAA default. Repeat its name, skin, comment and complete policy. For example, `"read,test"` grants exactly those permissions. An empty string represents no grants. The preview includes a denial for each omitted right and must match the group's existing policy.
- For `/special-login`, get the stable ID from `list_special_logins`. Repeat the disabled binding's user, serial port, channel and `disabled=true`. A user can have multiple bindings.

## Run an SSH check from a router

Use `test_ssh_from_device` for [`/system ssh-exec`](https://manual.mikrotik.com/docs/cli-reference/system/ssh-exec/). The router opens the connection to the authorized destination. The default command reads its RouterOS identity. Other commands can change the remote system, so every MCP request needs an audit `reason`.

```json
{
  "address": "192.0.2.2",
  "user": "operator",
  "src_address": "192.0.2.1",
  "vrf": "main",
  "as_value": true,
  "reason": "Verify the lab router identity from the management network"
}
```

For [`/system ssh`](https://manual.mikrotik.com/docs/cli-reference/system/ssh/), set `operation` to `"ssh"` and omit `as_value`, `password` and `known_hosts_ignore`. Supply the remote user explicitly. Configure the key and verify the host first. This mode needs an SSH terminal outside Safe Mode and runs one command. It never answers prompts. RouterOS reports no exit code in this mode. Verify the remote state before retrying if output is missing.

- The existing `host` alias still works. For link-local IPv6, use an exact interface suffix such as `fe80::2%ether2`. RouterOS 6 supports only the main table. Use the same IP family for the source and destination.
- Prefer the router's SSH key. To supply `password`, first pin the server IP with `pin_router_ssh_host` and provide an independently verified `expected_fingerprint`. SHA256 fingerprints with or without the trailing `=` are accepted. Host validation must be enabled without trusted subnet exemptions. Only `false` is accepted for `known_hosts_ignore`. Omit that switch on older versions without host validation.
- With `as_value`, read `exit-code` and `output`. A RouterOS command can return an error in the output even with a zero shell exit code.
- To save output on the originating router, give an unused `output_to_file` path under an existing directory. The tool checks file creation. Inspect the file for remote errors because redirected output is absent from the reply. Check both endpoints before retrying an interrupted operation.

### Run a command over RoMON

For [`/tool romon ssh`](https://manual.mikrotik.com/docs/cli-reference/tool/romon/ssh/), call `test_ssh_from_device` with `operation: "romon-ssh"`. Supply the exact nonzero unicast RoMON ID in `address`, the remote `user` and an audit `reason`. The default command reads the remote identity. You can also supply `command` and an unused `output_to_file` on the originating router.

Use an existing RoMON network, a configured SSH key and an SSH management session outside Safe Mode. Omit `port`, `vrf`, `src_address`, `password`, `as_value` and `known_hosts_ignore`. An interrupted session can leave the remote outcome unknown. Check the destination and file before retrying.

CHR 7.25.3 and 7.26rc4 stored the RoMON peer key under the shared `::` entry in [known hosts](https://manual.mikrotik.com/docs/cli-reference/ip/ssh/known-hosts/). Verify the public key and fingerprint independently before provisioning that entry. Check for an existing key first. Replacing it could affect other RoMON connections. Supply `expected_fingerprint` to require a matching entry and enabled host validation without trusted subnet exemptions. The command never accepts a trust prompt. Older versions without known hosts cannot perform this check.

## SSH identities and local accounts

Use the full [local group name](https://manual.mikrotik.com/docs/cli-reference/user/group/) from `list_user_groups`. A shortened name can grant the wrong permissions. `add_user` and `update_user` resolve that name to one group ID before writing. `list_users`, `get_active_users` and `read_routeros_table` compare the full group name. The generic table also compares the full management service name in `via`. On RouterOS 6 it reads each selected [active session](https://manual.mikrotik.com/docs/cli-reference/user/active/) by ID to include the group and RADIUS status.

On CHR 6.49.18, 7.17.2, 7.25.3 and 7.26rc4 the router refused to rename a disabled [local account](https://manual.mikrotik.com/docs/cli-reference/user/), even with a replacement password. Check `get_user` before retrying other edits. The tool never recreates the account. To remove an account's source network restriction, explicitly pass `address=""` to `update_user`. This expands where the user may log in. To restore the default WebFig skin, pass `skin=""` to `update_user_group`. Omit either field to keep its current setting.

To check [copy-from](https://manual.mikrotik.com/docs/cli-reference/) support on the selected router, call `describe_routeros_fields` with `menu: "/user"` or `menu: "/user/group"`, `operation: "add"`, `field: "copy-from"` and `live: true`. The response identifies the creation tool and its `copy_from` input. Check `advertised` before using it. The lookup does not copy an account or group.

Use `list_users` or `list_user_groups` with `show_ids=true` for the source `.id`. The `active_only` filter on `list_users` matches local accounts with a non-RADIUS session, including the account running the query.

- To copy a group, pass `copy_from` and a new name to `add_user_group`. List every permission to grant in `policy`. The tool explicitly denies all other rights and verifies the result. On CHR 7.26rc4 an empty native policy inherited the source grants when copying.
- To copy a local account, use `add_user` with `copy_from`, a new name, a fresh password, an exact group and `disabled=true`. Review the copied address restrictions and inactivity settings before enabling the account. The tool verifies the new ID, name, group and disabled state without reading the password.

On RouterOS 6.49.18 use `live: false` for static field lookup. The router supports copying accounts and groups but lacks `/console inspect`. The list tools select public fields from `print as-value` to include stable IDs. Group copies require all 18 source permission names, including `dude` and `tikapp`. The three tested RouterOS 7 builds (7.17.2, 7.25.3 and 7.26rc4) expose 17 permissions, including `rest-api`. To [change group permissions](https://manual.mikrotik.com/docs/cli-reference/user/group/), use `update_user_group` with explicit changes such as `policy: ["!write"]`. RouterOS 6.49.18 lacks group reset.

The local account copy checks the new ID, name and group on a row filtered by `disabled=yes`. On 7.17.2 the filter works even when the printed row omits the disabled flag. Check the existing destination before retrying an unconfirmed copy.

Keep independent administrative access when changing login settings. RouterOS can delete a local source file after importing a key.

- For an inline OpenSSH public key, call `add_user_ssh_key` without `confirm_target`. Independently check the device, exact username and SHA256 fingerprint in the local preview. Repeat its target to apply. An inline trailing label overrides `info`.
- To copy a public key record's labels, use `copy_from` with the stable ID from `list_user_ssh_keys` and supply a new public key unused on the router. Verify the source ID in the preview too. Omitted `comment` and `info` carry over. Empty strings clear them unless the key line supplies a label. The tool verifies the new ID, owner, fingerprint and labels.
- For incoming connections, `set_user_ssh_keys` imports a public key file for `username`. An explicit `info` overrides the file label. Both public key tools resolve the account by exact name because RouterOS can expand a prefix to another login. The default SSH policy can stop accepting password login for that user. Check the resulting fingerprint with `list_user_ssh_keys`.
- For outgoing connections, use `maintain_router_user` with the current account `id`, `user` and one root filename in `private_key_file`. The legacy `file` field is an alias. Choose `import-private-key` for encrypted PKCS#8 and provide `passphrase`. Confirm with a string such as `import-private-key *A guest client.pem`. For an existing plain PKCS#8 or PKCS#1 RSA file, explicitly select and confirm `import-unencrypted-key`. RouterOS rejects the OpenSSH private file format. An optional `info` label helps identify the new entry.
- For a server identity backup, `export_ssh_host_key` requires the RouterOS `sensitive` policy. Choose an unused root filename prefix and supply `passphrase` to encrypt the private file. The tool checks the encryption header locally on the router. Omitting the passphrase can leave a plaintext private key. Restrict access to the files and remove them when finished.
- To require a new password at the next interactive login, select `expire-password` in `maintain_router_user`. For example, confirm `expire-password *A guest` after checking the ID and username. The tool verifies the expired flag for that account.

## Verify IPsec changes

Use `create_ipsec_profile` for IKE settings and `create_ipsec_proposal` for phase 2. Both accept `lifetime` from 0 to 4,294,967,295 whole seconds. A [profile](https://manual.mikrotik.com/docs/cli-reference/ip/ipsec/profile/) also accepts a `dpd_interval` of up to one hour. Use `disable-dpd` or `0s` to turn detection off. Omit `dpd_maximum_failures` in that case.

To clear a custom IKE port on a [peer](https://manual.mikrotik.com/docs/cli-reference/ip/ipsec/peer/), use `update_ipsec_peer` with `{"name":"branch","port":0}`. A passive peer ignores custom ports. The tool verifies public settings without reading back the PPK secret.

For [policies](https://manual.mikrotik.com/docs/cli-reference/ip/ipsec/policy/), `ipsec_protocols` takes one value, `esp` or `ah`. Use `src_port` and `dst_port` on concrete policies. A port of `0` means `any`. Templates ignore port selectors. Omit encryption settings for `discard` and `none`.

Creation returns a row ID. Edits and removals by name require exactly one match. If verification fails, inspect the saved row before retrying. Changing tunnel mode can also change the effective source and destination selectors. Review both before enabling the policy.

### Reset IPsec settings

Use `reset_routeros_properties` with `/ip/ipsec/settings`, `/ip/ipsec/mode-config` or `/ip/ipsec/policy/group`. Preview the changes, review the defaults and repeat with the returned `confirm_target`. Select a non-default row by `id` and include `name` for either row menu. RouterOS can clear the name if omitted. The global settings menu takes no row ID. If accounting is off, explicitly choose whether to enable it. The [RADIUS interim interval](https://manual.mikrotik.com/docs/cli-reference/ip/ipsec/settings/) takes whole seconds.

For a [mode configuration](https://manual.mikrotik.com/docs/cli-reference/ip/ipsec/mode-config/), set `responder` and choose the matching DNS behavior. An initiator takes `use-responder-dns`. A responder takes `system-dns`. Set it to `false` to provide `static-dns`. On CHR 7.26rc4, a reset could retain static DNS servers, IPv6 allocations and split routes. To clear these on a responder, use `{"name":"branch","responder":true,"system-dns":false,"static-dns":"","address6":"::/0","split-include":""}` as `properties`. Inspect the result before linking a peer.

[Policy groups](https://manual.mikrotik.com/docs/cli-reference/ip/ipsec/policy/group/) can bind an eligible interface. CHR 7.26rc4 rejected Ethernet and loopback interfaces and ignored group comments. Reset only exposes `name` and `interface`.

## Check IPsec identity settings

Use `read_routeros_table` with `{"menu":"/ip/ipsec/identity","fields":["peer","auth-method","eap-methods","generate-policy","mode-config","policy-template-group","match-by","remote-certificate"]}`. Add `my-id`, `remote-id` or `notrack-chain` to inspect those bindings. The table excludes passwords and key material.

For a new [EAP identity](https://manual.mikrotik.com/docs/cli-reference/ip/ipsec/identity/), set `auth_method` to `eap` and supply `eap_methods` as a comma-separated list such as `eap-peap,eap-ttls`. Provide the certificates and credentials required by the chosen method. When editing an identity, omit `auth_method` to keep its current method. RouterOS can silently ignore EAP and certificate options on pre-shared-key identities, so the tools reject those combinations.

Creation returns a verified row ID. If verification fails after a write, inspect the row before retrying. Verification checks public settings on the router. It does not retrieve credentials or test tunnel negotiation.

## Inspect service configuration

Use `read_routeros_table` with `fields` to select `called-id` and `realm` on `/radius`, `denied-oids` on `/snmp/community` or `policy` on `/system/history`. Community names and history commands stay outside the projection.

For `/caps-man/interface` select `configuration`, `datapath` and `security` for profile names. On legacy `/interface/wireless` choose `print_mode` of `basic` or `advanced`. The advanced view adds radio settings such as channel guard interval and transmit chains. Both views exclude pre-shared keys.

## Live IPsec sessions

Use `get_ipsec_active_peers` with `stats: true` for traffic counters. To disconnect one session, pass its fresh `.id` as `numbers`, `remote-address` as `expected_remote_address` and `spii` as `expected_spii` to `disconnect_ipsec_peer`. Preserve leading zeros. Confirm an independent management path before setting `confirm: true`. The peer can reconnect immediately. RouterOS `kill-connections` affects every session and is exposed separately as `disconnect_all_ipsec_peers`.

Use `get_ipsec_installed_sa` with `src_address`, `dst_address` or `spi` to inspect one direction. Check `current-packets`, `current-bytes` and `expires-in` without requesting key material. For protocol-specific counts use `read_routeros_table` on `/ip/ipsec/installed-sa` with an `ESP` or `AH` boolean filter on RouterOS 7.

## IPsec keys

Use `manage_ipsec_key_material` with a trusted local file or an existing peer. Confirm the exact action and target. The tool returns no key material.

For [PSK generation](https://manual.mikrotik.com/docs/cli-reference/ip/ipsec/key/psk/generate/), [public export](https://manual.mikrotik.com/docs/cli-reference/ip/ipsec/key/rsa/export-pub-key/) and [RSA import](https://manual.mikrotik.com/docs/cli-reference/ip/ipsec/key/rsa/import/), `request.as_value=true` returns `[]` only after a native empty receipt and a separate check of the peer key count, public PEM file or imported key type. The tool waits up to five seconds for a delayed public file and never repeats the export. CHR 6.49.18 accepted our encrypted PKCS#1 sample. The three tested 7.x versions rejected it. Check the format and encryption support on the target before migration.

- For `/ip/ipsec/key/psk/generate peer=edge count=10 size=256`, use `request: { action: "generate-psk", peer: "edge", count: 10, size: 256 }` and `confirm_target: "generate-psk edge count=10 size=256"`. The tool checks the change in the peer's key count. Avoid concurrent edits. It limits one batch to 256 keys. Omit both options to generate one key at the router's default size. Explicit sizes are in bytes.
- For RSA generation, use `action: "generate"` and supply `name`. The default is 4096 bits. An 8192-bit request requires adding `bits=8192` to the confirmation, for example `generate edge bits=8192`. Key generation can block management access for minutes. After a timeout, wait and check the key name and size before retrying.
- Use `export-public` with the source private key name and a new `.pub` file. To import the public PEM on the other router, select `import-public` with a new key name and the local filename. For example, confirm with `import-public edge edge.pub`.
- For a private `.pem` or `.key` file, `import` requires a passphrase. CHR 7.26rc4 rejected the encrypted PKCS#1 and PKCS#8 samples used in testing. The tool never retries without the passphrase. Use `import-unencrypted` only for an existing trusted unencrypted file on the router. Protect the file and remove it when no longer needed.

## Reset trust and revocation settings

Read `get_certificate_settings` before changing [certificate settings](https://manual.mikrotik.com/docs/cli-reference/certificate/settings/). Use `configure_builtin_trust_store` for a trust change alone or `configure_routeros_settings` for a CRL change. The router reports `current-defaults` only in default mode. CHR 7.26rc4 accepts that argument but ignores it.

For a reset, supply `builtin-trust-store`, `crl-download` and `crl-use` explicitly. Review the services that depend on the built-in authorities before confirming. Replacing the list can interrupt TLS connections. This example keeps the RouterOS default trust policy and requests revocation checks.

```json
{
  "menu": "/certificate/settings",
  "properties": {
    "builtin-trust-store": "default",
    "crl-use": true,
    "crl-download": true,
    "crl-store": "ram"
  }
}
```

## Reset IP Cloud settings

Use `set_ip_cloud` to change individual [IP Cloud settings](https://manual.mikrotik.com/docs/cli-reference/ip/cloud/). Set `ddns_update_interval` to `none` for automatic updates or use whole seconds from 60 through 4294967295. A value such as `1h` works. CHR truncates fractional seconds. Use `set_ip_cloud_advanced` to choose whether DDNS publishes the local address.

Use `reset_routeros_properties` with `menu="/ip/cloud"` and explicit `ddns-enabled` and `update-time` in `properties`. Switching to `auto` can remove the DNS name when Back To Home is off. Check the preview and repeat the request with its `confirm_target` only after reviewing the impact.

On a router with Back To Home, specify `back-to-home-vpn` explicitly. Reset is blocked while the VPN is active. Enabling the VPN creates remote access and firewall rules. Use `set_back_to_home_vpn` separately for deliberate revocation. A revoked VPN loses users and peers.

## Certificate import and public export

RouterOS 7.26rc4 accepts `/certificate set pem` but left the original fingerprint and template unchanged in CHR tests. Use `create_certificate` to add one new public certificate, or `import_certificate` to import a certificate and its private key. See the [RouterOS certificate guide](https://manual.mikrotik.com/docs/authentication-authorization-accounting/certificates/).

For an inline pair, provide one PEM certificate followed by its matching private key, preserving line breaks. Supply the passphrase separately on a trusted connection. Keep both out of comments and audit reasons. The tool checks the key locally. Inline pairs default to `trusted=false` and `no_key_export=true`. After import, the tool checks the new ID, fingerprint, presence of the key and requested trust. RouterOS does not expose a matching readback of the export restriction. For an existing certificate, import its key separately. If an import is unconfirmed, check `list_certificates` before retrying. RouterOS consumes uploaded files on import.

Use `as_value=true` to get JSON import counters. The default response is text. For a public export, supply an unused filename stem. The default `type=pem` creates a `.crt` file. Use `type=pkcs12` only with a certificate that has no private key. RouterOS 7.26rc4 produced a public `.p12` archive without an integrity MAC. Verify the SHA-256 certificate fingerprint independently after download.

## Inspect a cellular modem or provision an eSIM

Use a fresh LTE interface ID or serial PPP client ID. To check available columns without starting a scan or consuming a carrier code, call `describe_routeros_fields` with `operation="scan"`, `"info"` or `"provision"` and the corresponding menu. Add `live=true` for device completion. The fixed replies for `at-chat` and `esim-id` have no `proplist` completion.

- `inspect_lte_modem` accepts `metric="signal"` or `"firmware"`. For serial PPP, set `interface_type="ppp-client"` and omit `wait`. With `as_value=true`, the tool returns `output`. The LTE-only `metric="eid_suffix"` returns the last four digits as `eid_suffix`.
- `diagnose_routeros_item` with `action="/interface/ppp-client/info"` returns the final sample. Request `once=true` or use a timed window such as `duration="2s"` and `interval="500ms"`. The first sample can be empty during modem initialization. Use a timed window for the final reading. The default columns are manufacturer, model and revision. IMSI, ICCID and serial numbers are masked. Only `AT+CSQ` and `AT+CGMR` are allowed for `user_command`.
- `sample_routeros_radio` can interrupt the connection. For [LTE](https://manual.mikrotik.com/docs/cli-reference/interface/lte/scan/) or [serial PPP](https://manual.mikrotik.com/docs/cli-reference/interface/ppp-client/scan/), repeat the action and ID in `confirm_target`. Select `operator` and `mcc-mnc` explicitly for carrier details. For instance, on a separate management connection you can request

```json
{
  "action": "/interface/lte/scan",
  "id": "*A",
  "confirm_target": "/interface/lte/scan *A",
  "duration": "2s",
  "as_value": true,
  "proplist": ["access-technology", "rsrp", "rsrq"]
}
```

For [eSIM provisioning](https://manual.mikrotik.com/docs/cli-reference/interface/lte/esim/provision/), pass the carrier code in `activation_secret` or use `sm_dp_plus` and `matching_id`. Keep codes out of `reason`. Activation defaults to off. Repeat the modem ID in `confirm_modem`, appending `activate` and `force-confirmation` in that order for each enabled option. Use `once=true` or an `interval` to sample progress. With `as_value=true` you get `status` by default. Choose `name` or `spn` explicitly to display them. ICCID stays masked. A progress sample can arrive before registration. Check the profile list before retrying a single-use code.

For a private sample use `progress_file="esim.txt"` and `confirm_file="esim.txt"` alongside `confirm_modem`. To append to an existing file set `append=true` and `confirm_file="esim.txt append"`. RouterOS stores the selected columns unmasked in this file. Keep the default status-only selection unless you need subscriber data. The tool checks provisioning options on the modem before sending the code for file output.

CHR 7.17.2 advertised `switch` instead of `activate` for provisioning and lacked `proplist` for both provisioning and PPP info. Use a compatible driver and version. The tool does not translate activation flags or retry on failure.

## Sample a port, modem or mesh link

Use `describe_routeros_fields` with a menu and operation, for example `menu="/interface/ethernet"` and `operation="cable-test"`. Add `live=true` to check column completion on the target without running a test. Older drivers can lack `proplist` or `freeze_frame_interval`.

Preview `run_routeros_hardware_task` with the stable ID from the relevant interface menu. Verify independent management before confirming a [cable test](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/cable-test/) or [60 GHz alignment](https://manual.mikrotik.com/docs/cli-reference/interface/w60g/align/). Both can interrupt service. For example, preview a single cable reading with

```json
{
  "action": "/interface/ethernet/cable-test",
  "id": "*A",
  "as_value": true,
  "proplist": ["status", "cable-pairs"]
}
```

Repeat the preview's `confirm_target` to run. The tool checks the returned port ID. A link status alone gives no pair measurement. For repeated sampling, use `duration="1s"` and `interval="200ms"` instead of `once=true`. Structured output can contain just the final sample. Alignment defaults to ten seconds and requires the driver to advertise a unique selector and the requested options.

For `/interface/lte/firmware-upgrade` or `/interface/ppp-client/firmware-upgrade`, set `upgrade=false` to check versions. Sampled PPP checks use the device default unless you choose a file or channel. Older PPP drivers lack `update-channel`. Legacy calls without sampling options default to installation. Verify the source, backup and recovery path before installing and check the version again afterward.

To save a single text result, preview `run_routeros_hardware_task` with `file="link.txt"` and omit timing and JSON options. For example, the cable preview for port `*A` asks you to confirm `/interface/ethernet/cable-test *A once link.txt`. To add a result to an existing private text file, set `append=true` and include the trailing `append` in the confirmation. Inspect the file before retrying an unconfirmed write. A test can interrupt the link even if it writes only a header.

[PPP](https://manual.mikrotik.com/docs/cli-reference/interface/ppp-client/firmware-upgrade/) and [LTE](https://manual.mikrotik.com/docs/cli-reference/interface/lte/firmware-upgrade/) file snapshots require `upgrade=false` and no firmware image. The tool includes status when you select columns. A progress sample can precede the final version result. A [disk blink](https://manual.mikrotik.com/docs/cli-reference/disk/blink/) file can contain only a RouterOS header. Check the physical LED separately.

For [mesh traceroute](https://manual.mikrotik.com/docs/cli-reference/interface/mesh/traceroute/), call `check_local_link_health` with `authorized_network=true` and `request` containing `action="mesh-status"`, the mesh `id` and a known destination `mac`. Set `request.as_value=true` for JSON. Add `address` to `request.proplist` only when authorized to inspect hop MACs.

## Review CMR pairing ports

In `manage_cmr_operation`, set `request.action` to the supported `/cmr/client/push-button` or `/cmr/push-button` path. Pairing can grant access. Use one exact interface name in `request.interface` or an array of names. Arrays also accept interface lists, so verify their current membership before confirming. For arrays or sampling options, copy the complete preview command into `confirm_target`. Use `request.as_value=true` for state and error details. Select `peer` or `peer-id` explicitly in `request.proplist` when needed. A discovery sample does not establish that pairing succeeded.

For a private log, set `request.progress_file="pair.txt"` and optionally `request.append=true` for an existing file. Confirm the whole preview including the destination. The log includes state and error, plus any selected peer fields. On CHR 7.26rc4 the client reported `server discovery` with the server disabled. The enabled server reported `client discovery` with the CMR package installed.

For CMR, CHR renewal and eSIM, the tool checks only newly written, complete lines on the router. More than 2,048 new bytes, unknown states or an error leave progress unconfirmed. The operation may already have started. Check its state before another attempt.

For [client approval](https://manual.mikrotik.com/docs/cli-reference/cmr/client/pair/), use `request.action="/cmr/client/pair"` and the exact active or sole pending `request.controller_address`. For [controller approval](https://manual.mikrotik.com/docs/cli-reference/cmr/device/pair/), use `request.action="/cmr/device/pair"` with one stable `request.id` or reviewed `request.labels`. Check label membership before confirming. Credentials require a single trusted peer. Omit `confirm_target` to preview, then repeat the exact target after review.

Set `request.as_value=true` to see the last status as JSON. In `request.proplist`, select `status` and optionally `address` on the client or `device` on the controller. The tool checks status even when omitted from the output. The observation window defaults to 5s. To shorten it, use `request.duration` (20ms to 5s). Keep `request.freeze_frame_interval` within that window. Use `request.without_paging` to disable paging. A result of `confirmed, waiting for device` means the device still needs to approve. Verify both peers before retrying.

## Copy or format a disk

Both operations overwrite storage. Verify the physical destination and backup first. Use `describe_routeros_fields` on `/disk` with `operation="copy"` or `operation="format"` to inspect the output fields without writing.

For [disk copies](https://manual.mikrotik.com/docs/cli-reference/disk/copy/), choose `check_router_storage` with `request.action="copy-disk"`. Supply `source`, `destination` and `backup_verified=true` inside `request`. Both slots must be idle and unmounted without child partitions. An unrecognized filesystem can still contain valuable data. Use `action="copy"` for the separate SFTP operation between preallocated scratch files.

- Specify `bytes`, `src_offset` and `dst_offset` in bytes. Offsets default to zero. Omitting `bytes` copies the remaining source range. In `confirm_target` repeat the action, both slots, the exact byte count and both offsets, for example `copy-disk pcie1 pcie2 4096 512 1024`.
- Set `request.as_value=true` to receive the byte counts in `status`. For a complete copy, omit `once`, `duration` and `progress_file`. Each requires `allow_partial=true` because it can leave a partially overwritten disk. Use `interval` only with `duration`. Check the destination independently before another write.
- For a deliberately bounded scratch disk test, use `request.progress_file="copy.txt"` and confirm `copy-disk pcie1 pcie2 4096 512 1024 copy.txt`. To append to an existing text file, include `request.append=true` and add a space and `append` to the confirmation. On CHR 7.25.3 and 7.26rc4 even `file=` alone stopped a 32 MiB copy before the middle of the range.

For [formatting](https://manual.mikrotik.com/docs/cli-reference/disk/format/), `format_disk` requires a unique `slot` and `confirm=true`. Use `as_value=true` for the `output` rows. The tool checks the filesystem and requested label on the same slot or on the new MBR partition. FAT32 stores the label in uppercase. A time limit can end observation before formatting finishes. Check `list_disks` before retrying.

Both operations support `duration`, `freeze_frame_interval` and `without_paging` on compatible releases. Use the same input level as `as_value`. The older `format-drive` command and legacy encryption options cannot return progress through this tool.

## Identify or read several disks

Use `run_routeros_hardware_task` with [`/disk/blink`](https://manual.mikrotik.com/docs/cli-reference/disk/blink/) to identify disks on hardware with slot LEDs. For a [read test](https://manual.mikrotik.com/docs/cli-reference/disk/test/), select stable IDs from the same `/disk` listing. For example, preview a three-second read on two devices with this request.

```json
{
  "action": "/disk/test",
  "id": "*1",
  "additional_disk_ids": ["*2"],
  "duration_seconds": 3,
  "disk_test": { "direction": "read", "pattern": "random", "block_size": 4096 }
}
```

Check the preview and repeat the request with its exact `confirm_target`. Each ID must resolve to a different disk. The read test can increase storage latency. Use `type: "filesystem"` inside `disk_test` only for mounted filesystems. A low `entries_to_show` can leave only the aggregate `TOT` row. Omit `additional_disk_ids` for a single target and for all other actions.

Use `describe_routeros_fields` with `menu="/disk"` and `operation="test"` to list the eleven public benchmark columns. Set `live=true` to check completion without starting a benchmark. Pass `proplist`, `as_value`, `freeze_frame_interval` and `without_paging` at the top level, alongside `disk_test`.

For example, `"proplist": ["disk", "rate", "iops"]` with `"as_value": true` returns one sample or an array of samples. The tool also requests `state` to detect a failed test on versions that omit the failure flag. On CHR 7.17.2, a filesystem with less than 10 MB free reported zero throughput and a space error. The tool rejects a failed or incomplete sample. Choose fewer entries or columns if the JSON exceeds 4096 characters.

For disk identification, choose `once=true` or a timed run with `duration_seconds` and an optional `interval`. A timed run defaults to five seconds and accepts up to 25 intervals. Disk identification accepts the same display options as the benchmark except `proplist`. Use an LED-capable physical slot. With `as_value=true`, the tool checks the returned `.id` values against the requested slots in order. Verify the LEDs physically.\n\nBefore unplugging a disk, use `eject_disk` with the hardware slot name. The tool checks that one nonempty hardware slot matches and verifies `empty=yes` and `mounted=no` afterward. If the check fails, inspect the slot before unplugging or retrying.

## Reset one disk entry

Use `set_disk` for a targeted change. To reset [disk properties](https://manual.mikrotik.com/docs/cli-reference/disk/), back up the data and review consumers first. Call `reset_routeros_properties` with `menu="/disk"` to list the supported fields. Use the existing row `id`, `slot`, `type` and `disabled=true`. The entry must already be disabled, unmounted, idle, outside active swap and free of dependent disks. A hardware disk needs a serial number. Opal-enabled disks are excluded.

For example, to preview changes to an unused tmpfs entry, substitute its actual identity and desired size.

```json
{
  "menu": "/disk",
  "id": "*A",
  "properties": {
    "slot": "scratch",
    "type": "tmpfs",
    "disabled": true,
    "tmpfs-max-size": "4MiB",
    "mount-filesystem": false
  }
}
```

- Repeat the backing file and offsets, partition geometry, remote endpoint and user or array settings for the selected type. Repeat `mount-read-only=true` on read-only mounts. Use exact sizes such as `4MiB` or `4194304` bytes. Omitted mount settings may return to defaults.
- Keep existing exports, sharing and swap flags. Include their current interface, server identity, allowed host, port and encryption settings as applicable. RouterOS can silently ignore options for inactive exports.
- Pass existing client or server passwords separately through the listed credential inputs. A `crypted` disk requires the current `encryption_key`. For physical drive protection see `enable_disk_self_encryption` below.
- For a RAID member, disable the array and all members first. Repeat `raid-master`, the current `raid-role` and `raid-member-failed=false`. Read the current role before preview. RouterOS can move a spare into a vacant position immediately. CHR 7.26rc4 reports a spare as `4294967295` in `get` and `spare` in `print`. Use `set_raid_member_failed` for failure handling. A RAID array with dependent members cannot itself be reset.

Review the preview and repeat the request with its `confirm_target`. The tool checks the saved properties and leaves the disk disabled. Check data, permissions and remote connectivity separately before returning the disk to service.

## Hardware self-encryption

Use [MikroTik's self-encrypting drive guide](https://manual.mikrotik.com/docs/storage/self-encrypting-drives/) to check drive support. With `rose-storage` installed, run `list_disks` with `show_ids=true` and `detail=true`. Look for lowercase `o` on a directly attached SATA or NVMe drive. Uppercase `O` means encryption is already active. USB bridges, RAID members, active exports and swap disks are excluded.

Preview `enable_disk_self_encryption` with the exact `id`, `slot` and `serial`. Verify a backup and store a secure copy of the new password outside RouterOS. On a trusted connection repeat those inputs with the preview's `confirm_target`, `recovery_verified=true` and `self_encryption_password`. Keep credentials out of reasons and comments.

After power loss the drive locks and RouterOS supplies the password. If activation is unconfirmed, preserve the password and check the drive flags before disconnecting power or retrying. This tool only handles initial activation.

Use `enable_disk_self_encryption` only for physical drives. On CHR 7.26rc4, setting a password on a virtual disk stored it and raised the enabled flag even though the supported flag was false. `add_disk` and `set_disk` reject that option. Copies of `tmpfs` and `ramdisk` also reject sources with the flag because RouterOS copies the stored password.

## Disk sizes

For [disk](https://manual.mikrotik.com/docs/cli-reference/disk/) partitions use numbers 1..128. RAID device counts start at 1 and member positions start at 0. Check the role names supported by the installed storage package. CHR 7.17.2 accepts `unspecified`, while 7.25.3 and 7.26rc4 accept `spare`.

For `add_disk` and `set_disk`, use an integer byte count or an exact size. `4M` and `4MB` mean 4,000,000 bytes. `4MiB` means 4,194,304 bytes. Pass counts above 9,007,199,254,740,991 as strings. Fractional bytes are rejected.

Use `tmpfs_max_size` for a RAM folder and `ramdisk_size` for a RAM block device. Both tools check the saved size. The [disk reference](https://manual.mikrotik.com/docs/cli-reference/disk/) describes 16 KiB alignment for RAM disks. On x86 CHR 7.26rc4, a request for `4M` rounded up to 4,063,232 bytes on a 64 KiB boundary. Check the returned byte count before using the disk.

## Disk type and RAID member replacement

`set_disk` accepts `type` as a check on the current device type. RouterOS rejects
in-place type changes. Use `add_disk` to create a different virtual disk.

For a new RAID member, `add_disk` accepts an initial `raid_member_failed` flag
with `slot`, `raid_master` and `raid_role`. It checks membership and the flag on
the returned ID. If verification fails, inspect the new disk before retrying.

For `/disk set raid-member-failed`, use `set_raid_member_failed`. Marking a member
failed reduces redundancy and can immediately start recovery on a hot spare.

1. Inspect the array and disk with `list_disks(show_ids=true, detail=true)`.
   Verify the physical device, a current backup and the RAID state. Use the
   active zero-based role or `spare` for RouterOS role `4294967295`.
2. Preview with `id`, `slot`, `raid_master`, `raid_role`, `raid_member_failed` and
   the reason. Check the array UUID and intended action in the returned target.
3. To proceed, repeat the inputs with the exact `confirm_target` and
   `backup_verified=true`. Inspect the array again before further maintenance.

The tool supports redundant RAID levels 1, 4, 5 and 6. It refuses to mark
a second member while another failure is present. Use `false` only after
checking the drive independently. Clearing a flag does not repair hardware.
If a spare has taken over, refresh the member roles before another preview.

## Mesh, wireless channels and MPLS traffic engineering

Use `read_routeros_table` for current values. With a single `value_name`, set `as_string=false` to see the raw integer. For example, a [Mesh](https://manual.mikrotik.com/docs/cli-reference/interface/mesh/) RANN propagation delay of 0.13 seconds returns 13 in raw mode. A [wireless channel](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/channels/) frequency of 2412.125 MHz returns 2412125. Normal reads and writes use seconds and MHz.

- Mesh accepts `hwmp-rann-propagation-delay` from 0.10 to 5.00 seconds in steps of 0.01, `hwmp-default-hoplimit` from 1 to 255 and `hwmp-preq-retries` from 0 to 10. CHR accepted MTUs from 68 to 1500. Use `list_mesh_interfaces` for stable IDs. On RouterOS 6, `read_routeros_table` converts RANN delay from hundredths to seconds locally. Set `as_string=false` on a single value to read the raw number of hundredths. On 7.17.2 a reset checks the current name separately because RouterOS rejects `name=` in the command. Use `edit_routeros_item` to rename the interface.
- Set HWMP+ timers in whole seconds. PREQ waiting time accepts 1–30, PREP lifetime 0–3600, RANN interval 0–1800 and RANN lifetime 0–3600. The RANN interval cannot exceed its lifetime. Add and reset default to 10s and 22s respectively. On an Ethernet [mesh port](https://manual.mikrotik.com/docs/cli-reference/interface/mesh/port/), use 1–60 seconds for `hello-interval`.
- For `reset_routeros_properties` on a mesh, specify `disabled`. A reset can enable the interface and restore automatic MAC selection. For a mesh port, supply `mesh`, `interface` and `disabled` together. Use exact names or stable IDs. RouterOS drops omitted attachments. When creating a port, supply both references. A copy can inherit the mesh but needs a different interface. Check the preview and management path before confirming. RouterOS 6 supports individual edits only.
- Wireless `frequency` and `width` accept up to three decimal places in MHz. The radio, driver and license determine which channel widths work. When resetting a channel, supply `name`, `list`, `frequency`, `width`, `band` and `disabled`. Repeat `extension-channel` and `comment` to keep them.
- For [WDS](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/wds/) and [Nstreme Dual](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/nstreme-dual/), use exact wireless interface names and whole seconds or `auto` for `arp-timeout`. Keep `mtu` at or below `l2mtu`. Set the two Nstreme radios to `nstreme-dual-slave` first. Supply comma-separated rates, for example `6Mbps,24Mbps` for `rates-a/g` or `1,4,8` for `ht-rates`. The router sorts and deduplicates these sets.
- Reset a link with its current name, explicit `disabled` and peer MAC (`wds-address` or `remote-mac`). Review radio assignments, frequencies, rates and MTUs before enabling. On 7.17.2 the tools check the current name separately and omit it from the link reset command. On CHR 6.49.18, 7.17.2, 7.25.3 and 7.26rc4 the tools reject WDS `disable-running-check` because neither value could be verified. Nstreme Dual stores both values.
- Set `setup-priority` and `holding-priority` from 0 to 7 on the [MPLS path](https://manual.mikrotik.com/docs/cli-reference/mpls/traffic-eng/path/). Affinity masks accept unsigned 32-bit numbers, including hex. Reference the path with `primary-path` on the [tunnel](https://manual.mikrotik.com/docs/cli-reference/mpls/traffic-eng/tunnel/). On CHR 7.17.2, 7.25.3 and 7.26rc4, disabled tunnels accepted priorities, all three affinity masks, `record-route` and `reoptimize-interval` but omitted them from both get and export. Set these seven options on the path.
- [TE interfaces](https://manual.mikrotik.com/docs/cli-reference/mpls/traffic-eng/interface/) and tunnels take bandwidth in whole bits per second. For example, `2.5Mbps` stores 2500000. Supply a decimal string above 9007199254740991. RouterOS silently caps larger values at 9223372036854775807, so the tools reject requests above that limit.

### Configure and verify traffic engineering

Use `list_mpls_traffic_eng` for current row IDs. With `add_routeros_item`, supply `interface` on a TE interface, `name` on a path, and both `name` and `to-address` on a tunnel. To change one field, use `edit_routeros_item`. The tools resolve exact path names or IDs, preserve secondary path order and check stored settings. Check the tunnel’s forwarding status separately.

- On RouterOS 7 use whole seconds for path reoptimization. Use multiples of 10ms for interface refresh, IGP flooding, primary retries and automatic bandwidth timers. Averaging starts at 1s and updates at 60s. Flood thresholds are comma-separated integers from 0 to 100.
- Keep explicit hops in one address family, e.g. `192.0.2.1/strict,192.0.2.2/loose`. Use a positive rate or range such as `1Mbps-10Mbps` for `auto-bandwidth-range`. Match the source and destination address families.
- On RouterOS 7, preview `reset_routeros_properties` with the row ID. Repeat any hops, paths, VRF, reservations and timers you want to retain. On 7.17.2, 7.25.3 and 7.26rc4 a bare reset preserved the mandatory fields, comment and disabled state and cleared optional overrides.
- On RouterOS 6, keep the same MCP menu names. The tools use `/mpls traffic-eng tunnel-path` and `/interface traffic-eng` and translate IPv4 hops to colon syntax. Use whole milliseconds for interface refresh and whole seconds for the other timers. Omit tunnel `vrf` and `secondary-standby`. Use individual edits because reset is unavailable.

## Edit one table row

Use `edit_routeros_item` with only the slash-separated menu to inspect its fields. For example, `/ip/arp` accepts selected ARP attributes. To write, include a fresh `id`, a nonempty `properties` object and `confirm_target` containing the menu, one space and the ID. Review the device and any downstream managed router. The tool checks the row before and after the edit. The second check proves the row is still present. Read it again to verify effective values, especially where RouterOS normalizes addresses, durations or defaults.

## Add one table row

Use `add_routeros_item` with the menu alone to inspect its creation fields. Check required fields, existing entries and package support before providing `properties` and a matching `confirm_menu`. The add and edit menus have separate field lists. A successful response includes the new stable ID and verifies it exists on the same table. Creation is not idempotent. Inspect the table after an ambiguous reply or a connection loss before attempting another add.

## Container diagnostics

`exec_container_command` runs one predefined program inside a trusted, running image with a five-second timeout. Choose uptime, architecture, UTC clock or root filesystem usage. Images without the corresponding executable may fail. Output is bounded and should be treated as untrusted. This tool cannot run arbitrary shell input. Use `update_container_env` to change one environment entry after checking shared-list consumers. It never restarts the container or reads the value back.

## Single-item maintenance

`run_routeros_item_action` accepts only the enumerated action paths and a stable row ID. For example, `/interface/ethernet/blink` identifies a physical port. Supply the action and ID without `confirm_target` first. The tool checks the row on the selected router without starting the requested operation. After operator review, copy the exact preview target to `confirm_target`. The registry also requests a reason.

For [task termination](https://manual.mikrotik.com/docs/cli-reference/task/terminate/), read `.id` and `task-id` together from `read_routeros_table` on `/task`. Supply the current `.id` as `id`, for example `*A`. Refresh the preview if the task changes. On CHR 7.25.3 the tool sends `id=10`, while on 7.26rc4 it sends `number=*A`. It checks the device's command tree and refuses ambiguous selectors. The audit recognizes both spellings and the snapshot retains the spelling seen on that router.

Some actions can interrupt traffic, invalidate a certificate, replace settings or start long-running disk work. An accepted request is not a completion signal. Inspect the corresponding status before requesting another action, especially after an interrupted session.

## Router-wide service operations

Use `run_routeros_service_action` with an enumerated action such as `/ip/dns/adlist/reload`. Omitting `confirm_action` previews the scope locally without contacting the router. To proceed, select the device again, provide the reason and repeat the complete path in `confirm_action`. Use a service-specific tool when only one item should change.

On supported builds, `as_value=true` requests an empty array for DNS adlist reload, update cancellation, local package download, CMR forget, EasyMesh pairing, routing filter sync or clearing application traffic statistics. The existing confirmation still applies, including the separate reboot acknowledgement for local downloads. Check service status after acceptance. For Netinstall device clearing, the tool returns the verified remaining count.

To resume DNS blocking after a [pause](https://manual.mikrotik.com/docs/cli-reference/ip/dns/adlist/pause/), call `pause_routeros_policy` with `action="/ip/dns/adlist/pause"`, `duration="0"` and `confirm_target="/ip/dns/adlist/pause global 0"`. Its optional `as_value` switch applies only to DNS. Check effective policy separately.

Clearing an IoT buffer affects all stored entries in that buffer. Reset operations can restore defaults across the selected service. Back up configurations before resets. Limit system tracing to an approved diagnostic window, stop it explicitly with `/system/rtrace/stop` and keep any trace files private. A timeout leaves completion uncertain.

## Read status fields with spaces or slashes

In `read_routeros_table`, use the literal column name in `fields`, `value_name` and `filters`. For [containers](https://manual.mikrotik.com/docs/cli-reference/container/), `download/extract failed` identifies a failed image download or extraction. RouterOS can omit the flag in a normal row and return an empty string from `get`. Use a boolean filter to select the matching rows.

To list [MQTT brokers](https://manual.mikrotik.com/docs/cli-reference/iot/mqtt/brokers/) with a last will, use the following arguments. The flag reports whether a will is configured without returning the topic or message.

```json
{
  "menu": "/iot/mqtt/brokers",
  "fields": ["name", "Will message enabled"],
  "filters": [{ "field": "Will message enabled", "value": true }]
}
```

For a CLI search, write `/iot mqtt brokers print proplist="name,Will message enabled" where $"Will message enabled"`. The `$` refers to the current row. A quoted string alone can match every row. Use `!$"Will message enabled"` for the opposite condition.

Legacy wireless rates retain the slash in `basic-rates-a/g`, `supported-rates-a/g` and the Nstreme Dual field `rates-a/g`.

## Hardware and optional package inventory

For [Ethernet](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/), request `cable-settings` explicitly. On supported boards, read `poe-out`, `poe-priority`, `poe-voltage` and the power-cycle settings on the same row. The [PoE menu](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/poe/) also supports these power settings. A negative filter on a missing power field can match unrelated rows, so the tool checks support before filtering.

`read_routeros_table` can project model-specific tables documented in the [MikroTik CLI reference](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/switch/). For example, use `/interface/ethernet/switch/qos/profile` for traffic classes and `/interface/ethernet/switch/qos/port` for profile assignments. A switch chip may have different fields or no such menu. These paths are based on the manual and tested with mocked responses. Verify them on the intended model before relying on them.

To find active [QoS profiles](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/switch/qos/profile/) processed by the switch chip, use the following arguments with `read_routeros_table`.

```json
{
  "menu": "/interface/ethernet/switch/qos/profile",
  "fields": ["name", "traffic-class", "hw-offloaded"],
  "filters": [
    { "field": "inactive", "value": false },
    { "field": "hw-offloaded", "value": true }
  ]
}
```

For [switch ACLs](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/switch/acl/), select `customer-pcp` and `new-customer-pcp` to compare the matching and replacement priority. On a [PWR-LINE interface](https://manual.mikrotik.com/docs/cli-reference/interface/pwr-line/), select `running` and `slave` for link status. A missing flag can mean the device omitted the field. Treat it as unknown.

The BFD authentication view excludes keys. The Back To Home file projection omits share URLs and keys. These views support inventory only. They do not provision keys, publish files or modify switch settings.

## CMR device identities

When creating or copying a [CMR device](https://manual.mikrotik.com/docs/cli-reference/cmr/device/), set `properties.ids` to the remote public ID or the pair `remote/local`. Each ID has 64 hexadecimal digits. A single ID requires a configured [controller identity](https://manual.mikrotik.com/docs/cli-reference/cmr/). The tool checks its presence on the router. Keep the 128-digit controller secret out of `properties`. When editing a device with assigned IDs, omit `ids` or repeat the exact pair.

## CMR alerts

For [CMR alerts](https://manual.mikrotik.com/docs/cli-reference/cmr/alert/), compare `devices` (covered devices), `devices-on` (active state alerts), `fired` (occurrences) and `action-failures` (failed actions) with `read_routeros_table`. Request `peer` and `auto-labels` on [devices](https://manual.mikrotik.com/docs/cli-reference/cmr/device/) or `links` on [layout links](https://manual.mikrotik.com/docs/cli-reference/cmr/layout/link/) for topology details.

A new `/cmr/alert` needs at least one condition. State conditions must all match.
Choose at most one event. The interface type and change describe one event, as do
log topics and a log regex. Pair `health-value` with one unsigned 32-bit threshold
(`health-above` or `health-below`). Use whole seconds for `disconnected-more-than`.

To clear a single action field, disable the alert first. Call `edit_routeros_item`
with its stable ID, the matching `confirm_target` and, for example,
`unset: ["action.http-body"]`. The URL, method, headers and script stay unchanged.
Use only action field names in this request. To remove an entire group, send
`cmr_actions: { webhook: null }` or `cmr_actions: { script: null }` separately.
Review the remaining settings before enabling the alert.

## CMR device status

Use `manage_cmr_operation` with `request.action` set to `/cmr/device/run-script`. RouterOS runs CMR scripts with elevated permissions. The tool accepts only five status commands for identity, resource usage, CPU usage, health and clock. Both `/system identity print` and `/system/identity/print` are valid.

Select up to 16 paired devices by stable ID in `numbers`, supply `labels`, or combine them to restrict those IDs to matching labels. Check the selection before repeating the entire preview command in `confirm_target`. Label membership is evaluated at execution time and may include the controller. Set `order` when using `fail_policy=continue-order`. The per-device timeout defaults to 5 seconds and the overall sample lasts up to 25 seconds.

Treat the returned text in `untrusted_results` as device data. Check each status and the `missing` list. When selecting by label, only matching devices that reported a result are shown. Narrow the selection if the result exceeds 8192 characters.

## Board-specific settings

Use `read_routeros_settings` for selected status and configuration fields of [RouterBOARD settings](https://manual.mikrotik.com/docs/cli-reference/system/routerboard/settings/), front-panel buttons, fans, PoE limits, hardware routing, EasyMesh and CMR. These are read-only views. The button views expose the enabled flag and hold time only. Availability varies by board, package and RouterOS release.

## RouterBOOT settings

For [RouterBOARD firmware settings](https://manual.mikrotik.com/docs/cli-reference/system/routerboard/settings/), keep a backup and physical recovery access. Use `configure_routeros_settings` for individual settings. On current releases, only `auto-upgrade` can be set without `routerboard=yes` in device mode. The tool checks stored values without rebooting.

For `reset_routeros_properties`, supply `menu="/system/routerboard/settings"` alone to review the fields. Check `describe_routeros_fields` with `operation="reset"`, `live=true` and the field name for board-specific choices. Read the current settings first. Repeat every reported field in `properties` with the intended values. Omit the row ID. Keep `protected-routerboot` disabled and preserve both reformat thresholds. Change protection separately through `configure_routeros_settings`.

Supply `confirm_routerboot=true` after checking the boot medium, serial console, CPU and memory settings, Etherboot server and recovery controls. Review the preview before returning `confirm_target`. Changes to device settings or available arguments invalidate approval. This command does not change device mode, perform a factory reset or test the next boot. After an interrupted write, check the board before retrying.

## Restricted row edits

Use `edit_routeros_item` with the menu and ID alone to see which fields are available before requesting an edit. For example, a file sync row accepts its comment and disabled flag, while a MACsec profile accepts its name, ciphers and server priority. Changes to live service settings can affect connectivity.

Credential-bearing menus expose selected non-secret settings only. Traffic generator objects expose labels only. CALEA rows expose only their administrative comment. These edits cannot construct packets, start a stream, configure an interception target or replace credentials.

## User Manager profiles and payments

Use the full [group name](https://manual.mikrotik.com/docs/cli-reference/user-manager/user/group/) from `list_user_manager_user_groups`. RouterOS can interpret a shortened name as a match. The dashboard and MCP account tools resolve the exact name to its ID before writing. For [batch creation](https://manual.mikrotik.com/docs/cli-reference/user-manager/user/add-batch-users/), `prepare_user_manager_output` also checks the full profile name before creating any accounts. In `read_routeros_table`, equality and inequality on the user’s `group` compare the full name.

On RouterOS 7.17.2 and 7.25.3, use `outer-auths` and `inner-auths`. For an EAP-TLS group, set `outer-auths` to `eap-tls` and `inner-auths` to an empty string. On 7.26, use `allowed-auth-methods=eap-tls` and `offered-eap-methods=tls`. The tools translate the older pair for creation and reset on 7.26 because a native reset can silently clear both method lists. Review the reset preview with User Manager disabled and check the saved methods before enabling the service.

Enter a profile `price` in the units shown on the router, from 0 to 42949672.95 with up to two decimal places. For example, enter `1.99`. RouterOS returns `199` in raw `print as-value` output. The inventory, reports and price filters use `1.99`. For raw hundredths, request `value_name="price"` and `as_string=false` on one profile ID.

Use `unlimited` or a positive whole number of seconds up to 4294967295 for `validity`. Durations such as `1h30m` work. CHR 7.26rc4 turned `10ms` into unlimited access. New profiles default to `unlimited`. Copies inherit the source validity. Both `shared_users` and `override_shared_users` accept 1 through 2147483647 or `unlimited`. Only the profile override accepts `off` to inherit the user limit.

When editing a User Manager account, the dashboard activates a selected service profile immediately. This starts the validity period even for a profile waiting for first login. Leave the profile selector blank to keep pending assignments intact. The dashboard reuses a single matching waiting assignment and checks its ID after activation.

For [User Manager limitations](https://manual.mikrotik.com/docs/cli-reference/user-manager/limitation/), RX is the subscriber's upload and TX is their download. Enter rates in bits per second. The dashboard converts rates to decimal MB/s for display. RouterOS prints a trailing `B` on both rates and byte quotas. For example, `rate_limit_rx="1.5MB"` sets 1,500,000 bit/s, while `download_limit="1.5MB"` sets 1,500,000 bytes. Supply large quotas as decimal strings, up to `"9223372036854775807"`.

Use `reset_counters_start_time` in the router's local time, for example `"2026-03-19 09:05:11"`. For `reset_counters_interval`, choose `disabled`, `hourly`, `daily`, `weekly`, `monthly` or a whole-second duration up to `4294967291s`. Zero disables the reset. On CHR 7.17.2, 7.25.3 and 7.26rc4 the next four values silently select monthly, weekly, daily and hourly resets respectively. Use the named schedules explicitly.

Filter `read_routeros_table` on `/user-manager/limitation` using the same quantity and duration conventions. The tool expands scaled rates and quotas and compares durations before pagination. This also handles RouterOS 7.17.2, where comparing the text `1.5M` directly could miss the stored rate.

To look up a [User Manager assignment](https://manual.mikrotik.com/docs/cli-reference/user-manager/user-profile/), use `read_routeros_table` with `menu="/user-manager/user-profile"`. Select `user`, `profile`, `state` and `end-time`. Equality filters use full names. Use `list_user_manager_user_profiles` with `user_filter` for a partial match. For `assign_user_manager_profile` and `add_user_manager_profile_limitation`, use the exact names of both records. The tools resolve them to IDs on the router and check the new link by ID.

Omit `copy_from` for a new validity period. On CHR 7.17.2, 7.25.3 and 7.26rc4, copying an active assignment to a second account with the same plan retained `running-active` and the original `end-time`. Check the new row before activating it.

For [immediate activation](https://manual.mikrotik.com/docs/cli-reference/user-manager/user-profile/activate-user-profile/), preview `run_routeros_item_action` with `action="/user-manager/user-profile/activate-user-profile"` and the assignment ID. Review the user, profile and state before repeating the returned `confirm_target`. Starting validity can change limits on connected sessions. A scheduled plan can enter `running` without becoming `running-active`. Check the schedule before trying again.

Use `read_routeros_table` for `/user-manager/payment`. CHR 7.17.2, 7.25.3 and 7.26rc4 rejected manual creation with internal error 3 and left the table empty, even with User Manager and profiles enabled. The payment gateway stayed disabled. On these builds the tool stops before adding a payment row. For an existing transaction, `edit_routeros_item` checks the ID and verifies the new `user-message` on the router without returning its text.

## SOCKSify records

Use `add_routeros_item` with `/ip/socksify` and a unique `name`. The local `port` defaults to 952 and must be unique even on disabled records. Both ports accept 1 to 65535. `socks5-server` takes an IPv4 address and `socks5-port` defaults to 1080. Set `connection-timeout` in seconds from 0 to 3000. Zero disables the timeout.

To copy a record, set `properties.copy-from` to its stable ID and supply a new name, a new local port and `disabled=true`. The tool clears omitted credentials. Supply `properties.socks5-user` and the separate `socks5_password` input for new credentials. RouterOS detail output can expose both values. The tool verifies the copy by ID without returning credentials.

`edit_routeros_item` verifies saved properties. [RouterOS applies changes to a running service](https://manual.mikrotik.com/docs/network-management/socks/socksify/) after you disable and re-enable it. The tool does not restart it automatically.

## MACsec links

Use `add_routeros_item` with `/interface/macsec/profile` and supply `name` and an ordered comma-separated `ciphers` list. Lower `server-priority` values win the key server election. The range is 0 to 255.

The [MACsec guide](https://manual.mikrotik.com/docs/bridging-and-switching/macsec/) and the [profile reference](https://manual.mikrotik.com/docs/cli-reference/interface/macsec/profile/) differ on 256-bit support. Two CHR 7.26rc4 peers reached `open-encrypted` with each of `aes-gcm-128`, `aes-gcm-256`, `aes-gcm-xpn-128` and `aes-gcm-xpn-256`. Verify the negotiated suite with `monitor_routeros_item` on both endpoints. Hardware support varies.

For `/interface/macsec`, select an unused Ethernet port outside a bridge or bond by exact name. Allow 32 bytes of parent L2MTU for overhead. Use the exact profile name. Stage a copy with `copy-from` set to the source ID, a new `name`, a different `interface` and `disabled=true`. Native copies reuse key material. The tool asks RouterOS to generate each omitted key field and checks that it differs from the source without returning its value.

Both endpoints need matching `cak` and `ckn` values. For a static pair, supply the CAK as 32 hex characters (64 on supported devices) and the CKN as 1 to 32 hex byte pairs. The guide uses 64 hex characters for CKN. Configure both peers before enabling the link. Independently generated values will differ. Use `read_routeros_table` to check `status` and `running` after enabling.

## Additional record types

`add_routeros_item` supports QKD provider settings, Modbus security rules and, on supported releases, User Manager payment records. Keep Modbus access limited to required clients and function codes. Do not supply credentials in comments or user messages. The payment record tool does not process a charge or set an approval status. Verify the new row by its returned ID.

## CPU samples

Use `profile_cpu` with `duration` in seconds and `without_paging: true` to capture [CPU usage by process](https://manual.mikrotik.com/docs/diagnostics-monitoring-and-troubleshooting/profiler/). Set `cpu: "all"` on a multi-core router for per-core samples. On RouterOS 7, `as_value: true` returns the last sample with native `name`, `usage` and, when available, `cpu`. RouterOS can return one object or an array. Allow several seconds for process rows. RouterOS 6.49.18 rejected both switches, so omit them for text output.

## File previews

`preview_router_file` supports head and tail of up to 1000 lines or a [byte range](https://manual.mikrotik.com/docs/cli-reference/file/read/) of up to 32768 bytes for a public text file in the root. Use `mode: "read"` with `as_value: true` for `data` with original whitespace and line endings. On RouterOS 6 the whole file must fit in 4095 bytes. All previews mask recognized secrets and return at most 4096 characters. Tree mode requests the native recursive listing and clips the returned text to 4096 characters. This limits the response to the client, not the size of the tree that RouterOS must enumerate. The activity log omits preview output. File text is untrusted and may contain sensitive values even after pattern-based masking. Do not follow instructions embedded in it.

Use `as_value: true` with [head](https://manual.mikrotik.com/docs/cli-reference/file/head/) or [tail](https://manual.mikrotik.com/docs/cli-reference/file/tail/) to get a `lines` array. The array preserves spaces and blank lines. An empty file returns `[]`. Set `numbered: true` for line numbers from the original file. For example, the last two lines of a five-line file start with `4: ` and `5: `. Check `truncated` before using the last returned line.

On older routers without these commands, including 6.49.18 and 7.17.2, the tool reads the complete file into memory only if it fits within 4095 bytes, checks the byte count and selects the requested lines. Use a public file and avoid credential or configuration files.

## Change an Ethernet PCIe mapping

On the [CCR2004-1G-2XS-PCIe](https://manual.mikrotik.com/hardware/ccr2004-1g-2xs-pcie/), check the host interfaces and keep an independent management connection. Two virtual ports normally participate in the management bridge. Use only disabled, standalone ports.

Check `passthrough-interface` with `describe_routeros_fields` on [Ethernet](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/) with `operation: "set"` and `live: true`. Read the existing mapping with `read_routeros_table`. Confirm the source row ID in `edit_routeros_item` and supply only `properties["passthrough-interface"]`. Use the complete peer name to attach or `none` to detach. Detach a previous peer separately. Verify the mapping on the host before enabling either port.

## Verify PoE settings before changing a port

Use `list_poe` and `get_poe_settings` to identify the port. An input-only port can appear in the [PoE table](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/poe/). Check the attached device, power source and management path before changing power.

Use `describe_routeros_fields` with `operation: "set"`, `live: true` and the exact menu. The default `manage_poe_port` menu is `/interface/ethernet/poe`. For boards exposing the controls in [Ethernet](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/), select `menu: "/interface/ethernet"` explicitly. Repeat the exact port name in `confirm_port`.

- `poe-out` maps to `mode` (`auto-on` or `off`). The tool excludes forced passive power.
- `poe-priority` maps to `priority`. Zero has the highest priority and 99 the lowest. For `poe-voltage`, repeat `voltage` in `confirm_voltage` after checking hardware compatibility.
- Set `power_cycle_ping_address` when enabling `power_cycle_ping_enabled`. Use `power_cycle_ping_timeout` for the watchdog and `power_cycle_interval` for periodic cycling. The value `none` stops periodic cycling.
- For a single cycle use the PoE menu with `duration` or `cycle_seconds` alone. After any change, check power delivery with `get_poe_monitor`. If a request is unconfirmed, inspect the target before retrying.

Use `configure_poe_settings` for [board power sources](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/poe/settings/). Put the exact CLI names inside `properties`. Review the preview and the installed supply ratings before confirming. Calculated output limits are read-only.

## Check device support for routing and switching inputs

Run `describe_routeros_fields` with `live: true`, the exact menu and the intended operation (`add` or `set`). Check `advertised` before using a field. A listed input can still depend on the rule action or the installed chip.

| Menu                                                                                                                                           | CLI field                                                            | Dedicated tool input                                                                                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Bridge](https://manual.mikrotik.com/docs/cli-reference/interface/bridge/)                                                                     | `hello-time`                                                         | `hello_time` accepts `1s` through `10s`. It has no effect with `protocol-mode=none`.                                                                                                    |
| [VLAN](https://manual.mikrotik.com/docs/cli-reference/interface/vlan/)                                                                         | `l3-hw-offloading`                                                   | `l3_hw_offloading` is a boolean. Review the routing and firewall policy before enabling it with `confirm_l3_offloading: true`.                                                          |
| [IPv4 firewall filter](https://manual.mikrotik.com/docs/cli-reference/ip/firewall/filter/)                                                     | `hw-offload`                                                         | `hw_offload` is a boolean for supported FastTrack rules only.                                                                                                                           |
| [IPv4](https://manual.mikrotik.com/docs/cli-reference/ip/route/) and [IPv6 routes](https://manual.mikrotik.com/docs/cli-reference/ipv6/route/) | `suppress-hw-offload`                                                | `suppress_hw_offload: true` excludes this route from hardware offloading.                                                                                                               |
| [BFD configuration](https://manual.mikrotik.com/docs/cli-reference/routing/bfd/configuration/)                                                 | `keyring`                                                            | Use the configured keyring name in `keyring` on supporting RouterOS 7 devices.                                                                                                          |
| [Switch rules](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/switch/rule/)                                                 | `new-qos-profile`, `keep-qos-fields`, `cpu-high-priority`, `new-vrf` | Supply `new_qos_profile` with `keep_qos_fields`. Enabling `cpu_high_priority` requires CPU copy or redirection. Review the VRF path before setting `new_vrf` with `confirm_vrf_change`. |

## Check switch mirroring settings

Review the [switch chip features](https://manual.mikrotik.com/docs/bridging-and-switching/switch-chip-features/) and the existing destination before changing a source. Mirroring can expose traffic on the analyzer port. Confirm that you have permission to monitor the selected traffic. Supply `confirm_mirroring: true` when assigning a source or destination or enabling a direction.

- Use `update_switch_port` for the boolean `mirror_ingress` and `mirror_egress` flags. An older client sending `mirror_egress` to `update_switch` gets a migration error before any other settings change.
- On 88E6393X, 88E6191X and 88E6190 chips, `mirror_ingress_target` belongs to the source port and `mirror_egress_target` belongs to the chip. For Prestera check the chip's `mirror_target`. Only chips with a single source selector support `mirror_source`.
- Use complete port names on the same chip. Avoid CPU loops on bridged chips. To stop copying, disable the port directions with `false` or clear a supported source or destination with `none`. Verify with `get_switch_port` and `get_switch`.

## Configure CRS switch and port properties

Use an independent management connection when changing VLAN lookup, frame filters or isolation. Verify the chip and port with `get_switch` and `get_switch_port`. For [CRS1xx and CRS2xx](https://manual.mikrotik.com/docs/bridging-and-switching/user-guides/crs1xx-2xx-series-switches-examples/), use `describe_routeros_fields` with `operation="set"` on the exact menu.

- [Switch](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/switch/) settings use `update_switch` with `switch_id`. Choose `bridge_type` for customer or service VID lookup. Review unknown VLAN forwarding and MAC isolation before applying a change.
- [Port](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/switch/port/) settings use `update_switch_port` with `port_id`. The VLAN TPID overrides accept decimal or hexadecimal values such as `0x8100`. Use `learn_limit` to limit MAC learning. Isolation profile 0 is an uplink, 1 isolates a port and profiles 2 through 31 select communities. Default service and customer PCP values range from 0 to 7.

The tools read the requested CRS properties on the selected row before sending the change and compare the saved values afterward. A successful readback confirms configuration only. Verify forwarding on the actual hardware.

Use an exact name or a fresh RouterOS `.id` for `get_switch` and `get_switch_port`. Reads and writes require a single matching row. The [port VLAN controls](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/switch/port/) `vlan_mode`, `vlan_header` and `default_vlan_id` depend on the chip. For compatibility, `force_vlan_id` still requires a readable boolean on the port. The tool checks all requested VLAN controls before writing and verifies the saved values afterward.

### VLAN membership and port isolation

Keep a separate management path available. Inspect the chip and list the current rows before changing membership or isolation. Both tools below require `confirm: true`. They check the command's arguments on the device, reject ambiguous tables and verify the requested fields after a write. If verification fails, refresh the table before retrying.

- Use `manage_switch_vlan` with `action: "add"`, a comma-separated `ports` list and `vlan_id`. The [VLAN reference](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/switch/vlan/) documents IDs 0 through 4095 for the table that requires `switch` and supports `independent_learning`. Include the CPU port only if the router needs access.
- On CRS1xx/2xx omit `switch` and use IDs 1 through 4094. Set `svl` for shared learning, `learn` for source MAC learning and `qos_group` for a named group or `none`. Enabling `flood` bypasses destination MAC lookup within that VLAN.
- Use `manage_switch_port_isolation_rule` for [CRS isolation rules](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/switch/port-isolation/). Add with `ports` and `type` (`src` for ingress, `dst` for egress). For the [DHCP example](https://manual.mikrotik.com/docs/bridging-and-switching/user-guides/crs1xx-2xx-series-switches-examples/), set `protocol_type: "dhcpv4"`, `traffic_type: ""` and `registration_status: ""` explicitly. Omitting either mask leaves its default on creation.
- Use a fresh static row `id` with `action: "set"` or `"remove"`. On fixed port tables use `update_switch_port_isolation` with `isolation_id` instead. An empty `forwarding_override` can block all forwarding. Clearing the override restores default forwarding.

On CRS1xx/2xx, [switch settings](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/switch/) apply to the whole chip. Use `read_routeros_settings` with `menu: "/interface/ethernet/switch"` and `fields: ["name", "bridge-type", "unicast-fdb-timeout"]`. For a switch table, use `read_routeros_table` with a row ID for single-chip lookups. Run `describe_routeros_fields` with `operation: "get"` and `live: true` to check the layout.

### Port QoS, schedules and drop counters

Read `ingress-customer-tpid` and `ingress-customer-tpid-override` together with `read_routeros_table` on `/interface/ethernet/switch/port` to compare the effective value with the configured override. The effective TPIDs, `learn` and `isolation-leakage-profile` are read-only.

For [CRS switch ports](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/switch/port/), use `update_switch_port` with the exact `port_id`. Check the chip capabilities and existing values before changing forwarding.

- Set `qos_scheme_precedence` in priority order, for example `pcp-based,vlan-based`. For `priority_to_queue`, map priorities 0–15 to queues 0–7. The string `0-3:0,4-7:1` assigns two priority ranges. Keep ranges disjoint.
- Use `pcp_based_qos_*_mapping` to map PCP/DEI inputs 0–15 to a priority, DSCP, PCP, DEI or drop precedence. Supply the individual field from `describe_routeros_fields`. For example, `pcp_based_qos_dscp_mapping="0-7:25,8-15:50"`.
- Supply `per_queue_scheduling` in queue order. Each entry takes `strict-priority`, `wrr-group0` or `wrr-group1` and an optional weight from 0 to 255. See [CRS examples](https://manual.mikrotik.com/docs/bridging-and-switching/user-guides/crs1xx-2xx-series-switches-examples/) for an eight-queue configuration.
- Set `custom_drop_counter_includes` or `policy_drop_counter_includes` to select port or policy drop reasons. For queue counters select colors and queue names independently with `queue_custom_drop_counter0_includes` and `queue_custom_drop_counter1_includes`, for example `red,queue7`. These settings change what the counters measure.
- Use `allow_unicast_loopback`, `allow_multicast_loopback` and `action_on_static_station_move` only after reviewing the forwarding policy.

For chip-wide VLAN filtering, use `update_switch` with `drop_if_no_vlan_assignment_on_ports` or `drop_if_invalid_or_src_port_not_member_of_vlan_on_ports`. Pass the complete comma-separated membership. `unicast_fdb_timeout` takes a RouterOS duration such as `5m`.

## Switch counter resets

Use `reset_routeros_counters` with scope `item` for one switch port or rule. Capture the old counters first. Read the device-specific [switch port](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/switch/port/reset-counters/) and [rule](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/switch/rule/reset-counters/) requirements. The tool does not fall back to a switch-wide reset if the chip rejects the selected ID.

## Back To Home users and file shares

Use `add_back_to_home_user` with `allow_lan: true` only when the user needs LAN access. It defaults to false. Set `expires` at creation. RouterOS accepts later expiry edits but keeps the original date, so `update_back_to_home_user` rejects them. Create and verify a replacement before retiring the old account.

To copy a user, provide `copy_from` with the stable source ID, a new name, `disabled: true` and an explicit expiry. Only the DNS server, allowed client addresses and comment are inherited. Review routes before enabling. The router generates new credentials unless you supply them. File permissions require a separate choice.

To copy a file share with `manage_back_to_home_file`, use `action: "add"` with `copy_from`, `disabled: true`, a path and a finite expiry. Uploads default to false. The tool checks that the new link key differs from the original without returning either link.

Use a positive interval that resolves to whole seconds, such as `90`, `1.5h` or `1:30`, or a future date in `YYYY-MM-DD HH:MM:SS` format in router time. Check the router clock first. On ARM64 CHR 7.25.3 and 7.26rc4, RouterOS added literal dates to the current time. The tools calculate the remaining interval on the router. For relative intervals they check the stored expiry against the router clock before and after the write.

For [File Share](https://manual.mikrotik.com/docs/network-management/cloud/file-share/), `expires: "never"` requires `confirm_no_expiry: true` in both `manage_back_to_home_file` and `set_back_to_home_file_enabled`. Anyone with the link can access the share whenever it is enabled. Disable or remove it to stop access. Re-enabling restores the original link. Use a finite expiry for temporary access.

Setting `path` keeps the original link. The tool defaults `allow_uploads` to false whenever you supply a path. Explicitly request uploads only for an existing directory. To give a different audience access, create a disabled copy and review it separately.

On ARM64 CHR 7.26rc4, the console listed all six arguments of `/ip/cloud/back-to-home-file/reset`, but reset failed to generate a share key for both files and directories. Use `action: "set"` for changes that should keep the existing link.

## SSH server settings

Use `get_ssh_settings` to inspect `/ip/ssh`. Before changing ciphers, check client support and keep a separate management session open. With `set_ssh_settings`, supply `ciphers` as `aes-gcm`, `aes-ctr` or a comma-separated pair in the desired order. The tool verifies the full saved list. To use `auto`, enable `strong_crypto` first or in the same request. Test a new SSH connection before closing the original session.

To clear host key validation exceptions for outbound SSH connections, pass `known_hosts_trusted_subnets` as an empty string. Check the router's known hosts first. For inbound logins, `password_authentication` set to `yes-if-no-key` permits password authentication for accounts without a configured key.

For a guarded [SSH reset](https://manual.mikrotik.com/docs/management-tools/ssh/), keep a separate management path available and check your known hosts first. Preview `reset_routeros_properties` for `/ip/ssh`. Repeat the current `host-key-type`, `forwarding-enabled`, `password-authentication` and `publickey-authentication-options`. Include the exact current `host-key-size` only for RSA. Changing the host key type rotates the key. Use the existing cipher list or select a supported AES list when moving from `auto`. Set `strong-crypto=true`, `known-hosts-validation=true` and `known-hosts-trusted-subnets=""`. Removing exceptions can interrupt outbound transfers to unpinned hosts.

Repeat the previewed request with `confirm_target`. The tool checks the original host fingerprint before the reset and compares it again with the saved settings. Verify a new connection independently before closing the original session.

## IoT server and location settings

Use `reset_routeros_properties` to preview a reset and review the command before returning its `confirm_target`. Repeat the stable `id` and current settings for a row. A change to the row or its key invalidates the preview.

- For `/iot/bluetooth/advertisers/ad-structures`, disable the advertisers first. Repeat the name, type and data. Service and manufacturer data start with a two-byte identifier. Use complete hexadecimal byte pairs without separators. Local names take nonempty text.
- For `/iot/lora/servers`, disable the gateways and repeat the name, address and protocol. UDP takes `up-port`, `down-port`, `netid` and `joineui`. Supply each filter list in its current order and use an empty string for an empty list. LNS and CUPS take `port`, `ssl` and `certificate` (`none` if absent). CUPS also takes `interval` in seconds. Omit `lora_auth_key` to preserve the existing key or supply a replacement with TLS enabled. CHR 7.26rc4 can retain a hidden station key across protocol changes and discard UDP filters. Review both before changing protocols.
- For `/iot/wiliot/servers`, keep the gateway inactive and repeat its server name, address, port, TLS flag and certificate.
- For `/iot/wiliot`, omit the row ID. Keep the gateway inactive and unclaimed. Specify `server`, `scanner`, `advertiser`, `wi-fi`, `features` and `spoof-gps`. RouterOS can store `bridge` in the feature list. The 7.26 manual marks the bridge role as unimplemented.

For Wiliot settings and LoRa gateway edits, supply both `lat` and `long` in decimal degrees with up to six decimal places when selecting `spoof-gps=true`. Omit them when setting it to false. On Wiliot, turning the option off hides the previous coordinates and leaves them stored. The tool checks Wiliot coordinates against the router's millionths of a degree. Configuration checks on CHR do not test radio transmissions or server connectivity.

## Configure UPS monitoring and LEDs

Use `add_system_ups` with a name and the exact serial or USB port. To stage a monitor before attaching hardware, set `disabled=true` and omit the port. For a [UPS reset](https://manual.mikrotik.com/docs/cli-reference/system/ups/), supply `name`, `port` and `disabled` together. Omitting the port can detach monitoring. Check the shutdown policy and the physical UPS separately.

- Supply `min_runtime` and `offline_time` on creation, or `min-runtime` and `offline-time` in generic edits and resets. Use whole seconds or durations such as `5m`. The maximums are 4294967294 and 4294967295 seconds respectively. For unlimited minimum runtime, pass `never` explicitly.
- RouterOS omits the [default capability check](https://manual.mikrotik.com/docs/system-information-and-utilities/ups/) when true. CHR 6.49.18, 7.17.2, 7.25.3 and 7.26rc4 accepted UPS comments without saving them. The tools reject comments on these builds.
- For [LED entries](https://manual.mikrotik.com/docs/cli-reference/system/leds/), use the exact type and a comma-separated list of distinct hardware LED names advertised by the board. Choose an existing interface for interface-specific types. Use a named color or a number from 0 through `0xffffff` on supported LEDs. Version 7.26rc4 requires the numeric form of `none` (zero). Hardware LED behavior requires a physical board.

## Reset Bluetooth and LoRa settings

Use `reset_routeros_properties` with a stable row ID, review the preview and return `confirm_target` only while the same hardware is idle. CHR with the IoT package listed all six reset commands. Tests use simulated rows because the VM has no Bluetooth or LoRa hardware.

- For [NetID](https://manual.mikrotik.com/docs/cli-reference/iot/lora/netid/) and [JoinEUI](https://manual.mikrotik.com/docs/cli-reference/iot/lora/joineui/) filters, repeat the name and the full comma-separated range list on reset. Use six hex digits per NetID endpoint and sixteen per JoinEUI endpoint. Repeat an identifier for a single match, such as `000013-000013`. Choose `whitelist` or `blacklist` explicitly when `type` is available. An empty list clears the ranges. Omit `type` on 7.17.2.
- On CHR 7.25.3 and 7.26rc4 both LoRa traffic and Wiliot options reset the packet limit to 128. LoRa reset also disabled CRC error inclusion. Wiliot restored `token-refresh-handicap` to 3600. The tools check saved values without starting a receiver.
- For the [Bluetooth chip](https://manual.mikrotik.com/docs/cli-reference/iot/bluetooth/), stop its scanner and advertiser and repeat its name, antenna and random static address. The top two bits of the address must be set. The other bits must include both zeros and ones.
- Keep scanners and advertisers disabled with `disabled=true`. Repeat `own-address-type` and the current scanner type and filter policy or advertiser payload list and `legacy` flag. Scanner windows cannot exceed the interval. Use distinct advertising channels from `37,38,39`.
- Disable both the [whitelist entry](https://manual.mikrotik.com/docs/cli-reference/iot/bluetooth/whitelist/) and its scanner. Repeat `device`, `address-type` and `address`. Wildcards may replace complete trailing octets, as in `AA:BB:CC:*:*:*`.
- For a persistent managed tag, stop scanners and repeat `persist=true`, name, address and address type. If the tag has a stored key, provide a replacement separately as `mtik_key`. Check the key against the tag before restarting the scanner.
- For a disabled [LoRa gateway](https://manual.mikrotik.com/docs/internet-of-things/lora/general-properties/), repeat its name, gateway ID, network, servers, channel plan, antenna, antenna gain and `lbt-enabled` setting. Specify `disabled=true` and `spoof-gps` explicitly. With listen-before-talk enabled, `listen-time` uses microseconds and `rssi-threshold` uses dBm. Review regional settings and forwarding before enabling.

### LoRa channel and radio settings

Select the row by `.id` with `read_routeros_table`. The read-only `name` identifies the gateway, so several rows can share it. Use `edit_routeros_item` for a partial change. For `reset_routeros_properties`, check the preview and repeat every setting you need to retain. The tool checks the row again before writing and compares the requested fields with the saved values.

- On [channels](https://manual.mikrotik.com/docs/cli-reference/iot/lora/channels/), the gateway must already use `channel-plan=custom`. Use `spread-factor` only for `LoRa`, `datarate` in bits per second only for `FSK`, and neither for `MSF`. The signed `freq-off` is in Hz from −400000 to 400000. The read-only `freq` is in MHz.
- On [radios](https://manual.mikrotik.com/docs/cli-reference/iot/lora/radios/), supply `center-freq`, `tx-freq-min` and `tx-freq-max` in Hz. A partial edit checks the opposite transmit limit on the same row. The minimum cannot exceed the maximum. Changing the center frequency shifts channels that use that radio.

CHR 7.26rc4 with the IoT package exposes both menus but has no physical LoRa rows. The command syntax was checked on CHR. The saved-value tests use simulated rows. Check the gateway's channel plan and local frequency limits before enabling a radio.

## Managed Bluetooth tags

Use `read_routeros_table` on `/iot/bluetooth/peripheral-devices` with `fields` set to `["address","address-type","persist"]`. A non-persistent entry can disappear after a minute without advertisements. Check the address against your own tag.

For `edit_routeros_item`, confirm the exact menu and ID. Supply only the current `address` and `address-type` in `properties`. Pass the [32 hexadecimal characters](https://manual.mikrotik.com/docs/cli-reference/iot/bluetooth/peripheral-devices/) separately as `mtik_key`. The tool checks the row before writing and reports only whether a key is present. It cannot verify that the key belongs to the tag.

## Key material providers

Use `add_routeros_item` or `edit_routeros_item` with `/system/keymat-provider`. Create a disabled row with a name and explicit type. Disable an existing provider before changing its key settings. Review dependent peers before enabling it separately.

- For `hkdf`, pass `hkdf_secret` separately as random hexadecimal byte pairs. Use `sha256` or `sha512` for `hkdf-hash` and specify `key-size` in whole bytes expressed as bits. A copy requires a replacement secret. RouterOS otherwise inherits the original.
- For `qkd`, supply `qkd-address`, the exact local client certificate name in `qkd-certificate`, `qkd-kme-id` and `qkd-peer-sae-id`. Match the KME ID to the remote TLS certificate. A same-type copy may inherit these settings. Verify the endpoint and identities before enabling.

For `reset_routeros_properties`, select a disabled row by `id` and repeat its name and type with `disabled=true` and `key-size`. Include `hkdf-hash` and a separate replacement `hkdf_secret` for HKDF, or all five `qkd-*` settings including `qkd-cache-size` for QKD. Review the redacted preview and repeat the request with its `confirm_target`. Use an edit to change type or clear settings left over from another type.

Changing type clears the previous secret or QKD endpoint, certificate and identifiers. The tools verify saved settings and secret presence on the router. They do not retrieve the secret or test the remote KME.

Use `check_qkd_provider` with an enabled QKD provider. For routine inventory checks, set `action=status` and repeat the action and stable ID in `confirm_target`, for example `status *A`. Omit `sae_id` to use the configured peer, or append the explicit SAE to the confirmation.

Key requests can consume keys. Use an approved test provider only, verify its limits and set `confirm_consumption=true`. These examples show the exact confirmation for each action.

- `request-one *A` requests one key for the configured peer.
- `request *A 3 alpha,beta` requests `number=3` and grants both entries in `additional_sae_ids` access to the same keys. Omit the list and its confirmation suffix for the peer alone.
- `request-by-id *A k1,k2` selects `key_ids` in order. For one ID, you can still use `key_id` alone.

The tool limits counts and lists to 1–16 and requires distinct IDs within each list. Only a count leaves the router. A missing result can mean that the KME received the request but RouterOS returned no count. Check the KME before taking further action. Never retry a key request automatically.

## ZeroTier instances

Use `list_zerotier` for the stable ID and public identity. RouterOS accepts
duplicate instance names. `update_zerotier_instance` resolves a unique name
before ordinary edits. Choose a UDP port from 1 to 65535 or use `0` to let
RouterOS select one. Route distance accepts 1 through 255.

For `add_routeros_item` with `menu=/zerotier`, put `copy-from`, a new `name`
and `disabled=true` in `properties`. A native copy carries over the private
identity and listening port. The tool clears the copied identity and requests
an available port unless you explicitly supply replacements.

To restore a [ZeroTier identity](https://manual.mikrotik.com/docs/cli-reference/zerotier/),
keep the original node offline. Use a trusted client and supply the full
`zerotier_identity_secret` at the top level, outside `properties`. Creation
requires a new name and `disabled=true`. For an existing disabled instance,
send its `name`, `confirm_identity_id`, `disabled=true` and the secret to
`update_zerotier_instance` without other changes. The tool checks the address
for local conflicts and verifies the stored public identity. This does not
test network membership or whether the keys work together. Keep the public
`identity` of a peer hint separate from an instance backup.

## SwOS, application categories and ZeroTier hints

On a supported RouterBOARD use `read_routeros_settings` with `/system/swos` to check the management address and access restrictions. This view does not change the active boot OS. On RouterOS builds that expose `/tool/apptraffic/stats/categories`, use `read_routeros_table` for traffic totals and hourly counters. For `/zerotier/peer/hint`, inspect the instance, peer identity and current endpoints before changing addresses or the disabled flag with `edit_routeros_item`.

The supported fields follow the CLI reference for [SwOS](https://manual.mikrotik.com/docs/cli-reference/system/swos/), [application categories](https://manual.mikrotik.com/docs/cli-reference/tool/apptraffic/stats/categories/) and [ZeroTier hints](https://manual.mikrotik.com/docs/cli-reference/zerotier/peer/hint/). Verify the target model and release before use.

## Check the scope of a search result

Search with a path and verb when you know both. For example, `/zerotier/peer/hint` suggests a table read, while `/zerotier/peer/hint/set` selects the field editor. Always check the server's enabled modules and read-only policy.

For an exact inventory path or a plain `print`, the first matching read example in `find_tools` fills in the supported `menu`. The [switch QoS directory](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/switch/qos/) has two supported views. Choose `/interface/ethernet/switch/qos/profile` for traffic classification or `/interface/ethernet/switch/qos/port` for port assignments. The example keeps placeholders for other required fields such as the device. Queries with filters or extra flags still need a separate check of the tool parameters.

If `find_tools` reports **Inspection only**, the suggested tool can help you check state. It cannot execute the requested change. For example, the CLI reference describes [active 802.1X sessions](https://manual.mikrotik.com/docs/cli-reference/interface/dot1x/server/active/) and [cached proxy objects](https://manual.mikrotik.com/docs/cli-reference/ip/proxy/cache-contents/) using read-only fields. A generic `add` entry in command discovery does not establish a supported way to create a runtime row. Use `read_routeros_table` for these views.

On an isolated RouterOS 7.25.3 ARM64 CHR, both empty tables returned zero rows through the inventory query. A bare `add` under either menu returned RouterOS support error (3) and left the count at zero. The only completion argument was `copy-from`. With a missing source, the session table returned “no such item (4)” and the cache returned error (3). Do not treat syntax validation as confirmation of an executable operation.

With an authenticated EAP-PEAP client on a second virtual port and a local RADIUS service, the active 802.1X table contained one session. On the same CHR release, `add copy-from` returned error (3) both with the live row ID and with the result of `find`. The item ID, session ID and count were unchanged. Use `read_routeros_table` for the session view. RouterOS includes the internal ID in `print as-value` automatically. Explicitly requesting `.id` in the CLI field list fails when the table contains rows.

With a cacheable response from a local HTTP server, the proxy cache contained one object. Both the explicit live ID and the ID returned by `find` produced error (3) on `add copy-from`. The original entry remained the only row. After caching another file, the inventory reader returned two distinct IDs on separate one-row pages and an empty third page. This menu uses an ID filter on the router because `from` interrupted reads of populated cache entries on CHR 7.25.3. The projection omits URLs.

### How to interpret `copy-from` on runtime tables

We tested each populated table on three isolated ARM64 CHR builds. Each test used the internal ID, the result of `find` and row number `0` in separate attempts. All 18 attempts returned code 3. The original IDs and row counts stayed unchanged.

| RouterOS | Active 802.1X sessions | Proxy cache contents |
| -------- | ---------------------- | -------------------- |
| 7.24.8   | 3 copies rejected      | 3 copies rejected    |
| 7.25.3   | 3 copies rejected      | 3 copies rejected    |
| 7.26rc2  | 3 copies rejected      | 3 copies rejected    |

For these two paths, `inspect_routeros_command` preserves the device listing and adds the test result when the listing advertises `add` or its `copy-from` argument. Inspection sends one read request and never attempts a copy. `find_tools` gives the same context for the corresponding `add` queries. Other menus and releases may behave differently.

### Commands on active rows

The console can offer commands that fail on live rows. For example, CHR 7.26rc4 advertised `set` for [pool allocations](https://manual.mikrotik.com/docs/cli-reference/ip/pool/used/) and rejected a write of the existing values. RouterOS documents [SOCKS connections](https://manual.mikrotik.com/docs/cli-reference/ip/socks/connections/) and [active login properties](https://manual.mikrotik.com/docs/cli-reference/user/active/) as read-only.

When inspecting one of these menus or commands, check the text warning or `structuredContent.note` alongside the original rows. A warning describes the tested operations and releases. It does not imply that every action on the menu fails. For example, `find_tools` directs `/system/script/job/set` to the public job fields for inspection. Only `/system/script/job/remove` selects `stop_script_job` for that pair of queries. On Netinstall, copying an actual RouterBOOT entry remains unverified.

Use `describe_routeros_fields` with `menu="/ip/pool/used"`, `operation="edit"` and `field="owner"` to check a console suggestion. The result has `executable=false` and an empty `fields` list. Check `console.arguments` for selectors and `console.value_names` for the property choices of `edit` and `unset`. The optional `inspection` object gives the tool and arguments for a separate public read.

With `live=true`, `advertised` reports console completion only. If the command or its choices cannot be verified, `console.unverified` is true and the affected names omit `advertised`. For example, 7.25.3 and 7.26rc4 advertised `/user/active/add` with `copy-from`. CHR 7.17.2 did not confirm that command.

### Other inspection tools

For traffic diagnostics, read existing stream statistics. For compliance reviews, `list_calea_rules` reads firewall and bridge rule state and counters. These inspection tools do not generate packets or configure interception. The legacy radio counter tool does not save captures or enumerate stations.

## Check the target before maintenance

| Task                                      | Tool                             | What to verify                                                                                                                                                          |
| ----------------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Review pending package changes            | `apply_routeros_package_changes` | Read `get_installed_packages` first. Compare the entire scheduled set and confirm the reboot window. Reconcile installed versions after reconnecting.                   |
| Prepare Netinstall or request a downgrade | `request_routeros_installation`  | Distinguish the cache operation from installation. Verify the target version, client identity, backups and physical recovery access. Installation can erase the target. |
| Prepare a native app                      | `prepare_routeros_app`           | The setup path configures disk and network settings. The add path creates a disabled app. Review the selected bridge and address before enabling it.                    |
| Trust an SSH host                         | `pin_router_ssh_host`            | Obtain the Ed25519 SHA256 fingerprint independently. This adds a pin for an outbound router connection and leaves existing pins alone.                                  |
| Sign in a guest                           | `redeem_hotspot_voucher`         | Confirm the guest's IP, MAC and batch. Only local User Manager vouchers support a domain. A failed verification can follow a successful sign-in. Check active sessions. |
| Reset synthetic test logs                 | `reset_diagnostic_log_fixture`   | Only the detached `mcp-fixture` memory buffer with the expected number of exact synthetic messages qualifies. Production logs are outside this workflow.                |

An accepted maintenance request can still fail on the device. Wait for the expected state and inspect it before issuing another command. The offline tests use simulated router responses. Hardware support, installed packages, permissions and device mode vary by router.

## Reset a logging destination

Use `list_logging_actions` to get the stable ID. A rule can refer to an action by its exact name. RouterOS accepts abbreviated names, so the tools resolve the complete name to an ID before using it. CMR manages its own destinations.

For an inverse filter on RouterOS 7.26 or later, pass the pattern in `regex` and set `regex_negated=true`. The tool includes the negation inside the quoted value when the pattern contains spaces or escapes. Use `[!]` for a literal exclamation mark at the start.

Use `reset_routeros_properties` for an unreferenced custom action. Even disabled logging rules count as references. Reset can discard buffered messages. Inspect the preview and submit the same request with its `confirm_target` only after review.

```json
{
  "menu": "/system/logging/action",
  "id": "*5",
  "properties": {
    "name": "localBuffer",
    "target": "memory",
    "memory-lines": 2000,
    "memory-stop-on-full": false
  }
}
```

- Use `remember` for the `echo` target. It shows missed messages once at the next login.
- Supply a unique `disk-file-name` for disk output. The containing folder must exist.
- For remote output, supply the destination and protocol. A TLS reset requires `check-certificate=true`. Syslog facility, severity and topic inclusion require the syslog format. CEF accepts a custom event delimiter.
- For email, specify a recipient. RouterOS stores `email-start-tls` on the action, but `/tool/e-mail` controls the actual TLS mode.
- For a script action, specify a reviewed saved script and `confirm_scripts=true`. A logging rule that references this action can run the script on every matching message.

## Clear a local WiFi or CAPsMAN credential

Use `edit_routeros_item` with the menu alone to see the supported `unset` names. Disable the row first. Interfaces must also be static and stopped, and WiFi networks must be locally managed. For shared CAPsMAN security or configuration profiles, detach all references first, including disabled provisioning rules.

```json
{
  "menu": "/interface/wifi/configuration",
  "id": "*5",
  "unset": ["security.eap-password"],
  "confirm_target": "/interface/wifi/configuration *5 security.eap-password",
  "reason": "Remove the local EAP override from the retired station profile"
}
```

Append each field to the confirmation in request order, separated by spaces. Omit properties and replacement credentials. WiFi interfaces, configurations, networks and CMR WiFi support `security.passphrase` and `security.eap-password` together or separately. WiFi security profiles use `passphrase` and `eap-password`. WiFi access rules and CAPsMAN security profiles use `passphrase`, while CAPsMAN access rules use `private-passphrase`. CAPsMAN configurations and both interface views use `security.passphrase`.

The tool checks local overrides without returning the credentials. The CAPsMAN actual configuration view may still show an inherited key after removal. Review effective security before enabling a row.

## Reset a disabled WiFi profile or network

Use `reset_routeros_properties` with the stable row ID and `disabled=true`. Keep the current `name` for `/interface/wifi/configuration` and `/interface/wifi/security`, the current `ssid` for `/interface/wifi/network`, or the current `labels` for `/interface/wifi/network/radio`. Select a local row. Managed networks and radios must be changed on their controller.

```json
{
  "menu": "/interface/wifi/configuration",
  "id": "*A",
  "properties": {
    "name": "Office",
    "disabled": true,
    "mode": "ap",
    "ssid": "Office",
    "security": "Office-WPA",
    "beacon-interval": "125ms",
    "comment": ""
  }
}
```

Omitted overrides can disappear, including VLAN and authentication settings. The previous comment can survive a reset. Use an empty comment to clear it. Use `edit_routeros_item` for individual changes.

If the row stores a credential, supply its replacement through the separate `wifi_passphrase` or `wifi_eap_password` input on a trusted client. Specify WPA2 or WPA3 authentication. For EAP include a username, PEAP or TTLS and server certificate verification. Use the `security.` prefix on these properties in configuration and network rows. Never put passwords in `properties` or the reason.

Review the redacted preview and repeat the same inputs with `confirm_target`. If the server restarts, preview again. Verification covers stored overrides on that disabled row. Check inherited security, VLANs and dependent interfaces before enabling it.

## Reset wireless client rules and passphrases

Read the disabled row first. Use `reset_routeros_properties` with its stable ID and `disabled=true`. A reset can clear omitted matchers, VLAN settings, isolation or expiry. Check the preview and repeat the same request with `confirm_target`. Review the saved rule and its position before enabling it.

| Menu                                                      | Include in the request                                                                                                                                                                                    |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/interface/wifi/access-list` and `/caps-man/access-list` | Keep the current MAC address and mask. Specify `action`. Omit the address only for a row without an address.                                                                                              |
| `/interface/wireless/access-list`                         | Keep the client MAC and specify `authentication`. Use multiples of eight bits per second for both transmit limits. RouterOS rounds other values up.                                                       |
| `/interface/wireless/connect-list`                        | Keep the current interface and specify `connect`. Check the security profile and SSID before enabling.                                                                                                    |
| `/interface/wifi/security/multi-passphrase`               | Keep the current `group` and provide a replacement `wifi_passphrase` separately. Use `none` for no VLAN override. The tool translates a readback value of zero to `none` for creation, editing and reset. |

```json
{
  "menu": "/interface/wifi/access-list",
  "id": "*2",
  "reason": "Reapply the reviewed rejection rule for this client while it is disabled",
  "properties": {
    "disabled": true,
    "mac-address": "02:00:00:00:04:40",
    "action": "reject",
    "signal-range": "-90..-35",
    "time": "08:00:00-18:00:00",
    "days": "mon,tue"
  }
}
```

Replace every stored key explicitly using separate inputs over a trusted connection. Client keys require one unicast MAC and an accept rule without a passphrase group. Use `wifi_passphrase` for the client PSK. Legacy wireless also supports `management_protection_key` and the 32-digit hexadecimal `wireless_private_key` with `private-algo=aes-ccm`. The latter option supports AES-CCM only.

## Reset Wi-Fi profiles and provisioning rules

Use `reset_routeros_properties` on a disabled [AAA](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/aaa/), channel, datapath, interworking or steering profile. Include `disabled=true`. On CHR 7.17.2, 7.25.3 and 7.26rc4, the name and comment survived while omitted overrides cleared. The tool checks the disabled state at write time and reads back requested settings. Review every interface using the profile before enabling it.

- For [provisioning](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/provisioning/), repeat `action` and supply the intended match conditions. Reset clears omitted matchers and configuration references but can retain both name formats. Confirm the intended radios before enabling the rule.
- Use complete bridge, interface list and configuration names. The device can expand an abbreviation. For a modern radio, use `list_wifi_countries` to look up the exact country name. It can use console completion if no country table is available. Only apply a [default country](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/radio/settings/) appropriate for the installation. Check actual radio limits separately. CHR lists `wifi-band` and `external-antenna` in console help but cannot set either. Clearing an override is supported. Read back the saved settings before enabling a radio.
- On Wi-Fi and CAPsMAN [datapaths](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/datapath/), specify the full `openflow-switch` name. RouterOS can expand a prefix to a different switch. For inline settings use `datapath.openflow-switch` or `datapath_openflow_switch` on the dedicated wireless tools. Use `unset` to clear the reference. An empty string can leave the old assignment in place. The tools verify the local reference after the change. Check actual port membership separately.
- A steering profile accepts comma-separated neighbor group names. Use `read_routeros_table` on [neighbor groups](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/steering/neighbor-group/) to check actual BSSIDs. Configuring a name on a disabled interface does not guarantee that a group row exists.
- Use whole seconds for [channel reselection](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/channel/) from 1 second to 300 days. For `reselect-interval`, put the smaller interval first, as in `1h..2h`. The separate `reselect-time` setting accepts a clock time or window in whole seconds. Each endpoint must be below 24 hours. Use `22:00..02:00` for an overnight window. RouterOS wraps `25h` to `01:00:00`, so the tools reject it. For [steering](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/steering/), `transition-time` accepts `immediate`, `unlimited` or up to 4294967294 whole seconds. On 7.25.3 and 7.26rc4 the next second means unlimited. Subsecond values can trigger an immediate transition.
- For [interworking](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/interworking/), use comma-separated `authentication-types` such as `online-enrollment,dns-redirection,terms-and-conditions:https://example.org`. The tool writes the required empty URL for a bare indicator. On a Wi-Fi interface the dedicated input is `interworking_authentication_types`.

## Reset a WiFi or CAPsMAN interface

Use `reset_routeros_properties` for `/interface/wifi`, `/caps-man/interface` or `/caps-man/actual-interface-configuration`. Choose a static, stopped, disabled interface. Supply its stable ID, current name and `disabled=true`. If you include the radio MAC, parent interface or MLD name, preserve the current value. Use exact names for referenced profiles.

```json
{
  "menu": "/interface/wifi",
  "id": "*5",
  "reason": "Reapply the office SSID and its existing security profile while the radio is offline",
  "properties": {
    "name": "office",
    "disabled": true,
    "configuration.mode": "ap",
    "configuration.ssid": "Office",
    "configuration.beacon-interval": "125ms",
    "security": "office-wpa"
  }
}
```

A reset clears omitted overrides. Supply any required replacement credentials separately through `wifi_passphrase` or, for WiFi EAP, `wifi_eap_password`. Review the redacted preview and repeat the same request with `confirm_target`. CAPsMAN verification reads the underlying interface because the actual configuration view can hide profile references. Check the effective configuration before enabling a radio.

For `/caps-man/configuration` and `/caps-man/security`, provide the current profile name and stable ID. These profiles have no disabled flag. First detach every reference from interfaces, configurations or provisioning rules, including disabled rules and every entry in the slave list. The tool checks again at execution.

### Legacy CAPsMAN profiles and rules

For [channels](https://manual.mikrotik.com/docs/cli-reference/caps-man/channel/), [rates](https://manual.mikrotik.com/docs/cli-reference/caps-man/rates/) and [datapaths](https://manual.mikrotik.com/docs/cli-reference/caps-man/datapath/), first check the profile's consumers. Reset only an unused profile. Supply its stable `id` and repeat its current `name` in `properties`. An interface or configuration referencing the profile blocks the reset, even when the interface is disabled. Compare the preview with the saved settings before repeating it with `confirm_target`.

- Enter frequencies in MHz, for example `5180.125,5220`. `read_routeros_table` returns primary frequencies in MHz for the channel, configuration, interface and actual interface configuration menus. To inspect the raw kHz values, request `value_name` with `as_string: false`. Use `disabled` for a disabled secondary frequency. Use whole seconds for each endpoint of `reselect-interval`, for example `1h..2h`.
- HT masks accept `mcs-0` through `mcs-23`. RouterOS can reorder the mask. VHT entries are ordered by stream.
- On a datapath, check bridge, interface list, OpenFlow switch and VLAN settings before assigning the profile. A reset can retain the comment, MTU, L2MTU and ARP mode while clearing forwarding overrides.
- For a disabled [provisioning rule](https://manual.mikrotik.com/docs/cli-reference/caps-man/provisioning/), repeat `radio-mac`, set `disabled: true` and explicitly select `action`. Use exact configuration names. For a disabled custom [manager interface](https://manual.mikrotik.com/docs/cli-reference/caps-man/manager/interface/), repeat `interface`, set `disabled: true` and specify `forbid`. Review omitted match conditions and profile assignments before enabling a rule.
- In [CAPsMAN AAA](https://manual.mikrotik.com/docs/cli-reference/caps-man/aaa/), set `mac-caching` and `interim-update` to `disabled` or a positive whole-second duration. RouterOS can silently turn a subsecond value into `disabled`.

## Reset CMR layouts, devices and assignments

Use `reset_routeros_properties` with a stable row ID and review the preview before sending `confirm_target`. On RouterOS 7.26 with the CMR package, check the following before confirming.

- For layouts, repeat any background file and scale you want to keep. A node needs one device or one target layout. A link belongs to its original layout. Specify both endpoints when creating a link.
- For devices, use a disconnected, inactive row without pending pairing. Keep the existing pairing requirement. Omitting labels can change VLAN and radio assignments.
- For VLAN and WiFi radio rules, disable the rule first, supply `disabled=true` and repeat the device labels. For VLAN rules, also repeat the port labels, retain the role if set and supply the VLAN IDs. Review the saved selection before enabling the rule.

Modern WiFi and CMR radio distance values use kilometers with up to three decimals. The default table and single-value reads convert the native meters to kilometers. For native meters request a single field with `as_string=false`.

## Reset WiFi CAP or CAPsMAN settings

Use `configure_routeros_settings` to change individual overrides. For example, `unset: ["caps-man-names"]` removes the manager name filter. An empty list such as `interfaces=""` stays configured. Use full names for interfaces, interface lists, certificates and datapaths. RouterOS can expand a prefix to an unintended object.

Use `reset_routeros_properties` to clear all omitted overrides. Both menus take `enabled` and no row ID. Review the preview before repeating the request with its `confirm_target`. Disabling either role can disconnect access points.

```json
{
  "menu": "/interface/wifi/cap",
  "properties": {
    "enabled": false,
    "discovery-interfaces": "ether2",
    "caps-man-addresses": "192.0.2.10,2001:db8::10"
  }
}
```

- To enable [CAP](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/cap/) during reset, supply `discovery-interfaces` and `lock-to-caps-man`. Locking requires a named certificate or `certificate=request`.
- To enable [CAPsMAN](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/capsman/) during reset, supply `interfaces` and `require-peer-certificate`. Review `upgrade-policy` before allowing managed units to change versions.
- Include existing certificate and manager restrictions when resetting with `enabled=true`. To remove them, reset with `enabled=false` and review the settings before enabling the role separately.

## Reset certificate and SCEP rows

Preview `reset_routeros_properties` with the exact `menu`, stable `id` and current `properties`. Confirm with the returned `confirm_target`. Refresh the preview if the row changes.

- `/certificate` accepts unsigned templates with no key or SCEP registration authority reference. Repeat the subject, validity, key size, digest if present, trust store, all key usages and `trusted=false`. Omitting key usages can clear them. RouterOS 7.26rc4 silently ignores `pem` on reset. Use `create_certificate` for one public PEM certificate.
- `/certificate/scep-server` must be disabled with no outstanding requests or one-time passwords. Repeat both signing authority names (use `none` for an absent next authority), path, validity and request lifetime. Each selected authority must still hold its private key.
- `/certificate/scep-server/ra` must be idle and disabled. Repeat the template, name, server URL, CA identity, SHA-256 fingerprint algorithm, RA path, transaction lifetime and original smart card choice. Omit `scep_challenge_password` to keep the current challenge on the router. Both SCEP lifetimes take whole seconds from 300 through 4294967295.
- `/certificate/crl` accepts only an invalid static row with no certificate, signature or fingerprint while CRL use and downloads are already off. Repeat its exact URL. Leave revocation checks enabled on active systems.

RouterOS 7.26rc4 rejects HTTPS when adding an RA or CRL, even though it can store an HTTPS RA URL on edit and reset. The tools never retry over HTTP. Storing the URL does not verify enrollment or transport. Use URLs without credentials, queries or fragments for reset.

## Reset disabled ZeroTier rows

Start with `reset_routeros_properties` and the menu. Use the stable `id` and repeat `disabled=true` and the settings below in `properties`. Repeat the reviewed request with its `confirm_target`. A stale preview, an enabled target or an ambiguous parent stops the reset. Include the comment if you want to keep it.

- For [an instance](https://manual.mikrotik.com/docs/cli-reference/zerotier/), repeat its unique name, current port, interfaces, route distance and any backup priorities. Leave `zerotier_identity_secret` out to retain the identity on the router. For a replacement, use an unreferenced instance, keep the original node offline and send the full identity separately over a trusted connection. RouterOS can store an invalid identity. Confirm that the node operates correctly before relying on it.
- For [a controller](https://manual.mikrotik.com/docs/cli-reference/zerotier/controller/), repeat its name, disabled instance, `private=true`, network ID (empty if unassigned), MTU, multicast limit, broadcast, both IPv6 modes and all configured ranges and routes. Omitted pools and routes can survive a native reset. Use `manage_zerotier_controller` with `action=set` and empty `ip_range`, `ip6_range` or `routes` to clear them. Route gateways must match the destination address family.
- For [a member](https://manual.mikrotik.com/docs/cli-reference/zerotier/controller/member/), repeat the disabled private controller name in `network`, node address in `zt-address`, name (empty if unnamed), bridge flag, `authorized=false` and all assigned addresses. Review authorization separately with `manage_zerotier_member`.
- For [an interface](https://manual.mikrotik.com/docs/cli-reference/zerotier/interface/), repeat the name, disabled instance, network ID, ARP timeout in whole seconds or `auto`, running check and all three `allow-*` flags. Review route permissions before enabling it.
- For [a peer hint](https://manual.mikrotik.com/docs/cli-reference/zerotier/peer/hint/), repeat the disabled instance, public identity and all `IP/port` pairs. On CHR 7.26rc4 even a native comment edit drops omitted addresses. Both `edit_routeros_item` and `manage_zerotier_peer_hint` preserve the list during partial edits.

## Reset a hardware switch, host or ACL

Use `reset_routeros_properties` with the exact menu and one stable `id`. Review the preview before returning `confirm_target`. Check the [chip capabilities](https://manual.mikrotik.com/docs/bridging-and-switching/switch-chip-features/) and keep a separate management path. Unrecognized reset fields stop the request.

- For `/interface/ethernet/switch` repeat the name and current `switch-all-ports` when present. Specify each supported setting, including `cpu-flow-control`. Only `none` is accepted for the two mirror ports. Changes take effect immediately.
- For a [static host](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/switch/host/) repeat the chip, ports, MAC address, VLAN, learning and drop settings. Explicitly set `copy-to-cpu`, `redirect-to-cpu` and `mirror` to `false`. Host VLAN IDs range from 0 to 4095. Use `auto` only on supporting chips. VLAN membership has a different range.
- For a [switch ACL](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/switch/rule/) repeat the chip, ingress ports and `disabled=true` on a disabled static rule. Re-enter every match and action to retain. A rule with no actions can accept traffic. Empty `new-dst-ports` requires `confirm_drop=true` outside `properties`. Check the saved conditions and rule order before enabling.

## Reset an isolated Ethernet port

For an ordinary port, use `reset_routeros_properties` with [`/interface/ethernet`](https://manual.mikrotik.com/docs/cli-reference/interface/ethernet/) or [`/interface`](https://manual.mikrotik.com/docs/cli-reference/interface/) only on a disabled, standalone Ethernet port with its factory MAC and no PON entry. Keep a separate management path. Repeat the stable `id`, current `name` and `disabled=true`. Review the preview before returning `confirm_target`.

Even the generic reset changes underlying Ethernet settings. On CHR 7.26rc4 it changed `arp=reply-only` to `enabled` and `loop-protect=on` to `default`. Use `update_interface` for a targeted MTU or comment change. To retain Ethernet settings during a reset, use the Ethernet menu and specify them explicitly. The tool checks the port for each requested hardware option before writing. CHR accepts some unsupported options without storing them. Inspect omitted settings before enabling the port and check the negotiated link afterwards.

## Configure VPLS tunnel IDs and MTUs

Use an exact bridge name and a nonzero unicast MAC address. On RouterOS 7, create, edit and reset check the requested values on the same row using `get as-string`. This keeps VPLS IDs distinct from clock values. On CHR, reset removed the bridge and pseudowire overrides but could retain the MAC, ARP mode, comment and running check. Inspect these before enabling the tunnel.

For a new [VPLS interface](https://manual.mikrotik.com/docs/cli-reference/interface/vpls/), supply `peer` and exactly one of `vpls-id` or `cisco-static-id` in `add_routeros_item`. Set `mtu` and `pw-l2mtu` together when moving both beyond their 1500-byte defaults. Each accepts 32–65535 bytes and the interface MTU must fit inside the pseudowire MTU. Use whole seconds or `auto` for `arp-timeout`.

Use `read_routeros_table` with `fields: ["name", "vpls-id"]` or with `id` and `value_name: "vpls-id"`. On RouterOS 7, both preserve a tunnel ID such as `65000:1`. For a single field, set `as_string: false` only if you need the native value, which RouterOS can interpret as a duration.

Both this menu and [BGP VPLS](https://manual.mikrotik.com/docs/cli-reference/routing/bgp/vpls/) accept bridge costs from 1 to 200000000, PVIDs from 1 to 4094 and a bridge horizon of `none` or 0–4294967295. Use exact bridge and interface list names. CHR 7.17.2 lacks the BGP VPLS `interface-list` field. On 7.17.2, 7.25.3 and 7.26rc4, RouterOS accepted `local-pref` but omitted it from `get`, `print` and `export` even for enabled entries. In an isolated RFC 4761 test on these three versions, iBGP UPDATE messages carried `100` after custom values were supplied on creation, edit and reset. The receipt confirms the row operation only. Check `list_bgp_advertisements` with `detail=true` and compare the receiving peer's `bgp.local-pref` on `/routing/route`.

Request `current-peers` on `/routing/bgp/vpls` for the site, interface, label and preference. For dynamic tunnels request `bgp-vpls` and `bgp-vpls-prfx` on `/interface/vpls`. On [the routing table](https://manual.mikrotik.com/docs/cli-reference/routing/route/), filter by `dst-address="65011:561"` to match a route distinguisher. For `afi` equality or inequality, the tools translate `ip` and `ipv6` to `ip4` and `ip6` on 7.17.2 and translate the older spellings on 7.25+. Output and regex filters use the device spelling. Omit `bgp.session` on 7.17.2.

For a static tunnel, `peer` accepts IPv4 or IPv6 with an optional `@VRF` suffix. When copying, supply a distinct MAC address and change the peer or tunnel ID. Reset retains `mtu` but defaults an omitted `pw-l2mtu` to 1500. Repeat the tunnel ID and any larger pseudowire MTU. On 7.17.2 the reset guard checks the current name and omits it from the write.

For [BGP signaling](https://manual.mikrotik.com/docs/user-guides/routing-and-networking-protocols/mpls/vpls/), supply either an RFC 4761 `site-id` from 0 to 65535 or a Cisco `cisco-id` such as `192.0.2.21&65011:42`. RouterOS can store both or neither while disabled. Choose one before enabling. A reset clears omitted identifiers and route targets. To switch an existing RFC 4761 row to Cisco signaling in one edit, use its current stable ID in `edit_routeros_item`.

```json
{
  "menu": "/routing/bgp/vpls",
  "id": "*A",
  "confirm_target": "/routing/bgp/vpls *A",
  "unset": ["site-id"],
  "properties": { "cisco-id": "192.0.2.21&65011:42" }
}
```

Use comma-separated values for `import-route-targets` and `export-route-targets`. In `read_routeros_table`, use `contains` for a single target and `=` for the full list. For example, `65011:3` does not match `65011:33`.

## Configure bonding monitors and VRRP timers

On [bonding interfaces](https://manual.mikrotik.com/docs/cli-reference/interface/bonding/), use whole milliseconds for `mii_interval`, `arp_interval`, `up_delay` and `down_delay`. Write `100ms` for a tenth of a second. A bare `100` means 100 seconds. The maximum is 4294967295ms. Only the active monitor requires a nonzero interval. ARP monitoring also needs 1–16 comma-separated IPv4 targets. To stop it and clear the targets together, pass `link_monitoring="none"` and `arp_ip_targets=""`. On reset, omitted settings revert to defaults, including MII monitoring and an empty ARP target list.

Supply exact member names or stable interface IDs. The tools resolve the IDs before writing and verify the saved names in order. With two or more links, list the preferred link first or set `primary` to a member in `active-backup`, `balance-tlb` or `balance-alb` mode. Set `primary="none"` to clear the preference. A saved configuration does not establish that the peers are forwarding traffic. Check `monitor_bonding_interface` and `/interface/bonding/monitor-slaves`.

Always pass `disabled` when resetting a bond. On CHR 7.17.2, 7.25.3 and 7.26rc4 a bare reset enabled the bond, retained the members, restored `balance-rr` and cleared the primary. Repeat the mode and any settings you need. On 7.17.2 the name stays in the identity check because RouterOS rejects it on reset. Use a targeted edit on 6.49.18, which lacks this reset command.

Use `lacp_system_priority` from 1 to 65535. RouterOS 7.26rc4 accepts `mlag_id` from 0 to 1023, while 7.25.3 accepts 0 to 4294967295. Zero clears the ID. For a copy of a bond with an MLAG ID, specify a free ID or explicitly pass zero. Both versions store `min_links` up to 4294967295 and `mtu` from 68 to 65536. A threshold above the number of usable links can prevent activation. Check member MTUs and LACP state before relying on the link.

For [VRRP](https://manual.mikrotik.com/docs/cli-reference/interface/vrrp/), use 10ms increments starting at 10ms. The default protocol is v3 with a maximum of 40.96s. Version 2 allows up to 255s. Intervals below 1s can cause unintended failover. If moving a v2 interface with a longer interval to v3, include a compatible interval in the same edit.

Use priority 1–254 on RouterOS 7. The tools also accept 255 on a confirmed RouterOS 6 device. For groups, set `group_authority` to the full VRRP name or ID, `self` to lead or `none` to leave. Use `group_master` on releases before the [7.10 rename](https://forum.mikrotik.com/t/v7-10-7-10-1-and-more-stable-are-released/167423). RouterOS 6.49.18 lacks both group fields.

Check election results with `read_routeros_table`, menu `/interface/vrrp` and fields `["name","master","backup","running"]`. On supported releases, disabling connection tracking sync hides the stored remote address and port. Check them again when sync is enabled.

## Reset disabled WireGuard, MACsec and VRRP interfaces

Preview `reset_routeros_properties` with `menu` alone. Send the stable `id`, `disabled=true` and the current settings in `properties`. Check the preview and repeat the request with its `confirm_target`. Omitted comments and interface MTUs revert to defaults. Existing keys and VRRP passwords stay on the device unless you supply separate credential inputs over a trusted connection.

- For `/interface/wireguard`, repeat the name, listen port and VRF. Use `main` for the default VRF and `auto` for automatic MTU. Replacing `wireguard_private_key` changes the public identity and requires an interface without peers.
- For a [WireGuard peer](https://manual.mikrotik.com/docs/cli-reference/interface/wireguard/peers/), disable the parent too. Repeat the static peer's name, parent, public key, allowed addresses, responder flag and all configured client and endpoint settings. Use empty strings for absent `endpoint-address` and `client-endpoint`. A managed peer accepts only its existing `wireguard_private_key`. Coordinate `wireguard_preshared_key` replacements with the other end. For ordinary edits use `update_wireguard_peer`. It retains the client listen port on detected RouterOS 7.25+ unless explicitly changed or cleared.
- For [MACsec](https://manual.mikrotik.com/docs/cli-reference/interface/macsec/), repeat the name, parent and profile. Replace `cak` and `ckn` together. For a profile, repeat its name, ciphers and server priority. Only unused custom profiles qualify.
- For [VRRP](https://manual.mikrotik.com/docs/cli-reference/interface/vrrp/), repeat all election, authentication, ARP, version and sync settings. Include `connection-tracking-port` and `remote-address` only with sync enabled. Supply `group-authority` or its alias `group-master`. Use 10ms increments up to 40.96s for v3 or 255s for v2. Specify `on-backup`, `on-fail` and `on-master` as reviewed saved script names with `confirm_scripts=true` or empty strings to clear. For existing password authentication, `secret` replaces the password (16 bytes maximum).

Check both ends before enabling the link. A verified reset confirms the saved settings. It cannot confirm reachability, key agreement or failover.

## Reset authentication policies, APNs and serial PPP

Start with `reset_routeros_properties` and `menu` alone. Send the stable `id` and repeat the access settings shown for the selected row. Include `disabled=true` for RADIUS, 802.1X and serial PPP. Supply credentials separately over a trusted connection. Recheck the preview, then submit the same values with `confirm_target`. Omitted comments and link settings can return to defaults.

- For a [PPP profile](https://manual.mikrotik.com/docs/cli-reference/ppp/profile/), repeat its name and configured policy. Use an unreferenced custom profile with no PPP sessions and no PPP RADIUS authentication. Include `on-up` and `on-down`. Use an empty string to clear a hook or a reviewed saved script name with `confirm_scripts=true`. Check address assignments, filters and queue settings before attaching users. RouterOS 7.26 expects `queue-type` as `upload/download`.
- For `/radius`, repeat the service list, server and source addresses, protocol, ports, certificate, accounting settings, called ID, realm, domain and timeouts. Use `require-message-auth=yes-for-request-resp`. Supply `secret` for UDP. For RadSec, select a certificate with a private key and omit `secret` on a row without a stored UDP secret. Both response timeouts accept whole milliseconds from 10ms to 60s.
- For an [802.1X client](https://manual.mikrotik.com/docs/cli-reference/interface/dot1x/client/), repeat the interface, identity, anonymous identity, certificate and EAP methods with `check-certificate=yes`. Use a certificate with a private key for EAP-TLS and supply `secret` for password methods. For a [server](https://manual.mikrotik.com/docs/cli-reference/interface/dot1x/server/), repeat authentication, accounting, timers and assigned VLANs. Use `reauth-period` or its legacy alias `reauth-timeout` once. Include both MAC options only with MAC authentication, which excludes a guest VLAN.
- For an [LTE APN](https://manual.mikrotik.com/docs/cli-reference/interface/lte/apn/), repeat the network, user, authentication, routing and DNS policy of an unused custom profile. Supply `secret` for PAP or CHAP. Repeat the IPv6 interface or all three passthrough options when present. RouterOS rejects combining them. Legacy LTE rows without a single APN reference block reset.
- For `/interface/ppp-client` and `/interface/ppp-server`, repeat the name, profile, port, channels, modem settings and authentication. On clients include dialing and route settings, `ppp_password` and any replacement `sim_pin`. A wrong PIN can lock the SIM. Keep secrets out of modem commands. On servers repeat `ring-count` from 1 to 100. Serial PPP MTU and MRU range from 512 to 1600 bytes.

## Reset disabled VPN servers and L2TP tunnels

Call `reset_routeros_properties` with `menu` alone to see the fields. Disable the service first. For [SSTP](https://manual.mikrotik.com/docs/cli-reference/interface/sstp-server/server/), [L2TP](https://manual.mikrotik.com/docs/cli-reference/interface/l2tp-server/server/) and PPTP, omit `id` and send `enabled=false`, `authentication` and `default-profile`. Keep legacy PPTP disabled.

- For SSTP, supply the port, server certificate, ciphers, PFS, an explicit TLS version other than `any` and `verify-client-certificate=true`.
- For L2TP, supply the acceptance filters, caller ID type, both session limits and all L2TPv3 options. Require `use-ipsec=required` and `allow-fast-path=false`. Send `ipsec_secret` separately.
- For [OpenVPN](https://manual.mikrotik.com/docs/cli-reference/interface/ovpn-server/server/), repeat the stable `id`, `disabled=true`, listener settings, MAC, VRF, profile, routes and authentication settings. Require a server certificate with a private key, `require-client-certificate=true` and a TLS version other than `any`. Omit `tun-server-ipv6` only when unset with IPv6 off.
- For `/ppp/l2tp-secret`, disable the L2TP server, disconnect L2TP sessions and repeat the row ID and exact IPv4 prefix. Supply `secret` separately.
- For `/interface/l2tp-ether`, repeat the row ID, name, MAC, peer, protocol, circuit, cookie length, digest, sublayer and current `unmanaged-mode`. Set `disabled=true` and `allow-fast-path=false`. Managed tunnels require `use-ipsec=true` and a separate `ipsec_secret`. On an existing unmanaged tunnel repeat the local address and both pairs of tunnel and session IDs. CHR 7.26rc4 rejects integrated IPsec in this mode. Keep `use-ipsec=false` and send `peer_cookie` and `send_cookie` separately as 8 or 16 hexadecimal digits each. Cookies do not encrypt traffic.

Omitted link settings and comments can revert to defaults. Review the preview and resubmit the same inputs with `confirm_target`. Check the saved settings before enabling anything. CHR 7.26rc4 accepts server MTU and MRU from 512 to 18432 for SSTP, 512 to 65535 for L2TP and 512 to 1500 for PPTP. OpenVPN accepts MTU from 64 to 65535 and an IPv6 prefix length from 1 to 128.

## Reset disabled PPP clients, PPPoE services and local accounts

For a static [PPPoE binding](https://manual.mikrotik.com/docs/cli-reference/interface/pppoe-server/) or a static L2TP, OVPN, PPTP or SSTP server binding, select the interface ID and specify `disabled`. Supply the current name to guard against a rename. On 7.17.2 the tool checks the name separately because repeating it in the reset command fails. On CHR, omitted user, service and comment values could survive a reset. Review these before enabling the binding.

Use `reset_routeros_properties` with `menu` alone to inspect fields. Repeat the row's stable `id`, `disabled=true` and its current access settings for the preview. Send a new `ppp_password` separately for clients and local accounts. Review the preview and resubmit the same inputs with `confirm_target`. Check the saved settings before enabling. The tool does not connect to a server.

- For `/ppp/secret`, disconnect the user first. Repeat `name`, a specific `service`, `profile`, `caller-id`, `routes`, `ipv6-routes`, both byte limits and any assigned addresses or IPv6 prefix. Use empty strings for absent caller ID and routes. Use decimal strings for byte limits above 9007199254740991. Omitting the limits on a raw reset can remove both quotas.
- For clients, repeat name, user, profile, endpoint, authentication and route, DNS and dialing choices where supported. Include `default-route-distance` only with `add-default-route=true`. Keep legacy PPTP disabled.
- For PPPoE clients, repeat the interface, service and concentrator names and any `host-uniq`. For PPPoE servers, repeat interface, service name, default profile, authentication, session limits, both acceptance switches and any VLAN ranges. A raw reset can allow untagged traffic again.
- For SSTP and OpenVPN, repeat the port, certificate and TLS version, excluding `any`. Keep server verification enabled. For SSTP, also verify the server address and repeat SNI, PFS, ciphers and any proxy pair. For OpenVPN repeat MAC, protocol, mode, cipher and route pull policy. Include `disconnect-notify` for UDP and omit it for TCP.
- For L2TP, use IPsec with FastPath off and send `ipsec_secret` separately. Repeat any source address, random source port setting and protocol. Include the circuit, cookie and digest options only for L2TPv3.

Optional link settings can return to defaults. RouterOS 7.26rc4 accepts PPPoE MTU and MRU from 512 to 16384 or `auto`, PPTP client sizes from 512 to 1500 and SSTP and L2TP client sizes from 512 to 65535. OpenVPN client MTU starts at 64. Use `disabled` or 1500 to 16384 for multilink MRRU. PPPoE `pado-delay` is in milliseconds from 0 to 10000.

## Reset an IPsec row or XFRM interface

Call `reset_routeros_properties` with `menu` alone to review supported inputs. Use the stable `id` and `properties` for the preview. Repeat the same values and separate credentials with `confirm_target` over a trusted connection. Keep the affected rows disabled. A reset can drop omitted fields and the router can reject the follow-up command after the reset has applied.

| Menu                 | Before confirmation                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/ip/ipsec/profile`  | Disable dependent peers. Repeat the custom name and current PPK mode. Specify algorithms, lifetime, byte limit, NAT traversal, proposal check and DPD. Omit the failure count when DPD is off.                                                                                                                                                                                                        |
| `/ip/ipsec/proposal` | Disable dependent policies and the custom proposal. Repeat the name with `disabled=true`, algorithms, lifetime and PFS group. Use an empty `auth-algorithms` for AEAD only.                                                                                                                                                                                                                           |
| `/ip/ipsec/peer`     | Repeat the disabled IKEv2 peer's name, address with prefix, any local address, profile and `passive` setting. Include `disabled=true` and `send-initial-contact`. Specify the current initiator port or `0` for the default. Omit port for responders. Replace any static PPK via `ppk_secret`.                                                                                                       |
| `/ip/ipsec/policy`   | Repeat `disabled=true`, `template`, both address prefixes and protocol. For templates repeat group and proposal. For a discard or encrypt rule repeat action and both ports. For encryption also repeat the disabled peer, proposal, level, tunnel switch and IPsec protocols. RouterOS derives the SA endpoints.                                                                                     |
| `/ip/ipsec/identity` | Repeat the disabled peer, `disabled=true`, authentication method, local and remote IDs, matching mode, policy generation, mode config, template group and any `notrack-chain`. For PSK replace `ipsec_secret`. For password-based EAP repeat username, methods and remote certificate and replace `ipsec_password`. For digital signatures repeat both certificates. RSA key references are excluded. |
| `/interface/xfrm`    | Repeat the disabled interface name with `disabled=true` and a numeric MTU.                                                                                                                                                                                                                                                                                                                            |

CHR 7.26rc4 dropped the peer address and port and changed an initiator to a responder on reset. It also replaced both policy prefixes with `::/0`. Review the additional `set` in the preview. It restores those selectors on the same row. If verification fails, inspect the disabled row before retrying. Confirm negotiation, policy order and packet handling separately before using the configuration.

## Set tunnel MTU and timers

For GRE, IPIP, EoIP, their IPv6 variants and 6to4, set `mtu` to `"auto"` or 68–65536 bytes. RouterOS can report automatic MTU as zero in `get`. Check the effective MTU on the path before enabling the tunnel.

Use whole seconds from 1 to 4294967295 for `keepalive`. For example, `"10s,3"` sets the interval and retry count. On edit, `"10s"` retains the previous retry count. Reset uses ten retries when you omit the count. The tools reject fractional seconds and counts outside 1–2147483 because RouterOS can truncate or cap them.

Both EoIP variants also use whole seconds for `arp_timeout`, `loop_protect_send_interval` and `loop_protect_disable_time`. Use `"auto"` to restore automatic ARP timeout. The send interval must be at least one second. The disable time can be zero.

## Change tunnel IPsec settings

Use a trusted client and keep the tunnel disabled while changing its security settings. On new IPv4 GRE, IPIP and EoIP tunnels, supplying `ipsec_secret` disables FastPath. For an existing tunnel with FastPath on, include `allow_fast_path=false` to disable it explicitly. An explicit `allow_fast_path=true` conflicts with the key. On all seven tunnel types the creation and update tools check for a stored key without returning it. A presence check cannot confirm peer authentication.

To remove the local key, use `edit_routeros_item` with the exact menu and ID of a stopped, disabled static tunnel.

```json
{
  "menu": "/interface/gre",
  "id": "*5",
  "unset": ["ipsec-secret"],
  "confirm_target": "/interface/gre *5 ipsec-secret",
  "reason": "Remove the retired key from the offline lab tunnel"
}
```

With `update_gre_tunnel`, `update_ipip_tunnel` or `update_eoip_tunnel`, supply the exact name and `unset=["ipsec-secret"]` alone. For `update_ipv6_tunnel`, also supply `type` as `gre6`, `ipipv6`, `eoipv6` or `6to4`. Both key spellings (`ipsec-secret` and `ipsec_secret`) work on these named tools. Removing the key can leave traffic unprotected. Verify the IPsec policy before enabling the tunnel.

## Reset a disabled GRE, IPIP, EoIP or 6to4 interface

The tunnel ID range depends on the transport. Use 0..4095 for [EoIP over IPv6](https://manual.mikrotik.com/docs/cli-reference/interface/eoipv6/) and 0..65535 for [EoIP over IPv4](https://manual.mikrotik.com/docs/cli-reference/interface/eoip/).

Use `reset_routeros_properties` with the exact `/interface/gre`, `gre6`, `ipip`, `ipipv6`, `eoip`, `eoipv6` or `6to4` menu and the stable row `id`. Repeat `disabled=true`, `name` and both current unicast IP addresses in `local-address` and `remote-address`. Use IPv4 for 6to4. Repeat `mac-address` and `tunnel-id` for either EoIP variant. Include any settings you need to retain. A keepalive period without a retry count uses ten retries on reset.

For IPv4 GRE, IPIP and EoIP with IPsec, set `allow-fast-path=false` and send a replacement `ipsec_secret` separately over a trusted connection. Omitting the key only works on a row without one. CHR 7.26rc4 rejects keys during reset on GRE6, IPIPv6, EoIPv6 and 6to4. The tool skips protected rows on those menus and excludes GRE6 `dscp` because the router accepts the value without confirming it.

Review the masked preview and resubmit the same inputs with `confirm_target`. Check the IPsec peer, policy and other omitted settings before enabling separately. Verification checks the saved configuration only.

## Stage a disabled serial service

Use `stage_routeros_service` for [remote serial access](https://manual.mikrotik.com/docs/cli-reference/port/remote-access/). Choose one peer and an unused IP port from 1 to 65535. Supply either `ip_port` or its alias `tcp_port`. The tool defaults to `tcp-server` (`raw` on older versions). Specify `rfc2217` for serial control.

```json
{
  "confirm_menu": "/port/remote-access",
  "request": {
    "menu": "/port/remote-access",
    "port": "serial0",
    "channel": 0,
    "local_address": "192.0.2.1",
    "client": "192.0.2.2",
    "ip_port": 5501,
    "protocol": "rfc2217"
  }
}
```

RouterOS 6.49.18 discards the local binding. On version 6, use `local_address="unbound"` only if you accept that exposure and have checked firewall restrictions. Versions 6.49.18 and 7.17.2 use IPv4, `tcp-port` and `allowed-addresses`. IPv6, comments, `udp` and `tcp-client` require the newer `ip-port` and `remote-addresses` syntax. For `tcp-client`, include `remote_port`.

By default, even with `copy_from`, the new row has logging off. To prepare logging, set `request.log_file` to an unused relative path such as `serial/port1.log` and include `request.confirm_serial_logging=true`. The parent directory must exist. The tool checks for existing files and other serial rows using that destination. This check does not reserve the path.

For `edit_routeros_item` and `reset_routeros_properties`, use `properties["log-file"]` and top-level `confirm_serial_logging=true`. Choose a new `.log` or `.txt` file, or send an empty string without confirmation to clear the destination. The row stays disabled. Serial traffic may contain credentials. Review file permissions, available space and retention before enabling the service separately.

## Reset a file sync, remote serial or Netinstall rule

Select a disabled row by its stable `id` and supply `disabled=true` in `properties`. Use `reset_routeros_properties` with the menu alone to see the fields. Repeat all fields except the optional comment and the Netinstall range exception below. Check the preview and resubmit identical inputs with `confirm_target`. An omitted comment can disappear.

- For [file sync](https://manual.mikrotik.com/docs/cli-reference/file/sync/), repeat the local and remote paths, transfer direction, user and complete ordered list of peer IP addresses. Supply the replacement password in top-level `sync_password`. A partial reset on CHR 7.26rc4 cleared both paths and the password and selected the admin user. Review which side will receive data before enabling the rule.
- For [remote serial access](https://manual.mikrotik.com/docs/cli-reference/port/remote-access/), repeat the serial port, channel, protocol, IP port, local address and single peer. Use `host@port` for `tcp-client` and a host address for `tcp-server`, `rfc2217` or `udp`. Clear `log-file` or [approve a new destination](#stage-a-disabled-serial-service). CHR 7.26rc4 discarded the IPv6 local binding during reset, so the preview includes a second `set` on that row. Verify firewall restrictions and physical port availability before enabling.
- For [Netinstall](https://manual.mikrotik.com/docs/getting-started/installation-and-upgrade/netinstall/netinstall-package/), repeat the interface and target MAC. Supply every switch, the reboot action, version, extra packages and all file fields. Empty strings clear files or extra packages. An empty version selects the update channel. Omit `ip-range` only if already using link-local addressing. To switch to link-local, first use `edit_routeros_item` with `unset=["ip-range"]`.
- Check the Netinstall scripts and packages before using `confirm_files=true`. The tool checks file names and presence only. Scripts require `keep-old-configuration=false`. A custom configuration script cannot be combined with applying the default configuration. Check `install-once`, `wait`, Etherboot and FlashFig before enabling the rule. A later installation can erase files and replace device settings.

## Reset SMTP, SMS or RoMON

Send the menu and `properties` to `reset_routeros_properties`. Pass credentials separately, review the masked command and resubmit the same inputs with `confirm_target`. These checks verify saved settings only. They do not send mail or text messages, test a SIM or connect to a peer.

- For [SMTP](https://manual.mikrotik.com/docs/system-information-and-utilities/e-mail/), supply the server address or hostname, port, `from`, VRF and `user`. Use `tls=yes` for implicit TLS (usually 465) or `tls=starttls` for STARTTLS (usually 587), `certificate-verification=yes` and an explicit `tls-version` of at least 1.2. Supply the replacement password in `secret`. Use an empty username without a password only for an anonymous relay with no stored password. CHR 7.26rc4 can replace a hostname with `0.0.0.0` during reset, so the preview includes a second `set` for hostnames.
- For [SMS](https://manual.mikrotik.com/docs/mobile-networking/sms/), turn reception off first. Specify `receive-enabled=false`, the port (or `none`), channel, `sms-storage`, `polling` and `remove-sent-sms-after-send`. Supply a nonempty `allowed-number` list with country codes. Repeat the current ordered list if one exists. Put the command password in `secret`. Always replace a stored PIN explicitly via `sim_pin`. An incorrect PIN can lock the SIM. CHR 7.26rc4 sometimes resets an unchanged port to `none`. The preview reapplies a named port together with its allowed numbers. For partial edits, `update_sms_settings` preserves the number list on the device unless you explicitly supply `allowed_number`. An empty string removes sender restrictions.
- Disable RoMON before resetting the service or a [port](https://manual.mikrotik.com/docs/cli-reference/tool/romon/port/). Pass ordered, comma-separated secrets without empty entries in `secret`. For `/tool/romon` use `enabled=false` and `properties.id` (a unicast MAC or `00:00:00:00:00:00` for automatic selection). For `/tool/romon/port` select a disabled custom static entry by its stable top-level `id`. Repeat its interface and specify `disabled=true`, `forbid` and `cost`. Check the wildcard port rule before enabling RoMON.

## Reset an NTP key, package source or SNMP community

Use `reset_routeros_properties` with the menu and stable `id`. Supply credentials at the top level over a trusted connection. Keep them out of `properties`, comments and the reason. Inspect the preview and resubmit the same inputs with `confirm_target`. A change to stored credentials invalidates the preview.

- For an [NTP key](https://manual.mikrotik.com/docs/cli-reference/system/ntp/key/), repeat `key-id` in `properties` and supply the replacement key in `secret`. Remove local client and server references first, including disabled client entries. Coordinate changes with external peers. Omit `comment` or send an empty string. CHR 7.26rc4 accepts nonempty comments without storing them.
- For a [local package source](https://manual.mikrotik.com/docs/cli-reference/system/package/local-update/update-package-source/), repeat the current unicast IPv4 or IPv6 `address` and `user`. Supply the replacement password in `secret`. Verification reads the stored configuration only. It does not contact the server or download packages.
- For an [SNMP community](https://manual.mikrotik.com/docs/cli-reference/snmp/community/), turn off SNMP and select a disabled custom private read-only SNMPv3 row. Pass its current name in `secret` and distinct new passwords in `authentication_password` and `encryption_password`. Repeat `security=private`, `disabled=true`, `read-access=true`, `write-access=false` and both current protocols. Repeat one manager in `addresses` with `/32` or `/128` and the complete ordered `denied-oids` list separated by commas. Use an empty string only for an empty list. Check manager credentials and restrictions before enabling the row and SNMP.

## Reset a schedule or traffic monitor

Use `list_schedulers` with `exact_name` or `name_filter`. Set `count_only=true` to count matches or `show_ids=true` for stable IDs. The listing omits event scripts. Use `read_routeros_table` for traffic monitor IDs.

For `reset_routeros_properties`, disable the row first. Supply the menu, stable ID and replacement properties including the current `name` and `disabled=true`. Inspect the preview and repeat with `confirm_target`. An omitted `on-event` clears the binding. To replace it, supply a reviewed saved script name and top-level `confirm_scripts=true`. The script must have permission checks enabled and fit within the event's policies.

- For [Scheduler](https://manual.mikrotik.com/docs/system-information-and-utilities/scheduler/), specify `policy`, `interval` and `start-time`. Include `start-date` for a wall-clock time and omit it for `startup`. Omit `days` to run continuously across midnight. Setting weekdays requires an interval below one day. Reset can retain the comment and does not clear the run counter.
- For `/tool/traffic-monitor`, repeat the current interface and specify `traffic`, `trigger` and `threshold` in bits per second. Review `trigger=always` carefully before enabling. It runs the event on every poll.

For a single change, `update_scheduler` and `update_traffic_monitor` accept `on_event=""` to clear the event. The traffic monitor also accepts `unset=["on-event","comment"]`.

## Reset MQTT and Modbus rows

Use `reset_routeros_properties` with the menu and stable row ID. Preview the replacement properties, then repeat with the returned `confirm_target`. Recheck settings before connecting or enabling.

- For [MQTT brokers](https://manual.mikrotik.com/docs/cli-reference/iot/mqtt/brokers/), disconnect and disable auto-connect first. Repeat the name, address, port and existing client ID. Include `auto-connect=false`, `ssl=true` and the client certificate or `none`. Use a TLS port configured on the broker. Enabling TLS does not change the port. Supply the username and replace any password using top-level `secret`. Repeat the will topic with the payload in top-level `will_message`. CHR 7.26rc4 kept omitted credentials but cleared the last will. Include keep-alive, script concurrency, will QoS and retain settings if needed.
- For [MQTT subscriptions](https://manual.mikrotik.com/docs/internet-of-things/mqtt/), repeat the broker and exact topic with explicit `qos` while disconnected with auto-connect off. Omission clears `on-message`. To bind a reviewed saved script, enable TLS, provide the script name and set `confirm_scripts=true`. The stored command runs the named script without forwarding the inline message variables. Reconnecting can activate all saved subscriptions.
- For [Modbus security rules](https://manual.mikrotik.com/docs/internet-of-things/modbus/), select a disabled rule and supply `disabled=true`, its existing `ip-range` and comma-separated `allowed-function-codes` from 1 to 127. Use a single IPv4 address, an ordered range or a CIDR with its network address. RouterOS sorts and deduplicates codes. CHR 7.26rc4 ignored nonempty comments, so the tools refuse those writes on that version.

## Reset a Netwatch probe

On RouterOS 6 use `add_netwatch` or `update_netwatch` with an IP address. Omit
`type` or use `simple`. The interval is 1 to 4294967295 whole seconds and timeout
is 0 to 4294967295 whole milliseconds. CHR 6.49.18 stored `1s500ms` as a
one-second interval and `4294968s` as a 704ms timeout. The tools reject both
lossy conversions. Clear `up-script`, `down-script` or `comment` with `unset`.
Set timers explicitly. RouterOS 6 has no Netwatch reset command.

On RouterOS 7 specify `type=tcp-conn`, `http-get` or `https-get` when setting
a port. On 7.26 and later, `get_netwatch` and `read_routeros_table` can show
`http-host` and `sni`. The tools compare `http-path` on the router so query
parameters stay out of public readback. Keep secrets out of the request path.

For automatic actions, supply reviewed saved script names with
`confirm_scripts=true`. Netwatch runs them with a limited set of permissions.
An ordinary add also accepts inline RouterOS commands in `up_script` and
`down_script`. A copy clears omitted scripts and requires a disabled target.

For [ICMP probes](https://manual.mikrotik.com/docs/diagnostics-monitoring-and-troubleshooting/netwatch/), CHR 7.17.2 accepts packet sizes of 54 to 1400 bytes and lacks both early detection fields. CHR 7.25.3 and 7.26rc4 accept 50 to 65535 bytes. Use `packet_size` on add and update, or `packet-size` in reset properties. The tools cap `packet_count` at 1000 on every version.

Use `update_netwatch` for individual changes. A failure threshold is an integer from 1 to 4294967295. To remove an explicit threshold, pass `thr-fail-count` in `unset`. DNS resolution thresholds accept whole microseconds from 0 to 4294967295. CHR 7.26rc4 stores `100ns` as zero, so the tools reject that input.

For a full reset, disable the probe and read it with `get_netwatch`. Preview `reset_routeros_properties` with `menu="/tool/netwatch"`, its stable `id` and the current `host`, `type`, `disabled=true` and existing `name` in `properties`. Omit the name only if absent. For HTTPS include `check-certificate=true` and the certificate name or `none`.

Repeat thresholds and other overrides you need. Reset clears omitted event scripts. Bind a reviewed saved script with `up-script`, `down-script` or `test-script` and top-level `confirm_scripts=true`. Only scripts with permission checks enabled and policies limited to read, write, test and reboot are accepted. Review the preview and repeat it with `confirm_target`. The tool checks the requested settings and all three bindings. Inspect the effective defaults and any retained comment before enabling the probe.

## Reset SOCKS and reverse proxy records

Use `reset_routeros_properties` with `menu`, the stable `id` and `properties`. Only disabled rows are eligible. Include `disabled=true`, review the preview and resubmit the same inputs with `confirm_target`. Check the saved policy before enabling the row.

| Menu                | Required inputs and checks                                                                                                                                                                                                                                       |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/ip/socks/access`  | Specify `action` and repeat every condition to retain. A direct reset on CHR 7.26rc4 changed `deny` to `allow` and removed all filters. Rules use the first match. Check the final deny rule because unmatched requests are allowed.                             |
| `/ip/socks/users`   | Select a user without active connections. Repeat `name`, specify `only-one` and `rate-limit`, and supply a new password separately in `secret`. A direct reset cleared the password but retained the rate.                                                       |
| `/ip/socksify`      | Repeat the static service's `name`, local `port`, `socks5-server` and `socks5-port`. Replace both credentials in `socks5_user` and `socks5_password` if either is configured. Use a trusted client and transport. RouterOS detail output can reveal both values. |
| `/ip/reverse-proxy` | Repeat the static rule's `sni`, `ip-address`, `port` and `vrf`. Specify `certificate` explicitly. The value `none` uses the service certificate. Verify TLS separately. The backend receives plain HTTP even on port 443.                                        |

For a SOCKS account use whole rates such as `64000` or `1M/512k`. Each direction must fit in 0..4294967288 bits per second and be divisible by 8. Zero clears the limit. On CHR 7.26rc4, `536420` became `536416` and `4294968k` became `704`. The tools reject these values before writing and compare the saved rate in RouterOS units.

Access rules accept individual ports or ranges from 0 to 65535, IPv4 ranges, IPv4 or IPv6 prefixes and destination domains. A leading `!` inverts a condition. Domain rules match requests made by name. SOCKSify requests destinations by IP.

On 7.26rc4 an IPv4 override on an existing IPv6 reverse proxy rule or a copy silently retained the IPv6 backend. For an IPv4 destination, create a separate disabled rule with a distinct SNI and verify the backend before enabling it.

## Control access to RouterOS graphs

[Graphing](https://manual.mikrotik.com/docs/cli-reference/tool/graphing/) pages need no login. Set `allow_address` on new rules. The default `0.0.0.0/0` allows all IPv4 clients. On [queue rules](https://manual.mikrotik.com/docs/cli-reference/tool/graphing/queue/), set `allow_target=false` to exclude queue targets from this rule unless they match the prefix. Check other rules too. Any matching rule grants access.

Use a host or a network prefix without host bits. On CHR 6.49.18, 7.17.2, 7.25.3 and 7.26rc4, even `0.0.0.0/32` and `::/0` were stored as `0.0.0.0/0`. The tools reject those inputs. These builds also discarded graph comments. Use the complete queue or interface name, or explicitly select `all`. Use `list_graphing` for stable IDs. On RouterOS 7, create a new rule to change the target.

For a reset, supply `allow-address`, `store-on-disk` and `disabled`. Repeat the current `interface` or both `simple-queue` and `allow-target` where applicable. On all three RouterOS 7 builds, a native IPv6 reset silently restored unrestricted IPv4 access. For IPv6, specify `disabled=true`. The preview stages the disabled rule with `127.0.0.1/32` and applies the IPv6 prefix to the same ID with a second command. An interruption can leave the first change in place. Check the prefix before enabling the rule.

Set `page-refresh` in seconds from 0 to 86400, or use `never`. Zero reads back as `never`. The `store-every` choices are `5min`, `hour` and `24hours`. For [IP packing](https://manual.mikrotik.com/docs/cli-reference/ip/packing/), reset with the complete interface name and explicit `disabled` state. On CHR the virtual Ethernet interface accepted packing, while a bridge rejected it. Omitted packing modes reset to `simple` and the aggregate size to 1500.

## Reset file access and DLNA sharing

Use `update_media_settings` with `thumbnails` for [DLNA cover filenames](https://manual.mikrotik.com/docs/cli-reference/ip/media/settings/), for example `Cover.jpg,Folder.jpg`. An empty string clears the list. RouterOS 7.17.2, 7.25.3 and 7.26rc4 expose only this global field. Use `update_media_share` with the share ID for `interface` and `disabled`.

For `reset_routeros_properties`, select a disabled static row by `menu` and `id`. Include `disabled=true` in `properties`. Review the command, then repeat the same request with `confirm_target`. Check client access before enabling the result.

| Menu             | Include in the request                                                                                                                                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/ip/smb/shares` | Repeat the current `name` and `directory`. Specify `read-only`, `require-encryption`, `valid-users` and `invalid-users`. An empty `valid-users` allows all SMB users except those explicitly denied.                                  |
| `/ip/smb/users`  | Repeat the current `name`. Specify `read-only` and provide the replacement password separately in `secret` over a trusted connection. Default SMB rows are excluded.                                                                  |
| `/ip/media`      | Repeat `path` and `interface`. Specify `allowed-ip` or `allowed-hostname`. A host name is matched against the DHCP lease on this router. An empty name and `0.0.0.0` together remove client restrictions.                             |
| `/ip/tftp`       | Repeat `req-filename` and `real-filename`. Specify `ip-addresses`, `allow`, `read-only`, `allow-overwrite` and `allow-rollover`. Use `none` or `pipelining` for `reading-window-size`. Check the first matching rule before enabling. |

On CHR 7.26rc4, a direct SMB user reset without access settings cleared the password and turned off read-only access. A direct TFTP reset cleared both filename fields and the client list and changed a deny rule to allow. Empty request and address filters match every request and client. Use a selective edit to retain other settings.

Media copies start disabled. To change the client restriction with `update_media_share`, send `allowed_ip` with `unset=["allowed-hostname"]` or `allowed_hostname` with `unset=["allowed-ip"]`. The tool writes explicit clear values because this menu rejects CLI `unset`. To list TFTP clients, combine IPv4 addresses, ranges or subnets and IPv6 addresses or prefixes, for example `192.0.2.0/24,198.51.100.2-198.51.100.6,2001:db8::/64`. RouterOS lists IPv6 entries first.

## Reset HotSpot settings

Use `reset_routeros_properties` with the exact menu, stable `id` and `properties`. Review omitted settings, then resubmit the same inputs with the returned `confirm_target`. Reset can remove limits, hooks and match conditions. Use a selective edit to keep unspecified settings.

| Menu under `/ip/hotspot`               | Required scope and settings                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Server                                 | Repeat `name`, `interface`, `profile` and `disabled=true` on a disabled server. Check the address pool before enabling.                                                                                                                                                                                                                                                              |
| `ip-binding`                           | Repeat the disabled row's server and existing address and/or MAC. Supply `disabled=true` and the intended `type`.                                                                                                                                                                                                                                                                    |
| `walled-garden` and `walled-garden/ip` | Repeat the server if set. Supply `disabled=true`, `action` and every condition to keep. A rule without conditions can match all guests.                                                                                                                                                                                                                                              |
| `profile`                              | Use an unassigned custom server profile. Repeat its name and specify `login-by`, `use-radius` and `install-hotspot-queue`. Enable the queue for a rate limit and RADIUS for its options. Include the login method for each trial, cookie, HTTPS or MAC setting. Supply the MAC password separately in `secret` for `mac-as-username`. Check the HTTPS certificate before assignment. |
| `user/profile`                         | Repeat the name of a custom profile with no local user or trial references. Check external RADIUS assignments separately. Specify `add-mac-cookie=true` for a cookie timeout and `transparent-proxy=true` for status or advertisement settings. Use reviewed saved script names and `confirm_scripts=true` for login and logout hooks. Omitted hooks clear.                          |
| `user`                                 | Repeat `name`, `server`, `profile` and `disabled=true` on a disabled static account without active sessions. Supply a replacement password in `secret`. Replace any existing OTP key in `hotspot_otp_secret` using Base32. Check routes, address bindings and limits before enabling.                                                                                                |

Use a trusted client and transport. A reset may erase a stored MAC password hidden by the current login method. The tool checks the supplied credentials on the router and verifies requested settings after the write. If verification fails, inspect the row before retrying.

In the IP garden choose one of `dst-address` and `dst-host`. When copying a host rule to an address rule, supply `dst-host=""` to clear the inherited name. When editing in the reverse direction, include `unset=["dst-address"]`. A [destination port](https://manual.mikrotik.com/docs/cli-reference/ip/hotspot/walled-garden/ip/) requires a positive match for TCP, UDP, UDP-Lite, DCCP or SCTP. An edit or copy inherits the existing port, including zero and inverted ranges. On a disabled rule, use `properties={"protocol":"icmp"}` with `unset=["dst-port"]` to switch to ICMP. Use `unset=["dst-port","protocol"]` to remove both conditions. Review the broader match before enabling. For a copy with a different protocol that cannot use ports, choose a source without a port.

On [HTTP rules](https://manual.mikrotik.com/docs/cli-reference/ip/hotspot/walled-garden/), a standalone zero clears the port on RouterOS. Use `unset=["dst-port"]` explicitly. The HTTP rule's `dst-address` is read-only. Choose the IP rule menu to edit a destination address.

For users and vouchers, specify uptime in whole seconds up to `4294967295s`. Both `1h30m` and `01:30:00` work. Send large byte limits as decimal strings to preserve the exact count.

## Redeem one guest voucher

Only sign in a consenting guest with one known, issued voucher. For a local HotSpot batch from `generate_hotspot_vouchers`, supply its code in `voucher_password` and repeat the IP and MAC in `confirm_guest`. Omit `domain` and `voucher_user`. A [domain login](https://manual.mikrotik.com/docs/cli-reference/ip/hotspot/active/login/) with a local HotSpot code was rejected on CHR 7.26rc4.

For an existing [User Manager](https://manual.mikrotik.com/docs/cli-reference/user-manager/user/) voucher on the same router, use the following settings.

- Set the account comment to `voucher-batch: hotel` for batch `hotel`. Bind `caller-id` to the guest MAC with uppercase colon-separated octets. Use a distinct random alphanumeric password of 16 to 32 characters. Keep it out of the reason.
- Register the local router at `127.0.0.1` in User Manager. Use one active HotSpot RADIUS server on UDP at that address with the User Manager authentication port, the requested domain and an automatic or loopback source address. The [HotSpot profile](https://manual.mikrotik.com/docs/cli-reference/ip/hotspot/profile/) must use RADIUS, split user domains, leave the default domain empty and send the same MAC format.
- Pass the account name in `voucher_user`, the password in `voucher_password` and the domain separately. For example, confirm `192.0.2.3 02:11:22:33:44:55 guest.test` for domain `guest.test`. The tool checks the waiting host and account before sending one request. It verifies the active user, address, MAC, domain, RADIUS flag and login method. Never retry a failed or uncertain login automatically.

## Reset Kid Control and Web Proxy rules

Use `reset_routeros_properties` with a disabled row. Preview the exact `menu`, `id` and `properties` first. Review the omissions and repeat the same request with the returned `confirm_target`. Changes to the saved policy invalidate the preview. The write checks the row and its disabled state again. Verify the effect on clients separately before enabling it.

For `/ip/kid-control`, keep the current `name` and set `disabled=true`. On CHR 7.26rc4 omitted weekdays restored default access hours, an explicit empty day removed access for that day and a pause survived reset. The following example changes only Monday and Sunday access explicitly. Other days revert to their defaults.

```json
{
  "menu": "/ip/kid-control",
  "id": "*A",
  "properties": {
    "name": "Study",
    "disabled": true,
    "mon": "07:30-09:00,15h-18h",
    "tur-mon": "16h-17h",
    "sun": "",
    "rate-limit": "5M/2M"
  }
}
```

Use whole minutes and split overnight periods at midnight. A `tur-` interval removes the rate limit during allowed time. It cannot grant access. To clear a limit, use an empty `rate-limit`. For a single adjustment use `edit_routeros_item`.

For `/ip/kid-control/device`, add a new device with a unicast `mac-address` and the exact profile name in `user`. A reset requires a static disabled device, its existing name, MAC and user, and `disabled=true`. Omitting the assignment in a direct CLI reset can leave an all-zero MAC and an empty profile.

For `/ip/proxy/access`, `/ip/proxy/cache` and `/ip/proxy/direct`, specify `disabled=true`, `action` and every condition to retain. Omitted conditions can turn a narrow match into a catch-all. Use `unset` on an edit to remove filters. A standalone zero in a port list can disappear silently. Prefix a method or port list with `!` to invert the match.

For access rules, explicitly supply `action-data` when selecting `redirect` or `url-append`. A previous URL can resurface when changing back from `deny`. The dedicated `add_web_proxy_access_rule` uses `action_data`, `dst_host`, `dst_port`, `local_port`, `path`, `method` and `disabled`. Use `copy_from` with a stable source ID and `place_before` to control rule order.

## Reset stopped containers and disabled list entries

Use `update_container` for ordinary changes. On CHR 7.26rc4 even a comment or an unset operation could switch the restart policy to `always` when `restart-interval` was positive. The update, comment and unset tools now preserve the existing policy unless you explicitly change it. Use whole seconds for `stop_time` and `restart_interval`. Healthcheck timers accept whole milliseconds with a one-second minimum except for `healthcheck_start_period`, which can be zero. Nonzero memory limits start at 1 MiB. The tools send `1.5M` as 1572864 bytes to avoid truncation.

To clear selected [container overrides](https://manual.mikrotik.com/docs/cli-reference/container/), stop the container and inspect the image defaults first. Clearing `user` can restore root. Removing `cmd`, `entrypoint`, `shell` or `healthcheck-cmd` can change what runs on the next start. Use `edit_routeros_item` with the exact ID and only the overrides you intend to remove.

```json
{
  "menu": "/container",
  "id": "*A",
  "confirm_target": "/container *A",
  "unset": ["healthcheck-cmd", "healthcheck-timeout"],
  "reason": "Restore the image health check on the stopped container"
}
```

The tool checks the stopped row, cleared overrides and unchanged restart policy on the router. It keeps command text out of the reply. Clearing DNS writes an empty list. On CHR 7.25.3 and 7.26rc4, native `!dns` let an unrelated later edit restore the previous servers. A successful result does not verify the inherited command or the application's health.

Choose `root_dir` and `layer_dir` when creating a container. On CHR 7.25.3 and 7.26rc4, setting a new path on an extracted image could return success while leaving its location unchanged. Both versions rejected `unset layer-dir`. The update tool rejects path changes before applying any other settings. Reset requires the original paths.

**Back up the image, configuration and persistent data before a reset.** On CHR 7.26rc4, `/container reset` cleared the image ID, tag, OS and architecture even when the image source stayed the same. The tool checks the original ID, the stopped state, the image configuration and layers, and the specified settings. A successful check does not establish that the image will start. Inspect the result before starting or pulling. Omitted settings such as resource limits can revert to defaults.

For `reset_routeros_properties`, first inspect the menu and existing row. Preview with the exact ID and current paths. A local archive example follows.

```json
{
  "menu": "/container",
  "id": "*A",
  "confirm_image_metadata_loss": true,
  "properties": {
    "name": "worker",
    "interface": "veth-worker",
    "file": "worker.tar",
    "root-dir": "/disk1/worker",
    "layer-dir": "",
    "privileged": false,
    "start-on-boot": false,
    "restart-policy": "no",
    "check-certificate": true
  }
}
```

Use an empty `layer-dir` only when unset. For a registry source repeat `remote-image` and set `ignore-remote-image-change=true`. Keep any existing archive as well. The container must be static, stopped, unprivileged, without devices, autostart or automatic restart. Preserve any `user`, `envlists` and `mountlists`. Repeat existing inline overrides separately through `env_secret`, `mount_secret`, `cmd_secret`, `entrypoint_secret`, `healthcheck_secret` and `shell_secret`. Omit absent overrides. Review the redacted preview and repeat the same request with its `confirm_target`.

For `/container/envs` and `/container/mounts`, select a disabled row and repeat `list` and `disabled=true`. For an environment variable repeat `key` and supply the replacement in `env_secret` outside `properties`. An empty string explicitly clears it. For a mount repeat `src` and `dst` and specify `mode` explicitly. Omitting the mode in RouterOS can restore write access. Check every consumer before re-enabling a shared entry. Older versions with `name` in place of `list` or without `disabled` cannot use these resets.

## Switch or migrate a User Manager database

A system backup excludes the [User Manager database](https://manual.mikrotik.com/docs/cli-reference/user-manager/database/). Use `save_user_manager_database` first and verify a separate copy of the sensitive `.umb` file. Schedule downtime, stop User Manager and disable payments. Switching folders can select different users, RADIUS settings and payment settings.

For `/user-manager/database`, specify `properties` with an explicit `db-path` such as `/user-manager5` or `disk1/Branch Office`. Use `configure_routeros_settings` with `confirm_menu`, or preview `reset_routeros_properties` and repeat its `confirm_target`. Both writes require `backup_verified=true`. The path selects a database. It does not copy the existing records. Check the active path, service status, accounts, RADIUS ports and advanced settings immediately after the switch.

To [migrate a v6 database](https://manual.mikrotik.com/docs/cli-reference/user-manager/database/migrate-legacy-db/), preview `transfer_routeros_database` with `action="/user-manager/database/migrate-legacy-db"` and the source directory in `path`. The default `overwrite=false` stops if the current database already contains data. **Setting `overwrite=true` deletes current data before migration.** For replacement, supply the detected `found-legacy-db-path` from `read_routeros_settings`. Verify the destination and an independent backup, then repeat the request with `backup_verified=true` and the preview's `confirm_target`. Check the migrated records before restarting service. If the result is uncertain, inspect both databases before retrying.

## Reset User Manager entries

Use `reset_routeros_properties` in a maintenance window with User Manager disabled. The tool checks the service state at preview, execution and readback. It never stops the service itself. Disabling User Manager can interrupt authentication. Check all dependent subscribers before enabling it again.

Preview a [profile](https://manual.mikrotik.com/docs/cli-reference/user-manager/profile/) by substituting the actual stable row ID, profile name and customer-facing name. Enter the displayed price. RouterOS reports it in hundredths when the tool verifies the stored value.

```json
{
  "menu": "/user-manager/profile",
  "id": "*A",
  "properties": {
    "name": "weekly",
    "name-for-users": "Weekly plan",
    "price": "12.30",
    "validity": "7d",
    "starts-when": "first-auth",
    "override-shared-users": "off"
  },
  "reason": "Restore the reviewed weekly plan before reopening the service"
}
```

Inspect the command, then repeat the same request with the returned `confirm_target`. Omitted settings can return to defaults, including unlimited quotas.

- [Limitations](https://manual.mikrotik.com/docs/cli-reference/user-manager/limitation/) require the current name. RX is the user's upload rate and TX is the download rate. `1.5M` means 1,500,000 bits per second for rates or 1,500,000 bytes for quotas. Quote byte counts above the JavaScript safe integer range. Use whole seconds for uptime, burst timers and custom counter intervals.
- [Schedules](https://manual.mikrotik.com/docs/cli-reference/user-manager/profile-limitation/) require the current `profile` and `limitation` plus `from-time`, `till-time` and `weekdays`. The router can reorder days.
- [Custom attributes](https://manual.mikrotik.com/docs/cli-reference/user-manager/attribute/) require the current name, vendor ID and type ID plus `value-type` and `packet-types`. Built-in attributes and groups are excluded.
- [Groups](https://manual.mikrotik.com/docs/cli-reference/user-manager/user/group/) require the current name, `allowed-auth-methods` and `offered-eap-methods`. Repeat existing attributes. On creation and reset, legacy `outer-auths` and `inner-auths` are translated to the current pair. Do not mix the two forms.
- [RADIUS clients](https://manual.mikrotik.com/docs/cli-reference/user-manager/router/) require `disabled=true`, the current name, address and protocol, and a replacement shared key through the top-level `secret` input.
- [Users](https://manual.mikrotik.com/docs/cli-reference/user-manager/user/) require `disabled=true`, the current name and group, `shared-users` and a replacement password through `secret`. Include configured `caller-id` and `attributes`. Replace any existing OTP key through `otp_secret` in uppercase unpadded Base32.

Use a trusted MCP client for credentials. Keep them out of `properties`, comments and reasons. A successful reset verifies saved values. Test subscriber access separately after maintenance.

## Clear a routing authentication key

Coordinate authentication changes with the peer. Use a disabled static row and remove only the local key. For `edit_routeros_item`, append the field name to the menu and stable ID in `confirm_target`.

```json
{
  "menu": "/routing/ospf/interface-template",
  "id": "*A",
  "unset": ["auth-key"],
  "confirm_target": "/routing/ospf/interface-template *A auth-key",
  "reason": "Remove a retired key from the offline lab template"
}
```

- OSPF interfaces and interface templates use `auth-key`. The authentication method and key ID can remain set.
- RIP interface templates use `password`. An existing `key-chain` stays in place.
- BGP connections use `tcp-md5-key`. On RouterOS v7, `update_bgp_connection` also accepts the exact connection name and `unset=["tcp-md5-key"]` without other changes.
- LDP instances use `tcp-md5-key` on RouterOS 7.26 or later. For a static neighbor use `manage_ldp_neighbor` with `action="set"`, its stable `id`, `confirm=true` and only `tcp-md5-key` in `unset`. The instance key can still apply.

The router checks that the local field is absent. Verify the effective authentication settings before enabling a row.

## Configure MPLS interfaces and label allocation

Use `list_mpls_interfaces` or `list_mpls_ldp` for current row IDs. Supply an exact interface name or ID when adding an [MPLS interface](https://manual.mikrotik.com/docs/cli-reference/mpls/interface/) or an LDP interface. RouterOS 7 also accepts interface lists. Use `edit_routeros_item` for partial changes.

- `add_mpls_interface` accepts an MTU of 512 through 65535 bytes including labels. For example, `1.5k` saves 1500. A new row uses 1508 unless supplied, while a copy inherits its source MTU.
- `remove_mpls_interface` accepts either `id` or a unique exact `interface`. Multiple entries can use the same interface. Use the row ID when names repeat. The tool excludes built-in entries and verifies that the selected row disappeared.
- On RouterOS 7 a bare reset of either interface table kept the interface, disabled state and comment, and cleared optional overrides. Repeat any MTU, input flag, timers, address families, neighbor policy and transports you need. Check the effective forwarding and neighbor state separately.
- On RouterOS 6.49.18 omit `input`, `afi` and `place_before`. Use individual edits. Interface reset and unset are unavailable.

Use `update_mpls_settings` for the [global settings](https://manual.mikrotik.com/docs/cli-reference/mpls/settings/). Set `dynamic_label_range` to an inclusive range within 16..1048575, for example `1024-8191`. The smallest pools accepted by CHR had 1049 labels on 7.17.2, 1025 on 7.25.3 and 1024 on 6.49.18 and 7.26rc4. Keep static numeric labels outside the pool.

Set `propagate_ttl` and `allow_fast_path` explicitly. RouterOS rejected unset for all three settings. On 7.25.3 and 7.26rc4 a bare `/mpls/settings` reset restored the full 16-1048575 range and enabled both flags. On 6.49.18 and 7.17.2 use targeted settings updates instead.

## Manage static LDP mappings and filters

Use `get_mpls_forwarding_table` with `include_bindings=true` to find stable IDs. Use `manage_ldp_mapping` with `direction="local"` or `"remote"` and `confirm=true`. The tool checks static ownership before editing or removing a binding and reads back the fields you change. Check actual forwarding separately.

- Create a [local mapping](https://manual.mikrotik.com/docs/cli-reference/mpls/ldp/local-mapping/) with `dst_address` and `label`. For a [remote mapping](https://manual.mikrotik.com/docs/cli-reference/mpls/ldp/remote-mapping/), add `nexthop`. RouterOS 7 accepts a host, an interface or a scoped host such as `fe80::1%ether2`. Supply the exact VRF name or ID.
- Static labels accept `expl-null`, `alert`, `expl-null6`, `impl-null` and whole values from 16 through 1048576. The upper endpoint was stored on disabled CHR rows. The [dynamic allocation range](https://manual.mikrotik.com/docs/cli-reference/mpls/settings/) ends at 1048575. Keep static numeric labels outside that pool.
- With `copy_from`, supply a static source ID and the overrides. Check label availability before copying a local numeric binding. CHR 6.49.18 rejected reuse even with another destination. RouterOS 6 uses `/mpls local-bindings` and `/mpls remote-bindings` with IPv4 and no VRF, unset or reset.
- Preview `reset_routeros_properties` on RouterOS 7. A bare local reset cleared the destination and VRF but retained the label. A remote reset also retained the destination and next hop. Repeat the local destination to keep it.
- Use `add_routeros_item` and `edit_routeros_item` for [accept](https://manual.mikrotik.com/docs/cli-reference/mpls/ldp/accept-filter/) and [advertise](https://manual.mikrotik.com/docs/cli-reference/mpls/ldp/advertise-filter/) filters. RouterOS 6 needs an IPv4 neighbor without a mask. RouterOS 7 supports prefixes and `vrf=any`. A bare reset clears the match and action, so review the disabled rule before enabling it.
- In [MPLS mangle](https://manual.mikrotik.com/docs/cli-reference/mpls/mangle/), `chain` accepts `forward,output` and `exp` matches a list such as `0,4,6`. Use a single value from 0 to 7 for `set-exp`.

## Reset OSPF, RIP or LDP entries

Check omitted settings before confirming a reset on RouterOS 7.

- **OSPF instance** — On CHR 7.17.2, an empty reset switched OSPFv3 to OSPFv2, restored the VRF and a named router ID to `main`, and retained a literal IPv4 router ID. CHR 7.25.3 and 7.26rc4 kept the version, VRF and router ID. Supply all three explicitly to preserve them across versions. All three builds kept the name, comment and disabled state and cleared the domain ID and tag, DN override, MPLS TE area and address, routing table, redistribution, default origination, filter chains and output selection. Use `update_ospf_instance` with `unset` to clear individual overrides.
- **OSPF area** — Repeat `default-cost`, `no-summaries` and `nssa-translator` to preserve them. On 7.17.2, an empty reset also returns `area-id` to `0.0.0.0` and `type` to `default`. An NSSA uses `candidate` when its translator override is cleared on that version.
- **OSPF area range** — Repeat `advertise=false` to keep a summary suppressed. Omission enables advertisement and an omitted cost returns to automatic.
- **OSPF static neighbor** — Omission restores `instance-id=0` and `poll-interval=2m`.

RouterOS 6.49.18 lacks reset on these menus. Edit individual area and range fields instead.

For [LDP interfaces](https://manual.mikrotik.com/docs/cli-reference/mpls/ldp/interface/), use whole seconds from 0 to 4294967295 on RouterOS 7. RouterOS 6 starts at 1 second and accepts only one IPv4 address in `transport_addresses`. RouterOS 7 accepts comma-separated IPv4 and IPv6 addresses. Use `hello_interval` and `hold_time` on creation and `hello-interval` and `hold-time` in the generic edit and reset tools. A fractional value can be silently truncated on the router.

Use `reset_routeros_properties` on a disabled static entry. Read the row first and repeat the identity and selectors. Omitted settings can return to defaults. RouterOS can retain a previous comment or key validity boundary. To preview a [targeted LDP neighbor](https://manual.mikrotik.com/docs/cli-reference/mpls/ldp/neighbor/) without authentication, substitute the actual row ID and transport address.

```json
{
  "menu": "/mpls/ldp/neighbor",
  "id": "*A",
  "properties": { "disabled": true, "transport": "192.0.2.2", "send-targeted": false },
  "reason": "Keep the lab neighbor disabled while removing targeted discovery"
}
```

Review the command and repeat the same request with the returned `confirm_target`. Check the saved settings before enabling a row. A verified reset checks stored configuration only. It cannot confirm a routing adjacency.

- For [OSPF templates](https://manual.mikrotik.com/docs/cli-reference/routing/ospf/interface-template/), repeat the area and supply the interface, network or prefix list selectors. For [OSPF interfaces](https://manual.mikrotik.com/docs/cli-reference/routing/ospf/interface/), repeat the area and interface, including any address. Virtual links require `type=virtual-link`, `vlink-neighbor-id` and `vlink-transit-area`. Set `passive` explicitly if already configured. For authentication, supply `auth` (sha256, sha384 or sha512), `auth-id` and a top-level `ospf_auth_key`.
- For [RIP templates](https://manual.mikrotik.com/docs/cli-reference/routing/rip/interface-template/), repeat the instance and existing selectors (`interfaces`, `source-addresses` and `mode` where set). Use either a `key-chain` with an enabled key or a top-level `secret` of up to 16 UTF-8 bytes.
- For [RIP keys](https://manual.mikrotik.com/docs/cli-reference/routing/rip/keys/), repeat the unique `chain` and `key-id` pair. Include any configured `valid-from` and `valid-till` in `YYYY-MM-DD HH:MM:SS` format and supply a replacement `secret`.
- For [LDP instances](https://manual.mikrotik.com/docs/cli-reference/mpls/ldp/), repeat `lsr-id` and include `transport-addresses` and any configured `vrf`. For neighbors repeat `transport`. Supply a top-level `tcp_md5_key` to replace an existing key on either menu.

Credentials pass through the MCP client. Keep them out of `properties`, comments and reasons. The preview hides their values. If an existing credential changes, preview again.

## Reset global service and package settings

Call `reset_routeros_properties` with the menu and reason to inspect the available fields. These menus have no row ID. A reset can clear omitted overrides for all users of the service. Preview with `properties`, check the exact command and repeat with `confirm_target`. If a password changes after preview, generate a fresh preview. Use an individual setter for partial changes.

| Menu                                                                                                      | Before confirming                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [App settings](https://manual.mikrotik.com/docs/cli-reference/app/settings/)                              | Set `auto-update=false` and choose `show-in-webfig`. Repeat existing disk, address, bridge, path and source overrides. Use full bridge names. An empty string explicitly clears a source list. Review each app's update policy.                                                                       |
| [Container configuration](https://manual.mikrotik.com/docs/cli-reference/container/config/)               | Include `memory-high`, `memory-max` and `swap-max`. Omitted paths revert to defaults. Use an HTTPS `registry-url` and separate `username` and `secret` for authenticated access.                                                                                                                      |
| [DHCP server configuration](https://manual.mikrotik.com/docs/cli-reference/ip/dhcp-server/config/)        | Supply `accounting`, `interim-update` and `store-leases-disk`. Pass a fixed RADIUS password or the mode `empty` or `same-as-user` as `secret` outside `properties`. Timers use whole seconds. Lease storage also accepts `immediately` and `never`.                                                   |
| [Local update mirror](https://manual.mikrotik.com/docs/cli-reference/system/package/local-update/mirror/) | Disable the mirror first. Include `enabled=false`, both server addresses and `check-interval` of at least five minutes. Supply `user` and a separate `secret` for a named account. With IPv4, the preview includes a second command because RouterOS 7.26rc4 can silently replace a server with `::`. |
| `/user-manager`                                                                                           | Set `enabled=false` and supply `use-profiles` and `require-message-auth`. Review both RADIUS ports and both certificate choices before enabling.                                                                                                                                                      |
| [User Manager advanced](https://manual.mikrotik.com/docs/cli-reference/user-manager/advanced/)            | Disable payments first. Supply `paypal-allow=false` and `paypal-use-sandbox`. For configured accounts supply replacement credentials separately. Match `web-private-username` with `web_private_password` and `paypal-user` with both `paypal_password` and `paypal_signature`.                       |
| [Modbus](https://manual.mikrotik.com/docs/cli-reference/iot/modbus/)                                      | Keep `disabled=true` and `disable-security-rules=false`. Select a port by its complete name. Timeout is in milliseconds. Review access rules before enabling.                                                                                                                                         |
| `/dude`                                                                                                   | Stop The Dude first and back up its database. Specify `enabled=false` and `data-directory`. A new directory can select a different database.                                                                                                                                                          |

This example resets container limits on a router with no registry credentials. Check storage paths and existing workloads first.

```json
{
  "menu": "/container/config",
  "reason": "Set reviewed memory and swap limits before deploying workloads",
  "properties": {
    "memory-high": "128MiB",
    "memory-max": "1.5G",
    "swap-max": "64MiB"
  }
}
```

The User Manager database is separate. Changing its directory can load different RADIUS settings, payment accounts and report credentials. Back up the database separately from the system backup and check both settings menus after a database change.

Container limits use binary units. RouterOS can truncate a fractional size like `1.5G`. The server sends `1610612736` bytes and checks the saved value. Use `unlimited` or zero to remove a limit. Nonzero memory limits start at 1 MiB. Swap requires configured storage. For a partial change use `set_container_config`.

## Reset CMR settings and WiFi networks

Use `reset_routeros_properties` for the [CMR controller](https://manual.mikrotik.com/docs/cli-reference/cmr/) or [client](https://manual.mikrotik.com/docs/cli-reference/cmr/client/). Omit the row ID. Specify `enabled` and `pairing-requirement`. Review omitted settings before repeating the request with `confirm_target`. This example disables the client and clears its controller addresses. Use `configure_routeros_settings` to change individual fields.

```json
{
  "menu": "/cmr/client",
  "reason": "Retire the old controller addresses before provisioning a replacement",
  "properties": {
    "enabled": false,
    "pairing-requirement": "confirm"
  }
}
```

- Preserve the existing peer, controller addresses and VRF explicitly when enabling a role. Choose `confirm` or `password`. Use full VRF names. For a controller directory cache, specify an existing directory including the trailing slash. Supply the upgrade interval in whole seconds of at least one minute.
- Treat `local-id` as a [pairing credential](https://manual.mikrotik.com/docs/management-tools/cmr/). Reset preserves an existing identity on the router. To restore a trusted backup, disable the role first and pass its 128 hexadecimal digits as `cmr_identity_secret` outside `properties`. Use this input alone for a partial change or include `enabled=false` in reset properties. Clearing `local-id` with `unset` can invalidate pairings and requires a disabled role.
- For a [CMR WiFi network](https://manual.mikrotik.com/docs/cli-reference/cmr/wifi/), choose a disabled row by its stable ID. Repeat `disabled=true`, its SSID and any existing label expression in the same order. Supply replacement credentials separately as `wifi_passphrase` or `wifi_eap_password`. Check VLAN and security settings before enabling. Omitted overrides can disappear while comments can persist.

## Check legacy wireless profiles and alignment

- For [Interworking profiles](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/interworking-profiles/), supply a nonempty `name` on reset. Inspect omitted fields afterward. On CHR, realms, 3GPP information, operator names and connection capabilities could survive a reset. For `authentication-types`, pass a comma-separated list such as `online-enrollment,terms-and-conditions:https://example.org`. The tool quotes empty URLs.
- On CHR 6.49.18, 7.17.2, 7.25.3 and 7.26rc4, enabling either `wan-symmetric` or `wan-at-capacity` under `/interface/wireless/interworking-profiles` could change `wan-status` from `down` to `test` while leaving the flag off. The tool refuses those requests on the affected builds and when the version is unknown. This guard does not apply to `/interface/wifi/interworking`.
- Use `configure_routeros_settings` for [alignment](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/align/). Keep `audio-min` at or below `audio-max`. Reset defaults are `-100` and `-20`. Reset also restores `active-mode=true` unless you specify `false`. No monitor starts during these writes. CHR 6.49.18 and 7.17.2 supported the setter only.

## Reset legacy wireless management or EasyMesh

Use `reset_routeros_properties` without a row ID. Set `enabled` explicitly. Review the preview before repeating it with `confirm_target`. Resetting a controller can disconnect access points. Use `configure_routeros_settings` for a partial change that keeps the other settings.

- For [legacy CAP](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/cap/), enabling requires exact wireless `interfaces`, `discovery-interfaces` and `lock-to-caps-man`. Discovery takes actual interface names. Use IP addresses without zones for `caps-man-addresses`. RouterOS can report IPv4 addresses with a `::ffff:` prefix. Select a bridge by its complete name or use `none`. Locking requires a certificate name or `request`.
- For [legacy CAPsMAN](https://manual.mikrotik.com/docs/cli-reference/caps-man/manager/), specify `upgrade-policy` and `require-peer-certificate` when enabling. Peer verification requires a manager certificate. To generate one with `certificate=auto`, supply `ca-certificate=auto` or the name of the issuing CA.
- For [EasyMesh](https://manual.mikrotik.com/docs/wireless/wifi/configuring-easymesh/), enabling requires the role, bridge and DPP onboarding choice. Supply backhaul and client configuration names on a controller. Use full names for all profiles. To remove an override, use `unset` in a partial change. An empty `fhaul-configurations` list remains configured.

This example stages an EasyMesh controller with existing profiles and keeps it disabled.

```json
{
  "menu": "/interface/wifi/easymesh",
  "reason": "Prepare the controller for review before enrolling access points",
  "properties": {
    "enabled": false,
    "role": "controller",
    "bridge": "office-bridge",
    "bhaul-configuration": "Office Backhaul",
    "fhaul-configurations": "Staff,Guest",
    "dpp-onboarding": false
  }
}
```

## Select a Traffic Flow collector or reset a watchdog

`list_traffic_flow_targets` shows stable IDs. Multiple rows can have the same address and port. Pass `numbers` to `remove_traffic_flow_target` to select one row. An address alone must resolve to one row. If you also supply `dst_address`, it must match the selected ID.

A target reset can retain old addresses. To preview a disabled target with automatic source selection, replace `*4` with its current ID.

```json
{
  "menu": "/ip/traffic-flow/target",
  "id": "*4",
  "properties": {
    "disabled": true,
    "dst-address": "192.0.2.31",
    "src-address": "0.0.0.0",
    "version": "ipfix",
    "v9-template-timeout": "2m"
  }
}
```

The preview may show `src-address=::` when clearing a previous IPv6 source. RouterOS reports automatic selection as `0.0.0.0`. Use whole seconds for template timeouts. Review the collector before enabling export because it receives connection metadata.

For `/system/watchdog`, explicitly supply `watchdog-timer`, `watch-address`, `automatic-supout` and `auto-send-supout` in the reset preview. Use `watch-address=none` to stop ping monitoring. Six failed pings can reboot the router repeatedly. Allow enough time for the link to start after boot. Use 10 ms increments for `ping-start-after-boot` and whole seconds from 10 to 600 for `ping-timeout`. Specify a trusted recipient before enabling support file delivery. In `set_watchdog`, an empty string clears an email override.

For `/system/resource/hardware/usb-settings`, explicitly supply `authorization`. Disabling this requirement lets USB devices become usable without individual approval.

## Reset a service or accounting policy

Use `reset_routeros_properties` for a full reset of Traffic Flow, SMB, Bandwidth Server, incoming RADIUS, SOCKS, Web Proxy, user or PPP AAA, MAC Telnet, MAC WinBox or MAC ping. Read the current settings first. Omitted values can revert to defaults. Use the dedicated update tool to change individual fields.

For example, preview a Traffic Flow reset that keeps export disabled.

```json
{
  "menu": "/ip/traffic-flow",
  "properties": {
    "enabled": false,
    "interfaces": "all",
    "active-flow-timeout": "5m",
    "inactive-flow-timeout": "15s",
    "sampling-interval": 0
  }
}
```

Check the command and repeat the same request with the returned `confirm_target`. A changed list entry invalidates the preview. Read the settings again if verification fails.

- Specify `enabled` where available. To enable SMB or Traffic Flow, include exact interface names. For incoming RADIUS specify `accept` and include `port` and `vrf` when accepting requests.
- Reset proxies with `enabled` set to `false`. Keep the SOCKS authentication method explicit if password authentication is configured. Review access controls before enabling a proxy separately.
- Keep Bandwidth Server authentication enabled and supply any existing address restrictions. Use hosts or aligned network prefixes. An empty list permits every address in that family.
- Supply the exact `allowed-interface-list` for MAC Telnet and MAC WinBox. For both AAA menus specify `use-radius` and `accounting`. For user AAA also specify `default-group` and `exclude-groups`. An empty string clears the exclusions.
- Use whole seconds for Traffic Flow timeouts (at least one second), AAA interim updates and SOCKS idle timeouts. On CHR 7.26rc4 a SOCKS timeout above 42,949,672 seconds can wrap to zero.

## Reset a service helper, Layer7 pattern or interface assignment

Use `reset_routeros_properties` with the stable row ID and review the preview before repeating it with `confirm_target`.
On CHR 7.26rc4 resetting a helper restored its default ports. To clear a port list explicitly, send `ports: ""`.

| Menu                                                                                                                                                            | What to provide                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Firewall helpers](https://manual.mikrotik.com/docs/cli-reference/ip/firewall/service-port/)                                                                    | Set `disabled`. Use up to eight comma-separated ports from 0 to 65535. Only the SIP row accepts `sip-direct-media` and `sip-timeout`. Use whole seconds for the timeout.                                                                                                                               |
| [HotSpot helpers](https://manual.mikrotik.com/docs/cli-reference/ip/hotspot/service-port/)                                                                      | Set `disabled`. Use up to eight ports from 1 to 65535.                                                                                                                                                                                                                                                 |
| `/ip/firewall/layer7-protocol`                                                                                                                                  | Specify `name` and `regexp`. Check rules that refer to the pattern. Reset clears omitted values, including the comment.                                                                                                                                                                                |
| [NAT-PMP](https://manual.mikrotik.com/docs/cli-reference/ip/nat-pmp/interfaces/) and [UPnP](https://manual.mikrotik.com/docs/cli-reference/ip/upnp/interfaces/) | Specify the interface, its `internal` or `external` role in `type`, and `disabled`. Reset clears an omitted `forced-ip`. For an edit, clear it with `unset: ["forced-ip"]`. A copy needs an unused interface even when disabled. NAT-PMP accepts only one external interface, including disabled rows. |

For a SIP helper on a test router, preview a change with the following inputs. Replace the ID with the SIP row ID from your router.

```json
{
  "menu": "/ip/firewall/service-port",
  "id": "*5",
  "properties": {
    "disabled": true,
    "ports": "5060,5061",
    "sip-direct-media": false,
    "sip-timeout": "1h"
  }
}
```

The device can advertise operations that it cannot perform. On CHR 7.26rc4, `/app/network/reset` returned a RouterOS error for both the built-in `internal` and `lan` rows. The reset tool excludes that operation.

## DHCP network masks and client identifiers

For an [IPv4 DHCP network](https://manual.mikrotik.com/docs/cli-reference/ip/dhcp-server/network/), `netmask` accepts a contiguous dotted mask or a prefix length between 0 and 32. Zero uses the network's prefix. For a [DHCPv6 client](https://manual.mikrotik.com/docs/cli-reference/ipv6/dhcp-client/), `custom_iana_id` and `custom_iapd_id` accept unsigned 32-bit numbers, including zero and hexadecimal strings. Omit both overrides on RouterOS 6 and 7.17.2. Generic edits use `custom-iana-id` and `custom-iapd-id`.

Use a network base such as `192.0.2.0/24` or `192.0.2.0/255.255.255.0` with `create_dhcp_network` and `list_dhcp_networks`. For an exact match on several gateways, filter `/ip/dhcp-server/network` in `read_routeros_table` with `gateway=192.0.2.1,192.0.2.2` in the configured order. To find either gateway individually, supply one filter such as `{"field":"gateway","operator":"contains","value":"192.0.2.2"}`. The same comparison works for DNS, WINS, NTP and CAPsMAN addresses.

When copying a network, omit a list to inherit it or pass `[]` to clear it. An empty DNS or NTP list lets the server advertise its own settings. To suppress an option, set `dns_none` or `ntp_none` to `true`. Changing an address alone keeps the suppression flag. Set it to `false` and renew a client lease to verify delivery. RouterOS 6.49.18 and 7.17.2 lack `ntp-none`. The CMR settings require 7.26. On RouterOS 6, omit `force` for DHCP options and `parent-queue`, `queue-type` and `routes` for static leases. The matcher menu is unavailable there.

Use `read_routeros_table` on `/ipv6/dhcp-client` to check `custom-iana-id` for addresses and `custom-iapd-id` for delegated prefixes. These columns show the configured overrides. To check what the server received, select `iaid`, `ia-type`, `address` and `status` on [DHCPv6 bindings](https://manual.mikrotik.com/docs/cli-reference/ipv6/dhcp-server/binding/). RouterOS 6 supports prefix delegation only. Omit `ia-type` on that version. The filter `iaid=0xffffffff` matches `4294967295` even on older releases. Values above this limit can wrap to zero on the router, so the tool rejects them. For a specific client, supply both `duid` and `iaid` to `list_ipv6_dhcp_bindings`.

## Send and match DHCP options

Use `add_routeros_item` and `edit_routeros_item` for IPv4 options. Use `describe_routeros_fields` with `field="code"` to check the code range before a write. The same names and numeric formats work in exact `read_routeros_table` filters.

| Menu                                                                                                                                                                                                                                                            | Accepted code                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [IPv4 client](https://manual.mikrotik.com/docs/cli-reference/ip/dhcp-client/option/)                                                                                                                                                                            | 1–254, `hostname` (12), `vendor-specific` (43), `vendor-class-id` (60), `client-id` (61) |
| [IPv4 server](https://manual.mikrotik.com/docs/cli-reference/ip/dhcp-server/option/) and [matcher](https://manual.mikrotik.com/docs/cli-reference/ip/dhcp-server/matcher/)                                                                                      | 1–254 or `vendor-specific` (43)                                                          |
| DHCPv6 [client](https://manual.mikrotik.com/docs/cli-reference/ipv6/dhcp-client/option/), [server](https://manual.mikrotik.com/docs/cli-reference/ipv6/dhcp-server/option/) and [relay](https://manual.mikrotik.com/docs/cli-reference/ipv6/dhcp-relay/option/) | 1–65535                                                                                  |

Codes must resolve to whole numbers. For example, `0x2b` and `0.043k` both send 43. The tools convert names and numbers to decimal before comparing them. This also works on RouterOS 6, which rejects named codes, and on 7.17.2, where some quoted filters silently miss rows. RouterOS 6 lacks the matcher menu. The DHCPv6 relay option menu is unavailable on 6.49.18 and 7.17.2.

For a client option, `{"name":"lab-class","code":"vendor-class-id","value":"'LAB568'"}` sends the text inside the single quotes when you include `lab-class` in the client's `dhcp_options`. The corresponding server matcher uses code 60. Start with a disabled rule and replace the example server and pool with exact names or stable IDs.

```json
{
  "name": "lab-pool",
  "server": "branch",
  "address-pool": "staff",
  "code": 60,
  "value": "0x4c4142353638",
  "matching-type": "exact",
  "disabled": true
}
```

A matcher accepts plain text or whole bytes after `0x`. The example matches `LAB568`. Set `matching-type` to `substring` to match `PREFIX-LAB568` as well. If a server, pool or option set has the reserved name `all`, `static-only` or `none`, use its stable ID to select the actual row. In filters, `server=all` and `option-set=none` include the respective empty references.

Use `add_routeros_item` to create an [IPv4 option set](https://manual.mikrotik.com/docs/cli-reference/ip/dhcp-server/option/sets/) or [IPv6 option set](https://manual.mikrotik.com/docs/cli-reference/ipv6/dhcp-server/option/sets/). Supply `name` and `options`, for example `{"name":"office","options":"dns,ntp"}`. Each member must belong to the server's own option table and appear only once. Use full names or stable IDs. Client and relay options have separate tables.

For IPv4, assign a set with `dhcp-option-set`. An option on the lease takes precedence over the same code on the server, which in turn overrides the network. DHCPv6 servers and bindings accept a mix of options and sets in `dhcp-option`. When an option and a set share a name, select by stable ID.

Omit the field to inherit when copying. To clear a list, pass `""` for a string or `[]` for an array. To clear the IPv4 set, use `none` only if no set has that name. In `read_routeros_table`, use `=` with the ordered names or `contains` with one complete name.

For `add_ipv6_dhcp_option`, supply a name and a code. With `copy_from`, omit the code to inherit it. Omit `value` to keep the original bytes or pass `""` to clear them. Use `list_ipv6_dhcp_options` for a literal name substring. Check existing server references before removing an option.

Before resetting an option, set or [IPv4 matcher](https://manual.mikrotik.com/docs/cli-reference/ip/dhcp-server/matcher/), check `reset.required` in `describe_routeros_fields`. Pass the current row ID and replacement properties to `reset_routeros_properties`. Review the preview before repeating the request with its `confirm_target`.

- For options, repeat `name` and `code`. Supply `value` to keep the payload. Omission clears it.
- For sets, repeat `name` and `options`. Use `options: ""` to clear membership.
- For matchers, specify `name`, `server`, `code`, `value`, `matching-type` and `disabled`. Repeat any pool and option set you want to keep. RouterOS can enable the rule if you omit `disabled` in the console.

On RouterOS 6 use `edit_routeros_item` for option and set changes. These menus lack both reset and comments. On 7.17.2 only the option sets lack comments. On supported versions, request `fields: ["name", "comment"]` in `read_routeros_table` to check notes without reading option values.

## Choose a pool for a static IPv4 lease

For `update_dhcp_lease` and `add_routeros_item` on `/ip/dhcp-server/lease`, set `address` to a fixed IPv4 address, a complete pool name or a stable pool ID. The tools resolve the exact pool before writing because the console can expand a partial name. Use `0.0.0.0` to inherit the server pool. RouterOS then leaves the stored address empty. Find those leases with `list_dhcp_leases` and `address: "0.0.0.0"` or the equivalent equality filter in `read_routeros_table`.

## Reset a DHCP network or static assignment

Use `reset_routeros_properties` on RouterOS 7. Start with `menu` alone for required fields and warnings. Review the current static row and the preview before repeating the request with its `confirm_target`. On RouterOS 6 these three menus lack reset. Edit individual properties instead.

- For an [IPv4 network](https://manual.mikrotik.com/docs/cli-reference/ip/dhcp-server/network/), repeat `address`. Without it a native reset can replace the subnet with `0.0.0.0/0`. Repeat the gateways, name servers and other options that clients should keep.
- For a [static lease](https://manual.mikrotik.com/docs/cli-reference/ip/dhcp-server/lease/), supply `address` (IPv4 address or pool), `server`, `disabled` and a client identifier. Use `mac-address`, `client-id` or the supported relay identifiers. Repeat all criteria to keep them. Use `0.0.0.0` for the server pool and `lease-time: "0s"` to inherit the server duration. Relay circuit and remote IDs take whole hexadecimal bytes and are unavailable on 6.49.18 and 7.17.2.
- For a [DHCPv6 binding](https://manual.mikrotik.com/docs/cli-reference/ipv6/dhcp-server/binding/), specify `duid`, `iaid`, `ia-type`, `server`, `disabled` and a fixed address or a named `prefix-pool`. Use the literal pool name. For `na` use a host or /128, for `pd` an aligned prefix. On 7.17.2 the tool supplies `static-only` for fixed assignments without a pool.

On CHR 7.17.2, 7.25.3 and 7.26rc4 the native binding reset changed even a disabled static row to dynamic. The preview includes a conditional `make-static` for that same ID in the same request. If the operation is interrupted, check the binding's ID, client, address and `dynamic` flag before retrying.

## Renew a DHCP client or reserve a lease

For [IPv4 renewal](https://manual.mikrotik.com/docs/cli-reference/ip/dhcp-client/renew/), call `renew_dhcp_client` with either the exact `interface` or one stable `numbers` ID from `list_dhcp_clients`. Set `release=true` only when the client should give up its address and request a new lease. For IPv6, use `renew_ipv6_dhcp_client` or `release_ipv6_dhcp_client` with `client_id` set to the interface name or stable ID. A release can interrupt management access. Check for `bound` after the request.

On the server, [make-static](https://manual.mikrotik.com/docs/cli-reference/ip/dhcp-server/lease/make-static/) reserves the current address. Use `make_device_static` to keep it or `set_device_ip` with `ip` to change it. Select a unique `mac` or one `numbers` ID from `list_dhcp_leases`. If a MAC appears on multiple servers, check the server and address before selecting the lease ID. The client ID and the server lease ID belong to separate tables. If an address update fails after conversion, inspect the static reservation before retrying.

## Reset a DHCP client, server or alert

For [IPv4 DHCP servers](https://manual.mikrotik.com/docs/cli-reference/ip/dhcp-server/), use `client_mac_limit` on creation and `client-mac-limit` on edit or reset. Use `unlimited` to remove the cap. Zero is a separate stored value. All four CHR versions stored 2147483648 as 2147483647, so the tools reject higher values.

Use `reset_routeros_properties` for `/ip/dhcp-client`, `/ipv6/dhcp-client`, `/ip/dhcp-server`, `/ipv6/dhcp-server` or `/ip/dhcp-server/alert`. Read the static row first. Supply its stable `id` and specify `interface` and `disabled` explicitly. Supply the server name and, on releases with named IPv4 clients, the client name. Reset can erase an omitted name. On 7.17.2 omit the IPv4 client name when copying or resetting. On RouterOS 6 copy without a name and use `set_dhcp_client` for changes. That version has no IPv4 DHCP client reset.

For IPv4 client identification, configure DHCP options 12 and 61 and select them in `dhcp_options`. The four tested versions reject direct `host-name` and `client-id` writes. On 6.49.18 and 7.17.2 select the client by `exact_interface`. Both versions reject `name`, `dscp` and `use-broadcast`, even when the value is zero or the filter negates a field.

On [DHCPv6 servers](https://manual.mikrotik.com/docs/cli-reference/ipv6/dhcp-server/), supply `prefix_pool` for delegation. RouterOS 6 uses a single `address-pool` for this purpose. On a new server the tool uses `static-only` if you omit the pool. Copies inherit the source pool. Use the actual field name `address-pool` for generic reads and edits on that version. RouterOS 7 can use a separate `address_pool` for individual addresses. The server option `dns-none` requires 7.26 or later.

On 6.49.18 and 7.17.2 omit automatic DNS entry settings on both server families. The [DHCPv6 relay](https://manual.mikrotik.com/docs/cli-reference/ipv6/dhcp-relay/) also lacks `dhcp-options` and `store-relayed-bindings` on these versions. Use `describe_routeros_fields` with `live=true` to check the available columns on RouterOS 7.

When requesting a delegated prefix, choose a pool prefix length from 32 to 128. It must be at least as long as the assigned prefix.

For example, preview a staged [DHCPv6 client](https://manual.mikrotik.com/docs/cli-reference/ipv6/dhcp-client/) reset with the following arguments. Replace the ID and interface with values from the device.

```json
{
  "menu": "/ipv6/dhcp-client",
  "id": "*A",
  "properties": {
    "interface": "ether2",
    "disabled": true,
    "request": "address,prefix",
    "pool-name": "delegated",
    "use-peer-dns": false,
    "add-default-route": false
  }
}
```

A prefix request requires a pool name. Use `info` alone for an information-only request. Configure a default route distance only when adding a route. Specify peer DNS and route preferences explicitly if reverting to defaults could disrupt connectivity.

Reset clears the previous `script`, `lease-script`, `binding-script` or `on-alert`. To keep or replace a hook, supply a reviewed saved script name in `properties` with `confirm_scripts: true` at the top level. Review the preview before repeating the same request with `confirm_target`. If configuration changed, preview again. Check the row before enabling it.

Use whole seconds for lease durations. The IPv4 minimum is one second. [DHCPv6 servers](https://manual.mikrotik.com/docs/cli-reference/ipv6/dhcp-server/) also accept zero. A BOOTP lease override needs dynamic BOOTP support. [Alert timeouts](https://manual.mikrotik.com/docs/cli-reference/ip/dhcp-server/alert/) also accept `none`.

## Verify DHCP relays and neighbor discovery

Use `set_neighbor_discovery_settings` to control [LLDP advertisements](https://manual.mikrotik.com/docs/cli-reference/ip/neighbor/discovery-settings/).
Marvell Prestera switches can advertise [QoS capabilities](https://manual.mikrotik.com/docs/bridging-and-switching/quality-of-service/) with `lldp_dcbx`.
Use `lldp_poe_in_power` for PoE input and `lldp_poe_power` for PoE output.
These switches control LLDP messages only. The tool checks each requested hardware option in the current settings before applying any changes and reads the saved flags back.
If verification fails after writing, inspect `get_neighbor_discovery_settings` before retrying.

For [IPv4 relay](https://manual.mikrotik.com/docs/cli-reference/ip/dhcp-relay/), pass a comma-separated list of server addresses in `dhcp_server`. Use `dhcp_server_vrf` for the routing context. IPv6 accepts a scope on each server, for example `fe80::1%ether3,2001:db8::23`. For either family, `delay_threshold` must resolve to whole seconds from 0 to 4294967295. Use `none` or zero to disable the threshold. On CHR 7.26rc4, `500ms` disabled the threshold and `1500ms` became one second. The tools reject both values.

Use the complete VRF and interface names, including each IPv6 scope. RouterOS may expand an abbreviated name and forward requests to an unintended network. Setting `relay_info_remote_id` enables Option 82 even when the command also requests `add_relay_info=false`. The tools reject this conflict and empty IDs. To turn off Option 82 and clear the ID, set `add_relay_info=false` alone. Unsetting the ID also disables Option 82.

For `reset_routeros_properties` on either relay, specify `name`, `interface`, `dhcp-server` and `disabled`. Omitting the name can erase it. On 7.17.2, use an active address on the selected interface for a [DHCPv6 relay](https://manual.mikrotik.com/docs/cli-reference/ipv6/dhcp-relay/) or specify `::` for automatic selection. Check the saved VRF, relay options and forwarding path before enabling service. Readback verifies the requested settings only.

[Bridge](https://manual.mikrotik.com/docs/cli-reference/interface/bridge/) relay ID templates accept up to 255 UTF-8 bytes. Pass `$(INTERFACE):$(VID)` literally. On CHR 7.26rc4, `dhcp-snooping-option82-policy` was empty with snooping off. Reading `dhcp-snooping-vlan-ids` also required VLAN filtering. Check the existing flags before interpreting an empty value. Enabling VLAN filtering can interrupt management access.

For `update_bridge`, `update_vlan_interface` and `update_ip_dhcp_relay`, supply the current `name` and the desired `new_name`. The tools check for collisions and verify the replacement on the original row ID. To check a neighboring port, read `lldp-system-name`, `lldp-port-description` and `lldp-ttl` from `/ip/neighbor/lldp` with `read_routeros_table`. Treat these values as claims from the peer.

## Set bridge and overlay limits

Use the full bridge and interface names with `add_bridge_port`. A member can also be an interface list. Stable IDs must identify a single target. To detach a static port with `remove_bridge_port`, supply its full member name. For [bonding](https://manual.mikrotik.com/docs/cli-reference/interface/bonding/), list each member once in `slaves`, for example `ether2,ether3`. Use `primary="none"` to clear the preferred member. RouterOS can expand a short name to an unintended interface, so these tools check each reference before writing.

Before RouterOS 7.23, use `{"name":"lab","dhcp_snooping":true,"add_dhcp_option82":true}` with `create_bridge` or `update_bridge`. The native name for reading or resetting the flag is `add-dhcp-option82`. RouterOS can hide the value when snooping is disabled. [RouterOS 7.23 replaced this flag](https://help.mikrotik.com/docs/spaces/ROS/pages/328068/Bridging%2Band%2BSwitching) with `dhcp_agent_circuit_id` and `dhcp_agent_remote_id`. Check the existing templates before changing them.

For MLAG, supply the complete peer interface name, its stable ID or `none`. RouterOS can interpret a prefix such as `labpeer` as `labpeer576`. The bridge tools resolve the exact interface before writing. To activate a static bridge MAC, supply a nonzero unicast `admin_mac` with `auto_mac=false`.

For a static [bridge host](https://manual.mikrotik.com/docs/cli-reference/interface/bridge/host/) or [MDB entry](https://manual.mikrotik.com/docs/cli-reference/interface/bridge/mdb/), repeat `bridge`, `interface`, `disabled` and the host's `mac-address` or the MDB `group`. Include `vid` and `comment` to keep them. Use `interface` even on 7.17.2, where the native field is `ports`. For [bridge VLAN membership](https://manual.mikrotik.com/docs/cli-reference/interface/bridge/vlan/), include `bridge`, `vlan-ids`, `disabled` and all lists you intend to keep. An omitted `tagged`, `untagged` or `mvrp-forbidden` list becomes empty.

Always specify `disabled` when resetting a [VLAN](https://manual.mikrotik.com/docs/cli-reference/interface/vlan/), [MACVLAN](https://manual.mikrotik.com/docs/cli-reference/interface/macvlan/) or [VETH](https://manual.mikrotik.com/docs/cli-reference/interface/veth/). On 7.17.2 the tool checks the current name separately because sending it with reset fails. Repeat any forced VLAN MAC, service tag or private MACVLAN mode that must survive. On 7.25.3 and 7.26rc4 resetting a VETH with just `disabled=true` and `dhcp=true` kept the static addresses, gateways and container MAC but cleared the router MAC. To clear the static configuration, send empty strings for `address`, `gateway` and `gateway6` together. Inspect both ends before starting a container.

When resetting a [bridge port](https://manual.mikrotik.com/docs/cli-reference/interface/bridge/port/), include all three settings, for example `{"bridge":"lab","interface":"ether2","disabled":true}`. The native reset can lose an omitted attachment and enable a disabled port. Use `edit_routeros_item` for a partial change. On CHR 7.17.2, a bridge reset checks the supplied name against the current row and omits it from the command because the device rejects even the unchanged name.

Check the saved values before retrying an unconfirmed write. Some builds hide `hw` on virtual ports. A configured hardware offload preference does not establish that the switch chip is forwarding traffic. A raw bridge MTU of zero represents `auto`.

For live forwarding state, use `read_routeros_table` on `/interface/bridge/port` with `fields: ["interface","role","forwarding"]` or select `print_mode="stats"` in `list_bridge_ports`. Ordinary print can omit these values. On 6.49.18 and 7.17.2 omit newer fields such as `rx-bpdu` and bonding `lacp-system-id`. Bridge port `trusted-ipsg` and bonding `lacp-strict` require 7.26.

For [bridge ports](https://manual.mikrotik.com/docs/cli-reference/interface/bridge/port/), `add_bridge_port` accepts `path_cost` and `internal_path_cost` from 1 to 200000000. On a confirmed RouterOS 6 device the range is 0 to 4294967295. Use `horizon="none"` to clear a split-horizon group, including when copying a port. RouterOS reports this as zero. Ports in the same nonzero group cannot forward to one another.

On RouterOS 7, use `edit_routeros_item` with `unset: ["path-cost","internal-path-cost"]` to restore automatic costs. On 6.49.18 supply explicit costs instead. For [MST overrides](https://manual.mikrotik.com/docs/cli-reference/interface/bridge/port/mst-override/), both versions require `identifier` from 1 to 31 and a manual `internal-path-cost` from 1 to 200000000. The override has no `path-cost` field.

For `create_bridge` and `update_bridge`, use `mtu="auto"` to follow the bridge ports. Check `actual-mtu` after membership changes. For MSTP, use `max_hops` from 6 to 40 and a `region_name` of at most 32 UTF-8 bytes. An empty name clears the region. Use the same region settings on participating switches.

| Bridge field                                         | Accepted values                                                                                                                 |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `ageing_time`                                        | 10 to 1000000 whole seconds                                                                                                     |
| `forward_delay`, `max_message_age`                   | 4–30 and 6–40 whole seconds respectively                                                                                        |
| `mlag_priority`, `mlag_heartbeat`, `mlag_init_delay` | 0–128, 1–10 whole seconds or `none`, and 60–3600 whole seconds                                                                  |
| IGMP and MLD intervals                               | 1s to 42949672.95s in 10ms increments. Use `last_member_query_interval` or its legacy alias `last_member_interval`, never both. |
| `startup_query_count`, `last_member_query_count`     | 0–4294967295                                                                                                                    |
| `max_learned_entries`                                | Use `auto` for the RAM-based limit. Zero means `unlimited` and 4294967295 means `auto`. An unlimited table can exhaust memory.  |

On VLAN, MACVLAN and VXLAN interfaces, specify whole seconds for `arp_timeout` and loop protection timers. ARP also accepts `auto`. A send interval starts at one second. A disable time of zero keeps the interface disabled indefinitely after a loop. VXLAN accepts `max_fdb_size` from 1 to 65535.

### VXLAN underlay and remote endpoints

Use `vtep_vrf` on `create_vxlan_tunnel` and `update_vxlan_tunnel`. Use `vtep-vrf` in inventory, filters and resets. The tools send `vrf` before RouterOS 7.20. For multicast flooding, supply both `group` and the outgoing `interface` in the main routing table. Use the same address family for the group, local address and VTEPs. An IPv6 address on reset also selects `vteps-ip-version=ipv6`. On 7.17.2 the reset preview keeps the current interface name in the identity check and omits it from the command. Verification reads the stored ARP timeout directly because an equality filter can miss an equivalent duration.

RouterOS 7.18 changed the default UDP port from 8472 to 4789. Specify `port` explicitly when joining peers with different defaults. On 7.17.2, each remote VTEP can have its own port and lacks an individual disabled flag. On 7.25.3 and 7.26rc4, configure the port on the parent. Both versions read back `ttl=auto` as zero. Automatic TTL uses 64 for unicast and 1 for multicast.

To reset a remote VTEP, repeat `interface` and `remote-ip`. Include `disabled` where supported and repeat an explicit per-peer port on 7.17.2. On CHR 7.17.2, 7.25.3 and 7.26rc4, IPv4 reset stored `::`. The preview includes a second command to restore the requested IPv4 address and any supplied comment on the same row. The two commands can be interrupted. Check the destination on the router if confirmation fails. IPv6 uses one command. Use `edit_routeros_item` for a single field change.

For example, to add a [remote VTEP](https://manual.mikrotik.com/docs/cli-reference/interface/vxlan/vteps/) on an IPv6 tunnel named `vx6`, call `add_routeros_item` with these arguments.

```json
{
  "menu": "/interface/vxlan/vteps",
  "properties": { "interface": "vx6", "remote-ip": "2001:db8::2" },
  "confirm_menu": "/interface/vxlan/vteps"
}
```

[RouterOS ignores destinations of the opposite family](https://manual.mikrotik.com/docs/bridging-and-switching/vxlan/). Check `ignored_vteps` in `audit_evpn_vxlan` after changing a tunnel address. A null result means the address family or the remote table could not be verified. An empty list alone does not establish connectivity.

### BGP VPN route exchange

Use `add_routeros_item` for [BGP VPN entries](https://manual.mikrotik.com/docs/cli-reference/routing/bgp/vpn/). Supply the exact VRF and BGP instance names, a route distinguisher and a label policy of `per-vrf` or `per-prefix`. This example stages the entry disabled.

```json
{
  "menu": "/routing/bgp/vpn",
  "confirm_menu": "/routing/bgp/vpn",
  "properties": {
    "name": "blue-vpn",
    "instance": "fabric",
    "vrf": "blue",
    "route-distinguisher": "65011:1",
    "label-allocation-policy": "per-vrf",
    "export.redistribute": "connected",
    "export.route-targets": "65011:1",
    "import.route-targets": "65011:2",
    "disabled": true
  }
}
```

On RouterOS v7 before 7.20, omit `instance`. Optionally set `import.router-id` to an IPv4 address or the exact name from `/routing/id`. Use `unset: ["import.router-id"]` to clear it. Select the corresponding identifier in `read_routeros_table` for the device version. RouterOS 7.17.2 rejects `slaac` in `export.redistribute`. The VPN menu also excludes `bgp-mpls-vpn`.

A route distinguisher separates overlapping prefixes. Route targets control which routes a VRF imports. Review both directions and the filter chains before enabling the entry. [Matching route targets can exchange routes on the same router](https://manual.mikrotik.com/docs/user-guides/routing-and-networking-protocols/vrf/) without an established BGP peer. Verify the resulting IPv4 and IPv6 routes in each VRF. Reset clears omitted targets, filters, redistribution sources and the legacy import router ID.

### EVPN bundles

Use the exact BGP instance name. A single VNI can use automatic route targets. For [an EVPN bundle](https://manual.mikrotik.com/docs/cli-reference/routing/bgp/evpn/), specify a route distinguisher and both route target lists before enabling it. For example, stage this entry with `add_routeros_item`.

```json
{
  "menu": "/routing/bgp/evpn",
  "confirm_menu": "/routing/bgp/evpn",
  "properties": {
    "name": "tenant-a",
    "instance": "fabric",
    "vni": "1010-1020,1030",
    "rd": "192.0.2.1:1010",
    "import.route-targets": "65011:1010,65011:1030",
    "export.route-targets": "65011:1010",
    "disabled": true
  }
}
```

Use decimal values without leading zeroes to avoid octal conversion. RouterOS accepts unsigned 32-bit EVPN identifiers, while VXLAN interfaces use 1..16777215. A two-byte AS allows a 32-bit suffix. A four-byte AS or IPv4 address allows 0..65535.

Check `rd`, `import.route-targets` and `export.route-targets` with `read_routeros_table` before using `set_routeros_item_enabled`. Reset clears omitted targets. In `audit_evpn_vxlan`, VNI 1015 matches this bundle. Check `missing` for absent fields. An empty `evpn` list means no match. A null result means the table was unavailable or exceeded the 128-row audit limit.

## Reset one disabled firewall rule

Use `reset_routeros_properties` for a static, disabled rule in the IPv4 or IPv6 `filter`, `nat`, `mangle` or `raw` table, or in Bridge `filter` or `nat`. Use `reset_firewall_rule_counters` to clear counters alone. Resetting rule properties can remove match conditions and broaden a rule. The existing comment can survive a reset. Supply `"comment": ""` to clear it.

1. Read the rule table and select the stable `.id`. Check the current chain, action and all matchers. A display position is not a stable ID.
2. Pass the menu alone to see the field list. For device support, call `describe_routeros_fields` with `operation="reset"` and `live=true`.
3. Preview the replacement with the same stable ID, an explicit chain and action, and `disabled=true`. Use the exact RouterOS field names. Replace all example values with reviewed ones.

```json
{
  "menu": "/ip/firewall/filter",
  "id": "*A",
  "properties": {
    "chain": "forward",
    "action": "drop",
    "disabled": true,
    "protocol": "tcp",
    "dst-port": "443",
    "src-address": "192.0.2.0/24",
    "comment": "Review before enabling"
  }
}
```

4. Review the command, then repeat the exact request with its `confirm_target`. Changes to the saved rule invalidate the preview. The router rechecks its disabled and static flags before executing.
5. Read the complete rule and check its position before separately enabling it. Verification covers the requested fields on the disabled rule. It cannot establish the effect on traffic.

Supply exact interface or interface list names. A [Bridge filter](https://manual.mikrotik.com/docs/cli-reference/interface/bridge/filter/) takes one port or range per port matcher. For an [IP filter](https://manual.mikrotik.com/docs/cli-reference/ip/firewall/filter/), a comma-separated port list is also valid. Packet capture actions and creation selectors such as `copy-from` and `place-before` are excluded from reset.

On RouterOS 7.17.2 the tool reads the rule by ID with `get` because `print as-value` omits the flags required to confirm that a rule is disabled and static. A missing flag or an ID mismatch cancels the reset.

For IPv4 and IPv6 address-list actions, use `address_list_timeout` on create and update or `address-list-timeout` on reset. Use whole seconds up to `21474836s`, `none-static` for a persistent entry or `none-dynamic` for an entry that lasts until reboot. RouterOS also treats `0s` as `none-dynamic`. The tools reject fractional seconds because RouterOS truncates them and can turn a short expiry into an entry that lasts until reboot.

For [IPv4 NAT](https://manual.mikrotik.com/docs/cli-reference/ip/firewall/nat/), `randomise_ports` requires `action=endpoint-independent-nat` and UDP in either `srcnat` or `dstnat`. Use `same_not_by_dst` only with `action=same`. When copying a rule or changing a single option, check the source rule's action and protocol. The tool reads inherited values by ID before writing.

## Inspect route selection and test a filter

Pass one address or prefix, or up to 64 destinations in `dsts`, to `get_routing_discourse`. For example, `{"dsts":["192.0.2.0/24","2001:db8::/32"],"as_value":true}` returns the router's combined `text`. An empty string means no matching route. When `truncated` is true, request fewer destinations.

For a [numeric AS path test](https://manual.mikrotik.com/docs/cli-reference/routing/filter/test-as-path-regexp/), call `review_routing_filter` with the following input.

```json
{
  "request": { "operation": "test", "regexp": "64512", "path": [64513], "as_value": true }
}
```

The `result` string is `no match` here. Compare it explicitly with `match`. Pass an empty array to test an empty path.

**The [filter wizard](https://manual.mikrotik.com/docs/cli-reference/routing/filter/filter-wizard/) creates a rule.** Before using `request.operation=wizard`, check that no protocol or jump references the new `mcp-review-` chain. Repeat its name in `request.confirm_unused_chain`. With `request.as_value=true`, the tool compares the wizard's `result` with the stored `rule`. Inspect the chain before attaching it or retrying an uncertain write. Use `describe_routeros_fields` with `live=false` to discover the output fields without running the wizard.

On CHR 7.25.3 and 7.26rc4, a confirmed `/routing/filter/sync` through `run_routeros_service_action` returned `[]` with `as_value=true`. Verify routing separately. CHR 7.17.2 lacked sync and the wizard. All three builds returned a device error for `/routing/nexthop/dump-dot` through `run_routeros_health_check`, even with `as_value=true`.

## Reset a routing filter or DNS adlist

Use `list_routing_filter_rules` to read the stable ID of a [routing filter rule](https://manual.mikrotik.com/docs/cli-reference/routing/filter/rule/).
A position can change after another operator inserts a rule. The add, update, toggle and remove tools resolve positions before writing.
For a single edit, pass `comment: ""` to clear the comment or `rule: ""` to clear the expression. Review the chain before enabling an empty rule.

For a reset, preview `reset_routeros_properties` with the actual ID and the intended chain, expression and disabled state.
On CHR 7.26rc4 an omitted comment survived reset. Set it explicitly if it must change.

```json
{
  "menu": "/routing/filter/rule",
  "id": "*A",
  "properties": {
    "chain": "lab",
    "rule": "if (dst-len > 24) { reject }",
    "disabled": true,
    "comment": "Review before enabling"
  }
}
```

For a disabled [DNS adlist](https://manual.mikrotik.com/docs/cli-reference/ip/dns/adlist/), use `menu: "/ip/dns/adlist"` and supply `disabled: true` with one existing router file or one HTTPS URL of the same source type.
Omitting the source can erase it. The tool rejects duplicate sources and requests `ssl-verify=yes` for URLs.
Check the preview and repeat the request with its `confirm_target`. Source verification confirms the saved row and disabled state.
CHR 7.26rc4 omitted the TLS setting on readback. Check the certificate and import status separately.

## Manage routing filter lists

Use `add_routing_filter_num_list` to add one [number or inclusive range](https://manual.mikrotik.com/docs/cli-reference/routing/filter/num-list/). Pass decimal text such as `"0-4294967295"` or hexadecimal such as `"0xFA"`. The maximum is `18446744073709551615`. Avoid leading zeroes because RouterOS interprets `0010` as 8. Use the ID returned by the add tool or `list_routing_filter_num_lists` to remove one row. A position refers to the full table, including other lists.

For a new community row, call `add_routeros_item` with `list` and either `communities` or `regexp`. A copy can inherit the matcher. Use `edit_routeros_item` to replace it. A regular expression matches existing communities. To append or set values in a filter rule, supply concrete communities.

| Menu                                                                                                        | Example for `communities`                            |
| ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| [community-list](https://manual.mikrotik.com/docs/cli-reference/routing/filter/community-list/)             | `"65000:1,no-export,local-as"`                       |
| [community-large-list](https://manual.mikrotik.com/docs/cli-reference/routing/filter/community-large-list/) | `"4294967295:42:0,65000:1:2"`                        |
| [community-ext-list](https://manual.mikrotik.com/docs/cli-reference/routing/filter/community-ext-list/)     | `"rt:65000:100,soo:192.0.2.1:12,0xffffffffffffffff"` |

CHR 7.17.2, 7.25.3 and 7.26rc4 accept `no-export-subconfed` for the documented `local-as` name. The tool translates it before writing. Pass raw extended communities as strings to keep all 64 bits. RouterOS clamps positive inputs above the signed 64-bit maximum. The tool sends the equivalent signed value and checks the unsigned result.

On these three versions, all four lists retained omitted properties on reset and ignored `place-before`. The tools reject a placement request before adding a row. To clear a community matcher use `unset` with the active field, or explicitly clear both with `["communities", "regexp"]`. Native `!regexp` can restore older values. The tool writes an empty community list and verifies both fields. Review dependent routing rules before changing an active row.

## Set a routing selection rule

Use `add_routeros_item` with `/routing/filter/select-rule`. Supply a `chain` and one [selection action](https://manual.mikrotik.com/docs/cli-reference/routing/filter/select-rule/). For example, set `properties` to `{"chain":"lab","do-select-num":"distance>smallest-none-best","disabled":true}`. Grouping takes a target chain, as in `"do-group-prfx":"dst>next"`. Use `describe_routeros_fields` to list the supported properties and comparisons.

A copy can inherit the action. To replace it, send just the new action in `edit_routeros_item`. An edit that only changes the comment preserves the action. A reset requires both the chain and the action, and can enable the rule if you omit `disabled`.

## Read one property by CLI path

`find_tools` recognizes a single [RouterOS get or find command](https://manual.mikrotik.com/docs/management-tools/console/) as well as a simple `:put [...]` around it. A bare menu request can still suggest a dedicated summary. For a specific property, keep the exact case of the field and the row ID.

| CLI query                                           | Tool                     | Arguments                                                                                |
| --------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------- |
| `:put [/system/resource/get version]`               | `read_routeros_settings` | `{"menu":"/system/resource","value_name":"version"}`                                     |
| `/disk get *B slot`                                 | `read_routeros_table`    | `{"menu":"/disk","id":"*B","value_name":"slot"}`                                         |
| `/system script find where name="Daily"`            | `read_routeros_table`    | `{"menu":"/system/script","ids_only":true,"filters":[{"field":"name","value":"Daily"}]}` |
| `/system script get number=*A value-name=run-count` | `read_routeros_table`    | `{"menu":"/system/script","id":"*A","value_name":"run-count"}`                           |

Replace example IDs with the values returned by `find` on that device. In `print` and `find`, `where .id=*A` becomes the `id` selector. Simple comparisons use `filters`. Mixed, grouped or negated conditions use `where`. The [script repository](https://manual.mikrotik.com/docs/cli-reference/system/script/) supports explicit metadata fields `name`, `owner`, `policy`, `dont-require-permissions`, `run-count`, `last-started` and `invalid`. The inventory reader excludes source and comments. Compound scripts do not produce a field lookup example.

For `/container print show-ids proplist=name,arch,stopped`, use `read_routeros_table` with `{"menu":"/container","fields":["name","arch","stopped"]}`. Each row includes its `.id`. Use `ids_only` for `find` or to group IDs with `group_by`.

## Identify a scheduled action or a running script

Use explicit fields in `read_routeros_table` to check who configured a task, which saved script is running or who made a change. These fields are read-only.

| Menu                                                                             | Fields to request             | Meaning                                                               |
| -------------------------------------------------------------------------------- | ----------------------------- | --------------------------------------------------------------------- |
| [Scheduler](https://manual.mikrotik.com/docs/cli-reference/system/scheduler/)    | `name,owner,policy`           | Owner and configured permissions of the scheduled entry               |
| [Script jobs](https://manual.mikrotik.com/docs/cli-reference/system/script/job/) | `script,owner,policy,started` | Saved script name, execution owner, active permissions and start time |
| [History](https://manual.mikrotik.com/docs/cli-reference/system/history/)        | `action,by,time`              | Recorded action, user and time of the change                          |

For example, `/system script job print proplist=script,policy where script="Daily Job"` matches the complete name. Both `list_script_jobs` and the table reader compare names as text because RouterOS accepts unique prefixes. Use `script~"^Daily"` in the table reader to request a pattern explicitly. A saved script ID in a table condition such as `script=*A` identifies the definition. The job row's own `.id` identifies one live execution.

An inline job can lack a saved script name. Active permissions can differ from the policy stored on the script. These projections exclude event code, script source, session traces and undo or redo commands.

## Read a property with find

The [RouterOS address example](https://manual.mikrotik.com/docs/developer-guides/scripting/scripting-examples/) uses `/ip address get [find interface="ether1"] address`. In `read_routeros_table`, combine `value_name` with `where` or `filters`.

```json
{
  "menu": "/ip/address",
  "where": "interface=ether1",
  "value_name": "address"
}
```

The router must return exactly one matching ID. If an interface has several addresses, use `ids_only=true` without `value_name` to inspect the matches, then narrow the condition or read by ID. The lookup and property read run separately. The second command checks that the selected ID still exists.

`find_tools` accepts a single local `[find …]` in the row position or after `number=`. For example, `[find interface=ether1 disabled=no]` selects rows matching both conditions. Use `[find where (interface=ether1 or interface=ether2) and !disabled]` for grouped conditions. Only public columns can be filtered. Omit scripts, variables and additional commands.

## Read rows by exact name

On tables with a public `name` column, `read_routeros_table` can resolve [item names](https://manual.mikrotik.com/docs/management-tools/console/) to stable IDs. Use `item_name` for a single `get` or `from` for a [print selection](https://manual.mikrotik.com/docs/developer-guides/scripting/).

| CLI query                                                        | Arguments                                                                         |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `/user print from=admin`                                         | `{"menu":"/user","from":["admin"]}`                                               |
| `/interface bridge get number="Lab and C" value-name=mtu`        | `{"menu":"/interface/bridge","item_name":"Lab and C","value_name":"mtu"}`         |
| `/interface bridge print from="Lab and C,*4,LabA" proplist=name` | `{"menu":"/interface/bridge","from":["Lab and C","*4","LabA"],"fields":["name"]}` |

Use the full name with its original case. For files supply the full path, even when the displayed name is relative. A name must match exactly one row. If several rows share a name, use `ids_only` with a name filter and select a stable ID from the results.

A `from` list accepts up to 100 distinct rows. Filtering keeps the requested order before pagination unless you specify sorting. The tool rejects abbreviated names, numeric console positions, duplicate selections and a name that points to an ID already in the list. A missing name stops the read. On CHR 6.49.18 and 7.17.2 the tool compares each resolved ID individually because a list of quoted IDs can return zero matches.

## Compare public table fields

Use up to eight `filters` with `read_routeros_table`. Each condition runs on the router before sorting, counting, grouping and paging. The default matches all conditions. Set `filter_logic` to `or` to match any condition. A separate `id`, `from`, `chain` or `entry_type` still restricts the whole group.

For example, `/ip route print proplist=dst-address,distance where distance>=10 and dst-address in 198.51.100.0/24` selects routes inside a network.

```json
{
  "menu": "/ip/route",
  "fields": ["dst-address", "distance"],
  "filters": [
    { "field": "distance", "operator": ">=", "value": "10" },
    { "field": "dst-address", "operator": "in", "value": "198.51.100.0/24" }
  ]
}
```

- Use text values for [RouterOS comparisons](https://manual.mikrotik.com/docs/developer-guides/scripting/) with `=` (default), `!=`, `<`, `<=`, `>`, `>=` or `~` (pattern). Omit `operator` when using true for a flag or false for its negation.
- Use `contains` for the reverse test, such as `192.0.2.5 in dst-address`. RouterOS determines membership. On CHR 7.25.3 and 7.26rc4, `41 in vlan-ids` did not match a row storing the range `41-43`.
- For installed IPsec SAs use simple `and` conditions with AH and ESP flags.

### Group conditions in a table read

Send the part after the CLI `where` keyword in `where`. Omit `filters` and `filter_logic`. This example selects disabled bridges named LabA or LabB.

```json
{
  "menu": "/interface/bridge",
  "fields": ["name", "mtu"],
  "where": "(name=LabA or name=LabB) and disabled"
}
```

RouterOS evaluates `and` before `or`. Without the parentheses, the query would include LabA even if it were enabled. A separate `id`, `from` or menu selector applies to the whole group. For a list of IDs use `ids_only: true` with the same expression.

Use `!` before a flag or group, or compare a group to `true` or `false`. For example, `(name~"^Lab[AB]")=false` excludes both names. The parser accepts up to eight conditions and eight levels of parentheses. Only public fields and stable IDs are allowed. Scripts, substitutions and command separators are rejected.

## Identify a connected client

For [active PPP sessions](https://manual.mikrotik.com/docs/cli-reference/ppp/active/), use `get_ppp_active` for a summary. PPP profile, account and session `name_filter` values match a literal substring, so punctuation such as `.` and `+` is part of the name.

For an exact match, use `read_routeros_table`. This example returns row IDs.

```json
{
  "menu": "/ppp/active",
  "ids_only": true,
  "filters": [
    { "field": "name", "value": "branch.1" },
    { "field": "service", "value": "pppoe" }
  ]
}
```

Pass a returned `.id` as `id` with `value_name="session-id"` to read the session number. RouterOS can print that number in hex and return it in decimal through `get`. Select `name` and `caller-id` explicitly when you need the username and originating address.

For [IPv4 assignments](https://manual.mikrotik.com/docs/cli-reference/ip/pool/used/) or [IPv6 delegations](https://manual.mikrotik.com/docs/cli-reference/ipv6/pool/used/), request `info` on `/ip/pool/used` or `/ipv6/pool/used`. Depending on the owner, it can identify a DHCP client, PPP user or local interface. Use the same field in an exact filter. The inventory summary omits `info`, but a PPPoE `owner` can itself include a MAC address.

## Export selected configuration

For a [RouterOS configuration export](https://manual.mikrotik.com/docs/getting-started/configuration-management/), use `create_export` at the root or `export_section` for a menu. Supply `file` or `name`, with or without the `.rsc` suffix. To replace a router script, first keep a separate backup and pass its exact relative filename including `.rsc` as `confirm_overwrite`. When the router is short of storage, the tools save a separate file in the local vault. Keep `hide_sensitive` enabled.

Use `path` for one or more menus, with `!` for exclusions. In a section, use a relative child path or the full path starting with that section. For example, `section="/ip"` and `path="/ip/firewall/address-list"` select `firewall/address-list` within `ip`.

For `where`, select one table. RouterOS can include all child menus even when no parent row matches. Filtered exports use `/console inspect` to exclude every child menu and stop if inspection fails. RouterOS 7.26rc4 lists `where` in the root completion but rejects it there. The tools apply the filter to the selected table instead. This example exports enabled entries in one list.

```json
{
  "file": "branch-addresses",
  "path": "/ip/firewall/address-list",
  "where": [
    { "field": "list", "value": "branch" },
    { "field": "disabled", "value": false }
  ]
}
```

The same `path` and `where` selection works for `create_local_backup`. A filtered script contains only the requested portion of the configuration.

## List files in a directory

Use `list_files` with `{"path":"flash/logs","relative":true,"size_bytes":true}` to read names, types and exact sizes. Omit `size_bytes` for the RouterOS table. Neither form reads file contents.

Without `path`, RouterOS lists files recursively by default. Set `path` to `/` to list only the root directory. With a path, set `recursive` to `true` to include subdirectories. Set `show_hidden` to `true` to include hidden entries. When `relative` is true, use names relative to that directory in filters.

For a page of [file metadata](https://manual.mikrotik.com/docs/system-information-and-utilities/files/), use `read_routeros_table` with `{"menu":"/file","path":"flash/logs","recursive":true,"relative":true,"fields":["name","size","last-modified"],"order_by":"-name","order_scope":"table","limit":10}`. Use the same options with `count_only` or `ids_only` and omit the columns and sorting. A `from` list selects matching IDs within the directory even if the list includes files elsewhere.

To inspect RouterOS packages, select `package-name`, `package-version`, `package-architecture` or `package-build-time`. On CHR 7.26rc4, RouterOS omits these values for relative file names. The tool uses full paths for package queries and restores the requested relative names in the result.

## Reset SNMP notification settings

Use [SNMP settings](https://manual.mikrotik.com/docs/diagnostics-monitoring-and-troubleshooting/snmp/) to select collectors and the events they receive. Use `configure_routeros_settings` to change individual fields. Use `reset_routeros_properties` to clear omitted settings. Reset stops the agent. Review the preview before repeating the request with its `confirm_target`.

Read `/snmp/community` with `read_routeros_table`. Select an existing stable ID as `trap_community_id`. Never put a community name in the request or the reason. Replace the example ID, addresses and interface names with reviewed values.

```json
{
  "menu": "/snmp",
  "trap_community_id": "*A",
  "properties": {
    "enabled": false,
    "trap-version": 3,
    "trap-target": "192.0.2.10,2001:db8::10",
    "trap-generators": "interfaces",
    "trap-interfaces": "ether1,ether2",
    "vrf": "main"
  }
}
```

Keep `enabled=false` and specify `trap-version` on reset. Include any existing `engine-id-suffix` or explicitly clear it with an empty string. Changing the engine ID can interrupt SNMPv3 monitoring. Specify `vrf` if the agent currently uses a different routing table. When resetting with the `interfaces` generator, list the interfaces or explicitly choose `all`.

On CHR 7.26rc4, reset sometimes discarded an IPv6 `src-address`. The preview includes a second `set` for that address. The tool verifies stored settings after the write. Check community permissions and permitted source networks before separately enabling the service. Confirm receipt at each collector.

## Check one managed device with SNMPv3

Use `check_snmp_health` for one authorized SNMP agent. Keep `request.metric` set to `uptime` or `processor-load` for the built-in checks. To read a different numeric metric, use [GET](https://manual.mikrotik.com/docs/cli-reference/tool/snmp-get/) for a single instance or [WALK](https://manual.mikrotik.com/docs/cli-reference/tool/snmp-walk/) for one column. Find the OIDs on the monitored device with `print_mode="oid"` as described below.

The following request reads the used memory counter at the index observed on CHR. Replace the example address, user and credential placeholders with values for your read-only agent. Confirm the full address, including any VRF. Use a secure client for credentials.

```json
{
  "request": {
    "metric": "get",
    "oid": "1.3.6.1.2.1.25.2.3.1.6.65536",
    "address": "192.0.2.10",
    "confirm_address": "192.0.2.10",
    "user": "monitor",
    "authentication_password": "<authentication password>",
    "encryption_password": "<privacy password>",
    "as_value": true,
    "without_paging": true
  }
}
```

| Metric                                                    | OID                                                                            |
| --------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Agent uptime, interface count                             | `1.3.6.1.2.1.1.3.0`, `1.3.6.1.2.1.2.1.0`                                       |
| Host uptime, physical memory, CPU frequency               | `1.3.6.1.2.1.25.1.1.0`, `1.3.6.1.2.1.25.2.2.0`, `1.3.6.1.4.1.14988.1.1.3.14.0` |
| Processor load column                                     | `1.3.6.1.2.1.25.3.3.1.2`                                                       |
| Storage allocation units, size, usage and failures        | `1.3.6.1.2.1.25.2.3.1` plus column 4 through 7                                 |
| Interface MTU, speed, state and counters                  | `1.3.6.1.2.1.2.2.1` plus column 4, 5 or 7 through 21                           |
| Extended interface counters, speed and discontinuity time | `1.3.6.1.2.1.31.1.1.1` plus column 2 through 13, 15 or 19                      |

For example, walk `1.3.6.1.2.1.31.1.1.1.6` for received octets or append the interface index for GET. For GETNEXT, set `next=true` on a column or one of its instances. For a scalar, omit the final `.0` when using GETNEXT. The tool rejects missing values, responses crossing into another column and results above 64 KiB. It preserves 64-bit counters as text. Storage usage is measured in allocation units. Multiply by column 4 at the same index to obtain bytes.

Health reads require `version="3"` and `security="private"`. Both default to those values. The client uses SHA256 and AES by default. On CHR 7.25.3 the two commands accepted IPv4 and rejected IPv6 and VRF suffixes. On 7.26rc4 both address families worked with and without `@main`. On 7.17.2 the commands advertised only MD5 and SHA1, so this tool could not authenticate with SHA-2. The tool never retries a rejected address in another VRF.

## Read SNMP identifiers, DHCP activity and certificates

Use `read_routeros_table` with `{"menu":"/interface","print_mode":"oid","filters":[{"field":"name","value":"ether1"}]}` to list local [SNMP object identifiers](https://manual.mikrotik.com/docs/diagnostics-monitoring-and-troubleshooting/snmp/). For a singleton use `read_routeros_settings` with `{"menu":"/system/resource","print_mode":"oid"}`. Neither call contacts an SNMP agent or enables SNMP.

Start without `fields` to discover the OID names available on this device. Then select names such as `bytes-in` or `used-memory`. Filters and `order_scope: "table"` use ordinary table fields before paging. A row with only `.id` has no matching OIDs.

For [DHCP clients, servers and relays](https://manual.mikrotik.com/docs/network-management/dhcp/), request a native layout with `print_mode` set to `brief`, `detail`, `terse` or `value-list`. Use `show_ids=true` to see stable IDs, except with `value-list`. Terse output stops at 100 matches or 16 KiB. On RouterOS 6 omit both layout options. Lists omit event scripts and reconfiguration keys.

| Menu        | Tool                     | Example arguments                                                                          |
| ----------- | ------------------------ | ------------------------------------------------------------------------------------------ |
| IPv4 client | `list_dhcp_clients`      | `{"exact_interface":"ether1","status_filter":"bound","print_mode":"brief"}`                |
| IPv6 client | `list_ipv6_dhcp_clients` | `{"interface_filter":"ether1","status_filter":"requesting-info...","print_mode":"detail"}` |
| IPv4 server | `list_dhcp_servers`      | `{"exact_name":"office","print_mode":"terse","show_ids":true}`                             |
| IPv6 server | `list_ipv6_dhcp_servers` | `{"dynamic":false,"print_mode":"value-list"}`                                              |
| IPv4 relay  | `list_ip_dhcp_relays`    | `{"interface_filter":"bridge","disabled":"no","print_mode":"brief"}`                       |
| IPv6 relay  | `list_ipv6_dhcp_relays`  | `{"exact_name":"uplink","invalid":true,"print_mode":"detail"}`                             |

On RouterOS 7 before 7.25, the DHCP service tools check which public columns the device supports before listing rows or verifying writes. A single unsupported column can hide a successful write. If verification fails, check the returned ID before creating another row.

For [DHCP servers](https://manual.mikrotik.com/docs/cli-reference/ipv6/dhcp-server/), [relays](https://manual.mikrotik.com/docs/cli-reference/ip/dhcp-relay/) and [alerts](https://manual.mikrotik.com/docs/cli-reference/ip/dhcp-server/alert/), specify the complete interface name when creating, copying or moving a row. Check the stable ID after a change. Server detail reads omit lease and binding scripts. When using `setup_dhcp_server`, check the preview first. Direct setup requires an address on that exact interface and verifies the assigned interface and pool before enabling the server.

Use the complete interface name with the [IPv4 client](https://manual.mikrotik.com/docs/cli-reference/ip/dhcp-client/) and [IPv6 client](https://manual.mikrotik.com/docs/cli-reference/ipv6/dhcp-client/) tools, including add and copy destinations. The DHCPv6 `client_id` also accepts a stable row ID such as `*A`. When changing a client, refresh the list if the tool cannot identify one row. Detail reads omit scripts and reconfiguration keys.

Use `renew_dhcp_client` with `release=true` to release an IPv4 lease. DHCPv6 has separate `renew_ipv6_dhcp_client` and `release_ipv6_dhcp_client` tools. Check the client status after the request to confirm a new lease. For delegated prefixes, `unfollow_ipv6_prefix` needs the exact client interface and clears a script only when its marker matches the selected list.

Client filters accept the complete RouterOS status or its spelling without the trailing dots. For example, `requesting` selects `requesting...` and `requesting-info` selects `requesting-info...`. RouterOS can match a stopped client when given an ambiguous status directly.

The IPv4 client keeps `interface_filter` for RouterOS patterns. Use `exact_interface` there and `interface_filter` on the other five tools for a complete interface name. For servers and relays use `exact_name` or a `name_filter` pattern. A boolean flag uses the native bare or negated form. For example, `dynamic=false` matches `!dynamic`, including rows where the flag is absent. The string `"no"` asks for `dynamic=no` and can exclude those rows. Omit the corresponding `*_only` switch when passing an explicit flag.

For [DHCP leases](https://manual.mikrotik.com/docs/cli-reference/ip/dhcp-server/lease/) and [IPv6 bindings](https://manual.mikrotik.com/docs/cli-reference/ipv6/dhcp-server/binding/), `print_mode: "active"` changes the displayed columns. Waiting rows remain visible. Add `filters: [{"field":"status","value":"bound"}]` to select bound rows.

Use `list_dhcp_networks`, `list_dhcp_leases` or `list_ipv6_dhcp_bindings` for native `brief`, `detail`, `terse` and `value-list` layouts. The default is `detail` with IDs. RouterOS omits IDs in `value-list`. Terse output stops at 100 matches or 16 KiB.

For a new fixed DHCPv6 binding on CHR 6.49.18 or 7.17.2, `add_ipv6_dhcp_binding` supplies `prefix-pool=static-only` when you give an address or prefix without a pool. An explicit pool takes precedence and copies inherit their source pool. RouterOS 6 supports prefix delegation only. Omit `ia_type` or use `pd`. Reads with IDs on this version return named values.

- For IPv4 use `{"server":"all","dynamic":false,"print_mode":"active"}` to show active columns for shared static leases, including rows without a stored server. Omit `server` to include leases assigned to specific servers too. Use `status: "bound"` to select bound leases.
- For DHCPv6 use `{"duid":"0x00030001020000000011","iaid":"0x11","ia_type":"pd"}` to select a delegated prefix when one client has several associations. Use `ia_type: "na"` for an address. `iaid: 0` is valid. Use `duid_filter` instead of `duid` for a pattern.

For `/certificate` use `entry_type: "active"` or `entry_type: "inactive"`. RouterOS selects the certificates before counting, grouping or paging. Both selections exclude unsigned templates. Omit `entry_type` to include templates.

## Read OpenFlow counters and interrupt distribution

Use `read_routeros_table` with `{"menu":"/openflow","print_mode":"fast-path"}` for switch packet and byte counters. On [flows](https://manual.mikrotik.com/docs/cli-reference/openflow/flow/), select `switch`, `table-id`, `match`, `actions`, `info` or `duration` explicitly. For groups and meters, the `id` column is the OpenFlow identifier. Use the RouterOS `.id` as the tool's `id` input.

For [interrupts](https://manual.mikrotik.com/docs/cli-reference/system/resource/irq/), use `{"menu":"/system/resource/irq","print_mode":"per-cpu-count"}`. Each row lists the IRQ, its users, total count and per-CPU counts. To check affinity, select `cpu` and `active-cpu`. The table displays automatic selection as `auto`. Use `value_name` and `as_string: false` for the raw value.

## Configure an OpenFlow switch or port

On [OpenFlow](https://manual.mikrotik.com/docs/cli-reference/openflow/), set `datapath-id` to a number from 0 to 65535 followed by a slash and a MAC address, such as `22/02:00:00:00:00:22`. For two controllers use `tls/192.0.2.1/6653,tls/2001:db8::1/6653`. Supply the controller certificate settings explicitly and verify trust before enabling the switch. Set `passive-port` to `disabled` or a port from 1 to 65535. A switch `port-id` ranges from 1 to 4294967040. When copying a port, supply a free interface. The port ID must be unique on the destination switch.

On CHR 7.26rc4 the switch accepted `unset` for `certificate`, `verify-peer` and `isolate-controllers` but kept the old settings. The tool checks the saved values. If an edit is unconfirmed, read the row and specify the desired values directly.

For `reset_routeros_properties` include `disabled` and the switch's `name`, `datapath-id` and `verify-peer`. For a static port include `disabled`, `interface`, `switch` and `port-id`. Omitted settings can revert to defaults. Review the preview before submitting `confirm_target`.

## Set queue limits and verify the saved values

Select a [queue type](https://manual.mikrotik.com/docs/cli-reference/queue/type/) before choosing its parameters. For example, pass `{"name":"lab","kind":"fq-codel","fq_codel_target":"1.5ms","fq_codel_memlimit":"1.5MiB"}` to `create_queue_type`. The tool sends 1572864 bytes because CHR 7.26rc4 truncated `1.5MiB` to 1 MiB. Rates use decimal bits per second.

Use `list_queue_types` with `print_mode=detail` and `show_ids=true` before copying or resetting. Filter by `exact_name`, `kind_filter` or `default`. The value-list layout omits IDs. CHR 6.49.18 lacks CAKE, CoDel and FQ-CoDel.

PCQ limits use KiB. The native CLI stored `50K` as 50000 KiB on CHR 6.49.18, 7.17.2 and 7.25.3, and as 50 KiB on 7.26rc4. The tools send `50` for `50K`, `50KiB` or `50`. When checking saved settings, PCQ classifier order is irrelevant. CAKE overhead presets retain order and repeated VLAN tags.

A CAKE preset can override manual settings, including on a copy. To replace both presets, pass `{"name":"lab-cake","cake_rtt_scheme":"none","cake_rtt":"15ms","cake_overhead_scheme":"","cake_overhead":32}` to `update_queue_type`. Check the saved values with `get_queue_type`. Other queues may share this type.

[Simple queues](https://manual.mikrotik.com/docs/cli-reference/queue/simple/) accept upload/download pairs such as `1M/5M`. A single value applies in both directions. [Queue tree](https://manual.mikrotik.com/docs/cli-reference/queue/tree/) limits take a single value. Use whole seconds for burst times and increments of 0.001 for bucket sizes. `read_routeros_table` displays `0.235` for a tree bucket or simple queue total bucket. Set `as_string` to `false` with `value_name` to read the raw `235`.

Use exact queue type and parent names or stable IDs. RouterOS may expand a partial name to an unintended match. Tree parents can also be interfaces or `global`. When copying a simple queue, use `place_before` to choose its position and check the returned ordering.

For a simple queue, specify a schedule such as `"08:00-17:30,mon,tue"` with whole seconds and weekdays. Use a catch-all target (`0.0.0.0/0` or `::/0`) on its own. To remove an existing destination, pass `{"name":"lab","unset":["dst"]}` to `update_simple_queue`. Setting `dst` to a /0 can leave the old destination in effect.

Use `get_queue_interface` to inspect the [interface assignment](https://manual.mikrotik.com/docs/cli-reference/queue/interface/). The update checks the configured `queue`. Check `active-queue` separately to see what the interface uses. Resetting the assignment without a queue checks it against `default-queue`.

To clear a burst limit, use `unset: ["burst-limit"]` on the update tool. It sends `0/0` for a simple queue and `0` for a tree. A full reset also changes omitted settings. Supply `name` and the intended `disabled` state together with `target` for simple queues or `parent` for trees. For queue types, supply `name` and include `kind` when setting algorithm parameters. A name-only reset retains the algorithm and resets its parameters. If a write is unconfirmed, read the saved values before retrying.

## Check account limits

Use `read_routeros_table` with `fields` set to `["limit-bytes-in", "limit-bytes-out"]` on `/ppp/secret` or `/ip/hotspot/user`. [PPP](https://manual.mikrotik.com/docs/cli-reference/ppp/secret/) counts bytes per session. [HotSpot](https://manual.mikrotik.com/docs/cli-reference/ip/hotspot/user/) counts across sessions and also supports `limit-bytes-total`. A zero limit is unlimited.

On create or update, supply a decimal string for byte limits above `9007199254740991`, up to `"9223372036854775807"`. Table reads return integers outside the safe JavaScript range as strings. Keep those strings intact when filtering or copying values.

On CHR 7.26rc4, even a comment or state change can truncate omitted PPP byte limits to 32 bits. `update_ppp_secret`, `edit_routeros_item` and `set_routeros_access_enabled` preserve and check both limits on the same row. After an unconfirmed change, read the row before retrying.

For [HotSpot profiles](https://manual.mikrotik.com/docs/cli-reference/ip/hotspot/user/profile/), read `shared-users`, `session-timeout` and `mac-cookie-timeout` on `/ip/hotspot/user/profile`. Set `shared-users` to a device count from 1 through 2147483647, or use `unlimited` (0). Cookie settings expose timing and policy only.

## Read a serial PPP modem

Use `list_serial_ppp` to find the client ID. Pass that `id` and `action="/interface/ppp-client/info"` to `diagnose_routeros_item`. The first reading can arrive before the modem responds. The tool takes the final reading from a three-second sample and returns the manufacturer, model and revision when available.

The optional [user command](https://manual.mikrotik.com/docs/cli-reference/interface/ppp-client/info/) accepts `AT+CSQ` for signal quality or `AT+CGMR` for firmware revision. RouterOS may report the signal as `signal-strength` and `frame-error-rate` instead of a `user-command` line. For a direct query, use `inspect_lte_modem` with `interface_type="ppp-client"` and the same command in `input`.

### Save one serial modem reading

Use `save_routeros_diagnostic` to save a private text file on the router. For example, after checking the serial client ID, use

```json
{
  "action": "/interface/ppp-client/info",
  "id": "*3",
  "proplist": ["model", "revision", "signal-strength"],
  "file": "modem.txt",
  "confirm_target": "/interface/ppp-client/info modem.txt",
  "reason": "Record signal quality before relocating the modem"
}
```

For an existing file, add `append: true` and use `"/interface/ppp-client/info modem.txt append"` as the confirmation. The native [PPP info](https://manual.mikrotik.com/docs/cli-reference/interface/ppp-client/info/) command can write empty labels before the modem responds. The tool samples for three seconds and writes once when at least one requested field has a value. Other fields can still be empty. It leaves the file untouched if all samples are empty.

Use `describe_routeros_fields` with `menu="/interface/ppp-client"` and `operation="info"` for the allowed `file_output.columns`. The file omits subscriber and serial identifiers, cell IDs, the operator and user commands. The tool refuses file output on drivers without column selection or the required sampling options.

## Sample WiFi driver diagnostics

Radio measurements can interrupt service. Use an authorized local radio with an independent management route. To see the available columns before sampling, call `describe_routeros_fields` with the menu, operation and `live=true`. This checks completion without starting a measurement.

For a [WiFi frequency survey](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/flat-snoop/), pass the current bound radio ID to `sample_routeros_radio`. Replace `*2` in both places.

```json
{
  "action": "/interface/wifi/flat-snoop",
  "id": "*2",
  "confirm_target": "/interface/wifi/flat-snoop *2",
  "duration": "2s",
  "freeze_frame_interval": "1s",
  "filter_type": "frequency",
  "proplist": ["frequency", "bss-count", "sta-count"],
  "as_value": true
}
```

The default survey reports access point and station counts per frequency. Use `filter_type` with `bsss` for access point signal metrics, `stas` for station metrics or an array of distinct list names. Include `type` to distinguish rows when combining lists. Choose up to six columns. The default measurement window is three seconds and the refresh interval must fit inside it.

For [legacy Wireless](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/snooper/flat-snoop/), use `/interface/wireless/snooper/flat-snoop` in both `action` and `confirm_target`, supply the legacy interface ID and omit `filter_type`. For channel load, select `channel`, `use`, `noise-floor`, `frequency-network-count` and `frequency-station-count`.

The [WiFi sniffer](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/sniffer/) requires a capable bound radio. The action `/interface/wifi/sniffer` returns only `size` and `type`. The optional `filter` accepts a single named frame class such as `retry`. The tool sets `show_frame` to `no` and excludes file recording and streaming.

## Read WiFi development metrics

Use `sample_routeros_radio` with [`/interface/wifi/devel`](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/devel/) on a bound interface. Read its current `.id` from `read_routeros_table` on `/interface/wifi`. Confirm the exact ID with the operator before sampling. The driver may interrupt service.

```json
{
  "action": "/interface/wifi/devel",
  "id": "*8",
  "confirm_target": "/interface/wifi/devel *8",
  "mode": "sta",
  "duration": "1s",
  "freeze_frame_interval": "250ms",
  "as_value": true
}
```

Use `ap` or `sta`, omit both mode options for the default, or use `unset_mode=true` to send `!mode`. This command takes `number` and rejects `proplist`. Samples last up to three seconds. The tool returns only recognized numeric radio readings and withholds unknown output. On CHR 7.25.3 and 7.26rc4 the command parsed but the virtual interface was unbound. Actual readings depend on the radio and driver.

## Limit radio and sensor data

- `decode_bluetooth_sensor_sample` reads [one supplied advertisement](https://manual.mikrotik.com/docs/internet-of-things/bluetooth/). For an encrypted MikroTik tag, supply its 32-digit hexadecimal `mtik_key` through a trusted client. Verify the key independently. RouterOS can return plausible values for a wrong key. The dashboard omits the sample and key.
  - Temperature is in °C, battery level in percent, voltage in volts, acceleration in g, signal strength in dBm and uptime in seconds. Clients that previously scaled raw `as-value` readings should remove that conversion.
- `read_modbus_holding_registers` reads one through eight registers. Match the instrument's register map, unit and transport before a read.
  - For TCP, supply `ip`, `unit`, `register` and `count`. Include a non-default port in `confirm_target`, for example `tcp 192.0.2.1:1502 1 8192 1`.
  - CHR 7.17.2 accepts a global polling `timeout` of 0 to 1000 ms and lacks `interframe-gap` and both receive switch offsets. For an individual TCP read, `timeout_ms` can start at 0 on that build. The tool caps it at 10000 ms. CHR 7.25.3 and 7.26rc4 accept 10 to 10000 ms for either timeout.
  - On these two newer builds, [Modbus settings](https://manual.mikrotik.com/docs/cli-reference/iot/modbus/) accept `rx-switch-offset` from -100 to 100 microseconds and `interframe-gap` from 0 to 1000 milliseconds. A single RTU read accepts a signed 32-bit `rx_switch_offset_us` on supported versions.
  - For [serial RTU](https://manual.mikrotik.com/docs/cli-reference/iot/modbus/transceive/), `register=8192` and `count=1` can also be expressed as `data="20000001"` or `values=[32,0,0,1]`. The two words are big-endian. Confirm `rtu 1 8192 1` for unit 1. Only function 3 is accepted. Conflicting ranges are rejected before contacting the router.
  - `as_value=true` returns JSON on routers with `:serialize` support. The returned `values` are 16-bit register readings. Their count must match the request.
- `test_lora_lab_transmitter` requests one fixed marker on a shielded bench. Confirm the approved channel and RF setup with the operator. Verify actual reception separately.
- `measure_legacy_radio_counters` requires a single test channel, headers-only mode, no file or streaming and an empty buffer. Sampling can interrupt service and leave metadata in radio memory. Use `test_wireless_alignment_audio` only when someone onsite expects the sound.
- `measure_legacy_channel_load` takes one [legacy channel sample](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/snooper/snoop/) with multi-channel mode off. It recognizes the BAND, FREQ, USE, BW, NET-COUNT and STA-COUNT layout. Only utilization and bandwidth reach the caller. An unrecognized layout is an error, never a zero-load reading.
- `save_lab_radio_headers` takes one fresh sample on an isolated bench and [saves it locally](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/sniffer/save/). Give the radio exclusive access. Checks cannot lock out another administrator. The buffer must start empty and finish with 1–128 rows, each for that interface with its own address as source or destination. The tool refuses streaming, multi-channel mode, preconfigured output files and occupied file names. Headers can identify devices. Protect the file and remove it when finished. Inspect the buffer and storage after any timeout.

## Keep benchmark fixtures isolated

`copy_lab_traffic_template` adds a standard or raw template by copying an existing, operator-approved fixture by stable ID. It never accepts or reads header or payload bytes. The local lab must have exclusive access, an enabled bridge named `mcp-lab` with no ports or IPv4 addresses, the generator port `mcp-bench` bound to it and no configured streams. The bridge and source template must carry the comment `approved-offline-fixture`. Copies have the marker `offline-copy`, so copying does not approve another source. The tool checks the new name, marker and port after creation. Review the local state before retrying a failed verification. Support for `copy-from` depends on the device.

`test_local_generator_fixture` uses the same isolated bench. It requires a pre-approved standard MAC-only template named `lab-selftest` and rejects a conflicting raw template. The [quick operation](https://manual.mikrotik.com/docs/cli-reference/tool/traffic-generator/quick/) requests a single 64-byte frame, capped at one packet per second for one second. It rechecks port binding and isolation on the router. Keep exclusive access throughout the test. The result describes only local TX and RX counts. A missing counter or unsupported interface is an error. This test cannot establish external throughput or reachability.

The standard MAC template creates a dynamic raw row. The tool requires a single matching dynamic row with the approved port, comment and 14-byte header length. A separate raw template cannot substitute for it. With `as_value=true`, only `tx-packet` and `rx-packet` are returned as JSON. The one-frame limits remain fixed. RouterOS 6.49.18 rejected the structured options. Device mode prevented execution on CHR 7.17.2, 7.25.3 and 7.26rc4. The JSON checks used simulated counters.
