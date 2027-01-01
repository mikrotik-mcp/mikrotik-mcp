---
title: "Wi-Fi security and channel diagnostics"
description: "Practical setup, operations and limits for Wi-Fi security and channel diagnostics."
---

The Wireless module supports `/interface wifi`, pre-7.13 `/interface wifiwave2`,
and legacy `/interface wireless` (including RouterOS v7 legacy drivers).
All calls use the selected MCP `device`; no external shell or transport is required.

## Non-disruptive LLM workflow

1. Call `check_wireless_support` if the driver's command path is unknown.
2. Call `list_wireless_interfaces`, then `get_wireless_interface(name)` for the
   SSID, profile references, country, configured channels and security overrides.
   Modern `print detail` includes inherited values from RouterOS 7.15 onward;
   the tool also reads `actual-configuration` when older releases expose it.
3. Read `list_wireless_security_profiles` or `get_wireless_security_profile(name)`
   for allowed WPA2/WPA3 methods, encryption, WPS and management protection.
   Passphrases, EAP passwords and encryption keys are masked.
4. Call `get_wireless_interface_status(interface)` for a bounded `monitor once`
   snapshot of the **actual operating channel**, state and driver statistics.
5. Call `get_wireless_registration_table(interface)` for detailed client evidence.

Report only fields returned by the router. A configured frequency list is not the
current operating channel. Allowed authentication methods are not proof of each
client's negotiated WPA version. A profile is not necessarily effective: interface
overrides take precedence. Missing fields mean unavailable evidence, not an open
network or a zero value; disabled/inactive radios may have no current channel.
Permission and transport failures are errors, not a reason to guess another stack.

## Select Wi-Fi interfaces on the dashboard

Use `read_routeros_dashboard` with [`show`](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/dashboard/show/) for the Wi-Fi summary. Set `request.id` to one stable ID from `/interface/wifi`, a list of IDs, or `"all"` to include every interface. RouterOS can skip a missing ID silently. The tool checks the full list before requesting the dashboard.

For an authorized network, [`show-logs`](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/dashboard/show-logs/) returns connection events and [`show-clients`](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/dashboard/show-clients/) returns per-client counts. Both require `request.authorized_network` and limit the fields returned. For example, to review failed connections on two interfaces over the last six hours, use this request.

```json
{
  "request": {
    "action": "/interface/wifi/dashboard/show-logs",
    "id": ["*3", "*5"],
    "authorized_network": true,
    "event": "failed",
    "time": "6h",
    "duration": "1s",
    "freeze_frame_interval": "250ms",
    "without_paging": true,
    "proplist": ["time", "reason", "signal"],
    "as_value": true
  }
}
```

`time` sets the lookback period. For a fixed range use `time_start` and `time_end` in router-local time, such as `2026-03-01 09:00:00`. The dashboard samples for one second by default. Choose a `duration` between 20ms and 5s and an optional `freeze_frame_interval` from 20ms up to the sample duration. Use whole milliseconds. Set `without_paging` to disable console paging. The result is the final snapshot. With `as_value: true`, counters and signal readings retain native numeric types and an empty history returns `[]`. Narrow the range or select fewer columns if JSON exceeds 8192 characters.

By default, the tool returns counters for clients or event details for logs. To include identifiers, explicitly request the relevant columns in `request.proplist`. Use `describe_routeros_fields` with menu `/interface/wifi/dashboard` and operation `show-clients` or `show-logs` to check the list for that action. Use `live: true` for completion on your router.

For a count alone, use `check_local_link_health` with `request.action="wifi-count"`, the same `request.id` selection and `authorized_network=true` at the top level.

### Wi-Fi history limits

Read [dashboard settings](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/dashboard/settings/) with `read_routeros_settings` and `menu="/interface/wifi/dashboard/settings"`. Empty `values` means the requested limits have no explicit overrides. On CHR 7.26rc4, `wifi-log-bytes` accepts 10,000 to 4,294,967,295 bytes. Use whole seconds from one hour to 4,294,967,295 seconds for `wifi-log-time`, such as `6h`.

Use `configure_routeros_settings` to change just one limit or remove it with `unset`. With `reset_routeros_properties`, repeat every limit that should remain. Review the preview before confirming. Shorter retention may discard old entries.

## RF surveys require approval

`scan_wifi_channels(interface, duration=5, confirm=true)` uses modern
`frequency-scan`; output may include channel frequency in MHz, networks, load (%),
noise floor and signal levels. `scan_wireless_networks` discovers nearby APs.
Both can disconnect Wi-Fi clients and require explicit user approval via
`confirm=true`, with a duration of 1–30 seconds. They are not read-only-safe.
Driver/version support varies; unsupported scan commands are reported as errors.

For modern radios, pass `frequency="2412,2432"` or a list of stepped MHz ranges
such as `"5180-5240:20,5500-5580:20"`. Optional `rounds` limits passes to 1–30.
The duration limit remains in place. Put `channel` first in `proplist`.
Set `save_file="office"` to keep a successful report with a unique suffix on
the router. The tool returns its filename. Otherwise it removes the temporary
report after reading it. A lost SSH connection only triggers retries of the
result reads. Modern surveys never tune the channel.

For [frequency surveys](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/frequency-scan/), use `without_paging: true` to disable paging. Set `as_value: true` for JSON with a `rows` array. The router writes the native measurements as JSON in this mode. When `save_file` is set, `saved_report` names the retained file. Check `warnings` for any temporary files that need manual cleanup. Omit `as_value` for the standard CSV report.

Use `get_wifi_radio_reg_info` with `radio`, `country` and `as_value: true` to read [regulatory ranges](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/radio/reg-info/) without starting a scan.

For a [spectrum sample](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/spectral-scan/) on a supported radio, use `sample_routeros_radio` with `action="/interface/wifi/spectral-scan"`, the stable interface ID, a MHz range such as `2400-2500` and the matching `confirm_target`. This may interrupt clients. Use `as_value: true` to keep native numeric values. Choose a narrower range or fewer columns if JSON exceeds 4096 characters. Paging is disabled by default for this action and WiFi devel. Use `without_paging: false` to omit the switch.

Use `describe_routeros_fields` with menu `/interface/wifi` and operation `frequency-scan` or `spectral-scan` to inspect allowed columns. Use `live: true` to query command completion without starting a scan.

**Legacy callers must now pass `confirm=true` to `tune_wifi_channel`**, including
when `apply=false`. The legacy monitor can interrupt clients even when the
channel stays unchanged. Use a duration from `"1s"` to `"30s"` (bare seconds
also work). Only `apply=true` requests tuning. Keep `freq` and `use` in the
column list and add `nf` for the noise floor. On both drivers, the optional
`freeze_frame_interval_ms` ranges from 20 ms to the survey duration.

## Set Wi-Fi radio chains

Check the [radio capabilities](https://manual.mikrotik.com/docs/wireless/wifi/) and keep a wired management connection. On the Wi-Fi driver, use `chains` for receive chains and `configuration_tx_chains` for transmit chains in `create_wireless_interface` or `update_wireless_interface`. For a [configuration profile](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/configuration/), use `chains` and `tx-chains` in `properties`. Choose supported indices from 0 through 7, for example `"0,1"`.

RouterOS sorts these lists. An empty string stores an empty list and can disrupt connectivity. To inherit settings on an existing [Wi-Fi interface](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/), use `unset: ["chains", "configuration_tx_chains"]`. For profile installation choose `indoor` or `outdoor`, or unset it to restore the default.

Use `describe_routeros_fields` with `live: true` to check the selected operation. On CHR 7.17.2, 7.25.3 and 7.26rc4, the Wi-Fi driver rejected `rx-chains`, `guard-interval` and `max-sta-count` despite their appearance in the CLI reference. Only the two later versions accepted `max-clients` in these tests. A successful readback on an unbound radio verifies stored settings only.

For `reset_routeros_properties`, supply the current name and `disabled: true`. Review the preview first. Omitted overrides can be lost. On 7.17.2 the tool checks the interface name before and after the reset and omits the redundant name assignment that causes RouterOS to reject the command.

### Driver-specific configuration

The CLI reference lists ten additional options for [profiles](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/configuration/) and [individual radios](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/). CHR 7.17.2, 7.25.3 and 7.26rc4 advertised none of them for add or set. Check the exact command on your target with `describe_routeros_fields` and `live: true`.

| Profile property          | Radio input                             | Accepted values                       |
| ------------------------- | --------------------------------------- | ------------------------------------- |
| `rx-chains`               | `configuration_rx_chains`               | Comma-separated indices 0 through 3   |
| `max-sta-count`           | `configuration_max_sta_count`           | Positive integer                      |
| `multicast-helper`        | `configuration_multicast_helper`        | `default`, `disabled`, `full`, `dhcp` |
| `guard-interval`          | `configuration_guard_interval`          | `any`, `long`                         |
| `load-balancing-group`    | `configuration_load_balancing_group`    | Group name                            |
| `hw-retries`              | `configuration_hw_retries`              | Nonnegative integer                   |
| `hw-protection-threshold` | `configuration_hw_protection_threshold` | Nonnegative integer                   |
| `frame-lifetime`          | `configuration_frame_lifetime`          | RouterOS duration such as `125ms`     |
| `disconnect-timeout`      | `configuration_disconnect_timeout`      | RouterOS duration such as `3s`        |
| `keepalive-frames`        | `configuration_keepalive_frames`        | `enabled`, `disabled`                 |

For a profile, pass the first column in `properties` to `add_routeros_item` or `edit_routeros_item`. For a radio, use the second column with `create_wireless_interface` or `update_wireless_interface` and `driver: "wifi"`. To inherit a setting, pass its name in `unset` to the corresponding edit tool. For example, the CLI field `configuration.rx-chains` uses `unset: ["configuration_rx_chains"]` on the radio.

Writes require the exact fields for the selected operation. The tools never substitute `chains` for `rx-chains` or `max-clients` for `max-sta-count`. They compare the requested overrides with the saved configuration on the same row. If verification fails, inspect the row before retrying. The write may already have taken effect.

## Manage security profiles

Use `set_wireless_security_profile(interface_name, security_profile)` to assign a
named profile. The tool checks the interface and profile before writing and
verifies the assignment afterwards. Changing authentication may disconnect clients.
Inspect overrides with `get_wireless_interface` before relying on inherited settings.

See the [official MikroTik Wi-Fi documentation](https://manual.mikrotik.com/docs/wireless/wifi/).

## Moving from `wireless` to `wifi`

RouterOS has two wireless drivers. The legacy `wireless` package uses
`/interface wireless`; the new `wifi` driver (first called wifiwave2) uses
`/interface wifi` and names almost every setting differently.

`plan_wireless_to_wifi_migration` reads the legacy configuration and returns the
commands for the new driver. It changes nothing.

| Legacy (`wireless`)                      | New (`wifi`)                        |
| ---------------------------------------- | ----------------------------------- |
| `ssid`                                   | `configuration.ssid`                |
| `mode=ap-bridge`                         | `configuration.mode=ap`             |
| `band=2ghz-b/g/n`, `5ghz-a/n/ac`         | `channel.band=2ghz-n`, `5ghz-ac`    |
| `channel-width=20/40/80mhz-Ceee`         | `channel.width=20/40/80mhz`         |
| `frequency=2437`                         | `channel.frequency=2437`            |
| `hide-ssid`                              | `configuration.hide-ssid`           |
| `default-forwarding=no`                  | `datapath.client-isolation=yes`     |
| `vlan-mode=use-tag` + `vlan-id`          | `datapath.vlan-id`                  |
| security profile, `authentication-types` | `security.authentication-types`     |
| security profile, pre-shared key         | `security.passphrase`               |
| `wlan1`, `wlan2`                         | `wifi1`, `wifi2`                    |
| access-list `authentication=no`          | access-list `action=reject`         |
| access-list `forwarding=no`              | access-list `client-isolation=yes`  |
| access-list `00:00:00:00:00:00`          | no MAC restriction                  |
| access-list `time=8h-18h,mon,tue`        | `time=8h-18h days=mon,tue` on 7.21+ |

A disabled rule stays disabled. The planner also preserves the grace period
for an explicit signal range. Review the rule order before applying a plan.
If the planner cannot interpret a schedule, it reports a blocker and skips
that rule. Resolve the schedule before moving the router.

Save a new plan while the legacy package is still installed. Older saved
plans can lack hours, days and disabled flags. New plans retain both schedule
formats so the apply step can use the target router's version after a reboot.

The plan also lists **blockers**: things the new driver cannot do. An Nv2 or
Nstreme link, a WDS link, and modes with no equivalent are named, not dropped
in silence.

Limits to know:

- The plan does not read Wi-Fi passwords. Each one is a `CHANGE-ME` placeholder
  that you replace.
- It does not check the hardware. The new driver needs `wifi-qcom-ac`
  (802.11ac ARM devices) or `wifi-qcom` (802.11ax devices); MIPS devices and
  devices with 16 MB of storage cannot run it. Check the product page.
- The tools do not install a package and do not reboot. You do those two
  steps; wireless clients drop while you do, so have a wired or console way in.
- Bridge ports, the DHCP server and firewall rules still name the old
  interfaces afterwards. Point them at the new names.

### Saving and applying the plan

After the package is changed, the legacy menus are gone and cannot be read. So
the order is fixed:

1. `plan_wireless_to_wifi_migration save=true` stores the plan on the MCP host
   (`~/.mikrotik-mcp/wifi-migrations`, or `MIKROTIK_WIFI_MIGRATION_DIR`).
2. Install the `wifi` package and reboot. This is your step.
3. `apply_wireless_to_wifi_migration` applies the saved plan.

Wi-Fi passwords do not pass through the call. `passwords_from` maps each
security profile to a secret reference that the server reads on the host:

```text
apply_wireless_to_wifi_migration passwords_from={"home":"keyring:mikrotik-mcp/home-wifi"}
```

The tool refuses to run while the router has no `/interface wifi` menu, when a
profile has no reference, and when the plan has blockers (unless
`ignore_blockers=true`). It shows a dry run first with passwords hidden. Every
command is parsed on the router before anything is written; then a snapshot is
taken and the commands go in Safe Mode.

### CAPsMAN

The plan also covers a legacy CAPsMAN. The named profiles keep their names:

| Legacy (`/caps-man`)                                     | New (`/interface wifi`)            |
| -------------------------------------------------------- | ---------------------------------- |
| `security`                                               | `security`                         |
| `channel`, `control-channel-width` + `extension-channel` | `channel`, `width`                 |
| `datapath`, `client-to-client-forwarding=no`             | `datapath`, `client-isolation=yes` |
| `configuration`                                          | `configuration` with `mode=ap`     |
| `provisioning`, `hw-supported-modes`                     | `provisioning`, `supported-bands`  |
| `access-list`                                            | Ordered WiFi access rules          |
| `manager enabled=yes`                                    | `capsman set enabled=yes`          |
| `/interface wireless cap`                                | `/interface wifi cap`              |

The planner keeps the [CAPsMAN access list](https://manual.mikrotik.com/docs/cli-reference/caps-man/access-list/)
in first-match order. It retains MAC masks, SSID expressions, signal thresholds,
schedules, disabled rules, RADIUS accounting and `query-radius`. Allowing clients
to forward traffic to each other sets `client-isolation=no`. An explicit
`use-tag` needs a VLAN ID. An explicit `no-tag` becomes `vlan-id=none`.

A client passphrase on an accept rule for one unicast MAC gets its own entry
in `passwords_from`. Use the exact ID printed in the saved plan, for example
`{"acl:capsman:*A":"env:GUEST_DEVICE_PSK"}`. Keep that reference separate
from profile names. The router reports whether a key exists and keeps its value
local. The host resolves the reference during apply, including dry runs.

If both legacy lists contain rules, the plan puts CAPsMAN first and blocks
automatic application. Review which radios each rule should cover and any
existing WiFi rules that would match first. The plan skips rules with unmapped
CAP interfaces, traffic limits, service tags, incomplete VLAN settings or
unsupported keys and lists the reasons as blockers. Rebuild them in the
correct position before enabling WiFi. Ignoring blockers can change who
can connect.

Limits to know:

- A wifi CAPsMAN manages only CAPs that run the wifi driver. The plan lists
  this as a blocker when a manager is enabled: keep both managers running and
  move the CAPs one at a time.
- Settings written inline in a configuration (`security.encryption=…`) are not
  carried over; the plan names them. Certificates are set by hand.
- In the wifi driver a CAP always bridges traffic itself. A legacy setup that
  sent client traffic through the manager changes its traffic path.

Use `create_wireless_security_profile` with a unique `name` and an 8–63 character
printable ASCII `passphrase`. The default authentication is `wpa2-psk`. Modern
drivers also accept `wpa3-psk` and `wpa2-psk,wpa3-psk`. Legacy drivers reject
those choices. Creation leaves interface assignments unchanged.

On legacy `wireless`, set `management_protection` to `allowed` or `required`
when supplying `management_protection_key`. A
[per-client key](https://manual.mikrotik.com/docs/wireless/abgn/wireless-interface/)
overrides this profile key. Stage the override with `create_wireless_access_list`,
`action=accept`, `disabled=true` and one unicast MAC. A copied legacy rule clears
omitted management and client PSKs. A legacy security profile copy requires
replacements for stored WPA2, management and MSCHAPv2 credentials. Create a
fresh profile if the source has older WPA or static keys.

To rotate one credential, use `edit_routeros_item` with `id` and `confirm_target`.
Pass `management_protection_key` or `mschapv2_password` at the top level. For a
non-default dynamic profile, omit `properties`. The station password requires
WPA2-EAP, a configured MSCHAPv2 username and PEAP or EAP-TTLS-MSCHAPv2. For a
client key, include `disabled=true`, `authentication=true` and the existing
`mac-address` in `properties`. Use a trusted client and keep keys out of comments
and audit reasons.

`remove_wireless_security_profile(name)` checks for a unique match, direct
interface references and modern configuration references. Failed checks stop
the removal. Verify other dependencies before deleting a shared preset.

## Nv2 on a physical radio

Legacy [virtual APs](https://manual.mikrotik.com/docs/wireless/abgn/wireless-interface/)
cannot use Nv2. Use `update_wireless_interface` on an existing physical radio
with `driver=wireless`. Check its virtual APs before changing the protocol.
They stop working when the parent uses Nv2.

For a new [Nv2 link](https://manual.mikrotik.com/docs/wireless/abgn/nv2/),
disable the radio first. Supply `disabled=true`, `wireless_protocol=nv2`,
`nv2_security=enabled` and the matching `nv2_preshared_key` on each peer.
Nv2 ignores the 802.11 security profile. To synchronize APs, set `nv2_mode`
to `sync-master` or `sync-slave` and supply their shared `nv2_sync_secret`
(up to 32 bytes). Set `nv2_downlink_ratio` (20–80 percent) and
`tdma_period_size` on the master. Slaves inherit both.

Use a trusted client. The tool checks the radio ID, settings and key presence
without retrieving the keys. Enable separately and check the link on hardware.

## Read inherited CAPsMAN settings

On CHR 7.26rc4 with the wireless package, the native `get` on `/caps-man/actual-interface-configuration` returned an empty SSID when the value came from the configuration profile. Use `read_routeros_table` with the stable `id` and `value_name` set to `configuration.ssid`. The default uses the effective printed row. Set `as_string` to `false` to check the native value for an explicit override. A missing row returns an error. Read `/caps-man/interface` separately for the interface settings.

The [CAPsMAN interface](https://manual.mikrotik.com/docs/cli-reference/caps-man/interface/) and [actual configuration](https://manual.mikrotik.com/docs/cli-reference/caps-man/actual-interface-configuration/) pages list nine settings without their `datapath.` prefix. In `describe_routeros_fields`, search either `bridge-cost` or `datapath.bridge-cost`. Use the returned `name` for `fields`, `value_name`, `properties` and `unset` where supported.

On CHR 7.17.2, 7.25.3 and 7.26rc4 with the wireless package, both `print` and `get` required the prefix for `bridge`, `bridge-cost`, `bridge-horizon`, `client-to-client-forwarding`, `interface-list`, `local-forwarding`, `openflow-switch`, `vlan-id` and `vlan-mode`. For example, request `fields: ["name", "datapath.vlan-id", "datapath.vlan-mode"]` to check VLAN settings. On the separate `/caps-man/datapath` menu the property names remain unprefixed.

## Verify a WiFi profile before provisioning

Use `read_routeros_table` with explicit `fields` to compare `aaa`, `interworking`, `steering`, `aaa.nas-identifier` and `security.ft-nas-identifier` on `/interface/wifi` and `/interface/wifi/configuration`. Read `configuration.manager` on the interface and `manager` on the profile. These fields identify settings and profiles. A disabled or unbound interface cannot establish actual radio behavior.

To restore inherited settings on one [WiFi interface](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/), use `edit_routeros_item` with its stable ID and `unset` containing any of `configuration.manager`, `aaa.password-format` or `security.multi-passphrase-group`. Send the exact menu and ID in `confirm_target`, for example `/interface/wifi *3`. Check the parent profile before clearing an override. The format and group name are separate from the WiFi passphrase and EAP password.

On `update_wireless_interface`, use the corresponding input names in `unset`, for example `["configuration_manager", "aaa_password_format", "security_multi_passphrase_group"]`. To restore the ARP timeout, set `arp_timeout` to `auto`. Supply `mac_address` and `disabled` explicitly when changing them. Clearing a comment writes an empty string.

For [WiFi networks](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/network/), check `labels` on the network and `labels` and `extra-labels` on `/interface/wifi/network/radio`. A label starting with `-` excludes matching radios. The network can apply immediately to matching radios, so review the labels before enabling it.

- An SSID may occupy up to 32 UTF-8 bytes. Spaces in an SSID count toward that limit.
- Set `beacon-interval` to a whole number of milliseconds from `100ms` to `1s`. Use `configuration_beacon_interval` on the dedicated interface tools. The table returns `00:00:00.125` for `125ms`.
- Use whole seconds for [AAA](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/aaa/) timers. `interim-update` starts at one second. `mac-caching` accepts zero. Both accept `disabled`. CHR 7.26rc4 stored `500ms` as `disabled` for MAC caching and `1.5s` as `1s` for accounting updates.

For [provisioning](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/provisioning/), check `identity-regexp` and `common-name-regexp` against the intended CAP. Supply `action` on creation. A copy can inherit the original action. In `address-ranges` use comma-separated start-end pairs such as `192.0.2.1-192.0.2.10,2001:db8::1-2001:db8::2`. Repeat the address at both ends for one host. The CAP must support every band and capability listed in the rule. Inspect `supported-bands` and `supported-hw-caps` with `describe_routeros_fields`.

## Client access rules

`list_wireless_access_list` reads ordered rules and their internal IDs. Optional
Use a colon-separated `mac` to filter by the stored address or `mac=any` to
list rules without a client MAC restriction. Omit `mac` to list both kinds.
The `interface` filter matches the exact name. The registration table lists
connected clients and cannot establish which rules are configured.

`create_wireless_access_list` appends a rule unless you specify `place_before`.
Supply `action` as `accept` or `reject`. Modern WiFi also accepts `query-radius`.
Limit scope with `interface`. On WiFi, `ssid_regexp` matches SSIDs and `days`
accepts a list such as `mon,tue`. Use whole seconds or `always` for
`allow_signal_out_of_range`.

For a scheduled rule, supply `time="08:00-17:30"` and `days="mon,tue"` to
`create_wireless_access_list`. Check the stored schedule with
`list_wireless_access_list`. Both ends use router-local time from midnight
through `24:00`. Use whole seconds. A window can cross midnight.

For native properties in `add_routeros_item`, `edit_routeros_item` and
`reset_routeros_properties`, use the syntax for the selected menu.

| Menu                                                                                         | Example properties                      |
| -------------------------------------------------------------------------------------------- | --------------------------------------- |
| [WiFi from 7.21](https://forum.mikrotik.com/t/v7-21-stable-is-released/267773)               | `time="8h-17h30m"` and `days="mon,tue"` |
| WiFi before 7.21                                                                             | `time="8h-17h30m,mon,tue"`              |
| Wireless and [CAPsMAN](https://manual.mikrotik.com/docs/cli-reference/caps-man/access-list/) | `time="8h-17h30m,mon,tue"`              |

Where the days are part of `time`, include all applicable weekdays on every
change. Unsetting `time` clears the combined schedule. On WiFi 7.21 and later,
`days` is a separate property. An accepted client can be disconnected when
the rule's time window ends.

To apply a rule to any MAC, supply `mac=any` and `confirm_group=true`.
[Legacy Wireless](https://manual.mikrotik.com/docs/cli-reference/interface/wireless/access-list/)
stores this as `00:00:00:00:00:00`. Supplying that address directly also requires
confirmation. [WiFi](https://manual.mikrotik.com/docs/cli-reference/interface/wifi/access-list/)
leaves the MAC unset. Its `mac=any` filter also finds an all-zero address with
an all-zero mask. Other conditions such as interface, SSID and time still apply.
A partial `mac_address_mask` requires a matching address and `confirm_group=true`.
A per-client passphrase requires one exact unicast MAC.

To expand the MAC match with `edit_routeros_item`, first disable the rule and
clear any per-client keys separately. Use `confirm_group=true` along with the
usual `confirm_target`. On WiFi, unset `mac-address` and any existing
`mac-address-mask` for unrestricted matching, or supply both fields to select
a group. On Wireless, set `mac-address` to the all-zero address. Review the
disabled rule before enabling it. A reset preserves the existing MAC scope.

An earlier matching rule can override the appended rule. A returned ID confirms
creation only. Check rule order and the actual client state separately.

`remove_wireless_access_list_entry(entry_id)` requires a stable internal ID
such as `*A`. Refresh the list on the selected device before deleting a rule.
