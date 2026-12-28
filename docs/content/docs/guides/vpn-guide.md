---
title: "VPN & Tunneling Guide"
description: "Practical setup, operations and limits for VPN & Tunneling Guide."
---

`@usex/mikrotik-mcp` covers **every** MikroTik VPN and tunneling technology, with
guided MCP prompts that pick and build the right one. This guide is the map:
what each option is for, how the modules relate, and which tools build it.

## Pick the right tunnel

| You need…                                                                               | Use                           | Why                                      |
| --------------------------------------------------------------------------------------- | ----------------------------- | ---------------------------------------- |
| MikroTik ↔ MikroTik, or modern laptops/phones (app OK)                                  | **WireGuard**                 | Fastest, simplest, least config.         |
| Site-to-site with **another vendor** (Cisco/Forti/pfSense), or native iOS/Windows IKEv2 | **IPsec (IKEv2)**             | The interoperability standard.           |
| Remote users on the **built-in** OS VPN client (no install)                             | **L2TP/IPsec**                | Native on Windows/macOS/iOS/Android.     |
| Must punch through restrictive firewalls/proxies                                        | **SSTP**                      | TLS over port 443.                       |
| Cross-platform with the OpenVPN client                                                  | **OpenVPN**                   | RouterOS 7 adds UDP.                     |
| Route/bridge between sites (often **over** IPsec)                                       | **GRE / IPIP / EoIP / VXLAN** | Transport tunnels; EoIP/VXLAN bridge L2. |
| A legacy device that only speaks PPTP                                                   | **PPTP**                      | Legacy & weak — avoid if possible.       |

> **Smart path:** invoke the [`choose-vpn-solution`](/docs/guides/prompts) prompt with your
> requirement and the server will recommend one, justify it against the others,
> and outline the build.

## Plan a site VPN on filtered links

Start with `plan_vpn_resilience` in the `tunnels` module. This offline tool is available in read-only sessions. With progressive discovery, look it up using `find_tools`, inspect its arguments with `describe_tool` and call it through `invoke_tool`. The server and site prompts remind clients to do this for each router pair. A client can ignore instructions. With memory enabled, keep dated peer outcomes and rollback lessons on the corresponding devices. Recheck the WAN before using an old result.

Call with `{}` to get the checks and candidate prompts. Then provide recent observations from both WANs. A is the initiator. Reverse the sites if the other router will dial. For example, this pair has working WireGuard despite a failed QUIC test.

```json
{
  "site_a": { "signals": ["quic_blocked", "dns_spoof"], "doh": ["9.9.9.9"] },
  "site_b": { "signals": ["ipv6_reachable"] },
  "verified": ["wireguard"],
  "path_mtu": 1492,
  "outer_ipv6": false
}
```

- `verified` means authenticated two-way payloads between these peers. Only mark a transport `failed` after checking the listener, upstream NAT, firewall and configuration. A public TCP probe says little about peer UDP. Repair local loss before changing VPNs.
- Treat native settings as partial arguments. Check RouterOS versions, server identity, available ports, addresses, keys and routes on both sides. For bridging use `bridge: true`. For direct WireGuard, enter the smaller measured IP MTU of both directions. Re-measure after nesting tunnels. Test IPv6 separately.
- Test one approved resolver at a time with `test_doh_endpoint`, trust its CA and check bootstrap, split DNS, leaks and access during failure. Preserve existing DNS until verified. A TCP/53 response is unauthenticated.
- Keep the outer endpoint, management and local prefixes on their intended paths. Verify return routing, NAT exemptions, FastTrack and both LANs. Compare sustained uploads and downloads, MTU, DNS and reconnect after idle. Decide explicitly whether protected traffic may fall back to the WAN. Use the existing approval, backup and transaction workflow for coordinated writes.

### Import WAN diagnostics locally

Use a JSON report from a probe on the relevant site WAN, outside the tunnel being evaluated. The importer accepts Go diagnostic reports with a `summary.quic_blocked` boolean and raw probe reports containing `protocols.quic_cf_443` or `dpi.x_normal`. For example, save this minimal sample as `current.json` to test the importer offline.

```json
{
  "protocols": {
    "portquiz_443": { "ok": true },
    "quic_cf_443": { "ok": false },
    "doq_adguard_853": { "ok": false }
  }
}
```

```sh
# Compare with an earlier report from the same path if available.
mikrotik-mcp wan-report current.json
mikrotik-mcp wan-report current.json previous.json
```

For live data, set `WAN_DIAGNOSTICS` or `WAN_PROBE` to the path of a compatible external Go or Python executable. Check permitted destinations and traffic budgets first. These probes contact external services and may run bandwidth tests. The MCP server never starts them.

```sh
# Choose one installed probe per site. Replace eth0 with the correct interface.
"$WAN_DIAGNOSTICS" -i eth0 -redact -json current.json
# Alternatively, use the Python probe.
"$WAN_PROBE" probe -i eth0 --redact --json > current.json
```

Pass only the returned `evidence` to `site_a` or `site_b`. The CLI accepts regular JSON files up to 4 MiB. It discards free text, raw addresses of subscribers and unrecognized recommendations. Each category’s `absent` list in `changes` can mean a missing test. Use the upstream reports for speed charts, provider details and full history.

The planner compares DNS replies and HTTPS records, DoT/DoH, HTTP/2-only results, alternate TCP ports, QUIC/DoQ, IPv6, WebSocket, reset timing, injected HTTP, CDN stalls, cloud failures and loss. It distinguishes the 13 TLS handshake trials. A reset on classic record splits excludes those variants. Only supported split approximations produce Xray fragment settings. SNI case or placement, padding, ECH grease, TLS 1.2 and clean-SNI trials remain diagnostic evidence. They are not RouterOS flags. Confirm any Reality target with the operator and test its TLS 1.3 and HTTP/2 support. A successful control handshake does not authenticate a VPN.

### Carry WireGuard through an external relay

Use two isolated gateways with a UDP-capable service when direct paths fail. A supported RouterOS container can host a gateway after checking architecture, device mode, storage and isolation with `get_routeros_container_guide`. The alternative is a managed external host. No package installation, listener, container, DNS change or firewall rule is applied by the planner.

Add a `relay` object to the planner input. Save that same input locally as `input.json`. Use private transit addresses on separate links. This example forwards UDP from router A through its gateway to the WireGuard listener on router B via the remote service.

```json
{
  "site_a": { "signals": ["anti_fragment"], "working": ["split_5b"] },
  "relay": {
    "transport": "vless-reality-xhttp",
    "client_router": "10.1.1.1",
    "client_gateway": "10.1.1.2",
    "server_router": "10.2.1.1",
    "port": 13231
  }
}
```

Generate a fresh, **single-user, single-protocol** bundle in a private directory on a trusted host. Set `BUNDLE_GENERATOR` to the path of a compatible external generator. Its export must contain `state.json` and a single `clients/<user>/` directory with `xray-client.json` or `singbox-client.json`. Xray also requires `server/xray/config.json`. The remaining variables represent the approved server address, certificate name and Reality target. Keep the bundle, output files, keys and generator output out of chat, logs and version control.

```sh
umask 077
"$BUNDLE_GENERATOR" gen --ip "$SERVER_IP" --domain "$DOMAIN" --sni "$REALITY_SNI" \
  --protocols vless-reality-xhttp --count 1 -o bundle >/dev/null
mikrotik-mcp wireguard-relay input.json bundle new-relay
```

The converter refuses existing destinations and writes `client.json` and `server.json`. Install only the matching file on each gateway. It replaces proxy listeners and default routing with a dedicated UDP path, keeps verification enabled and uses the initiator's tested fragmentation profile where applicable. Tiny writes use a 1–3 ms Xray interval to reduce handshake timeouts. Review the external listener address and port, certificate and key paths, trusted roots, clock, service identity, CDN origin and client network before starting either process. A hostname must resolve without depending on the new tunnel.

| Engine   | Relay transport                                                                                                                            | Local config checks on each gateway                     |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| Xray     | `vless-reality-xhttp`, `vless-reality-vision`, `vless-reality-grpc`, `vless-ws-cdn`, `vless-xhttp-cdn`, `vmess-ws`, `trojan-tls`, `ss2022` | `xray run -test -config client.json` or the server file |
| sing-box | `hysteria2`, `tuic`                                                                                                                        | `sing-box check -c client.json` or the server file      |

Restrict the client listener to router A and service egress to router B's UDP listener. Permit only the expected remote gateway on B. Point A's WireGuard peer to the private gateway and port from `external.relay.site_a_peer`. B learns the authenticated peer endpoint. Use native WireGuard keys, narrow allowed prefixes and explicit routes. Verify the TLS or Reality session, UDP in both directions, WireGuard counters and real LAN transfers before cutover. To undo, restore the original peer endpoint and routes first, verify connectivity, then remove only the new relay rules and services. A router transaction does not roll back external processes.

## How the modules fit together

```
                         ┌─────────────── VPN / Tunneling ───────────────┐
 WireGuard ─ wireguard.ts (interfaces, peers, client-config)
 IPsec ───── ipsec.ts     (profile→peer→identity→proposal→policy, SAs)
                                   ▲ can encrypt ▼
 GRE/IPIP/EoIP/VXLAN ─ tunnels.ts  (transport / L2 bridging)

 PPP family — all share ppp.ts  (profiles + secrets + active sessions)
   ├─ L2TP  ── l2tp.ts    (server + clients, use_ipsec=required ⇒ L2TP/IPsec)
   ├─ PPTP  ── pptp.ts    (server + clients, legacy)
   ├─ SSTP  ── sstp.ts    (server + clients, TLS/cert)
   └─ OpenVPN ─ openvpn.ts (server + clients)
                         └────────────────────────────────────────────────┘
```

The PPP-based VPNs (L2TP, PPTP, SSTP, OpenVPN) **do not** define users themselves
— user accounts and the IP/DNS handed to clients come from `/ppp secret` and
`/ppp profile`. So a typical road-warrior build is: create a profile + an IP pool,
add per-user secrets, then enable the relevant server.

## Tool map

| Technology              | Module                                 | Key tools                                                                                                                                                                                            |
| ----------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **WireGuard**           | [wireguard](/docs/reference/wireguard) | `create_wireguard_interface`, `add_wireguard_peer`, `generate_wireguard_client_config`                                                                                                               |
| **IPsec**               | [ipsec](/docs/reference/ipsec)         | `create_ipsec_profile`, `create_ipsec_peer`, `create_ipsec_identity`, `create_ipsec_proposal`, `create_ipsec_policy`, `get_ipsec_active_peers`, `get_ipsec_installed_sa`, `flush_ipsec_installed_sa` |
| **PPP backend**         | [ppp](/docs/reference/ppp)             | `create_ppp_profile`, `create_ppp_secret`, `get_ppp_active`, `disconnect_ppp_active`                                                                                                                 |
| **L2TP**                | [l2tp](/docs/reference/l2tp)           | `set_l2tp_server` (`use_ipsec=required`), `create_l2tp_client`                                                                                                                                       |
| **PPTP**                | [pptp](/docs/reference/pptp)           | `set_pptp_server`, `create_pptp_client`                                                                                                                                                              |
| **SSTP**                | [sstp](/docs/reference/sstp)           | `set_sstp_server` (needs a certificate), `create_sstp_client`                                                                                                                                        |
| **OpenVPN**             | [openvpn](/docs/reference/openvpn)     | `set_ovpn_server`, `create_ovpn_client`                                                                                                                                                              |
| **GRE/IPIP/EoIP/VXLAN** | [tunnels](/docs/reference/tunnels)     | `create_gre_tunnel`, `create_ipip_tunnel`, `create_eoip_tunnel`, `create_vxlan_tunnel`                                                                                                               |

Certificates for SSTP/OpenVPN/IPsec-rsa are managed in the
[certificate](/docs/reference/certificate) module (`create_certificate`,
`sign_certificate`, `import_certificate`).

## Guided build prompts

| Prompt                                                 | Builds                                                    |
| ------------------------------------------------------ | --------------------------------------------------------- |
| [`choose-vpn-solution`](/docs/guides/prompts)          | Recommends the right technology for your use case.        |
| [`setup-wireguard-vpn`](/docs/guides/prompts)          | WireGuard server + first peer + client config.            |
| [`setup-ipsec-site-to-site`](/docs/guides/prompts)     | IKEv2 site-to-site tunnel with matching phase-1/2 params. |
| [`setup-l2tp-ipsec-roadwarrior`](/docs/guides/prompts) | L2TP/IPsec remote access for built-in OS clients.         |

## Firewall reminders

Every inbound VPN needs the right ports opened on the **input** chain — do this
under [Safe Mode](/docs/guides/safe-mode) so a mistake can't lock you out:

| VPN                | Open on input                                            |
| ------------------ | -------------------------------------------------------- |
| WireGuard          | UDP `listen-port` (default 13231)                        |
| IPsec / L2TP-IPsec | UDP 500, UDP 4500, IP proto 50 (ESP); L2TP also UDP 1701 |
| SSTP               | TCP 443 (or your chosen port)                            |
| OpenVPN            | TCP/UDP 1194 (or your chosen port)                       |
| PPTP               | TCP 1723 + IP proto 47 (GRE)                             |

For site-to-site, also add a NAT **bypass** rule so traffic between the two LANs
is routed, not masqueraded.

## Remote users: addresses, QR codes and expiry

`onboard_wireguard_user` makes one remote-access user in a single step.

- **A free address, picked for you.** Leave `address` out and the tool takes
  the lowest address in the interface's own subnet that no peer uses. Two users
  never get the same one.
- **A QR code.** With `save=true` the tool writes `<user>.conf` and
  `<user>.png` to `~/.mikrotik-mcp/wireguard` (or `MIKROTIK_WIREGUARD_DIR`).
  The phone app scans the PNG. The folder and the files are readable by the
  owner only, because they hold the user's private key.
- **Email.** `email_to` sends the profile through the alert email channel. The
  message holds the private key: use it only for a mailbox you trust.
- **An end date.** `expires=2026-12-31` is recorded on the peer.

`list_wireguard_users` shows every user with its address, expiry and last
handshake. `revoke_wireguard_user` removes one. The dashboard page **WireGuard Users** does the same
in the browser: add a user, scan its QR code, revoke.

An expiry date alone does not stop a connection. `expire_wireguard_users`
makes it take effect: it disables (or, with `action=remove`, deletes) the peers
whose date has passed. It shows a dry run first. Run it on a schedule, for
example daily.

Limits to know:

- Address selection is IPv4 only and needs an IPv4 address on the interface.
- The server never stores a user's private key unless you pass `save=true`. A
  profile that was not saved cannot be shown again: revoke the user and onboard
  it again.
- A user label uses letters, digits, `.`, `_`, `@` and `-`, because it is also
  a file name. `revoke_wireguard_user` still accepts older labels with spaces.
