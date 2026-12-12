---
title: Portal Atlas
description: Install the official MikroTik MCP Portal Atlas image and manage RADIUS-backed profiles, usage reports and devices.
---

# Portal Atlas

Users sign in at their deployment’s HTTPS portal address with their existing RADIUS credentials. They see the services granted to their account and can download or open a personal configuration. MikroTik MCP publishes the official Portal Atlas gateway on Docker Hub. The MCP dashboard owns the account policies, VPN files and usage history.

## Open Portal Atlas

The central gateway requires an official MCP release that includes **Users & VPN → Portal Atlas** and the private portal bridge. MCP 6.32.0 predates that support. If your installation has no Portal Atlas page, check the official releases for a version that includes it before configuring the central gateway. The gateway image and MCP have independent version numbers. [MikroTik MCP releases](https://github.com/mikrotik-mcp/mikrotik-mcp/releases)

In the dashboard, open **Users & VPN → Portal Atlas** and select a router. Compare recorded transfer across protocols for the same reporting window. Choose a protocol to inspect its policies, limits, issued connections and activity. The bridge status describes the private listener on the MCP process serving this dashboard.

Save the HTTPS origin of your public portal to use its dashboard shortcut. DNS, certificate and ingress settings are configured on the gateway. **Copy setup prompt** gives another operator a reusable deployment and verification guide. Expand **Read setup prompt** to review or copy the instructions manually.

## Give an account access

Open **Users & VPN → RADIUS & UM → Protocol access** and select the router. Each row is a RADIUS account and each column is a protocol.

- Use the switch in an editable cell to allow or block that account immediately. The switch saves an account override. To follow future changes to the protocol default, use the cell’s reset control to remove the override.
- Select the status text in a cell to inspect the account and its report. Select a protocol heading to edit the router-wide policy.
- **Grant all** and **Revoke all** in a column apply to the eligible accounts on the selected router, including accounts hidden by a search. The confirmation shows who is affected. These actions set account overrides for the current directory. Granting access while the protocol is off requires confirming activation. Use the router policy to choose the default for future accounts.
- An explicit **Allowed** or **Blocked** accompanied by **Portal off** is the saved account rule. It takes effect when the portal policy for the protocol is active.
- Inline switches appear for centrally managed, enabled protocols and eligible RADIUS accounts when the operator has write access. Check the cell status for native policies, disabled accounts or a gateway update awaiting confirmation.

| Service          | User receives                                              | Gateway setup                                                                                                                                                  |
| ---------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OpenVPN          | A personal `.ovpn` file                                    | Assign the file to its owner in the dashboard. Use a dedicated OpenVPN NAS or the scoped RADIUS forwarder described below to enforce revocation on reconnect.  |
| WireGuard        | A personal `.conf` file                                    | Assign the client file to its owner. Its private key must derive the public key of a router peer tagged for that account. The dashboard can disable this peer. |
| Telegram MTProxy | A personal Telegram proxy link with a secret and an expiry | Configure the router's managed Telemt service. Revoking a grant invalidates the managed secret.                                                                |
| WhatsApp         | A native WhatsApp proxy link with chat and media ports     | Opening the settings grants a time-limited lease on the IP observed by the relay. Devices behind a shared public IP share reachability for that lease.         |
| SOCKS5           | Endpoint, port and account name                            | Configure the RADIUS-backed SOCKS5 service. The user enters their RADIUS password in their client.                                                             |

Only upload client files issued for the selected owner. Keep client keys and the dashboard data directory on protected storage. The dashboard lists assignments and accepts replacements and removals. When a gateway write fails, the policy page shows pending updates and allows a retry. The reconciler also retries them. Allowing a previously blocked service may require a new profile or Telegram secret.

## Create and retire a connection

Sign in, choose an available service under **Your services**, give the connection a name and select **Create connection**. Each card shows the number of issued connections and the account limit. Open a row to download its configuration or launch its native app. **Revoke** retires that connection. A gateway operation waiting for confirmation continues to occupy its slot. The dashboard can retry it.

Telegram issues a separate expiring secret per connection. Each WhatsApp connection can authorize one network at a time. Opening it on another network moves its authorization. A phone using the native WhatsApp link still shares its public IP with other devices behind the same NAT. Each grant is checked against its own marker on the relay, so retiring one grant preserves any others at that address.

OpenVPN and WireGuard use a client identity previously assigned by the administrator. Replacing a revoked VPN connection requires a fresh key or certificate. SOCKS5 authenticates the RADIUS account directly. Its issued settings and reconnection permission apply to that account.

## Public WhatsApp access

Portal Atlas requires sign-in for WhatsApp by default. To offer a public WhatsApp link on the sign-in page, keep `WA_ACCESS_MODE=radius`, configure the private bridge, set `WA_PUBLIC_RELAY=true` on the portal container and restart it. Anyone who knows the address can then use the WhatsApp chat and media listeners. RADIUS grants, IP approvals and individual revocations no longer restrict these listeners. Traffic counts as shared usage. Other services and account data still require authentication.

Check the hostname and both ports in the `publicWhatsApp` field of `/healthz`. Remove `WA_PUBLIC_RELAY` and restart to restore account-based access. Setting `WA_ACCESS_MODE=public` instead disables the central portal process.

## Monitor portal operations in RADIUS

Select the status text in a matrix cell and choose **View report** to see that account’s traffic, activity and issued connections for the selected protocol. Selecting a column heading shows the protocol across all accounts.

- **Traffic overview** shows upload and download over 1, 7, 30 or 90 UTC days. Connection records include source IP, approximate location when available, observation times, duration and transfer counters. WireGuard reports intervals of observed peer activity. WhatsApp connections on a shared IP can remain unassigned.
- **Portal activity** records sign-ins, downloads, issuance and revocation. Select an event for details or page back through older entries.
- **Issued connections & limits** lists connection states and quota controls. **All accounts combined** sets a router-wide pool for that protocol. **Default per account** and personal overrides apply within that pool. Blank pool limits mean unlimited and blank personal overrides inherit the default. Lowering a limit preserves existing credentials. A pending gateway operation occupies its slot until confirmed.
- Select an account to disconnect current proxy or OpenVPN sessions. A disconnect allows a later reconnect while access is granted. Use **Revoke** on an issued connection to withdraw the credential. For WireGuard, revoke the profile or block the account’s WireGuard access.

## Pull the official Portal Atlas image [#publish-the-portal]

MikroTik MCP publishes Portal Atlas as `alimaster/mikrotik-portal-atlas` on Docker Hub for Linux ARM64 and AMD64. [Available tags](https://hub.docker.com/r/alimaster/mikrotik-portal-atlas/tags)

**Docker.** To deploy a specific release and use the same version during recovery, pull the versioned tag:

```sh
docker pull alimaster/mikrotik-portal-atlas:1.7.2
```

To follow the current release, pull the `latest` tag instead:

```sh
docker pull alimaster/mikrotik-portal-atlas:latest
```

Docker selects the matching architecture automatically. A pull downloads the image. An existing container continues to use its previous image until you recreate it with the new image and its existing mounts.

**RouterOS.** In **Containers**, use `https://registry-1.docker.io` as the registry and enter `alimaster/mikrotik-portal-atlas:1.7.2` in **Remote Image**. RouterOS pulls the image directly from Docker Hub.

## Configure the gateway

1. Choose the public hostname for your installation (for example, `portal.example.net`). Point its DNS-only A record at the ingress IPv4 address. Add an AAAA record only when the IPv6 route reaches the same service.
2. Use your installed MCP dashboard on a persistent host with access to the configured router and User Manager. Enable its private bridge using the environment below. Use an internal address reachable from the portal gateway. Give the bridge a TLS certificate whose SAN matches the name or IP in `PROXY_PORTAL_BRIDGE_URL`.
3. Give both processes the same random 32-byte token, encoded as 64 lowercase hex characters. Keep the token file readable only by the two services. These commands create a fresh token in a new private directory on the dashboard host.

   ```sh
   umask 077
   mkdir portal-secrets
   openssl rand -hex 32 > portal-secrets/portal.token
   ```

   Install a private copy of `portal.token` at the MCP service path in step 4 and a second copy in the gateway's private mount in step 6. Keep the existing token during upgrades.

4. Set the following environment on the MCP process and restart it to start the private listener. Replace `my-router` with its configured MCP device ID and use the private address reachable from the gateway.

   ```sh
   PROXY_PORTAL_BRIDGE_HOST=192.168.10.20
   PROXY_PORTAL_BRIDGE_PORT=9444
   PROXY_PORTAL_DEVICE=my-router
   PROXY_PORTAL_TOKEN_FILE=/etc/mikrotik-mcp/portal.token
   PROXY_PORTAL_BRIDGE_CERT=/etc/mikrotik-mcp/bridge-chain.pem
   PROXY_PORTAL_BRIDGE_KEY=/etc/mikrotik-mcp/bridge-key.pem
   ```

5. On a container-enabled RouterOS device, check the router architecture and available persistent storage. Assign the gateway a dedicated VETH and a new root directory on persistent storage. The router needs DNS and HTTPS access to Docker Hub for the image pull. The gateway needs DNS and private routes to RADIUS and the dashboard bridge. Attach the mounts and environment in the next step before starting the container. [RouterOS container setup](/docs/guides/routeros-containers)

6. Register the gateway’s RADIUS source IP as a NAS in User Manager. Use separate persistent mounts for its configuration and private state.

   | Gateway mount           | Mode       | Contents                                                                                                                                                                                                     |
   | ----------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
   | `/run/whatsapp-private` | Read-only  | Shared bridge token in `portal.token`, NAS shared secret in `radius.secret`, and `portal-ca.crt` for a privately issued bridge certificate. For fixed portal TLS, also supply `server.crt` and `server.key`. |
   | `/run/whatsapp-access`  | Read-only  | Dashboard-managed WhatsApp access policy, including the `policy-v1` file.                                                                                                                                    |
   | `/run/whatsapp-usage`   | Read-write | Usage, audit and browser session state.                                                                                                                                                                      |
   | `/run/whatsapp-acme`    | Read-write | ACME account, certificates and renewal state when ACME is enabled.                                                                                                                                           |

   Set the public hostname and the private RADIUS and bridge endpoints for your network. Match the WhatsApp dashboard’s public host, chat port, media port and portal URL to the published mappings.

   ```sh
   WA_ACCESS_MODE=radius
   PROXY_PORTAL_HOST=portal.example.net
   PROXY_PORTAL_BRIDGE_URL=https://bridge.internal.example:9444/internal/portal
   WA_PROXY_HOST=portal.example.net
   WA_PORTAL_PORT=443
   WA_CHAT_PORT=5222
   WA_MEDIA_PORT=587
   WA_ACME=true
   RADIUS_SERVER=192.168.10.1:1812
   ```

   The bridge requires HTTPS on a network interface. A co-located deployment may use HTTP between two processes sharing the same loopback interface. Restrict its private port to the relay. Expose the public HTTPS portal and retain the MCP dashboard on its management network.

| Public TCP port | Container TCP port | Purpose                          |
| --------------- | ------------------ | -------------------------------- |
| 80              | 80                 | ACME HTTP-01 and HTTPS redirects |
| 443             | 8443               | Central HTTPS portal             |
| 5222            | 5222               | WhatsApp chat                    |
| 587             | 587                | WhatsApp media                   |

If these ports already serve the WhatsApp relay, switch the existing ingress only after staging the new container. Preserve client source IPs for chat, media and portal traffic. A dedicated certificate for the new portal hostname is required. With fixed certificates, set `WA_ACME=false` and mount `server.crt` and `server.key` for the new hostname. Browsers sign in once on the new origin and may install the portal from that origin.

Portal activity retains at most `dashboard.maxEvents` events across devices, in receive order. Filters display their occurrence times. A signed-in user reaching a limit records a quota event without saving the request body or credential.

## Enforce OpenVPN access at reconnect

On a dedicated OpenVPN router, MCP can block the exact RADIUS username at the NAS while leaving its User Manager account usable by other services. It checks the active OpenVPN server and excludes other enabled PPP listeners. Before disconnecting current tunnels it creates an OpenVPN-only local PPP secret with a random password that is never delivered to the client. RouterOS consults the local PPP username before RADIUS. The private dashboard database records the generated marker and RouterOS row identity. MCP refuses to overwrite an existing operator-owned PPP user and removes only its verified record when releasing access. This path requires `list_ppp_secrets`, `create_ppp_secret`, `remove_ppp_secret` and permission to inspect the protocol listeners. A relay or router error leaves a visible pending revocation. [RouterOS PPP AAA](https://help.mikrotik.com/docs/spaces/ROS/pages/132350049/PPP%2BAAA)

An individually revoked WireGuard peer requires a new public key. An individually revoked OpenVPN client certificate requires a replacement identity and confirmation of revocation with CRL checking on the NAS. A previously delivered password-only OpenVPN profile requires a fresh RADIUS identity for re-enrolment so the old file cannot regain access. SOCKS5 uses one RADIUS identity per account. Re-enabling that identity permits connection with its current account credentials. [RouterOS certificates](https://help.mikrotik.com/docs/spaces/ROS/pages/2555969/Certificates)

The image includes a private RADIUS authentication forwarder. Use it for an **OpenVPN-only NAS or an upstream explicitly scoped to OpenVPN**. RouterOS groups multiple PPP protocols under the same RADIUS service. On a NAS that also authenticates other PPP services, isolate the OpenVPN NAS or apply the equivalent access check in the OpenVPN-specific virtual server at the RADIUS gateway. [MikroTik RADIUS client and PPP service documentation](https://help.mikrotik.com/docs/spaces/ROS/pages/328097/RADIUS)

For the dedicated forwarder mode, set `PROXY_PORTAL_OVPN_RADIUS_TARGET` on the MCP host to the private UDP IP and port selected for this device (`PROXY_PORTAL_DEVICE`). MCP verifies the NAS's active PPP RADIUS endpoint, local login overrides and AAA policy before confirming enforcement. Set `PROXY_PORTAL_OVPN_RADIUS_BIND` to the relay's private IP and a dedicated UDP port (for example `192.168.10.30:18120`) and `PROXY_PORTAL_OVPN_NAS_IP` to the expected source address of that NAS. Route the NAS's authentication requests to that socket. Configure the same shared secret on the OVPN NAS-to-relay and relay-to-User Manager hops. Enable Message-Authenticator on requests and require it in replies. Preserve accounting on the upstream accounting service. Configure a NAS timeout sufficient for both the User Manager and MCP policy checks. Remove alternate direct authentication paths and matching local PPP secrets for accounts governed here before relying on native denial.

The listener authenticates requests and replies, forwards PAP or MS-CHAP packets, and checks current dashboard policy before returning Access-Accept. An unavailable policy service denies access. Use a separate test account to check an allowed login, revoke the grant, then attempt a fresh login with the same file. The native check requires this gateway configuration. Tunnelling EAP methods with a separate inner identity requires policy enforcement at their RADIUS terminator.

## Choose the portal language

Select **English** or **فارسی** on the sign-in card or in the account header. On the first visit the portal uses a supported browser language and falls back to English. A manual selection is saved in that browser. You can switch languages during a session, including in the installed app. The installed app uses the English name **Proxy Portal** in both languages.

Persian uses a right-to-left layout and the portal serves the Estedad font from its own domain. Account names, addresses, connection links and downloaded configurations keep their original values. [Estedad font and license](https://github.com/aminabedi68/Estedad)

## Remember a browser or use a passkey

Select **Keep me signed in** to remember this browser for up to 30 days. A shorter RADIUS session limit takes precedence. Clearing the checkbox creates a browser-session cookie. Signing out or revoking the browser ends its session early. WhatsApp network grants keep their own expiry.

Open the portal at its configured public HTTPS address. Sign in with your RADIUS password, go to **Devices → Passkeys**, and confirm your password to add a key. Follow your browser’s prompt to save the key on a device or in a password manager. On your next visit, open the same HTTPS address (including the port), enter your RADIUS username, and choose **Sign in with a passkey**. You can remove a key under **Devices → Passkeys**.

Passkey login requires a supported browser and a private MCP bridge with passkey support. Each login checks the current User Manager account, its portal access, and the authorization from its last RADIUS password verification. Sign in with your password again to renew an expired authorization. Your password also remains available for a browser without passkey support.

## Follow an active WhatsApp connection

Open your WhatsApp connection and choose **Allow this network** once. When the portal detects an IP change, it transfers the active grant to the new address. Another device with its own grant can keep using the old IP. Devices behind the same public IP share access. A revoked or expired grant requires a new authorization.

**Allowed WhatsApp IPs** lists your account’s active addresses, with country, city and ASN when available. The gateway checks the connection address directly and asks IPU for approximate location details on public addresses. The portal confirms successful transfers on screen. Enable alerts for system notifications and background checks where supported. When background checks are unavailable, reopen the portal on the new network.

## Update the installed portal

The footer on the sign-in and account pages shows the running portal version. When the browser finds a new release, the portal shows an update notice with the available version. Choose **Install update** to activate it and reload the current page. Choose **Later** to keep working and use **Review update** in the footer when ready. Updating uses the existing portal session and works without notification permission.

The portal displays its release version in the footer. Each release also fingerprints the public shell, styles, scripts, manifest, icons and worker. A change to any of these files makes the worker discoverable as an update, even if the package version stays the same. A tab opened before update notices existed needs one normal reload to receive this interface.

## Personal usage and devices

The signed-in overview offers 1, 7, 30 and 90 UTC calendar days. In **Transfer history**, point to a day or focus the chart and use the arrow keys to inspect its download and upload totals. Expand **Daily measurements** for transfer totals and connection counts. In **Service breakdown**, choose **Download** or **Upload** to see how much each service contributed to the selected direction in the same period. Hover or tap a service slice, or focus its name in the table, to see both download and upload for the selected period. In Persian, transfer amounts use Persian digits and the short units B, KB, MB, GB, TB and PB. Each unit represents 1024 of the preceding unit. Services without measurements are marked unavailable and excluded from the percentages. Collection begins when the corresponding sampler is active. WireGuard has byte counters and a recent-handshake indicator. A WireGuard handshake does not identify a separate device or count a new session. Shared-IP WhatsApp traffic without a unique account assignment is excluded from personal reports.

A portal device counts as active when its browser signed in or refreshed the account overview in the past five minutes. Visible tabs refresh every minute. Signed-in browsers are listed separately from active network connections. Revoking a browser invalidates its saved portal session and releases its WhatsApp network grant. A verified RADIUS OpenVPN connection can also be disconnected individually. Raw TCP connections and WireGuard handshakes lack a stable physical-device identity. Users can inspect them and manage the browsers and connections that support individual revocation.

Clear **Keep me signed in** on a shared device to request a browser-session cookie. Leave it selected to keep the sign-in across browser restarts until expiry. Both cookie types are host-only, Secure and HttpOnly. The RADIUS Session-Timeout caps both choices, and the gateway preserves the expiry across process restarts. Profile downloads and usage responses are never saved in the service worker cache. The central page accepts only same-origin actions. It checks access again when a profile is requested, including from an existing browser session.

## Security review of the public portal

The December 5, 2026 review covered the public HTTPS listener, sign-in and session handling, the private bridge, dashboard administration, VPN file delivery and locked runtime dependencies. The checks below can also be repeated when upgrading.

| Boundary             | Finding and correction                                                                                                                                                                                                                                                                                                                                                                    | Regression check                                                                                           |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| RADIUS identity      | The portal used the submitted login even when a signed Access-Accept returned a different User-Name. It now requires an exact match when the response includes that attribute.                                                                                                                                                                                                            | Signed accept with a mismatched account is denied.                                                         |
| Sign-in throttling   | A limit attached only to individual addresses left accounts exposed to guessing from multiple networks. Requests now consume bounded account and network budgets, including IPv6 subnet grouping.                                                                                                                                                                                         | Multiple source addresses share the account budget.                                                        |
| Listener capacity    | Disconnecting the client could release its HTTP concurrency slot while blocking RADIUS or bridge work continued. The blocking operation now holds the slot until it exits.                                                                                                                                                                                                                | Review slot lifetime on client cancellation and request timeout.                                           |
| Transport            | Successful TLS responses lacked a persistent HTTPS policy. The production listener now sends hostname-scoped HSTS over HTTPS.                                                                                                                                                                                                                                                             | Verify the header on the production HTTPS response.                                                        |
| Account lifecycle    | Recreating a User Manager account under an old name could inherit the previous identity’s grants, usage and keys. Bind each observed account to its User Manager row and fail closed on replacement.                                                                                                                                                                                      | A different row with the same name cannot reclaim the earlier account.                                     |
| Private bridge       | A token could be loaded from a linked or broadly readable file. Validate file type, ownership, permissions and link count before accepting it.                                                                                                                                                                                                                                            | Reject insecure token files and require authentication before handling an account request.                 |
| Report authorization | Access might change while usage or sessions were being read. Recheck account eligibility and effective grants before releasing the result.                                                                                                                                                                                                                                                | A mid-read revocation withholds the report.                                                                |
| VPN delivery         | An assigned client file could contain executable hooks. Enforce self-contained declarative client settings on assignment and delivery. A WireGuard download also revalidates the live enabled, unexpired peer and its owner.                                                                                                                                                              | Reject hooks, mismatched owners and revoked peers.                                                         |
| Local dashboard      | The unauthenticated loopback dashboard trusted an arbitrary Host. Validate local authority and browser origin for HTTP and WebSocket requests.                                                                                                                                                                                                                                            | Foreign origins and hostnames cannot reach the local admin surface. Accepted local connections still work. |
| Audit logs           | Debug capture could retain a password submitted through the administrator's User Manager tool. New captures mask credential fields and embedded credentials. History, export and search apply masking to older entries before showing them. The live audit database and its SQLite sidecars have owner-only permissions. Review older copies and rotate credentials if they were exposed. | Check storage with a disposable credential and compare inside the process without printing the value.      |
| Runtime dependencies | The production JavaScript dependency graph contained packages with published advisories. Pin the patched transitive packages and verify the resulting lockfile.                                                                                                                                                                                                                           | Review release security notes and scan the deployed image digest against current advisories.               |

Keep both the dashboard and its authenticated private bridge off the public WAN. The public TLS certificate, the bridge CA, the bridge token and the RADIUS secret serve separate purposes. Review them independently during key rotation. Release verification covers the published image and its deployment configuration. New advisories and changes in router or client configuration require subsequent checks.
