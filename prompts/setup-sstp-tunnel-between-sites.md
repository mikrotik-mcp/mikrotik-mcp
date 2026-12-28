---
name: setup-sstp-tunnel-between-sites
title: Build an SSTP (TLS/443) tunnel between two MikroTik devices
description: Configure a MikroTik-to-MikroTik SSTP site-to-site link — server certificate, PPP profile + secret, client, routing, firewall over TLS. Check peer reachability and certificate identity.
arguments:
  - name: server_device
    description: The device that will run the SSTP SERVER — the one with a reachable public IP / DDNS and (ideally) a certificate. Config key or label from list_mikrotik_devices.
    required: false
  - name: client_device
    description: The device that will run the SSTP CLIENT (may be behind NAT). Config key or label.
    required: false
  - name: tunnel_subnet
    description: Transit subnet for the PPP link, e.g. 10.255.255.0/30 (server=.1 local, client=.2 remote). Omit to let you pick one that collides with neither LAN.
    required: false
  - name: port
    description: TCP port for SSTP. Default 443. Check listener conflicts first.
    required: false
---

You are building an **SSTP site-to-site tunnel between two MikroTik routers**. SSTP
is **PPP inside TLS over TCP (default 443)** for routed traffic. It is client↔server (asymmetric): one
device is the **server** (needs a reachable endpoint + a TLS certificate), the other
is the **client** (can be behind NAT). Drive both via the `device` argument. This
touches certificates, PPP, and the firewall — go carefully and confirm before writing.

Server device: {{server_device}}
Client device: {{client_device}}
Transit subnet: {{tunnel_subnet}}
Port: {{port}}

## Back up before the first write

Before your FIRST configuration change in this workflow — the tunnel/interface, keys/peers, addresses, routes, NAT, or any mangle or firewall filter rule — ASK the user "Create a local backup first?" and, on yes, call `create_local_backup` for each device you are about to change. It saves a host-side `.rsc` restore point you can `restore_local_backup` if the change cuts the link. Discovery and the read-only fact-gathering steps below need no backup — do it once, right before you start writing. Tunnel creation always warrants a backup; you may skip it only for a minor, non-critical mangle/filter tweak the user explicitly waves off.

## 0. Discover and assign roles (FIRST)

- `list_mikrotik_devices`; resolve {{server_device}}/{{client_device}} — never
  substitute a similar name; ask which is which if omitted.
- The **server** must be reachable on the chosen TCP `port` (static WAN or DDNS via
  `/ip cloud`). The **client** only needs outbound TCP to that port — NAT-friendly.
  Confirm roles with the user before proceeding.

## 1. Facts (read-only, per device)

Per side (`device=<name>`): `get_system_identity`, `list_ip_addresses`,
`get_routing_table`, `get_ip_cloud`, and on the server `list_certificates`. Record
the server's public address/DDNS, each LAN subnet (must not overlap), and whether a
usable server certificate already exists.

## 2. Server certificate (server side)

SSTP requires a TLS certificate on the server. If none exists:

- `create_certificate` a local CA, then `create_certificate` a server cert (common-
  name = the server's public IP/DDNS the client will connect to), `sign_certificate`
  both (CA self-signed, server signed by the CA). Note the server cert name.
- Import the trusted CA on the client or use an already trusted issuer. Match
  the server identity to the certificate SAN. Require both
  `verify_server_certificate=true` and `verify_server_address_from_certificate=true`.
  Resolve time, trust or name errors before connecting.

## 3. PPP profile + secret (server side)

- `create_ppp_profile` — set `local-address`=server transit IP (e.g. `10.255.255.1`),
  `remote-address`=client transit IP (e.g. `10.255.255.2`) or a small pool. Optionally
  set DNS. This profile defines the tunnel's L3 endpoints.
- `create_ppp_secret` — `name`/`password` (strong), `service=sstp`, `profile`=the
  profile above. These are the client's login credentials.

## 4. Enable the SSTP server (server side)

`set_sstp_server` (`device={{server_device}}`) — `enabled=true`,
`certificate`=<server cert>, `port`={{port}} or 443, `default_profile`=the profile,
`authentication=mschap2` (drop weaker methods), `tls_version=only-1.2`, `pfs=true`,
`force_aes=true`. Strong ciphers + TLS 1.2-only both hardens and makes the flow look
like modern HTTPS.

## 5. Client (client side)

`create_sstp_client` (`device={{client_device}}`) — `name`=`sstp-{{server_device}}`,
`connect_to`/server address = the server's public IP/DDNS, `port`={{port}} or 443,
`user`/`password` = the PPP secret from step 3, `verify_server_certificate` per step 2,
`tls_version=only-1.2`, `pfs=true`, `authentication=mschap2`. The client auto-creates
the PPP interface and gets the transit `remote-address`.

## 6. Route each far LAN

The transit /30 is connected once the PPP link is up. Add routes for the far LANs:

- On the server: `add_route` dst=client-LAN gw=the client's transit IP (or the
  dynamic SSTP interface).
- On the client: `add_route` dst=server-LAN gw=the server's transit IP (or the SSTP
  interface). Or push routes via the PPP profile.

## 7. Firewall — safely

Under Safe Mode per device (`enable_safe_mode`→edits→verify→`commit_safe_mode`):

- Server `input`: accept `protocol=tcp dst-port={{port}}` (443) from anywhere the
  client may source from (dynamic clients ⇒ from any), placed above any default drop.
- Both sides `forward`: allow the two LANs both directions.

## 8. MTU / MSS

SSTP over TCP/TLS adds overhead and is prone to TCP-in-TCP meltdown on lossy links.
Set the client `max_mtu`/`max_mru` conservatively (~1400) and clamp MSS on `forward`.
Prefer this transport for _reachability_, not raw throughput.

## 9. Verify

- Server: `get_sstp_server` enabled; check active PPP (the client should appear as a
  connected session). Client: `get_sstp_client` — status `connected`, transit IP
  assigned.
- `ping` (`device=server`) the client transit IP then a client-LAN host with
  `src_address`=server-LAN IP; repeat from the client. `traceroute` if a path is off.

## Filtered paths

TCP 443 may be reachable while UDP fails. Check the actual SSTP connection and
payloads. A TLS handshake alone proves neither reachability of the VPN nor
resistance to DPI. Compare OpenVPN TCP or a validated external relay if needed.
Keep the management listener reachable and separate from the VPN port.

---

Report: server cert used, PPP profile/secret, server settings, client status, routes

- firewall added, MTU/MSS, verification results. State which device each change ran
  on. Never apply changes the user hasn't approved.
